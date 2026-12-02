"use strict";
const origin="__API_ORIGIN__";
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const item=params.get("item"),workspace=params.get("workspace");
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
let image=null,objectUrl=null;
$("close").onclick=()=>window.close();
$("copy").onclick=async()=>{
  if(!image)return;
  try{
    await navigator.clipboard.write([new ClipboardItem({"image/png":image})]);
    $("status").textContent="Copied. Paste the photo sheet into your chat or another application.";
  }catch(error){
    $("status").textContent="Clipboard unavailable: "+error.message+". Right-click the preview and choose Copy image, or download it.";
  }
};
$("download").onclick=()=>{
  if(!objectUrl)return;
  const a=document.createElement("a");a.href=objectUrl;a.download="vinted-favourite-photos.png";a.click();
};
window.addEventListener("pagehide",()=>{if(objectUrl)URL.revokeObjectURL(objectUrl)});
(async()=>{
  if(!uuid.test(item||"")||!uuid.test(workspace||""))throw new Error("Invalid favourite request");
  const data=await chrome.storage.local.get(["bridgeToken"]);
  if(!data.bridgeToken)throw new Error("Pair Chrome with the dashboard first");
  const response=await fetch(origin+"/api/extension/favourites/"+item+"/export.png?workspace_id="+workspace,
    {headers:{Authorization:"Bearer "+data.bridgeToken},cache:"no-store"});
  if(!response.ok){
    let error="Dashboard returned HTTP "+response.status;
    try{error=(await response.json()).detail||error}catch{}
    throw new Error(error);
  }
  image=await response.blob();
  if(image.type!=="image/png"||!image.size)throw new Error("Invalid image export");
  objectUrl=URL.createObjectURL(image);
  $("preview").src=objectUrl;$("preview").hidden=false;
  $("copy").disabled=false;$("download").disabled=false;
  const total=Number(response.headers.get("X-Photos-Total")||0);
  const available=Number(response.headers.get("X-Photos-Available")||0);
  $("status").textContent=total===0?"No saved photos.":available<total
    ?available+"/"+total+" saved photos included. Missing photos are marked."
    :available+" saved photos included. Click Copy photos, then paste into your chat.";
})().catch(error=>{$("status").textContent=error.message});
