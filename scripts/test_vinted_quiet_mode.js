const fs = require("fs");
const vm = require("vm");
const path = require("path");
const assert = require("assert");
const source = fs.readFileSync(path.join(__dirname,"..","app","extension","background.js"),"utf8");

const state = {bridgeToken:"test-token",bridgeWorkspace:"Workspace",syncStatus:{}};
const alarms = [];
const tabsCreated = [];
const tabsReloaded = [];
const windowsRemoved = [];
const tabsRemoved = [];
let temporaryTab = null;
let probeMode = "";
const navigations = [];
const uploads = [];
let collectCount = 0;
let lastRecoverySpeed;
let messageListener;
let blocked = false;
let forbidden = false;
let tabOpen = true;
let active = false;
let focused = true;
const tab = {id:4,windowId:9,status:"complete",url:"https://www.vinted.pt/member/123",active:false};

const chrome = {
  runtime:{
    getManifest:()=>({content_scripts:[{matches:["https://www.vinted.pt/*"]}],version:"3.4.25"}),
    onInstalled:{addListener(){}},onStartup:{addListener(){}},
    onMessage:{addListener(listener){messageListener=listener;}},
  },
  storage:{local:{
    async get(keys){return Object.fromEntries((keys||[]).map(key=>[key,state[key]]));},
    async set(obj){Object.assign(state,obj);},
    async remove(keys){for(const key of keys)delete state[key];},
  }},
  tabs:{
    async query(){return tabOpen?[tab]:[];},
    async create(args){
      tabsCreated.push(args);
      temporaryTab={id:5,windowId:9,status:"complete",url:args.url,active:args.active};
      return temporaryTab;
    },
    async get(id){if(temporaryTab?.id===id)return temporaryTab;throw Error("Unknown tab");},
    async update(id,args){assert.equal(id,temporaryTab?.id);if(args.url)navigations.push(args.url);temporaryTab={...temporaryTab,...args,status:"complete"};return temporaryTab;},
    async remove(id){tabsRemoved.push(id);temporaryTab=null;},
    async reload(id){tabsReloaded.push(id);throw Error("Extension must not reload user tabs");},
    async sendMessage(id,payload){
      if(payload.type==="bridge-content-protocol")return{protocol:21};
      if(payload.type==="read-vinted-uploaded-age"){
        assert.equal(id,temporaryTab?.id);
        assert.equal(payload.item_id,"1");
        return probeMode==="challenge"?{ok:true,challenged:true}:{ok:true,age:{seconds:35*86400,text:"5 weeks ago"}};
      }
      if(payload.type==="collect-vinted-start"){lastRecoverySpeed=payload.recovery_speed;collectCount++;return {ok:true,started:true}}
      if(payload.type==="collect-vinted-result"){
        if(blocked)return {ok:false,rate_limited:true,error:"Vinted API rate limited the inventory sync."};
        if(forbidden)return {ok:false,error:"Vinted denied the signed-in browser API request (HTTP 403) for /api/v2/users/current."};
        return{ok:true,snapshot:{
          listings:[{id:"1",status:"active"}],orders:[],notifications:[],
          current_user:{id:"42"},age_scan_items:[{id:"1",url:"https://www.vinted.pt/items/1"}],
          detail_sync:{enriched:0,pending:3,...(probeMode?{attempted:2}:{} )},inventory_complete:true,
        }};
      }
      throw Error("Unexpected page message");
    },
  },
  windows:{
    async getAll(){return[{id:9,focused}];},
    async remove(id){windowsRemoved.push(id);},
  },
  alarms:{
    create(name,options){alarms.push({name,options});},
    async clear(){return true;},
    onAlarm:{addListener(){}},
  },
  scripting:{async executeScript(){throw Error("No page scripts may be injected by a normal sync");}},
};

const context={
  console,chrome,Date,URL,
  setTimeout,clearTimeout,
  fetch:async (url,options)=>{if(String(url).endsWith("/api/extension/browser-sync"))uploads.push(JSON.parse(options.body));return{ok:true,async json(){return{listings:1};}};},
};
vm.createContext(context);
vm.runInContext(source,context,{filename:"background.js"});

