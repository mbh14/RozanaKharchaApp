// Browser-origin credential vault. A non-exportable AES key lives in IndexedDB;
// this does not provide the same isolation as native Keychain/SecureStore.
const database=new Promise<IDBDatabase>((resolve,reject)=>{
 const r=indexedDB.open('rk-pwa-credential-vault-v1',1);
 r.onupgradeneeded=()=>r.result.createObjectStore('vault');
 r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
});
async function read(key:string){const db=await database;return new Promise<any>((resolve,reject)=>{const req=db.transaction('vault','readonly').objectStore('vault').get(key);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
async function write(key:string,value?:any){const db=await database;return new Promise<void>((resolve,reject)=>{const tx=db.transaction('vault','readwrite');const store=tx.objectStore('vault');value===undefined?store.delete(key):store.put(value,key);tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
let keyPromise:Promise<CryptoKey>|undefined;
function encryptionKey(){return keyPromise??=(async()=>{const db=await database;const generated=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);return new Promise<CryptoKey>((resolve,reject)=>{const tx=db.transaction('vault','readwrite');const os=tx.objectStore('vault');const r=os.get('!aes');let key:CryptoKey;r.onsuccess=()=>{key=r.result??generated;if(!r.result)os.put(key,'!aes');};tx.oncomplete=()=>resolve(key);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});})();}
export async function getItemAsync(name:string){const record=await read('secret:'+name);if(!record)return null;const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:record.iv,additionalData:new TextEncoder().encode(name)},await encryptionKey(),record.cipher);return new TextDecoder().decode(data);}
export async function setItemAsync(name:string,value:string){const iv=crypto.getRandomValues(new Uint8Array(12));const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:new TextEncoder().encode(name)},await encryptionKey(),new TextEncoder().encode(value));await write('secret:'+name,{iv,cipher});}
export async function deleteItemAsync(name:string){await write('secret:'+name);}
