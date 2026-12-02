"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");
const app = fs.readFileSync("app/product_static/app.js","utf8");
const index = fs.readFileSync("app/product_static/index.html","utf8");
const css = fs.readFileSync("app/product_static/styles.css","utf8");
const logos = fs.readFileSync("app/product_static/marketplace-logos.svg","utf8");
const start = app.indexOf("function marketplaceLogo(");
const end = app.indexOf("async function connections()", start);
assert(start >= 0 && end > start);
const panelStart = index.indexOf('<div id="connections-marketplaces-panel"');
const panelEnd = index.indexOf('<details id="biblio-compare-panel"', panelStart);
assert(panelStart >= 0 && panelEnd > panelStart);
const panel = index.slice(panelStart,panelEnd) + "</div>";
const names = {vinted:"Vinted",vestiaire:"Vestiaire Collective",ebay:"eBay",etsy:"Etsy",
  woocommerce:"WooCommerce",shopify:"Shopify",bigcommerce:"BigCommerce",squarespace:"Squarespace",wix:"Wix",depop:"Depop"};
for (const name of Object.keys(names)) assert(logos.includes('id="'+name+'"'), "Missing monochrome mark: "+name);
const browser = process.env.CHROME_BIN || execFileSync("bash",["-lc",
  "command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser"],{encoding:"utf8"}).trim();
const harness = [
  'const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",\'"\':"&quot;"}[c]));',
  'const connectorSchemas={};',
  'const connectorHealth=c=>c.channel==="vestiaire"?{state:"ready",label:"Manual workflow"}:{state:"setup",label:"Not set up"};',
  app.slice(start,end).replaceAll("/app-static/marketplace-logos.svg#","#"),
  'const names='+JSON.stringify(names)+';',
  'const rows=Object.entries(names).map(([channel,display_name])=>({channel,display_name,last_synced_at:channel==="vinted"?"2026-12-01":null}));',
  'document.getElementById("connector-grid").innerHTML=rows.slice(0,2).map(marketplaceCard).join("");',
  'document.getElementById("connector-other-grid").innerHTML=rows.slice(2).map(marketplaceCard).join("");',
  'document.getElementById("connection-health-summary").textContent="1 connected · 1 manual";',
  'document.getElementById("other-marketplaces-count").textContent="8";',
  'const details=document.getElementById("other-marketplaces"), summary=details.querySelector("summary");',
  'const action=()=>getComputedStyle(summary,"::after").content;',
  'const before=action();summary.click();const opened=details.open,after=action();',
  'const card=document.querySelector(".marketplace-card"), body=document.querySelector(".marketplace-directory-body");',
  'const cards=Array.from(document.querySelectorAll(".marketplace-card"));',
  'const rect=x=>x.getBoundingClientRect();',
  'const inset=rect(card).left-rect(body).left;',
  'const overflow=cards.some(c=>c.scrollWidth>c.clientWidth+2||rect(c).right>rect(body).right+2);',
  'const logoCount=cards.filter(c=>c.querySelector(".marketplace-logo use")&&c.querySelector(".marketplace-logo").getBoundingClientRect().width>0).length;',
  'const actionCount=cards.filter(c=>c.querySelector(".marketplace-card-action").textContent.includes("Open")).length;',
  'summary.click();const closed=!details.open;summary.click();',
  'const extra=document.querySelector("#other-marketplaces .marketplace-card");let activated=false;extra.onclick=()=>activated=true;extra.click();',
  'const output=document.createElement("output");output.id="result";output.dataset.state=encodeURIComponent(JSON.stringify({before,after,opened,closed,logoCount,actionCount,inset,overflow,activated,summaryHeight:rect(summary).height,pageOverflow:document.documentElement.scrollWidth>innerWidth+2}));document.body.append(output);'
].join("\n");
fs.mkdirSync("ui-evidence",{recursive:true});
for(const [width,height] of [[390,844],[768,1024],[1024,600],[1280,720]]){
  const html='<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style>'
    +logos.replace("<svg ","<svg style=\"position:absolute;width:0;height:0;overflow:hidden\" ")
    +'<div id="shell" class="shell sidebar-collapsed"><aside></aside><main><section id="connections" class="view active">'+panel+'</section></main></div><script>'+harness+'</script>';
  const file=path.resolve("ui-evidence","marketplace-directory-"+width+".html");
  fs.writeFileSync(file,html);
  const flags=["--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--window-size="+width+","+height,"--virtual-time-budget=800"];
  const output=execFileSync(browser,[...flags,"--dump-dom","file://"+file],{encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:30000,maxBuffer:8*1024*1024});
  const match=output.match(/<output id="result" data-state="([^"]+)"/);
  assert(match,"Marketplace browser test did not finish at "+width);
  const data=JSON.parse(decodeURIComponent(match[1]));
  assert.match(data.before,/Show/);assert.match(data.after,/Hide/);
  assert(data.opened&&data.closed&&data.activated,"Disclosure and cards must be clickable");
  assert.equal(data.logoCount,10);assert.equal(data.actionCount,10);
  assert(data.inset>=10,"Cards must share the directory padding");
  assert(data.summaryHeight>=40);
  assert(!data.overflow&&!data.pageOverflow,"Marketplace overflow at "+width+": "+JSON.stringify(data));
  execFileSync(browser,[...flags,"--screenshot="+path.resolve("ui-evidence","marketplace-directory-"+width+".png"),"file://"+file],{stdio:["ignore","pipe","pipe"],timeout:30000});
}
console.log("Marketplace cards, monochrome marks and explicit disclosure controls: PASS");