(async()=>{
  context.alarms();
  await Promise.resolve();
  await Promise.resolve();await Promise.resolve();
  assert(alarms.some(a=>a.name==="reseller-vinted-sync"
    && a.options.periodInMinutes===120&&a.options.when>=Date.now()+119*60*1000),
    "Two-hour alarm must not fire immediately after browser startup");
  assert(!alarms.some(a=>a.name==="reseller-vinted-age-job"),
    "Old page-age worker must not reschedule itself");

  function due(){
    state.lastSuccessfulSyncAt=Date.now()-2*60*60*1000-1000;
    state.lastSyncAttemptAt=state.lastSuccessfulSyncAt;
  }
  function expireCooldown(){
    state.syncStatus={...state.syncStatus,api_cooldown_until:0,page_cooldown_until:0,vinted_cooldown_until:0};
    due();
  }

  state.acceleratedAgeRecovery=true;
  assert.equal((await context.connectionStatus()).recovery_speed,"moderate");
  function setSpeed(speed){return new Promise(resolve=>messageListener({type:"set-age-recovery-speed",speed},{},resolve));}
  assert.equal((await setSpeed("maximum")).ok,true);
  assert.equal((await setSpeed("invalid")).ok,false);
  assert.equal((await context.connectionStatus()).recovery_speed,"maximum");
  tab.active=false;
  const first=await context.runSync("manual");
  assert(first.ok&&collectCount===1,"First due manual sync should succeed");
  assert.equal(lastRecoverySpeed,"maximum");
  assert(first.age_scan_remaining===0,"No bulk page-age worker");
  const second=await context.runSync("manual");
  assert(second.ok&&collectCount===1&&second.sync_skipped_for_interval,
    "Manual refresh must respect the two-hour interval");
  const automatic=await context.runSync("periodic");
  assert(automatic.sync_skipped_for_interval&&collectCount===1);

  due();
  tab.active=true;
  const [busy,joined]=await Promise.all([context.runSync("periodic"),context.runSync("manual")]);
  assert(busy.ok&&joined.ok&&collectCount===2,"Concurrent triggers must share one collection");
  assert(tabsCreated[0].active===false,"Automatic tab must not take focus");

  tab.active=false;
  due();
  blocked=true;
  const denial=await context.runSync("periodic");
  assert(denial.api_rate_limited&&denial.api_cooldown_until>Date.now()+23*60*60*1000);
  assert.equal(state.ageRecoverySpeed,"normal");
  assert.equal((await setSpeed("maximum")).ok,false);
  const blockedAgain=await context.runSync("manual");
  const pausedAutomatic=await context.runSync("periodic");
  assert(collectCount===3&&blockedAgain.sync_skipped_for_api_cooldown&&pausedAutomatic.sync_skipped_for_api_cooldown,
    "Neither manual nor automatic sync can bypass a 429 cooldown");

  blocked=false;
  forbidden=true;
  expireCooldown();
  const beforeFailure=state.lastSuccessfulSyncAt;
  const forbiddenCheck=await context.runSync("periodic");
  assert(collectCount===4&&!forbiddenCheck.api_rate_limited&&forbiddenCheck.api_cooldown_until>Date.now()+23*60*60*1000,
    "403 is an access denial, not a 429, but must still pause checks");
  assert(state.lastSuccessfulSyncAt===beforeFailure,"Failed check must not move successful timestamp");
  assert((await context.runSync("manual")).sync_skipped_for_api_cooldown&&collectCount===4);
  tabOpen=false;
  forbidden=false;
  expireCooldown();
  const absent=await context.runSync("periodic");
  assert(absent.ok&&collectCount===5&&!absent.sync_skipped_for_interval);
  assert((await context.connectionStatus()).vinted_tab_open===false);
  assert(tabsCreated.length===4&&tabsRemoved.length===4);
  assert(tabsCreated.every(args=>args.active===false));
  assert(tabsReloaded.length===0&&windowsRemoved.length===0);

  probeMode="success";
  due();
  const withAge=await context.runSync("periodic");
  assert(withAge.ok&&withAge.age_scan_updated===1&&withAge.age_scan_remaining===0);
  assert.deepEqual(navigations,["https://www.vinted.pt/items/1"]);
  assert.equal(tabsCreated.length,5);
  assert.equal(tabsRemoved.length,5);
  const uploaded=uploads.at(-1).listings[0];
  assert.equal(uploaded.listed_age_seconds,35*86400);
  assert.equal(uploaded.listed_age_source,"vinted_page_uploaded");
  assert.equal(state.vintedListingPageAgeCacheV2["1"].listed_age_seconds,35*86400);

  probeMode="challenge";
  due();
  const challenged=await context.runSync("periodic");
  assert(challenged.ok&&challenged.age_scan_failed===1&&challenged.page_cooldown_until>Date.now()+23*60*60*1000);
  const navCount=navigations.length;
  const paused=await context.runSync("periodic");
  const manualPaused=await context.runSync("manual");
  assert(paused.sync_skipped_for_api_cooldown&&manualPaused.sync_skipped_for_api_cooldown&&navigations.length===navCount);
  assert.equal(tabsCreated.length,tabsRemoved.length);
  console.log("Vinted bridge: unattended sync, bounded age probe and cooldown: ok");
})().catch(error=>{console.error(error);process.exitCode=1;});
