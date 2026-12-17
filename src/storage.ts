import * as SQLite from './browser/sqlite';
import type {Day,Days} from './ledger';
import {blank,normDay,validateDay} from './ledger';

export type Stored = {date:string; payload:string; dirty:number; generation:number; conflict:string|null};
export type Conflict = {remote:Day|null};
export const PRIMARY_PROFILE_ID = 'primary';
export const isPrimaryProfile = (id:string) => id === PRIMARY_PROFILE_ID;
export function ledgerDatabaseName(profileId:string){
 if(profileId===PRIMARY_PROFILE_ID)return 'rozana-kharcha-native-v1.db';
 if(!/^p-[a-z0-9-]{10,100}$/.test(profileId))throw Error('Invalid profile ID.');
 return 'rozana-kharcha-profile-'+profileId+'.db';
}

export type CsvBackupFile={name:string;content:string;kind:'sheet'|'device'};
export type ResetBackup={format:'rozana-kharcha-backup-v1';id:string;profileId:string;profileName:string;createdAt:string;reason:'manual-reset'|'remote-reset'|'profile-delete'|'remote-delete';epoch:number;localRows:Stored[];conflictHistory:unknown[];cloudDays:Days|null;csvFiles?:CsvBackupFile[];pinProtected?:boolean};
export type PendingReset={backupId:string;epoch:number;token:string};
export type PendingDeletion={backupId:string;epoch:number;cloud:boolean;token?:string;csvHash?:string};
export type BackupInfo={id:string;createdAt:string;reason:string;transactions:number};
let backupConnection:SQLite.SQLiteDatabase|undefined;
function backupDb(){
 if(!backupConnection){
  const opened=SQLite.openDatabaseSync('rozana-kharcha-local-backups-v1.db');
  opened.execSync(`PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;
   CREATE TABLE IF NOT EXISTS reset_backups(id TEXT PRIMARY KEY NOT NULL,profileId TEXT NOT NULL,createdAt TEXT NOT NULL,reason TEXT NOT NULL,transactions INTEGER NOT NULL,payload TEXT NOT NULL);`);
  backupConnection=opened;
 }
 return backupConnection;
}
export function readBackup(profileId:string,id:string):ResetBackup{
 const r=backupDb().getFirstSync<{payload:string}>('SELECT payload FROM reset_backups WHERE id=? AND profileId=?',id,profileId);
 if(!r)throw Error('Verified local backup is required before clearing this profile.');
 const b=JSON.parse(r.payload) as ResetBackup;
 if(b.format!=='rozana-kharcha-backup-v1'||b.profileId!==profileId||b.id!==id||!Array.isArray(b.localRows))throw Error('Local backup could not be verified.');
 return b;
}
export function deletionBackups(){
 return backupDb().getAllSync<{profileId:string;id:string}>("SELECT profileId,id FROM reset_backups WHERE reason IN ('profile-delete','remote-delete') ORDER BY createdAt DESC").map(r=>readBackup(r.profileId,r.id));
}
// Every store is tied to an immutable profile ID. Async sync callbacks must
// never use a mutable shared "current profile" database connection.
export function createLedgerStore(profileId:string){
 const fileName=ledgerDatabaseName(profileId);
 let connection:SQLite.SQLiteDatabase|undefined;
 function db(){
  if(!connection){
   connection=SQLite.openDatabaseSync(fileName);
   connection.execSync(`PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ledger_days (date TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL, dirty INTEGER NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 0, conflict TEXT);
    CREATE TABLE IF NOT EXISTS conflict_backups (id INTEGER PRIMARY KEY, date TEXT NOT NULL, local TEXT NOT NULL, remote TEXT, resolution TEXT NOT NULL, timestamp TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ledger_settings (key TEXT PRIMARY KEY NOT NULL,value TEXT NOT NULL);`);
  }
  return connection;
 }
 const rows=()=>db().getAllSync<Stored>('SELECT * FROM ledger_days ORDER BY date');
 const row=(date:string)=>db().getFirstSync<Stored>('SELECT * FROM ledger_days WHERE date=?',date);
 const read=(r:Stored|null|undefined):Day=>r?normDay(JSON.parse(r.payload)):blank();
 function state(){const days:Days={};const records=rows();for(const r of records)days[r.date]=read(r);return {days,records};}
 function put(date:string,p:Day,dirty:number,generation:number,conflict:string|null){
  if(pendingDeletion()||retiredBackup())throw Error('This profile is being deleted.');
  validateDay(p);db().runSync('INSERT INTO ledger_days(date,payload,dirty,generation,conflict) VALUES (?,?,?,?,?) ON CONFLICT(date) DO UPDATE SET payload=excluded.payload,dirty=excluded.dirty,generation=excluded.generation,conflict=excluded.conflict',date,JSON.stringify(normDay(p)),dirty,generation,conflict);
 }
 function edit(date:string,p:Day){if(pendingReset()||pendingDeletion()||retiredBackup())throw Error('A reset or deletion is pending. Reconnect before adding entries.');const old=row(date);put(date,{...p,revision:read(old).revision},1,(old?.generation??0)+1,old?.conflict??null);}
 function receive(date:string,p:Day){const old=row(date);put(date,p,0,(old?.generation??0)+1,null);}
 function markConflict(date:string,remote:Day|null){db().runSync('UPDATE ledger_days SET conflict=? WHERE date=?',JSON.stringify({remote}),date);}
 function acknowledge(date:string,remote:Day,generation:number){
  const old=row(date);if(!old)return;
  // Preserve an edit made while the sync request was in flight.
  if(old.generation!==generation){put(date,{...read(old),revision:remote.revision},1,old.generation,null);}
  else receive(date,remote);
 }
 function resolveConflict(date:string,useLocal:boolean){
  if(pendingReset()||pendingDeletion()||retiredBackup())throw Error('A reset or deletion is pending. Reconnect before resolving conflicts.');
  const r=row(date);if(!r?.conflict)return;
  const remote=(JSON.parse(r.conflict) as Conflict).remote,local=read(r);
  db().withTransactionSync(()=>{
   db().runSync('INSERT INTO conflict_backups(date,local,remote,resolution,timestamp) VALUES (?,?,?,?,?)',date,JSON.stringify(local),JSON.stringify(remote),useLocal?'local':'sheet',new Date().toISOString());
   if(useLocal)put(date,{...local,revision:remote?.revision??0},1,r.generation+1,null);
   else if(remote)receive(date,remote);
   else db().runSync('DELETE FROM ledger_days WHERE date=?',date);
  });
 }
 function setting(key:string){return db().getFirstSync<{value:string}>('SELECT value FROM ledger_settings WHERE key=?',key)?.value??null;}
 function setSetting(key:string,value:string){db().runSync('INSERT INTO ledger_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',key,value);}
 function epoch(){const value=Number(setting('epoch')??0);if(!Number.isSafeInteger(value)||value<0)throw Error('Invalid stored ledger epoch.');return value;}
 function pendingReset():PendingReset|null{const value=setting('pending_reset');return value?JSON.parse(value):null;}
 function pendingDeletion():PendingDeletion|null{const value=setting('pending_delete');return value?JSON.parse(value):null;}
 function retiredBackup(){return setting('retired_backup');}
 function backups():BackupInfo[]{return backupDb().getAllSync<BackupInfo>('SELECT id,createdAt,reason,transactions FROM reset_backups WHERE profileId=? ORDER BY createdAt DESC,id DESC',profileId);}
 function backup(id:string){return readBackup(profileId,id);}
 function createResetBackup(profileName:string,cloudDays:Days|null,reason:ResetBackup['reason'],csvFiles?:CsvBackupFile[],pinProtected=false){
  const id='bk-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'-'+Math.random().toString(36).slice(2);
  const localRows=rows(),conflictHistory=db().getAllSync('SELECT * FROM conflict_backups ORDER BY id');
  if((reason==='profile-delete'||reason==='remote-delete')&&(!csvFiles?.length||csvFiles.some(f=>!f.content||!f.name)))throw Error('Verified CSV backup required.');
  const value:ResetBackup={format:'rozana-kharcha-backup-v1',id,profileId,profileName,createdAt:new Date().toISOString(),reason,epoch:epoch(),localRows,conflictHistory,cloudDays,...(csvFiles?{csvFiles,pinProtected}:{})};
  const payload=JSON.stringify(value);
  const transactions=localRows.reduce((n,r)=>n+read(r).items.length,0);
  backupDb().withTransactionSync(()=>backupDb().runSync('INSERT INTO reset_backups(id,profileId,createdAt,reason,transactions,payload) VALUES (?,?,?,?,?,?)',id,profileId,value.createdAt,reason,transactions,payload));
  // Read back and compare the committed payload before any destructive step.
  if(JSON.stringify(readBackup(profileId,id))!==payload)throw Error('Local backup verification failed. Nothing was cleared.');
  return id;
 }
 function stageReset(p:PendingReset){
  if(pendingDeletion()||retiredBackup())throw Error('Profile deletion pending.');
  const b=backup(p.backupId);
  if(b.epoch!==epoch()||p.epoch!==epoch()||JSON.stringify(b.localRows)!==JSON.stringify(rows()))throw Error('Ledger changed after backup. Nothing was cleared.');
  setSetting('pending_reset',JSON.stringify(p));
 }
 function cancelPendingReset(){db().runSync('DELETE FROM ledger_settings WHERE key=?','pending_reset');}
 function clearWithBackup(backupId:string,nextEpoch:number){
  if(pendingDeletion()||retiredBackup())throw Error('Profile deletion pending.');
  if(!Number.isSafeInteger(nextEpoch)||nextEpoch<epoch())throw Error('Invalid ledger epoch.');
  const b=backup(backupId);
  if(b.epoch!==epoch()||JSON.stringify(b.localRows)!==JSON.stringify(rows()))throw Error('Ledger changed after backup. Nothing was cleared.');
  db().withTransactionSync(()=>{
   // The separate backup database and old conflict history are not cleared.
   db().runSync('DELETE FROM ledger_days');
   setSetting('epoch',String(nextEpoch));cancelPendingReset();
  });
 }
 function stageDeletion(p:PendingDeletion,verifyFile:(file:CsvBackupFile)=>boolean){
  if(isPrimaryProfile(profileId)||pendingReset())throw Error('This profile cannot be deleted.');
  const b=backup(p.backupId);
  if(!['profile-delete','remote-delete'].includes(b.reason)||!b.csvFiles?.length||
     !b.csvFiles.some(f=>f.kind==='device')||(p.cloud&&!b.csvFiles.some(f=>f.kind==='sheet'))||
     !b.csvFiles.every(verifyFile))throw Error('CSV backup verification failed. Nothing was deleted.');
  if(retiredBackup()===p.backupId)return;
  if(b.epoch!==epoch()||p.epoch!==epoch()||JSON.stringify(b.localRows)!==JSON.stringify(rows()))throw Error('Ledger changed after backup. Nothing was deleted.');
  setSetting('pending_delete',JSON.stringify(p));
 }
 function cancelPendingDeletion(){if(!retiredBackup())db().runSync('DELETE FROM ledger_settings WHERE key=?','pending_delete');}
 function retireWithBackup(p:PendingDeletion,verifyFile:(file:CsvBackupFile)=>boolean){
  stageDeletion(p,verifyFile);
  if(retiredBackup()===p.backupId)return;
  db().execSync('PRAGMA secure_delete = ON;');
  db().withTransactionSync(()=>{
   db().runSync('DELETE FROM ledger_days');
   db().runSync('DELETE FROM conflict_backups');
   setSetting('retired_backup',p.backupId);
  });
  db().execSync('PRAGMA wal_checkpoint(TRUNCATE);');
 }
 return {db,rows,row,read,state,edit,receive,markConflict,acknowledge,resolveConflict,epoch,pendingReset,pendingDeletion,retiredBackup,backups,backup,createResetBackup,stageReset,cancelPendingReset,clearWithBackup,stageDeletion,cancelPendingDeletion,retireWithBackup};
}
export type LedgerStore=ReturnType<typeof createLedgerStore>;
const stores=new Map<string,LedgerStore>();
export function getLedgerStore(profileId:string):LedgerStore{
 let store=stores.get(profileId);
 if(!store){store=createLedgerStore(profileId);stores.set(profileId,store);}
 return store;
}
// Maintain the original API for existing callers and migration tests.
export const {db,rows,row,read,state,edit,receive,markConflict,acknowledge,resolveConflict}=getLedgerStore(PRIMARY_PROFILE_ID);
