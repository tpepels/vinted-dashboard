const API_ORIGIN="__API_ORIGIN__";
const VINTED_PATTERNS=chrome.runtime.getManifest().content_scripts[0].matches.slice();
const SYNC_ALARM="reseller-vinted-sync";
const SYNC_INTERVAL_MS=2*60*60*1000;
const VINTED_ACCESS_COOLDOWN_MS=24*60*60*1000;
const AGE_JOB_ALARM="reseller-vinted-age-job";
const AGE_CACHE_KEY="vintedListingPageAgeCacheV2";
const AGE_FAILURES_KEY="vintedAgeScanFailuresV1";
const AGE_JOB_KEY="vintedAgeBurstJobV2";
const AGE_WORKERS=4;
const AGE_WAVES_PER_EVENT=8;
const AGE_NAVIGATION_MIN_INTERVAL_MS=1800;
const AGE_RATE_LIMIT_BASE_COOLDOWN_MS=30*60*1000;
const AGE_RATE_LIMIT_MAX_COOLDOWN_MS=6*60*60*1000;
const API_RATE_LIMIT_COOLDOWN_MS=60*60*1000;
const AGE_FAILURE_COOLDOWN_MS=24*60*60*1000;
const AGE_JOB_WATCHDOG_MS=240000;
const CONTENT_PROTOCOL=20;
// Keep these bounded presets identical in the background and content contexts.
const AGE_RECOVERY_PRESETS=Object.freeze({
  normal:Object.freeze({budget:3,spacing:6000}),
  moderate:Object.freeze({budget:24,spacing:15000}),
  fast:Object.freeze({budget:48,spacing:10000}),
  maximum:Object.freeze({budget:72,spacing:6000}),
});
function recoverySpeed(value){
  return typeof value==="string"&&Object.hasOwn(AGE_RECOVERY_PRESETS,value)?value:"normal";
}
// Migrate the old checkbox without resetting an already enabled recovery.
function savedRecoverySpeed(data){
  return data.ageRecoverySpeed===undefined
    ?(data.acceleratedAgeRecovery===true?"moderate":"normal")
    :recoverySpeed(data.ageRecoverySpeed);
}

