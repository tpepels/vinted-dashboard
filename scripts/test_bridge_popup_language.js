"use strict";

// The popup must never show a raw API backlog as if it were a failed upload.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("app/extension/popup.html", "utf8");
const js = fs.readFileSync("app/extension/popup.js", "utf8");
assert.match(html, /id="sync-details"/);
assert.match(html, /How automatic updates work/);
assert.doesNotMatch(html, /API details pending/);

function element() {
  const classes = new Set();
  return {
    textContent: "", className: "", disabled: false, onclick: null,
    value:"",open:false,scrollTop:0,scrollHeight:0,addEventListener() {},
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name),
      toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
    },
  };
}
const elements = Object.fromEntries([
  "#status", "#bridge-version", "#sync-details", "#detail-info",
  "#pair", "#paired", "#sync", "#pair-btn", "#code", "#dashboard", "#unpair",
  "#diagnostics", "#diagnostic-console", "#diagnostic-feedback",
  "#refresh-logs", "#copy-logs", "#clear-logs", "#age-recovery-speed",
].map(id => [id, element()]));
let copiedText = null;
let selectedSpeed = null;
let response = {
  paired:true, workspace:"Personal Workspace",
  status: {
    ok:true,at:"2026-10-12T10:28:20Z",listings:280,
    detail_pending:280,detail_enriched:0,
  },
};
const ctx = {
  document: {querySelector: key => elements[key]},
  navigator:{clipboard:{async writeText(value){copiedText=value}}},
  chrome: {
    runtime: {
      getManifest: () => ({version:"3.4.22"}),
      sendMessage: async msg => msg.type==="set-age-recovery-speed" ? (selectedSpeed=msg.speed,response.recovery_speed=msg.speed,{ok:true}) : msg.type==="diagnostics"
        ? {ok:true,lines:["2026-10-23 [ERROR] collect.channel.error: Chrome port closed"]}
        : msg.type==="diagnostics-clear" ? {ok:true} : response,
    },
    tabs: {create() {}},
  },
  Date, Number, String,
};
vm.createContext(ctx);

(async () => {
  vm.runInContext(js, ctx);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(elements["#status"].textContent, /280 Vinted listings synced/);
  assert.match(elements["#status"].textContent, /Last checked/);
  assert.doesNotMatch(elements["#status"].textContent, /API details pending|deferred/);
  assert.match(elements["#detail-info"].textContent, /280 listings still need optional details/);
  assert.match(elements["#detail-info"].textContent, /basic listing update has already been sent/);
  assert.equal(elements["#sync-details"].classList.contains("hidden"), false);
  assert.equal(elements["#bridge-version"].textContent, "Chrome Bridge v3.4.22");
  assert.equal(elements["#age-recovery-speed"].value,"normal");
  elements["#age-recovery-speed"].value="maximum";
  await elements["#age-recovery-speed"].onchange();
  assert.equal(selectedSpeed,"maximum");
  assert.equal(elements["#age-recovery-speed"].value,"maximum");
  const dateLabel=ctx.localDateTime("2026-10-17T21:21:50Z");
  assert.match(dateLabel, /\b26\b/);
  assert.doesNotMatch(dateLabel, /2026|:\d\d:\d\d/);
  response = {paired:true,workspace:"Personal Workspace",status:{
    ok:true,at:"2026-10-12T10:28:20Z",listings:280,detail_pending:0,
  }};
  await ctx.refresh();
  assert.equal(elements["#sync-details"].classList.contains("hidden"), true);
  response = {paired:true,workspace:"Personal Workspace",status:{
    ok:true,at:"2026-10-12T10:28:20Z",listings:280,detail_pending:0,
    api_cooldown_until:Date.now()+60*60*1000,
  }};
  await ctx.refresh();
  assert.match(elements["#status"].textContent, /All checks paused until/);
  assert.match(elements["#detail-info"].textContent, /All checks are paused until/);
  assert.equal(elements["#sync"].disabled,true);
  assert.equal(elements["#age-recovery-speed"].disabled,true);
  response = {paired:true,vinted_tab_open:false,workspace:"Personal Workspace",status:{
    ok:true,at:"2026-10-12T10:28:20Z",listings:280,
  }};
  await ctx.refresh();
  assert.match(elements["#status"].textContent,/280 Vinted listings synced/,
    "A finished manual sync must show success even if its temporary tab closed");
  response = {paired:true,vinted_tab_open:false,workspace:"Personal Workspace",status:{
    ok:false,error:"Vinted denied the signed-in browser API request (HTTP 403)",at:"2026-10-12T10:28:20Z",
  }};
  await ctx.refresh();
  assert.match(elements["#status"].textContent,/Last update failed.*HTTP 403/,
    "Do not hide a failed manual update just because the temporary tab closed");
  assert.equal(elements["#diagnostics"].open,true,"Show the console automatically on errors");
  assert.match(elements["#diagnostic-console"].value,/Chrome port closed/);
  await elements["#copy-logs"].onclick();
  assert.match(copiedText,/Chrome port closed/);
  response = {paired:true,vinted_tab_open:false,workspace:"Personal Workspace",status:{}};
  await ctx.refresh();
  assert.match(elements["#status"].textContent,/Automatic Vinted checks run every two hours/);
  response = {paired:false};
  await ctx.refresh();
  assert.match(elements["#status"].textContent, /Not connected/);
  console.log("Chrome Bridge clear-language popup test passed");
})().catch(error => {console.error(error);process.exitCode = 1;});
