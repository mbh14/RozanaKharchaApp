import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
let SQL:any;
const connections=new Map<string,SQLiteDatabase>();
export async function initializeStorage(){SQL=await initSqlJs({locateFile:()=>wasmUrl});}
const prefix='rk-pwa-sql-v1:';
function encode(bytes:Uint8Array){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
function decode(raw:string){return Uint8Array.from(atob(raw),c=>c.charCodeAt(0));}
export class SQLiteDatabase{
 private memory:any; private persisted:string|null; private transaction=false;
 constructor(private name:string){
  if(!SQL)throw Error('Storage not initialized');
  this.persisted=localStorage.getItem(prefix+name);this.memory=new SQL.Database(this.persisted===null?undefined:decode(this.persisted));
 }
 private fresh(){if(localStorage.getItem(prefix+this.name)!==this.persisted)throw Error('Another window updated this ledger. Close other windows and reopen this app.');}
 private save(){
  this.fresh();
  const data=encode(this.memory.export());
  localStorage.setItem(prefix+this.name,data);
  if(localStorage.getItem(prefix+this.name)!==data)throw Error('Local storage verification failed.');
  this.persisted=data;
 }
 private write<T>(operation:()=>T):T{
  this.fresh();if(this.transaction)return operation();
  const previous=this.memory.export();
  try{const result=operation();this.save();return result;}
  catch(e){this.memory.close();this.memory=new SQL.Database(previous);throw e;}
 }
 execSync(sql:string){return this.write(()=>{this.memory.exec(sql);});}
 runSync(sql:string,...params:any[]){return this.write(()=>{this.memory.run(sql,params);return {changes:this.memory.getRowsModified()};});}
 getAllSync<T=any>(sql:string,...params:any[]):T[]{
  this.fresh();const statement=this.memory.prepare(sql);const rows:T[]=[];
  try{statement.bind(params);while(statement.step())rows.push(statement.getAsObject() as T);return rows;}finally{statement.free();}
 }
 getFirstSync<T=any>(sql:string,...params:any[]):T|null{return this.getAllSync<T>(sql,...params)[0]??null;}
 withTransactionSync<T>(fn:()=>T):T{
  if(this.transaction)return fn();
  return this.write(()=>{this.transaction=true;this.memory.run('BEGIN');try{const r=fn();this.memory.run('COMMIT');return r;}catch(e){this.memory.run('ROLLBACK');throw e;}finally{this.transaction=false;}});
 }
}
export function openDatabaseSync(name:string){let db=connections.get(name);if(!db){db=new SQLiteDatabase(name);connections.set(name,db);}return db;}