const DIAGNOSTIC_LOG_KEY="bridgeDiagnosticLogV1";
const DIAGNOSTIC_LOG_LIMIT=160;
const LOST_MESSAGE_CHANNEL=/A listener indicated an asynchronous response|message (?:port|channel) closed|The message port closed before a response was received/i;
const MISSING_MESSAGE_RECEIVER=/Receiving end does not exist|Could not establish connection/i;
let syncInFlight=null;
let manualSyncTask=null;
// Keep the actual Vinted error if the page disappears before polling completes.
let activeCollectionContext=null;
let ageJobInFlight=null;
let lastAgeNavigationAt=0;
let ageNavigationChain=Promise.resolve();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Temporary local-only diagnostic trace; never store request/response bodies or credentials.
let diagnosticWrite=Promise.resolve();
function safeDiagnosticText(value){
  return String(value??"")
    .replace(/Bearer\s+[^\s]+/gi,"Bearer [redacted]")
    .replace(/(authorization|cookie|password|bridgeToken|access_token|pairing.?code|token)\s*[:=]\s*["']?[^\s,"'}]+/gi,"$1=[redacted]")
    .replace(/https?:\/\/[^\s"'<>]+/gi,raw=>{
      try{
        const url=new URL(raw);
        return url.origin+url.pathname.replace(/\/(items|users|member|inbox)\/\d+/g,"/$1/[id]");
      }catch{return "[url]"}
    }).slice(0,600);
}
function logDiagnostic(stage,detail="",level="info"){
  const line=new Date().toISOString()+" ["+level.toUpperCase()+"] "
    +safeDiagnosticText(stage)+(detail?": "+safeDiagnosticText(detail):"");
  diagnosticWrite=diagnosticWrite.catch(()=>{}).then(async()=>{
    const saved=await chrome.storage.local.get([DIAGNOSTIC_LOG_KEY]);
    const lines=Array.isArray(saved?.[DIAGNOSTIC_LOG_KEY])?saved[DIAGNOSTIC_LOG_KEY]:[];
    await chrome.storage.local.set({[DIAGNOSTIC_LOG_KEY]:[...lines,line].slice(-DIAGNOSTIC_LOG_LIMIT)});
  }).catch(()=>{});
  return diagnosticWrite;
}
async function getDiagnostics(){
  await diagnosticWrite;
  const data=await chrome.storage.local.get([DIAGNOSTIC_LOG_KEY]);
  return Array.isArray(data?.[DIAGNOSTIC_LOG_KEY])?data[DIAGNOSTIC_LOG_KEY]:[];
}
async function clearDiagnostics(){
  diagnosticWrite=diagnosticWrite.catch(()=>{}).then(()=>chrome.storage.local.remove([DIAGNOSTIC_LOG_KEY]));
  await diagnosticWrite;
}

async function stored(){return await chrome.storage.local.get(["bridgeToken","bridgeWorkspace","syncStatus","vintedOrigin",AGE_FAILURES_KEY,AGE_JOB_KEY])}
async function authHeaders(){const data=await stored();if(!data.bridgeToken)throw new Error("Pair this extension with your dashboard first.");return{"Authorization":"Bearer "+data.bridgeToken,"Content-Type":"application/json"}}
async function api(path,options={}){
  const headers=Object.assign({},await authHeaders(),options.headers||{});
  let response;
  try{response=await fetch(API_ORIGIN+path,Object.assign({},options,{headers}));}
  catch(error){await logDiagnostic("dashboard.network.error",path+" "+String(error?.message||error),"error");throw error}
  let body={};try{body=await response.json()}catch{}
  if(!response.ok){
    await logDiagnostic("dashboard.http.error",path+" HTTP "+response.status,"error");
    throw new Error(body.detail||("Dashboard returned HTTP "+response.status));
  }
  return body;
}
async function waitForTab(tabId,timeout=20000){const start=Date.now();while(Date.now()-start<timeout){const tab=await chrome.tabs.get(tabId);if(tab.status==="complete")return tab;await sleep(300)}throw new Error("Vinted tab did not finish loading.")}
async function message(tabId,payload){try{return await chrome.tabs.sendMessage(tabId,payload)}catch(error){if(!String(error?.message||error).includes("Receiving end does not exist"))throw error;await chrome.scripting.executeScript({target:{tabId},files:["vinted_age.js","content.js"]});await sleep(250);return await chrome.tabs.sendMessage(tabId,payload)}}
// Both scheduled and manual checks can own a short-lived background tab.
// A scheduled check always uses its own tab to avoid interfering with browsing.
function allowedVintedOrigin(raw){
  try{
    const url=new URL(String(raw||""));
    if(url.protocol!=="https:"||url.username||url.password||url.port)return null;
    const allowed=VINTED_PATTERNS.some(pattern=>new URL(pattern.replace(/\*$/,"")).origin===url.origin);
    return allowed?url.origin:null;
  }catch{return null}
}
// A first "complete" can precede Vinted's client-side authentication redirect.
async function waitForStableSyncTab(tabId,timeout=30000){
  const deadline=Date.now()+timeout;
  let readySince=null,lastUrl=null;
  while(Date.now()<deadline){
    const tab=await chrome.tabs.get(tabId);
    const url=String(tab.url||"");
    if(tab.status==="complete"&&!tab.pendingUrl&&allowedVintedOrigin(url)){
      if(url!==lastUrl||readySince===null)readySince=Date.now();
      if(Date.now()-readySince>=3000)return tab;
    }else readySince=null;
    lastUrl=url;
    await sleep(300);
  }
  throw new Error("Vinted tab did not settle after navigation. No inventory request was made.");
}
async function createSyncTab(preferredOrigin=null){
  const data=await chrome.storage.local.get(["vintedOrigin","vintedAccountId"]);
  const origin=allowedVintedOrigin(preferredOrigin)||allowedVintedOrigin(data?.vintedOrigin)||"https://www.vinted.pt";
  const id=String(data?.vintedAccountId||"");
  const path=/^[0-9]{1,20}$/.test(id)?"/member/"+id:"/";
  const created=await chrome.tabs.create({url:origin+path,active:false});
  if(created?.id==null)throw new Error("Chrome could not open a Vinted tab for this update.");
  try{
    // Prevent Chrome memory-saving tab discards during the owned collection.
    if(typeof chrome.tabs.update==="function")await chrome.tabs.update(created.id,{autoDiscardable:false}).catch(()=>{});
    return{tab:await waitForStableSyncTab(created.id),temporary:true};
  }catch(error){
    // Never leave an unsuccessful temporary navigation behind.
    try{await chrome.tabs.remove(created.id)}catch{}
    throw error;
  }
}
async function vintedTab(reason="periodic"){
  if(reason==="periodic")return createSyncTab();
  const tabs=await chrome.tabs.query({url:VINTED_PATTERNS});
  const candidates=tabs.filter(tab=>tab?.id!=null);
  const complete=candidates.filter(tab=>tab.status==="complete");
  // Multiple browsing tabs or a favourites page may navigate during manual
  // collection. Use one owned stable worker instead of borrowing either tab.
  const ready=complete.find(tab=>tab.active)||complete[0];
  const preferred=ready||candidates.find(tab=>tab.active)||candidates[0];
  if(candidates.length>1||/\/favou?rites(?:\/|$)/i.test(new URL(preferred?.url||"https://www.vinted.pt/").pathname)){
    const preferredOrigin=allowedVintedOrigin(preferred?.url);
    // Keep an explicitly opened item as a priority hint, without navigating
    // or issuing requests from the user's browsing tab.
    const viewed=[preferred,...complete].find(tab=>tab&&allowedVintedOrigin(tab.url)===preferredOrigin&&/\/items\/\d+(?:-|$)/.test(new URL(tab.url).pathname));
    const priorityId=viewed?new URL(viewed.url).pathname.match(/\/items\/(\d+)(?:-|$)/)?.[1]:null;
    return {...await createSyncTab(preferredOrigin),priorityId};
  }
  if(ready)return{tab:ready,temporary:false};
  if(candidates.length){
    const loading=candidates.find(tab=>tab.active)||candidates[0];
    return{tab:await waitForTab(loading.id,30000),temporary:false};
  }
  return createSyncTab();
}
async function probeCurrentContentScript(tab){
  let response=null;
  try{
    response=await chrome.tabs.sendMessage(tab.id,{type:"bridge-content-protocol"});
  }catch(error){
    if(!MISSING_MESSAGE_RECEIVER.test(String(error?.message||error))){
      await logDiagnostic("content.probe.error",error?.stack||error?.message||error,"error");
      throw new Error("The Vinted tab's bridge could not respond.");
    }
    await logDiagnostic("content.probe.missing","Injecting current listener");
    // Inject only when there is no listener. Never inject alongside an old
    // listener, since that can duplicate requests and responses.
    await chrome.scripting.executeScript({
      target:{tabId:tab.id},files:["vinted_age.js","content.js"],
    });
    response=await chrome.tabs.sendMessage(tab.id,{type:"bridge-content-protocol"});
  }
  if(Number(response?.protocol)===CONTENT_PROTOCOL)return tab;
  throw new Error("Vinted tab is using an older extension script.");
}
async function ensureCurrentContentScript(tab,reason="periodic",temporary=false){
  try{return await probeCurrentContentScript(tab)}
  catch(error){
    await logDiagnostic("content.probe.retry",error?.message||error,"warn");
    if(reason!=="manual"&&!temporary)throw error;
    // The caller explicitly requested an update or owns this temporary tab:
    // refresh a stale or disconnected
    // content script once, without requiring a separate browser action.
    await chrome.tabs.reload(tab.id);
    // Allow Chrome to enter the loading state before polling for completion.
    await sleep(300);
    const reloaded=temporary?await waitForStableSyncTab(tab.id):await waitForTab(tab.id,30000);
    return await probeCurrentContentScript(reloaded);
  }
}
async function collectFromVintedTab(tab,reason,ageEvidence={},speed="normal",priorityId=null){
  // Long-lived sendMessage replies are dropped after the Vinted fetch has
  // taken about 25 seconds. Each IPC request now returns immediately; the
  // actual scrape continues once in the content script and can be polled.
  const jobId=String(Date.now())+"-"+String(Math.random()).slice(2);
  let collection = null;
  try {
    const started = await api("/api/extension/collection-start",{method:"POST"});
    if(started?.collection_id && Number.isFinite(started.started_at))collection=started;
  }catch(error){await logDiagnostic("collection.identity.unavailable",String(error?.message||error),"warn")}
  activeCollectionContext={tabId:tab.id,jobId,collection,reportedFailure:null,favouritesSaved:0,favouriteIds:new Set()};
  await logDiagnostic("collect.start","tab="+tab.id+" job="+jobId+" reason="+reason);
  let started;
  try{
    started=await message(tab.id,{type:"collect-vinted-start",reason,job_id:jobId,age_evidence:ageEvidence,recovery_speed:recoverySpeed(speed),priority_id:priorityId});
  }catch(error){
    await logDiagnostic("collect.start.channel.error",error?.message||error,"error");
    throw error;
  }
  if(!started?.ok)throw new Error(started?.error||"Could not start Vinted collection");
  const limit=Date.now()+12*60*1000;
  while(Date.now()<limit){
    await sleep(1200);
    let response;
    try{
      response=await chrome.tabs.sendMessage(tab.id,{type:"collect-vinted-result",job_id:jobId});
    }catch(error){
      await logDiagnostic("collect.poll.channel.error",error?.stack||error?.message||error,"error");
      // Never restart after losing a port: a second scrape doubles requests.
      // If the Vinted script already reported an API error, preserve that
      // instead of replacing HTTP 401 with the subsequent Chrome frame error.
      const reported=activeCollectionContext?.tabId===tab.id
        ? activeCollectionContext.reportedFailure:null;
      if(reported){
        await logDiagnostic("collect.reported.failure",reported.error,"error");
        return {...reported,ok:false,error:reported.error+" (Vinted tab connection also closed.)"};
      }
      // The independent favourites checkpoints survive this failure.
      const saved=activeCollectionContext?.favouritesSaved||0;
      throw new Error("Vinted collection connection was interrupted: "+String(error?.message||error)
        +(saved?" ("+saved+" favourites already saved to the dashboard.)":""));
    }
    if(response?.ok&&response.state==="running")continue;
    if(!response?.ok&&/lost its context/.test(String(response?.error||""))){
      try{
        const live=await chrome.tabs.get(tab.id);
        const location=new URL(String(live?.url||""));
        await logDiagnostic("collect.context.lost","tab="+tab.id+" path="+location.pathname+" status="+live?.status,"error");
      }catch(error){await logDiagnostic("collect.context.lost","tab missing: "+String(error?.message||error),"error")}
      const reported=activeCollectionContext?.tabId===tab.id?activeCollectionContext.reportedFailure:null;
      if(reported){
        await logDiagnostic("collect.reported.failure",reported.error,"error");
        return {...reported,ok:false,error:reported.error+" (Vinted tab reloaded during collection.)"};
      }
    }
    await logDiagnostic(response?.ok?"collect.reply.ok":"collect.reply.error",
      response?.ok?"Snapshot received":response?.error||"Empty reply",
      response?.ok?"info":"error");
    if(response?.ok&&response.snapshot&&collection){
      response.snapshot.collection_id=collection.collection_id;
      response.snapshot.collection_started_at=collection.started_at;
    }
    return response;
  }
  throw new Error("Vinted collection exceeded 12 minutes; no partial inventory was uploaded.");
}
async function stopLegacyAgeScan(){
  // Older versions may have stored an aggressive multi-tab scan. Cancel it
  // permanently, including any already-open minimized worker window.
  try{
    const data=await chrome.storage.local.get([AGE_JOB_KEY]);
    const job=data?.[AGE_JOB_KEY];
    if(job?.window_id!=null)await closeAgeWorkerWindow(job);
    await chrome.storage.local.remove([AGE_JOB_KEY]);
    await chrome.alarms.clear(AGE_JOB_ALARM);
  }catch{}
}
async function waitForAgeNavigationSlot(){
  const task=ageNavigationChain.then(async()=>{
    const delay=AGE_NAVIGATION_MIN_INTERVAL_MS-(Date.now()-lastAgeNavigationAt);
    if(delay>0)await sleep(delay);
    lastAgeNavigationAt=Date.now();
  });
  ageNavigationChain=task.catch(()=>{});
  return task;
}

async function readRenderedAgeFromTab(tab,item){
  const target=new URL(String(item.url||""));
  if(!target.hostname.startsWith("www.vinted."))return{age:null,rate_limited:false,challenged:false};
  const current=await chrome.tabs.get(tab.id);
  if(String(current.url||"")!==target.href){
    await waitForAgeNavigationSlot();
    await chrome.tabs.update(tab.id,{url:target.href,active:false});
  }
  await waitForTab(tab.id,30000);
  const started=Date.now();
  while(Date.now()-started<12000){
    const result=await message(tab.id,{type:"read-vinted-uploaded-age",item_id:String(item.id)});
    if(result?.rate_limited||result?.challenged){
      return{
        age:null,
        rate_limited:Boolean(result?.rate_limited),
        challenged:Boolean(result?.challenged),
      };
    }
    if(result?.ok&&result.age)return{age:result.age,rate_limited:false,challenged:false};
    await sleep(350);
  }
  return{age:null,rate_limited:false,challenged:false};
}

async function saveAgeBatchToCache(ages){
  const data=await chrome.storage.local.get([AGE_CACHE_KEY]);
  const cache=(data&&typeof data[AGE_CACHE_KEY]==="object"&&data[AGE_CACHE_KEY])||{};
  const observed=Date.now()/1000;
  for(const[id,age]of Object.entries(ages||{})){
    if(!age||age.seconds==null)continue;
    cache[String(id)]={
      listed_age_seconds:Number(age.seconds),
      listed_age_text:age.text||null,
      age_observed_at:observed,
    };
  }
  await chrome.storage.local.set({[AGE_CACHE_KEY]:cache});
}

function uniqueAgeItems(items){
  const byId=new Map();
  for(const item of(Array.isArray(items)?items:[])){
    if(!item?.id||!item?.url)continue;
    byId.set(String(item.id),{id:String(item.id),url:String(item.url)});
  }
  return [...byId.values()];
}

async function eligibleAgeScanItems(items,reason){
  const clean=uniqueAgeItems(items);
  if(reason==="manual")return clean;
  const data=await chrome.storage.local.get([AGE_FAILURES_KEY]);
  const failures=(data&&typeof data[AGE_FAILURES_KEY]==="object"&&data[AGE_FAILURES_KEY])||{};
  const now=Date.now();
  return clean.filter(item=>{
    const failedAt=Number(failures[String(item.id)]?.failed_at||0);
    return !failedAt||now-failedAt>=AGE_FAILURE_COOLDOWN_MS;
  });
}

async function updateAgeFailures(scanned,ages){
  const data=await chrome.storage.local.get([AGE_FAILURES_KEY]);
  const failures=(data&&typeof data[AGE_FAILURES_KEY]==="object"&&data[AGE_FAILURES_KEY])||{};
  const now=Date.now();
  for(const item of scanned){
    const id=String(item.id);
    if(ages[id])delete failures[id];
    else failures[id]={failed_at:now};
  }
  await chrome.storage.local.set({[AGE_FAILURES_KEY]:failures});
  return scanned.filter(item=>!ages[String(item.id)]).length;
}

// Reuse the single temporary scheduled-sync tab for at most one item
// navigation, after collection has finished. There is no worker window,
// new tab, independent sweep, alarm or additional detail request budget.
async function probeScheduledListingAge(tab,origin,listings){
  const candidates=listings.filter(row=>/^[0-9]+$/.test(String(row.id||""))
    &&["active","reserved","hidden"].includes(String(row.status||"active"))
    &&!row.listed_at
    &&!(row.listed_age_seconds!=null&&String(row.listed_age_source||"").startsWith("vinted_page")))
    .map(row=>({id:String(row.id),url:origin+"/items/"+row.id}));
  const data=await chrome.storage.local.get([AGE_FAILURES_KEY]);
  const failures=data?.[AGE_FAILURES_KEY]||{};
  const eligible=(await eligibleAgeScanItems(candidates,"periodic")).sort((a,b)=>
    Number(failures[a.id]?.failed_at||0)-Number(failures[b.id]?.failed_at||0));
  const item=eligible[0];
  if(!item)return{scanned:0,updated:0,failed:0,blocked:false};
  let result;
  try{result=await readRenderedAgeFromTab(tab,item)}
  catch(error){
    await updateAgeFailures([item],{});
    await logDiagnostic("ages.rendered.failed",String(error?.message||error),"warn");
    return{scanned:1,updated:0,failed:1,blocked:false};
  }
  const blocked=Boolean(result?.rate_limited||result?.challenged);
  const age=result?.age;
  if(!blocked&&age?.seconds!=null&&Number.isFinite(Number(age.seconds))&&Number(age.seconds)>=0){
    const row=listings.find(row=>String(row.id)===item.id);
    row.listed_age_seconds=Math.round(Number(age.seconds));
    row.listed_age_text=age.text||null;
    row.listed_age_source="vinted_page_uploaded";
    await saveAgeBatchToCache({[item.id]:age});
    await updateAgeFailures([item],{[item.id]:age});
    return{scanned:1,updated:1,failed:0,blocked:false};
  }
  await updateAgeFailures([item],{});
  return{scanned:1,updated:0,failed:1,blocked};
}

async function postAgeUpdates(ages){
  const rows=Object.entries(ages||{}).map(([external_id,age])=>({
    external_id,
    listed_age_seconds:Math.max(0,Math.round(Number(age.seconds)||0)),
    listed_age_text:age.text||null,
    observed_at:Date.now()/1000,
  }));
  let updated=0;
  for(let index=0;index<rows.length;index+=100){
    const result=await api("/api/extension/listing-ages",{
      method:"POST",
      body:JSON.stringify({ages:rows.slice(index,index+100)}),
    });
    updated+=Number(result.updated||0);
  }
  return updated;
}

async function updateAgeJobStatus(job,error=null){
  const data=await chrome.storage.local.get(["syncStatus"]);
  const previous=data?.syncStatus||{};
  const status={
    ...previous,
    age_scan_running:Boolean(job&&Array.isArray(job.remaining)&&job.remaining.length),
    age_scan_remaining:job?.remaining?.length||0,
    age_scan_scanned:Number(job?.scanned||0),
    age_scan_updated:Number(job?.updated||0),
    age_scan_failed:Number(job?.failed||0),
    age_scan_skipped:Number(job?.skipped||0),
    age_scan_cooldown_until:Number(job?.cooldown_until||0),
    age_scan_rate_limit_hits:Number(job?.rate_limit_hits||0),
    page_cooldown_until:Number(job?.cooldown_until||0),
    vinted_cooldown_until:0,
    age_scan_at:new Date().toISOString(),
  };
  if(error)status.age_scan_error=String(error);
  else if(job&&!job.last_error)status.age_scan_error=null;
  await chrome.storage.local.set({syncStatus:status});
  return status;
}

async function closeAgeWorkerWindow(job){
  if(job?.window_id!=null){
    try{await chrome.windows.remove(job.window_id)}catch{}
  }
}

async function ensureAgeWorkerTabs(job,batch){
  const ids=Array.isArray(job.tab_ids)?job.tab_ids:[];
  if(job.window_id!=null&&ids.length>=batch.length){
    try{
      const tabs=await Promise.all(ids.slice(0,batch.length).map(id=>chrome.tabs.get(id)));
      if(tabs.every(tab=>tab&&tab.id!=null&&tab.windowId===job.window_id))return tabs;
    }catch{}
  }

  await closeAgeWorkerWindow(job);
  const workerWindow=await chrome.windows.create({
    url:Array.from({length:batch.length},()=>"about:blank"),
    focused:false,
    state:"minimized",
  });
  let tabs=Array.isArray(workerWindow?.tabs)?workerWindow.tabs:[];
  if(tabs.length!==batch.length&&workerWindow?.id!=null){
    try{tabs=await chrome.tabs.query({windowId:workerWindow.id})}catch{}
  }
  if(tabs.length!==batch.length){
    if(workerWindow?.id!=null){
      try{await chrome.windows.remove(workerWindow.id)}catch{}
    }
    throw new Error("Chrome did not create the expected Vinted worker tabs.");
  }
  job.window_id=workerWindow.id;
  job.tab_ids=tabs.map(tab=>tab.id);
  await chrome.storage.local.set({[AGE_JOB_KEY]:job});
  return tabs;
}

async function renderedUploadedAgeWave(job,batch){
  const tabs=await ensureAgeWorkerTabs(job,batch);
  const results={};
  let rateLimited=false,challenged=false;
  await Promise.all(batch.map(async(item,index)=>{
    try{
      const result=await readRenderedAgeFromTab(tabs[index],item);
      if(result?.age)results[String(item.id)]=result.age;
      if(result?.rate_limited)rateLimited=true;
      if(result?.challenged)challenged=true;
    }catch{}
  }));
  return{ages:results,rate_limited:rateLimited,challenged};
}

async function startAgeJob(items,reason){
  const eligible=await eligibleAgeScanItems(items,reason);
  const data=await chrome.storage.local.get([AGE_JOB_KEY]);
  const existing=data?.[AGE_JOB_KEY];
  if(existing&&Array.isArray(existing.remaining)&&existing.remaining.length){
    const merged=new Map(existing.remaining.map(item=>[String(item.id),item]));
    for(const item of eligible)merged.set(String(item.id),item);
    existing.remaining=[...merged.values()];
    if(reason==="manual")existing.reason="manual";
    await chrome.storage.local.set({[AGE_JOB_KEY]:existing});
    chrome.alarms.create(AGE_JOB_ALARM,{when:Date.now()+500});
    await updateAgeJobStatus(existing);
    return{started:false,remaining:existing.remaining.length,scanned:existing.scanned||0,updated:existing.updated||0,failed:existing.failed||0,skipped:existing.skipped||0};
  }
  if(!eligible.length){
    return{started:false,remaining:0,scanned:0,updated:0,failed:0,skipped:uniqueAgeItems(items).length};
  }

  const job={
    version:2,
    reason,
    remaining:eligible,
    scanned:0,
    updated:0,
    failed:0,
    skipped:Math.max(0,uniqueAgeItems(items).length-eligible.length),
    window_id:null,
    tab_ids:[],
    started_at:new Date().toISOString(),
    last_error:null,
    rate_limit_hits:0,
    cooldown_until:0,
  };
  await chrome.storage.local.set({[AGE_JOB_KEY]:job});
  chrome.alarms.create(AGE_JOB_ALARM,{when:Date.now()+500});
  await updateAgeJobStatus(job);
  return{started:true,remaining:job.remaining.length,scanned:0,updated:0,failed:0,skipped:job.skipped};
}

async function finishAgeJob(job){
  await closeAgeWorkerWindow(job);
  await chrome.storage.local.remove([AGE_JOB_KEY]);
  const finished={...job,remaining:[]};
  await updateAgeJobStatus(finished);
  return finished;
}

async function processAgeJobWave(){
  if(ageJobInFlight)return ageJobInFlight;
  ageJobInFlight=(async()=>{
    const data=await chrome.storage.local.get([AGE_JOB_KEY]);
    let job=data?.[AGE_JOB_KEY];
    if(!job||!Array.isArray(job.remaining)||!job.remaining.length){
      if(job)await finishAgeJob(job);
      return{ok:true,remaining:0};
    }

    const now=Date.now();
    const cooldownUntil=Number(job.cooldown_until||0);
    if(cooldownUntil>now){
      await closeAgeWorkerWindow(job);
      job.window_id=null;
      job.tab_ids=[];
      await chrome.storage.local.set({[AGE_JOB_KEY]:job});
      await updateAgeJobStatus(job,"Vinted website rate limit detected; age scan is cooling down.");
      chrome.alarms.create(AGE_JOB_ALARM,{when:cooldownUntil});
      return{ok:true,paused:true,remaining:job.remaining.length,cooldown_until:cooldownUntil};
    }

    chrome.alarms.create(AGE_JOB_ALARM,{when:Date.now()+AGE_JOB_WATCHDOG_MS});
    let eventUpdated=0,eventFailed=0;
    try{
      for(let wave=0;wave<AGE_WAVES_PER_EVENT&&job.remaining.length;wave++){
        const adaptiveWorkers=Math.max(
          1,
          AGE_WORKERS-Math.min(AGE_WORKERS-1,Number(job.rate_limit_hits||0)),
        );
        const batch=job.remaining.slice(0,adaptiveWorkers);
        const waveResult=await renderedUploadedAgeWave(job,batch);
        const ages=waveResult.ages||{};
        await saveAgeBatchToCache(ages);
        const updated=await postAgeUpdates(ages);

        if(waveResult.rate_limited||waveResult.challenged){
          const succeeded=new Set(Object.keys(ages));
          const keepBatch=batch.filter(item=>!succeeded.has(String(item.id)));
          job.remaining=[...keepBatch,...job.remaining.slice(batch.length)];
          job.scanned=Number(job.scanned||0)+succeeded.size;
          job.updated=Number(job.updated||0)+updated;
          job.rate_limit_hits=Number(job.rate_limit_hits||0)+1;
          const cooldown=Math.min(
            AGE_RATE_LIMIT_MAX_COOLDOWN_MS,
            AGE_RATE_LIMIT_BASE_COOLDOWN_MS*(2**Math.max(0,job.rate_limit_hits-1)),
          );
          job.cooldown_until=Date.now()+cooldown;
          job.last_error=waveResult.rate_limited
            ?"Vinted website rate limit detected"
            :"Vinted anti-bot challenge detected";
          await closeAgeWorkerWindow(job);
          job.window_id=null;
          job.tab_ids=[];
          await chrome.storage.local.set({[AGE_JOB_KEY]:job});
          await updateAgeJobStatus(job,job.last_error+"; pausing the age scan.");
          chrome.alarms.create(AGE_JOB_ALARM,{when:job.cooldown_until});
          return{
            ok:true,
            paused:true,
            remaining:job.remaining.length,
            updated:eventUpdated+updated,
            failed:eventFailed,
            cooldown_until:job.cooldown_until,
          };
        }

        const failed=await updateAgeFailures(batch,ages);
        job.remaining=job.remaining.slice(batch.length);
        job.scanned=Number(job.scanned||0)+batch.length;
        job.updated=Number(job.updated||0)+updated;
        job.failed=Number(job.failed||0)+failed;
        job.last_error=null;
        job.cooldown_until=0;
        eventUpdated+=updated;
        eventFailed+=failed;
        await chrome.storage.local.set({[AGE_JOB_KEY]:job});
        await updateAgeJobStatus(job);
      }

      if(job.remaining.length){
        chrome.alarms.create(AGE_JOB_ALARM,{when:Date.now()+30000});
        return{ok:true,remaining:job.remaining.length,updated:eventUpdated,failed:eventFailed};
      }
      await finishAgeJob(job);
      return{ok:true,remaining:0,updated:eventUpdated,failed:eventFailed};
    }catch(error){
      job.last_error=error instanceof Error?error.message:String(error);
      await chrome.storage.local.set({[AGE_JOB_KEY]:job});
      await updateAgeJobStatus(job,job.last_error);
      chrome.alarms.create(AGE_JOB_ALARM,{when:Date.now()+30000});
      return{ok:false,remaining:job.remaining.length,error:job.last_error};
    }
  })();
  try{return await ageJobInFlight}finally{ageJobInFlight=null}
}

async function pair(code){const response=await fetch(API_ORIGIN+"/api/extension/pair",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:String(code||"").trim().toUpperCase(),extension_version:chrome.runtime.getManifest().version,device_name:"Chrome"})});let body={};try{body=await response.json()}catch{}if(!response.ok)throw new Error(body.detail||"Pairing failed");await chrome.storage.local.set({bridgeToken:body.token,bridgeWorkspace:body.workspace});return body}
async function unpair(){await stopLegacyAgeScan();await chrome.storage.local.remove(["bridgeToken","bridgeWorkspace","syncStatus","manualSyncProgress","vintedAccountId","vintedOrigin","lastSyncAttemptAt","lastSuccessfulSyncAt","acceleratedAgeRecovery","ageRecoverySpeed",AGE_CACHE_KEY,AGE_FAILURES_KEY,AGE_JOB_KEY])}
async function connectionStatus(){
  const data=await stored();
  const local=await chrome.storage.local.get(["manualSyncProgress","lastSyncAttemptAt","lastSuccessfulSyncAt","acceleratedAgeRecovery","ageRecoverySpeed"]);
  const progress=local.manualSyncProgress;
  const next_sync_at=Number(local.lastSyncAttemptAt||local.lastSuccessfulSyncAt||0)+SYNC_INTERVAL_MS;
  const recovery_speed=savedRecoverySpeed(local);
  const tabs=await chrome.tabs.query({url:VINTED_PATTERNS}).catch(()=>[]);
  const vinted_tab_open=tabs.some(tab=>tab?.id!=null);
  if(!data.bridgeToken)return{paired:false,status:data.syncStatus||null,apiOrigin:API_ORIGIN,vinted_tab_open,manualSyncProgress:progress,next_sync_at,recovery_speed};
  try{
    const remote=await api("/api/extension/status");
    return{paired:true,workspace:data.bridgeWorkspace,remote,status:data.syncStatus||null,apiOrigin:API_ORIGIN,vinted_tab_open,manualSyncProgress:progress,next_sync_at,recovery_speed};
  }catch(error){
    return{paired:true,workspace:data.bridgeWorkspace,status:data.syncStatus||null,error:error instanceof Error?error.message:String(error),apiOrigin:API_ORIGIN,vinted_tab_open,manualSyncProgress:progress,next_sync_at,recovery_speed};
  }
}

