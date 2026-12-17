import * as SecureStore from './browser/secrets';
import type {PinMeta} from './profiles';
import {isPrimaryProfile} from './storage';
export const pairingSlot=(id:string)=>isPrimaryProfile(id)?'rozana-kharcha.pairing.v1':'rozana-kharcha.profile.'+id+'.key';
export const inviteSlotFor=(id:string)=>'rozana-kharcha.profile.'+id+'.invite';
const pinSlot=(id:string)=>'rozana-kharcha.profile.'+id+'.pin-cache.v1';
type Cache={pin:string;version:number;source:'local'|'cloud';failures:number;until:number};
export const validPin=(pin:string)=>/^\d{4,8}$/.test(pin);
export function parsePinMeta(value:any):PinMeta {
 if(typeof value?.pinRequired!=='boolean'||!Number.isSafeInteger(value.pinVersion)||value.pinVersion<0)throw Error('Invalid PIN status.');
 return {pinRequired:value.pinRequired,pinVersion:value.pinVersion};
}
// Cached PIN is held only in native encrypted SecureStore. No PIN is written
// into ledger SQLite, CSV backups, the profile registry, or console logs.
export async function cachedPin(id:string):Promise<Cache|null>{
 const raw=await SecureStore.getItemAsync(pinSlot(id));
 if(!raw)return null;
 const p=JSON.parse(raw) as Cache;
 if(!validPin(p.pin)||!Number.isSafeInteger(p.version)||p.version<0||!['local','cloud'].includes(p.source))throw Error('PIN storage unavailable.');
 return p;
}
export async function rememberPin(id:string,pin:string,version:number,source:Cache['source']){
 if(!validPin(pin))throw Error('Enter 4–8 digits.');
 await SecureStore.setItemAsync(pinSlot(id),JSON.stringify({pin,version,source,failures:0,until:0}));
}
export async function forgetPin(id:string){await SecureStore.deleteItemAsync(pinSlot(id));}
export async function unlockCachedPin(id:string,pin:string,requiredVersion:number){
 const cache=await cachedPin(id);
 if(!cache||cache.version!==requiredVersion)throw Error('Connect to the internet once to verify the current PIN.');
 if(cache.until>Date.now())throw Error('Too many attempts. Try again in 30 seconds.');
 if(cache.pin!==pin){
  cache.failures=(cache.failures||0)+1;
  if(cache.failures>=5){cache.failures=0;cache.until=Date.now()+30000;}
  await SecureStore.setItemAsync(pinSlot(id),JSON.stringify(cache));
  throw Error(cache.until>Date.now()?'Too many attempts. Try again in 30 seconds.':'Incorrect PIN.');
 }
 await rememberPin(id,pin,cache.version,cache.source);
}
