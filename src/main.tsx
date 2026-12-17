import React from 'react';
import {createRoot} from 'react-dom/client';
import {initializeStorage} from './browser/sqlite';
import './style.css';
const root=createRoot(document.getElementById('root')!);
class Boundary extends React.Component<React.PropsWithChildren,{error:string}>{
 state={error:''};
 static getDerivedStateFromError(e:Error){return{error:e.message};}
 render(){return this.state.error?<main><h1>Ledger paused</h1><p>{this.state.error}</p><button onClick={()=>location.reload()}>Reopen ledger</button></main>:this.props.children;}
}
async function start(){
 await initializeStorage();
 const {default:App}=await import('./App');
 root.render(<Boundary><App/></Boundary>);
 if('serviceWorker' in navigator&&import.meta.env.PROD)navigator.serviceWorker.register(import.meta.env.BASE_URL+'sw.js').catch(()=>{});
}
start().catch(e=>root.render(<main><h1>Unable to open ledger</h1><p>{String(e?.message||e)}</p><button onClick={()=>location.reload()}>Retry</button></main>));
