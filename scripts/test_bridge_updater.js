/* Native update coordination is independent of Vinted traffic. */
"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "../app/extension/background.js"), "utf8")
  .replaceAll("__API_ORIGIN__", "https://dashboard.example");

function harness(options = {}) {
  const calls = [], timers = [], alarms = [];
  const state = {bridgeToken:"existing-token", ...(options.state || {})};
  const version = options.version || "3.4.24";
  let reloads = 0, syncs = 0, disconnects = 0;
  let messageHandler;
  const context = {
    URL, Date, AbortSignal, Promise, console,
    setTimeout(fn) {timers.push(fn); return timers.length;},
    clearTimeout(){},
    chrome: {
      runtime: {
        getManifest:()=>({version,permissions:options.store?["storage"]:["storage","nativeMessaging"],
          content_scripts:[{matches:["https://www.vinted.pt/*"]},{matches:["https://dashboard.example/*"]}]}),
        onInstalled:{addListener(){}},onStartup:{addListener(){}},
        onMessage:{addListener(fn){messageHandler=fn;}},
        reload(){reloads++;}
      },
      storage:{local:{
        async get(keys){return Object.fromEntries(keys.filter(k=>k in state).map(k=>[k,state[k]]));},
        async set(values){Object.assign(state,values);},
        async remove(keys){for(const k of keys)delete state[k];}
      }},
      alarms:{create(name,opts){alarms.push({name,opts});},onAlarm:{addListener(){}}},
      tabs:{async query(){throw Error("Updater must not query Vinted");}},
      scripting:{async executeScript(){throw Error("Unexpected script injection");}}
    },
    mockNative: async (req,hold) => {
      calls.push(["native",req.op,req.version,req.manual]);
      if(options.noHost)return null;
      let reply;
      if(req.op==="status")reply=options.nativeStatus||{ok:true,disk_version:version,pending:null};
      else if(req.op==="install")reply=options.installReply||{ok:true,disk_version:"3.4.25"};
      else if(req.op==="confirm")reply={ok:true,disk_version:version};
      else if(req.op==="sync-begin")reply=options.leaseReply||{ok:true};
      else throw Error("Unexpected native action "+req.op);
      return {reply,port:hold&&reply.ok?{disconnect(){disconnects++;}}:null};
    },
    mockApi: async (route,opts) => {
      calls.push(["api",route,opts?.body]);
      assert(!route.includes("browser-sync"),"Updater must not start Vinted sync");
      if(options.remoteError)throw Error("dashboard offline");
      return {ok:true,latest_version:options.latest||"3.4.25"};
    },
    mockSync: async () => {syncs++;return {ok:true};}
  };
  vm.createContext(context);
  vm.runInContext(source,context);
  // Stub transport only; run the production update state machine and sync gate.
  vm.runInContext("bridgeNative=mockNative;api=mockApi;runGuardedSync=mockSync;logDiagnostic=async()=>{};",context);
  return {context,calls,state,alarms,timers,
    reloads:()=>reloads,syncs:()=>syncs,disconnects:()=>disconnects,
    invoke:(msg,sender)=>new Promise(resolve=>messageHandler(msg,sender,resolve))};
}

