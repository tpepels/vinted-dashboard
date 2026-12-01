const fs = require("fs");
const vm = require("vm");
const path = require("path");

const source = fs.readFileSync(
  path.join(__dirname, "..", "app", "extension", "content.js"),
  "utf8",
);

const ageSource = fs.readFileSync(path.join(__dirname,"..","app","extension","vinted_age.js"),"utf8");

function response(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get() { return null; } },
    async json() { return body; },
    async text() { return String(body||""); },
  };
}

async function scenario(mode) {
  const listeners = [];
  const storage = {};
  let detailRequests = 0;
  const detailTimes=[];
  let clock=Date.now();
  class SimDate extends Date { constructor(...args){super(...(args.length?args:[clock]));} static now(){return clock;} }
  const detailIds=[];
  const diagnosticEvents=[];
  let optionalRequests = 0;
  const checkpoints=[];
  let currentRequestOptions = null;

  const items = Array.from({ length: mode === "favouritesInterrupted" ? 3 : mode === "multiPage" ? 202 : ["fast","maximum","maximumPeriodic","maximum429","invalidSpeed"].includes(mode)?100:50 }, (_, index) => ({
    id: String(index + 1),
    title: "Item " + (index + 1),
    price: { amount: "5.00", currency_code: "EUR" },
    url: "https://www.vinted.pt/items/" + (index + 1) + "-item",
  }));

  if(["cachedComplete","cachedAge"].includes(mode)){
    storage.vintedListingDetailCacheV4=Object.fromEntries(items.map(item=>[item.id,{
      metadata:{description:"Cached description",category:"Books"},
      image_urls:["https://images1.vinted.net/t/"+item.id+".jpg"],listed_at:null
    }]));
  }
  if(mode==="cachedAge"){
    storage.vintedListingPageAgeCacheV2=Object.fromEntries(items.map(item=>[item.id,{
      listed_age_seconds:14*86400,listed_age_text:"2 weeks ago",
      age_observed_at:Date.now()/1000-7*86400
    }]));
  }

  const context = {
    console,
    URL,
    Date:SimDate,
    location: {
      origin: "https://www.vinted.pt",
      pathname: "/",
    },
    setTimeout(fn,ms) { clock+=Math.max(0,Number(ms)||0);fn(); return 0; },
    clearTimeout() {},
    chrome: {
      runtime: {
        sendMessage(event) {
          if(event.type==="bridge-favourites-checkpoint")checkpoints.push(JSON.parse(JSON.stringify(event)));
          else diagnosticEvents.push(event);
          return Promise.resolve({ok:true});
        },
        onMessage: {
          addListener(listener) { listeners.push(listener); },
        },
      },
      storage: {
        local: {
          async get(keys) {
            const result = {};
            for (const key of keys || []) result[key] = storage[key];
            return result;
          },
          async set(values) { Object.assign(storage, values); },
        },
      },
    },
    VintedAge: {
      advanceCached() { return null; },
      fromRenderedDocument() { return null; },
    },
    fetch: async (input, options = {}) => {
      const url = new URL(String(input));
      const pathname = url.pathname;

      if (pathname === "/api/v2/users/current") {
        currentRequestOptions = options;
        if (mode === "core403") return response(403, {});
        return response(200, { user: { id: "42", login: "seller" } });
      }
      if (pathname === "/api/v2/users/42") {
        if(mode==="profile403")return response(403,{});
        if(mode==="profile429")return response(429,{});
        return response(200, { user: { id: "42", login: "seller" } });
      }
      if (pathname === "/api/v2/users/42/items") {
        throw new Error("Removed endpoint must never be requested");
      }
      if (pathname === "/api/v2/wardrobe/42/items") {
        if (mode === "core429") return response(429, {});
        if (mode === "core404") return response(404, {});
        if (mode === "coreMalformed") return response(200, {success:true, data:{}});
        if (mode === "zero") return response(200, {items:[]});
        if (mode === "incomplete") return response(200, {items:items.slice(0,20), pagination:{total_entries:50,total_pages:1}});
        const page=Number(url.searchParams.get("page")||1);
        const perPage=Number(url.searchParams.get("per_page")||96);
        return response(200, {
          items:items.slice((page-1)*perPage,page*perPage),
          pagination:{total_entries:items.length,total_pages:Math.ceil(items.length/perPage)}
        });
      }
      if (pathname === "/api/v2/users/42/items/favourites") {
        if (!mode.startsWith("favourites")) return response(200, {items: [], pagination:{total_entries:0,total_pages:1}});
        const page=Number(url.searchParams.get("page")||1);
        const perPage=Number(url.searchParams.get("per_page")||96);
        const all=Array.from({length:mode==="favouritesInterrupted"?26:102},(_,index)=>({
          id:String(1000+index),title:"Favourite "+index,price:{amount:"35.00",currency_code:"EUR"},
          photos:[{url:"https://images1.vinted.net/t/"+index+".jpg"},{url:"https://images2.vinted.net/t/"+index+".jpg"}],
          description:"Favourite description",user:{login:"other-seller"}
        }));
        if(mode==="favouritesBlocked"&&page===2)return response(429,{});
        return response(200,{items:all.slice((page-1)*perPage,page*perPage),
          pagination:{total_entries:mode==="favouritesInterrupted"?0:mode==="favouritesExact"?102:100,total_pages:2}});
      }
      if (/^\/api\/v2\/items\/\d+$/.test(pathname)) {
        throw new Error("Removed item JSON endpoint must not be requested");
      }
      if (/^\/items\/\d+/.test(pathname)) {
        const id = pathname.match(/^\/items\/(\d+)/)?.[1];
        detailRequests += 1;
        detailIds.push(id);
        detailTimes.push(clock);
        if (["detail429","accelerated429","maximum429"].includes(mode) && detailRequests > 1) return response(429, {});
        if (mode === "page404") return response(404, "");
        if (mode === "unrecognizedPage") return response(200, "<html><body>No item data here</body></html>");
        if (mode === "detail403") return response(403, "");
        const item = {
          id, title:"Item " + id, description: "Description " + id,
          ...(mode==="noAge"?{}:{created_at_ts:Math.floor(Date.now()/1000)-30*86400}),
          catalog_title: "Books",
          photos: [{ url: "https://images1.vinted.net/t/" + id + ".jpg" }],
        };
        // A Next.js hydration script is a JSON string containing item JSON.
        const hydration = '4:{"item":'+JSON.stringify(item)+'}';
        return response(200, "<html><head><script>self.__next_f.push([1,"+
          JSON.stringify(hydration)+"])</script></head><body></body></html>");
      }
      if (pathname.includes("notifications") || pathname === "/api/v2/my_orders") {
        optionalRequests += 1;
        return response(200, { items: [] });
      }
      throw new Error("Unexpected request " + url.href);
    },
  };

  vm.createContext(context);
  vm.runInContext(ageSource, context, { filename: "vinted_age.js" });
  vm.runInContext(source, context, { filename: "content.js" });
  if (listeners.length !== 1) throw new Error("content listener not installed");

  function collect() {
    return new Promise((resolve) => listeners[0](
      { type: "collect-vinted-data", reason: mode==="maximumPeriodic"?"periodic":"manual", recovery_speed:mode.startsWith("accelerated")?"moderate":mode.startsWith("maximum")?"maximum":mode==="fast"?"fast":mode==="invalidSpeed"?"unbounded":"normal",
        age_evidence:mode==="serverEvidence"?Object.fromEntries(items.map(item=>[item.id,{listed_at:new Date(Date.now()-30*86400*1000).toISOString(),listed_at_source:"vinted_detail"}])):{} },
      {},
      (result) => resolve(result),
    ));
  }
  let result;
  if(mode==="favouritesInterrupted"){
    const request=(msg)=>new Promise(resolve=>listeners[0](msg,{},resolve));
    const jobId="checkpoint-regression";
    const start=await request({type:"collect-vinted-start",reason:"manual",job_id:jobId,recovery_speed:"fast"});
    assert(start.ok,"Production async collection must start");
    for(let i=0;i<1000;i++){
      await new Promise(resolve=>setImmediate(resolve));
      result=await request({type:"collect-vinted-result",job_id:jobId});
      if(result.state!=="running")break;
    }
  }else result=await collect();
  const firstIds=[...detailIds];
  const second=["page404","unrecognizedPage","cachedComplete","noAge"].includes(mode)?await collect():null;
  return {result,second,firstIds,detailIds,detailRequests,
    optionalRequests,currentRequestOptions,diagnosticEvents,detailTimes,checkpoints};
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const interrupted = await scenario("favouritesInterrupted");
  assert(interrupted.checkpoints[0]?.favourites.length===26 && interrupted.checkpoints[0]?.favourites_reported===0,
    "Save every returned favourite even when the API reports a contradictory zero");
  assert(interrupted.checkpoints[0]?.details_only===false,"Initial checkpoint must report the complete observed row count");
  assert(interrupted.checkpoints.some(x=>x.details_only&&x.favourites.length===1&&x.favourites[0].detail_complete),
    "Persist each completed favourite detail before the rest of the collection");
  assert(interrupted.result.ok&&!interrupted.result.snapshot.favourites_complete,"Contradictory zero cannot authorize removals");
  const mismatch = await scenario("favouritesMismatch");
  assert(mismatch.result.ok && mismatch.result.snapshot.favourites.length===102,"102 rows must survive reported count 100");
  assert(mismatch.result.snapshot.favourites_complete===false && mismatch.result.snapshot.favourites_reported===100,"Mismatched snapshot must not retire favourites");
  assert(mismatch.result.snapshot.favourites[0].image_urls.length>=2 && mismatch.result.snapshot.favourites[0].seller==="other-seller","Favourite detail fields must travel in snapshot");
  assert(mismatch.detailIds.some(id=>Number(id)>=1000),"Favourite item pages must receive a reserved detail slot in Normal mode");
  assert(mismatch.detailRequests<=3,"Favourite and wardrobe enrichment share the same request budget");
  const exact = await scenario("favouritesExact");
  assert(exact.result.snapshot.favourites_complete===true && exact.result.snapshot.favourites.length===102,"Consistent favourites pagination must reconcile");
  const blocked = await scenario("favouritesBlocked");
  assert(blocked.result.ok && blocked.result.snapshot.favourites.length===96 && !blocked.result.snapshot.favourites_complete,"Partial page failure must keep the first 96 rows");
  assert(blocked.result.snapshot.detail_sync.optional_access_blocked,"A blocked favourites page must stop further requests");
  const unlimited = await scenario("normal");
  assert(unlimited.result.ok === true, "Normal API detail enrichment should succeed");
  assert(unlimited.detailRequests === 3,
    "Vinted detail enrichment must never walk the entire inventory in one sync");
  assert(unlimited.result.snapshot.detail_sync.enriched === 3,
    "Normal API detail enrichment did not drain the full queue");
  assert(unlimited.result.snapshot.detail_sync.pending === 47,
    "Unfinished enrichment must remain queued for future two-hour syncs");
  assert(unlimited.result.snapshot.detail_sync.cooldown === 0,
    "Waiting for the per-sync budget must not count as a cooldown");
  assert(unlimited.result.snapshot.detail_sync.api_rate_limited === false,
    "Normal detail enrichment was incorrectly marked rate limited");

  assert(unlimited.currentRequestOptions?.credentials === "include",
    "Vinted browser API request did not explicitly include the signed-in session");
  assert(unlimited.currentRequestOptions?.headers?.["X-Requested-With"] === "XMLHttpRequest",
    "Vinted browser API request did not use the normal web X-Requested-With header");
  assert(!("X-Platform" in (unlimited.currentRequestOptions?.headers || {})),
    "Vinted browser API request still sends the synthetic X-Platform header");

  assert(unlimited.result.snapshot.inventory_complete === true,
    "Success must explicitly confirm complete wardrobe pagination");
  const accelerated=await scenario("accelerated");
  assert(accelerated.result.ok&&accelerated.detailRequests===24,"Opt-in backfill must have exactly the bounded 24-page budget");
  assert(accelerated.result.snapshot.detail_sync.age_known===24,"Count actual recovered dates");
  for(const [mode,budget,spacing] of [["normal",3,6000],["accelerated",24,15000],["fast",48,10000],["maximum",72,6000],["maximumPeriodic",71,6000],["invalidSpeed",3,6000]]){
    const run=await scenario(mode);
    assert(run.result.ok&&run.detailRequests===budget,mode+" must respect the request budget");
    assert(run.detailTimes.slice(1).every((time,i)=>time-run.detailTimes[i]>=spacing),mode+" must respect request spacing");
    assert(run.result.snapshot.detail_sync.age_known===budget,mode+" must report actual dates recovered");
  }
  const maxDenied=await scenario("maximum429");
  assert(maxDenied.detailRequests===2&&maxDenied.optionalRequests===0&&maxDenied.result.snapshot.detail_sync.rate_limited,"Maximum mode must stop on the first denial");
  const stopped=await scenario("accelerated429");
  assert(stopped.detailRequests===2&&stopped.optionalRequests===0&&stopped.result.snapshot.detail_sync.rate_limited,
    "Accelerated backfill must stop immediately after denial");
  const serverEvidence=await scenario("serverEvidence");
  assert(serverEvidence.result.snapshot.listings.every(row=>row.listed_at),
    "Recover server evidence for every matching listing");
  assert(serverEvidence.result.snapshot.detail_sync.age_restored===50,"Count recovered ages");
  const cachedComplete=await scenario("cachedComplete");
  assert(cachedComplete.firstIds.join(",")==="1,2,3"&&cachedComplete.detailIds.slice(3).join(",")==="4,5,6",
    "Metadata cache must not suppress publication-age recovery or re-fetch known dates");
  assert(cachedComplete.second.snapshot.listings.slice(0,6).every(row=>row.listed_at),
    "Verified dates must survive subsequent inventory syncs");
  const cachedAge=await scenario("cachedAge");
  assert(cachedAge.detailRequests===0&&cachedAge.result.snapshot.listings.every(row=>
    row.listed_age_seconds>=21*86400-1&&row.listed_age_source==="vinted_page_cache"),
    "Stored Vinted ages must advance without extra item-page requests");
  const noAge=await scenario("noAge");
  assert(noAge.result.snapshot.detail_sync.pending===50&&noAge.result.snapshot.detail_sync.cooldown===3,
    "Successful metadata without publication evidence must remain pending with a retry cooldown");
  assert(noAge.detailIds.slice(3).join(",")==="4,5,6",
    "Missing publication evidence must not starve other listings");
  assert(noAge.result.snapshot.listings.every(row=>row.listed_at==null&&row.listed_age_seconds==null),
    "Unknown age must never be replaced by collection time");

  const multipage = await scenario("multiPage");
  assert(multipage.result.ok === true && multipage.result.snapshot.listings.length === 202,
    "All wardrobe pages must be collected without duplicates");
  const incomplete = await scenario("incomplete");
  assert(incomplete.result.ok === false && String(incomplete.result.error).includes("reports 50"),
    "A truncated first page must never mark missing stock inactive");

  const detailLimited = await scenario("detail429");
  assert(detailLimited.result.ok === true, "Detail 429 should not fail core inventory sync");
  assert(detailLimited.result.snapshot.listings.length === 50,
    "Detail 429 caused a partial core inventory snapshot");
  assert(detailLimited.result.snapshot.detail_sync.rate_limited === true,
    "Detail rate limit was not reported");
  assert(detailLimited.result.snapshot.detail_sync.enriched === 1,
    "Unexpected number of detail enrichments before 429");
  assert(detailLimited.result.snapshot.detail_sync.pending === 49,
    "Pending API-detail count should reflect only records left after the real 429");
  assert(detailLimited.result.snapshot.detail_sync.detail_endpoint_rate_limited === true,
    "Detail endpoint 429 was not distinguished from page rate limiting");
  assert(detailLimited.optionalRequests === 0,
    "Optional notification/order requests continued after detail rate limiting");

  const gone = await scenario("page404");
  assert(gone.result.ok===true && gone.second.ok===true,
    "A removed item page must never abort the successfully collected wardrobe");
  assert(gone.result.snapshot.detail_sync.enriched===0
      && gone.result.snapshot.detail_sync.failed===3,
    "404 item pages must be recorded as failures, not enrichment successes");
  assert(gone.result.snapshot.detail_sync.cooldown===3,
    "Only the three failed item pages should be on cooldown");
  assert(gone.firstIds.join(",")==="1,2,3"
      && gone.detailIds.slice(3).join(",")==="4,5,6",
    "Failed items must cool down so subsequent syncs try different items");
  assert(gone.second.snapshot.detail_sync.cooldown===6,
    "Repeated failures should cool down only the six attempted item pages");
  assert(gone.diagnosticEvents.filter(x=>x.stage==="details.item.failed")
    .some(x=>String(x.detail).includes("reason=http_404")),
    "404 responses must appear in diagnostic events");
  const unexpectedPage = await scenario("unrecognizedPage");
  assert(unexpectedPage.result.ok === true
      && unexpectedPage.result.snapshot.detail_sync.failed === 3,
    "Empty hydration responses must not be marked enriched");
  assert(unexpectedPage.detailIds.slice(3).join(",")==="4,5,6",
    "Unrecognized HTML pages must have a retry cooldown");
  const pageForbidden=await scenario("detail403");
  assert(pageForbidden.result.ok===true && pageForbidden.result.snapshot.detail_sync.access_blocked,
    "An item-page 403 must preserve inventory while stopping optional requests");
  assert(pageForbidden.detailRequests===1 && pageForbidden.optionalRequests===0,
    "A denied item page must not trigger more requests");

  const zero=await scenario("zero");
  assert(zero.result.ok===false,"Empty wardrobes must abort rather than deactivate stock");
  assert(String(zero.result.error).includes("No inventory was uploaded"),
    "An empty result must display the data-protection reason");

  const missingEndpoint=await scenario("core404");
  assert(missingEndpoint.result.ok===false);
  assert(String(missingEndpoint.result.error).includes("HTTP 404"),
    "Required inventory endpoint failure must not be mistaken for empty inventory");

  const malformed=await scenario("coreMalformed");
  assert(malformed.result.ok===false);
  assert(String(malformed.result.error).includes("unexpected inventory response"),
    "Unexpected response shapes must fail closed");

  for(const mode of ["profile403","profile429"]){
    const denied=await scenario(mode);
    assert(!denied.result.ok&&denied.result.access_blocked,"Profile denial must stop collection");
    assert(denied.detailRequests===0&&denied.optionalRequests===0,"No optional requests after profile denial");
  }
  const coreLimited = await scenario("core429");
  assert(coreLimited.result.ok === false, "Core inventory 429 should abort the sync");
  assert(String(coreLimited.result.error || "").includes("rate limited"),
    "Core 429 did not return a clear rate-limit error");

  const forbidden = await scenario("core403");
  assert(forbidden.result.ok === false, "Current-user 403 should abort the sync");
  assert(String(forbidden.result.error || "").includes("inventory API request (HTTP 403)"),
    "Current-user 403 must identify the rejected API request");
  assert(String(forbidden.result.error || "").includes("Reloading or opening more tabs will not resolve"),
    "A forbidden API response must not be presented as a browser login failure");
  assert(!String(forbidden.result.error || "").includes("rate limited"),
    "Current-user 403 was incorrectly reported as rate limiting");
  assert(forbidden.result.rate_limited === false,
    "HTTP 403 must not set a 24-hour rate-limit cooldown");

  console.log("Vinted rate-safe inventory sync: ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
