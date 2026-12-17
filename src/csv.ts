import type {Days} from './ledger';
import {sums} from './ledger';
export const CSV_HEADERS=['Date','Opening override (PKR)','Status','Revision','Entries (JSON)','Aamdani (PKR)','Kharcha (PKR)','Opening balance (PKR)','Closing balance (PKR)','Item details','Updated at'];
export function encodeCsv(rows:unknown[][]){
 return rows.map(row=>row.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',')).join('\r\n')+'\r\n';
}
// Local-only/pending-device snapshot, with all ledger columns. Sheet CSVs
// come directly from the server, preserving its actual Updated at values.
export function deviceCsv(days:Days){
 let balance=0;
 const rows:unknown[][]=[CSV_HEADERS];
 for(const date of Object.keys(days).sort()){
  const day=days[date],total=sums(day.items),opening=day.opening??balance;
  balance=opening+total.income-total.expense;
  rows.push([date,day.opening===null?'':day.opening/100,day.items.some(x=>!x.batch)?'Open':day.items.length?'Batches saved':'Open',day.revision,JSON.stringify(day.items),total.income/100,total.expense/100,opening/100,balance/100,day.items.map(x=>(x.batch?'Batch '+x.batch+' · ':'Current · ')+(x.type==='income'?'Aaye: ':'Gaye: ')+x.name+' — Rs. '+x.cents/100).join('\n'),'']);
 }
 return encodeCsv(rows);
}
