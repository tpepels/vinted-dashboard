"use strict";
// Real headless-browser regression: click the purchase-cost button and ensure
// revenue still renders when optional APIs fail. Inline assets avoid serving
// a test API or needing network access.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {pathToFileURL} = require("node:url");
const {execFileSync,spawn} = require("node:child_process");

const root=path.join(__dirname,"..");
const html=fs.readFileSync(path.join(root,"app/product_static/index.html"),"utf8");
const css=fs.readFileSync(path.join(root,"app/product_static/styles.css"),"utf8");
const scripts=["category_tables.js","app.js","reseller_tools.js"];
const bootstrap=String.raw`
  (()=>{
  // No external network requests in the file-based browser test. The browser
  // must still render the original URL and handle a failed image.
  window.dashboardTestErrors=[];
  window.addEventListener("error",e=>window.dashboardTestErrors.push(String(e.message)+" @ "+String(e.filename)+":"+e.lineno+":"+e.colno));
  window.addEventListener("unhandledrejection",e=>window.dashboardTestErrors.push(String(e.reason)));
  window.fixture={empty:false,failTodayAnalytics:false,failFavourites:false,failShortlist:false,failFinance:false,large:false,confirm:true,failedSync:false,devConsole:false};
  window.confirm=()=>window.fixture.confirm;
  window.requests=[];
  window.holdRequest=(fragment,method="GET")=>{
    let release,arrive;const pending=new Promise(r=>release=r),arrived=new Promise(r=>arrive=r);
    window.requestGate={fragment,method,pending,arrive};
    return {release,arrived};
  };
  const bag={id:"stock-bag",sku:"BAG-1",title:"Vintage leather bag",category:"bag",quantity:1,location:"Shelf B",cost_cents:1000,recorded_cost_cents:1000,effective_ask_cents:9000,potential_margin_cents:8000,currency:"EUR",stock_authority:"physical",status:"active",attributes:{brand:"Example",model:"Tote",default_price_cents:9000},listings:[]};
  const thumb="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const photoRows=[{id:"photo-one",label:"Front",position:0,width:100,height:80,sha256:"a".repeat(64),url:thumb},{id:"photo-two",label:"Back",position:1,width:100,height:80,sha256:"b".repeat(64),url:thumb}];
  let indexedJob=null;
  const listingRows=[
    {id:"listing-high",title:"Vintage bag",channel:"vinted",external_id:"10",inventory_category:"bag",inventory_item_id:"stock-bag",status:"active",currency:"EUR",price_cents:9000,favourites:4,views:20,image_url:"https://example.invalid/first.jpg",listed_at:"2026-09-01T00:00:00Z"},
    {id:"listing-low",title:"Vintage bag",channel:"vinted",external_id:"11",inventory_category:"bag",status:"active",currency:"EUR",price_cents:1000,favourites:0,views:3,listed_at:"2026-10-01T00:00:00Z"},
    {id:"listing-unknown",title:"Unpriced bag",channel:"vinted",external_id:"12",inventory_category:"bag",status:"active",currency:"EUR",price_cents:null,favourites:null,views:null}
  ];
  const favourites=listingRows.slice(0,2).map((r,i)=>({...r,id:"fav-"+i,seller:"Seller "+i,metadata:{brand:"Example",description:"A leather bag"},image_urls:[],last_seen_at:"2026-10-02T00:00:00Z",detail_complete:true}));
  const workspace={id:"test",slug:"test",name:"Test",settings:{}};
  const connectors=[{channel:"vinted",display_name:"Vinted",configured:true,operational:true,last_synced_at:new Date().toISOString()},{channel:"vestiaire",display_name:"Vestiaire Collective"},{channel:"etsy",display_name:"Etsy",configured:false}];
  let historicalBulkApplied=false;
  let historicalManualCost=null;
  let historicalQuantity=5;
  let shippingStage="pending";
  window.shippingBatchIds=[];
  const shippingRows=["pack-one","pack-two"].map((id,i)=>({
    id,title:"Order "+(i+1),order_id:id,channel:"vinted",status:"paid",lifecycle_status:"paid",
    ready:true,closed:false,remote_sent:false,quantity:2,quantity_source:"marketplace",
    contents_complete:true,contents:[{title:"Book",quantity:1,sku:"BOOK-1",location:"Shelf A"},
      {title:"Bag",quantity:1,sku:"BAG-1",location:"Shelf B"}]
  }));
  const analytics={
    sales_all_time_count:37, sales_all_time_revenue_known_count:37,
    sales_all_time_totals:[{currency:"EUR",cents:123456}],
    sales_ytd_count:14, sales_ytd_revenue_known_count:14,
    sales_ytd_cents:45678, currency:"EUR",
    active_inventory:15, priced_inventory_count:12, costed_inventory_count:0,
    margin_inventory_count:0, inventory_cost_cents:0,
    inventory_ask_cents:50000, inventory_potential_margin_cents:0,
    sales_ytd_costed_count:0
  };
  const bodyFor=(url,options)=>{
    if(url.includes("/api/auth/me"))return {
      app_name:"Reseller Dashboard",workspace,user:{id:"test-user"},
      bridge_version:"3.4.5", billing:{enabled:false}
    };
    if(url.includes("/api/app/inventory/average-cost"))return {
      ok:true,eligible_items:15,affected_units:15,already_costed:0,
      other_currency:0,estimated_cost_cents:1500,updated:options?.body?.includes('"preview":false')?15:0
    };
    if(url.includes("/api/app/workflows/shipping/batch")){
      const payload=JSON.parse(options.body);window.shippingBatchIds=payload.ids;
      shippingStage=payload.stage;return {updated:payload.ids.length};
    }
    if(url.includes("/api/app/workflows?"))return {shipping:shippingRows.map(r=>({...r,stage:shippingStage})),preparation:[]};
    if(url.includes("/api/app/inventory/store-stock-audit"))return {job:{status:"running"},eligible:1,results:[],counts:{}};
    if(url.includes("/api/app/inventory"))return {items:window.fixture.empty?[]:window.fixture.large?Array.from({length:435},(_,i)=>({...bag,id:"stock-"+i,sku:"SKU-"+i,title:"Stock item "+i})):url.includes("?")?[bag]:[{...bag,id:"reconcile-only"}]};
    if(url.includes("/api/app/listings"))return {listings:window.fixture.empty?[]:listingRows,age_history_pending:false};
    if(url.includes("/api/app/vinted-favourites"))return window.fixture.failFavourites?null:{favourites:window.fixture.empty?[]:favourites,sync:{state:"complete",received:favourites.length}};
    if(url.includes("/api/app/today"))return {work_queue:[{id:"task-1",kind:"shipping",title:"Pack the pending order",detail:"Shelf B",view:"sales",priority:"urgent"}]};
    if(url.includes("/api/app/reseller/learning/models"))return {policy:window.fixture.modelPolicy||{enabled:false,days:365,interval_days:7},versions:[],jobs:window.fixture.modelQueued?[{id:"job-1",status:"queued",created_at:"2026-12-01T00:00:00Z"}]:[]};
    if(url.includes("/api/app/reseller/learning/policy")){window.fixture.modelPolicy=JSON.parse(options.body);return {saved:true};}
    if(url.includes("/api/app/reseller/learning/train")){window.fixture.modelQueued=JSON.parse(options.body);return {job_id:"job-1",status:"queued"};}
    if(url.includes("/api/app/reseller/experiments/candidates"))return {rows:[{id:"exp-stock-1",title:"Book A",sku:"B1",stratum:"book/EUR/3",ask_cents:1000,currency:"EUR"},{id:"exp-stock-2",title:"Book B",sku:"B2",stratum:"book/EUR/3",ask_cents:1000,currency:"EUR"}]};
    if(url.endsWith("/api/app/reseller/experiments")&&options.method==="POST"){window.fixture.experiment=JSON.parse(options.body);return {id:"exp-1"};}
    if(url.endsWith("/api/app/reseller/experiments"))return {rows:[]};
    if(url.includes("/api/app/reseller/experiments/exp-1/assignments/")){window.fixture.experimentConfirmed=JSON.parse(options.body);return {saved:true};}
    if(url.includes("/api/app/reseller/experiments/exp-1")){
      const engagement=Object.fromEntries(["views_24h","views_72h","favourites_24h","favourites_72h"].map(k=>[k,{mean:null,n:0}]));
      return {id:"exp-1",title:"Browser price trial",kind:"price",status:"running",deadline:"2099-12-01T00:00:00Z",matured:false,arms:["Keep price","Reduce price"],risk_difference_bounds:[-1,1],paired_effect:{status:"awaiting_followup",pairs:1,complete_pairs:0,minimum_pairs:20},price_response:{status:"awaiting_followup",assigned:2,adherent:0,unobserved_fingerprints:[]},recorded_proceeds:[],outcomes:["control","treatment"].map(arm=>({arm,assigned:1,confirmed:0,sold:0,known:0,rate_low:0,rate_high:1,engagement})),assignments:[{id:"assignment-1",arm:"control",items:[{id:"exp-stock-1",title:"Book A",currency:"EUR",baseline:{price_cents:1000}}],outcome:null,choices:[{id:"listing-exp",title:"Book A",external_id:"123"}],confirmation:window.fixture.experimentConfirmed?{at:"2026-12-01T00:00:00Z"}:null}]};
    }
    if(url.includes("/api/app/learning/report")){
      if(window.fixture.failLearning)return null;
      const horizon=Number(url.match(/horizon=(\d+)/)?.[1]||30);
      return {schema_version:1,since:"2025-12-01T00:00:00Z",as_of:"2026-12-01T00:00:00Z",horizon_days:horizon,
        event_counts:{listing_observation:100,seller_intervention:2},examples:30,labelled:12,censored:18,
        missing_features:{price_cents:2,currency:8,views:4,favourites:5},event_digest:"test-digest",
        evaluation:{train:8,validation:4,excluded_labelled:0,status:"insufficient_data",models:[]}};
    }
    if(url.includes("/api/app/onboarding"))return {completed:true};
    if(url.includes("/api/app/connectors"))return {connectors:connectors.map(c=>c.channel==="vinted"&&window.fixture.failedSync?{...c,last_run:{status:"failed"}}:c)};
    if(url.includes("/api/app/extension/devices"))return {devices:[],latest_version:"3.4.27"};
    if(url.includes("/api/app/settings")){if(options.method==="PATCH")workspace.name=JSON.parse(options.body).name;return {workspace:{...workspace},billing:{enabled:false},security:{derived_encryption_key:false}};}
    if(url.includes("/api/app/diagnostics/status")||url.includes("/api/app/diagnostics/logs"))return {runtime:{environment:"test"},worker:{healthy:true},jobs:[],connector_runs:[],dev_console:window.fixture.devConsole};
    if(url.includes("/api/app/reseller/subjects"))return {items:[bag,{...bag,id:"stock-other",title:"Other stock"}],sales:[]};
    if(url.includes("/api/app/reseller/ageing")){
      return {coverage:{stock_records:1,physical_records:1,purchase_dates:1,listing_records:2,publication_dates:1,predictions:1},
        capital:[{currency:"EUR",known_cents:1000,estimated_cents:0,unknown_records:0}],
        stocks:[{id:"stock-bag",sku:"BAG-1",title:"Vintage leather bag",category:"bag",quantity:1,purchase_source:"recorded_purchase_date",holding_age_days:120,capital_cents:1000,currency:"EUR",active_listings:1,action:"review_holding"}],
        listings:[{id:"listing-high",item_id:"stock-bag",title:"Vintage bag",channel:"vinted",category:"bag",listing_age_days:40,prediction:{status:"estimated",observed_age_days:35,observed_at:"2026-12-01T10:00:00Z",probabilities:{"7":{probability:.15,low:.1,high:.25},"30":{probability:.4,low:.3,high:.5}},median_days:50,cohort:"category"},action:"review_listing"},
          {id:"unknown-book",title:"Uncertain book",channel:"vinted",listing_age_days:null,prediction:{status:"insufficient_validation"},action:"match_stock"}],
        model:{version:"landmark_km_v1",split_at:"2026-09-01T10:00:00Z",train:100,train_events:40,train_censored:60,validation:30,groups:[{channel:"vinted",landmark:30,train:100,validation:30,model:"global",validated_horizons:[30],metrics:{"30":{scored:25,censored:5,baseline:{brier:.2},global:{brier:.18,predicted:.4,observed:.42,calibration:[{predicted:.4,observed:.42,count:25}]}}}}]}};
    }
    if(url.includes("/api/app/reseller/books/discover")){
      const params=JSON.parse(options.body),items=[1,2].map(n=>({id:"book-"+n,title:"Book "+n,sku:"B-"+n,available:3,
        isbn:n===1?"9780306406157":"9780140328721",currency:"EUR",quantity:1,ask_cents:400,cost_cents:100,age_days:90}));
      window.fixture.bookDiscoveryParams=params;
      return {physical_books:2,unconfirmed_stock:0,missing_isbn:0,missing_age:0,missing_cost:0,other_currency:0,
        edition_groups:items.map(r=>({isbn:r.isbn,copies:3,items:[r]})),candidate_count:1,
        candidates:[{items,currency:"EUR",reasons:[{field:"author",value:"Writer"}],oldest_age_days:90,offer_cents:720,profit_cents:520}]};
    }
    if(url.endsWith("/api/app/reseller/bundle")){
      const params=JSON.parse(options.body);window.fixture.bundleParams=params;
      const items=params.items.map(r=>({...r,title:r.id==="book-1"?"Book 1":"Book 2",ask_cents:400,cost_cents:100,cost_source:"inventory"}));
      const count=items.reduce((n,r)=>n+r.quantity,0),ask=count*400,offer=params.offer_cents??Math.round(ask*(1-params.discount_bps/10000));
      return {currency:"EUR",items,asking_cents:ask,cost_cents:count*100,offer_cents:offer,profit_cents:offer-count*100,
        break_even_cents:count*100,minimum_offer_cents:count*100};
    }
    if(url.includes("/api/app/reseller/photo-index/rebuild")){indexedJob={status:"queued"};return {job_id:"index-job",status:"queued"};}
    if(url.includes("/api/app/reseller/photo-index"))return {total:photoRows.length,appearance_indexed:photoRows.length,semantic_indexed:0,ocr_indexed:1,model:{status:"not_configured"},ocr_available:true,job:indexedJob,over_limit:false};
    if(url.includes("/api/app/reseller/photo-import/preview"))return {digest:"mock-digest",groups:[{indices:[0,1],reason:"Nearby capture time"}],files:[{index:0,label:"front.jpg",thumbnail:thumb},{index:1,label:"back.jpg",thumbnail:thumb}]};
    if(url.includes("/api/app/reseller/photo-import/apply")){window.fixture.batchAssignment=JSON.parse(options.body.get("assignment"));return {added:2,duplicates:0,skipped:0,items:2};}
    if(url.includes("/api/app/reseller/items/stock-bag/photos/")&&(url.includes("/recognition")||url.endsWith("/reference"))){
      const parts=url.split("/"),photo=photoRows.find(p=>p.id===parts[parts.indexOf("photos")+1]);
      if(url.endsWith("/prepare"))return photo;
      if(url.endsWith("/reference")){window.fixture.referenceReview=JSON.parse(options.body);return {reference:window.fixture.referenceReview};}
      const empty={status:"insufficient_validation",references:3,validation:[],suggestion:null};
      return {photo,reference:window.fixture.referenceReview||{},identity:empty,defect:empty};
    }
    if(url.includes("/api/app/reseller/items/stock-bag/listing-photos")){
      if(url.endsWith("/order")){const ids=JSON.parse(options.body).ids;photoRows.sort((a,b)=>ids.indexOf(a.id)-ids.indexOf(b.id));return {photos:photoRows};}
      if(url.endsWith("/edit")){const id=url.split("/").at(-2),row=photoRows.find(p=>p.id===id);window.fixture.photoEdit=JSON.parse(options.body);row.width=80;row.height=100;return row;}
      if(url.endsWith("/analyze")){const row=photoRows.find(p=>p.id===url.split("/").at(-2));row.ocr={status:"complete",text:"Recognised text",isbn:["9780306406157"]};row.quality={dark_fraction:.2,bright_fraction:.1,edge_strength:12};return row;}
      if(url.endsWith("/similar"))return {method:"appearance-v1",indexed_photos:1,available_photos:1,matches:[{title:"Comparable book",category:"book",score:.99}],suggestion:{category:"book",evidence:"ISBN checksum"}};
      if(options.method==="POST"){window.fixture.uploadedFiles=options.body.getAll("photos").map(f=>f.name);photoRows.push({id:"photo-three",label:"New photo",width:100,height:80,sha256:"c".repeat(64),url:thumb});return {added:1,duplicates:0,photos:photoRows};}
      return {photos:photoRows};
    }
    if(url.includes("/api/app/reseller/items/stock-bag/restoration"))return {ok:true};
    if(url.includes("/api/app/reseller/items/stock-bag"))return {item:bag,restoration:{stage:"inspect",tasks:[]},photos:[],listing_photos:photoRows,expenses:[],extra_unit_cents:0,minutes_per_unit:0};
    if(url.includes("/api/app/reseller/publication/plans"))return {plans:window.fixture.savedPublication?[{...window.fixture.savedPublication,stock_title:"Vintage leather bag",sku:"BAG-1",item_id:"stock-bag"}]:[],unlisted:[{id:"stock-bag",title:"Vintage leather bag",sku:"BAG-1",category:"bag"}],history:[]};
    if(url.includes("/api/app/reseller/publication/items/stock-bag")){
      if(options.method==="PUT"){
        window.fixture.savedPublication={...JSON.parse(options.body),status:"ready",plan_id:"plan-1"};
        return {plan:window.fixture.savedPublication,revision:"revision-1"};
      }
      return {item:bag,plan:window.fixture.savedPublication||null,revision:window.fixture.savedPublication?"revision-1":null,
        draft:window.fixture.savedPublication||{title:"Vintage leather bag",description:"Recorded description",price_cents:9000,currency:"EUR"},
        quality:{checks:[],isbn_evidence:[],suggested_cover_id:photoRows[0].id,photo_digest:"a".repeat(64)},photos:photoRows,
        active_listings:[],listings:[]};
    }
    if(url.includes("/api/app/reseller/cross-list/priorities"))return {rows:[{item_id:"stock-1",title:"Designer bag",sku:"B1",status:"review",currency:"EUR",price_cents:5000,profit_cents:3000,photo_count:0,reasons:["No local listing photos"]}]};
    if(url.includes("/api/app/reseller/publication/timing"))return {timezone:"UTC",category_values:["bag"],reports:[{horizon_hours:24,sample:10,train:7,validation:3,recommended_slot:null,groups:[]}],visibility_anomalies:[]};
    if(url.includes("/api/app/reseller/purchase-intelligence/estimate")){
      const payload=JSON.parse(options.body);window.fixture.purchaseEstimate=payload;
      const d={count:5,median_cents:9000,low_cents:7000,high_cents:10000,other_condition_count:1},empty={count:0,documented_count:0};
      return {valuation:{currency:"EUR",own_completed_sales:d,manual_sold:empty,manual_asking:empty,suggested_sale_cents:9000},
        scenario:{status:"scenario",sale_cents:9000,investment_cents:1000,profit_if_sold_cents:8000,labour_cents:0,economic_profit_cents:8000,roi_pct:800,expected_days:45,profit_per_30_days_cents:5333,probability_90_bps:7500,expected_cash_90_cents:5750,expected_realized_profit_90_cents:6000,price_source:"manual",days_source:"manual",probability_source:"manual"}};
    }
    if(url.includes("/api/app/reseller/purchase-intelligence/plan")){
      window.fixture.purchasePlan=JSON.parse(options.body);
      return {currency:"EUR",budget_cents:10000,recorded_sourcing_cents:1000,unrecorded_cents:0,available_cents:9000,spent_cents:1000,remaining_cents:8000,objective_cents:6000,objective:"realized_profit",unknown_date_orders:0,unresolved_acquisitions:0,selected_ids:["candidate-1"],candidates:[{id:"candidate-1",title:"Candidate bag",investment_cents:1000,economic_profit_cents:8000,probability_90_bps:7500,expected_realized_profit_90_cents:6000}]};
    }
    if(url.includes("/api/app/reseller/purchase-intelligence/price-drops"))return {rows:[{id:"fav-1",source_id:"candidate-1",title:"Candidate bag",currency:"EUR",before_cents:3000,price_cents:1000,drop_bps:6667,max_purchase_cents:3000,within_ceiling:true}]};
    if(url.endsWith("/api/app/reseller/sourcing/candidate-1"))return {id:"candidate-1",title:"Candidate bag",category:"bag",status:"watch",brand:"Example",model:"Tote",difficulty:"easy",deal:{currency:"EUR",purchase_cents:1000,sale_cents:9000},comparables:[]};
    if(url.includes("/api/app/reseller/sourcing"))return window.fixture.failShortlist?null:{sources:[{id:"candidate-1",title:"Candidate bag",category:"bag",status:"watch",brand:"Example",model:"Tote",difficulty:"easy",deal:{currency:"EUR",purchase_cents:1000,sale_cents:9000},calculation:{profit_cents:7000,max_purchase_cents:3000}}]};
    if(url.includes("/api/app/reseller/catalog"))return {catalog:[{id:"model-1",brand:"Example",model:"Tote",currency:"EUR",max_buy_cents:3000,resale_low_cents:7000,resale_high_cents:10000,observed:{stock:1,sold:0}}],observed:[]};
    if(url.includes("/api/app/reseller/finance"))return window.fixture.failFinance?null:{totals:[{currency:"EUR",orders:2,complete:1,revenue_cents:10000,profit_cents:7000,net_after_overhead_cents:6500,profit_per_item_cents:7000}],capital:[{currency:"EUR",known_cents:1000,estimated_cents:0,unknown_items:0}],groups:{category:[{label:"Bags",currency:"EUR",orders:2,complete:1,profit_cents:7000}]},months:[],sales:[],expenses:[],cash:[],unknown_date_orders:0};
    if(url.includes("/api/app/sales/historical-test/book-quantity")){
      historicalQuantity=JSON.parse(options.body).quantity;
      return {ok:true,book_quantity:historicalQuantity,
        cost_cents:historicalBulkApplied?100*historicalQuantity:null};
    }
    if(url.includes("/api/app/sales/average-cost")) {
      const payload=JSON.parse(options.body || "{}");
      if(payload.preview===false)historicalBulkApplied=true;
      return {ok:true,eligible_sales:historicalBulkApplied?0:1,
        matching_sales:1,already_costed:0,other_currency:0,with_sale_amount:1,
        eligible_books:historicalQuantity,unknown_quantity_sales:0,
        skipped_unknown_quantity_sales:0,assumed_one_quantity_sales:0,
        estimated_cost_cents:historicalQuantity*100,
        updated:payload.preview===false?1:0};
    }
    if(url.includes("/api/app/sales/historical-test/acquisition-cost")) {
      historicalManualCost=JSON.parse(options.body).cost_cents;
      return {ok:true,cost_cents:historicalManualCost,cost_source:"manual_sale"};
    }
    if(url.includes("/api/app/analytics/history")){
      const period=new URL(url,"https://dashboard.example").searchParams.get("period") || "90";
      const now=new Date();
      const start=period==="ytd"
        ?new Date(Date.UTC(now.getUTCFullYear(),0,1))
        :new Date(now.getTime()-Number(period)*86400000);
      const quantity=period==="30"?2:period==="ytd"?20:9;
      const first=new Date(start.getTime()+86400000);
      return {
        period_start:start.toISOString(),period_end:now.toISOString(),
        days:period==="ytd"?200:Number(period),
        daily:[
          {date:first.toISOString().slice(0,10),sales:1,revenue_cents:1000,
            views_gained:4,favourites_gained:1},
          {date:now.toISOString().slice(0,10),sales:quantity-1,
            revenue_cents:(quantity-1)*1000,views_gained:15,favourites_gained:2},
        ],
        followers:[],top_listings:[],
      };
    }
    if(url.includes("/api/app/analytics/vinted")
       ||url.includes("/api/app/purchase-cost-suggestions"))return null;
    if(url.includes("/api/app/analytics")) {
      const period=new URL(url,"https://dashboard.example").searchParams.get("period");
      if(!period)return window.fixture.failTodayAnalytics?null:analytics; // Sales page intentionally stays lifetime.
      const qty=period==="30"?2:period==="ytd"?20:9;
      return {...analytics,
        period_label:period==="ytd"?"YTD":period+" days",
        sales_period_count:qty,
        sales_period_revenue_known_count:qty,
        sales_period_totals:[{currency:"EUR",cents:qty*1000}],
        sales_period_costed_count:qty,
        sales_period_cost_cents:qty*100,
        sales_period_gross_profit_cents:qty*900,
        sales_period_gross_margin_pct:90,sales_period_roi_pct:900,
      };
    }
    if(url.includes("/api/app/sales"))return {sales:[{
      id:"historical-test",direction:"sell",title:"Older sold book",channel:"vinted",
      external_order_id:"HIST-1",total_cents:1200,currency:"EUR",
      acquisition_cost_cents:historicalManualCost===null
        ?(historicalBulkApplied?historicalQuantity*100:null):historicalManualCost,
      book_quantity:historicalQuantity,quantity_source:"manual",
      acquisition_unit_cost_cents:historicalBulkApplied?100:null,
      acquisition_cost_source:historicalManualCost===null
        ?(historicalBulkApplied?"estimated_bulk":null):"manual_sale",
      status:"completed",is_closed:true,occurred_at:"2026-06-01T12:00:00Z",
      inventory_item_id:null
    }]};
    return {};
  };
  window.fetch=async(url,options={})=>{
    const result=bodyFor(String(url),options);
    const method=options.method||"GET";window.requests.push({url:String(url),method});
    const gate=window.requestGate;
    if(gate&&String(url).includes(gate.fragment)&&method===gate.method){window.requestGate=null;gate.arrive();await gate.pending;}
    return {ok:result!==null,status:result!==null?200:503,
      headers:{get:()=> "application/json"},
      json:async()=> result??{detail:"Optional report unavailable"},
      text:async()=>JSON.stringify(result)};
  };
  })();
`;
const browserTest=String.raw`
  (async()=>{
    const result={};
    const progress=message=>parent!==window&&parent.postMessage({browserTestProgress:message},"*");
    const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    await sleep(200);
    document.querySelector('.nav[data-view="inventory"]').click();
    await sleep(150);
    result.initialView=document.querySelector("#inventory").classList.contains("active");
    const navigation=Array.from(document.querySelectorAll(".nav"));
    result.navigationIcons=navigation.length===9&&navigation.every(button=>button.querySelector("svg")&&button.getAttribute("aria-label"));
    const button=document.querySelector("#inventory-average-cost-open");
    result.clickHandler=typeof button.onclick==="function";
    button.click();
    const form=document.querySelector("#inventory-average-cost-form");
    result.formOpens=!form.classList.contains("hidden")
      &&button.getAttribute("aria-expanded")==="true";
    document.querySelector("#inventory-average-cost-preview-btn").click();
    await sleep(120);
    result.previewWorks=document.querySelector("#inventory-average-cost-preview").textContent.includes("15 items");
    result.applyEnabled=!document.querySelector("#inventory-average-cost-apply").disabled;
    document.querySelector("#inventory-average-cost-apply").click();
    await sleep(120);
    result.applied=document.querySelector("#inventory-average-cost-form").classList.contains("hidden");
    document.querySelector('.nav[data-view="sales"]').click();
    await sleep(200);
    result.salesRevenue=document.querySelector("#sales-lifetime-metrics").textContent;
    document.querySelector('[data-workspace-tabs="sales"] [data-workspace-tab="shipping"]').click();
    await sleep(120);
    const shipping=document.querySelector("#shipping-workflows");
    const detail=shipping.querySelector("details");detail.open=true;
    const note=shipping.querySelector('input[name="note"]');note.value="Keep this packing note";
    note.dispatchEvent(new Event("input",{bubbles:true}));
    document.querySelector("#shipping-search").value="Order";
    document.querySelector("#shipping-search").dispatchEvent(new Event("input",{bubbles:true}));
    result.shippingDraftPreserved=shipping.querySelector('input[name="note"]').value==="Keep this packing note";
    result.shippingContents=shipping.textContent.includes("Shelf A")&&shipping.textContent.includes("Shelf B");
    // Discard the fixture draft explicitly before testing batch stage actions.
    workflowDrafts.clear();
    document.querySelector("#shipping-select-all").click();
    result.shippingSelected=document.querySelector("#shipping-selection-count").textContent==="2 selected";
    document.querySelector('[data-shipping-batch="packed"]').click();
    await sleep(150);
    result.shippingBatch=window.shippingBatchIds.length===2&&shipping.textContent.includes("Packed");
    document.querySelector('.nav[data-view="finance"]').click();
    await sleep(80);
    document.querySelector('[data-workspace-tabs="finance"] [data-workspace-tab="costs"]').click();
    await sleep(80);
    result.backfillFormVisible=!document.querySelector("#sales-costs-panel").classList.contains("hidden");
    // No hard-coded purchase-cost preset; owner supplies the amount explicitly.
    document.querySelector("#sale-cost-backfill-value").value="1.00";
    document.querySelector("#sale-cost-backfill-preview-btn").click();
    await sleep(80);
    result.backfillPreview=document.querySelector("#sale-cost-backfill-preview").textContent.includes("5 listings across 1 historical sales");
    result.backfillApplyEnabled=!document.querySelector("#sale-cost-backfill-apply").disabled;
    document.querySelector("#sale-cost-backfill-apply").click();
    await sleep(150);
    document.querySelector("#sale-cost-history-filter").value="all";
    document.querySelector("#sale-cost-history-filter").dispatchEvent(new Event("change"));
    result.backfillRecorded=document.querySelector("#sale-cost-history-table").textContent.includes("Estimated")
      && document.querySelector("#sale-cost-history-table .sale-cost-input").value==="5.00";
    const quantityRow=document.querySelector("#sale-cost-history-table .sale-quantity-edit");
    quantityRow.querySelector("input").value="6";
    quantityRow.querySelector(".sale-quantity-save").click();
    await sleep(150);
    result.bookQuantitySaved=document.querySelector("#sale-cost-history-table .sale-quantity-input").value==="6"
      && document.querySelector("#sale-cost-history-table .sale-cost-input").value==="6.00";
    const historicRow=document.querySelector("#sale-cost-history-table .sale-cost-edit");
    historicRow.querySelector("input").value="2.50";
    historicRow.querySelector(".sale-cost-save").click();
    await sleep(150);
    result.manualHistoricEdit=document.querySelector("#sale-cost-history-table").textContent.includes("Manually recorded")
      && document.querySelector("#sale-cost-history-table .sale-cost-input").value==="2.50";
    document.querySelector('.nav[data-view="analytics"]').click();
    await sleep(200);
    result.statisticsRevenue=document.querySelector("#analytics-revenue-metrics").textContent;
    result.statisticsProfit=document.querySelector("#analytics-metrics").textContent;
    const analyticsTabs=document.querySelector('[data-workspace-tabs="analytics"]');
    result.salesDashboardTabs=analyticsTabs.querySelector('[data-workspace-tab="overview"]').textContent.includes("Sales performance")
      && analyticsTabs.querySelector('[data-workspace-tab="demand"]').textContent.includes("Vinted reach")
      && analyticsTabs.querySelector('[data-workspace-tab="detail"]').textContent.includes("Stock");
    result.costCoverageRemoved=!document.querySelector("#analytics-metrics").textContent.includes("Cost coverage")
      && document.querySelector("#sale-cost-data-quality").textContent.includes("acquisition costs");
    result.monthlyOrders90=document.querySelector("#analytics-monthly-table").textContent;
    result.monthlyChart90=Boolean(document.querySelector("#analytics-monthly-sales-chart svg"))
      && Boolean(document.querySelector("#analytics-monthly-revenue-chart svg"))
      && Boolean(document.querySelector("#analytics-cumulative-sales-chart svg"))
      && Boolean(document.querySelector("#analytics-cumulative-revenue-chart svg"));
    const periodSelect=document.querySelector("#analytics-days");
    periodSelect.value="30";
    periodSelect.dispatchEvent(new Event("change",{bubbles:true}));
    await sleep(200);
    result.revenue30=document.querySelector("#analytics-revenue-metrics").textContent;
    result.profit30=document.querySelector("#analytics-metrics").textContent;
    result.monthlyOrders30=document.querySelector("#analytics-monthly-table").textContent;
    periodSelect.value="ytd";
    periodSelect.dispatchEvent(new Event("change",{bubbles:true}));
    await sleep(200);
    result.revenueYtd=document.querySelector("#analytics-revenue-metrics").textContent;
    result.profitYtd=document.querySelector("#analytics-metrics").textContent;
    result.monthlyOrdersYtd=document.querySelector("#analytics-monthly-table").textContent;
    result.reportFailureIsolated=document.querySelector("#vinted-metrics").textContent.includes("Vinted engagement unavailable")
      && Boolean(document.querySelector("#analytics-monthly-sales-chart svg"));
    document.querySelector('[data-workspace-tab="demand"]').click();
    result.vintedDashboardVisible=!document.querySelector("#analytics-demand-panel").classList.contains("hidden")
      && document.querySelector("#analytics-overview-panel").classList.contains("hidden");
    document.querySelector('[data-workspace-tab="detail"]').click();
    result.stockDashboardVisible=!document.querySelector("#analytics-detail-panel").classList.contains("hidden")
      && document.querySelector("#analytics-overview-panel").classList.contains("hidden");
    const q=s=>document.querySelector(s), click=s=>q(s).click();
    const nav=async view=>{
      if(getComputedStyle(q("#workspace-navigation")).display==="none")click("#sidebar-toggle");
      click('.nav[data-view="'+view+'"]');await sleep(180);
    };
    const tab=async(group,name)=>{click('[data-workspace-tabs="'+group+'"] [data-workspace-tab="'+name+'"]');await sleep(180);};
    const input=(selector,value,event="input")=>{const el=q(selector);el.value=value;el.dispatchEvent(new Event(event,{bubbles:true}));};
    result.pages={};
    const measure=name=>{
      progress(name);
      const main=q("main"), shell=q("#shell"), active=q(".view.active");
      result.pages[name]={view:active?.id,viewport:innerWidth,body:document.documentElement.scrollWidth,
        main:main.clientWidth,mainScroll:main.scrollWidth,shell:shell.clientWidth,shellScroll:shell.scrollWidth,
        current:!!q('.nav[aria-current="page"]')};
    };
    window.fixture.failTodayAnalytics=true;await nav("today");measure("today");
    result.todayIsolation=q("#today-actions").textContent.includes("Pack the pending order")&&q("#today-metrics").textContent.includes("unavailable");
    window.fixture.failTodayAnalytics=false;
    await nav("inventory");measure("inventory");
    result.inventoryActions=!!q("#inventory-table .edit-item")&&!!q("#inventory-table .item-marketplaces")&&!!q("#inventory-table .row-action-menu");
    q("#inventory-table .row-action-menu").open=true;
    click('#inventory-table [data-reseller-action="item"]');await sleep(180);
    const repair=q('[data-reseller-form="restoration"]'),photo=q('[data-reseller-form="photo"]');
    result.restorationSections=!!repair&&!!photo&&repair.querySelectorAll("details").length===3;
    photo.elements.label.value="Pending photo caption";photo.elements.label.dispatchEvent(new Event("input",{bubbles:true}));
    repair.elements.inspection.value="Repair scratch";repair.elements.inspection.dispatchEvent(new Event("input",{bubbles:true}));
    const files=new DataTransfer();files.items.add(new File(["test-image"],"defect.jpg",{type:"image/jpeg"}));
    photo.elements.photo.files=files.files;photo.elements.photo.dispatchEvent(new Event("change",{bubbles:true}));
    const saveGate=holdRequest("/restoration","PUT");
    repair.requestSubmit();await saveGate.arrived;
    result.dialogLocked=q("#reseller-dialog-body").inert&&q('[data-reseller-action="close"]').disabled;
    saveGate.release();await sleep(180);
    const preservedPhoto=q('[data-reseller-form="photo"]');
    result.photoDraftPreserved=preservedPhoto.elements.label.value==="Pending photo caption";
    result.photoFilePreserved=preservedPhoto.elements.photo.files[0]?.name==="defect.jpg"&&await preservedPhoto.elements.photo.files[0].text()==="test-image";
    window.fixture.confirm=false;click('[data-reseller-action="close"]');await sleep(30);
    result.cancelPreservesDraft=q("#reseller-dialog").open&&preservedPhoto.elements.photo.files.length===1;
    window.fixture.confirm=true;click('[data-reseller-action="close"]');await sleep(60);
    click('#inventory-table [data-reseller-action="item"]');await sleep(180);
    result.photoLibrary=q(".listing-photo-library").querySelectorAll("figure").length===2&&q(".listing-photo-library figure").textContent.includes("Cover photo");
    click('[data-reseller-action="library-later"][data-id="photo-one"]');await sleep(180);
    result.photoOrder=q(".listing-photo-library figure").textContent.includes("Back");
    const edit=q('[data-reseller-form="library-edit"]');edit.closest("details").open=true;edit.elements.rotation.value="90";edit.requestSubmit();await sleep(180);
    result.photoEdit=window.fixture.photoEdit?.rotation===90&&q(".listing-photo-library figure").textContent.includes("80 × 100");
    click('[data-reseller-action="library-analyze"]');await sleep(180);
    result.photoAnalysis=q("#listing-photo-analysis").textContent.includes("9780306406157")&&q("#listing-photo-analysis").textContent.includes("Suggested category");
    click('[data-reseller-action="library-recognition"]');await sleep(180);
    const refForm=q('[data-reseller-form="library-reference"]');
    result.photoRecognition=!!refForm&&q("#photo-recognition").textContent.includes("Not enough validated reference examples");
    refForm.elements.brand.value="Example";refForm.elements.model.value="Model A";refForm.elements.defect.value="scratch";
    refForm.elements.brand.dispatchEvent(new Event("input",{bubbles:true}));
    refForm.elements.confirm.checked=true;refForm.requestSubmit();await sleep(180);
    result.photoReferenceSaved=window.fixture.referenceReview?.brand==="Example"&&window.fixture.referenceReview?.defect==="scratch"&&q('[data-reseller-form="library-reference"]').elements.model.value==="Model A";
    const upload=q('[data-reseller-form="library-upload"]'),listingFiles=new DataTransfer();
    listingFiles.items.add(new File(["listing"],"new.jpg",{type:"image/jpeg"}));upload.elements.photos.files=listingFiles.files;
    upload.elements.photos.dispatchEvent(new Event("change",{bubbles:true}));upload.requestSubmit();await sleep(180);
    result.photoUpload=window.fixture.uploadedFiles?.[0]==="new.jpg"&&q(".listing-photo-library").querySelectorAll("figure").length===3;
    const libraryBox=q(".listing-photo-library");result.photoLibraryFits=libraryBox.scrollWidth<=libraryBox.clientWidth+3;
    click('[data-reseller-action="close"]');await sleep(60);
    click('[data-reseller-action="photo-batch"]');await sleep(180);
    result.photoIndex=q("#photo-index-status").textContent.includes("Appearance indexed");
    q("#photo-index-status").closest("details").open=true;click('[data-reseller-action="photo-index-rebuild"]');await sleep(180);
    result.photoIndexQueued=q("#photo-index-status").textContent.includes("queued");
    const batch=q('[data-reseller-form="photo-batch"]'),batchFiles=new DataTransfer();
    for(const name of ["front.jpg","back.jpg"])batchFiles.items.add(new File(["photo"],name,{type:"image/jpeg"}));
    batch.elements.photos.files=batchFiles.files;batch.elements.photos.dispatchEvent(new Event("change",{bubbles:true}));
    batch.requestSubmit();await sleep(180);
    result.photoBatchPreview=q("#photo-batch-preview").querySelectorAll(".photo-import-row").length===2&&batch.elements.photos.files.length===2;
    q('[data-photo-group="0"]').value="stock-bag";q('[data-photo-file="1"]').value="stock-other";
    batch.requestSubmit();await sleep(180);
    result.photoBatchApplied=window.fixture.batchAssignment?.items.join(",")==="stock-bag,stock-other"&&!q("#reseller-dialog").open;
    click('[data-reseller-action="book-discovery"]');await sleep(180);
    const discovery=q('[data-reseller-form="book-discovery"]');
    result.bookDiscovery=!!discovery&&discovery.textContent.includes("Book 1")&&discovery.textContent.includes("9780306406157")&&window.fixture.bookDiscoveryParams.currency==="EUR";
    const bookBox=q("#reseller-dialog-body");result.bookDiscoveryFits=bookBox.scrollWidth<=bookBox.clientWidth+3;
    click('[data-reseller-action="book-review"]');await sleep(180);
    const quote=q('[data-reseller-form="bundle"]');
    result.bookReview=!!quote&&quote.elements.bundle_description.value.includes("Book 1")&&window.fixture.bundleParams.discount_bps===1000;
    quote.querySelector('[name="qty"]').value="2";quote.querySelector('[name="qty"]').dispatchEvent(new Event("input",{bubbles:true}));
    result.bookQuoteInvalidated=!quote.querySelector('[data-reseller-action="book-copy"]');
    quote.requestSubmit();await sleep(180);
    result.bookRecalculated=window.fixture.bundleParams.items[0].quantity===2&&quote.elements.bundle_description.value.includes("2 × Book 1");
    click('[data-reseller-action="book-discovery"]');await sleep(180);
    result.bookReviewBack=!!q('[data-reseller-form="book-discovery"]')&&q('[data-reseller-form="book-discovery"]').elements.discount_bps.value==="10";
    click('[data-reseller-action="close"]');await sleep(60);
    click('#inventory-table [data-reseller-action="item"]');await sleep(180);
    click('[data-reseller-action="publication-item"]');await sleep(180);
    const draft=q('[data-reseller-form="publication-draft"]');
    result.publicationDraft=!!draft&&draft.elements.title.value==="Vintage leather bag"&&draft.textContent.includes("Ordered listing photos");
    draft.elements.title.value="Reviewed bag";draft.elements.reviewed.checked=true;draft.requestSubmit();await sleep(180);
    result.publicationSaved=window.fixture.savedPublication?.title==="Reviewed bag"&&!!q('[data-reseller-form="publication-complete"]');
    click('[data-reseller-action="publication-plans"]');await sleep(180);
    result.publicationPlanner=q("#reseller-dialog-body").textContent.includes("Reviewed")&&q("#reseller-dialog-body").textContent.includes("Vintage leather bag");
    click('[data-reseller-action="publication-timing"]');await sleep(180);
    result.publicationTiming=q("#reseller-dialog-body").textContent.includes("No supported recommendation");
    click('[data-reseller-action="close"]');click('[data-reseller-action="cross-priorities"]');await sleep(180);
    result.crossPriorities=q("#reseller-dialog-body").textContent.includes("Scenario profit")&&q("#reseller-dialog-body").textContent.includes("No local listing photos");
    click('[data-reseller-action="close"]');await sleep(60);
    await tab("inventory","checks");
    click('[data-reseller-action="stock-ageing"][data-id="ageing-stock"]');await sleep(180);
    const age=q('[data-reseller-form="stock-ageing"]');
    result.ageingHoldings=!!age&&age.textContent.includes("120 days")&&age.textContent.includes("BAG-1");
    input('[data-reseller-form="stock-ageing"] [name="ageing_view"]',"listings","change");
    result.ageingForecast=age.textContent.includes("15%")&&age.textContent.includes("40 days")&&age.textContent.includes("35 days");
    input('[data-reseller-form="stock-ageing"] [name="ageing_view"]',"validation","change");
    result.ageingValidation=age.textContent.includes("landmark_km_v1")&&age.textContent.includes("0.18");
    click('[data-reseller-action="close"]');await sleep(60);
    q("#reconcile-disclosure").open=true;await sleep(180);measure("stock-checks");
    result.stockMatchingNested=q("#reconcile-disclosure").open&&q("#reconcile-summary").textContent.includes("No candidate matches");
    const reconGate=holdRequest("/api/app/reconciliation");const reconTask=reconcile();await reconGate.arrived;
    await tab("inventory","items");const visibleInventory=state.inventoryItems;reconGate.release();await reconTask;
    result.reconciliationIsolated=state.inventoryItems===visibleInventory&&state.inventoryItems[0].id==="stock-bag";
    await tab("inventory","checks");const auditGate=holdRequest("/inventory/store-stock-audit");q("#store-stock-audit-panel").open=true;await auditGate.arrived;
    await tab("inventory","items");auditGate.release();await sleep(60);
    result.auditStops=state.storeStockAuditTimer===null;
    await tab("inventory","checks");await sleep(60);result.auditResumes=state.storeStockAuditTimer!==null;
    q("#store-stock-audit-panel").open=false;await tab("inventory","items");
    let releaseCamera,stopped=0;Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:()=>new Promise(r=>releaseCamera=r)}});
    const cameraTask=startBarcodeCamera();await sleep(30);await tab("inventory","checks");releaseCamera({getTracks:()=>[{stop:()=>stopped++}]});await cameraTask;
    result.cameraCancelled=stopped===1&&state.barcodeStream===null&&state.barcodeTimer===null;
    await tab("inventory","items");window.fixture.large=true;await inventory();
    result.largeInventory=q("#inventory-table").querySelectorAll("tbody tr").length===435;measure("large-inventory");
    window.fixture.large=false;await inventory();
    await nav("sourcing");measure("sourcing");
    result.favouriteMenus=!!q("#favourites-table .row-action-menu")&&q("#favourites-table .row-action-menu").querySelectorAll("[data-favourite-action]").length===3;
    const favPrice=q('#favourites-table th[data-column-key="base:Price"]');favPrice.click();await sleep(60);
    result.favouriteSort=q("#favourite-sort").value.startsWith("column:")&&favouritesInDisplayOrder()[0].price_cents===1000;
    input("#favourite-sort","price-desc","change");
    result.favouriteToolbarSort=favouritesInDisplayOrder()[0].price_cents===9000;
    window.fixture.failFavourites=true;click("#favourites-refresh");await sleep(180);
    result.favouriteFailurePreserved=!!q("#favourites-table tbody tr");window.fixture.failFavourites=false;flash("");
    await tab("sourcing","shortlist");measure("shortlist");
    result.shortlistLoaded=q("#sourcing-shortlist-content").textContent.includes("Candidate bag");
    click('#sourcing-shortlist-content [data-reseller-action="source"]');await sleep(180);
    const purchaseForm=q('[data-reseller-form="source"]');
    purchaseForm.elements.sale_probability_90.value="75";
    purchaseForm.elements.expected_days.value="45";
    click('[data-reseller-action="purchase-estimate"]');await sleep(180);
    result.purchaseEstimate=window.fixture.purchaseEstimate.sale_probability_90_bps===7500&&purchaseForm.textContent.includes("Completed local single-item orders")&&purchaseForm.textContent.includes("90-day cash recovery");
    click('[data-reseller-action="purchase-apply-price"]');await sleep(30);
    result.purchaseApply=purchaseForm.elements.sale_cents.value==="90.00"&&!purchaseForm.querySelector('[data-reseller-action="purchase-apply-price"]');
    click('[data-reseller-action="close"]');await sleep(60);
    click('[data-reseller-action="purchase-plan"]');await sleep(80);
    const plan=q('[data-reseller-form="purchase-plan"]');plan.elements.budget_cents.value="100";plan.elements.allow_manual_prices.checked=true;plan.requestSubmit();await sleep(180);
    result.purchasePlan=window.fixture.purchasePlan.budget_cents===10000&&plan.textContent.includes("Selected")&&plan.textContent.includes("Recorded sourcing");
    click('[data-reseller-action="close"]');await sleep(60);
    click('[data-reseller-action="purchase-drops"]');await sleep(180);
    result.purchaseDrops=q("#reseller-dialog-body").textContent.includes("Within ceiling");
    click('[data-reseller-action="close"]');await sleep(60);
    window.fixture.failShortlist=true;await tab("sourcing","models");measure("models");await tab("sourcing","shortlist");await sleep(80);
    result.shortlistFailurePreserved=q("#sourcing-shortlist-content").textContent.includes("Candidate bag");
    window.fixture.failShortlist=false;flash("");
    await nav("listings");measure("listings");
    result.listingInitial=q("#listings-table").querySelectorAll("tbody tr").length===3;
    const thumbs=Array.from(q("#listings-table").querySelectorAll(".listing-thumbnail"));
    const thumbnail=thumbs.find(el=>el.querySelector("img"));
    result.listingThumbnails=thumbs.length===3&&thumbs.filter(el=>el.querySelector("img")).length===1&&thumbs.every(el=>Math.abs(el.getBoundingClientRect().width-40)<1&&Math.abs(el.getBoundingClientRect().height-40)<1)&&thumbnail.querySelector("img").loading==="lazy"&&thumbnail.querySelector("img").getAttribute("src")==="https://example.invalid/first.jpg";
    const photoBounds=thumbnail.getBoundingClientRect();
    thumbnail.querySelector("img").dispatchEvent(new Event("error"));
    result.thumbnailFallback=thumbnail.querySelector("img").hidden&&thumbnail.getBoundingClientRect().height===photoBounds.height&&thumbnail.getBoundingClientRect().width===photoBounds.width;
    const approx={channel:"vinted",listed_age_source:"vinted_page_relative",listed_age_seconds:86400};
    result.approxDateSort=Math.abs(listingSortTimestamp(approx)-(Date.now()-86400000))<2000&&listingSortTimestamp({channel:"vinted"})===null;
    const mixed=[{price_cents:1,currency:"USD"},{price_cents:500,currency:"EUR"},{price_cents:100,currency:"EUR"},{price_cents:null,currency:"EUR"}];
    result.currencySort=mixed.slice().sort(listingComparator("price-asc")).map(r=>r.price_cents).join(",")==="100,500,1,"&&mixed.slice().sort(favouriteComparator("price-desc")).map(r=>r.price_cents).join(",")==="500,100,1,";
    const cell=document.createElement("td");cell.dataset.sortValue="123";cell.dataset.sortCurrency="GBP";result.rawCurrency=sortableCellValue(cell).currency==="GBP";
    q("#listings-insights-panel").open=true;result.listingStatsVisible=q("#listing-stat-count").textContent==="3";
    q("#listings-insights-panel").open=false;
    q('#listings-table th[data-column-key="base:Price"]').click();await sleep(60);
    result.listingHeaderSort=q("#listing-sort").value.startsWith("column:")&&q("#listings-table tbody tr").textContent.includes("11");
    input("#listing-sort","price-desc","change");
    result.listingToolbarSort=q("#listings-table tbody tr").textContent.includes("10");
    input("#listing-price-min","50");input("#listing-duplicate","duplicates","change");
    result.duplicateScope=q("#listings-table").querySelectorAll("tbody tr").length===1&&q("#listings-table").textContent.includes("2 copies");
    input("#listing-price-min","");input("#listing-duplicate","","change");input("#listing-interest","unliked","change");
    result.zeroFavourites=q("#listings-table").querySelectorAll("tbody tr").length===1&&q("#listings-table").textContent.includes("11");
    click("#listing-reset");window.fixture.empty=true;click("#listings-refresh");await sleep(180);
    result.emptyListings=q("#listings-table").textContent.includes("No matching listings");
    window.fixture.empty=false;click("#listings-refresh");await sleep(180);
    await nav("sales");await tab("sales","shipping");measure("orders-shipping");
    input("#shipping-search","BAG-1");result.bundleSearch=q("#shipping-workflows").querySelectorAll(".shipping-row").length===2;
    input("#shipping-search","");await tab("sales","orders");measure("sales");
    await nav("finance");await tab("finance","overview");measure("finance");
    result.financePriority=q("#finance-report .finance-primary").textContent.includes("Revenue")&&q("#finance-report").textContent.includes("Capital in unsold stock");
    const exportBefore=q("#finance-export").href,periodBefore=q("#finance-start").value;
    input("#finance-start","2025-01-01","change");window.fixture.failFinance=true;click('[data-reseller-action="finance"]');await sleep(180);
    result.financeFailureLabel=q("#finance-period-status").textContent.includes("Could not load 2025-01-01")&&q("#finance-period-status").textContent.includes(periodBefore)&&q("#finance-export").href===exportBefore&&!!q("#finance-report .finance-primary");
    window.fixture.failFinance=false;click('[data-reseller-action="finance"]');await sleep(180);
    result.financeRecovery=q("#finance-period-status").textContent.startsWith("Showing 2025-01-01")&&q("#finance-export").href.includes("start=2025-01-01");
    await nav("analytics");measure("analytics");
    await tab("analytics","detail");q("#learning-data-panel").open=true;await sleep(180);measure("learning-data");
    result.learningCoverage=q("#learning-report").textContent.includes("102")&&q("#learning-report").textContent.includes("Insufficient data")&&q("#learning-export").href.includes("digest=test-digest");
    input("#learning-horizon","90","change");await sleep(180);result.learningHorizon=q("#learning-report").textContent.includes("within 90 days")&&q("#learning-export").href.includes("horizon=90");
    window.fixture.failLearning=true;click("#learning-refresh");await sleep(180);result.learningFailure=q("#learning-report").textContent.includes("unavailable")&&!q("#learning-export").hasAttribute("href");
    window.fixture.failLearning=false;click("#learning-refresh");await sleep(180);result.learningRecovery=q("#learning-export").hasAttribute("href");
    click('[data-reseller-action="experiments-home"]');await sleep(180);
    click('[data-reseller-action="experiment-new"]');await sleep(180);
    const expForm=q('[data-reseller-form="experiment-new"]');
    expForm.elements.title.value="Browser price trial";expForm.querySelectorAll('[name="item_ids"]').forEach(x=>x.checked=true);expForm.elements.confirm.checked=true;expForm.requestSubmit();await sleep(180);
    result.experimentCreated=window.fixture.experiment?.item_ids.length===2&&q("#reseller-dialog-body").textContent.includes("Possible treatment minus control sale rate");
    result.experimentPriceResponse=q("#reseller-dialog-body").textContent.includes("Randomized paired effect")&&q("#reseller-dialog-body").textContent.includes("Asking-price response")&&q("#reseller-dialog-body").textContent.includes("Awaiting the assignment deadline");
    const assignment=q('[data-reseller-form="experiment-confirm"]');assignment.closest("details").open=true;
    assignment.querySelector('[name="listing_ids"]').checked=true;assignment.elements.confirm.checked=true;assignment.requestSubmit();await sleep(180);
    result.experimentConfirmed=window.fixture.experimentConfirmed?.listing_ids[0]==="listing-exp"&&q("#reseller-dialog-body").textContent.includes("Intervention confirmed");
    click('[data-reseller-action="close"]');click('[data-reseller-action="model-registry"]');await sleep(180);
    const policy=q('[data-reseller-form="model-policy"]');policy.elements.enabled.checked=true;policy.requestSubmit();await sleep(180);
    result.modelPolicy=window.fixture.modelPolicy?.enabled===true&&q("#reseller-dialog-body").textContent.includes("Prospective model monitoring");
    click('[data-reseller-action="model-train"]');await sleep(180);
    result.modelTraining=window.fixture.modelQueued?.days===365&&q("#reseller-dialog-body").textContent.includes("queued");
    click('[data-reseller-action="close"]');
    resetLearningReport();result.learningReset=!q("#learning-data-panel").open&&!q("#learning-export").hasAttribute("href");
    await nav("connections");measure("connections");
    result.marketplaceCards=!!q(".marketplace-card")&&!!q(".marketplace-logo");
    await nav("settings");measure("settings");
    input("#settings-name","Unsaved workspace name");await tab("settings","support");measure("diagnostics");await tab("settings","account");
    result.settingsDraft=q("#settings-name").value==="Unsaved workspace name";
    const settingsGate=holdRequest("/api/app/settings","PATCH"),settingsForm=q("#settings-form");
    const patchCount=()=>requests.filter(r=>r.url.includes("/api/app/settings")&&r.method==="PATCH").length;
    const countBefore=patchCount();settingsForm.requestSubmit();await settingsGate.arrived;
    settingsForm.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));input("#settings-name","Newer unsaved name");settingsGate.release();await sleep(100);
    await tab("settings","support");await tab("settings","account");
    result.settingsSerialized=patchCount()===countBefore+1&&q("#settings-name").value==="Newer unsaved name";
    window.fixture.devConsole=true;const diagGate=holdRequest("/diagnostics/status");click('[data-workspace-tabs="settings"] [data-workspace-tab="support"]');await diagGate.arrived;
    await tab("settings","account");diagGate.release();await sleep(80);
    result.diagnosticsStops=state.diagnosticsTimer===null;
    await tab("settings","support");await sleep(80);result.diagnosticsResumes=state.diagnosticsTimer!==null;
    await tab("settings","account");window.fixture.devConsole=false;
    window.fixture.failedSync=true;await nav("today");result.healthConsistent=q("#today-source-status").textContent.includes("Sync failed");window.fixture.failedSync=false;
    result.settingsTabAccessibility=q('[data-workspace-tab="support"]').getAttribute("aria-controls")==="settings-support-tab-panel";
    flash("First operation failed",true);flash("Second operation failed",true);
    result.concurrentNotices=q("#flash").textContent.includes("First operation failed")&&q("#flash").textContent.includes("Second operation failed");
    Array.from(q("#flash").querySelectorAll(".flash")).find(el=>el.dataset.message==="First operation failed").querySelector(".flash-dismiss").click();
    result.noticeDismiss=!q("#flash").textContent.includes("First operation failed")&&q("#flash").textContent.includes("Second operation failed");
    flash("");for(let i=0;i<30;i++)flash("Repeated failure",true);
    result.noticeDedup=q("#flash").children.length===1&&q("#flash").textContent.includes("30 occurrences");
    for(let i=0;i<30;i++)flash("Unique failure "+i,true);result.noticeBound=q("#flash").children.length<=12;flash("");
    result.errors=window.dashboardTestErrors;
    const out=document.createElement("output");
    out.id="e2e-revenue-and-average-cost";
    out.textContent=JSON.stringify(result);
    document.body.append(out);
    if(parent!==window)parent.postMessage(result,"*");
  })().catch(e=>{
    const out=document.createElement("output");
    out.id="e2e-revenue-and-average-cost";
    out.textContent=JSON.stringify({error:String(e),stack:String(e.stack),errors:window.dashboardTestErrors});
    document.body.append(out);
    if(parent!==window)parent.postMessage(JSON.parse(out.textContent),"*");
  });
`;
let resultHtml=html.replace("</head>",'<meta http-equiv="Content-Security-Policy" content="img-src data: file:;"></head>').replace('<link rel="stylesheet" href="/app-static/styles.css">',
  ()=>"<style>"+css+"</style>");