(async()=>{
  {
    const h=harness();
    const result=await h.context.bridgeUpdate("status");
    assert.equal(result.state,"available");
    assert.equal(result.installed,"3.4.24");
    assert.equal(result.latest,"3.4.25");
    assert.equal(result.auto,true);
    assert(!h.calls.some(c=>c[1]==="install"));
  }
  {
    const h=harness();
    const result=await h.context.bridgeUpdate("auto");
    assert.equal(result.state,"reloading");
    assert(h.calls.some(c=>c[1]==="install"&&c[2]==="3.4.25"&&c[3]===false));
    assert.equal(h.state.bridgeToken,"existing-token");
    assert.equal((await h.context.runSync("manual")).ok,false);
    assert.equal(h.syncs(),0);
    const deferred=await h.context.runSync("periodic");
    assert.equal(deferred.sync_deferred_for_update,true);
    assert(h.alarms.some(a=>a.name==="reseller-sync-after-update"));
    h.timers.forEach(fn=>fn());
    assert.equal(h.reloads(),1);
  }
  {
    const h=harness({state:{bridgeAutoUpdate:false}});
    assert.equal((await h.context.bridgeUpdate("auto")).state,"available");
    assert(!h.calls.some(c=>c[1]==="install"));
    assert.equal((await h.context.bridgeUpdate("manual")).state,"reloading");
    assert(h.calls.some(c=>c[1]==="install"&&c[3]===true));
  }
  {
    const h=harness();
    vm.runInContext("syncInFlight=Promise.resolve()",h.context);
    assert.equal((await h.context.bridgeUpdate("manual")).state,"waiting");
    assert.equal(h.state.bridgeUpdateRequested,true);
    assert.equal(h.calls.length,0);
    vm.runInContext("syncInFlight=null",h.context);
    assert.equal((await h.context.bridgeUpdate("auto")).state,"reloading");
  }
  {
    const h=harness({installReply:{ok:false,busy:true,error:"Another profile is syncing"}});
    assert.equal((await h.context.bridgeUpdate("manual")).state,"waiting");
    assert.equal(h.state.bridgeUpdateRequested,true);
    assert(h.alarms.some(a=>a.name==="reseller-bridge-update"));
  }
  {
    const h=harness({version:"3.4.25",nativeStatus:{ok:true,disk_version:"3.4.25",
      pending:{target:"3.4.25",previous:"3.4.24"}}});
    const result=await h.context.bridgeUpdate("auto");
    assert.equal(result.state,"current");
    assert.deepEqual(h.calls.map(c=>c[1]),["status","/api/extension/heartbeat","confirm"]);
    assert.equal(JSON.parse(h.calls[1][2]).extension_version,"3.4.25");
    assert.equal(h.state.bridgeToken,"existing-token");
  }
  {
    const h=harness({version:"3.4.25",nativeStatus:{ok:true,disk_version:"3.4.25",
      pending:{target:"3.4.25",previous:"3.4.24"}},remoteError:true});
    assert.equal((await h.context.bridgeUpdate("auto")).state,"verifying");
    assert(!h.calls.some(c=>c[1]==="confirm"));
  }
  {
    const h=harness({nativeStatus:{ok:true,disk_version:"3.4.24",rolled_back:"3.4.25"}});
    assert.equal((await h.context.bridgeUpdate("auto")).state,"rolled-back");
    assert(!h.calls.some(c=>c[1]==="install"));
  }
  {
    const h=harness({version:"3.4.25",nativeStatus:{ok:true,disk_version:"3.4.24",rolled_back:"3.4.25"}});
    assert.equal((await h.context.bridgeUpdate("auto")).state,"reloading");
    h.timers.forEach(fn=>fn());
    assert.equal(h.reloads(),1);
  }
  {
    const h=harness({noHost:true});
    assert.equal((await h.context.bridgeUpdate("auto")).state,"setup-required");
    assert.equal((await h.context.runSync("manual")).ok,true);
    assert.equal(h.syncs(),1);
  }
  {
    const h=harness();
    assert.equal((await h.context.runSync("manual")).ok,true);
    assert.equal(h.disconnects(),1);
    assert.equal(h.syncs(),1);
  }
  {
    const h=harness({leaseReply:{ok:false,busy:true,error:"Update pending"}});
    assert.equal((await h.context.runSync("manual")).ok,false);
    assert.equal(h.syncs(),0);
  }
  {
    const h=harness();
    const result=await h.invoke({type:"bridge-updater",mode:"manual"},{tab:{url:"https://www.vinted.pt/"}});
    assert.equal(result.ok,false);
    assert.equal(h.calls.length,0);
    assert.equal((await h.invoke({type:"bridge-updater",mode:"status"},
      {tab:{url:"https://dashboard.example/"}})).state,"available");
  }
  console.log("Native bridge updater state-machine tests passed.");
})().catch(error=>{console.error(error);process.exitCode=1;});
