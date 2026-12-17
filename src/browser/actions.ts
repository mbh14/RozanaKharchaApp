export function download(name:string,content:string,mime='application/json'){
 const blob=new Blob([content],{type:mime});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
export const Share={async share({title,message}:{title:string;message:string}){download('rozana-kharcha-backup-'+Date.now()+'.json',message);return {action:'sharedAction'};}};
type Action={text:string;style?:string;onPress?:()=>void};
export const Alert={alert(title:string,message='',buttons?:Action[]){
 const dialog=document.createElement('dialog');dialog.className='rk-alert';const h=document.createElement('h2');h.textContent=title;const p=document.createElement('p');p.textContent=message;dialog.append(h,p);
 const row=document.createElement('div');row.className='rk-alert-buttons';
 for(const action of buttons??[{text:'OK'}]){const button=document.createElement('button');button.textContent=action.text;button.className=action.style==='destructive'?'danger':action.style==='cancel'?'cancel':'';button.onclick=()=>{dialog.close();dialog.remove();action.onPress?.();};row.append(button);}
 dialog.append(row);dialog.addEventListener('cancel',()=>dialog.remove());document.body.append(dialog);dialog.showModal();
}};
