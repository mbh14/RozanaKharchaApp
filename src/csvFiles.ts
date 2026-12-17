import type {CsvBackupFile} from './storage';
import {download} from './browser/actions';
const slot=(name:string)=>'rk-pwa-csv-v1:'+name;
export function writeCsvBackup(kind:'sheet'|'device',content:string):CsvBackupFile{
 const name='rk-'+kind+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'.csv';
 localStorage.setItem(slot(name),content);if(localStorage.getItem(slot(name))!==content)throw Error('CSV backup could not be verified. Nothing was deleted.');
 return {name,content,kind};
}
export function verifyCsvBackup(file:CsvBackupFile){return /^rk-[a-z0-9-]+\.csv$/.test(file.name)&&localStorage.getItem(slot(file.name))===file.content;}
export async function shareCsvBackup(file:CsvBackupFile){if(!/^rk-[a-z0-9-]+\.csv$/.test(file.name))throw Error('Invalid backup filename.');if(!verifyCsvBackup(file)){localStorage.setItem(slot(file.name),file.content);}if(!verifyCsvBackup(file))throw Error('CSV verification failed.');download(file.name,file.content,'text/csv;charset=utf-8');}