const BRIDGE_UPDATE_ALARM="reseller-bridge-update";
const BRIDGE_SYNC_RETRY_ALARM="reseller-sync-after-update";
const BRIDGE_UPDATER_HOST="com.reseller_dashboard.bridge_updater";
let bridgeUpdateTask=null;
let bridgeReloadPending=false;
const bridgeVersion=()=>chrome.runtime.getManifest().version;
function bridgeVersionParts(value){
  if(typeof value!=="string"||!/^\d{1,5}(?:\.\d{1,5}){0,3}$/.test(value))return null;
  const parts=value.split(".").map(Number);
  while(parts.length<4)parts.push(0);
  return parts;
}
function bridgeNewer(candidate,installed){
  const a=bridgeVersionParts(candidate),b=bridgeVersionParts(installed);
  if(!a||!b)return false;
  for(let i=0;i<4;i++){if(a[i]!==b[i])return a[i]>b[i]}
  return false;
}
function bridgeNative(request,hold=false){
  if(!chrome.runtime.getManifest().permissions?.includes("nativeMessaging")||
     typeof chrome.runtime.connectNative!=="function")return Promise.resolve(null);
  return new Promise((resolve,reject)=>{
    let port,settled=false,timer;
    const finish=(error,value,keep=false)=>{
      if(settled)return;
      settled=true;clearTimeout(timer);
      if(!keep&&port)try{port.disconnect()}catch{}
      if(error)reject(error);else resolve(value);
    };
    try{
      port=chrome.runtime.connectNative(BRIDGE_UPDATER_HOST);
      port.onMessage.addListener(reply=>{
        const keep=hold&&reply?.ok===true;
        finish(null,{reply,port:keep?port:null},keep);
      });
      port.onDisconnect.addListener(()=>{
        const message=chrome.runtime.lastError?.message||"Native updater disconnected";
        if(/native messaging host not found|specified native messaging host not found|access to the specified native messaging host is forbidden/i.test(message))
          finish(null,null);
        else finish(new Error(message));
      });
      timer=setTimeout(()=>finish(new Error("Native updater timed out")),90000);
      port.postMessage(request);
    }catch(error){finish(error)}
  });
}
async function withBridgeSyncLease(callback){
  let lease=null;
  try{
    lease=await bridgeNative({op:"sync-begin",version:bridgeVersion()},true);
    if(lease&&!lease.reply?.ok)return{ok:false,error:lease.reply?.error||"Bridge update pending"};
    return await callback();
  }catch(error){
    return{ok:false,error:"Chrome bridge updater: "+String(error?.message||error)};
  }finally{if(lease?.port)try{lease.port.disconnect()}catch{}}
}
function scheduleBridgeCheck(delay=0.5){
  chrome.alarms.create(BRIDGE_UPDATE_ALARM,{delayInMinutes:delay,periodInMinutes:30});
}
function reloadBridge(){
  bridgeReloadPending=true;
  // Reply to the dashboard first. The reloaded worker will verify the staged
  // package and report its running version without contacting Vinted.
  setTimeout(()=>chrome.runtime.reload(),200);
}
async function bridgeUpdateWork(mode){
  const installed=bridgeVersion();
  const local=await chrome.storage.local.get(["bridgeAutoUpdate","bridgeUpdateRequested","bridgeToken"]);
  const result={ok:true,installed,auto:local.bridgeAutoUpdate!==false,paired:Boolean(local.bridgeToken),supported:false};
  const native=await bridgeNative({op:"status"});
  if(!native){
    await chrome.storage.local.remove(["bridgeUpdateRequested"]);
    return{...result,state:"setup-required"};
  }
  if(!native.reply?.ok)return{...result,state:"error",error:native.reply?.error||"Native updater unavailable"};
  const status=native.reply;
  result.supported=true;
  if(status.rolled_back)result.rolled_back=status.rolled_back;
  if(status.disk_version!==installed){
    reloadBridge();
    return{...result,state:"reloading"};
  }
  if(status.pending){
    if(status.pending.target!==installed)return{...result,state:"error",error:"Unexpected staged version"};
    try{
      if(local.bridgeToken){
        const heartbeat=await api("/api/extension/heartbeat",{
          method:"POST",body:JSON.stringify({extension_version:installed}),signal:AbortSignal.timeout(15000)
        });
        if(!heartbeat.ok)throw new Error("Dashboard did not confirm the bridge");
        result.latest=heartbeat.latest_version;
      }
      const confirmed=await bridgeNative({op:"confirm",version:installed});
      if(!confirmed?.reply?.ok)throw new Error(confirmed?.reply?.error||"Update verification failed");
      await chrome.storage.local.remove(["bridgeUpdateRequested"]);
      await logDiagnostic("bridge.update.verified","version="+installed);
    }catch(error){
      scheduleBridgeCheck();
      return{...result,state:"verifying",error:String(error?.message||error)};
    }
  }
  if(local.bridgeToken&&!result.latest){
    try{
      const remote=await api(mode==="auto"?"/api/extension/heartbeat":"/api/extension/status",mode==="auto"?{method:"POST",body:JSON.stringify({extension_version:installed}),signal:AbortSignal.timeout(15000)}:{signal:AbortSignal.timeout(15000)});
      result.latest=remote.latest_version;
    }catch(error){return{...result,state:"error",error:String(error?.message||error)}}
  }
  if(!result.latest)return{...result,state:"not-paired"};
  const available=bridgeNewer(result.latest,installed);
  result.available=available;
  if(!available){
    await chrome.storage.local.remove(["bridgeUpdateRequested"]);
    return{...result,state:"current"};
  }
  const manual=mode==="manual"||local.bridgeUpdateRequested===true;
  if(status.rolled_back===result.latest&&!manual)
    return{...result,state:"rolled-back"};
  if(!manual&&(mode!=="auto"||!result.auto))return{...result,state:"available"};
  // This flag blocks the local sync gate; the native host also checks shared
  // leases from any other profile loading the same unpacked directory.
  const updated=await bridgeNative({op:"install",version:result.latest,manual});
  if(updated?.reply?.busy){
    if(manual)await chrome.storage.local.set({bridgeUpdateRequested:true});
    scheduleBridgeCheck();
    return{...result,state:"waiting"};
  }
  if(!updated?.reply?.ok){
    await chrome.storage.local.remove(["bridgeUpdateRequested"]);
    return{...result,state:"error",error:updated?.reply?.error||"Update installation failed"};
  }
  await chrome.storage.local.remove(["bridgeUpdateRequested"]);
  await logDiagnostic("bridge.update.staged","version="+result.latest);
  reloadBridge();
  return{...result,state:"reloading"};
}
async function bridgeUpdate(mode="status",enabled){
  if(mode==="set-auto"){
    if(typeof enabled!=="boolean")throw new Error("Invalid automatic update preference");
    await chrome.storage.local.set({bridgeAutoUpdate:enabled});
    mode=enabled?"auto":"status";
  }
  if(bridgeReloadPending)return{ok:true,installed:bridgeVersion(),state:"reloading",supported:true};
  if(mode==="manual"){
    await chrome.storage.local.set({bridgeUpdateRequested:true});
    scheduleBridgeCheck();
  }
  if(syncInFlight||ageJobInFlight||manualSyncTask){
    const local=await chrome.storage.local.get(["bridgeAutoUpdate","bridgeUpdateRequested"]);
    return{ok:true,installed:bridgeVersion(),state:"waiting",auto:local.bridgeAutoUpdate!==false,
      requested:local.bridgeUpdateRequested===true};
  }
  if(bridgeUpdateTask)return bridgeUpdateTask;
  bridgeUpdateTask=bridgeUpdateWork(mode).catch(async error=>{
    const message=String(error?.message||error);
    await logDiagnostic("bridge.update.error",message,"warn");
    return{ok:false,installed:bridgeVersion(),state:"error",error:message};
  }).finally(()=>{bridgeUpdateTask=null});
  return bridgeUpdateTask;
}
async function ensureBridgeDashboardScript(){
  try{
    const pattern=chrome.runtime.getManifest().content_scripts[1]?.matches?.[0];
    if(!pattern)return;
    const tabs=await chrome.tabs.query({url:pattern});
    for(const tab of tabs){
      if(tab.id==null||new URL(tab.url).origin!==new URL(API_ORIGIN).origin)continue;
      try{await chrome.scripting.executeScript({target:{tabId:tab.id},files:["dashboard_update.js"]})}catch{}
    }
  }catch{}
}
function bridgeUpdaterStartup(){
  if(!chrome.runtime.getManifest().permissions?.includes("nativeMessaging")||
     typeof chrome.runtime.connectNative!=="function")return;
  scheduleBridgeCheck();
  void bridgeUpdate("auto").finally(()=>ensureBridgeDashboardScript());
}

