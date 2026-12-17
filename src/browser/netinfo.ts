const state=()=>({isConnected:navigator.onLine,isInternetReachable:navigator.onLine});
export default {fetch:async()=>state(),addEventListener:(fn:(s:ReturnType<typeof state>)=>void)=>{const cb=()=>fn(state());window.addEventListener('online',cb);window.addEventListener('offline',cb);cb();return()=>{window.removeEventListener('online',cb);window.removeEventListener('offline',cb);};}};
