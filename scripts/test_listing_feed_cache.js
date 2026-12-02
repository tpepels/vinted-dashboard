"use strict";
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const app=fs.readFileSync("app/product_static/app.js","utf8");
const start=app.indexOf("let listingFeedCache = null;");
const end=app.indexOf("function renderListingStats",start);
assert(start>=0&&end>start);
const pending=[],calls=[],renders=[];
const elements=new Map();
const state={me:{workspace:{id:"one"}},view:"listings",listings:[],vintedFavourites:[]};
let now=Date.now();
class Clock extends Date{static now(){return now}}
const ctx={state,Date:Clock,Promise,Boolean,tableRenderCache:new WeakMap(),
  $:selector=>{if(!elements.has(selector))elements.set(selector,{textContent:"",replaceChildren(){}});return elements.get(selector)},
  api:path=>{calls.push(path);return new Promise((resolve,reject)=>pending.push({path,resolve,reject}))},
  renderListings:()=>renders.push(["listings",...state.listings.map(r=>r.id)]),
  renderVintedFavourites:()=>renders.push(["favourites",...state.vintedFavourites.map(r=>r.id)]),
  flash(){},
};
vm.createContext(ctx);
vm.runInContext(app.slice(start,end),ctx);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const latest=()=>pending.at(-1);
(async()=>{
  const cold=ctx.listings();
  assert.equal(pending.length,1,"Do not request hidden favourites");
  assert.equal(latest().path,"/api/app/listings?recover_ages=false");
  latest().resolve({listings:[{id:"A",channel:"vinted",price_cents:900}],age_history_pending:true});
  await cold;
  assert.equal(state.listings[0].id,"A","Render without waiting for historical ages");
  assert.equal(latest().path,"/api/app/listings?age_only=true");
  assert(renders.some(x=>x[0]==="listings"&&x[1]==="A"));
  const ageCall=latest();
  const rendersBefore=renders.length;
  await ctx.listings();
  assert.equal(calls.length,2,"Fresh cached navigation needs no API traffic");
  assert.equal(renders.length,rendersBefore,"Fresh cached navigation does not rebuild the table");
  ageCall.resolve({listings:[{id:"A",listed_at:"2026-01-01",listed_at_source:"vinted_page",price_cents:1},
    {id:"unexpected",listed_at:"2026-01-01"}]});
  await tick();
  assert.equal(state.listings[0].listed_at,"2026-01-01");
  assert.equal(state.listings[0].price_cents,900,"Age recovery must not overwrite live listing fields");
  assert.equal(state.listings.length,1,"Age recovery cannot introduce unknown rows");

  state.view="sourcing";
  const favourites=ctx.loadFavouriteFeed();
  assert.equal(latest().path,"/api/app/vinted-favourites");
  latest().resolve({favourites:[{id:"F"}]});
  await favourites;
  assert.equal(state.vintedFavourites[0].id,"F");
  await ctx.loadFavouriteFeed();
  assert.equal(calls.length,3,"Favourites retain their independent cache");

  state.view="listings";
  now+=61000;
  await ctx.listings();
  assert.equal(calls.length,4);
  assert.equal(state.listings[0].id,"A","Render stale data while revalidating");
  await ctx.listings();
  assert.equal(calls.length,4,"Coalesce requests");
  latest().reject(Error("offline"));
  await tick();
  assert.equal(state.listings[0].id,"A","Retain last successful data on error");

  const old=ctx.loadListingFeed(true);
  const oldCall=latest();
  ctx.clearListingFeeds();
  state.me={workspace:{id:"two"}};
  oldCall.resolve({listings:[{id:"private-old-workspace",channel:"vinted"}]});
  await old;
  assert.equal(state.listings.length,0,"Discard old-account response after logout");
  const fresh=ctx.loadListingFeed(true);
  latest().resolve({listings:[{id:"B",channel:"vinted"}],age_history_pending:true});
  await fresh;
  const oldAge=latest();
  assert.equal(oldAge.path,"/api/app/listings?age_only=true");
  ctx.invalidateListingFeeds();
  const refresh=ctx.loadListingFeed();
  latest().resolve({listings:[{id:"B",channel:"vinted",price_cents:200}],age_history_pending:false});
  await refresh;
  oldAge.resolve({listings:[{id:"B",listed_at:"2020-01-01"}]});
  await tick();
  assert.equal(state.listings[0].price_cents,200);
  assert.equal(state.listings[0].listed_at,undefined,"Discard pre-mutation age recovery");

  const beforeLeaving=ctx.loadListingFeed(true);
  latest().resolve({listings:[{id:"C",channel:"vinted"}],age_history_pending:true});
  await beforeLeaving;
  const lateAge=latest();
  state.view="inventory";
  const count=renders.length;
  lateAge.resolve({listings:[{id:"C",listed_at:"2026-02-01"}]});
  await tick();
  assert.equal(renders.length,count,"Do not rebuild hidden listings on late age recovery");
  state.view="listings";
  await ctx.listings();
  assert.equal(state.listings[0].listed_at,"2026-02-01","Render recovered data on return");

  const next=ctx.loadListingFeed(true);
  latest().resolve({listings:[{id:"D",channel:"vinted"}],age_history_pending:true});
  await next;
  latest().reject(Error("history unavailable"));
  await tick();
  assert.equal(state.listings[0].id,"D");
  assert.match(elements.get("#listings-sync-note").textContent,/historical age recovery failed/);
  console.log("Listing cache, lazy age recovery, separate favourites and workspace isolation: PASS");
})().catch(error=>{console.error(error);process.exitCode=1});
