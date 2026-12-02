(() => {
if (globalThis.__RESELLER_DASHBOARD_VINTED_CONTENT_PROTOCOL__ === 22) return;
globalThis.__RESELLER_DASHBOARD_VINTED_CONTENT_PROTOCOL__ = 22;
const BRIDGE_CONTENT_PROTOCOL=22;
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

// Diagnostic events contain only step names, counts and errors, never account data.
function traceBridge(stage,detail="",level="info",metadata={}){
  try{
    const pending=chrome.runtime.sendMessage({
      type:"bridge-diagnostic-event",stage,detail:String(detail||"").slice(0,600),level,...metadata,
    });
    if(pending&&typeof pending.catch==="function")pending.catch(()=>{});
  }catch{}
}
function first(obj,...keys){if(!obj||typeof obj!=="object")return null;for(const key of keys){const v=obj[key];if(v!==undefined&&v!==null&&v!=="")return v}return null}
function idOf(v){if(v&&typeof v==="object")v=first(v,"id","user_id");return v==null||v===""?null:String(v)}
function nameOf(v){if(v&&typeof v==="object")v=first(v,"login","username","name","display_name");return v==null||v===""?null:String(v)}
function money(v){let currency="EUR";if(v&&typeof v==="object"){currency=String(first(v,"currency_code","currency","code")||"EUR");v=first(v,"amount","value","price")}if(v==null||v==="")return [null,currency];const n=Number.parseFloat(String(v).replace("€","").replaceAll(" ","").replace(",","."));return [Number.isFinite(n)?Math.round(n*100):null,currency]}
function stamp(v){if(v==null||v==="")return null;const t=String(v).trim();if(/^\d+(?:\.\d+)?$/.test(t)){let n=Number(t);if(n<1e11)n*=1000;const d=new Date(n);if(!Number.isNaN(d.getTime()))return d.toISOString()}return String(v)}
function exactStamp(v){const normalized=stamp(v);if(!normalized)return null;const d=new Date(normalized);return Number.isNaN(d.getTime())?null:d.toISOString()}
function listingTimestamp(raw){
  for(const key of ["created_at_ts","created_timestamp_ts","uploaded_ts","upload_date_dte"]){
    const value=exactStamp(raw?.[key]);
    if(value)return value;
  }
  return null;
}
function hasListingAge(row){
  return Boolean(row.listed_at)||(row.listed_age_seconds!=null
    &&String(row.listed_age_source||"").startsWith("vinted_page"));
}
function applyPageAge(row,cached,source){
  if(row.listed_at||!cached)return;
  const age=VintedAge.advanceCached(cached);
  if(age==null)return;
  row.listed_age_seconds=age;
  row.listed_age_source=source;
  row.listed_age_text=cached.listed_age_text||null;
}
function ageObservation(age){
  return {listed_age_seconds:age.seconds,listed_age_text:age.text||null,
    age_observed_at:Date.now()/1000};
}
// Only use a dedicated Uploaded label and its adjacent value. Never infer
// publication age from arbitrary text elsewhere in the item page.
function explicitUploadedAge(doc){
  if(!doc?.body||!VintedAge.normalize)return null;
  const labels=/^(uploaded|carregado|publicado|subido|televerse|mis en ligne|caricato|hochgeladen|geupload|dodano):?$/;
  const normalize=VintedAge.normalize;
  for(const node of (doc.body.querySelectorAll?.("span,div,dt,dd,th,td,p,label")||[])){
    const label=normalize(node.textContent);
    if(!labels.test(label))continue;
    const parent=node.parentElement;
    const candidates=[node.nextElementSibling?.textContent,
      normalize(parent?.textContent)===label?parent?.nextElementSibling?.textContent:null,
      normalize(parent?.textContent).startsWith(label+" ")?normalize(parent.textContent).slice(label.length).trim():null];
    for(const candidate of candidates){
      const value=normalize(candidate).replace(/^(ha|il y a|vor|hace|circa)\s+/,"");
      const age=VintedAge.fromUploadedText?.(label+" "+value);
      if(age&&[age.text,age.text+" fa",age.text+" geleden",age.text+" temu"].includes(value))return age;
    }
  }
  // Rendered pages can put the label and value on separate visual lines.
  // A bare relative phrase elsewhere in the document is never sufficient.
  const lines=String(doc.body.innerText||"").split(/\n/).map(normalize).filter(Boolean);
  for(let i=0;i<lines.length-1;i++){
    if(!labels.test(lines[i]))continue;
    const value=lines[i+1].replace(/^(ha|il y a|vor|hace|circa)\s+/,"");
    const age=VintedAge.fromUploadedText?.(lines[i]+" "+value);
    if(age&&[age.text,age.text+" fa",age.text+" geleden",age.text+" temu"].includes(value))return age;
  }
  return null;
}
function metaText(v){if(v==null||v==="")return null;if(Array.isArray(v)){const values=v.map(metaText).filter(Boolean);return values.length?values.join(", "):null}if(typeof v==="object")v=first(v,"title","name","label","display_value","value","text");return v==null||v===""?null:String(v).trim()||null}
function metaKey(v){return String(v||"").toLowerCase().replace(/[^a-z0-9]+/g,"")}
function attributeValue(raw,...names){const wanted=new Set(names.map(metaKey));for(const [key,value] of Object.entries(raw||{})){if(wanted.has(metaKey(key))){const text=metaText(value);if(text)return text}}for(const group of[first(raw,"attributes","item_attributes","details","item_details"),first(raw,"item","product")]){if(!group)continue;if(Array.isArray(group)){for(const entry of group){if(!entry||typeof entry!=="object")continue;const key=first(entry,"code","key","name","title","label","type");if(!wanted.has(metaKey(key)))continue;const text=metaText(first(entry,"value","value_name","display_value","selected_value","title","name","label"));if(text)return text}}else if(typeof group==="object"){for(const [key,value] of Object.entries(group)){if(wanted.has(metaKey(key))){const text=metaText(value);if(text)return text}}}}return null}
function listingMetadata(raw){
  const values={
    condition:metaText(first(raw,"status_title","condition_title","condition","item_condition","quality"))||attributeValue(raw,"status_title","condition_title","condition","item_condition","quality"),
    category:metaText(first(raw,"catalog_title","category_title","category_name","catalog","category","catalogs"))||attributeValue(raw,"catalog_title","category_title","category_name","catalog","category","catalogs"),
    brand:metaText(first(raw,"brand_title","brand_name","brand"))||attributeValue(raw,"brand_title","brand_name","brand"),
    size:metaText(first(raw,"size_title","size_name","size"))||attributeValue(raw,"size_title","size_name","size"),
    color:metaText(first(raw,"color_title","colour_title","color_name","colour_name","color","colour","color1"))||attributeValue(raw,"color_title","colour_title","color_name","colour_name","color","colour","color1"),
    material:metaText(first(raw,"material_title","material_name","material"))||attributeValue(raw,"material_title","material_name","material"),
    description:metaText(first(raw,"description","item_description","itemDescription"))||attributeValue(raw,"description","item_description","itemDescription"),
    isbn:metaText(first(raw,"isbn","isbn13","isbn_13"))||attributeValue(raw,"isbn","isbn13","isbn_13"),
    author:metaText(first(raw,"author","writer"))||attributeValue(raw,"author","writer"),
    publisher:metaText(first(raw,"publisher","publishing_house"))||attributeValue(raw,"publisher","publishing_house"),
    language:metaText(first(raw,"language","book_language"))||attributeValue(raw,"language","book_language")
  };
  return Object.fromEntries(Object.entries(values).filter(([,value])=>value!=null&&value!==""));
}
function imageUrls(raw){
  // The cover and gallery can coexist, and the first gallery field can be
  // empty or contain only a preview. Prefer the fullest ordered gallery
  // rather than duplicating different resolutions of the same cover.
  let best=[];
  for(const group of [raw?.photos,raw?.item_photos,raw?.images,raw?.photo]){
    const urls=[];
    for(const entry of(Array.isArray(group)?group:[group])){
      if(!entry)continue;
      const url=typeof entry==="string"?entry:first(entry,"full_size_url","large_url","url","image_url","contentUrl");
      if(typeof url==="string"&&/^https:\/\//i.test(url)&&!urls.includes(url))urls.push(url);
    }
    if(urls.length>best.length)best=urls;
  }
  return best;
}
function listFrom(payload,keys){if(Array.isArray(payload))return payload;if(!payload||typeof payload!=="object")return[];for(const k of keys)if(Array.isArray(payload[k]))return payload[k];const d=payload.data;if(Array.isArray(d))return d;if(d&&typeof d==="object")for(const k of keys)if(Array.isArray(d[k]))return d[k];return[]}
function closed(v){const s=String(v||"").toLowerCase().replaceAll("-","_").replaceAll(" ","_");return["cancelled","canceled","completed","complete","closed","finished","refunded","failed"].some(x=>s.includes(x))}
function listingStatus(raw,forced){if(raw?.is_reserved)return"reserved";if(raw?.is_hidden)return"hidden";if(raw?.is_draft)return"draft";if(raw?.is_closed||raw?.is_sold)return"sold";if(forced)return forced==="closed"?"sold":forced;const s=String(first(raw,"state","item_status","listing_status")||"").toLowerCase();return["sold","reserved","hidden","draft"].includes(s)?s:"active"}
function listingRow(raw,forced){const [price,currency]=money(first(raw,"price","total_item_price","item_price"));const itemId=idOf(first(raw,"id","item_id"));let url=first(raw,"url","web_url");if(url)url=new URL(String(url),location.origin).href;else if(itemId)url=`${location.origin}/items/${itemId}`;const listedAt=listingTimestamp(raw);const images=imageUrls(raw);return{id:itemId,title:String(first(raw,"title","name")||"Untitled"),price_cents:price,currency,status:listingStatus(raw,forced),vinted_url:url||null,image_url:images[0]||null,image_urls:images,listed_at:listedAt,listed_at_source:listedAt?"list":null,listed_age_seconds:null,listed_age_source:null,listed_age_text:null,favourites:first(raw,"favourite_count","favorites_count","favourites_count"),views:first(raw,"view_count","views_count"),metadata:listingMetadata(raw)}}
function favouriteItemRow(raw){
  const nested=first(raw,"item","listing","product");
  const item=nested&&typeof nested==="object"?nested:raw;
  const row=listingRow(item,null);
  const seller=first(item,"user","seller","owner","user_login","seller_login")||first(raw,"user","seller","owner");
  return{...row,seller:nameOf(seller)||null};
}
// Separate bounded detail cache: never mix favourites with the user's wardrobe.
// Prefer the currently viewed item; only fetch a few additional pages per sync.
function favouriteDetailNeedsRefresh(record, now=Date.now()){
  return !record||Number(record.retryAt||0)<=now||
    (record.galleryVersion!==2&&(record.images||[]).length<=1);
}
async function enrichFavouriteDetails(rows,reason,{budget=3,spacing=6000,deadline=Date.now()+60000,checkpoint=async()=>{},priorityId=null}={}){
  const key="vintedFavouriteDetailsV1";
  let cache={};
  try{cache=(await chrome.storage.local.get([key]))[key]||{}}catch{}
  const visible=location.pathname.match(/^\/items\/(\d+)(?:-|$)/)?.[1];
  const pending=[];
  function apply(row,detail,fresh=false){
    row.metadata=fresh?{...(row.metadata||{}),...(detail.metadata||{})}:{...(detail.metadata||{}),...(row.metadata||{})};
    if(detail.images?.length&&detail.images.length>=(row.image_urls||[]).length){row.image_urls=[...new Set(detail.images)];row.image_url=row.image_urls[0]}
    if(detail.created&&!row.listed_at){row.listed_at=detail.created;row.listed_at_source="vinted_page"}
    if(detail.age&&!hasListingAge(row))applyPageAge(row,detail.age,"vinted_page_uploaded");
    row.detail_complete=Boolean(detail.full);
  }
  function remember(row,detail){
    const previous=cache[row.id]||{};
    const record={metadata:{...(previous.metadata||{}),...detail.metadata},
      images:detail.images?.length>=(previous.images||[]).length&&detail.images?.length?detail.images:previous.images||[],
      created:detail.created||previous.created||null,
      age:detail.age?ageObservation(detail.age):previous.age||null,
      full:detail.source==="next_page"||Boolean(previous.full),galleryVersion:2,retryAt:Date.now()+7*86400000};
    cache[row.id]=record;apply(row,record,true);
  }
  for(const row of rows){
    const old=cache[row.id];
    if(old)apply(row,old);
    // If the user opened an item themselves, use its existing HTML rather than
    // issuing another HTTP request. This also prioritizes that exact item.
    if(row.id===visible&&typeof document!=="undefined"&&document.documentElement?.outerHTML){
      try{
        const access=renderedPageAccessState();
        if(!access.rate_limited&&!access.challenged){
          const detail=itemPageData(document.documentElement.outerHTML,row.id);
          if(detail){remember(row,detail);continue}
        }
      }catch{}
    }
    if(favouriteDetailNeedsRefresh(old)||row.id===visible||row.id===priorityId)pending.push(row);
  }
  // Persist the cache-enriched list before starting slow detail requests.
  pending.sort((a,b)=>Number(b.id===(priorityId||visible))-Number(a.id===(priorityId||visible)));
  let blocked=false,rateLimited=false,attempted=0;
  // Share the existing recovery budget; do not make a second unbounded sweep.
  for(const row of pending.slice(0,Math.max(0,budget))){
    if(Date.now()+spacing>=deadline)break;
    try{
      attempted++;
      const detail=await fetchItemPage(row,spacing);
      remember(row,detail);
      // A lost frame cannot discard completed detail reads.
      await checkpoint([row]);
    }catch(error){
      if(isAccessError(error)){blocked=true;rateLimited=isRateLimitError(error);break}
      cache[row.id]={...(cache[row.id]||{}),galleryVersion:2,retryAt:Date.now()+86400000};
    }
  }
  const entries=Object.entries(cache);
  if(entries.length>5000)cache=Object.fromEntries(entries.slice(-5000));
  try{await chrome.storage.local.set({[key]:cache})}catch{}
  traceBridge("favourites.details","attempted="+attempted+" pending="+Math.max(0,pending.length-attempted)+" blocked="+blocked);
  return{blocked,rateLimited,attempted};
}

function orderContents(raw){
  for(const name of ["items","bundle_items","transaction_items"]){
    const entries=raw?.[name];
    if(!Array.isArray(entries)||!entries.length||entries.length>1000)continue;
    const rows=entries.map(entry=>{
      const item=first(entry,"item","listing","product")||entry;
      const itemId=idOf(first(entry,"item_id","listing_id")||item);
      const title=String(first(item,"title","name")||first(entry,"item_title","title")||"").trim();
      const rawQty=first(entry,"quantity","item_count");
      const quantity=rawQty==null?1:Number(rawQty);
      return (itemId||title)&&Number.isInteger(quantity)&&quantity>=1&&quantity<=1000
        ?{item_id:itemId||null,title,quantity}:null;
    });
    if(rows.every(Boolean)&&rows.reduce((n,r)=>n+r.quantity,0)<=1000)return rows;
  }
  return [];
}
function orderQuantity(raw){
  // Only accept explicit item counts or actual bundle item arrays.
  // Avoid inferring from a single product field: bundles may have a cover item.
  for(const name of ["items","bundle_items","transaction_items"]){
    const entries=raw?.[name];
    if(Array.isArray(entries)&&entries.length){
      const counts=entries.map(entry=>{
        const value=first(entry,"quantity","item_count");
        const qty=value==null?1:Number(value);
        return Number.isInteger(qty)&&qty>=1&&qty<=1000?qty:null;
      });
      if(counts.every(qty=>qty!==null)){
        const total=counts.reduce((sum,qty)=>sum+qty,0);
        return total<=1000?total:null;
      }
    }
  }
  const rawQty=first(raw,"item_count","items_count","quantity");
  const count=Number(rawQty);
  return Number.isInteger(count)&&count>=1&&count<=1000?count:null;
}
function orderRow(raw,direction){const [price,currency]=money(first(raw,"price","total_price","total","amount"));const lifecycle=String(first(raw,"transaction_user_status","state")||"").toLowerCase().trim().replaceAll(" ","_").replaceAll("-","_");const status=String(first(raw,"status")||lifecycle||"open").toLowerCase().trim().replaceAll(" ","_").replaceAll("-","_");const thread=first(raw,"conversation_id","thread_id");const oid=first(raw,"id","transaction_id","order_id")||thread;const item=first(raw,"item","transaction_item","listing","item_snapshot");const itemId=idOf(first(raw,"item_id","listing_id")||item);let url=first(raw,"url","web_url","link");if(!url&&thread)url=`${location.origin}/inbox/${thread}`;else if(url)url=new URL(String(url),location.origin).href;return{id:String(oid||""),thread_id:String(thread||""),item_id:itemId,direction,quantity:orderQuantity(raw),contents:orderContents(raw),title:String(first(raw,"title","item_title","name")||first(item,"title","name")||"Vinted order"),counterparty:nameOf(first(raw,"opposite_user","other_user","user")),total_cents:price,currency,status,lifecycle_status:lifecycle||status,is_closed:closed(lifecycle||status),tracking_code:first(raw,"tracking_code","tracking_number","shipment_tracking_code"),updated_at:stamp(first(raw,"updated_at","date","created_at","created_at_ts")),vinted_url:url||null}}
function notificationRow(raw){let body=first(raw,"body","text","message","description");if(body&&typeof body==="object")body=first(body,"text","value");body=String(body||"");const title=String(first(raw,"title","subject","heading")||body||"Vinted notification");let url=first(raw,"link","url","deep_link","target_url");if(url)url=new URL(String(url),location.origin).href;let category="other",item_id=null,item_title=null,actor=null;if(String(url||"").includes("/want_it/")){category="favorite";item_id=String(url).match(/\/items\/(\d+)/)?.[1]||null;const m=body.match(/^(.+?) adicionou o teu (.+?) aos seus favoritos\.?$/i)||body.match(/^(.+?) added your (.+?) to (?:their|his|her) favou?rites\.?$/i);if(m){actor=m[1].trim();item_title=m[2].trim()}}return{id:String(first(raw,"id","notification_id")||""),kind:String(first(raw,"entry_type","type","notification_type","event_type")||"notification"),category,item_id,item_title,actor,title,body,occurred_at:stamp(first(raw,"updated_at","created_at","created_at_ts","timestamp")),read:Boolean(first(raw,"is_read","read","seen")||first(raw,"read_at","seen_at")),url:url||null}}

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let lastVintedFetchAt=0;
function rateLimitDelay(response,attempt){
  const raw=response?.headers?.get?.("retry-after");
  const seconds=Number(raw);
  if(Number.isFinite(seconds)&&seconds>0)return Math.min(30000,seconds*1000);
  return Math.min(12000,1500*(2**attempt));
}
function isRateLimitError(error){return Boolean(error?.vintedRateLimited)}
function isAccessError(error){return Boolean(error?.vintedRateLimited||error?.vintedForbidden||error?.vintedChallenged)}
async function fetchJson(path,params={},options={}){
  const url=new URL(path,location.origin);
  for(const[k,v]of Object.entries(params))url.searchParams.set(k,String(v));
  const minDelayMs=Math.max(3000,Number(options.minDelayMs??6000));
  const maxRetries=0; // Never retry a Vinted denial in the same sync.
  for(let attempt=0;attempt<=maxRetries;attempt++){
    const spacing=minDelayMs-(Date.now()-lastVintedFetchAt);
    if(spacing>0)await wait(spacing);
    lastVintedFetchAt=Date.now();
    const r=await fetch(url,{
      method:"GET",
      credentials:"include",
      cache:"no-store",
      referrer:location.origin+"/",
      headers:{
        "Accept":"application/json, text/plain, */*",
        "X-Requested-With":"XMLHttpRequest",
      },
    });
    if(String(r.headers?.get?.("cf-mitigated")||"").toLowerCase()==="challenge")throw Object.assign(new Error("Vinted API challenged the request."),{vintedChallenged:true,vintedRateLimited:r.status===429});
    if(r.status===404)return null;
    if(r.status===429){
      if(attempt<maxRetries){await wait(rateLimitDelay(r,attempt));continue}
      const error=new Error("Vinted rate limited the API sync. The bridge stopped before sending a partial inventory snapshot; retry after Vinted has cooled down.");
      error.vintedRateLimited=true;
      throw error;
    }
    if(r.status===401||r.status===403){
      const challenged=String(r.headers?.get?.("cf-mitigated")||"").toLowerCase()==="challenge";
      const error=new Error(
        challenged
          ?`Vinted/Cloudflare challenged the browser API request for ${url.pathname}. Reload Vinted, confirm you are signed in, complete any browser check, then sync again.`
          :`Vinted refused the inventory API request (HTTP ${r.status}) for ${url.pathname}. The website may still be signed in. Reloading or opening more tabs will not resolve an API access denial. No inventory was uploaded; automatic checks will try again later.`
      );
      error.vintedForbidden=true;
      error.vintedChallenged=challenged;
      throw error;
    }
    if(!r.ok)throw new Error(`Vinted returned HTTP ${r.status} for ${url.pathname}`);
    if(/text\/html/i.test(String(r.headers?.get?.("content-type")||"")))throw Object.assign(new Error("Vinted API returned an HTML access page."),{vintedChallenged:true});
    return await r.json();
  }
  return null;
}
const LISTED_AT_CACHE_KEY="vintedListedAtCacheV3";
const LISTING_DETAIL_CACHE_KEY="vintedListingDetailCacheV4";
const LISTING_PAGE_AGE_CACHE_KEY="vintedListingPageAgeCacheV2";
async function enrichListingDates(listings){
  let stored={};try{stored=await chrome.storage.local.get([LISTED_AT_CACHE_KEY,LISTING_PAGE_AGE_CACHE_KEY])}catch{}
  const exactCache=(stored&&typeof stored[LISTED_AT_CACHE_KEY]==="object"&&stored[LISTED_AT_CACHE_KEY])||{};
  const ageCache=(stored&&typeof stored[LISTING_PAGE_AGE_CACHE_KEY]==="object"&&stored[LISTING_PAGE_AGE_CACHE_KEY])||{};
  const missing=[];let exactChanged=false,ageChanged=false;

  for(const row of listings.values()){
    if(!row?.id)continue;
    const direct=exactStamp(row.listed_at);
    if(direct){
      row.listed_at=direct;
      if(exactCache[row.id]!==direct){exactCache[row.id]=direct;exactChanged=true}
      continue;
    }

    const cachedExact=exactStamp(exactCache[row.id]);
    if(cachedExact){
      row.listed_at=cachedExact;
      row.listed_at_source="vinted_exact_cache";
      continue;
    }
    if(exactCache[row.id]){delete exactCache[row.id];exactChanged=true}
    row.listed_at=null;row.listed_at_source=null;

    const cached=ageCache[row.id];
    const cachedAge=VintedAge.advanceCached(cached);
    if(cachedAge!=null){
      row.listed_age_seconds=cachedAge;
      row.listed_age_source="vinted_page_cache";
      row.listed_age_text=cached?.listed_age_text||null;
      continue;
    }

    row.listed_age_seconds=null;
    row.listed_age_source=null;
    row.listed_age_text=null;
    if(["active","reserved","hidden","draft"].includes(String(row.status||"active"))){
      const url=new URL(row.vinted_url||`/items/${row.id}`,location.origin);
      if(url.origin===location.origin){
        missing.push({id:String(row.id),url:url.href});
      }
    }
  }

  const ids=new Set([...listings.keys()].map(String));
  for(const key of Object.keys(ageCache)){
    if(!ids.has(String(key))){delete ageCache[key];ageChanged=true}
  }
  if(exactChanged||ageChanged){
    try{
      const payload={};
      if(exactChanged)payload[LISTED_AT_CACHE_KEY]=exactCache;
      if(ageChanged)payload[LISTING_PAGE_AGE_CACHE_KEY]=ageCache;
      await chrome.storage.local.set(payload);
    }catch{}
  }
  return missing;
}

// Public item pages carry Product JSON-LD and/or Next.js hydration data.
// Vinted's old /api/v2/items/{id} JSON endpoint returns 404 on current sites.
const LISTING_DETAIL_RETRY_KEY="vintedListingDetailRetryV1";
function embeddedJsonObject(source,start){
  if(source[start]!=="{")return null;
  let depth=0,inString=false,escaped=false;
  for(let i=start;i<source.length&&i<start+750000;i++){
    const c=source[i];
    if(inString){
      if(escaped)escaped=false;
      else if(c==="\\")escaped=true;
      else if(c==='"')inString=false;
      continue;
    }
    if(c==='"'){inString=true;continue}
    if(c==="{")depth++;
    if(c==="}"&&!--depth){
      try{return JSON.parse(source.slice(start,i+1))}catch{return null}
    }
  }
  return null;
}
function itemPageData(html,id){
  if(typeof html!=="string"||html.length<40)return null;
  const expected=String(id);
  let chosen=null,source=null,pageImages=[];
  // Prefer the item represented in the Next.js React Server Component
  // payload, whose object shape resembles the original JSON API.
  const pieces=[];
  const pushes=/self\.__next_f\.push\(\[\s*\d+\s*,\s*("(?:\\.|[^"\\])*")\s*\]\s*\)/g;
  for(const match of html.matchAll(pushes)){
    try{pieces.push(JSON.parse(match[1]))}catch{}
  }
  const hydration=pieces.join("");
  const keys=/"(?:item|item_details|itemDetails)"\s*:\s*\{/g;
  for(const match of hydration.matchAll(keys)){
    const raw=embeddedJsonObject(hydration,match.index+match[0].lastIndexOf("{"));
    if(!raw||String(first(raw,"id","item_id")||"")!==expected)continue;
    const gallery=imageUrls(raw);
    if(gallery.length>pageImages.length)pageImages=gallery;
    if(!chosen||Object.keys(raw).length>Object.keys(chosen).length){
      chosen=raw;source="next_page";
    }
  }
  const productScripts=/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let product=null;
  for(const match of html.matchAll(productScripts)){
    try{
      const objects=[JSON.parse(match[1])];
      for(let i=0;i<objects.length&&i<30;i++){
        const node=objects[i];
        if(Array.isArray(node)){objects.push(...node);continue}
        if(!node||typeof node!=="object")continue;
        if(Array.isArray(node["@graph"])){objects.push(...node["@graph"]);continue}
        const kinds=[].concat(node["@type"]||[]).map(x=>String(x).toLowerCase());
        if(kinds.includes("product")){
          const url=String(first(node,"url","@id")||"");
          const matchId=url.match(/\/items\/(\d+)/);
          if(matchId&&matchId[1]!==expected)continue;
          product=node;break;
        }
      }
      if(product)break;
    }catch{}
  }
  let metadata=chosen?listingMetadata(chosen):{};
  let images=pageImages;
  let created=chosen?listingTimestamp(chosen):null;
  if(product){
    if(!metadata.description&&typeof product.description==="string")
      metadata.description=product.description.slice(0,2000);
    if(!metadata.category&&typeof product.category==="string")
      metadata.category=product.category;
    if(!metadata.condition&&typeof product.itemCondition==="string")
      metadata.condition=product.itemCondition.split("/").pop();
    if(!metadata.isbn&&typeof product.isbn==="string")metadata.isbn=product.isbn;
    if(!metadata.author){
      const author=product.author;
      if(author)metadata.author=metaText(author);
    }
    const photos=[].concat(product.image||[]).map(x=>typeof x==="string"?x:first(x,"url","contentUrl")).filter(x=>typeof x==="string"&&/^https:\/\//i.test(x));
    const productId=String(first(product,"url","@id")||"").match(/\/items\/(\d+)/)?.[1];
    const gallery=[...new Set(photos)];
    if(!images.length||(productId===expected&&gallery.length>images.length))images=gallery;
    if(!source)source="json_ld";
  }
  if(!source||(!Object.keys(metadata).length&&!images.length&&!created))return null;
  let age=null;
  // Reuse the already downloaded item response, with no extra Vinted request.
  if(!created&&typeof DOMParser!=="undefined"){
    try{age=explicitUploadedAge(new DOMParser().parseFromString(html,"text/html"))}catch{}
  }
  return {metadata,images,created,source,age};
}
async function fetchItemPage(row,minDelayMs=6000){
  const numericId=String(row.id||"");
  if(!/^\d+$/.test(numericId))throw Object.assign(new Error("Invalid item identifier"),{detailReason:"invalid_id"});
  let path="/items/"+numericId;
  try{
    const supplied=new URL(row.vinted_url||path,location.origin);
    if(supplied.origin===location.origin&&new RegExp("^/items/"+numericId+"(?:-|$)").test(supplied.pathname)){
      path=supplied.pathname;
    }
  }catch{}
  const delay=minDelayMs-(Date.now()-lastVintedFetchAt);
  if(delay>0)await wait(delay);
  lastVintedFetchAt=Date.now();
  const response=await fetch(new URL(path,location.origin),{
    method:"GET",credentials:"include",cache:"no-store",
    referrer:location.origin+"/",headers:{"Accept":"text/html,application/xhtml+xml"},
  });
  const status=Number(response.status);
  if(String(response.headers?.get?.("cf-mitigated")||"").toLowerCase()==="challenge")throw Object.assign(new Error("Vinted item page challenge"),{vintedChallenged:true,detailReason:"challenge"});
  if(status===401||status===403||status===429){
    const error=new Error("Vinted item page HTTP "+status);
    error.detailReason="http_"+status;
    error.vintedRateLimited=status===429;
    error.vintedForbidden=status===401||status===403;
    error.vintedChallenged=String(response.headers?.get?.("cf-mitigated")||"").toLowerCase()==="challenge";
    throw error;
  }
  if(!response.ok){
    const error=new Error("Vinted item page HTTP "+status);
    error.detailReason="http_"+status;
    throw error;
  }
  if(response.url){
    const finalUrl=new URL(response.url,location.origin);
    if(finalUrl.origin!==location.origin||!new RegExp("^/items/"+numericId+"(?:-|$)").test(finalUrl.pathname))
      throw Object.assign(new Error("Vinted item page redirected away from the requested listing"),{detailReason:"wrong_item"});
  }
  const body=await response.text();
  const pageTitle=body.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]||"";
  if(/too many requests|rate limit exceeded|you are rate limited/i.test(pageTitle))
    throw Object.assign(new Error("Vinted item page rate limit"),{vintedRateLimited:true,detailReason:"rate_limit"});
  if(/access denied|verify you are human|just a moment|security check|captcha/i.test(pageTitle))
    throw Object.assign(new Error("Vinted item page challenge"),{vintedChallenged:true,detailReason:"challenge"});
  const detail=itemPageData(body,numericId);
  if(!detail)throw Object.assign(new Error("No item metadata in Vinted page"),{detailReason:"unrecognized_page"});
  return detail;
}
async function enrichListingDetails(listings,reason="periodic",speed="normal",favouriteReserve=0,deadline=Date.now()+9*60*1000){
  let stored={};
  try{stored=await chrome.storage.local.get([LISTING_DETAIL_CACHE_KEY,LISTING_DETAIL_RETRY_KEY])}catch{}
  const cache=(stored&&typeof stored[LISTING_DETAIL_CACHE_KEY]==="object"&&stored[LISTING_DETAIL_CACHE_KEY])||{};
  const retries=(stored&&typeof stored[LISTING_DETAIL_RETRY_KEY]==="object"&&stored[LISTING_DETAIL_RETRY_KEY])||{};
  const eligible=[...listings.values()].filter(row=>row?.id&&["active","reserved","hidden","draft"].includes(String(row.status||"active")));
  const missing=[];let changed=false,retryChanged=false;
  const now=Date.now();
  function applyCached(row,cached){
    row.metadata={...(cached.metadata||{}),...(row.metadata||{})};
    const images=Array.isArray(cached.image_urls)?cached.image_urls.filter(Boolean):[];
    if(images.length){row.image_urls=images;row.image_url=images[0]}
    if(!row.listed_at&&cached.listed_at){
      const exact=exactStamp(cached.listed_at);
      if(exact){row.listed_at=exact;row.listed_at_source="vinted_detail_cache"}
    }
    if(!hasListingAge(row))applyPageAge(row,cached.age,"vinted_page_cache");
  }
  function needsDetail(row){
    const metadata=row.metadata||{};
    const images=Array.isArray(row.image_urls)?row.image_urls.filter(Boolean):[];
    // ISBN and author are not guaranteed fields on Vinted, even for books:
    // do not retry complete listings indefinitely just to obtain them.
    return !metadata.description||!metadata.category||!images.length;
  }
  for(const row of eligible){
    const cached=cache[row.id];
    if(cached&&typeof cached==="object"){
      applyCached(row,cached);
      if(!hasListingAge(row))missing.push(row);
      continue;
    }
    if(!needsDetail(row)&&hasListingAge(row)){
      cache[row.id]={
        metadata:{...(row.metadata||{})},
        image_urls:Array.isArray(row.image_urls)?row.image_urls.filter(Boolean):[],
        listed_at:exactStamp(row.listed_at)||null,
        age:null,
      };
      changed=true;
      continue;
    }
    missing.push(row);
  }
  // Scheduled checks reserve one of the existing three detail slots for a
  // rendered item if any publication age remains unknown.
  const missingPublishedAge=row=>row.status!=="draft"&&!hasListingAge(row);
  const reserveRendered=reason==="periodic"&&eligible.some(missingPublishedAge);
  const effectiveSpeed=eligible.some(missingPublishedAge)?recoverySpeed(speed):"normal";
  const {budget,spacing}=AGE_RECOVERY_PRESETS[effectiveSpeed];
  const queue=missing.filter(row=>{
    const attempt=retries[row.id];
    return !attempt||Number(attempt.next_retry_at||0)<=now;
  }).filter(row=>effectiveSpeed==="normal"||missingPublishedAge(row))
    .sort((a,b)=>Number(missingPublishedAge(b))-Number(missingPublishedAge(a)))
    .slice(0,Math.max(0,budget-(reserveRendered?1:0)-favouriteReserve));
  let enriched=0,rateLimited=false,accessBlocked=false,failures=0,attempted=0;
  for(const [index,row] of queue.entries()){
    if(Date.now()+spacing>=deadline)break;
    try{
      attempted++;
      const detail=await fetchItemPage(row,spacing);
      row.metadata={...detail.metadata,...(row.metadata||{})};
      if(detail.images.length){row.image_urls=detail.images;row.image_url=detail.images[0]}
      if(detail.created&&!row.listed_at){row.listed_at=detail.created;row.listed_at_source="vinted_page"}
      const observation=detail.age?ageObservation(detail.age):null;
      if(observation&&!hasListingAge(row))applyPageAge(row,observation,"vinted_page_uploaded");
      cache[row.id]={
        metadata:{...(cache[row.id]?.metadata||{}),...detail.metadata},
        image_urls:detail.images.length?detail.images.slice(0,20):(cache[row.id]?.image_urls||[]),
        listed_at:exactStamp(row.listed_at)||null,
        age:observation||cache[row.id]?.age||null,
      };
      changed=true;
      if(!hasListingAge(row)){
        // A page can provide good metadata but no publication evidence.
        // Defer it so unknown ages cannot starve later listings.
        retries[row.id]={failures:0,next_retry_at:Date.now()+168*3600000,reason:"missing_upload_age"};
        retryChanged=true;
      }else if(retries[row.id]){delete retries[row.id];retryChanged=true}
      enriched++;
      traceBridge("details.item.ok","attempt="+(index+1)+" source="+detail.source+" age="+(hasListingAge(row)?"known":"unknown"));
    }catch(error){
      failures++;
      const label=String(error?.detailReason||"fetch_error").slice(0,50);
      const previous=retries[row.id]||{};
      const failureCount=Math.min(10,Math.max(0,Number(previous.failures||0))+1);
      // Failed pages are deferred, not repeatedly requested in every manual
      // or scheduled sync. Retry other items in the wardrobe next time.
      const hours=label==="http_404"?168:Math.min(168,2**failureCount);
      retries[row.id]={
        failures:failureCount,next_retry_at:Date.now()+hours*3600000,
        reason:label,
      };
      retryChanged=true;
      traceBridge("details.item.failed","attempt="+(index+1)+" reason="+label+" retry_hours="+hours,"warning");
      if(isAccessError(error)){
        accessBlocked=true;
        rateLimited=isRateLimitError(error);
        break;
      }
    }
  }
  const ids=new Set(eligible.map(row=>String(row.id)));
  for(const key of Object.keys(cache)){
    if(!ids.has(String(key))){delete cache[key];changed=true}
  }
  for(const key of Object.keys(retries)){
    if(!ids.has(String(key))){delete retries[key];retryChanged=true}
  }
  if(changed||retryChanged){
    try{
      const data={};
      if(changed)data[LISTING_DETAIL_CACHE_KEY]=cache;
      if(retryChanged)data[LISTING_DETAIL_RETRY_KEY]=retries;
      await chrome.storage.local.set(data);
    }catch{}
  }
  const pending=missing.filter(row=>!hasListingAge(row)||!cache[row.id]).length;
  // Only failed requests with a future retry deadline are cooling down.
  // Items waiting for the three-per-sync budget are pending but NOT blocked.
  const cooldown=missing.filter(row=>
    (!hasListingAge(row)||!cache[row.id])&&Number(retries[row.id]?.next_retry_at||0)>Date.now()
  ).length;
  return {
    enriched,attempted,budget,spacing_ms:spacing,recovery_speed:effectiveSpeed,failed:failures,
    pending,deferred:pending,cooldown,
    rate_limited:rateLimited,access_blocked:accessBlocked,
  };
}
// A wardrobe snapshot is authoritative only if every reported page arrived.
async function paged(path,keys,params={},perPage=96,required=false,optionalSnapshot=false){
  const rows=[];
  let completed=false;
  let expectedTotal=null;
  let reliable=true;
  const seenIds=new Set();
  let pageError=null;
  try{
  for(let page=1;page<=30;page++){
    const payload=await fetchJson(path,{...params,page,per_page:perPage});
    if(payload===null){
      if(required)throw new Error("Vinted returned HTTP 404 for required endpoint "+path);
      return null;
    }
    if(payload?.code!=null&&Number(payload.code)!==0)
      throw new Error("Vinted returned application error code "+String(payload.code).slice(0,60)+" for "+path);
    const source=payload?.data;
    const valid=Array.isArray(payload)||
      Boolean(payload&&typeof payload==="object"&&(
        keys.some(key=>Array.isArray(payload[key]))||
        Array.isArray(source)||
        (source&&typeof source==="object"&&keys.some(key=>Array.isArray(source[key])))
      ));
    if(required&&!valid){
      const shape=Object.keys(payload||{}).slice(0,12).join(",");
      traceBridge("inventory.unexpected.response","keys="+shape,"error");
      throw new Error("Vinted returned unexpected inventory response for "+path+" (keys: "+shape+").");
    }
    const chunk=listFrom(payload,keys);
    const p=payload?.pagination||payload?.data?.pagination;
    const rawTotal=p?.total_entries??p?.totalEntries;
    if(rawTotal!=null&&Number.isInteger(Number(rawTotal))&&Number(rawTotal)>=0){
      if(expectedTotal!==null&&expectedTotal!==Number(rawTotal)&&required){
        if(!optionalSnapshot)throw new Error("Vinted wardrobe reported inconsistent total item counts.");
        reliable=false;
      }
      expectedTotal=Number(rawTotal);
    }
    if(optionalSnapshot){
      for(const raw of chunk){
        let item;
        try{item=favouriteItemRow(raw)}catch{reliable=false;continue}
        if(!item.id||!/^\d+$/.test(item.id)||seenIds.has(item.id)){
          reliable=false;continue;
        }
        seenIds.add(item.id);rows.push(item);
      }
    }else{
      if(required){
        for(const item of chunk){
          const id=idOf(item);
          if(!id)throw new Error("Vinted wardrobe returned an item without an ID.");
          if(seenIds.has(id))throw new Error("Vinted wardrobe repeated a listing across pages. No snapshot uploaded.");
          seenIds.add(id);
        }
      }
      rows.push(...chunk);
    }
    traceBridge("inventory.page","page="+page+" rows="+chunk.length+" total="+rows.length);
    if(!chunk.length){completed=true;break}
    const totalPages=Number(p?.total_pages??p?.totalPages);
    if(Number.isInteger(totalPages)&&totalPages>0&&page>=totalPages){
      completed=true;break;
    }
    if(p?.has_more===false||p?.hasMore===false){
      completed=true;break;
    }
    if(chunk.length<perPage&&!(Number.isInteger(totalPages)&&totalPages>page)
      &&p?.has_more!==true&&p?.hasMore!==true
      &&!(Number(p?.next_page??p?.nextPage)>page)){
      completed=true;break;
    }
  }
  }catch(error){
    if(!optionalSnapshot||!rows.length)throw error;
    pageError=error;reliable=false;
  }
  if(optionalSnapshot){
    const complete=completed&&reliable&&(expectedTotal===null||rows.length===expectedTotal);
    if(!complete)traceBridge("favourites.partial","received="+rows.length+" reported="+expectedTotal+"; upsert only; no removals"+(pageError?"; "+String(pageError.message||pageError):""),"warn");
    return {rows,complete,reported:expectedTotal,blocked:isAccessError(pageError),rateLimited:isRateLimitError(pageError)};
  }
  if(required&&!completed)throw new Error("Vinted wardrobe pagination did not complete; no snapshot uploaded.");
  if(required&&expectedTotal!==null&&rows.length!==expectedTotal)
    throw new Error("Vinted wardrobe returned "+rows.length+" items but reports "+expectedTotal+"; no snapshot uploaded.");
  return rows;
}

function applyServerPublicationEvidence(listings,evidence){
  let restored=0;
  for(const row of listings.values()){
    const data=evidence?.[row.id];
    if(!data||row.listed_at)continue;
    const exact=exactStamp(data.listed_at);
    if(exact&&["list","vinted_page","vinted_detail","vinted_exact_cache","vinted_detail_cache"].includes(data.listed_at_source)){
      row.listed_at=exact;row.listed_at_source=data.listed_at_source;restored++;continue;
    }
    if(hasListingAge(row)||!String(data.listed_age_source||"").startsWith("vinted_page"))continue;
    const observed=Date.parse(data.listed_age_observed_at||"")/1000;
    if(!Number.isFinite(observed)||observed<=0)continue;
    const age=VintedAge.advanceCached({listed_age_seconds:data.listed_age_seconds,age_observed_at:observed});
    if(age==null)continue;
    row.listed_age_seconds=age;row.listed_age_source=data.listed_age_source;row.listed_age_text=data.listed_age_text||null;
    restored++;
  }
  return restored;
}
async function collectVintedData(reason="periodic",serverEvidence={},speed="normal",saveFavourites=async()=>{},priorityId=null){
  traceBridge("collect.start","reason="+reason);
  const favouriteDeadline=Date.now()+9*60*1000;
  const currentPayload=await fetchJson("/api/v2/users/current");
  const currentRaw=currentPayload?.user||currentPayload||{};
  const userId=idOf(currentRaw);
  if(!userId)throw new Error("This Vinted tab is not signed in.");
  traceBridge("account.ready");
  try{await chrome.storage.local.set({vintedAccountId:userId})}catch{}

  let profileRaw=currentRaw;
  try{
    const profilePayload=await fetchJson(`/api/v2/users/${userId}`,{localize:"false"});
    profileRaw=profilePayload?.user||profilePayload||currentRaw;
  }catch(error){if(isAccessError(error))throw error}

  const countValue=(...keys)=>{
    const value=first(profileRaw,...keys);
    if(Array.isArray(value))return value.length;
    const parsed=Number(value);
    return Number.isFinite(parsed)?Math.round(parsed):null;
  };
  const currentUser={
    id:userId,
    username:nameOf(profileRaw)||nameOf(currentRaw),
    followers_count:countValue("followers_count","follower_count","followers"),
    following_count:countValue("following_count","followings_count","following")
  };

  const listings=new Map();
  let secondaryRateLimited=false,secondaryAccessBlocked=false;
  // The user's live wardrobe is /wardrobe/{id}/items. The old
  // /users/{id}/items route is not available for all marketplaces.
  traceBridge("listings.active.start","wardrobe API");
  const activeRows=await paged("/api/v2/wardrobe/"+userId+"/items",
    ["items","user_items"],{},96,true);
  for(const raw of activeRows){
    const row=listingRow(raw,null);
    if(row.id)listings.set(row.id,row);
  }
  traceBridge("listings.active.done","rows="+activeRows.length);
  if(!listings.size)throw new Error(
    "Vinted's wardrobe returned no listings. No inventory was uploaded to protect existing stock."
  );
  // Save the account identifier locally so subsequent unattended checks can
  // use the stable profile URL instead of the redirecting Vinted homepage.
  try{await chrome.storage.local.set({vintedAccountId:userId})}catch{}
  // Restore previously observed exact and relative publication evidence even
  // when all other listing metadata was already cached.
  await enrichListingDates(listings);
  const restored=applyServerPublicationEvidence(listings,serverEvidence);
  traceBridge("ages.server.restored","count="+restored);
  const visibleId=location.pathname.match(/^\/items\/(\d+)(?:-|$)/)?.[1];
  const visibleRow=visibleId?listings.get(visibleId):null;
  if(visibleRow&&!visibleRow.listed_at&&typeof document!=="undefined"){
    const access=renderedPageAccessState();
    const age=!access.rate_limited&&!access.challenged?explicitUploadedAge(document):null;
    if(age){
      const observation=ageObservation(age);
      applyPageAge(visibleRow,observation,"vinted_page_uploaded");
      try{
        const stored=await chrome.storage.local.get([LISTING_PAGE_AGE_CACHE_KEY]);
        const cache=stored[LISTING_PAGE_AGE_CACHE_KEY]||{};
        cache[visibleId]=observation;
        await chrome.storage.local.set({[LISTING_PAGE_AGE_CACHE_KEY]:cache});
      }catch{}
    }
  }
  const detailEligible=[...listings.values()].filter(row=>row?.id&&["active","reserved","hidden","draft"].includes(String(row.status||"active"))).length;
  let favouriteItems=[];
  let favouritesComplete=false;
  let favouritesState="skipped",favouritesReported=null;
  let optionalRateLimited=false,optionalAccessBlocked=false;
  // Determine actual favourite work before allocating the shared detail budget.
  // Stop immediately on a Vinted denial; never retry the optional endpoint.
  if(!secondaryAccessBlocked){
    try{
      const result=await paged(
        `/api/v2/users/${userId}/items/favourites`,
        ["items","user_items"],{include_sold:"true"},96,true,true
      );
      favouriteItems=result.rows;
      favouritesComplete=result.complete;
      favouritesReported=result.reported;
      favouritesState=result.complete?"complete":"partial";
      await saveFavourites(favouriteItems,favouritesReported);
      if(result.blocked){optionalAccessBlocked=true;optionalRateLimited=result.rateLimited}
    }catch(error){
      favouritesState="failed";
      traceBridge("favourites.failed",error?.message||error,"warn");
      if(isAccessError(error)){optionalAccessBlocked=true;optionalRateLimited=isRateLimitError(error)}
    }
  }
  let favouriteReserve=0;
  if(favouriteItems.length&&!optionalAccessBlocked){
    let cached={};
    try{cached=(await chrome.storage.local.get(["vintedFavouriteDetailsV1"])).vintedFavouriteDetailsV1||{}}catch{}
    if(favouriteItems.some(row=>favouriteDetailNeedsRefresh(cached[row.id])||row.id===priorityId)){
      const preset=AGE_RECOVERY_PRESETS[recoverySpeed(speed)];
      favouriteReserve=Math.max(1,Math.floor(preset.budget/3));
    }
  }
  // Alternate which queue receives the first slot in Normal mode while keeping
  // a rendered-age slot for scheduled inventory checks.
  if(!optionalAccessBlocked&&favouriteItems.length){
    const preset=AGE_RECOVERY_PRESETS[recoverySpeed(speed)];
    const effective= [...listings.values()].some(row=>row.status!=="draft"&&!hasListingAge(row))?preset:AGE_RECOVERY_PRESETS.normal;
    favouriteReserve=Math.min(favouriteReserve,Math.max(1,Math.floor(effective.budget/3)));
    const enrichment=await enrichFavouriteDetails(favouriteItems,reason,{
      budget:favouriteReserve,spacing:effective.spacing,deadline:favouriteDeadline,
      priorityId,checkpoint:rows=>saveFavourites(rows,favouritesReported,true)
    });
    favouriteReserve=enrichment.attempted;
    if(enrichment.blocked){optionalAccessBlocked=true;optionalRateLimited=enrichment.rateLimited}
  }
  const detailSync=secondaryAccessBlocked||optionalAccessBlocked
    ? {enriched:0,attempted:0,pending:detailEligible,deferred:detailEligible,rate_limited:secondaryRateLimited||optionalRateLimited,access_blocked:true}
    : await enrichListingDetails(listings,reason,speed,favouriteReserve,favouriteDeadline);
  traceBridge("details.done","enriched="+detailSync.enriched+" attempted="+detailSync.attempted+" failed="+(detailSync.failed||0)+" pending="+detailSync.pending+" cooldown="+(detailSync.cooldown||0)+" blocked="+Boolean(detailSync.access_blocked));
  // No separate age-page sweep: publication evidence travels in the normal snapshot.
  const ageScanItems=[];
  const activeAgeRows=[...listings.values()].filter(row=>["active","reserved","hidden"].includes(String(row.status||"active")));
  const knownAges=activeAgeRows.filter(hasListingAge).length;
  traceBridge("ages.coverage","known="+knownAges+" total="+activeAgeRows.length+" inventory="+listings.size);

  let notifications=[];
  const orders=[];
  if(!detailSync.rate_limited&&!detailSync.access_blocked&&!optionalAccessBlocked){
    traceBridge("optional.start");
    for(const path of["/api/v2/notifications","/web/api/notifications/notifications"]){
      try{
        const payload=await fetchJson(path,{page:1,per_page:100});
        if(payload!==null){
          notifications=listFrom(payload,["notifications","items","entries"]).map(notificationRow).filter(row=>row.category==="favorite").map(row=>({id:row.id,category:row.category,item_id:row.item_id,item_title:row.item_title,actor:row.actor,occurred_at:row.occurred_at}));
          break;
        }
      }catch(error){
        if(isAccessError(error)){optionalAccessBlocked=true;optionalRateLimited=isRateLimitError(error);break}
      }
    }
    if(!optionalAccessBlocked){
      for(const[type,direction]of[["sold","sell"],["purchased","buy"]]){
        try{
          const rows=await paged("/api/v2/my_orders",["my_orders","orders","items"],{type,status:"all"},100);
          for(const raw of rows||[])orders.push(orderRow(raw,direction));
        }catch(error){
          if(isAccessError(error)){optionalAccessBlocked=true;optionalRateLimited=isRateLimitError(error);break}
        }
      }
    }
  }

  const apiRateLimited=Boolean(detailSync.rate_limited||secondaryRateLimited||optionalRateLimited);
  traceBridge("snapshot.ready","listings="+listings.size+" favourites="+favouriteItems.length+" orders="+orders.length+" rateLimited="+apiRateLimited);
  return{collected_at:Date.now()/1000,inventory_complete:true,current_user:currentUser,listings:[...listings.values()],notifications,orders,favourites:favouriteItems,favourites_complete:favouritesComplete,favourites_state:favouritesState,favourites_reported:favouritesReported,market_results:[],age_scan_items:ageScanItems,detail_sync:{...detailSync,age_known:knownAges,age_total:activeAgeRows.length,age_restored:restored,api_rate_limited:apiRateLimited,detail_endpoint_rate_limited:Boolean(detailSync.rate_limited),rate_limited:apiRateLimited,secondary_rate_limited:secondaryRateLimited,optional_rate_limited:optionalRateLimited,optional_access_blocked:optionalAccessBlocked}};
}


function renderedPageAccessState(){
  const title=String(document.title||"").toLowerCase();
  const body=String(document.body?.innerText||document.body?.textContent||"").toLowerCase();
  const sample=(title+"\n"+body).slice(0,120000);
  const rateLimited=[
    "you are rate limited",
    "too many requests",
    "request rate limit exceeded",
    "access to this site is blocked",
    "rate limit exceeded",
  ].some(value=>sample.includes(value));
  const challenged=[
    "verify you are human",
    "confirm you are human",
    "security check",
    "captcha",
    "access denied",
  ].some(value=>sample.includes(value));
  return{rate_limited:rateLimited,challenged};
}

// A collection may take minutes. Never hold a Chrome message port open.
let collectionJob=null;
function startCollection(reason,id,serverEvidence={},speed="normal",priorityId=null){
  if(collectionJob?.status==="running")
    return {ok:false,error:"A Vinted collection is already running."};
  collectionJob={id,status:"running",startedAt:Date.now()};
  const job=collectionJob;
  const checkpoint=async(rows,reported,detailsOnly=false)=>{
    if(!rows.length)return;
    try{
      const response=await chrome.runtime.sendMessage({
        type:"bridge-favourites-checkpoint",job_id:job.id,
        favourites:rows,favourites_reported:reported,details_only:detailsOnly,
      });
      if(!response?.ok)throw new Error(response?.error||"Checkpoint unavailable");
    }catch(error){
      // Older servers and temporary dashboard outages still support the
      // existing final snapshot. Do not retry Vinted or discard its rows.
      traceBridge("favourites.checkpoint.failed",error?.message||error,"warn");
    }
  };
  collectVintedData(reason,serverEvidence,speed,checkpoint,priorityId).then(snapshot=>{
    job.result={ok:true,snapshot};
    job.status="done";
  }).catch(error=>{
    job.result={ok:false,error:error instanceof Error?error.message:String(error),
      rate_limited:isRateLimitError(error),access_blocked:isAccessError(error)};
    traceBridge("collect.failed",error?.stack||error?.message||error,"error",{
      job_id:job.id,rate_limited:job.result.rate_limited,access_blocked:job.result.access_blocked,
    });
    job.status="done";
  });
  return {ok:true,started:true};
}
chrome.runtime.onMessage.addListener((message,_sender,sendResponse)=>{
  if(message?.type==="collect-vinted-start"){
    sendResponse(startCollection(message.reason||"periodic",String(message.job_id||""),message.age_evidence||{},recoverySpeed(message.recovery_speed),message.priority_id||null));
    return;
  }
  if(message?.type==="collect-vinted-result"){
    if(!collectionJob||collectionJob.id!==String(message.job_id||"")){
      sendResponse({ok:false,error:"Vinted collection lost its context (tab reloaded or replaced). No data was uploaded."});
      return;
    }
    if(collectionJob.status==="running"){
      sendResponse({ok:true,state:"running"});
      return;
    }
    const result=collectionJob.result;
    collectionJob=null;
    sendResponse(result);
    return;
  }
  if(message?.type==="bridge-content-protocol"){
    sendResponse({ok:true,protocol:BRIDGE_CONTENT_PROTOCOL});
    return;
  }
  if(message?.type==="collect-vinted-data"){
    collectVintedData(message.reason||"periodic",message.age_evidence||{},recoverySpeed(message.recovery_speed))
      .then(snapshot=>sendResponse({ok:true,snapshot}))
      .catch(error=>{
        traceBridge("collect.failed",error?.stack||error?.message||error,"error");
        sendResponse({
        ok:false,
        error:error instanceof Error?error.message:String(error),
        rate_limited:isRateLimitError(error),access_blocked:isAccessError(error),
      });
      });
    return true;
  }
  if(message?.type==="read-vinted-uploaded-age"){
    const access=renderedPageAccessState();
    const currentId=location.pathname.match(/\/items\/(\d+)/)?.[1]||null;
    const age=!access.rate_limited&&!access.challenged&&currentId&&String(currentId)===String(message.item_id)
      ? explicitUploadedAge(document)
      : null;
    sendResponse({ok:true,age,...access});
  }
});

})();
