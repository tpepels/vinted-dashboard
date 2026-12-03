/* Category views, named layouts and narrow inline stock edits.
 * Workspace/user layouts sync to the server; browser storage is an offline fallback.
 */
globalThis.CategoryTables = (() => {
  "use strict";
  const config = {
    sales: {host:"#sales-table", filters:["sales-direction","sales-state","sales-channel","sales-search"], pinned:3},
    inventory: {host:"#inventory-table", filters:["inventory-q","inventory-status","inventory-cost"], pinned:2},
    listing: {host:"#listings-table", filters:["listing-search","listing-channel","listing-status","listing-interest","listing-duplicate","listing-price-min","listing-price-max","listing-sort"], pinned:1},
    favourite: {host:"#favourites-table", filters:["favourite-search","favourite-status","favourite-sort"], pinned:1},
  };
  const labels = {
    author:"Author", isbn:"ISBN", publisher:"Publisher", edition:"Edition", language:"Language",
    binding:"Binding", subtitle:"Subtitle", publish_date:"Publish date", publication_year:"Publication year",
    pages:"Pages", brand:"Brand", model:"Model", material:"Material", colour:"Colour", measurements:"Measurements",
    hardware:"Hardware", serial_number:"Serial / date code", authenticity_status:"Authentication notes",
    size:"Size", barcode:"Barcode", condition:"Condition",
    restoration_stage:"Restoration",repair_cost_cents:"Repair cost",target_price_cents:"Target price",expected_profit_cents:"Expected profit",actual_investment_cents:"Investment",acquisition_cents:"Acquisition",
  };
  const fields = {
    book:["author","isbn","publisher","edition","language","binding","subtitle","publish_date","publication_year","pages"],
    bag:["brand","model","material","colour","measurements","hardware","serial_number","authenticity_status"],
    clothing:["brand","size","material","colour","measurements"],
  };
  const initialVisible = {
    book:["author","isbn","edition"],
    bag:["brand","model","condition"],
    clothing:["brand","size","material","colour"],
  };
  const sessions = new Map(), boundHosts = new WeakSet();
  const byId = id => document.getElementById(id);
  const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : {};
  function preferencesKey(kind, identity) {
    return "reseller:category-tables:v1:" + encodeURIComponent(identity) + ":" + kind;
  }
  function read(key) {
    try { return object(JSON.parse(localStorage.getItem(key) || "{}")); } catch (_) { return {}; }
  }
  function queueSave(runtime) {
    clearTimeout(runtime.saveTimer);runtime.saveTimer=null;
    const value=runtime.queuedValue;runtime.queuedValue=null;
    if(!value)return runtime.pendingSave || Promise.resolve();
    const epoch=typeof resellerSessionEpoch==="number"?resellerSessionEpoch:null;
    runtime.pendingSave=(runtime.pendingSave||Promise.resolve()).catch(()=>{}).then(()=>{
      if(typeof resellerSessionEpoch==="number"&&resellerSessionEpoch!==epoch)return;
      return api("/api/app/reseller/table-preferences/"+runtime.kind,{method:"PUT",body:JSON.stringify(value)});
    });
    runtime.pendingSave.catch(e=>{if(typeof flash==="function")flash("Could not sync table view: "+e.message,true);});
    return runtime.pendingSave;
  }
  function write(runtime) {
    try { localStorage.setItem(runtime.key, JSON.stringify(runtime.preferences)); } catch (_) {}
    if(!runtime.me?.user?.id||!runtime.me?.workspace?.id||typeof api!=="function")return;
    const value=JSON.parse(JSON.stringify(runtime.preferences));
    const settings=runtime.me.workspace.settings ||= {};
    const all=settings.reseller_table_preferences ||= {};
    (all[runtime.me.user.id] ||= {})[runtime.kind]=value;
    runtime.queuedValue=value;
    clearTimeout(runtime.saveTimer);
    runtime.saveTimer=setTimeout(()=>queueSave(runtime),250);
  }
  async function changeCustomField(runtime, old, replacement) {
    const verb=replacement?"Rename":"Remove";
    if(!window.confirm(verb+" custom field '"+old+"' across all stock and saved views?"+(replacement?"":" Its stored values will be deleted.")))return;
    try {
      await Promise.all([...sessions.values()].map(queueSave));
      const data=await api("/api/app/reseller/custom-fields/change",{method:"POST",
        body:JSON.stringify({name:old,replacement,confirm:true})});
      const settings=runtime.me.workspace.settings ||= {};
      const all=settings.reseller_table_preferences ||= {};
      all[runtime.me.user.id]=data.preferences;
      const identity=String(runtime.me.workspace.id)+":"+String(runtime.me.user.id);
      for(const kind of Object.keys(config)){
        const key=preferencesKey(kind,identity);
        try{
          if(data.preferences[kind])localStorage.setItem(key,JSON.stringify(data.preferences[kind]));
          else localStorage.removeItem(key);
        }catch(_){}
      }
      resetSession();
      runtime.rerender();
      if(typeof flash==="function")flash(verb+"d field on "+data.updated_items+" stock item(s).");
    } catch(error){if(typeof flash==="function")flash(error.message,true);}
  }
  function setFilterValue(id,value) {
    const field = byId(id);
    if (!field) return;
    if (["listing-sort","favourite-sort"].includes(id) && typeof value === "string" &&
        /^column:[^:]+:(asc|desc)$/.test(value) && !Array.from(field.options).some(option => option.value === value)) {
      const option = node("option","Saved column sort");
      option.value = value;
      option.dataset.columnSort = "";
      field.append(option);
    }
    field.value = value;
  }
  function currentCategory(runtime) { return runtime.select.value; }
  function currentLayout(runtime) {
    const category = currentCategory(runtime);
    const layouts = object(runtime.preferences.layouts);
    runtime.preferences.layouts = layouts;
    return object(layouts[category || "all"]);
  }
  function setLayout(runtime, layout) {
    runtime.preferences.layouts = {...object(runtime.preferences.layouts), [currentCategory(runtime) || "all"]:layout};
    write(runtime);
  }
  function category(kind, me, rerender) {
    const select = byId(kind + "-category");
    const host = document.querySelector(config[kind].host);
    if (!select || !host) return "";
    const identity = String(me?.workspace?.id || "") + ":" + String(me?.user?.id || "");
    const key = preferencesKey(kind, identity);
    let runtime = sessions.get(kind);
    if (!runtime || runtime.key !== key || runtime.select !== select) {
      const prefs = JSON.parse(JSON.stringify(me?.workspace?.settings?.reseller_table_preferences?.[me?.user?.id]?.[kind] || read(key)));
      if (select.options.length === 1) {
        const source = byId("item-category");
        if (source) for (const option of source.options) select.append(option.cloneNode(true));
      }
      select.value = String(prefs.category || "");
      if (!Array.from(select.options).some(option => option.value === select.value)) select.value = "";
      runtime = {kind,key,select,host,me,preferences:prefs,rerender,definitions:[],callbacks:{}};
      sessions.set(kind,runtime);
      const saved = object(prefs.views)[prefs.activeView];
      if (saved && saved.category === select.value) {
        for (const [id,value] of Object.entries(object(saved.filters))) {
          if (config[kind].filters.includes(id)) setFilterValue(id,value);
        }
      }
      select.onchange = () => {
        runtime.preferences.category = select.value;
        runtime.preferences.activeView = "";
        write(runtime);
        runtime.rerender();
      };
    }
    runtime.me=me;runtime.rerender = rerender;
    mountControls(runtime);
    return select.value;
  }
  function resetCategory(kind) {
    const runtime = sessions.get(kind);
    if (!runtime) return;
    runtime.select.value = "";
    runtime.preferences.category = "";
    runtime.preferences.activeView = "";
    write(runtime);
  }
  function valueOf(row, key) {
    const attrs = object(row.attributes || row.table_attributes || row.metadata);
    if (key.startsWith("custom:")) {
      const custom=object(attrs.custom_fields), name=key.slice(7);
      return Object.hasOwn(custom,name) ? custom[name] ?? "" : "";
    }
    if (Object.hasOwn(object(row.reseller_fields), key)) {
      const value=row.reseller_fields[key];
      if(value==null)return "";
      if(key.endsWith("_cents"))return new Intl.NumberFormat(undefined,{style:"currency",currency:row.currency||"EUR"}).format(value/100);
      return value;
    }
    if (key === "colour") return attrs.colour || attrs.color || "";
    if (key === "condition") return row.condition || attrs.condition || "";
    if (key === "location" || key === "title") return row[key] || "";
    return attrs[key] ?? "";
  }
  function customFields(rows, saved) {
    const names = new Set((Array.isArray(saved) ? saved : []).filter(v => typeof v === "string" && v.length <= 48));
    for (const row of rows) {
      const attrs = object(row.attributes || row.table_attributes || row.metadata);
      for (const name of Object.keys(object(attrs.custom_fields))) if (name.length <= 48) names.add(name);
    }
    return [...names].sort((a,b) => a.localeCompare(b)).slice(0,50);
  }
  function resolveLayout(definitions, layout) {
    const byKey = new Map(definitions.map(d => [d.key,d]));
    const pinned = definitions.filter(d => d.pinned);
    const rest = [];
    for (const key of Array.isArray(layout.order) ? layout.order : []) {
      const d = byKey.get(key);
      if (d && !d.pinned && !rest.includes(d)) rest.push(d);
    }
    for (const d of definitions) if (!d.pinned && !rest.includes(d)) rest.push(d);
    const hidden = new Set(Array.isArray(layout.hidden) ? layout.hidden : []);
    const shown = new Set(Array.isArray(layout.shown) ? layout.shown : []);
    return [...pinned,...rest].map(d => ({
      ...d, visible:d.required || (!hidden.has(d.key) && (shown.has(d.key) || d.defaultVisible))
    }));
  }
  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }
  function button(text, fn, disabled=false) {
    const b = node("button",text,"btn"); b.type="button"; b.disabled=disabled;
    b.addEventListener("click",fn); return b;
  }
  function setVisible(runtime, column, visible) {
    const layout = currentLayout(runtime);
    const hidden = new Set(Array.isArray(layout.hidden) ? layout.hidden : []);
    const shown = new Set(Array.isArray(layout.shown) ? layout.shown : []);
    if (visible) { hidden.delete(column); shown.add(column); }
    else { shown.delete(column); hidden.add(column); }
    setLayout(runtime,{...layout,hidden:[...hidden],shown:[...shown]});
    runtime.rerender();
  }
  function reorder(runtime, column, direction) {
    const layout = currentLayout(runtime);
    const movable = resolveLayout(runtime.definitions,layout).filter(d => !d.pinned);
    const i = movable.findIndex(d => d.key === column), j = i + direction;
    if (i < 0 || j < 0 || j >= movable.length) return;
    [movable[i],movable[j]] = [movable[j],movable[i]];
    setLayout(runtime,{...layout,order:movable.map(d => d.key)});
    runtime.rerender();
  }
  function filters(runtime) {
    return Object.fromEntries(config[runtime.kind].filters.map(id => [id,byId(id)?.value || ""]));
  }
  function widths(runtime) {
    const table = runtime.host.querySelector("table");
    const headers = Array.from(table?.tHead?.rows[0]?.cells || []);
    const cols = Array.from(table?.querySelectorAll("colgroup.table-resize-columns col") || []);
    return Object.fromEntries(headers.map((h,i) => [h.dataset.columnKey,
      Math.round(parseFloat(cols[i]?.style.width) || h.getBoundingClientRect().width)]).filter(([k,v])=>k && v>=48 && v<=1200));
  }
  function resetSession() {
    for (const runtime of sessions.values()) {
      clearTimeout(runtime.saveTimer);
      runtime.controls?.remove();
      runtime.select.onchange = null;
    }
    sessions.clear();
  }
  function clearWidthOverrides(runtime) {
    const table=runtime.host.querySelector("table");
    if(table && typeof tableResizeKey === "function" && typeof resetTableColumnWidths === "function") {
      const key=tableResizeKey(table);
      delete table.dataset.viewWidths;
      if(key)resetTableColumnWidths(table,key);
    }
    // Reset every cached width variant for this user's category, not another
    // workspace's views, including a layout with the default visible columns.
    const prefix=encodeURIComponent([runtime.key,currentCategory(runtime)].join(":"));
    try {
      for(let i=localStorage.length-1;i>=0;i--){
        const key=localStorage.key(i);
        if(key?.startsWith("reseller:table-widths:")&&key.includes(":"+prefix+"%3A"))localStorage.removeItem(key);
      }
    } catch (_) {}
  }
  function mountControls(runtime) {
    let details = byId(runtime.kind + "-table-settings");
    if (!details) {
      details = node("details",undefined,"card category-table-settings");
      details.id = runtime.kind + "-table-settings";
      details.append(node("summary","Columns and saved views"));
      const tools = byId(runtime.kind + "-table-tools");
      if (tools) tools.append(details); else runtime.host.before(details);
    }
    runtime.controls = details;
  }
  function renderControls(runtime) {
    const details = runtime.controls;
    if (!details) return;
    const wasOpen = details.open;
    const summary = details.querySelector("summary") || node("summary","Columns and saved views");
    const layout = currentLayout(runtime);
    const views = object(runtime.preferences.views);
    // Keep the reusable controls mounted while data or filters change. This
    // also preserves an unfinished saved-view name during table refreshes.
    const signature = JSON.stringify([currentCategory(runtime), layout, views,
      runtime.preferences.activeView, runtime.definitions]);
    if (runtime.controlsSignature === signature) return;
    runtime.controlsSignature = signature;
    const toolbar = node("div",undefined,"actions category-view-toolbar");
    const select = node("select"); select.setAttribute("aria-label","Saved table view");
    const placeholder = node("option","Saved views…"); placeholder.value=""; select.append(placeholder);
    for (const name of Object.keys(views).sort((a,b)=>a.localeCompare(b))) {
      const option=node("option",name); option.value=name; select.append(option);
    }
    select.value = runtime.preferences.activeView || "";
    const name = node("input"); name.placeholder="View name"; name.maxLength=60;
    name.setAttribute("aria-label","Name of saved view"); name.value=select.value;
    select.onchange = () => {
      const saved = views[select.value];
      if (!saved) return;
      runtime.select.value = saved.category || "";
      runtime.preferences.category = runtime.select.value;
      runtime.preferences.activeView = select.value;
      for (const [id,value] of Object.entries(object(saved.filters))) {
        if (config[runtime.kind].filters.includes(id)) setFilterValue(id,value);
      }
      setLayout(runtime, {...object(saved.layout), widths:object(saved.widths)});
      runtime.rerender();
    };
    toolbar.append(select,name,button("Save view",() => {
      const title=name.value.trim();
      if (!title) { name.focus(); return; }
      if (!Object.hasOwn(views,title) && Object.keys(views).length>=50) return;
      runtime.preferences.views={...views,[title]:{category:currentCategory(runtime),
        filters:filters(runtime),layout:{...currentLayout(runtime)},widths:widths(runtime)}};
      runtime.preferences.activeView=title;
      setLayout(runtime,{...currentLayout(runtime),widths:widths(runtime)});
      runtime.rerender();
    }),button("Delete view",() => {
      const title=select.value;
      if (!title || !Object.hasOwn(views,title)) return;
      const next={...views}; delete next[title];
      runtime.preferences.views=next; runtime.preferences.activeView="";
      write(runtime); runtime.rerender();
    },!select.value),button("Reset columns",() => {
      clearWidthOverrides(runtime);
      runtime.preferences.activeView="";
      setLayout(runtime,{customNames:layout.customNames || []});
      runtime.rerender();
    }));
    const cols=node("div",undefined,"category-column-list");
    const resolved=resolveLayout(runtime.definitions,layout);
    const movable=resolved.filter(d => !d.pinned);
    for (const d of resolved) {
      if (d.pinned) continue;
      const line=node("div",undefined,"category-column-option");
      const label=node("label");
      const check=node("input"); check.type="checkbox"; check.checked=d.visible; check.disabled=d.required;
      check.onchange=()=>setVisible(runtime,d.key,check.checked);
      label.append(check,document.createTextNode(d.label));
      const i=movable.findIndex(v=>v.key===d.key);
      line.append(label,button("↑",()=>reorder(runtime,d.key,-1),i===0),button("↓",()=>reorder(runtime,d.key,1),i===movable.length-1));
      line.lastChild.setAttribute("aria-label","Move "+d.label+" down");
      line.children[1].setAttribute("aria-label","Move "+d.label+" up");
      cols.append(line);
    }
    const contents=[summary,toolbar,cols];
    if (runtime.kind==="inventory") {
      const custom=node("div",undefined,"actions");
      const input=node("input"); input.placeholder="New custom field"; input.maxLength=48;
      input.setAttribute("aria-label","New custom field name");
      custom.append(input,button("Add field",()=>{
        const field=input.value.trim();
        if (!field || /[\u0000-\u001f\u007f]/.test(field)) {input.focus();return;}
        const names=new Set(Array.isArray(layout.customNames)?layout.customNames:[]);
        if(names.size>=50 && !names.has(field)) return;
        names.add(field);
        const shown=new Set(Array.isArray(layout.shown)?layout.shown:[]); shown.add("attr:custom:"+field);
        const hidden=(Array.isArray(layout.hidden)?layout.hidden:[]).filter(key=>key!=="attr:custom:"+field);
        setLayout(runtime,{...layout,customNames:[...names],shown:[...shown],hidden});
        runtime.rerender();
      }));
      const manager=node("div",undefined,"actions category-field-manager");
      const existing=node("select");existing.setAttribute("aria-label","Custom field to manage");
      const empty=node("option","Choose custom field");empty.value="";existing.append(empty);
      for(const d of runtime.definitions.filter(d=>d.key.startsWith("attr:custom:"))){
        const option=node("option",d.label);option.value=d.key.slice(12);existing.append(option);
      }
      const replacement=node("input");replacement.maxLength=48;replacement.placeholder="New name";
      replacement.setAttribute("aria-label","Replacement custom field name");
      const rename=button("Rename field",()=>{const next=replacement.value.trim();if(!next){replacement.focus();return;}changeCustomField(runtime,existing.value,next);},true);
      const remove=button("Remove field",()=>changeCustomField(runtime,existing.value,null),true);
      existing.onchange=()=>{rename.disabled=remove.disabled=!existing.value;};
      manager.append(existing,replacement,rename,remove);
      contents.push(custom,manager,node("p","Click a stock field to edit it. Renaming or removing a custom field affects all stock and saved views.","muted"));
    }
    details.replaceChildren(...contents); details.open=wasOpen;
  }
  function editableCell(cell,row,field,value) {
    const b=node("button",value==="" ? "—" : String(value),"stock-field-edit");
    b.type="button"; b.dataset.stockField=field; b.dataset.stockId=row.id; b.dataset.stockValue=String(value ?? "");
    b.title="Edit "+field.replace(/^custom:/,""); cell.replaceChildren(b);
  }
  function bindInline(runtime) {
    if (boundHosts.has(runtime.host)) return;
    boundHosts.add(runtime.host);
    runtime.host.addEventListener("click",event=>{
      const button=event.target.closest(".stock-field-edit");
      if (!button || !runtime.host.contains(button)) return;
      const live=sessions.get(runtime.kind);
      const edit=live?.callbacks.edit;
      if (!edit) return;
      const input=node("input"); input.value=button.dataset.stockValue; input.maxLength=500;
      input.setAttribute("aria-label",button.title);
      const parent=button.parentElement;
      const editor=node("div",undefined,"stock-inline-editor");
      let busy=false;
      const cancel=()=>{if(!busy)editor.replaceWith(button);};
      const save=async()=>{
        if(busy)return; busy=true; input.disabled=true; saveButton.disabled=true; cancelButton.disabled=true;
        try {
          await edit(button.dataset.stockId,button.dataset.stockField,input.value);
          // If the server returned the same markup, restore the cell ourselves.
          if(editor.isConnected){button.dataset.stockValue=input.value;button.textContent=input.value || "—";editor.replaceWith(button);}
        }catch(error){busy=false;input.disabled=false;saveButton.disabled=false;cancelButton.disabled=false;live.callbacks.error?.(error);input.focus();}
      };
      const saveButton=buttonNode("Save",save),cancelButton=buttonNode("Cancel",cancel);
      function buttonNode(text,callback){return (()=>{const b=node("button",text,"btn");b.type="button";b.onclick=callback;return b;})();}
      input.addEventListener("keydown",event=>{if(event.key==="Enter"){event.preventDefault();save();}else if(event.key==="Escape"){event.preventDefault();cancel();}});
      editor.append(input,saveButton,cancelButton); parent.replaceChildren(editor); input.focus(); input.select();
    });
  }
  const numericColumns = new Set(["base:Qty","base:Cost","base:Ask","base:Margin",
    "base:Price","base:Favourites","base:Views","base:Amount","attr:pages"]);
  const controlColumns = new Set(["base:Select","base:Actions","base:Books","base:Total acquisition cost"]);
  function columnAlignment(key) {
    if (controlColumns.has(key)) return "controls";
    if (numericColumns.has(key) || key.endsWith("_cents")) return "end";
    return "start";
  }
  function decorateColumn(cell, definition) {
    cell.dataset.columnKey = definition.key;
    cell.dataset.columnAlign = columnAlignment(definition.key);
    if (cell.tagName === "TH") cell.scope = "col";
    return cell;
  }
  function markup(kind,html,rows,callbacks={}) {
    const runtime=sessions.get(kind);
    if(!runtime)return html;
    runtime.callbacks=callbacks; bindInline(runtime);
    const template=document.createElement("template"); template.innerHTML=html;
    const table=template.content.querySelector("table");
    const header=table?.tHead?.rows[0];
    const layout=currentLayout(runtime);
    if(!header){renderControls(runtime);return html;}
    const category=currentCategory(runtime);
    const bodyRows=Array.from(table.tBodies[0]?.rows || []);
    if(bodyRows.length!==rows.length)return html;
    const baseCells=Array.from(header.cells);
    const hiddenDefaults=kind==="inventory"&&category?new Set(category==="bag"?["Category","Qty","Cost","Margin"]:["Category"]):new Set();
    const base=baseCells.map((cell,i)=>{
      const label=cell.textContent.trim() || "Select";
      const d={key:"base:"+label,label,defaultVisible:!hiddenDefaults.has(label),pinned:i<config[kind].pinned,
        required:i<config[kind].pinned || label==="Actions"};
      cell.dataset.baseIndex=String(i);
      return d;
    });
    const extraFields=[...(fields[category]||[])];
    if(category && kind==="inventory") extraFields.push("condition","barcode");
    const computed = new Set(["restoration_stage","repair_cost_cents","target_price_cents","expected_profit_cents","actual_investment_cents","acquisition_cents"]);
    if(category==="bag" && kind==="inventory") extraFields.push(...computed);
    const custom=kind==="favourite" ? [] : customFields(rows,[...new Set(Object.values(object(runtime.preferences.layouts)).flatMap(l=>l.customNames||[]))]);
    const extras=[...new Set([...extraFields,...custom.map(name=>"custom:"+name)])].map(key=>({
      key:"attr:"+key,label:labels[key] || key.replace(/^custom:/,""),
      defaultVisible:(initialVisible[category]||[]).includes(key) || (kind==="inventory" && ["restoration_stage","expected_profit_cents","actual_investment_cents","acquisition_cents"].includes(key)),
      pinned:false,required:false
    }));
    const definitions=[...base,...extras];
    if(kind==="sales" && category && category!=="book") {
      const books=definitions.find(d=>d.key==="base:Books");
      if(books)books.defaultVisible=false;
    }
    runtime.definitions=definitions;
    const visible=resolveLayout(definitions,layout).filter(d=>d.visible);
    const indices=new Map(base.map((d,i)=>[d.key,i]));
    header.replaceChildren(...visible.map(d=>decorateColumn(
      indices.has(d.key)?baseCells[indices.get(d.key)]:node("th",d.label),d)));
    // Build only visible attribute cells. Hidden custom fields must not create
    // thousands of temporary DOM nodes on a large listing/inventory refresh.
    for(const [i,tr] of bodyRows.entries()){
      const cells=Array.from(tr.cells);
      tr.replaceChildren(...visible.map(d=>{
        let td;
        if(indices.has(d.key)){
          td=cells[indices.get(d.key)];
          if(kind==="inventory" && callbacks.edit && d.key==="base:Location")
            editableCell(td,rows[i],"location",valueOf(rows[i],"location"));
        }else{
          const key=d.key.slice(5);
          td=node("td");
          const value=valueOf(rows[i],key);
          if (key.endsWith("_cents") && computed.has(key)) {
            const raw = rows[i].reseller_fields?.[key];
            td.dataset.sortValue = raw == null || !Number.isFinite(Number(raw)) ? "" : String(raw);
            td.dataset.sortCurrency = String(rows[i].currency || "EUR").toUpperCase();
          }
          if(kind==="inventory" && callbacks.edit && !computed.has(key))editableCell(td,rows[i],key,value);
          else td.textContent=value===""?"—":String(value);
        }
        return decorateColumn(td,d);
      }));
    }
    const view=runtime.preferences.activeView || "";
    table.dataset.categoryTable=kind;
    table.dataset.layoutKey=encodeURIComponent([runtime.key,category,view,visible.map(d=>d.key).join("|")].join(":"));
    if(layout.widths)table.dataset.viewWidths=JSON.stringify(layout.widths);
    renderControls(runtime);
    return template.innerHTML;
  }
  function bulkFields() {
    const runtime=sessions.get("inventory");
    if (!runtime) return [];
    return runtime.definitions.filter(d=>d.key.startsWith("attr:") && !["attr:condition","attr:restoration_stage","attr:repair_cost_cents","attr:target_price_cents","attr:expected_profit_cents","attr:actual_investment_cents","attr:acquisition_cents"].includes(d.key))
      .map(d=>({key:d.key.slice(5),label:d.label}));
  }
  return {category,resetCategory,resetSession,markup,resolveLayout,customFields,valueOf,preferencesKey,bulkFields,columnAlignment};
})();