for(const [index,name] of scripts.entries()){
  const source=fs.readFileSync(path.join(root,"app/product_static",name),"utf8");
  assert(!/<\/script/i.test(source),"Unsafe inline source for browser test: "+name);
  const tag='<script src="/app-static/'+name+'"></script>';
  assert(resultHtml.includes(tag),"Missing browser test asset: "+name);
  resultHtml=resultHtml.replace(tag,()=>(
    (index===0?"<script>"+bootstrap+"</script>":"")+
    "<script>"+source+"</script>"+
    (index===scripts.length-1?"<script>"+browserTest+"</script>":"")
  ));
}
assert(!resultHtml.includes('<script src="/app-static/'),"Uninlined dashboard script in browser fixture");
// Dump-dom with virtual time can exit before real File reads, rendering work,
// or the iframe's message completes. Wait for the actual result via CDP.
async function browserReport(browser,url,width){
  // Chrome can fail during process startup on shared CI runners. Retry only
  // before the fixture is loaded, never assertion failures or stalled tests.
  try{return await browserReportOnce(browser,url,width);}
  catch(error){
    if(!error.browserStartup)throw error;
    console.warn("Retrying Chrome startup at "+width+"px: "+error.message);
    return browserReportOnce(browser,url,width);
  }
}
async function browserReportOnce(browser,url,width){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),"dashboard-chrome-"));
  const child=spawn(browser,[
    "--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage",
    "--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND",
    "--window-size="+Math.max(500,width)+",1200","--remote-debugging-pipe",
    "--user-data-dir="+profile,"about:blank"
  ],{stdio:["ignore","ignore","pipe","pipe","pipe"]});
  let id=0,buffer="",failure=null,stderr="",startup=true;
  const pending=new Map();
  const fail=err=>{
    failure=err;
    for(const waiter of pending.values()){clearTimeout(waiter.timer);waiter.reject(err);}
    pending.clear();
  };
  child.stderr.on("data",data=>{stderr=(stderr+data).slice(-6000);});
  child.on("error",fail);
  child.on("exit",(code,signal)=>fail(Error("Chrome exited "+code+"/"+signal+": "+stderr)));
  child.stdio[3].on("error",fail);child.stdio[4].on("error",fail);
  child.stdio[4].setEncoding("utf8");
  child.stdio[4].on("data",chunk=>{
    buffer+=chunk;let end;
    while((end=buffer.indexOf("\0"))>=0){
      const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
      if(!line)continue;
      let message;try{message=JSON.parse(line);}catch(error){fail(error);return;}
      const waiter=pending.get(message.id);if(!waiter)continue;
      pending.delete(message.id);clearTimeout(waiter.timer);
      if(message.error)waiter.reject(Error(JSON.stringify(message.error)));else waiter.resolve(message.result);
    }
  });
  const send=(method,params={},sessionId)=>new Promise((resolve,reject)=>{
    if(failure)return reject(failure);
    const key=++id,timer=setTimeout(()=>{pending.delete(key);reject(Error("CDP timeout: "+method));},startup?30000:15000);
    pending.set(key,{resolve,reject,timer});
    child.stdio[3].write(JSON.stringify({id:key,method,params,...(sessionId?{sessionId}:{})})+"\0");
  });
  try{
    const {targetInfos}=await send("Target.getTargets");
    const page=targetInfos.find(t=>t.type==="page"&&t.url==="about:blank");
    const targetId=page?.targetId||(await send("Target.createTarget",{url:"about:blank"})).targetId;
    const {sessionId}=await send("Target.attachToTarget",{targetId,flatten:true});
    startup=false;
    const navigation=await send("Page.navigate",{url},sessionId);
    if(navigation.errorText)throw Error("Could not load browser fixture: "+navigation.errorText);
    const deadline=Date.now()+90000;let last="";
    while(Date.now()<deadline){
      const r=await send("Runtime.evaluate",{
        expression:'JSON.stringify({result:document.getElementById("e2e-revenue-and-average-cost")?.textContent||null,progress:document.body?.dataset.progress||"",ready:document.readyState})',
        returnByValue:true
      },sessionId);
      if(r?.result?.value){
        const state=JSON.parse(r.result.value);last=JSON.stringify(state);
        if(state.result)return JSON.parse(state.result);
      }
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    throw Error("Browser test did not finish at "+width+"px: "+last+"\n"+stderr);
  }catch(error){
    if(startup)error.browserStartup=true;
    throw error;
  }finally{
    if(child.exitCode===null&&child.signalCode===null&&child.pid){
      const done=new Promise(resolve=>child.once("exit",resolve));
      child.kill("SIGTERM");
      await Promise.race([done,new Promise(resolve=>setTimeout(resolve,1500))]);
      if(child.exitCode===null&&child.signalCode===null){child.kill("SIGKILL");await done;}
    }
    fs.rmSync(profile,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
}
async function run(){
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"dashboard-e2e-"));
const file=path.join(tmp,"test.html");
try {
  fs.writeFileSync(file,resultHtml);
  const browser=process.env.CHROME_BIN||execFileSync("bash",["-lc",
    "command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser"],
    {encoding:"utf8"}).trim();
  const evidence=[];
  for(const width of [360,390,768,1024,1440]){
  const frame=path.join(tmp,"frame-"+width+".html");
  fs.writeFileSync(frame,'<!doctype html><meta charset="utf-8"><style>body{margin:0}iframe{display:block;border:0}</style><script>window.addEventListener("message",e=>{if(e.data?.browserTestProgress){document.body.dataset.progress=e.data.browserTestProgress;return;}const out=document.createElement("output");out.id="e2e-revenue-and-average-cost";out.textContent=JSON.stringify(e.data);document.body.append(out);});</script><iframe src="'+pathToFileURL(file).href+'" width="'+width+'" height="1100"></iframe>');
  const result=await browserReport(browser,pathToFileURL(frame).href,width);
  console.log("BROWSER_E2E_REPORT "+JSON.stringify(result));
  assert(!result.error,"Browser test failed: "+JSON.stringify(result));
  assert.deepEqual(result.errors,[],"Page had JavaScript errors: "+JSON.stringify(result.errors));
  for(const key of ["initialView","navigationIcons","clickHandler","formOpens","previewWorks","applyEnabled","applied","reportFailureIsolated",
    "backfillFormVisible","backfillPreview","backfillApplyEnabled","backfillRecorded",
    "bookQuantitySaved","manualHistoricEdit",
    "salesDashboardTabs","costCoverageRemoved","monthlyChart90","vintedDashboardVisible",
    "stockDashboardVisible","shippingDraftPreserved","shippingContents","shippingSelected","shippingBatch"]) {
    assert.equal(result[key],true,key+": "+JSON.stringify(result));
  }
  assert(result.salesRevenue.includes("1,234.56") || result.salesRevenue.includes("1.234,56")
    || result.salesRevenue.includes("1234,56") || result.salesRevenue.includes("1234.56"),
    "Sales page must display total lifetime revenue: "+result.salesRevenue);
  assert(result.statisticsRevenue.includes("Sales revenue")&&result.statisticsRevenue.includes("9"),
    "Analytics default must show 90-day period sales: "+result.statisticsRevenue);
  assert(result.revenue30.includes("2")&&result.revenue30.includes("30 days"),
    "Analytics 30d count and label must change: "+result.revenue30);
  assert(result.revenueYtd.includes("20")&&result.revenueYtd.includes("YTD"),
    "Analytics YTD count and label must change: "+result.revenueYtd);
  assert(result.statisticsProfit.includes("90 days")
      && result.profit30.includes("30 days") && result.profitYtd.includes("YTD"),
    "Analytics profit cards must follow selected period");
  assert(result.monthlyOrders90.includes("9") && result.monthlyOrders30.includes("2")
      && result.monthlyOrdersYtd.includes("20"),
    "Monthly table must follow period and cumulative order totals");
  assert(result.salesRevenue.includes("37"),"Sales lifetime metrics must remain unchanged");
  for(const key of ["todayIsolation","inventoryActions","restorationSections","photoDraftPreserved","stockMatchingNested","favouriteMenus","favouriteSort","favouriteToolbarSort","favouriteFailurePreserved","shortlistLoaded","shortlistFailurePreserved","listingInitial","listingStatsVisible","listingHeaderSort","listingToolbarSort","duplicateScope","zeroFavourites","emptyListings","bundleSearch","financePriority","marketplaceCards","settingsDraft","settingsTabAccessibility","concurrentNotices","noticeDismiss","dialogLocked","photoFilePreserved","cancelPreservesDraft","reconciliationIsolated","auditStops","auditResumes","cameraCancelled","largeInventory","approxDateSort","currencySort","rawCurrency","financeFailureLabel","financeRecovery","settingsSerialized","diagnosticsStops","diagnosticsResumes","healthConsistent","noticeDedup","noticeBound","listingThumbnails","thumbnailFallback","learningCoverage","learningHorizon","learningFailure","learningRecovery","learningReset","photoLibrary","photoOrder","photoEdit","photoAnalysis","photoRecognition","photoReferenceSaved","photoUpload","photoLibraryFits","photoIndex","photoIndexQueued","photoBatchPreview","photoBatchApplied","bookDiscovery","bookDiscoveryFits","bookReview","bookQuoteInvalidated","bookRecalculated","bookReviewBack","ageingHoldings","ageingForecast","ageingValidation","purchaseEstimate","purchaseApply","purchasePlan","purchaseDrops","publicationDraft","publicationSaved","publicationPlanner","publicationTiming","crossPriorities","experimentCreated","experimentPriceResponse","experimentConfirmed","modelPolicy","modelTraining"]){
    assert.equal(result[key],true,width+"px "+key+": "+JSON.stringify(result));
  }
  for(const [name,metrics] of Object.entries(result.pages)){
    assert.equal(metrics.viewport,width,name+" must use exact viewport");
    assert(metrics.current,name+" must have an active navigation item");
    assert(metrics.body<=width+3 && metrics.shellScroll<=metrics.shell+3 && metrics.mainScroll<=metrics.main+3,
      width+"px "+name+" overflows page: "+JSON.stringify(metrics));
  }
  evidence.push({width,pages:result.pages});
  }
  fs.mkdirSync("ui-evidence",{recursive:true});
  fs.writeFileSync("ui-evidence/workspace-browser-matrix.json",JSON.stringify(evidence,null,2));
  console.log("Browser E2E: all nine workspace pages, workflow and layout checks at five viewports: PASS");
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
}
run().catch(error=>{console.error(error);process.exitCode=1;});
