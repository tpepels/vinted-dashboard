// Runs only at the exact dashboard origin baked into this bridge package.
(() => {
  const origin="__API_ORIGIN__";
  if(window.top!==window||location.origin!==origin)return;
  for(const listener of globalThis.__resellerDashboardListeners||[])window.removeEventListener("message",listener);
  const updaterListener=async event=>{
    if(event.source!==window||event.origin!==origin||event.data?.type!=="reseller-bridge-update-request")return;
    const {id,mode,enabled}=event.data;
    if(typeof id!=="string"||id.length>100||!["status","manual","set-auto"].includes(mode))return;
    if(!chrome.runtime?.id)return; // invalidated by an in-place reload
    try{
      const result=await chrome.runtime.sendMessage({type:"bridge-updater",mode,enabled});
      window.postMessage({type:"reseller-bridge-update-response",id,result},origin);
    }catch{
      // The old isolated world can disappear during a runtime.reload().
      // The dashboard will poll the fresh worker rather than accept stale data.
    }
  };
  const copyListener=async event=>{
    if(event.source!==window||event.origin!==origin||event.data?.type!=="reseller-favourite-copy-request"||!chrome.runtime?.id)return;
    const {id,itemId,workspaceId}=event.data;
    const valid=value=>typeof value==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
    if(typeof id!=="string"||id.length>100||!valid(itemId)||!valid(workspaceId))return;
    try{
      const result=await chrome.runtime.sendMessage({type:"bridge-favourite-copy",itemId,workspaceId});
      window.postMessage({type:"reseller-favourite-copy-response",id,result},origin);
    }catch{}
  };
  globalThis.__resellerDashboardListeners=[updaterListener,copyListener];
  for(const listener of globalThis.__resellerDashboardListeners)window.addEventListener("message",listener);
  window.postMessage({type:"reseller-bridge-update-ready"},origin);
})();