// Every trigger shares the same in-flight promise and persisted attempt gate.
function runSync(reason="manual"){
  if(syncInFlight)return syncInFlight;
  if(bridgeUpdateTask||bridgeReloadPending){
    // A check or reload must not consume the next due sync interval.
    if(reason==="periodic"){
      chrome.alarms.create(BRIDGE_SYNC_RETRY_ALARM,{delayInMinutes:1});
      return Promise.resolve({ok:true,sync_deferred_for_update:true});
    }
    return Promise.resolve({ok:false,error:"Chrome bridge update in progress; try again after the update check"});
  }
  syncInFlight=withBridgeSyncLease(async()=>{
    const result=await runGuardedSync(reason);
    // Settle manual progress while the native lease and in-flight gate are
    // still held. Reload cannot strand a completed progress record.
    const progress=(await chrome.storage.local.get(["manualSyncProgress"])).manualSyncProgress;
    if(progress?.state==="running"){
      await chrome.storage.local.set({manualSyncProgress:{
        state:"done",started_at:progress.started_at,finished_at:Date.now(),result
      }});
    }
    return result;
  }).then(result=>{
    if(reason==="periodic"&&result?.ok===false&&/bridge update|updater/i.test(result.error||""))
      chrome.alarms.create(BRIDGE_SYNC_RETRY_ALARM,{delayInMinutes:1});
    return result;
  }).finally(()=>{
    syncInFlight=null;
    void chrome.storage.local.get(["bridgeUpdateRequested"]).then(data=>{
      if(data.bridgeUpdateRequested)scheduleBridgeCheck();
    }).catch(()=>{});
  });
  return syncInFlight;
}
async function runGuardedSync(reason){
  const statusData=await chrome.storage.local.get(["syncStatus","lastSyncAttemptAt","lastSuccessfulSyncAt","acceleratedAgeRecovery","ageRecoverySpeed"]);
  const previousStatus=statusData?.syncStatus||{};
  const lastAttempt=Number(statusData?.lastSyncAttemptAt||statusData?.lastSuccessfulSyncAt||0);
  const apiCooldownUntil=Number(previousStatus.api_cooldown_until||0);
  const pageCooldownUntil=Number(previousStatus.page_cooldown_until||0);
  const until=Math.max(apiCooldownUntil,pageCooldownUntil,Number(previousStatus.vinted_cooldown_until||0));
  if(until>Date.now()){
    return{...previousStatus,ok:true,reason,sync_skipped_for_api_cooldown:true,
      api_cooldown_until:apiCooldownUntil,page_cooldown_until:pageCooldownUntil,next_sync_at:until};
  }
  if(lastAttempt>0&&Date.now()-lastAttempt<SYNC_INTERVAL_MS){
    return{...previousStatus,ok:true,reason,sync_skipped_for_interval:true,next_sync_at:lastAttempt+SYNC_INTERVAL_MS};
  }
  // Persist before any Vinted navigation, even when the collection fails.
  const attemptedAt=Date.now();
  await chrome.storage.local.set({lastSyncAttemptAt:attemptedAt});
  // Re-anchor the same alarm to the actual attempt, not its completion time.
  chrome.alarms.create(SYNC_ALARM,{when:attemptedAt+SYNC_INTERVAL_MS,periodInMinutes:120});
    let temporary=null;
    await logDiagnostic("sync.start","reason="+reason+" bridge="+chrome.runtime.getManifest().version);
    try{
      if(!(await stored()).bridgeToken)throw new Error("Pair this extension with your dashboard first.");
      const found=await vintedTab(reason);
      temporary=found.temporary?found.tab.id:null;
      let tab=found.tab;
      await logDiagnostic("sync.tab","tab="+tab.id+" temporary="+Boolean(found.temporary));
      tab=await ensureCurrentContentScript(tab,reason,temporary!==null);
      await logDiagnostic("sync.content.ready","tab="+tab.id);
      const tabUrl=new URL(String(tab.url||""));
      if(!tabUrl.hostname.startsWith("www.vinted."))throw new Error("Open and sign in to Vinted first.");
      await chrome.storage.local.set({vintedOrigin:tabUrl.origin});
      let ageEvidence={};
      try{
        const saved=await api("/api/extension/listing-age-evidence");
        if(saved?.ages&&typeof saved.ages==="object"&&!Array.isArray(saved.ages))ageEvidence=saved.ages;
      }catch(error){await logDiagnostic("ages.server.unavailable",String(error?.message||error),"warn")}
      await logDiagnostic("ages.server.available","count="+Object.keys(ageEvidence).length);
      const speed=savedRecoverySpeed(statusData);
      const recovery=AGE_RECOVERY_PRESETS[speed];
      await logDiagnostic("ages.recovery.policy","speed="+speed+" budget="+recovery.budget+" spacing_ms="+recovery.spacing);
      const response=await collectFromVintedTab(tab,reason,ageEvidence,speed,found.priorityId);
      if(!response?.ok){
        if(response?.rate_limited||response?.access_blocked){
          const cooldownUntil=Date.now()+VINTED_ACCESS_COOLDOWN_MS;
          const status={
            ok:false,
            at:new Date().toISOString(),
            reason,
            error:response?.error||"Vinted API rate limited the inventory sync.",
            api_rate_limited:Boolean(response.rate_limited),
            api_cooldown_until:cooldownUntil,
            vinted_cooldown_until:0,
          };
          await chrome.storage.local.set({syncStatus:status,ageRecoverySpeed:"normal",acceleratedAgeRecovery:false});
          return status;
        }
        throw new Error(response?.error||"Could not read Vinted data.");
      }
      const snapshot=response.snapshot;
      const ageScanItems=Array.isArray(snapshot.age_scan_items)?snapshot.age_scan_items:[];
      const detailSync=snapshot.detail_sync||{};
      delete snapshot.age_scan_items;
      delete snapshot.detail_sync;
      snapshot.extension_version=chrome.runtime.getManifest().version;
      if(!Array.isArray(snapshot.listings)||!snapshot.listings.length||snapshot.inventory_complete!==true)
        throw new Error("Refusing an empty or incomplete Vinted inventory snapshot; existing active listings are protected.");
      let probe={scanned:0,updated:0,failed:0,blocked:false};
      if(reason==="periodic"&&temporary!==null&&
        Number.isInteger(detailSync.attempted)&&detailSync.attempted<Math.min(recovery.budget,Number(detailSync.budget||3))&&
        !detailSync.api_rate_limited&&!detailSync.rate_limited&&!detailSync.access_blocked&&
        !detailSync.optional_rate_limited&&!detailSync.optional_access_blocked&&!detailSync.secondary_rate_limited){
        try{await sleep(recovery.spacing);probe=await probeScheduledListingAge(tab,tabUrl.origin,snapshot.listings)}
        catch(error){await logDiagnostic("ages.rendered.failed",String(error?.message||error),"warn")}
      }
      const accessBlocked=Boolean(detailSync.api_rate_limited||detailSync.rate_limited||detailSync.access_blocked||detailSync.optional_access_blocked||detailSync.secondary_rate_limited||probe.blocked);
      const blockedUntil=accessBlocked?Date.now()+VINTED_ACCESS_COOLDOWN_MS:0;
      // Persist denial even if the subsequent dashboard upload fails.
      if(blockedUntil){
        await chrome.storage.local.set({syncStatus:{...previousStatus,
          api_rate_limited:Boolean(detailSync.api_rate_limited||detailSync.rate_limited),
          api_cooldown_until:blockedUntil,page_cooldown_until:probe.blocked?blockedUntil:0,
          vinted_cooldown_until:blockedUntil},ageRecoverySpeed:"normal",acceleratedAgeRecovery:false});
      }
      await logDiagnostic("ages.rendered","scanned="+probe.scanned+" updated="+probe.updated+" blocked="+probe.blocked);
      await logDiagnostic("sync.dashboard.upload","listings="+snapshot.listings.length+" favourites="+(snapshot.favourites?.length||0)+" favourites_state="+(snapshot.favourites_state||"unknown")+" orders="+snapshot.orders.length);

      const result=await api("/api/extension/browser-sync",{method:"POST",body:JSON.stringify(snapshot)});
      const apiRateLimited=Boolean(detailSync.api_rate_limited??detailSync.rate_limited);
      const detailRateLimited=Boolean(detailSync.detail_endpoint_rate_limited??detailSync.rate_limited);
      // Disabled: mass page-age navigation previously spawned multiple
      // minimized tabs and interfered with regular Vinted browsing.
      const ageJob={remaining:0,scanned:0,updated:0,failed:0,skipped:ageScanItems.length};
      const ageRows=snapshot.listings.filter(row=>["active","reserved","hidden"].includes(String(row.status||"active")));
      const ageKnown=ageRows.filter(row=>Boolean(row.listed_at)||(row.listed_age_seconds!=null&&String(row.listed_age_source||"").startsWith("vinted_page"))).length;
      const status={
        ok:true,
        at:new Date().toISOString(),
        reason,
        listings:result.listings||snapshot.listings.length,
        favourites:result.favourites_synced??snapshot.favourites?.length??0,
        favourites_state:snapshot.favourites_state||"unknown",
        orders:snapshot.orders.length,
        age_known:ageKnown,
        age_total:ageRows.length,
        age_restored:Number(detailSync.age_restored||0),
        detail_budget:Number(detailSync.budget||3),
        recovery_speed:speed,
        detail_spacing_ms:Number(detailSync.spacing_ms||recovery.spacing),
        detail_enriched:Number(detailSync.enriched||0),
        detail_pending:Number(detailSync.pending??detailSync.deferred??0),
        detail_deferred:Number(detailSync.pending??detailSync.deferred??0),
        detail_rate_limited:detailRateLimited,
        api_rate_limited:apiRateLimited,
        api_cooldown_until:blockedUntil,
        vinted_cooldown_until:probe.blocked?Date.now()+VINTED_ACCESS_COOLDOWN_MS:Math.max(0,pageCooldownUntil>Date.now()?pageCooldownUntil:0),
        page_cooldown_until:probe.blocked?Date.now()+VINTED_ACCESS_COOLDOWN_MS:Math.max(0,pageCooldownUntil>Date.now()?pageCooldownUntil:0),
        age_scan_running:ageJob.remaining>0,
        age_scan_remaining:ageJob.remaining,
        age_scan_scanned:probe.scanned,
        age_scan_updated:probe.updated,
        age_scan_failed:probe.failed,
        age_scan_skipped:ageJob.skipped,
      };
      const succeededAt=Date.now();
      await chrome.storage.local.set({
        syncStatus:status,lastSuccessfulSyncAt:succeededAt,
      });
      if(ageKnown===ageRows.length&&speed!=="normal")await chrome.storage.local.set({ageRecoverySpeed:"normal",acceleratedAgeRecovery:false});
      await logDiagnostic("sync.success","listings="+status.listings+" favourites="+status.favourites+" favourites_state="+status.favourites_state+" orders="+status.orders+" ages="+ageKnown+"/"+ageRows.length);
      return status;
    }catch(error){
      const message=error instanceof Error?error.message:String(error);
      await logDiagnostic("sync.failed",error?.stack||message,"error");
      const rateLimited=/rate limit|too many requests|HTTP 429/i.test(message)
        && !/HTTP 403|HTTP 401|challeng|not signed in/i.test(message);
      const accessDenied=/HTTP 40[13]|challeng|access denied|forbidden|refused the inventory API/i.test(message);
      const saved=(await chrome.storage.local.get(["syncStatus"])).syncStatus||{};
      const cooldown=Math.max(Number(saved.api_cooldown_until||0),
        Number(saved.page_cooldown_until||0),Number(saved.vinted_cooldown_until||0),
        (rateLimited||accessDenied)?Date.now()+VINTED_ACCESS_COOLDOWN_MS:0);
      const status={
        ok:false,at:new Date().toISOString(),reason,error:message,
        api_rate_limited:rateLimited,
        api_cooldown_until:cooldown,
      };
      await chrome.storage.local.set({syncStatus:status,...(cooldown>Date.now()?{ageRecoverySpeed:"normal",acceleratedAgeRecovery:false}:{})});
      return status;
    }finally{
      if(temporary!==null){try{await chrome.tabs.remove(temporary)}catch{}}
      await logDiagnostic("sync.finished","temporary tab closed="+(temporary!==null));
      activeCollectionContext=null;
    }
}
async function startManualSync(){
  if(manualSyncTask)return {ok:true,started:true,already_running:true};
  const progress={state:"running",started_at:Date.now()};
  let ready;
  const started=new Promise(resolve=>{ready=resolve});
  const task=(async()=>{
    try{
      await chrome.storage.local.set({manualSyncProgress:progress});
      ready({ok:true,started:true});
      const result=await runSync("manual");
      await chrome.storage.local.set({manualSyncProgress:{
        state:"done",started_at:progress.started_at,finished_at:Date.now(),result,
      }});
    }catch(error){
      const result={ok:false,error:String(error?.message||error)};
      ready(result);
      await logDiagnostic("sync.unexpected.error",result.error,"error");
      await chrome.storage.local.set({manualSyncProgress:{
        state:"done",started_at:progress.started_at,finished_at:Date.now(),result,
      }});
    }
  })();
  manualSyncTask=task;
  void task.catch(()=>{}).finally(()=>{
    if(manualSyncTask===task)manualSyncTask=null;
    void chrome.storage.local.get(["bridgeUpdateRequested"]).then(data=>{
      if(data.bridgeUpdateRequested)scheduleBridgeCheck();
    }).catch(()=>{});
  });
  return started;
}

