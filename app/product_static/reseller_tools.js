/* One contextual workspace dialog; no extra top-level navigation. */
globalThis.ResellerTools = (() => {
  "use strict";
  const dialog=document.getElementById("reseller-dialog"), body=document.getElementById("reseller-dialog-body"),
    error=document.getElementById("reseller-dialog-error");
  const prefix="/api/app/reseller";
  let token=0, financeSeq=0, sourceSeq=0, modelSeq=0, financeData=null, reportLoaded=false, context=null;
  const dirty=new Set();
  let pendingAction=null, financeLoadedQuery=null;
  function dialogBusy(busy){body.inert=busy;dialog.toggleAttribute("aria-busy",busy);const closeButton=dialog.querySelector('[data-reseller-action="close"]');if(closeButton)closeButton.disabled=busy;}
  function resetSession(){
    token++; financeSeq++; sourceSeq++; modelSeq++; dirty.clear(); pendingAction=null; financeData=null; catalogData=null; reportLoaded=false; context=null;
    financeLoadedQuery=null; dialogBusy(false);
    document.getElementById("finance-period-status").textContent="";
    const exportLink=document.getElementById("finance-export");exportLink.removeAttribute("href");exportLink.setAttribute("aria-disabled","true");
    clearTimeout(calcTimer); calculationSeq++;
    body.replaceChildren(); error.textContent="";
    document.getElementById("finance-report").replaceChildren();
    document.getElementById("sourcing-shortlist-content").replaceChildren();
    document.getElementById("sourcing-models-content").replaceChildren();
    if(dialog.open)dialog.close();
  }
  const todayDate=()=>new Date().toISOString().slice(0,10);
  const post=(path,data,method="POST")=>api(prefix+path,{method,body:JSON.stringify(data)});
  const del=id=>api(prefix+"/records/"+encodeURIComponent(id),{method:"DELETE"});
  const attr=value=>esc(value??"");
  const label=(title,html)=>'<label>'+esc(title)+html+'</label>';
  const grid=html=>'<div class="form-grid">'+html+'</div>';
  const actions=html=>'<div class="actions">'+html+'</div>';
  const btn=(title,action,id="",primary=false)=>'<button type="button" class="btn'+(primary?' primary':'')+'" data-reseller-action="'+attr(action)+'" data-id="'+attr(id)+'">'+esc(title)+'</button>';
  const submit=title=>'<button class="btn primary" type="submit">'+esc(title)+'</button>';
  const field=(title,name,value="",type="text",extra="")=>label(title,'<input name="'+attr(name)+'" type="'+type+'" value="'+attr(value)+'" '+extra+'>');
  const area=(title,name,value="")=>label(title,'<textarea name="'+attr(name)+'" maxlength="1000" rows="2">'+esc(value??"")+'</textarea>');
  const opt=(value,title,current)=>'<option value="'+attr(value)+'"'+(String(current??"")===String(value)?' selected':'')+'>'+esc(title)+'</option>';
  const select=(title,name,values,current)=>label(title,'<select name="'+name+'">'+values.map(v=>opt(Array.isArray(v)?v[0]:v,Array.isArray(v)?v[1]:v,current)).join("")+'</select>');
  const checkbox=(title,name,checked)=>'<label class="check"><input type="checkbox" name="'+name+'"'+(checked?' checked':'')+'> '+esc(title)+'</label>';
  const cashInput=(title,name,cents=null,required=false)=>field(title,name,cents==null?"":(cents/100).toFixed(2),"number",'min="0" max="1000000" step="0.01" inputmode="decimal"'+(required?' required':''));
  const pct=(title,name,bps=0)=>field(title,name,bps/100,"number",'min="0" max="'+(name==="discount_bps"?"100":name==="target_roi_bps"?"1000":"99")+'" step="0.01"');
  const count=(title,name,value="",max=100000)=>field(title,name,value,"number",'min="0" max="'+max+'" step="1"');
  const cents=(values,key,nullable=false)=>{const v=values.get(key);return (v==null||v==="")&&nullable?null:Math.round(Number(v||0)*100);};
  const get=(values,key)=>String(values.get(key)||"").trim();
  const checked=(values,key)=>values.has(key);
  const currency=values=>get(values,"currency").toUpperCase()||"EUR";
  const numeric=(value,html,currency=null)=>({sort:value,html,currency});
  const table=(headers,rows)=>rows.length?'<div class="table-wrap"><table data-responsive-table="cards"><thead><tr>'+headers.map(t=>'<th>'+esc(t||"Actions")+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>typeof c==="object"&&c!==null?'<td'+sortableValueAttribute(c.sort,c.currency)+'>'+c.html+'</td>':'<td>'+c+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>':'<p class="muted">No records.</p>';
  const showMoney=(n,c)=>n==null?"—":money(n,c);
  const moneyCell=(n,c,extra="")=>numeric(n,esc(showMoney(n,c))+extra,c||"EUR");
  const summary=(pairs)=>'<div class="reseller-summary">'+pairs.map(([label,value])=>'<div><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong></div>').join("")+'</div>';
  const title=(text)=>'<h3>'+esc(text)+'</h3>';
  const form=(kind,html)=>'<form class="reseller-form form" data-reseller-form="'+kind+'">'+html+'</form>';
  const disclosure=(heading,content,open=false)=>'<details class="reseller-disclosure"'+(open?' open':'')+'><summary>'+esc(heading)+'</summary>'+content+'</details>';
  const safeLink=(url,name)=>{try{const u=new URL(url);return ["https:","http:"].includes(u.protocol)?'<a href="'+attr(u.href)+'" target="_blank" rel="noreferrer">'+esc(name)+'</a>':"";}catch{return "";}};
  const categories=[["bag","Bag"],["book","Book"],["clothing","Clothing"],["general","General"],["electronics","Electronics"],["home","Home"],["collectibles","Collectibles"],["toys_games","Toys & games"],["media","Media"],["sports","Sports"],["beauty","Beauty"],["art_crafts","Art & crafts"]];
  const difficulty=[["unknown","Unknown"],["easy","Easy"],["moderate","Moderate"],["difficult","Difficult"],["specialist","Specialist"]];
  const authentication=[["unknown","Unknown"],["review","Needs verification"],["verified","Verified"],["suspect","Suspect"]];
  const stageOptions=[["inspect","Inspection"],["restore","Restoration"],["photograph","Photography"],["ready","Ready to list"]];
  function open(heading) {
    dirty.clear();token++; context=null;error.textContent="";body.innerHTML='<p class="muted">Loading…</p>';
    document.getElementById("reseller-dialog-title").textContent=heading;
    if(!dialog.open){if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");}
    body.scrollTop=0;return token;
  }
  function show(t,html,ctx=null){if(t!==token||!dialog.open)return;body.innerHTML=html;context=ctx;error.textContent="";}
  function close(){dirty.clear();token++;context=null;if(dialog.open)dialog.close();}
  dialog.addEventListener("close",()=>{if(!dialog.open){dirty.clear();token++;context=null;}});
  dialog.addEventListener("cancel",e=>{if(pendingAction||(dirty.size&&!window.confirm("Discard unsaved changes?")))e.preventDefault();});
  function setError(e){if(dialog.open)error.textContent=e.message||String(e);else flash(e.message||String(e),true);}
  const moneyFields=[
    ["Purchase price","purchase_cents"],["Inbound shipping","purchase_shipping_cents"],["Buyer protection","buyer_protection_cents"],
    ["Restoration","restoration_cents"],["Authentication","authentication_cents"],["Packaging","packaging_cents"],["Outbound shipping","seller_shipping_cents"],["Fixed selling fee","fixed_fee_cents"],["Expected selling price","sale_cents"],["Target profit","target_profit_cents"]
  ];
  function dealInputs(d){
    return grid(cashInput("Purchase price","purchase_cents",d.purchase_cents,true)+cashInput("Expected selling price","sale_cents",d.sale_cents,true)+
      cashInput("Target profit","target_profit_cents",d.target_profit_cents)+pct("Selling fee (%)","fee_bps",d.fee_bps||0)+field("Currency","currency",d.currency||"EUR","text",'maxlength="3" required')+
      pct("Target ROI (%)","target_roi_bps",d.target_roi_bps||0))
      +disclosure("Shipping, repairs and other costs",grid(moneyFields.filter(([_,k])=>!["purchase_cents","sale_cents","target_profit_cents"].includes(k)).map(([l,k])=>cashInput(l,k,d[k])).join("")+count("Working minutes","labour_minutes",d.labour_minutes||0)),true);
  }
  function readDeal(v){return {...Object.fromEntries(moneyFields.map(([_,k])=>[k,cents(v,k)])),currency:currency(v),fee_bps:cents(v,"fee_bps"),target_roi_bps:cents(v,"target_roi_bps"),labour_minutes:Number(v.get("labour_minutes")||0)};}
  function resultHtml(data,c){return summary([["Investment",showMoney(data.investment_cents,c)],["Selling fees",showMoney(data.fee_cents,c)],["Estimated profit",showMoney(data.profit_cents,c)],["ROI",data.roi_pct==null?"—":data.roi_pct+"%"],["Break-even price",showMoney(data.break_even_cents,c)],["Maximum purchase",data.max_purchase_cents==null?"Target not feasible":showMoney(data.max_purchase_cents,c)],["Profit per hour",showMoney(data.profit_per_hour_cents,c)]])}
  let calculationSeq=0,calcTimer;
  // Integer-cent preview, with the backend still authoritative on save.
  function previewDeal(v){
    const fee=(price,rate)=>Math.floor((price*rate+5000)/10000);
    const additional=moneyFields.filter(([_,k])=>!["purchase_cents","sale_cents","target_profit_cents"].includes(k)).reduce((sum,[_,k])=>sum+v[k],0);
    const investment=v.purchase_cents+additional,fees=fee(v.sale_cents,v.fee_bps),available=v.sale_cents-fees,profit=available-investment;
    const max=Math.min(available-v.target_profit_cents,Math.floor(available*10000/(10000+v.target_roi_bps)))-additional;
    let breakEven=Math.ceil(investment*10000/(10000-v.fee_bps));
    while(breakEven>0&&breakEven-1-fee(breakEven-1,v.fee_bps)>=investment)breakEven--;
    return {investment_cents:investment,fee_cents:fees+v.fixed_fee_cents,profit_cents:profit,roi_pct:investment?Math.round(profit*1000/investment)/10:null,break_even_cents:breakEven,max_purchase_cents:max>=0?max:null,profit_per_hour_cents:v.labour_minutes?Math.round(profit*60/v.labour_minutes):null};
  }
  function scheduleDeal(formNode){
    if(!formNode||formNode.dataset.resellerForm!=="source"||!formNode.checkValidity())return;
    const values=readDeal(new FormData(formNode));
    formNode.querySelector("[data-deal-result]").innerHTML=resultHtml(previewDeal(values),values.currency);
  }
  async function refreshPanel(host, url, current, render) {
    host.setAttribute("aria-busy","true");
    if (!host.firstElementChild) host.textContent="Loading…";
    try {
      const data=await api(url);
      if (current()) render(data);
    } catch (error) {
      if (current()) {
        if (!host.firstElementChild) host.textContent="Could not load this section. Reopen to retry.";
        flash(error.message,true);
      }
    } finally { if(current())host.removeAttribute("aria-busy"); }
  }
  async function sourceList(){
    const t=++sourceSeq,epoch=resellerSessionEpoch;
    const host=document.getElementById("sourcing-shortlist-content");
    return refreshPanel(host,prefix+"/sourcing",()=>t===sourceSeq&&epoch===resellerSessionEpoch,data=>{
    const rows=data.sources||[];
    host.innerHTML=actions(btn("New candidate","new-source","",true)+btn("Plan purchasing budget","purchase-plan")+btn("Recent price drops","purchase-drops"))
      +table(["Candidate","Status","Asking / expected sale","Estimated profit","Maximum purchase","Restoration",""],rows.map(r=>{
        const c=r.deal.currency;return [esc(r.title)+'<div class="sub">'+esc([r.brand,r.model].filter(Boolean).join(" · "))+'</div>',esc(r.status),
          esc(showMoney(r.favourite?.price_cents??r.deal.purchase_cents,r.favourite?.currency||c)+" / "+showMoney(r.deal.sale_cents,c)),moneyCell((r.current_calculation||r.calculation).profit_cents,c),moneyCell(r.calculation.max_purchase_cents,c),esc(r.category==="bag"?(r.difficulty||"Unknown"):"—"),
          btn("Open","source",r.id)];
      }));
    });
  }
  function comparableRow(c={}){
    return '<div class="comparable-row">'+grid(select("Evidence","comp_kind",[["sold","Sold price"],["asking","Asking price"]],c.kind||"asking")+cashInput("Price","comp_price",c.price_cents,true)+field("Currency","comp_currency",c.currency||"EUR","text",'maxlength="3" required')+field("Date","comp_date",c.date||"","date")+field("Source URL","comp_url",c.url||"","url",'maxlength="1000"')+field("Notes","comp_note",c.note||""))
      +actions(btn("Remove","remove-comparable"))+'</div>';
  }
  function comparisonRows(formNode){
    return Array.from(formNode.querySelectorAll(".comparable-row")).map(row=>{const val=n=>row.querySelector('[name="'+n+'"]').value;
      return {kind:val("comp_kind"),price_cents:Math.round(Number(val("comp_price"))*100),currency:val("comp_currency").toUpperCase(),date:val("comp_date")||null,url:val("comp_url"),note:val("comp_note")};});
  }
  function sourceForm(t,source,fav=null){
    const d=source.deal||{currency:fav?.currency||"EUR",purchase_cents:fav?.price_cents||0,sale_cents:0};
    const c=source.calculation;const purchased=Boolean(source.inventory_id);
    const evidence=source.favourite||fav;
    let priceHistory=(evidence?.price_history||[]).slice().reverse();
    if(!priceHistory.length&&evidence?.price_change)priceHistory=[evidence.price_change];
    const age=evidence?listingAgeLabel({...evidence,channel:"vinted",listed_age_seconds:evidence.listed_age_seconds,age_calculated_at:evidence.age_calculated_at||evidence.age_observed_at}):"";
    const observations=evidence?'<div class="reseller-source-evidence">'+(evidence.image_url?'<img loading="lazy" referrerpolicy="no-referrer" src="'+attr(favouriteHttpUrl(evidence.image_url))+'" alt="">':"")
      +'<div>'+esc([evidence.status,age,"Current price "+showMoney(evidence.price_cents,evidence.currency||d.currency)].filter(Boolean).join(" · "))+(evidence.removed?"<p>Removed from favourites</p>":"")+' '+safeLink(source.url,"View listing")+'</div></div>':safeLink(source.url,"View listing");
    const html=actions(btn("Shortlist","sources")+btn("Brand & model library","catalog"))
      +observations+(priceHistory.length?disclosure("Observed price history",table(["Observed","Before","After"],priceHistory.map(p=>[esc(when(p.at)),esc(showMoney(p.before,p.currency)),esc(showMoney(p.after,p.currency))]))):"")
      +(purchased?summary([["Status","Purchased"],["Actual purchase",showMoney(source.actual_purchase?.purchase_cents,d.currency)]])+actions(btn("Open inventory","item",source.inventory_id,true)+btn("Reconcile purchase","purchase-links",source.id)):form("source",
      grid(field("Title","title",source.title||"","text",'required maxlength="500"')+select("Category","category",categories,source.category||"bag")+field("Brand","brand",source.brand||"")+field("Model","model",source.model||"")+field("Seller / supplier","seller",source.seller||"")+field("Listing URL","url",source.url||"","url")+select("Status","status",[["watch","Watch"],["review","Review"],["pass","Pass"]],source.status||"watch")+select("Restoration difficulty","difficulty",difficulty,source.difficulty||"unknown")+select("Authenticity","authenticity",authentication,source.authenticity||"unknown")+count("Expected days to sell","expected_days",source.expected_days??"",3650)+field("90-day sale probability (%) — optional override","sale_probability_90",source.sale_probability_90_bps==null?"":source.sale_probability_90_bps/100,"number",'min="0" max="100" step="0.01"')+cashInput("Labour value per hour","labour_hour_cents",source.labour_hour_cents??0))
      +area("Assessment notes","note",source.note||"")
      +'<div data-catalog-reference></div>'+title("Purchase calculator")+dealInputs(d)+'<div data-deal-result>'+(c?resultHtml(c,d.currency):"")+'</div>'
      +disclosure("Comparable listings",'<p class="muted">Record asking and confirmed sold prices separately.</p><div id="source-comparables">'+(source.comparables||[]).map(comparableRow).join("")+'</div>'+actions(btn("Add comparable","add-comparable")),Boolean(source.comparables?.length))
      +title("Purchase intelligence")+actions(btn("Evaluate local evidence","purchase-estimate"))+'<div data-purchase-estimate role="status"></div>'
      +actions(submit("Save assessment")+(source.id?btn("Record purchase","purchase",source.id)+btn("Delete","delete-source",source.id):""))));
    show(t,html,{kind:"source",source,favouriteId:source.favourite_id||fav?.id||null});
    const node=body.querySelector('[data-reseller-form="source"]');
    if(node){bindSourceFields(node,source);scheduleDeal(node);}
  }
  const sourceFields={book:["isbn","author","publisher","edition","language","binding"],bag:["material","colour","measurements","hardware","serial_number"],clothing:["size","material","colour","measurements"]};
  function bindSourceFields(node,source){
    const category=node.elements.category, container=document.createElement("div");
    node.querySelector(".form-grid").after(container);
    let values={...(source.favourite?.metadata||{}),...(source.item_fields||{}),isbn:source.isbn||source.item_fields?.isbn||source.favourite?.metadata?.isbn||""};
    function render(){
      container.querySelectorAll("[data-source-field]").forEach(input=>values[input.dataset.sourceField]=input.value);
      const condition=container.querySelector('[name="condition"]')?.value??source.condition??source.favourite?.metadata?.condition??"";
      container.innerHTML=grid((sourceFields[category.value]||[]).map(k=>field(k.replaceAll("_"," ").replace(/^./,s=>s.toUpperCase()),"category_"+k,values[k]||"","text",'data-source-field="'+k+'"')).join("")+field("Condition","condition",condition));
      for(const name of ["difficulty","authenticity"])node.elements[name].closest("label").hidden=category.value!=="bag";
    }
    category.addEventListener("change",render);render();
    const ref=node.querySelector("[data-catalog-reference]");
    let sequence=0;
    async function lookup(){
      const seq=++sequence,brand=node.elements.brand.value.trim(),model=node.elements.model.value.trim();
      ref.replaceChildren();if(category.value!=="bag"||!brand||!model)return;
      const response=await api(prefix+"/catalog/lookup?brand="+encodeURIComponent(brand)+"&model="+encodeURIComponent(model));
      if(seq!==sequence||!node.isConnected||!response.record)return;
      const c=response.record;
      ref.innerHTML=summary([["Model buy ceiling",showMoney(c.max_buy_cents,c.currency)],["Model resale range",showMoney(c.resale_low_cents,c.currency)+" – "+showMoney(c.resale_high_cents,c.currency)],["Restoration",c.difficulty]])+(c.authentication?'<p>'+esc(c.authentication)+'</p>':"")+(c.techniques?'<p>'+esc(c.techniques)+'</p>':"");
      if(c.currency===node.elements.currency.value.toUpperCase()&&c.resale_low_cents!=null){
        const b=document.createElement("button");b.type="button";b.className="btn";b.textContent="Use model resale estimate";
        b.onclick=()=>{node.elements.sale_cents.value=((c.resale_low_cents+(c.resale_high_cents??c.resale_low_cents))/200).toFixed(2);node.elements.difficulty.value=c.difficulty;node.elements.sale_cents.dispatchEvent(new Event("input",{bubbles:true}));};ref.append(b);
      }
    }
    for(const n of ["brand","model","category"])node.elements[n].addEventListener("change",()=>lookup().catch(setError));
    lookup().catch(setError);
  }
  function sourcePayload(node,ctx){
    const v=new FormData(node);
    return {favourite_id:ctx.favouriteId,title:get(v,"title"),category:get(v,"category"),brand:get(v,"brand"),model:get(v,"model"),isbn:get(v,"category_isbn"),condition:get(v,"condition"),item_fields:Object.fromEntries([...node.querySelectorAll("[data-source-field]")].map(e=>[e.dataset.sourceField,e.value.trim()])),seller:get(v,"seller"),url:get(v,"url"),status:get(v,"status"),difficulty:get(v,"difficulty"),authenticity:get(v,"authenticity"),expected_days:get(v,"expected_days")===""?null:Number(v.get("expected_days")),sale_probability_90_bps:cents(v,"sale_probability_90",true),labour_hour_cents:cents(v,"labour_hour_cents"),note:get(v,"note"),deal:readDeal(v),comparables:comparisonRows(node)};
  }
  async function estimatePurchase(node,ctx){
    if(!node||!node.reportValidity())return;
    const payload=sourcePayload(node,ctx),key=JSON.stringify(payload),host=node.querySelector("[data-purchase-estimate]");
    host.textContent="Evaluating local evidence…";
    let data;
    try{data=await post("/purchase-intelligence/estimate",payload);}
    catch(e){if(node.isConnected)host.textContent="Evaluation failed: "+e.message;return;}
    if(!node.isConnected||context!==ctx||key!==JSON.stringify(sourcePayload(node,ctx)))return;
    const v=data.valuation,s=data.scenario,c=v.currency,dist=(d)=>showMoney(d.low_cents,c)+" – "+showMoney(d.high_cents,c);
    host.innerHTML=table(["Evidence","Count","Median","Observed range"],[
      ["Completed local single-item orders, same model/edition and condition",esc(v.own_completed_sales.count),esc(showMoney(v.own_completed_sales.median_cents,c)),esc(dist(v.own_completed_sales))],
      ["Manually recorded sold claims",esc(v.manual_sold.count+" ("+v.manual_sold.documented_count+" dated links)"),esc(showMoney(v.manual_sold.median_cents,c)),esc(dist(v.manual_sold))],
      ["Asking prices",esc(v.manual_asking.count),esc(showMoney(v.manual_asking.median_cents,c)),esc(dist(v.manual_asking))]])
      +'<p class="muted">Local order prices use current recorded item identity and condition. Ranges describe observed prices, not calibrated prediction intervals. Manual claims are not independently verified. '+esc(v.own_completed_sales.other_condition_count)+' local orders excluded for different or unknown condition.</p>'
      +(v.calibration?title("Tested resale-price interval")+summary([["Exact identity training orders",v.calibration.training_count],["Calibration orders",v.calibration.calibration_count],["Later test orders",v.calibration.test_count],["Later test coverage",v.calibration.test_coverage==null?"—":probabilityText(v.calibration.test_coverage)]])+(v.calibration.status==="tested_interval"?'<p>Fixed training median: '+esc(showMoney(v.calibration.median_cents,c))+' · 80% target interval: '+esc(showMoney(v.calibration.low_cents,c)+" – "+showMoney(v.calibration.high_cents,c))+'. Coverage is historical, not guaranteed for the next sale.</p>'+actions(btn("Use tested training median","purchase-apply-price",v.calibration.median_cents)):'<p>Insufficient point-in-time sales evidence for a tested price interval.</p>'):"")
      +(v.suggested_sale_cents!=null?actions(btn("Use local median resale","purchase-apply-price",v.suggested_sale_cents)): '<p>Insufficient matched sales for an automatic resale estimate.</p>')
      +(s.status==="scenario"?summary([["Resale assumption",showMoney(s.sale_cents,c)],["Total cash investment",showMoney(s.investment_cents,c)],
        ["Profit if sold",showMoney(s.profit_if_sold_cents,c)],["Labour value",showMoney(s.labour_cents,c)],["Economic profit",showMoney(s.economic_profit_cents,c)],
        ["ROI after labour",s.roi_pct==null?"—":s.roi_pct+"%"],["Days estimate",s.expected_days??"—"],
        ["Profit per 30 days",showMoney(s.profit_per_30_days_cents,c)],["90-day probability",s.probability_90_bps==null?"—":s.probability_90_bps/100+"%"],
        ["90-day cash recovery less investment",showMoney(s.expected_cash_90_cents,c)],["90-day expected realized profit",showMoney(s.expected_realized_profit_90_cents,c)]])
        +'<p class="muted">Price: '+esc(s.price_source.replaceAll("_"," "))+' · timing: '+esc(s.days_source.replaceAll("_"," "))+' · probability: '+esc((s.probability_source||"unknown").replaceAll("_"," "))+
        '. Model probabilities apply to a comparable first active observation, not to an unlisted purchase. Unsold inventory value is excluded from cash recovery.</p>'
        +(s.initial_forecast?'<p>Model 90-day interval: '+esc(probabilityText(s.initial_forecast.low))+' – '+esc(probabilityText(s.initial_forecast.high))+'</p>':"")
        +(s.sensitivity?'<p>Economic profit across observed resale range: '+esc(showMoney(s.sensitivity.low_profit_cents,c)+" – "+showMoney(s.sensitivity.high_profit_cents,c))+'</p>':"")
        :'<p>Enter a resale assumption to evaluate the purchase.</p>');
  }
  async function purchasePlanner(){
    const t=open("Purchasing budget");
    show(t,form("purchase-plan",grid(field("Month","month",todayDate().slice(0,7),"month","required")
      +field("Currency","currency","EUR","text",'maxlength="3" pattern="[A-Za-z]{3}" required')
      +cashInput("Monthly budget override (optional)","budget_cents")+cashInput("Unrecorded purchase commitments","unrecorded_cents",0)
      +select("Optimize","objective",[["realized_profit","Expected realized economic profit (90 days)"],["cash_recovery","Cash recovered less investment (90 days)"]],"realized_profit"))
      +checkbox("Include manual resale assumptions","allow_manual_prices",false)
      +checkbox("Include manual probability assumptions","allow_manual_probability",false)
      +actions(submit("Optimize shortlist"))+'<div data-purchase-plan role="status"></div>'),{kind:"purchase-plan"});
  }
  async function runPurchasePlan(node){
    const v=new FormData(node),host=node.querySelector("[data-purchase-plan]");
    host.textContent="Calculating budget…";
    const data=await post("/purchase-intelligence/plan",{month:get(v,"month"),currency:currency(v),
      budget_cents:cents(v,"budget_cents",true),unrecorded_cents:cents(v,"unrecorded_cents"),objective:get(v,"objective"),
      allow_manual_prices:checked(v,"allow_manual_prices"),allow_manual_probability:checked(v,"allow_manual_probability")});
    if(!node.isConnected||JSON.stringify([...new FormData(node)])!==JSON.stringify([...v]))return;
    const c=data.currency,selected=new Set(data.selected_ids);
    host.innerHTML=summary([["Monthly budget",showMoney(data.budget_cents,c)],["Recorded sourcing",showMoney(data.recorded_sourcing_cents,c)],
      ["Unrecorded commitments",showMoney(data.unrecorded_cents,c)],["Available",showMoney(data.available_cents,c)],["Planned investment",showMoney(data.spent_cents,c)],["Remaining",showMoney(data.remaining_cents,c)],["Objective",showMoney(data.objective_cents,c)]])
      +'<p class="muted">The exact bounded optimizer uses all planned costs and picks whole candidates. Recorded spending excludes unrecorded purchases: check commitments before buying. Unknown order dates: '+esc(data.unknown_date_orders)+'; unresolved acquisitions: '+esc(data.unresolved_acquisitions)+'. No purchase is executed.</p>'
      +table(["Candidate","Investment","Economic profit if sold","90-day probability",data.objective==="cash_recovery"?"Expected cash recovery":"Expected realized profit","Decision"],data.candidates.map(r=>[
        esc(r.title)+' '+btn("Open","source",r.id),moneyCell(r.investment_cents,c),moneyCell(r.economic_profit_cents,c),
        esc(r.probability_90_bps==null?"—":r.probability_90_bps/100+"%"),moneyCell(data.objective==="cash_recovery"?r.expected_cash_90_cents:r.expected_realized_profit_90_cents,c),
        esc(selected.has(r.id)?"Selected":r.reason?r.reason.replaceAll("_"," "):"Not selected")]));
  }
  async function priceDrops(){
    const t=open("Recent favourite price drops");
    const data=await api(prefix+"/purchase-intelligence/price-drops");
    show(t,'<p class="muted">Observed price reductions in the last 30 days; only recently synced available favourites. A price drop alone does not establish resale profitability.</p>'+
      table(["Favourite","Previous price","Current price","Reduction","Buy ceiling","Review"],data.rows.map(r=>[
        esc(r.title)+' '+safeLink(r.url,"View listing"),moneyCell(r.before_cents,r.currency),moneyCell(r.price_cents,r.currency),
        numeric(r.drop_bps,esc(r.drop_bps/100+"%")),moneyCell(r.max_purchase_cents,r.currency,r.within_ceiling===true?" · Within ceiling":""),
        r.source_id?btn("Assessment","source",r.source_id):safeLink(r.url,"Review on Vinted")])),{kind:"purchase-drops"});
  }
  async function openSource(id){
    const t=open("Purchase assessment");const row=await api(prefix+"/sourcing/"+encodeURIComponent(id));
    if(!row)throw Error("Candidate not found");sourceForm(t,row);
  }
  async function assess(id){
    const t=open("Purchase assessment");
    const fav=(state.vintedFavourites||[]).find(r=>r.id===id);
    if(!fav)throw Error("Favourite not loaded");
    const {source:saved}=await api(prefix+"/sourcing/favourite/"+encodeURIComponent(id));
    if(saved){sourceForm(t,saved,fav);return;}
    const m=fav.metadata||{};
    sourceForm(t,{title:fav.title,category:fav.inventory_category||"general",brand:m.brand||"",model:m.model||"",item_fields:m,condition:m.condition||"",seller:fav.seller||"",url:fav.url||"",
      status:"watch",difficulty:"unknown",authenticity:"unknown",deal:{purchase_cents:fav.price_cents||0,sale_cents:0,currency:fav.currency||"EUR"},comparables:[]},fav);
  }
  function newSource(){const t=open("Purchase assessment");sourceForm(t,{category:"bag",status:"watch",deal:{currency:"EUR"},comparables:[]});}
  async function purchase(id){
    const t=open("Record purchase"),source=await api(prefix+"/sourcing/"+encodeURIComponent(id));
    if(!source)throw Error("Candidate not found");
    show(t,'<p>'+esc(source.title)+'</p>'+form("purchase",grid(field("SKU","sku","","text",'required maxlength="100"')+cashInput("Actual purchase price","purchase_cents",source.deal.purchase_cents,true)+cashInput("Inbound shipping","purchase_shipping_cents",source.deal.purchase_shipping_cents)+cashInput("Buyer protection","buyer_protection_cents",source.deal.buyer_protection_cents)+field("Purchase date","date",todayDate(),"date","required")+field("Storage location","location",""))+checkbox("Record acquisition cash outflow (off-platform purchase)","record_cash",false)+actions(submit("Add to stock")+btn("Back","source",id))),{kind:"purchase",id});
  }
  async function purchaseLinks(id,query=""){
    const t=open("Reconcile purchase");
    const data=await api(prefix+"/sourcing/"+encodeURIComponent(id)+"/purchase-links?q="+encodeURIComponent(query));
    if(t!==token||!dialog.open)return;
    const search=grid(field("Search purchase title, order ID, seller or marketplace","purchase_query",query,"search"));
    const options=data.candidates.map(r=>[r.id,[r.title,r.channel,r.order_id,showMoney(r.amount_cents,r.currency),r.date?when(r.date):"Date unknown",r.status,r.linked?"Currently linked":""].filter(Boolean).join(" · ")]);
    show(t,'<p class="muted">Select the marketplace order that actually paid for this stock acquisition. The recorded cash amount is only deduplicated when the amount and currency also match.</p>'
      +form("purchase-search",search+actions(submit("Search")))
      +(data.truncated?'<p class="muted">Showing the first 100 matches. Search for the order to narrow the results.</p>':"")
      +(options.length?form("purchase-link",select("Purchase order","sale_id",[["","Choose a purchase"],...options],"")+actions(submit("Confirm purchase link"))):'<p class="muted">No matching unlinked purchases.</p>')
      +actions(btn("Back","source",id)),{kind:"purchase-links",id});
    const selectNode=body.querySelector('[name="sale_id"]');
    if(selectNode)selectNode.required=true;
  }
  let catalogData=null;
  async function catalog(){
    const seq=++modelSeq,epoch=resellerSessionEpoch,host=document.getElementById("sourcing-models-content");
    return refreshPanel(host,prefix+"/catalog",()=>seq===modelSeq&&epoch===resellerSessionEpoch,data=>{
    catalogData=data;
    host.innerHTML=actions(btn("New model","new-catalog","",true))+table(["Brand / model","Wishlist","Buy ceiling","Resale range","Own stock / sold",""],[...data.catalog.map(r=>[esc(r.brand+" · "+r.model),r.wishlist?"Yes":"—",moneyCell(r.max_buy_cents,r.currency),numeric(r.resale_low_cents,esc(showMoney(r.resale_low_cents,r.currency)+" – "+showMoney(r.resale_high_cents,r.currency)),r.currency||"EUR"),esc((r.observed.stock||0)+" / "+(r.observed.sold||0)),btn("Edit","catalog-entry",r.id)]),...data.observed.map((r,i)=>[esc(r.brand+" · "+r.model),"—","—","—",esc(r.stock+" / "+r.sold),btn("Add details","catalog-observed",String(i))])]);
    });
  }
  function catalogForm(entry={}){
    const t=open("Model details");
    show(t,form("catalog",grid(field("Brand","brand",entry.brand||"","text","required")+field("Model","model",entry.model||"","text","required")+field("Material","material",entry.material||"")+field("Currency","currency",entry.currency||"EUR","text",'maxlength="3" required')+cashInput("Maximum buy price","max_buy_cents",entry.max_buy_cents)+cashInput("Resale low","resale_low_cents",entry.resale_low_cents)+cashInput("Resale high","resale_high_cents",entry.resale_high_cents)+select("Restoration difficulty","difficulty",difficulty,entry.difficulty||"unknown"))+checkbox("Wishlist","wishlist",entry.wishlist)+area("Authentication checks","authentication",entry.authentication)+area("Repair techniques / economic considerations","techniques",entry.techniques)+area("Notes","notes",entry.notes)+field("Reference URL","reference_url",entry.reference_url||"","url")+actions(submit("Save model")+btn("Back","catalog")+(entry.id?btn("Delete","delete-catalog",entry.id):""))),{kind:"catalog-edit",entry});
  }
  function taskRow(t={}){
    return '<div class="repair-task" data-task-id="'+attr(t.id||globalThis.crypto?.randomUUID?.()||"00000000-0000-4000-8000-"+Array.from({length:12},()=>Math.floor(Math.random()*16).toString(16)).join(""))+'">'+grid(field("Defect / repair","task_defect",t.defect||"","text",'required maxlength="200"')+field("Technique","task_technique",t.technique||"")+field("Products / materials","task_products",t.products||"")+field("Outcome","task_result",t.result||""))+checkbox("Completed","task_done",t.done)+actions(btn("Remove","remove-task"))+'</div>';
  }
  function repairTasks(formNode){return [...formNode.querySelectorAll(".repair-task")].map(r=>{const v=n=>r.querySelector('[name="'+n+'"]').value;return {id:r.dataset.taskId,defect:v("task_defect"),technique:v("task_technique"),products:v("task_products"),result:v("task_result"),done:r.querySelector('[name="task_done"]').checked};});}
  const expenseTable=(rows,c)=>table(["Date","Expense","Cost","Minutes",""],rows.map(e=>[esc(e.date),esc(e.category)+(e.note?'<div class="sub">'+esc(e.note)+'</div>':""),moneyCell(e.amount_cents,e.currency||c),numeric(e.minutes,esc(e.minutes??"—")),e.scope==="acquisition"?"":btn("Edit","edit-expense",e.id)+btn("Delete","delete-expense",e.id)]));
  function restorationPhotoGroups(photos,tasks){
    const groups = new Map([["", {label:"General", photos:[]}]]);
    for(const task of tasks)groups.set(String(task.id),{label:task.defect||"Repair task",photos:[]});
    for(const photo of photos){
      const key=String(photo.task_id||"");
      if(!groups.has(key))groups.set(key,{label:"Unlinked repair",photos:[]});
      groups.get(key).photos.push(photo);
    }
    const renderPhoto=p=>'<figure><a href="'+prefix+'/photos/'+attr(p.id)+'" target="_blank" rel="noreferrer"><img loading="lazy" src="'+prefix+'/photos/'+attr(p.id)+'" alt="'+attr(p.label||p.phase+" repair photo")+'"></a><figcaption>'+esc([p.label,when(p.date)].filter(Boolean).join(" · "))+btn("Identify / label","library-recognition",p.id)+btn("Delete","delete-photo",p.id)+'</figcaption></figure>';
    return [...groups.values()].filter(g=>g.photos.length).map(g=>
      '<section class="repair-photo-group"><h4>'+esc(g.label)+'</h4><div class="repair-photo-phases">'+
      ["before","during","after"].map(phase=>'<div class="repair-photo-phase"><h5>'+esc(phase[0].toUpperCase()+phase.slice(1))+'</h5><div class="reseller-photo-grid">'+
      (g.photos.filter(p=>p.phase===phase).map(renderPhoto).join("")||'<p class="muted">No photos</p>')+'</div></div>').join("")+'</div></section>').join("");
  }
  async function photoBatch(){
    const t=open("Import photo batches"), subjects=await api(prefix+"/subjects");
    show(t,'<details class="reseller-disclosure"><summary>Local photo index &amp; OCR</summary><div id="photo-index-status" role="status">Loading index…</div><div class="actions">'+btn("Refresh coverage","photo-index-refresh")+btn("Rebuild index","photo-index-rebuild")+'</div><label class="check"><input id="photo-index-ocr" type="checkbox"> Include OCR for photos without recognised text</label></details>'+form("photo-batch",'<p class="muted">Select photos in capture order. Suggested groups use camera timestamps and appearance. Review each assignment before importing.</p>'+
      label("Photos",'<input type="file" name="photos" accept="image/*" multiple required>')+
      actions(submit("Preview groups"))+'<div id="photo-batch-preview"></div>'),{kind:"photo-batch",subjects,preview:null});
    const node=body.querySelector('[data-reseller-form="photo-batch"]');
    node?.elements.photos.addEventListener("change",()=>{
      if(context?.kind!=="photo-batch")return;
      context.preview=null;node.querySelector("#photo-batch-preview").replaceChildren();
      node.querySelector('[type="submit"]').textContent="Preview groups";
    });
    await photoIndexAction("photo-index-refresh",context);
  }
  async function photoIndexAction(action,ctx){
    if(ctx?.kind!=="photo-batch")return;
    const host=body.querySelector("#photo-index-status");
    if(!host)return;
    const operation={};pendingAction=operation;dialogBusy(true);
    try{
      if(action==="photo-index-rebuild")await post("/photo-index/rebuild",{include_ocr:body.querySelector("#photo-index-ocr").checked});
      const data=await api(prefix+"/photo-index");
      if(pendingAction!==operation||context!==ctx)return;
      host.innerHTML='<p>Photos: '+esc(data.total)+(data.repair_total!=null?' ('+esc(data.listing_total)+' listing · '+esc(data.repair_total)+' repair)':'')+' · Appearance indexed: '+esc(data.appearance_indexed)+' · Pretrained indexed: '+esc(data.semantic_indexed)+' · OCR: '+esc(data.ocr_indexed)+'</p>'+
        '<p class="muted">Local model: '+esc(data.model.status)+(data.model.provider?' · '+esc(data.model.provider):"")+' · OCR engine: '+(data.ocr_available?"Available":"Unavailable")+'</p>'+
        (data.job?'<p>Last rebuild: '+esc(data.job.status)+(data.job.error?' · '+esc(data.job.error):"")+'</p>':"")+(data.over_limit?'<p class="muted">Index limit exceeded.</p>':"");
      const rebuild=body.querySelector('[data-reseller-action="photo-index-rebuild"]');
      if(rebuild)rebuild.disabled=data.over_limit||["queued","running"].includes(data.job?.status);
      body.querySelector("#photo-index-ocr").disabled=!data.ocr_available;
    }catch(err){if(pendingAction===operation&&context===ctx)host.textContent="Index unavailable: "+err.message;}
    finally{if(pendingAction===operation){pendingAction=null;dialogBusy(false);}}
  }
  function renderPhotoBatch(node,ctx,data){
    const choices=ctx.subjects.items.map(i=>[i.id,i.title+(i.sku?" · "+i.sku:"")]);
    const options=(values,current)=>values.map(v=>opt(v[0],v[1],current)).join("");
    const groupOptions=options([["","Choose stock item…"],["__skip__","Skip group"],...choices],"");
    const fileOptions=options([["","Use group assignment"],["__skip__","Skip photo"],...choices],"");
    const groups=data.groups.map((g,index)=>'<section class="photo-import-group"><strong>Group '+(index+1)+' · '+esc(g.reason)+'</strong>'+
      label("Assign group",'<select data-photo-group="'+index+'">'+groupOptions+'</select>')+
      g.indices.map(fileIndex=>{
        const file=data.files[fileIndex];
        return '<div class="photo-import-row"><img src="'+attr(file.thumbnail)+'" alt=""><div><strong>'+esc(file.label)+'</strong><div class="muted">'+esc(file.capture_time_local||"Capture time unknown")+'</div>'+
          label("Individual assignment",'<select data-photo-file="'+fileIndex+'" data-group="'+index+'">'+fileOptions+'</select>')+'</div></div>';
      }).join("")+'</section>').join("");
    node.querySelector("#photo-batch-preview").innerHTML=groups+'<p class="muted">Assign every group or choose Skip. Individual assignments override the group, so you can split or combine suggested groups.</p>';
    node.querySelector('[type="submit"]').textContent="Import assigned photos";
  }
  function listingPhotoLibrary(photos,itemId,category){
    const base=prefix+"/items/"+encodeURIComponent(itemId)+"/listing-photos";
    const cards=photos.map((p,index)=>'<figure class="listing-photo-card"><a href="'+attr(p.url)+'" target="_blank" rel="noreferrer"><img loading="lazy" decoding="async" src="'+attr(p.url)+'" alt="'+attr(p.label||"Listing photo")+'"></a>'+
      '<figcaption><strong>'+esc(index===0?"Cover photo":"Photo "+(index+1))+'</strong><span class="muted">'+esc(p.label||"")+' · '+esc((p.width||"—")+" × "+(p.height||"—"))+'</span>'+
      '<div class="photo-card-actions">'+(index?btn("Earlier","library-earlier",p.id):"")+(index+1<photos.length?btn("Later","library-later",p.id):"")+
      btn("Analyse","library-analyze",p.id)+(category==="bag"?btn("Identify / label","library-recognition",p.id):"")+btn("Delete","library-delete",p.id)+'</div>'+
      (p.ocr?'<span class="muted">OCR: '+esc(p.ocr.status)+(p.ocr.isbn?.length?" · ISBN "+esc(p.ocr.isbn.join(", ")):"")+'</span>':"")+'</figcaption></figure>').join("");
    const isbns=[...new Set(photos.flatMap(p=>[...(p.barcode_isbn||[]),...(p.ocr?.isbn||[])]))];
    const suggestion=isbns.length&&category!=="book"?'<p><strong>Suggested category: Book</strong> · Valid ISBN evidence: '+esc(isbns.join(", "))+' '+btn("Apply suggested category","library-category","book")+'</p>':"";
    const editor=photos.length?disclosure("Edit photo",form("library-edit",grid(
      select("Photo","photo_id",photos.map((p,index)=>[p.id,(index+1)+". "+(p.label||"Photo")]),photos[0].id)+
      select("Rotation","rotation",[[0,"No rotation"],[90,"90° clockwise"],[180,"180°"],[270,"90° counterclockwise"]],0))+
      checkbox("Crop after rotation (percent of image)","crop_enabled",false)+
      grid(field("Left (%)","crop_x",0,"number",'min="0" max="99" step="1"')+field("Top (%)","crop_y",0,"number",'min="0" max="99" step="1"')+
      field("Width (%)","crop_w",100,"number",'min="1" max="100" step="1"')+field("Height (%)","crop_h",100,"number",'min="1" max="100" step="1"'))+
      actions(submit("Apply edit")+btn("Restore original","library-reset")))):"";
    return disclosure("Listing photos ("+photos.length+")",
      '<p class="muted">Upload photos for this stock item. The first is the cover in the exported ZIP. Images are stored locally; edits can be reset.</p>'+
      '<div class="reseller-photo-grid listing-photo-library">'+cards+'</div>'+
      (photos.length?'<div class="actions"><a class="btn" href="'+attr(base+".zip")+'">Download ordered photos (ZIP)</a></div>':"")+
      suggestion+editor+'<div id="listing-photo-analysis" role="status"></div>'+
      form("library-upload",label("Add listing photos",'<input type="file" name="photos" accept="image/*" multiple required>')+
      '<p class="muted">Up to 30 photos per item, 8 MB each. Identical images are skipped.</p>'+actions(submit("Upload photos"))),Boolean(photos.length));
  }
  function showPhotoAnalysis(photo,result){
    const host=body.querySelector("#listing-photo-analysis");
    if(!host)return;
    const ocr=photo.ocr||{},suggestion=result.suggestion;
    const quality=photo.quality||{};
    host.innerHTML='<section class="photo-analysis-result"><h4>Photo analysis</h4><p class="muted">'+esc(photo.label||"Photo")+' · '+esc(result.method.startsWith("resnet18-imagenet-v1:")?"Pretrained ResNet-18":"CPU appearance index")+' · '+esc(result.indexed_photos)+' / '+esc(result.available_photos??result.indexed_photos)+' other photos indexed</p>'+
      '<p>Dark pixels: '+esc(Math.round((quality.dark_fraction||0)*100))+'% · Bright pixels: '+esc(Math.round((quality.bright_fraction||0)*100))+'% · Edge strength: '+esc(quality.edge_strength??"—")+'</p>'+
      '<p>OCR: '+esc(ocr.status||"not run")+(ocr.isbn?.length?' · ISBN '+esc(ocr.isbn.join(", ")):"")+'</p>'+
      (ocr.text?'<details><summary>Recognised text</summary><pre class="photo-ocr-text">'+esc(ocr.text)+'</pre></details>':"")+
      (suggestion?'<p><strong>Suggested category: '+esc(suggestion.category)+'</strong> · '+esc(suggestion.evidence)+'</p>'+btn("Apply suggested category","library-category",suggestion.category):'<p class="muted">No reliable category suggestion.</p>')+
      (result.matches?.length?table(["Similar stock","Category","Visual similarity"],result.matches.map(m=>[esc(m.title),esc(m.category),esc((m.score*100).toFixed(1))+"%"])):'<p class="muted">No other indexed stock photos.</p>')+
      '<p class="muted">Similarity scores are model-specific visual evidence, not proof of product identity or calibrated probabilities.</p></section>';
  }
  const defectReferenceOptions=[["","Unlabelled"],["scratch","Scratch"],["stain","Stain"],["discoloration","Discoloration"],["edge_wear","Edge wear"],["handle_wear","Handle wear"],["hardware_wear","Hardware wear"],["tear","Tear"],["peeling","Peeling"],["no_visible_defect","No defect visible in this photo"],["other","Other visible defect"]];
  function recognitionLabel(label){return label.brand?label.brand+" · "+label.model:(defectReferenceOptions.find(v=>v[0]===label.defect)?.[1]||label.defect||"—");}
  function showRecognition(data){
    const host=body.querySelector("#photo-recognition");if(!host)return;
    const photo=data.photo,reference=data.reference||{};
    const report=(title,result)=>'<h5>'+esc(title)+'</h5><p class="muted">'+esc(({model_unavailable:"Local pretrained model unavailable. Reference labels can still be saved.",insufficient_references:"No independent indexed references yet.",insufficient_validation:"Not enough validated reference examples.",no_reliable_match:"No reliable match for this photo.",suggested:"Validated reference match for review."})[result.status]||result.status)+' · '+esc(result.references)+' independent references</p>'+
      (result.suggestion?'<p><strong>'+esc(recognitionLabel(result.suggestion.label))+'</strong> · similarity '+esc((result.suggestion.similarity*100).toFixed(1))+'% · '+esc(result.suggestion.support)+' stock references</p><div class="reseller-photo-grid">'+result.suggestion.evidence.map(e=>'<figure><a href="'+prefix+'/photos/'+attr(e.photo_id)+'" target="_blank" rel="noreferrer"><img loading="lazy" src="'+prefix+'/photos/'+attr(e.photo_id)+'" alt="Reference photo"></a><figcaption>'+esc((e.similarity*100).toFixed(1))+'%</figcaption></figure>').join("")+'</div>':"")+
      (result.validation.length?disclosure("Reference validation",table(["Label","Stock","Correct / predicted","Precision","Recall","Gate"],result.validation.map(r=>[esc(recognitionLabel(r.label)),esc(r.stock),esc(r.correct_stock+"/"+r.predicted_stock),esc(Math.round(r.precision*100))+"%",esc(Math.round(r.recall*100))+"%",r.accepted?"Accepted":"Insufficient"]))):"");
    host.innerHTML='<section class="photo-analysis-result"><h4>Bag photo recognition</h4><div class="reseller-photo-grid"><figure><img src="'+attr(photo.url)+'" alt="'+attr(photo.label||"Selected photo")+'"><figcaption>'+esc(photo.label||"Selected photo")+'</figcaption></figure></div>'+
      report("Model identity",data.identity)+report("Visible defect",data.defect)+
      '<p class="muted">Similarity is not authenticity evidence or a probability. A clean-looking image does not establish that the bag has no defects. Save labels only when independently verified; leave uncertain labels blank.</p>'+
      form("library-reference",'<input type="hidden" name="photo_id" value="'+attr(photo.id)+'"><input type="hidden" name="sha256" value="'+attr(photo.sha256)+'"><input type="hidden" name="reviewed_at" value="'+attr(reference.reviewed_at||"")+'">'+grid(field("Verified brand","brand",reference.brand||"","text",'maxlength="100"')+field("Verified model","model",reference.model||"","text",'maxlength="150"')+select("Dominant visible defect","defect",defectReferenceOptions,reference.defect||""))+checkbox("I independently reviewed these labels (blank removes a label)","confirm",false)+actions(submit("Save reference labels")))+"</section>";
    host.scrollIntoView({block:"nearest"});
  }
  async function libraryAction(action,id,ctx){
    if(ctx?.kind!=="item")return;
    const rows=ctx.data.listing_photos||[],base="/items/"+encodeURIComponent(ctx.id)+"/listing-photos";
    const drafts=[...dirty],operation={};
    pendingAction=operation;dialogBusy(true);
    try{
      if(action==="library-earlier"||action==="library-later"){
        const ids=rows.map(p=>p.id),index=ids.indexOf(id),next=index+(action==="library-earlier"?-1:1);
        if(index<0||next<0||next>=ids.length)return;
        [ids[index],ids[next]]=[ids[next],ids[index]];
        await post(base+"/order",{ids},"PUT");
      }else if(action==="library-delete"){
        if(!window.confirm("Delete this listing photo?"))return;
        await del(id);
        const editDraft=drafts.find(node=>node.dataset.resellerForm==="library-edit"&&node.elements.photo_id.value===id);
        if(editDraft){drafts.splice(drafts.indexOf(editDraft),1);dirty.delete(editDraft);}
      }else if(action==="library-reset"){
        const node=body.querySelector('[data-reseller-form="library-edit"]');
        const photo=rows.find(p=>p.id===node?.elements.photo_id.value);
        if(!photo||!window.confirm("Restore the original prepared photo and discard edits?"))return;
        await post(base+"/"+photo.id+"/edit",{reset:true,sha256:photo.sha256},"PUT");
        const index=drafts.indexOf(node);if(index>=0)drafts.splice(index,1);
        dirty.delete(node);
      }else if(action==="library-recognition"){
        const draft=body.querySelector('[data-reseller-form="library-reference"]');
        if(draft&&dirty.has(draft)&&!window.confirm("Discard unsaved reference labels?"))return;
        const path="/items/"+encodeURIComponent(ctx.id)+"/photos/"+encodeURIComponent(id)+"/recognition";
        await post(path+"/prepare",{});
        const data=await api(prefix+path);
        if(pendingAction!==operation||context!==ctx)return;
        if(draft)dirty.delete(draft);
        showRecognition(data);return;
      }else if(action==="library-analyze"){
        const photo=await post(base+"/"+id+"/analyze",{});
        const result=await api(prefix+base+"/"+id+"/similar");
        if(pendingAction!==operation||context!==ctx)return;
        const index=rows.findIndex(p=>p.id===photo.id);if(index>=0)rows[index]=photo;
        await itemTools(ctx.id,{preserveDrafts:drafts});
        if(pendingAction===operation)showPhotoAnalysis(photo,result);
        return;
      }else if(action==="library-category"){
        if(!window.confirm("Change this stock item's category to "+id+"?"))return;
        await api("/api/app/inventory/"+encodeURIComponent(ctx.id),{method:"PATCH",body:JSON.stringify({category:id})});
      }else return;
      if(pendingAction!==operation)return;
      await itemTools(ctx.id,{preserveDrafts:drafts});
      if(action==="library-category"&&state.view==="inventory")await inventory();
    }catch(err){if(pendingAction===operation)setError(err);}
    finally{if(pendingAction===operation){pendingAction=null;dialogBusy(false);}}
  }
  async function itemTools(id,{preserveDrafts=null}={}){
    const t=preserveDrafts===null?open("Stock details"):token;
    const data=await api(prefix+"/items/"+encodeURIComponent(id)),i=data.item,r=data.restoration||{},c=i.currency;
    if(t!==token||!dialog.open)return;
    document.getElementById("reseller-dialog-title").textContent=i.title;
    const restoration=i.category==="bag"?form("restoration",disclosure("Inspection & authentication",grid(select("Stage","stage",stageOptions,r.stage||"inspect")+select("Authentication","authenticity",authentication,r.authenticity||"unknown"))
      +area("Inspection / defects","inspection",r.inspection)+area("Authentication evidence","authentication_notes",r.authentication_notes),true)
      +disclosure("Repair checklist",'<div id="repair-tasks">'+(r.tasks||[]).map(taskRow).join("")+'</div>'+actions(btn("Add repair","add-task")),Boolean((r.tasks||[]).length))
      +disclosure("Target price & repair budget",grid(cashInput("Target selling price","target_price_cents",r.target_price_cents??i.attributes?.default_price_cents)+cashInput("Planned repair budget","planned_cost_cents",r.planned_cost_cents)))+actions(submit("Save restoration"))):"";
    const photos=i.category==="bag"?disclosure("Defect photos ("+data.photos.length+")",restorationPhotoGroups(data.photos,r.tasks||[])+form("photo",label("Add defect photo",'<input type="file" name="photo" accept="image/*" required>')+grid(select("Phase","phase",[["before","Before"],["during","During"],["after","After"]],"before")+field("Caption","label","", "text",'maxlength="200"')+select("Repair task","task_id",[["","General"],...(r.tasks||[]).filter(t=>t.id).map(t=>[t.id,t.defect])],""))+actions(submit("Upload photo"))),Boolean(data.photos.length)):"";
    show(t,'<p class="muted">'+esc(i.sku+" · "+i.category+" · Qty "+i.quantity)+'</p>'+summary([["Acquisition / unit",showMoney(i.cost_cents,c)],["Additional cost / unit",showMoney(data.extra_unit_cents,c)],["Working minutes / unit",data.minutes_per_unit??"—"]])+actions(btn("Prepare listing","publication-item",id))+listingPhotoLibrary(data.listing_photos||[],id,i.category)+restoration+photos+'<div id="photo-recognition"></div>'+disclosure("Expenses and time ("+data.expenses.length+")",actions(btn("Record expense","expense-item",id,true))+expenseTable(data.expenses,c),i.category!=="bag"),{kind:"item",id,data});
    if (preserveDrafts!==null) {
      dirty.clear();
      for (const draft of preserveDrafts) {
        if(draft.dataset.resellerForm==="library-reference"){
          const photoId=draft.elements.photo_id.value;
          if([...data.photos,...(data.listing_photos||[])].some(p=>p.id===photoId)){
            const host=body.querySelector("#photo-recognition");
            host.innerHTML='<h4>Unsaved reference labels</h4><p class="muted">Reload the selected photo to refresh recognition evidence. A changed image or reference review cannot be overwritten.</p>';
            host.appendChild(draft);dirty.add(draft);
          }else flash("The photo for unsaved reference labels was removed.",true);
          continue;
        }
        const replacement=body.querySelector('[data-reseller-form="'+draft.dataset.resellerForm+'"]');
        if(!replacement) continue;
        // Keep the original file input and every unsaved repair field. Update
        // repair-task choices after a successful restoration save.
        if(draft.dataset.resellerForm==="photo") {
          const field=draft.elements.task_id, selected=field.value;
          field.replaceChildren(...Array.from(replacement.elements.task_id.options,o=>o.cloneNode(true)));
          if(Array.from(field.options).some(o=>o.value===selected))field.value=selected;
          else {field.value="";flash("The selected repair was removed. Choose a task for the pending photo.",true);}
        }
        if(draft.dataset.resellerForm==="library-edit"){
          const field=draft.elements.photo_id, selected=field.value;
          field.replaceChildren(...Array.from(replacement.elements.photo_id.options,o=>o.cloneNode(true)));
          if(!Array.from(field.options).some(o=>o.value===selected))continue;
          field.value=selected;
        }
        replacement.replaceWith(draft);
        const disclosure=draft.closest("details");
        if(disclosure)disclosure.open=true;
        dirty.add(draft);
      }
    }
  }
  async function saleTools(id){
    const t=open("Order costs"),data=await api(prefix+"/sales/"+encodeURIComponent(id)),s=data.sale;
    show(t,'<p>'+esc(s.title)+'</p>'+summary([["Sale amount",showMoney(s.amount_cents,s.currency)],["Acquisition cost",showMoney(s.acquisition_cents,s.currency)],["Cost source",s.cost_source||"Unknown"]])+actions(btn("Record expense","expense-sale",id,true))+expenseTable(data.expenses,s.currency)
      +form("sale-review",(!data.financial?.ready?'<p class="muted">Confirm actual acquisition cost, order quantity and completed sale in Orders before reviewing.</p>':"")+grid(cashInput("Verified sale amount","revenue_cents",data.review?.revenue_cents)+field("Settlement date","settlement_date",data.review?.settlement_date||"","date"))+checkbox("All order expenses and item costs have been recorded","complete",data.reviewed)+actions(submit("Save cost review"))),{kind:"sale",id,data});
  }
  const expenseTypes=[["restoration","Restoration"],["authentication","Authentication"],["purchase_shipping","Inbound shipping"],["packaging","Packaging"],["seller_shipping","Outbound shipping"],["platform_fee","Platform fee"],["supplies","Supplies"],["other","Other"],["acquisition","Acquisition"]];
  async function expenseForm(scope="",subject=null,entry=null,parent=null){
    const t=open(entry?"Edit expense":"Record expense");
    const subjects=await api(prefix+"/subjects");
    const e=entry||{},sc=scope||e.scope||"overhead",sid=subject||e.subject_id||"";
    function subjectOptions(kind){return (kind==="sale"?subjects.sales:subjects.items).map(i=>[i.id,i.title+(i.sku?" · "+i.sku:"")]);}
    const selected=[...subjects.items,...subjects.sales].find(i=>i.id===sid);
    const currencyCode=e.currency||selected?.currency||"EUR";
    show(t,form("expense",grid(select("Applies to","scope",[["item","Stock / batch"],["sale","Seller order"],["overhead","Business overhead"],["acquisition","Off-platform acquisition (cash)"]],sc)+select("Item / order","subject_id",[["","Choose…"],...subjectOptions(sc)],sid)+select("Category","category",expenseTypes,e.category||(sc==="acquisition"?"acquisition":sc==="sale"?"platform_fee":sc==="item"?"restoration":"supplies"))+cashInput("Amount","amount_cents",e.amount_cents,true)+field("Currency","currency",currencyCode,"text",'maxlength="3" required')+field("Date","date",e.date||todayDate(),"date","required")+count("Batch units covered","units",e.units||1,10000)+count("Working minutes","minutes",e.minutes||0))+area("Notes","note",e.note)+actions(submit("Save expense")+(parent?btn("Back",parent.kind,parent.id):""))),{kind:"expense",subjects,entry,parent});
    const node=body.querySelector("form");
    function refreshSubjects(reset=false){
      const scope=node.elements.scope.value,subject=node.elements.subject_id,category=node.elements.category;
      if(reset){subject.innerHTML=opt("","Choose…","")+subjectOptions(scope).map(v=>opt(v[0],v[1],"")).join("");}
      subject.disabled=scope==="overhead";subject.required=scope!=="overhead";
      node.elements.units.disabled=scope!=="item";if(scope!=="item")node.elements.units.value="1";
      if(scope==="acquisition"){category.value="acquisition";category.disabled=true;}else{category.disabled=false;if(category.value==="acquisition")category.value="other";}
      const found=[...subjects.items,...subjects.sales].find(i=>i.id===subject.value);if(found)node.elements.currency.value=found.currency;
    }
    node.elements.scope.addEventListener("change",()=>refreshSubjects(true));node.elements.subject_id.addEventListener("change",()=>refreshSubjects());refreshSubjects();
  }
  async function returnParent(parent){
    if(parent?.kind==="item")return itemTools(parent.id);
    if(parent?.kind==="sale")return saleTools(parent.id);
    close();if(state.view==="finance"&&workspaceTabState.finance==="overview")await loadFinance();
  }
  const ageingActions={none:"—",confirm_stock:"Confirm physical stock",prepare_listing:"Prepare listing",
    review_holding:"Review stock holding",review_listing:"Review photos or price",match_stock:"Match to stock",sync:"Refresh observations"};
  const ageSources={recorded_purchase_date:"Recorded purchase",linked_purchase_order:"Linked purchase order",
    unknown:"Unknown purchase date",multiple_purchase_orders:"Multiple purchase orders",unconfirmed_stock:"Unconfirmed physical stock"};
  const predictionStatus={estimated:"Estimated",no_continuous_active_history:"No continuous history",
    stale_observation:"Stale observations",insufficient_validation:"Insufficient validation",insufficient_cohort:"Insufficient comparable observations"};
  const ageText=n=>n==null?"Unknown":Math.floor(n)+" days";
  const probabilityText=p=>p==null?"—":Math.round(p*100)+"%";
  const probabilityCell=(p)=>p?numeric(p.probability,esc(probabilityText(p.probability))+' <span class="muted">('+esc(probabilityText(p.low))+'–'+esc(probabilityText(p.high))+')</span>'):"—";
  const landmarkText=age=>({0:"0–6 days",7:"7–29 days",30:"30–89 days",90:"90–179 days",180:"180+ days"})[age]||ageText(age);
  async function stockAgeing(view="stock"){
    const t=open("Inventory ageing and sale probability");
    show(t,form("stock-ageing",grid(select("View","ageing_view",[["stock","Stock holding"],["listings","Active listings"],["validation","Model validation"]],view)
      +select("History","history_days",[[90,"90 days"],[180,"180 days"],[365,"365 days"],[730,"730 days"]],365)
      +select("Category","category",[["","All categories"],...categories],"")
      +field("Search stock or listing","ageing_q","","search"))
      +actions(submit("Evaluate history"))+'<div data-ageing-result role="status"></div>'),{kind:"stock-ageing"});
    await loadAgeing(body.querySelector("form"));
  }
  async function loadAgeing(node){
    if(!node.reportValidity())return;
    const t=token,days=Number(new FormData(node).get("history_days")),host=node.querySelector("[data-ageing-result]");
    host.textContent="Evaluating local observations…";
    context={kind:"stock-ageing",days};
    let data;
    try{data=await api(prefix+"/ageing?days="+encodeURIComponent(days));}
    catch(e){if(t===token&&node.isConnected)host.textContent="Ageing evaluation failed: "+e.message;return;}
    if(t!==token||!node.isConnected||Number(new FormData(node).get("history_days"))!==days)return;
    context={kind:"stock-ageing",days,data,page:0};
    renderAgeing(node);
  }
  function renderAgeing(node,page=0){
    const ctx=context;
    if(ctx?.kind!=="stock-ageing"||!ctx.data)return;
    const v=new FormData(node),host=node.querySelector("[data-ageing-result]"),data=ctx.data;
    if(Number(v.get("history_days"))!==ctx.days){host.textContent="Evaluate the selected history window.";return;}
    const mode=get(v,"ageing_view"),category=get(v,"category"),query=get(v,"ageing_q").toLowerCase();
    const c=data.coverage,m=data.model;
    let html=summary([["Known purchase dates",c.purchase_dates+"/"+c.physical_records],
      ["Known listing dates",c.publication_dates+"/"+c.listing_records],["Validated predictions",c.predictions+"/"+c.listing_records]]);
    html+='<p class="muted">Purchase dates are recorded at stock-record level; publication dates come from marketplace evidence. Predictions concern detected sold status from the latest active observation, not confirmed payment. Intervals are pointwise 95% estimates.</p>';
    let rows=[];
    if(mode==="stock"){
      html+=title("Capital in confirmed physical stock")+table(["Currency","Recorded cost","Estimated cost","Unknown cost records"],data.capital.map(r=>[
        esc(r.currency),moneyCell(r.known_cents,r.currency),moneyCell(r.estimated_cents,r.currency),numeric(r.unknown_records,esc(r.unknown_records))]));
      rows=data.stocks.filter(r=>(!category||r.category===category)&&(!query||(r.title+" "+r.sku).toLowerCase().includes(query)));
    }else if(mode==="listings"){
      rows=data.listings.filter(r=>(!category||r.category===category)&&(!query||r.title.toLowerCase().includes(query)));
    }else{
      html+=summary([["Training landmarks",m.train],["Detected events",m.train_events],["Right-censored",m.train_censored],["Validation landmarks",m.validation]]);
      html+='<p class="muted">Model '+esc(m.version)+' · chronological split '+esc(dateOnly(m.split_at))+
        '. Disjoint physical stock groups. Inverse censoring weights assume independent follow-up loss; calibration and minimum sample gates suppress unsupported forecasts.</p>';
      if(m.registry_status)html+='<p>Registry status: '+esc(m.registry_status)+'</p>';
      const metrics=m.groups.flatMap(g=>Object.entries(g.metrics).map(([h,e])=>{
        const chosen=g.model==="stratified"?e.stratified:e.global;
        const passed=g.validated_horizons.includes(Number(h));
        return [esc(g.channel),esc(landmarkText(g.landmark)),esc(h+" days"),esc(g.train+" / "+g.validation),
          esc(e.scored+" scored · "+e.censored+" unknown"),esc(e.baseline?.brier??"—"),esc(chosen?.brier??"—"),
          chosen?esc(probabilityText(chosen.predicted)+" / "+probabilityText(chosen.observed)):"—",
          esc(passed?"Validated · "+g.model:"Insufficient evidence"),
          chosen?.calibration?.length?disclosure("Calibration bins",table(["Predicted","Observed","Count"],chosen.calibration.map(b=>[
            esc(probabilityText(b.predicted)),esc(probabilityText(b.observed)),esc(b.count)]))):"—"];
      }));
      html+=table(["Marketplace","Observed tenure","Horizon","Train / validation","Coverage","Baseline Brier","Model Brier","Predicted / observed","Gate","Details"],metrics);
      if(!metrics.length)html+='<p>No observations suitable for survival evaluation.</p>';
      host.innerHTML=html;return;
    }
    const size=50,maxPage=Math.max(0,Math.ceil(rows.length/size)-1);
    page=Math.min(maxPage,Math.max(0,page));ctx.page=page;
    const shown=rows.slice(page*size,(page+1)*size);
    if(mode==="stock"){
      html+=title("Stock holding")+table(["Stock","Copies","Purchase age","Capital","Listings","Action"],shown.map(r=>[
        esc(r.title)+' <span class="muted">'+esc(r.sku)+'</span>',numeric(r.quantity,esc(r.quantity)),
        numeric(r.holding_age_days,esc(ageText(r.holding_age_days))+' <span class="muted">'+esc(ageSources[r.purchase_source]||r.purchase_source)+'</span>'),
        moneyCell(r.capital_cents,r.currency,r.estimated_cost?' <span class="muted">Estimated</span>':""),
        numeric(r.active_listings,esc(r.active_listings)),esc(ageingActions[r.action]||r.action)+' '+btn("Open stock","item",r.id)]));
    }else{
      html+=title("Active listings")+table(["Listing","Publication age","Observed tenure","7 days","30 days","90 days","Median time","Evidence / action"],shown.map(r=>{
        const p=r.prediction;
        return [esc(r.title)+' <span class="muted">'+esc(r.channel)+'</span> '+safeLink(r.url,"Open"),
          numeric(r.listing_age_days,esc(ageText(r.listing_age_days))),
          numeric(p.observed_age_days,esc(ageText(p.observed_age_days))+(p.observed_at?' · '+esc(dateOnly(p.observed_at)):"")),
          probabilityCell(p.probabilities?.["7"]),probabilityCell(p.probabilities?.["30"]),probabilityCell(p.probabilities?.["90"]),
          numeric(p.median_days,esc(p.median_days==null?"—":ageText(p.median_days))),
          esc(predictionStatus[p.status]||p.status)+(p.cohort?' · '+esc(p.cohort.replaceAll("_"," ")):"")+
          '<div>'+esc(ageingActions[r.action]||r.action)+(r.item_id?' '+btn("Open stock","item",r.item_id):"")+'</div>'];
      }));
    }
    html+='<div class="actions"><span>'+esc(rows.length?"Showing "+(page*size+1)+"–"+Math.min(rows.length,(page+1)*size)+" of "+rows.length:"No matching records")+'</span>'+
      (page>0?btn("Previous","age-page",page-1):"")+(page<maxPage?btn("Next","age-page",page+1):"")+'</div>';
    host.innerHTML=html;
  }
  const publicationStatus={draft:"Draft",ready:"Reviewed",scheduled:"Scheduled",completed:"Completed",cancelled:"Cancelled"};
  async function publicationPlans(){
    const t=open("Publication planner"),data=await api(prefix+"/publication/plans");
    show(t,table(["Stock","Mode","Status","Scheduled","Open"],data.plans.map(r=>[
      esc(r.stock_title+" · "+r.sku),esc(r.mode),esc(publicationStatus[r.status]||r.status),
      esc(r.scheduled_at?when(r.scheduled_at):"—"),btn("Open stock draft","publication-item",r.item_id)]))
      +disclosure("Unlisted physical stock ("+data.unlisted.length+")",table(["Stock","Category","Prepare"],data.unlisted.map(r=>[
        esc(r.title+" · "+r.sku),esc(r.category),btn("Prepare listing","publication-item",r.id)])),true)
      +disclosure("Completed / cancelled plans",table(["Stock","Result","Finished"],data.history.map(r=>[
        esc(r.stock_title||r.title),esc(publicationStatus[r.status]||r.status),esc(when(r.finished_at))])))
      +actions(btn("Publication timing","publication-timing")),{kind:"publication-plans"});
  }
  async function publicationDraft(id,relist=false){
    const t=open("Prepare listing"),data=await api(prefix+"/publication/"+(relist?"listings/":"items/")+encodeURIComponent(id));
    if(t!==token||!dialog.open)return;
    const d=data.draft,p=data.plan,q=data.quality,c=data.item.currency,old=data.original_listing_id;
    const existing=data.active_listings.find(l=>l.id===old)||data.active_listings[0];
    const mode=p?.mode||(old||existing?"relist":"publish"),original=p?.original_listing_id||old||existing?.id||"";
    const choices=[["","Select synced listing"],...data.listings.filter(l=>l.status==="active"&&l.id!==original&&!l.dashboard_removed).map(l=>[l.id,l.title+" · "+l.external_id])];
    const dateTime=value=>{if(!value)return "";const date=new Date(value);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);};
    const quality=title("Draft checks")+table(["Check","Result"],q.checks.map(r=>[esc(r.blocking?"Required":"Review"),esc(r.message)]))
      +(q.isbn_evidence.length?'<p>ISBN photo evidence: '+esc(q.isbn_evidence.join(", "))+'</p>':"")
      +(q.suggested_cover_id?'<p>Exposure/detail heuristic suggests photo '+esc(data.photos.findIndex(x=>x.id===q.suggested_cover_id)+1)+' as cover. Inspect product framing manually.</p>':"");
    const html=actions(btn("Publication planner","publication-plans")+btn("Stock photos","item",data.item.id))
      +'<p>'+esc(data.item.title+" · "+data.item.sku+" · "+mode)+'</p>'
      +(mode==="relist"?'<p class="muted">Original listing: '+esc(existing?.title||data.listings.find(l=>l.id===original)?.title||"Unknown")+
        '. Relisting can lose engagement. Review marketplace rules and alternatives. Remove the original yourself, publish the replacement, then sync and link the exact replacement to this stock.</p>':"")
      +form("publication-draft",field("Title","title",d.title||"","text",'maxlength="100"')
        +label("Description",'<textarea name="description" rows="5" maxlength="5000">'+esc(d.description||"")+'</textarea>')
        +grid(cashInput("Asking price ("+c+")","price_cents",d.price_cents)
        +field("Scheduled manual publication (local time)","scheduled_at",dateTime(d.scheduled_at),"datetime-local"))
        +'<p class="muted">Review condition, measurements, defects and photo order before marking ready.</p>'
        +checkbox("I reviewed the draft and photo set","reviewed",Boolean(p?.reviewed))
        +quality+title("Ordered listing photos")
        +'<div class="reseller-photo-grid listing-photo-library">'+data.photos.map((ph,i)=>'<figure class="listing-photo-card"><img src="'+attr(ph.url)+'" alt="'+attr(ph.label||"Photo")+'"><figcaption>'+esc((i===0?"Cover":"Photo "+(i+1))+(ph.id===q.suggested_cover_id?" · suggested":""))+'</figcaption></figure>').join("")+'</div>'
        +(data.photos.length?'<div class="actions"><a class="btn" href="'+attr(prefix+"/items/"+data.item.id+"/listing-photos.zip")+'">Download photos</a></div>':"")
        +actions(submit("Save local plan")+btn("Copy draft","publication-copy")+(p?btn("Cancel plan","publication-cancel",data.item.id):"")))
      +(p&&["ready","scheduled"].includes(p.status)?form("publication-complete",title("Record completed manual publication")
        +select("Synced replacement listing","listing_id",choices,"")+checkbox("I published manually and verified the physical stock linkage","confirm",false)
        +actions(submit("Confirm publication"))):"");
    show(t,html,{kind:"publication-draft",id:data.item.id,data,mode,original});
  }
  async function savePublication(node,ctx){
    const v=new FormData(node);
    const result=await post("/publication/items/"+ctx.id,{mode:ctx.mode,original_listing_id:ctx.original||null,
      title:get(v,"title"),description:get(v,"description"),price_cents:cents(v,"price_cents",true),
      scheduled_at:get(v,"scheduled_at")?new Date(get(v,"scheduled_at")).toISOString():null,
      photo_digest:ctx.data.quality.photo_digest,reviewed:checked(v,"reviewed"),revision:ctx.data.revision},"PUT");
    dirty.delete(node);await publicationDraft(ctx.id);flash("Local publication plan saved.");
  }
  const experimentKinds=[["price","Price reduction"],["cover","Cover photo"],["description","Description"],["relist","Relist vs retain"],["timing","Morning vs evening"],["bundle","Bundles vs individual books"]];
  async function experimentsHome(){
    const t=open("Selling experiments"),data=await api(prefix+"/experiments");
    show(t,'<p class="muted">Randomized matched stock assignments. Carry out edits manually, sync, then confirm the observed intervention. All assignments remain in the outcome report, including missing observations.</p>'
      +actions(btn("New experiment","experiment-new","",true)+btn("Model registry","model-registry"))
      +table(["Experiment","Protocol","Assigned groups","Deadline","Status",""],data.rows.map(r=>[
        esc(r.title),esc(r.kind),esc(r.assigned),esc(dateOnly(r.deadline)),esc(r.status),btn("Open experiment","experiment-open",r.id)])),{kind:"experiments"});
  }
  async function experimentNew(kind="price",draft=null){
    const t=open("New controlled experiment"),data=await api(prefix+"/experiments/candidates?kind="+encodeURIComponent(kind));
    show(t,form("experiment-new",grid(select("Protocol","kind",experimentKinds,kind)+field("Experiment name","title",draft?.title||"","text","required maxlength=150")
      +select("Outcome horizon","horizon_days",[[7,"7 days"],[30,"30 days"],[90,"90 days"]],draft?.horizon||30)+field("Publication timezone","timezone",draft?.timezone||(Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC"),"text","required"))
      +'<p class="muted">Select comparable confirmed single-copy stock. Choose an even number per category/currency/price band; bundle trials require multiples of four books. Assignment is permanent and randomized within matched blocks.</p>'
      +table(["Select","Stock","Comparable group","Asking price"],data.rows.map(r=>[
        '<label class="check"><input type="checkbox" name="item_ids" value="'+attr(r.id)+'" aria-label="'+attr(r.title)+'"></label>',esc(r.title+" · "+r.sku),esc(r.stratum),moneyCell(r.ask_cents,r.currency)]))
      +checkbox("Confirm random assignment and manual execution","confirm",false)+actions(submit("Create randomized experiment")+btn("Back","experiments-home"))),{kind:"experiment-new",protocol:kind});
    if(t===token&&draft)dirty.add(body.querySelector("form"));
  }
  function experimentEffect(data){
    const e=data.paired_effect;if(!e)return "";
    const status={awaiting_followup:"Awaiting the assignment deadline",stopped_early:"Stopped before deadline",incomplete_outcomes:"Incomplete paired outcomes",insufficient_pairs:"Insufficient randomized pairs",invalid_assignment_structure:"Invalid assignment structure",estimated:"Estimated",protocol_deviations:"Price deviations or unconfirmed assignments",invalid_price_contrast:"Invalid price contrast",insufficient_sales:"Insufficient observed sales"};
    const pct=v=>v==null?"—":(v*100).toFixed(1)+"%";
    let out=title("Randomized paired effect")+'<p>'+esc(status[e.status]||e.status)+' · '+esc(e.complete_pairs+"/"+e.pairs)+' complete pairs · minimum '+esc(e.minimum_pairs)+'</p>';
    if(e.status==="estimated")out+='<p>Sale-rate difference: '+esc((e.risk_difference*100).toFixed(1))+' percentage points · conservative 95% bounds '+esc(pct(e.confidence_bounds[0])+" to "+pct(e.confidence_bounds[1]))+' · exact paired randomization p = '+esc(e.randomization_p)+'</p>';
    out+='<p class="muted">Uses all randomized assignments with complete follow-up, including deviations. The finite-sample bounds assume independent randomized blocks; they do not establish an effect outside this trial.</p>';
    if(data.price_response){
      const p=data.price_response;
      out+=title("Asking-price response")+'<p>'+esc(status[p.status]||p.status)+' · '+esc(p.adherent+"/"+p.assigned)+' assignments with verified observed price adherence</p>';
      if(p.status==="estimated")out+='<p>Arc elasticity: '+esc(p.elasticity.toFixed(2))+' · conservative 95% bounds '+esc(p.confidence_bounds.map(v=>v.toFixed(2)).join(" to "))+' · relative asking-price contrast '+esc(pct(p.relative_price_change))+'</p>';
      out+='<p class="muted">This estimates sale probability for the assigned price reduction over the trial horizon, not paid-price elasticity or a general demand curve. Known content changes block the estimate; other unobserved changes and competing marketplace activity cannot be excluded.</p>';
      if(p.unobserved_fingerprints?.length)out+='<p class="muted">Missing content evidence: '+esc(p.unobserved_fingerprints.join(", "))+'</p>';
      if(data.recorded_proceeds?.length)out+=disclosure("Recorded gross order proceeds",'<p class="muted">Only captured completed single-item Vinted order records are matched. Active-at-deadline listings without an order count as no observed sale. Unknown proceeds are never replaced with the asking price. Gross order totals are not net revenue or profit.</p>'+table(["Currency","Arm","Completed orders","No sale observed","Unknown","Recorded gross","Mean / assigned"],data.recorded_proceeds.map(r=>[esc(r.currency),esc(r.arm),esc(r.completed_orders),esc(r.no_sale_observed),esc(r.unknown),moneyCell(r.gross_recorded_cents,r.currency),moneyCell(r.mean_per_assignment_cents,r.currency)])));
    }
    return out;
  }
  async function experimentOpen(id){
    const t=open("Experiment outcomes"),data=await api(prefix+"/experiments/"+encodeURIComponent(id));
    const rate=v=>v==null?"—":Math.round(v*1000)/10+"%";
    show(t,title(data.title)+summary([["Protocol",data.kind],["Status",data.status],["Deadline",dateOnly(data.deadline)]])
      +'<p class="muted">Sale outcome: all assigned stock represented by the recorded listing(s) observed sold by the assignment deadline. Unknown outcomes remain censored. Bundle composition is seller-confirmed, not independently verified. Engagement is measured around 24/72 hours after exact publication, or from the confirmed observed intervention. No causal claim is made from incomplete follow-up.</p>'
      +table(["Arm","Assigned","Confirmed","Sold","Known outcomes","Possible sale-rate range","Mean 24h views (n)","Mean 72h views (n)","Mean 24h favourites (n)","Mean 72h favourites (n)"],data.outcomes.map(r=>[
        esc(r.arm),esc(r.assigned),esc(r.confirmed),esc(r.sold),esc(r.known),esc(rate(r.rate_low)+" – "+rate(r.rate_high)),
        ...["views_24h","views_72h","favourites_24h","favourites_72h"].map(k=>esc((r.engagement[k].mean??"—")+" ("+r.engagement[k].n+")"))]))
      +'<p>Possible treatment minus control sale rate: '+esc(rate(data.risk_difference_bounds[0])+" to "+rate(data.risk_difference_bounds[1]))+'. These are missing-outcome bounds, not a confidence interval.</p>'
      +experimentEffect(data)+title("Assigned stock")+data.assignments.map(g=>disclosure(g.items.map(i=>i.title).join(" + ")+" · "+g.arm,
        '<p>'+esc(data.arms[g.arm==="treatment"?1:0])+' · '+esc(g.outcome===1?"Sold observed":g.outcome===0?"Not all sold":"Outcome unknown")+'</p>'
        +(data.kind==="price"?'<p>Assigned price: '+esc(showMoney(g.arm==="treatment"?Math.round(g.items[0].baseline.price_cents*.9):g.items[0].baseline.price_cents,g.items[0].currency))+'</p>':"")
        +(g.price_audit?'<p>Observed price audit: '+esc(g.price_audit.status==="adherent"?"Adherent":"Unverified / deviated")+' · '+esc(g.price_audit.checked_observations)+' checked observations</p>'+(g.price_audit.issues.length?'<p class="muted">'+esc(g.price_audit.issues.map(x=>x.replaceAll("_"," ")).join("; "))+'</p>':""):"")
        +(g.recorded_proceeds?'<p>Recorded gross proceeds: '+esc(g.recorded_proceeds.amount_cents==null?"Unknown":showMoney(g.recorded_proceeds.amount_cents,g.recorded_proceeds.currency))+'</p>':"")
        +(g.confirmation?'<p>Intervention confirmed '+esc(dateOnly(g.confirmation.at))+'</p>':
          data.status==="running"&&!data.matured?form("experiment-confirm",
            '<input type="hidden" name="assignment_id" value="'+attr(g.id)+'">'
            +(g.choices.length?g.choices.map(l=>'<label class="check"><input type="checkbox" name="listing_ids" value="'+attr(l.id)+'"> '+esc(l.title+" · "+l.external_id)+'</label>').join(""):'<p>Sync and link the assigned stock listing first.</p>')
            +checkbox("I completed the assigned action manually and verified the listing(s) and stock composition","confirm",false)+actions(submit("Confirm observed action"))):"")
        +actions(g.items.map(i=>btn("Stock details","item",i.id)).join("")))).join("")
      +actions(btn("Refresh outcomes","experiment-open",id)+btn("Back","experiments-home")
        +(data.status==="running"?btn(data.matured?"Finish experiment":"Stop early","experiment-finish",id):"")),{kind:"experiment",id});
  }
  async function modelRegistry(){
    const t=open("Local model registry"),data=await api(prefix+"/learning/models"),p=data.policy||{};
    show(t,'<p class="muted">Automatic training is opt-in. Activation requires a version with validated horizons and manual confirmation. Activating an older eligible version rolls back the fitted model; expired models suppress forecasts. Enabling registry mode without an active version suppresses on-demand forecasts.</p>'
      +form("model-policy",grid(select("Training history","days",[[90,"90 days"],[180,"180 days"],[365,"365 days"],[730,"730 days"]],p.days||365)
      +count("Retrain every (days)","interval_days",p.interval_days||7,30))+checkbox("Enable scheduled local retraining","enabled",p.enabled)
      +actions(submit("Save schedule")+btn("Train now","model-train")))
      +'<p>Active version: '+esc(p.active_id||"None")+' · Next scheduled run: '+esc(p.next_at||"Not scheduled")+'</p>'
      +table(["Fitted version","Training / validation","Gate","Action"],data.versions.map(v=>[
        esc(dateOnly(v.created_at))+" · "+esc(v.id.slice(0,8)),esc(v.train+" / "+v.validation),
        esc(v.expired?"Expired":v.eligible?"Validated horizons: "+v.groups.reduce((n,g)=>n+g.validated_horizons.length,0):"Insufficient evidence"),
        (v.id===p.active_id?"Active":v.eligible&&!v.expired&&p.monitoring?.[v.id]?.status!=="degraded"?btn("Activate / roll back","model-activate",v.id):"—")
        +disclosure("Validation metrics",table(["Cohort","Horizons","Validation"],v.groups.map(g=>[esc(g.channel+" / "+g.landmark),esc(g.validated_horizons.join(", ")||"None"),esc(g.validation)])))]))
      +title("Prospective model monitoring")+table(["Version","Status","Horizon","Known / eligible","Brier","Calibration gap"],Object.entries(p.monitoring||{}).flatMap(([id,health])=>health.groups.map(g=>[esc(id.slice(0,8)),esc(g.status),esc(g.horizon+" days"),esc(g.known+" / "+g.eligible),esc(g.metrics?.brier??"—"),esc(g.metrics?.calibration_gap??"—")])))
      +title("Training jobs")+table(["Created","Status","Error"],data.jobs.map(j=>[esc(dateOnly(j.created_at)),esc(j.status),esc(j.error||"—")]))
      +actions(btn("Refresh","model-registry")+btn("Disable active model","model-disable")+btn("Selling experiments","experiments-home")),{kind:"model-registry"});
  }
  async function crossPriorities(){
    const t=open("Cross-list priorities");
    show(t,form("cross-priorities",grid(select("Destination","channel",["vestiaire","depop","ebay","etsy","shopify","woocommerce","wix","bigcommerce","squarespace"],"vestiaire")
      +field("Currency","currency","EUR","text","required")+pct("Assumed selling fee (%)","fee_bps",0)+cashInput("Additional selling costs","fixed_cents",0)+cashInput("Minimum profit","minimum_profit_cents",0))
      +actions(submit("Calculate priorities"))+'<div data-cross-priorities role="status"></div>'),{kind:"cross-priorities"});
    await loadCrossPriorities(body.querySelector("form"));
  }
  async function loadCrossPriorities(node){
    const v=new FormData(node),host=node.querySelector("[data-cross-priorities]");
    host.textContent="Checking local stock…";
    const q=new URLSearchParams({channel:get(v,"channel"),currency:currency(v),fee_bps:cents(v,"fee_bps"),fixed_cents:cents(v,"fixed_cents"),minimum_profit_cents:cents(v,"minimum_profit_cents")});
    const data=await api(prefix+"/cross-list/priorities?"+q);
    if(!node.isConnected||JSON.stringify([...new FormData(node)])!==JSON.stringify([...v]))return;
    host.innerHTML='<p class="muted">Preparation priority using local stock, asking prices and your fee assumptions. Verify current fees, eligibility and demand on the destination. No sale probability is inferred.</p>'
      +table(["Stock","Status","Asking","Scenario profit","Photos","Review"],data.rows.map(row=>[
        esc(row.title)+" · "+esc(row.sku),esc(row.status),moneyCell(row.price_cents,row.currency),
        moneyCell(row.profit_cents,row.currency,row.estimated_cost?" (estimated cost)":""),esc(row.photo_count),
        esc(row.reasons.join("; "))+(row.status!=="excluded"?actions(btn("Open destinations","cross-priority-open",row.item_id)):"")]));
  }
  async function publicationTiming(){
    const t=open("Publication timing and early visibility");
    const tz=Intl.DateTimeFormat().resolvedOptions().timeZone||"UTC";
    show(t,form("publication-timing",grid(field("Timezone","timezone_name",tz,"text","required")+select("History","days",[[90,"90 days"],[180,"180 days"],[365,"365 days"],[730,"730 days"]],365)+field("Recorded marketplace category (optional)","category","","text"))+actions(submit("Evaluate history"))+'<div data-publication-timing role="status"></div>'),{kind:"publication-timing"});
    await loadPublicationTiming(body.querySelector("form"));
  }
  async function loadPublicationTiming(node){
    const v=new FormData(node),host=node.querySelector("[data-publication-timing]");
    host.textContent="Evaluating observed publication times…";
    let data;
    try{data=await api(prefix+"/publication/timing?"+new URLSearchParams(Object.fromEntries(v)));}
    catch(e){if(node.isConnected)host.textContent="Evaluation failed: "+e.message;return;}
    if(!node.isConnected||JSON.stringify([...new FormData(node)])!==JSON.stringify([...v]))return;
    host.innerHTML='<p class="muted">Uses exact publication dates and observations near 24 and 72 hours. Early sold, removed or sparsely observed listings may be absent. Timing associations are observational, not causal. Timezone: '+esc(data.timezone)+'.</p>'
      +'<p>Recorded categories: '+esc(data.category_values.join(" · ")||"None")+'</p>'
      +data.reports.map(r=>title(r.horizon_hours+"-hour views · "+r.sample+" listings")
        +'<p>'+esc(r.recommended_slot?"Historically supported window: "+r.recommended_slot:"No supported recommendation")+' · '+esc(r.train+" training / "+r.validation+" validation")+'</p>'
        +table(["Local time","Observations","Median views","Median favourites","Validation views"],r.groups.map(g=>[
          esc(g.slot+" · "+g.hours),esc(g.all.count),esc(g.all.median_views??"—"),esc(g.all.median_favourites??"—"),
          esc(g.validation.median_views??"—")]))).join("")
      +title("Recent low-visibility signals")+table(["Listing","Window","Observed views","Historical low threshold","Comparable count"],data.visibility_anomalies.map(r=>[
        btn("Review listing","publication-relist",r.listing_id),esc(r.horizon_hours+" h"),esc(r.views),esc(r.threshold),esc(r.comparable_count)]));
  }
  async function bookDiscovery(values={}){
    const t=open("Book bundles and editions");
    show(t,form("book-discovery",grid(field("Currency","currency",values.currency??"EUR","text",'maxlength="3" pattern="[A-Za-z]{3}" required')+cashInput("Maximum price per book","max_unit_cents",values.max_unit_cents??1000,true)
      +count("Minimum known listing age (days)","min_age_days",values.min_age_days??0,3650)
      +field("Maximum books per bundle","size",values.size??4,"number",'min="2" max="10" step="1" required')
      +pct("Bundle discount (%)","discount_bps",values.discount_bps??1000)
      +pct("Selling fee (%)","fee_bps",values.fee_bps??0)
      +cashInput("Packaging, shipping and fixed fees","fixed_cents",values.fixed_cents??0)
      +cashInput("Minimum profit","target_profit_cents",values.target_profit_cents??0))
      +checkbox("Include estimated acquisition costs","allow_estimates",values.allow_estimates)
      +actions(submit("Find bundles"))+'<div data-book-discovery-result></div>'),{kind:"book-discovery"});
    await findBookBundles(body.querySelector("form"));
  }
  async function findBookBundles(node){
    if(!node.reportValidity())return;
    const v=new FormData(node),values={currency:currency(v),max_unit_cents:cents(v,"max_unit_cents"),min_age_days:Number(v.get("min_age_days")||0),
      size:Number(v.get("size")),discount_bps:cents(v,"discount_bps"),fee_bps:cents(v,"fee_bps"),
      fixed_cents:cents(v,"fixed_cents"),target_profit_cents:cents(v,"target_profit_cents"),allow_estimates:checked(v,"allow_estimates")};
    const requestToken=token, data=await post("/books/discover",values);
    if(requestToken!==token||!node.isConnected)return;
    if(JSON.stringify([...new FormData(node)])!==JSON.stringify([...v]))return;
    context={kind:"book-discovery",values,data};
    node.querySelector("[data-book-discovery-result]").innerHTML=
      summary([["Confirmed book records",data.physical_books],["Unconfirmed stock records",data.unconfirmed_stock],
        ["Missing ISBN",data.missing_isbn],["Unknown listing age",data.missing_age],["Unknown cost",data.missing_cost],["Other currency",data.other_currency]])
      +title("Suggested bundles ("+data.candidate_count+")")
      +'<p class="muted">Alternatives may contain the same stock. Review available copies and pricing before publishing. A minimum age of zero includes books without a known publication date. Confirm unverified stock using the inventory editor.</p>'
      +(data.candidate_count>data.candidates.length?'<p>Showing the first 100 suggestions. Narrow the criteria for a smaller set.</p>':"")
      +table(["Books","Reason","Oldest known age","Offer","Profit","Review"],data.candidates.map((b,i)=>[
        b.items.map(r=>esc(r.title)).join("<br>"),b.reasons.map(r=>esc(r.field+": "+r.value)).join("<br>"),
        esc(b.oldest_age_days==null?"Unknown":b.oldest_age_days+" days"),moneyCell(b.offer_cents,b.currency),
        moneyCell(b.profit_cents,b.currency,b.items.some(r=>r.estimated)?' <span class="muted">Estimated</span>':""),btn("Review bundle","book-review",i)]))
      +disclosure("ISBN editions and copies ("+data.edition_groups.length+")",
        table(["ISBN","Available copies","Stock records"],data.edition_groups.map(g=>[
          esc(g.isbn),numeric(g.copies,esc(g.copies)),g.items.map(r=>esc(r.sku+" · "+r.title+" ("+r.available+")")).join("<br>")])));
  }
  async function bundleForm(proposal=null,values={}){
    const ids=selectedInventoryIds(),rows=proposal?proposal.items.map(i=>({...i,quantity:i.available,effective_ask_cents:i.ask_cents})):state.inventoryItems.filter(i=>ids.includes(i.id));
    if(!rows.length)throw Error("Select at least one item");
    const t=open("Bundle / offer calculator");
    show(t,form("bundle",table(["Item","Available","Quantity","Ask / unit"],rows.map(i=>[esc(i.title),esc(i.quantity),'<input name="qty" data-item="'+attr(i.id)+'" type="number" min="1" max="'+attr(i.quantity)+'" value="1" required>',esc(showMoney(i.effective_ask_cents,i.currency))]))
      +grid(pct("Bundle discount (%)","discount_bps",(values.discount_bps??Number(state.me?.workspace?.settings?.bundle_discount_bps??0)))+cashInput("Offer amount (optional)","offer_cents")+pct("Selling fee (%)","fee_bps",values.fee_bps??0)+cashInput("Packaging, shipping and fixed fees","fixed_cents",values.fixed_cents??0)+cashInput("Target profit","target_profit_cents",values.target_profit_cents??0))+actions(submit("Calculate")+(proposal?btn("Back to suggestions","book-discovery"):""))+'<div data-bundle-result></div>'),{kind:"bundle",values});
    await calcBundle(body.querySelector("form"));
  }
  async function calcBundle(node){
    if(!node.reportValidity())return;
    const v=new FormData(node),items=[...node.querySelectorAll('[name="qty"]')].map(e=>({id:e.dataset.item,quantity:Number(e.value)}));
    const data=await post("/bundle",{items,discount_bps:cents(v,"discount_bps"),offer_cents:cents(v,"offer_cents",true),fee_bps:cents(v,"fee_bps"),fixed_cents:cents(v,"fixed_cents"),target_profit_cents:cents(v,"target_profit_cents")});
    if(!node.isConnected||JSON.stringify([...new FormData(node)].filter(([k])=>!["bundle_title","bundle_description"].includes(k)))!==JSON.stringify([...v].filter(([k])=>!["bundle_title","bundle_description"].includes(k))))return;
    const c=data.currency;node.querySelector("[data-bundle-result]").innerHTML=summary([["Total asking price",showMoney(data.asking_cents,c)],["Stock costs",showMoney(data.cost_cents,c)],["Offer",showMoney(data.offer_cents,c)],["Estimated profit",showMoney(data.profit_cents,c)],["Break-even",showMoney(data.break_even_cents,c)],["Minimum acceptable offer",showMoney(data.minimum_offer_cents,c)]])
      +(data.items.some(i=>/^(default|estimated|average)/.test(String(i.cost_source||"")))?'<p class="muted">Some acquisition costs are estimates.</p>':"")
      +title("Manual listing preparation")
      +'<p class="muted">Check the books, conditions, photos and price. Copy the reviewed text into a manual marketplace draft. Stock and existing listings are unchanged.</p>'
      +field("Bundle title","bundle_title",data.items.map(i=>i.title).join(" / ").slice(0,100))
      +area("Description","bundle_description",data.items.map(i=>i.quantity+" × "+i.title).join("\n"))
      +actions(btn("Copy title and description","book-copy"));
    context={...context,quote:data};
  }
  async function openDuplicates(){
    await selectView("inventory");activateWorkspaceTab("inventory","checks");
    document.getElementById("reseller-duplicates").open=true;await scanDuplicates();
    document.getElementById("reseller-duplicates").scrollIntoView({block:"start"});
  }
  async function scanDuplicates(){
    const node=document.getElementById("reseller-duplicate-results");node.textContent="Scanning…";
    const data=await api(prefix+"/duplicates");const groups=data.groups||[];
    const render=rows=>table(["Evidence","Match","Stock / candidates"],rows.map(g=>[esc(g.reason),esc(g.match),g.items.map(i=>'<div class="duplicate-member">'+esc(i.title+" · "+(i.sku||i.status))+' '+btn("Open",i.status==="candidate"?"source":"item",i.id)+'</div>').join("")]));
    const physical=groups.filter(g=>g.type==="physical_review"),products=groups.filter(g=>g.type!=="physical_review");
    node.innerHTML=title("Possible duplicate stock ("+physical.length+")")+render(physical)+disclosure("Matching editions and models ("+products.length+")",render(products));
  }
  function financeParams(){
    const start=document.getElementById("finance-start"),end=document.getElementById("finance-end");
    if(!end.value)end.value=todayDate();
    if(!start.value){const d=new Date();d.setDate(d.getDate()-89);start.value=d.toISOString().slice(0,10);}
    return "?start="+encodeURIComponent(start.value)+"&end="+encodeURIComponent(end.value);
  }
  function financePeriodLabel(query){const p=new URLSearchParams(query);return p.get("start")+" to "+p.get("end");}
  function showFinancePeriod(message){document.getElementById("finance-period-status").textContent=message;}
  function financeDatesChanged(){
    const query=financeParams();
    if(financeLoadedQuery && query!==financeLoadedQuery)showFinancePeriod("Showing "+financePeriodLabel(financeLoadedQuery)+". Refresh to load "+financePeriodLabel(query)+". CSV exports the displayed period.");
    else if(financeLoadedQuery)showFinancePeriod("Showing "+financePeriodLabel(financeLoadedQuery)+".");
  }
  for(const id of ["finance-start","finance-end"])document.getElementById(id).addEventListener("change",financeDatesChanged);
  async function loadFinance(){
    const request=++financeSeq,epoch=resellerSessionEpoch,query=financeParams(),host=document.getElementById("finance-report");
    const group=host.querySelector("#finance-group")?.value||"category";
    const openSections = new Set([...host.querySelectorAll("details[open] > summary")].map(s=>s.textContent));
    host.setAttribute("aria-busy","true");
    const exportLink=document.getElementById("finance-export");
    if(!financeData){host.textContent="Loading…";exportLink.removeAttribute("href");exportLink.setAttribute("aria-disabled","true");}
    showFinancePeriod("Loading "+financePeriodLabel(query)+(financeLoadedQuery?" · displaying "+financePeriodLabel(financeLoadedQuery)+" until refreshed":"")+"…");
    try{
      const data=await api(prefix+"/finance"+query);if(request!==financeSeq||epoch!==resellerSessionEpoch)return;
      financeData=data; financeLoadedQuery=query;
      exportLink.href=prefix+"/finance.csv"+query;exportLink.removeAttribute("aria-disabled");
      renderFinance(group);
      if(financeParams()!==query)financeDatesChanged();else showFinancePeriod("Showing "+financePeriodLabel(query)+".");
      host.querySelectorAll("details > summary").forEach(s=>{if(openSections.has(s.textContent))s.parentElement.open=true;});
    }catch(err){
      if(request!==financeSeq||epoch!==resellerSessionEpoch)return;
      showFinancePeriod("Could not load "+financePeriodLabel(query)+". "+(financeLoadedQuery?"Showing previous report "+financePeriodLabel(financeLoadedQuery)+". CSV exports that report.":"No report is available. Refresh to retry."));
      if(!financeData)host.textContent="Report unavailable.";
      flash(err.message,true);
    }finally{if(request===financeSeq)host.removeAttribute("aria-busy");}
  }
  function renderFinance(group="category"){
    const d=financeData;if(!d)return;const host=document.getElementById("finance-report");
    host.innerHTML=d.totals.map(t=>'<div class="card reseller-finance-card">'+title(t.currency)+'<div class="finance-primary">'+summary([["Revenue",showMoney(t.revenue_cents,t.currency)],["Net profit (reviewed)",showMoney(t.profit_cents,t.currency)],["After overhead",showMoney(t.net_after_overhead_cents,t.currency)],["Orders needing cost review",Math.max(0,t.orders-t.complete)]])+'</div>'+disclosure("Order coverage & productivity",summary([["Completed orders",t.orders],["Reviewed / actual",t.complete+" / "+t.orders],["Profit / item",showMoney(t.profit_per_item_cents,t.currency)],["Profit / hour",showMoney(t.profit_per_hour_cents,t.currency)],["Median days to sell",t.median_days_to_sale??"—"]]))+'</div>').join("")
      +'<div class="card reseller-finance-card">'+title("Capital in unsold stock")+table(["Currency","Recorded investment","Estimated investment","Items without cost"],d.capital.map(r=>[esc(r.currency),moneyCell(r.known_cents,r.currency),moneyCell(r.estimated_cents,r.currency),numeric(r.unknown_items,esc(r.unknown_items))]))+'</div>'
      +'<div class="card reseller-finance-card">'+title("Profit breakdown")+select("Group by","finance_group",[["category","Category"],["brand","Brand"],["author","Author"],["publisher","Publisher"],["marketplace","Marketplace"]],group).replace('<select name="finance_group"','<select id="finance-group" name="finance_group"')+'<div id="finance-group-report"></div></div>'
      +'<div class="card reseller-finance-card">'+title("Cash movements & sourcing budgets")+table(["Month","Currency","In","Out","Net","Purchases","Budget"],d.months.map(r=>[esc(r.month),esc(r.currency),moneyCell(r.in_cents,r.currency),moneyCell(r.out_cents,r.currency),moneyCell(r.net_cents,r.currency),moneyCell(r.sourcing_cents,r.currency),moneyCell(r.budget_cents,r.currency)]))+'<p class="muted">Recorded order amounts and expense dates; payout timing may differ. '+esc(d.unknown_date_orders)+' closed orders lack an order date.</p></div>'
      +disclosure("Order-level profit and cost review",table(["Order","Date","Revenue","Acquisition","Other costs","Recorded margin","Actual profit",""],d.sales.map(r=>[esc(r.title),esc(r.date),moneyCell(r.revenue_cents,r.currency),moneyCell(r.acquisition_cents,r.currency,r.estimated?'<div class="sub">Estimated</div>':""),moneyCell(r.additional_cents,r.currency),moneyCell(r.known_margin_cents,r.currency),moneyCell(r.profit_cents,r.currency),btn("Review","sale",r.id)])))
      +((d.overlapping_acquisitions||[]).length?'<p class="muted">'+esc(d.overlapping_acquisitions.length)+' matched acquisition records were counted once in cash movements.</p>':"")
      +((d.unresolved_acquisitions||[]).length?'<p class="error">'+esc(d.unresolved_acquisitions.length)+' acquisition records need reconciliation. Cash totals may include duplicate payments.</p>':"")+disclosure("Recorded expenses",expenseTable(d.expenses,"EUR"))+disclosure("Cash movement detail",table(["Date","Type","Reference","Amount"],d.cash.map(r=>[esc(r.date),esc(r.kind),esc(r.title)+(r.date_source?'<div class="sub">'+esc(r.date_source)+'</div>':""),moneyCell(r.amount_cents,r.currency)])));
    renderFinanceGroup(group);
    host.querySelector("#finance-group").onchange=e=>renderFinanceGroup(e.target.value);
  }
  function renderFinanceGroup(group){
    const rows=financeData?.groups[group]||[];
    document.getElementById("finance-group-report").innerHTML=table(["Group","Currency","Orders","Cost reviewed","Profit","Per item","Per hour","Days to sell"],rows.map(r=>[esc(r.label),esc(r.currency),numeric(r.orders,esc(r.orders)),numeric(r.complete,esc(r.complete+"/"+r.orders)),moneyCell(r.profit_cents,r.currency),moneyCell(r.profit_per_item_cents,r.currency),moneyCell(r.profit_per_hour_cents,r.currency),numeric(r.median_days_to_sale,esc(r.median_days_to_sale??"—"))]));
  }
  function budgetForm(){
    const t=open("Sourcing budget");show(t,form("budget",grid(field("Month","month",todayDate().slice(0,7),"month","required")+field("Currency","currency","EUR","text",'maxlength="3" required')+cashInput("Monthly sourcing budget","amount_cents",null,true))+actions(submit("Save budget"))),{kind:"budget"});
  }
  document.addEventListener("click",async e=>{
    const button=e.target.closest("[data-reseller-action]");if(!button)return;
    const a=button.dataset.resellerAction,id=button.dataset.id,ctx=context;
    e.preventDefault();
    if(pendingAction)return;
    if(a.startsWith("library-")){await libraryAction(a,id,ctx);return;}
    if(a.startsWith("photo-index-")){await photoIndexAction(a,ctx);return;}
    const inPlace=["add-comparable","remove-comparable","add-task","remove-task","book-copy","age-page","purchase-estimate","purchase-apply-price","publication-copy"].includes(a);
    if(inPlace){const owner=button.closest("form");if(owner&&!["book-copy","age-page"].includes(a))dirty.add(owner);}
    else if(dialog.open&&dirty.size&&!window.confirm("Discard unsaved changes?"))return;
    button.disabled=true;
    try{
      if(a==="close")close();
      else if(a==="sources"){close();await selectView("sourcing",{tab:"shortlist"});}
      else if(a==="new-source")newSource();
      else if(a==="source")await openSource(id);
      else if(a==="publication-plans")await publicationPlans();
      else if(a==="publication-item")await publicationDraft(id);
      else if(a==="publication-relist")await publicationDraft(id,true);
      else if(a==="publication-timing")await publicationTiming();
      else if(a==="experiments-home")await experimentsHome();
      else if(a==="experiment-new")await experimentNew();
      else if(a==="experiment-open")await experimentOpen(id);
      else if(a==="experiment-finish"){if(!window.confirm("Finish this experiment without changing marketplace listings?"))return;await post("/experiments/"+id+"/finish",{});await experimentOpen(id);}
      else if(a==="model-registry")await modelRegistry();
      else if(a==="model-train"){const v=new FormData(body.querySelector('[data-reseller-form="model-policy"]'));await post("/learning/train",{days:Number(get(v,"days"))});await modelRegistry();}
      else if(a==="model-activate"||a==="model-disable"){if(!window.confirm(a==="model-disable"?"Disable the active forecasting model?":"Activate this fitted model version?"))return;await post("/learning/activate",{version_id:a==="model-disable"?null:id,confirm:true});await modelRegistry();}
      else if(a==="cross-priorities")await crossPriorities();
      else if(a==="cross-priority-open"){close();await openCrossList(id);}
      else if(a==="publication-copy"){const v=new FormData(button.closest("form"));const value=get(v,"title")+"\n\n"+get(v,"description");try{await navigator.clipboard.writeText(value);}catch{const el=document.createElement("textarea");el.value=value;el.className="clipboard-copy-buffer";dialog.append(el);try{el.select();if(!document.execCommand("copy"))throw Error("Select the draft text manually.");}finally{el.remove();}}flash("Draft copied.");}
      else if(a==="publication-cancel"){if(!window.confirm("Cancel this local publication plan?"))return;await post("/publication/items/"+ctx.id+"/cancel",{confirm:true,revision:ctx.data.revision});await publicationPlans();}
      else if(a==="purchase-plan")await purchasePlanner();
      else if(a==="purchase-drops")await priceDrops();
      else if(a==="purchase-estimate")await estimatePurchase(button.closest("form"),ctx);
      else if(a==="purchase-apply-price"){const node=button.closest("form");if(node){node.elements.sale_cents.value=(Number(id)/100).toFixed(2);node.elements.sale_cents.dispatchEvent(new Event("input",{bubbles:true}));}}
      else if(a==="assess")await assess(id);
      else if(a==="purchase")await purchase(id);
      else if(a==="purchase-links")await purchaseLinks(id);
      else if(a==="catalog"){close();await selectView("sourcing",{tab:"models"});}
      else if(a==="new-catalog")catalogForm();
      else if(a==="catalog-entry")catalogForm(catalogData.catalog.find(r=>r.id===id));
      else if(a==="catalog-observed")catalogForm(catalogData.observed[Number(id)]);
      else if(a==="item")await itemTools(id);
      else if(a==="photo-batch")await photoBatch();
      else if(a==="sale")await saleTools(id);
      else if(a==="bundle")await bundleForm();
      else if(a==="stock-ageing")await stockAgeing(id?.replace(/^ageing-/,"")||"stock");
      else if(a==="age-page"){const node=button.closest("form");if(node)renderAgeing(node,Number(id));}
      else if(a==="book-discovery")await bookDiscovery(ctx?.values||{});
      else if(a==="book-review"){const proposal=ctx?.data?.candidates?.[Number(id)];if(!proposal)throw Error("Suggestion expired");await bundleForm(proposal,ctx.values);}
      else if(a==="book-copy"){const node=button.closest("form");if(!ctx?.quote||!node)throw Error("Calculate the current bundle first");const v=new FormData(node);const value=get(v,"bundle_title")+"\n\n"+get(v,"bundle_description")+"\n\nOffer: "+showMoney(ctx.quote.offer_cents,ctx.quote.currency);let copied=false;
        if(navigator.clipboard?.writeText){try{await navigator.clipboard.writeText(value);copied=true;}catch{}}
        if(!copied){const input=document.createElement("textarea");input.value=value;input.readOnly=true;input.className="clipboard-copy-buffer";dialog.appendChild(input);try{input.focus();input.select();copied=document.execCommand("copy");}finally{input.remove();button.focus();}}
        if(!copied)throw Error("Copy failed. Select the prepared title and description manually.");flash("Bundle text copied.");}
      else if(a==="finance")await loadFinance();
      else if(a==="budget")budgetForm();
      else if(a==="duplicates")await scanDuplicates();
      else if(a==="match-stock")await selectView("reconcile");
      else if(a==="expense")await expenseForm();
      else if(a==="expense-item"||a==="expense-sale")await expenseForm(a.split("-")[1],id,null,{kind:a.split("-")[1],id});
      else if(a==="edit-expense"){const entry=(ctx?.data?.expenses||financeData?.expenses||[]).find(r=>r.id===id);if(!entry)throw Error("Expense not found");await expenseForm(entry.scope,entry.subject_id,entry,ctx?.id?{kind:ctx.kind,id:ctx.id}:null);}
      else if(a==="add-comparable")document.getElementById("source-comparables").insertAdjacentHTML("beforeend",comparableRow());
      else if(a==="remove-comparable")button.closest(".comparable-row").remove();
      else if(a==="add-task")document.getElementById("repair-tasks").insertAdjacentHTML("beforeend",taskRow());
      else if(a==="remove-task")button.closest(".repair-task").remove();
      else if(a.startsWith("delete-")&&window.confirm("Delete this record?")){
        await del(id);
        if(a==="delete-source"){close();await selectView("sourcing",{tab:"shortlist"});}else if(a==="delete-catalog"){close();await selectView("sourcing",{tab:"models"});}else if(ctx?.id)await returnParent({kind:ctx.kind,id:ctx.id});else await loadFinance();
      }
    }catch(err){setError(err);}finally{button.disabled=false;}
  });
  document.addEventListener("input",e=>{const node=e.target.closest("[data-reseller-form]");if(node?.dataset.resellerForm==="stock-ageing"){renderAgeing(node);return;}if(node?.dataset.resellerForm==="purchase-plan"){node.querySelector("[data-purchase-plan]")?.replaceChildren();return;}if(node?.dataset.resellerForm==="publication-draft"&&e.target.name!=="reviewed"){node.elements.reviewed.checked=false;}if(node?.dataset.resellerForm==="book-discovery"){node.querySelector("[data-book-discovery-result]")?.replaceChildren();if(context?.kind==="book-discovery")context.data=null;}if(node?.dataset.resellerForm==="bundle"&&!["bundle_title","bundle_description"].includes(e.target.name)){node.querySelector("[data-bundle-result]")?.replaceChildren();if(context?.kind==="bundle")context.quote=null;}if(node&&!["bundle","book-discovery","stock-ageing","purchase-plan","cross-priorities","publication-timing","publication-complete","purchase-search","purchase-link"].includes(node.dataset.resellerForm))dirty.add(node);if(node?.dataset.resellerForm==="source"){node.querySelector("[data-purchase-estimate]")?.replaceChildren();scheduleDeal(node);}});
  document.addEventListener("change",e=>{const node=e.target.closest("[data-reseller-form]");if(node?.dataset.resellerForm==="experiment-new"&&e.target.name==="kind"){const v=new FormData(node),kind=e.target.value;if(v.getAll("item_ids").length&&!window.confirm("Change protocol and clear selected stock?")){e.target.value=context.protocol;return;}experimentNew(kind,{title:get(v,"title"),horizon:Number(get(v,"horizon_days")),timezone:get(v,"timezone")}).catch(setError);return;}if(node?.dataset.resellerForm==="stock-ageing"){renderAgeing(node);return;}if(node&&!["bundle","book-discovery","stock-ageing","purchase-plan","cross-priorities","publication-timing","publication-complete","purchase-search","purchase-link"].includes(node.dataset.resellerForm))dirty.add(node);});
  document.addEventListener("submit",async e=>{
    const node=e.target,kind=node.dataset.resellerForm;if(!kind)return;
    e.preventDefault();if(pendingAction)return;const ctx=context;const otherDirty=[...dirty].filter(other=>other!==node);const preserveItemDrafts=ctx?.kind==="item"&&["restoration","photo","library-upload","library-edit","library-reference"].includes(kind);if(otherDirty.length&&!preserveItemDrafts&&!window.confirm("Saving this form will reload the dialog. Discard the other unsaved changes?"))return;const v=new FormData(node),button=node.querySelector('button[type="submit"]');button.disabled=true;error.textContent="";
    const action={};pendingAction=action;dialogBusy(true);
    try{
      if(kind==="source"){
        const payload=sourcePayload(node,ctx);
        const result=await post("/sourcing"+(ctx.source.id?"/"+ctx.source.id:""),payload,ctx.source.id?"PUT":"POST");
        await openSource(result.id);
      }else if(kind==="purchase"){
        if(!window.confirm("Record the purchase and create a physical stock item?"))return;
        const result=await post("/sourcing/"+ctx.id+"/purchase",{sku:get(v,"sku"),purchase_cents:cents(v,"purchase_cents"),purchase_shipping_cents:cents(v,"purchase_shipping_cents"),buyer_protection_cents:cents(v,"buyer_protection_cents"),date:get(v,"date"),location:get(v,"location"),record_cash:checked(v,"record_cash")});
        await itemTools(result.inventory_id);if(state.view==="inventory")await inventory();
      }else if(kind==="purchase-search"){
        await purchaseLinks(ctx.id,get(v,"purchase_query"));return;
      }else if(kind==="purchase-link"){
        if(!window.confirm("Link this purchase to the recorded acquisition?"))return;
        await post("/sourcing/"+ctx.id+"/purchase-links",{sale_id:get(v,"sale_id"),confirm:true},"PUT");
        await purchaseLinks(ctx.id);
      }else if(kind==="catalog"){
        await post("/catalog"+(ctx.entry.id?"/"+ctx.entry.id:""),{brand:get(v,"brand"),model:get(v,"model"),material:get(v,"material"),currency:currency(v),max_buy_cents:cents(v,"max_buy_cents",true),resale_low_cents:cents(v,"resale_low_cents",true),resale_high_cents:cents(v,"resale_high_cents",true),difficulty:get(v,"difficulty"),wishlist:checked(v,"wishlist"),authentication:get(v,"authentication"),techniques:get(v,"techniques"),notes:get(v,"notes"),reference_url:get(v,"reference_url")},ctx.entry.id?"PUT":"POST");close();await selectView("sourcing",{tab:"models"});
      }else if(kind==="restoration"){
        await post("/items/"+ctx.id+"/restoration",{stage:get(v,"stage"),authenticity:get(v,"authenticity"),inspection:get(v,"inspection"),authentication_notes:get(v,"authentication_notes"),target_price_cents:cents(v,"target_price_cents",true),planned_cost_cents:cents(v,"planned_cost_cents",true),tasks:repairTasks(node)},"PUT");dirty.delete(node);await itemTools(ctx.id,{preserveDrafts:otherDirty});if(state.view==="inventory")await inventory();
      }else if(kind==="photo"){
        await api(prefix+"/items/"+ctx.id+"/photos",{method:"POST",body:v});dirty.delete(node);node.reset();await itemTools(ctx.id,{preserveDrafts:otherDirty});
      }else if(kind==="photo-batch"){
        if(!ctx.preview){
          const data=await api(prefix+"/photo-import/preview",{method:"POST",body:v});
          if(pendingAction!==action||context!==ctx)return;
          ctx.preview=data;renderPhotoBatch(node,ctx,data);dirty.add(node);
          return;
        }
        const items=ctx.preview.files.map(file=>{
          const individual=node.querySelector('[data-photo-file="'+file.index+'"]');
          const group=node.querySelector('[data-photo-group="'+individual.dataset.group+'"]');
          const value=individual.value||group.value;
          if(!value)throw Error("Assign or skip every photo before importing.");
          return value==="__skip__"?null:value;
        });
        if(!items.some(Boolean))throw Error("Assign at least one photo.");
        if(!window.confirm("Import "+items.filter(Boolean).length+" photos into the selected stock items?"))return;
        v.set("assignment",JSON.stringify({digest:ctx.preview.digest,items}));
        const result=await api(prefix+"/photo-import/apply",{method:"POST",body:v});
        if(pendingAction!==action||context!==ctx)return;
        close();flash(result.added+" photos added to "+result.items+" stock items · "+result.duplicates+" duplicates skipped · "+result.skipped+" unassigned skipped");
        return;
      }else if(kind==="library-upload"){
        const result=await api(prefix+"/items/"+ctx.id+"/listing-photos",{method:"POST",body:v});
        dirty.delete(node);node.reset();await itemTools(ctx.id,{preserveDrafts:otherDirty});
        flash(result.added+" photos added · "+result.duplicates+" duplicates skipped");
      }else if(kind==="library-reference"){
        const base="/items/"+encodeURIComponent(ctx.id)+"/photos/"+encodeURIComponent(get(v,"photo_id"));
        await post(base+"/reference",{sha256:get(v,"sha256"),brand:get(v,"brand"),model:get(v,"model"),defect:get(v,"defect"),reviewed_at:get(v,"reviewed_at")||null,confirm:checked(v,"confirm")},"PUT");
        dirty.delete(node);
        const data=await api(prefix+base+"/recognition");
        if(pendingAction===action&&context===ctx)showRecognition(data);
      }else if(kind==="library-edit"){
        const photo=(ctx.data.listing_photos||[]).find(p=>p.id===get(v,"photo_id"));
        if(!photo)throw Error("Select a photo");
        const crop=checked(v,"crop_enabled")?["crop_x","crop_y","crop_w","crop_h"].map(key=>Number(v.get(key))):null;
        await post("/items/"+ctx.id+"/listing-photos/"+photo.id+"/edit",{rotation:Number(v.get("rotation")),crop,sha256:photo.sha256},"PUT");
        dirty.delete(node);await itemTools(ctx.id,{preserveDrafts:otherDirty});
      }else if(kind==="expense"){
        const scope=get(v,"scope"),payload={scope,subject_id:scope==="overhead"?null:get(v,"subject_id")||null,category:scope==="acquisition"?"acquisition":get(v,"category"),amount_cents:cents(v,"amount_cents"),currency:currency(v),date:get(v,"date"),units:scope==="item"?Number(v.get("units")||1):1,minutes:Number(v.get("minutes")||0),note:get(v,"note")};
        await post("/expenses"+(ctx.entry?"/"+ctx.entry.id:""),payload,ctx.entry?"PUT":"POST");await returnParent(ctx.parent);
      }else if(kind==="sale-review"){
        await post("/sales/"+ctx.id+"/review",{complete:checked(v,"complete"),revenue_cents:cents(v,"revenue_cents",true),settlement_date:get(v,"settlement_date")||null},"PUT");await saleTools(ctx.id);if(state.view==="finance"&&workspaceTabState.finance==="overview")await loadFinance();
      }else if(kind==="bundle")await calcBundle(node);
      else if(kind==="book-discovery")await findBookBundles(node);
      else if(kind==="stock-ageing")await loadAgeing(node);
      else if(kind==="purchase-plan")await runPurchasePlan(node);
      else if(kind==="publication-draft"){await savePublication(node,ctx);return;}
      else if(kind==="publication-complete"){if(dirty.has(body.querySelector('[data-reseller-form="publication-draft"]')))throw Error("Save or discard the edited draft before recording publication");if(!get(v,"listing_id")||!checked(v,"confirm"))throw Error("Select and confirm the synced replacement listing");await post("/publication/items/"+ctx.id+"/complete",{listing_id:get(v,"listing_id"),revision:ctx.data.revision,confirm:true});await publicationPlans();}
      else if(kind==="publication-timing")await loadPublicationTiming(node);
      else if(kind==="cross-priorities")await loadCrossPriorities(node);
      else if(kind==="experiment-new"){const data=await post("/experiments",{kind:get(v,"kind"),title:get(v,"title"),item_ids:v.getAll("item_ids"),horizon_days:Number(get(v,"horizon_days")),timezone:get(v,"timezone"),confirm:checked(v,"confirm")});dirty.delete(node);await experimentOpen(data.id);}
      else if(kind==="experiment-confirm"){await post("/experiments/"+ctx.id+"/assignments/"+get(v,"assignment_id")+"/confirm",{listing_ids:v.getAll("listing_ids"),confirm:checked(v,"confirm")});dirty.delete(node);await experimentOpen(ctx.id);}
      else if(kind==="model-policy"){await post("/learning/policy",{days:Number(get(v,"days")),interval_days:Number(get(v,"interval_days")),enabled:checked(v,"enabled")},"PUT");dirty.delete(node);await modelRegistry();}
      else if(kind==="budget"){await post("/budgets",{month:get(v,"month"),currency:currency(v),amount_cents:cents(v,"amount_cents")});close();await loadFinance();}
      if(!["bundle","book-discovery","stock-ageing","purchase-plan","cross-priorities","publication-timing"].includes(kind))flash("Saved.");
    }catch(err){if(pendingAction===action)setError(err);}finally{if(pendingAction===action){pendingAction=null;dialogBusy(false);}button.disabled=false;}
  });
  return {resetSession,loadFinance,openSource,openDuplicates,openPublication:publicationDraft,loadSourcing:tab=>tab==="models"?catalog():sourceList(),analyticsLoaded:()=>reportLoaded,markAnalyticsLoaded:()=>{reportLoaded=true;}};
})();
