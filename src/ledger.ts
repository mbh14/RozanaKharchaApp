export type Kind = 'income' | 'expense';
export type Entry = {id:string; name:string; type:Kind; cents:number; batch?:number; savedAt?:string};
export type Day = {opening:number|null; items:Entry[]; closed:boolean; revision:number};
export type Days = Record<string,Day>;
export const MAX_AMOUNT = 99999999900;
export const blank = ():Day => ({opening:null,items:[],closed:false,revision:0});
export const clone = <T>(value:T):T => JSON.parse(JSON.stringify(value));
export const dateKey = (d:Date) => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
export const asDate = (d:string) => new Date(d+'T12:00:00');
export function validDate(d:string){return /^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(asDate(d).getTime())&&dateKey(asDate(d))===d;}
export function stepDate(d:string,n:number){const v=asDate(d);v.setDate(v.getDate()+n);return dateKey(v);}
export const displayDate = (d:string) => asDate(d).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'});
export const money = (c:number) => 'Rs. '+new Intl.NumberFormat('en-PK',{maximumFractionDigits:2}).format(c/100);
export function parseAmount(value:string,allowZero=false,allowNegative=false){
 const v=value.trim().replace(/,/g,'');
 if(!/^-?\d+(\.\d{1,2})?$/.test(v))throw Error('Enter an amount with up to two decimal places.');
 const result=Math.round(Number(v)*100);
 if(!Number.isSafeInteger(result)||Math.abs(result)>MAX_AMOUNT||(!allowNegative&&result<0)||(!allowZero&&result===0))throw Error('Enter a valid amount.');
 return result;
}
export function normDay(raw:Day):Day {
 const d:Day={opening:raw.opening==null?null:Number(raw.opening),closed:false,revision:Number(raw.revision)||0,items:[]};
 for(const item of raw.items||[]){
   const x:Entry={id:String(item.id),name:String(item.name),type:item.type,cents:Number(item.cents)};
   if(item.batch!==undefined&&item.batch!==null)x.batch=Number(item.batch);
   else if(raw.closed)x.batch=1;
   if(item.savedAt)x.savedAt=String(item.savedAt);
   d.items.push(x);
 }
 return d;
}
export function validateDay(d:Day){
 if(d.opening!==null&&(!Number.isSafeInteger(d.opening)||Math.abs(d.opening)>MAX_AMOUNT))throw Error('Invalid opening balance.');
 if(d.items.length>500)throw Error('Maximum 500 transactions per day.');
 const ids=new Set<string>();
 for(const x of d.items){
   if(!x.id||x.id.length>100||ids.has(x.id)||!x.name.trim()||x.name.length>160||!['income','expense'].includes(x.type)||!Number.isSafeInteger(x.cents)||x.cents<=0||x.cents>MAX_AMOUNT)throw Error('Invalid transaction.');
   if(x.batch!==undefined&&(!Number.isSafeInteger(x.batch)||x.batch<1||x.batch>1000000))throw Error('Invalid batch.');
   if(x.savedAt!==undefined&&(!Number.isFinite(Date.parse(x.savedAt))||x.savedAt.length>30))throw Error('Invalid saved date.');
   ids.add(x.id);
 }
 if(JSON.stringify(d.items).length>45000)throw Error('Daily record is too large for the connected Sheet.');
}
export function sums(items:Entry[]){return items.reduce((s,x)=>{s[x.type]+=x.cents;return s;},{income:0,expense:0});}
export function openingAt(days:Days,date:string){let bal=0;for(const d of Object.keys(days).sort()){if(d>=date)break;const day=days[d],s=sums(day.items);if(day.opening!==null)bal=day.opening;bal+=s.income-s.expense;}return days[date]?.opening??bal;}
export type ReportPeriod='day'|'week'|'month'|'all'|'custom';
export type DateRange={start:string;end:string};
export function validateRange(start:string,end:string):DateRange{
 if(!validDate(start)||!validDate(end))throw Error('Enter valid dates in YYYY-MM-DD format.');
 if(start>end)throw Error('From date must be on or before To date.');
 return {start,end};
}
export function reportRange(days:Days,date:string,period:Exclude<ReportPeriod,'custom'>):DateRange{
 let start=date,end=date;
 const d=asDate(date);
 if(period==='week'){start=stepDate(date,-((d.getDay()+6)%7));end=stepDate(start,6);}
 if(period==='month'){start=dateKey(new Date(d.getFullYear(),d.getMonth(),1));end=dateKey(new Date(d.getFullYear(),d.getMonth()+1,0));}
 if(period==='all'){const dates=Object.keys(days).sort();start=dates[0]??date;end=dates[dates.length-1]??date;}
 return validateRange(start,end);
}
export function aggregateRange(days:Days,start:string,end:string){
 validateRange(start,end);
 let income=0,expense=0;
 for(const [key,v] of Object.entries(days))if(key>=start&&key<=end){const s=sums(v.items);income+=s.income;expense+=s.expense;}
 const opening=openingAt(days,start),last=sums(days[end]?.items??[]);
 const closing=openingAt(days,end)+last.income-last.expense;
 return {income,expense,start,end,opening,closing,net:income-expense,adjustments:closing-opening-(income-expense)};
}
export type TrendBucket=DateRange&{income:number;expense:number};
const dayOrdinal=(date:string)=>Date.parse(date+'T00:00:00Z')/86400000;
const ordinalDate=(n:number)=>new Date(n*86400000).toISOString().slice(0,10);
// Equal-duration groups (except a possibly shorter final group) retain every
// selected date, including zero-activity days, without rendering hundreds of bars.
export function trendBuckets(days:Days,start:string,end:string,maxGroups=9){
 validateRange(start,end);
 if(!Number.isSafeInteger(maxGroups)||maxGroups<1||maxGroups>31)throw Error('Invalid chart size.');
 const first=dayOrdinal(start),last=dayOrdinal(end),span=last-first+1;
 const groupDays=Math.ceil(span/maxGroups);
 const buckets:TrendBucket[]=Array.from({length:Math.ceil(span/groupDays)},(_,i)=>({
  start:ordinalDate(first+i*groupDays),end:ordinalDate(Math.min(last,first+(i+1)*groupDays-1)),income:0,expense:0
 }));
 for(const [date,day] of Object.entries(days)){
  if(date<start||date>end)continue;
  const b=buckets[Math.floor((dayOrdinal(date)-first)/groupDays)],total=sums(day.items);
  b.income+=total.income;b.expense+=total.expense;
 }
 return {buckets,groupDays};
}
export function trendCeiling(buckets:TrendBucket[]){
 const largest=Math.max(0,...buckets.flatMap(b=>[b.income,b.expense]));
 if(largest===0)return 100;
 const magnitude=10**Math.floor(Math.log10(largest));
 return ([1,2,5,10].find(v=>v*magnitude>=largest)??10)*magnitude;
}
export function aggregate(days:Days,date:string,period:'day'|'week'|'month'){
 const {start,end}=reportRange(days,date,period);
 return aggregateRange(days,start,end);
}
export const batchKey=(date:string,batch:number)=>date+':'+batch;
export function savedBatchDetails(day:Day){
 return batches(day).map(number=>{const items=batchContext(day,number).items;return {number,items,...sums(items),savedAt:items[0]?.savedAt};});
}
export const nextBatch = (d:Day) => Math.max(0,...d.items.map(x=>x.batch||0))+1;
export const batches = (d:Day) => [...new Set(d.items.map(x=>x.batch).filter((v):v is number=>v!==undefined))].sort((a,b)=>a-b);
// An open batch consists only of unsubmitted entries. Editing a saved batch
// never opens, moves or finalizes the current batch.
export function batchContext(d:Day,editing:number|null){
 return {editing,number:editing??nextBatch(d),items:d.items.filter(x=>editing===null?x.batch===undefined:x.batch===editing)};
}
export function makeEntry(name:string,value:string,type:Kind):Entry{
 const label=name.trim();if(!label||label.length>160)throw Error('Enter an item name (up to 160 characters).');
 return {id:Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)+'-'+Math.random().toString(36).slice(2),name:label,type,cents:parseAmount(value)};
}
export function finishBatch(day:Day,batch:number|null,pending?:Entry){
 const next=clone(day);if(pending){if(batch!==null)pending={...pending,batch};next.items.push(pending);}
 const n=batch??nextBatch(next);const items=next.items.filter(x=>batch===null?x.batch===undefined:x.batch===batch);
 if(!items.length)throw Error('Add at least one transaction first.');
 const stamp=new Date().toISOString();
 for(const x of items){x.batch=n;x.savedAt=stamp;}
 validateDay(next);return next;
}
export function sameContent(a:Day,b:Day){
 const shape=(x:Day)=>{const d=normDay(x);return JSON.stringify({opening:d.opening,items:d.items});};
 return shape(a)===shape(b);
}
// Pure reconciliation decision, separately tested. Never overwrites a dirty local record
// after the server revision changed unless content is identical.
export function reconcile(local:Day,dirty:boolean,remote:Day|null):'clean'|'send'|'conflict'|'receive' {
 if(!dirty)return 'receive';
 if(remote&&sameContent(local,remote))return 'clean';
 return local.revision===(remote?.revision??0)?'send':'conflict';
}

// Validate the server wire format before coercion or any SQLite write.
export function decodeCloudDay(raw:unknown):Day {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid cloud day.');
 const p=raw as Day;
 if(typeof p.closed!=='boolean'||!(p.opening===null||typeof p.opening==='number')||
    !Number.isSafeInteger(p.revision)||p.revision<1||!Array.isArray(p.items))throw Error('Invalid cloud day.');
 for(const x of p.items){
  if(!x||typeof x!=='object'||Array.isArray(x)||typeof x.id!=='string'||
     typeof x.name!=='string'||typeof x.cents!=='number'||!['income','expense'].includes(x.type)||
     (x.batch!==undefined&&typeof x.batch!=='number')||
     (x.savedAt!==undefined&&typeof x.savedAt!=='string'))throw Error('Invalid cloud entry.');
 }
 const day=normDay(p);validateDay(day);return day;
}
export function decodeCloudLedger(raw:unknown):Days {
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Invalid cloud ledger.');
 const days:Days={};
 for(const [date,value] of Object.entries(raw)){
  if(!validDate(date))throw Error('Invalid cloud date.');
  days[date]=decodeCloudDay(value);
 }
 return days;
}