function alarms(){
  // Retain a due sync through an in-place reload. A first installation has
  // no prior attempt and still waits for the normal interval.
  void chrome.storage.local.get(["lastSyncAttemptAt","lastSuccessfulSyncAt"]).then(data=>{
    const last=Number(data.lastSyncAttemptAt||data.lastSuccessfulSyncAt||0);
    chrome.alarms.create(SYNC_ALARM,{
      when:Math.max(Date.now()+60000,last?last+SYNC_INTERVAL_MS:Date.now()+SYNC_INTERVAL_MS),
      periodInMinutes:120,
    });
  });
  stopLegacyAgeScan();
  bridgeUpdaterStartup();
}
chrome.runtime.onInstalled.addListener(alarms);
chrome.runtime.onStartup.addListener(alarms);
chrome.alarms.onAlarm.addListener(async a=>{
  if(a.name===BRIDGE_UPDATE_ALARM)return bridgeUpdate("auto");
  if(a.name===AGE_JOB_ALARM)return stopLegacyAgeScan();
  if(a.name===SYNC_ALARM||a.name===BRIDGE_SYNC_RETRY_ALARM){
    return runSync("periodic");
  }
});
chrome.runtime.onMessage.addListener((msg,_sender,sendResponse)=>{
  (async()=>{
    if(msg?.type==="bridge-favourites-checkpoint"){
      const context=activeCollectionContext;
      if(!context||context.tabId!==_sender?.tab?.id||context.jobId!==msg.job_id||
         !allowedVintedOrigin(_sender?.tab?.url)||_sender?.frameId!==0)
        throw new Error("Favourite checkpoint is not from the active collection");
      if(!Array.isArray(msg.favourites)||!msg.favourites.length||msg.favourites.length>2880)
        throw new Error("Invalid favourite checkpoint");
      const result=await api("/api/extension/favourites-checkpoint",{
        method:"POST",body:JSON.stringify({favourites:msg.favourites,favourites_reported:msg.favourites_reported??null,details_only:msg.details_only===true,collection_id:context.collection?.collection_id??null,collection_started_at:context.collection?.started_at??null})
      });
      for(const row of msg.favourites)if(row?.id)context.favouriteIds.add(String(row.id));
      context.favouritesSaved=context.favouriteIds.size;
      await logDiagnostic("favourites.checkpoint.saved","rows="+msg.favourites.length+" total="+context.favouritesSaved);
      return sendResponse(result);
    }
    if(msg?.type==="bridge-favourite-copy"){
      if(!_sender?.tab?.url||_sender.frameId!==0||new URL(_sender.tab.url).origin!==new URL(API_ORIGIN).origin)
        throw new Error("Copy requests must come from the paired dashboard");
      const valid=value=>typeof value==="string"&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
      if(!valid(msg.itemId)||!valid(msg.workspaceId))throw new Error("Invalid favourite identifier");
      const url=chrome.runtime.getURL("favourite_copy.html")+"?item="+encodeURIComponent(msg.itemId)+"&workspace="+encodeURIComponent(msg.workspaceId);
      await chrome.tabs.create({url,active:true});
      return sendResponse({ok:true});
    }
    if(msg?.type==="bridge-updater"){
      if(!_sender?.tab?.url||new URL(_sender.tab.url).origin!==new URL(API_ORIGIN).origin)
        throw new Error("Updater requests must come from the paired dashboard");
      if(!["status","manual","set-auto"].includes(msg.mode))throw new Error("Unknown updater action");
      return sendResponse(await bridgeUpdate(msg.mode,msg.enabled));
    }
    if(msg?.type==="pair")return sendResponse(await pair(msg.code));
    if(msg?.type==="unpair"){await unpair();return sendResponse({ok:true})}
    if(msg?.type==="set-age-recovery-speed"){
      if(!(await stored()).bridgeToken)throw new Error("Pair this extension first.");
      if(syncInFlight)throw new Error("Change recovery speed after the current check finishes.");
      if(typeof msg.speed!=="string"||!Object.hasOwn(AGE_RECOVERY_PRESETS,msg.speed))
        throw new Error("Unknown recovery speed.");
      const previous=(await chrome.storage.local.get(["syncStatus"])).syncStatus||{};
      const until=Math.max(Number(previous.api_cooldown_until||0),Number(previous.page_cooldown_until||0),Number(previous.vinted_cooldown_until||0));
      if(msg.speed!=="normal"&&until>Date.now())throw new Error("Vinted access is paused until the cooldown ends.");
      await chrome.storage.local.set({ageRecoverySpeed:msg.speed,acceleratedAgeRecovery:false});
      return sendResponse({ok:true,recovery_speed:msg.speed});
    }
    if(msg?.type==="sync-now")return sendResponse(await startManualSync());
    if(msg?.type==="sync-progress")return sendResponse({ok:true,progress:(await chrome.storage.local.get(["manualSyncProgress"])).manualSyncProgress||null});
    if(msg?.type==="diagnostics")return sendResponse({ok:true,lines:await getDiagnostics()});
    if(msg?.type==="diagnostics-clear"){await clearDiagnostics();return sendResponse({ok:true})}
    if(msg?.type==="bridge-diagnostic-event"){
      if(allowedVintedOrigin(_sender?.tab?.url)){
        if(msg.stage==="collect.failed"&&activeCollectionContext?.tabId===_sender?.tab?.id&&(!msg.job_id||msg.job_id===activeCollectionContext.jobId)){
          // Only accept failure metadata from the exact tab being collected.
          const error=safeDiagnosticText(String(msg.detail||"").split("\n")[0].replace(/^Error:\s*/,"")).slice(0,400);
          const rate_limited=Boolean(msg.rate_limited)||/rate limit|too many requests|HTTP 429/i.test(error);
          const access_blocked=Boolean(msg.access_blocked)||rate_limited||/HTTP 40[13]|challeng|access denied|forbidden/i.test(error);
          activeCollectionContext.reportedFailure={error,rate_limited,access_blocked};
        }
        await logDiagnostic("vinted."+String(msg.stage||"step"),msg.detail||"",msg.level==="error"?"error":"info");
      }
      return sendResponse({ok:true});
    }
    if(msg?.type==="status")return sendResponse(await connectionStatus());
    if(msg?.type==="age-job-step")return sendResponse({ok:false,error:"Page-age scans are disabled to protect normal Vinted browsing."});
    sendResponse({ok:false,error:"Unknown message"});
  })().catch(error=>sendResponse({ok:false,error:error instanceof Error?error.message:String(error)}));
  return true;
});
