import * as SQLite from './browser/sqlite';
import {PRIMARY_PROFILE_ID,getLedgerStore} from './storage';

export type Profile = {id:string; name:string; createdAt:string};
export type CloudProfile = {id:string; name:string; requestId:string; createdAt:string;pinRequired?:boolean;pinVersion?:number};
type Setting = {value:string};
let connection:SQLite.SQLiteDatabase|undefined;

export function normalizeProfileName(raw:string){
 const name=raw.trim().replace(/\s+/g,' ');
 if(!name||name.length>40)throw Error('Enter a profile name (1–40 characters).');
 if(/[\u0000-\u001f\u007f]/.test(name))throw Error('Enter a valid profile name.');
 return name;
}
const nameKey=(name:string)=>name.toLocaleLowerCase('en');
function db(){
 if(!connection){
  const opened=SQLite.openDatabaseSync('rozana-kharcha-profiles-v1.db');
  opened.execSync(`PRAGMA journal_mode = WAL;
   CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, createdAt TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS profile_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS cloud_links (localId TEXT PRIMARY KEY NOT NULL, cloudId TEXT UNIQUE NOT NULL);`);
  opened.withTransactionSync(()=>{
   // Do not copy, move, or recreate the legacy ledger database.
   opened.runSync('INSERT OR IGNORE INTO profiles (id,name,createdAt) VALUES (?,?,?)',PRIMARY_PROFILE_ID,'Hashim',new Date().toISOString());
   opened.runSync('INSERT OR IGNORE INTO profile_settings (key,value) VALUES (?,?)','active',PRIMARY_PROFILE_ID);
  });
  connection=opened;
 }
 return connection;
}
export function listProfiles(){
 return db().getAllSync<Profile>('SELECT id,name,createdAt FROM profiles ORDER BY CASE WHEN id=\'primary\' THEN 0 ELSE 1 END, createdAt,id');
}
export function activeProfile(){
 const registry=db(),preferred=registry.getFirstSync<Setting>('SELECT value FROM profile_settings WHERE key=?','active')?.value;
 const active=registry.getFirstSync<Profile>('SELECT id,name,createdAt FROM profiles WHERE id=?',preferred??PRIMARY_PROFILE_ID);
 if(active)return active;
 const primary=registry.getFirstSync<Profile>('SELECT id,name,createdAt FROM profiles WHERE id=?',PRIMARY_PROFILE_ID);
 if(!primary)throw Error('Primary profile is missing.');
 selectProfile(primary.id);return primary;
}
export function selectProfile(id:string){
 const registry=db(),profile=registry.getFirstSync<Profile>('SELECT id,name,createdAt FROM profiles WHERE id=?',id);
 if(!profile)throw Error('Profile not found.');
 registry.runSync('INSERT INTO profile_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value','active',id);
 return profile;
}
function ensureUnique(name:string,except?:string){
 if(listProfiles().some(p=>p.id!==except&&nameKey(p.name)===nameKey(name)))throw Error('A profile with this name already exists.');
}
export function createProfile(raw:string,mode:'new'|'pair'='new'){
 const name=normalizeProfileName(raw),registry=db();
 const profile:Profile={id:'',name,createdAt:new Date().toISOString()};
 registry.withTransactionSync(()=>{
  ensureUnique(name);
  let id:string;
  do{id='p-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'-'+Math.random().toString(36).slice(2);}
  while(registry.getFirstSync<{id:string}>('SELECT id FROM profiles WHERE id=?',id));
  profile.id=id;
  registry.runSync('INSERT INTO profiles(id,name,createdAt) VALUES (?,?,?)',profile.id,profile.name,profile.createdAt);
  if(mode==='pair')registry.runSync('INSERT INTO profile_settings(key,value) VALUES (?,?)','pair:'+id,'1');
  registry.runSync('INSERT INTO profile_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value','active',id);
 });
 return profile;
}
export function renameProfile(id:string,raw:string){
 const name=normalizeProfileName(raw),registry=db();
 registry.withTransactionSync(()=>{
  if(!registry.getFirstSync<{id:string}>('SELECT id FROM profiles WHERE id=?',id))throw Error('Profile not found.');
  ensureUnique(name,id);
  registry.runSync('UPDATE profiles SET name=? WHERE id=?',name,id);
 });
 return listProfiles().find(p=>p.id===id)!;
}

export function awaitingPair(id:string){
 return db().getFirstSync<Setting>('SELECT value FROM profile_settings WHERE key=?','pair:'+id)?.value==='1';
}
export function cloudLink(id:string){
 return db().getFirstSync<{cloudId:string}>('SELECT cloudId FROM cloud_links WHERE localId=?',id)?.cloudId??null;
}
// A saved owner key is not evidence that this particular profile has a Sheet.
// Reserve an attempt before calling create: a lost response may still have
// created a Sheet, so this marker survives restart and network failure.
export function markProvisioningStarted(id:string){
 if(id===PRIMARY_PROFILE_ID)throw Error('The owner profile is already provisioned.');
 db().runSync('INSERT INTO profile_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value','provision:'+id,'1');
}
export function canDeleteLocally(id:string,hasPairingKey:boolean){
 if(id===PRIMARY_PROFILE_ID||hasPairingKey||cloudLink(id))return false;
 const registry=db();
 if(!registry.getFirstSync<Profile>('SELECT id,name,createdAt FROM profiles WHERE id=?',id))return false;
 if(registry.getFirstSync<Setting>('SELECT value FROM profile_settings WHERE key=?','provision:'+id))return false;
 // A previously synchronized ledger must never be mistaken for an offline one.
 const store=getLedgerStore(id);
 return store.epoch()===0&&!store.rows().some(row=>store.read(row).revision>0||row.conflict!==null);
}
export function checkCloudLink(id:string,cloudId:string){
 if(id===PRIMARY_PROFILE_ID||typeof cloudId!=='string'||!/^rk2p-[a-f0-9]{32}$/.test(cloudId))throw Error('Invalid cloud profile.');
 const current=cloudLink(id);
 if(current&&current!==cloudId)throw Error('This ledger is already linked to a different cloud profile.');
 const existing=db().getFirstSync<{localId:string}>('SELECT localId FROM cloud_links WHERE cloudId=?',cloudId);
 if(existing&&existing.localId!==id)throw Error('That cloud profile is already on this device. Select it from Profiles.');
}
export function linkCloudProfile(id:string,cloudId:string){
 const registry=db();
 registry.withTransactionSync(()=>{
  checkCloudLink(id,cloudId);
  registry.runSync('INSERT OR IGNORE INTO cloud_links(localId,cloudId) VALUES (?,?)',id,cloudId);
 });
}


// A cloud profile is discovered by immutable ID, never by display name.
// Discovery does not select it, change local records, or merge databases.
export function discoverCloudProfiles(value:unknown):number{
 if(!Array.isArray(value)||value.length>30)throw Error('Invalid cloud profile list.');
 const seen=new Set<string>();
 const validated:CloudProfile[]=value.map(p=>{
  if(!p||typeof p.id!=='string'||!/^rk2p-[a-f0-9]{32}$/.test(p.id)||seen.has(p.id)||
     typeof p.name!=='string'||typeof p.requestId!=='string'||!/^p-[a-z0-9-]{10,100}$/.test(p.requestId)||
     typeof p.createdAt!=='string'||!Number.isFinite(Date.parse(p.createdAt)))throw Error('Invalid cloud profile list.');
  seen.add(p.id);
  return {id:p.id,name:normalizeProfileName(p.name),requestId:p.requestId,createdAt:p.createdAt,pinRequired:p.pinRequired===true,pinVersion:Number.isSafeInteger(p.pinVersion)&&p.pinVersion>=0?p.pinVersion:0};
 });
 const registry=db();let added=0;
 registry.withTransactionSync(()=>{
  for(const cloud of validated){
   const existing=registry.getFirstSync<{localId:string}>('SELECT localId FROM cloud_links WHERE cloudId=?',cloud.id);
   if(existing){setPinMeta(existing.localId,{pinRequired:cloud.pinRequired===true,pinVersion:cloud.pinVersion??0});continue;}
   // A profile being provisioned on its originating device must be allowed
   // to finish its original idempotent request, not get a duplicate ledger.
   if(registry.getFirstSync<Profile>('SELECT id,name,createdAt FROM profiles WHERE id=?',cloud.requestId)&&!cloudLink(cloud.requestId)){markProvisioningStarted(cloud.requestId);continue;}
   const id='p-cloud-'+cloud.id.slice(5);
   if(registry.getFirstSync<Profile>('SELECT id,name,createdAt FROM profiles WHERE id=?',id))throw Error('Cloud profile ID collision.');
   let name=cloud.name;
   for(let n=2;listProfiles().some(p=>nameKey(p.name)===nameKey(name));n++){
    const suffix=' ('+n+')';name=cloud.name.slice(0,40-suffix.length)+suffix;
   }
   registry.runSync('INSERT INTO profiles(id,name,createdAt) VALUES (?,?,?)',id,name,cloud.createdAt);
   registry.runSync('INSERT INTO cloud_links(localId,cloudId) VALUES (?,?)',id,cloud.id);
   registry.runSync('INSERT INTO profile_settings(key,value) VALUES (?,?)','pair:'+id,'1');
   setPinMeta(id,{pinRequired:cloud.pinRequired===true,pinVersion:cloud.pinVersion??0});
   added++;
  }
 });
 return added;
}

export type PinMeta={pinRequired:boolean;pinVersion:number};
export function pinMeta(id:string):PinMeta{
 const row=db().getFirstSync<Setting>('SELECT value FROM profile_settings WHERE key=?','pin:'+id);
 return row?JSON.parse(row.value):{pinRequired:false,pinVersion:0};
}
export function setPinMeta(id:string,meta:PinMeta){
 if(typeof meta.pinRequired!=='boolean'||!Number.isSafeInteger(meta.pinVersion)||meta.pinVersion<0)throw Error('Invalid PIN status.');
 db().runSync('INSERT INTO profile_settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value','pin:'+id,JSON.stringify(meta));
}
export function retireProfile(id:string,backupId:string){
 if(id===PRIMARY_PROFILE_ID)throw Error('The owner profile cannot be deleted.');
 if(getLedgerStore(id).retiredBackup()!==backupId)throw Error('Verified deletion backup is required.');
 const registry=db();registry.withTransactionSync(()=>{
  registry.runSync('DELETE FROM cloud_links WHERE localId=?',id);
  registry.runSync('DELETE FROM profile_settings WHERE key=?','pair:'+id);
  registry.runSync('DELETE FROM profile_settings WHERE key=?','pin:'+id);
  registry.runSync('DELETE FROM profile_settings WHERE key=?','provision:'+id);
  registry.runSync('DELETE FROM profiles WHERE id=?',id);
  if(registry.getFirstSync<Setting>('SELECT value FROM profile_settings WHERE key=?','active')?.value===id)
   registry.runSync('UPDATE profile_settings SET value=? WHERE key=?',PRIMARY_PROFILE_ID,'active');
 });
}
