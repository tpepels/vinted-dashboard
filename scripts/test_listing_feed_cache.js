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
const state={me:{workspace:{id:"one"}},listings:[],vintedFavourites:[]};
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
(async()=>{
  const cold=ctx.listings();
  assert.equal(pending.length,2);
  pending[0].resolve({listings:[{id:"A",channel:"vinted"}]});
  await cold;
  assert.equal(state.listings[0].id,"A","Do not wait for favourites");
  assert(renders.some(x=>x[0]==="listings"&&x[1]==="A"));
  pending[1].resolve({favourites:[{id:"F"}]});
  await tick();
  await ctx.listings();
  assert.equal(calls.length,2,"Fresh cached navigation needs no API traffic");
  now+=20000;
  await ctx.listings();
  assert.equal(calls.length,4);
  assert.equal(state.listings[0].id,"A","Render stale data while revalidating");
  await ctx.listings();
  assert.equal(calls.length,4,"Coalesce requests");
  pending[2].reject(Error("offline"));
  pending[3].resolve({favourites:[{id:"G"}]});
  await tick();
  assert.equal(state.listings[0].id,"A","Retain last successful data on error");
  const old=ctx.loadListingFeed(true);
  ctx.clearListingFeeds();
  state.me={workspace:{id:"two"}};
  pending[4].resolve({listings:[{id:"private-old-workspace",channel:"vinted"}]});
  await old;
  assert.equal(state.listings.length,0,"Discard old-account response after logout");
  const fresh=ctx.loadListingFeed(true);
  pending[5].resolve({listings:[{id:"B",channel:"vinted"}]});
  await fresh;
  assert.equal(state.listings[0].id,"B");
  ctx.invalidateListingFeeds();
  const refresh=ctx.loadListingFeed();
  assert.equal(calls.length,7,"Mutations invalidate the fresh cache");
  pending[6].resolve({listings:[{id:"C",channel:"vinted"}]});
  await refresh;
  assert.equal(state.listings[0].id,"C");
  console.log("Listing cache, independent requests and workspace isolation: PASS");
})().catch(error=>{console.error(error);process.exitCode=1});
