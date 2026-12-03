"use strict";
/* Browser-level layout proof against actual CSS and responsive table functions. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {execFileSync} = require("node:child_process");

const app = fs.readFileSync("app/product_static/app.js", "utf8");
const styles = fs.readFileSync("app/product_static/styles.css", "utf8");
const categoryTables = fs.readFileSync("app/product_static/category_tables.js", "utf8");
const sortStart = app.indexOf("const tableNumberFormat =");
const sortEnd = app.indexOf('document.addEventListener("click",', sortStart);
const resizeStart = app.indexOf("const tableResizeSeen = new WeakSet();");
const mobileStart = app.indexOf("const mobileCardTableIds =");
const mobileEnd = app.indexOf("function startResponsiveTables()", mobileStart);
assert(sortStart>=0 && sortEnd>sortStart && resizeStart>=0 && mobileStart>resizeStart && mobileEnd>mobileStart);
const favouriteStart = app.indexOf("function renderVintedFavourites() {");
const favouriteEnd = app.indexOf("function favouriteTsvCell",favouriteStart);
assert(favouriteStart>=0 && favouriteEnd>favouriteStart);
const realHelpers = app.slice(sortStart,sortEnd)+"\n"+app.slice(resizeStart,mobileEnd)+"\n"+app.slice(favouriteStart,favouriteEnd);
const browser = process.env.CHROME_BIN || execFileSync(
  "bash",["-lc","command -v google-chrome || command -v google-chrome-stable || command -v chromium || command -v chromium-browser"],
  {encoding:"utf8"},
).trim();
const esc=text=>String(text).replace(/[&<>"]/g,
  char=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[char]));
function makeTable(id, headings, values, checkbox=false) {
  const head=headings.map((name,i)=>
    "<th>"+(checkbox && i===0 ? '<input id="inventory-select-all" type="checkbox" aria-label="Select all">' : esc(name))+"</th>").join("");
  const rows=values.map(row=>"<tr>"+row.map((cell,i)=>
    "<td>"+(checkbox && i===0
      ? '<input class="inventory-select" type="checkbox" aria-label="Select item">'
      : i===row.length-1 && id!=="sales-table"
      ? '<button type="button" class="btn fixture-action">Open</button>'
      : esc(cell))+"</td>").join("")+"</tr>").join("");
  return '<div id="'+id+'" class="card table-wrap"><table><thead><tr>'+head+
    "</tr></thead><tbody>"+rows+"</tbody></table></div>";
}
const inventoryLabels=["","Item","SKU","Category","Qty","Location","Cost",
  "Ask","Margin","Channels","Status","Actions"];
const inventoryRows=[
  ["","Example novel, hardcover, a very long title","BOOK-001","book","1","Shelf A",
    "€3.00","€14.00","€11.00","Vinted","active",""],
  ["","Another novel","BOOK-002","book","3","Shelf B",
    "€1.00","€7.00","€6.00","Etsy","active",""],
];
const listingLabels=["Listing","Marketplace","Status","Listed","Age","Favourites","Views","Price","Actions"];
const listingRows=[
  ["Example novel, hardcover","Vinted","active","2026-10-02","7 days","3","55","€14.00",""],
  ["Another listing","Etsy","active","2026-10-01","8 days","1","19","€7.00",""],
];
const salesLabels=["Date","Channel","Item","Person","Direction","Status","Amount"];
const salesRows=[["2026-10-09","Vinted","Example novel","Buyer","sell","sold","€14.00"]];
const widths=[360,390,768,1024,1440];
fs.mkdirSync("ui-evidence",{recursive:true});
const results=[];
for(const width of widths){
  const tables=makeTable("inventory-table",inventoryLabels,inventoryRows,true)
    +'<select id="listing-category"><option value="">All</option><option value="bag">Bags</option></select>'
    +makeTable("listings-table",listingLabels,listingRows)
    +makeTable("sales-table",salesLabels,salesRows)
    +'<div id="favourite-count"></div><div id="favourites-sync-note"></div><div id="favourites-table" class="card table-wrap"></div>'
    +'<div id="editable-table" class="card table-wrap"><table class="stock-scan-table"><thead><tr><th>SKU</th><th>Description</th><th>Quantity</th></tr></thead><tbody><tr><td><input value="BOOK-001"></td><td><input value="Example"></td><td><input value="1"></td></tr></tbody></table></div>';
  const inline='const $=selector=>document.querySelector(selector);\n'+realHelpers+"\n"+categoryTables+"\n"+ [
    'const shell=document.querySelector(".shell");',
    'const esc='+esc.toString()+';',
    'const money=(c,currency)=>currency+" "+(c/100).toFixed(2);',
    'const favouriteHttpUrl=value=>/^(https:|data:image\\/)/.test(String(value||""))?value:"";',
    'const favouriteAge=row=>row.listed_age_seconds?"12 days":"—";',
    'const listingAgeSeconds=row=>row.listed_age_seconds??null;',
    'const fixturePhoto="data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%2256%22%20height=%2256%22%3E%3Crect%20width=%2256%22%20height=%2256%22%20fill=%22%23898e95%22/%3E%3C/svg%3E";',
    'const state={vintedFavourites:[{id:"1",external_id:"10541022792",title:"3 English books - Aleksandr Solzhenitsyn",seller:"vendinhasdegaragem",price_cents:700,currency:"EUR",status:"active",favourites:10,views:0,image_urls:[fixturePhoto],url:"https://www.vinted.pt/items/10541022792",metadata:{}},{id:"2",external_id:"10539923752",title:"5 English books - Robert Graves",seller:"other seller",price_cents:1100,currency:"EUR",status:"active",favourites:8,views:45,image_urls:[fixturePhoto],url:"https://www.vinted.pt/items/10539923752",metadata:{brand:"Example",category:"Books",description:"A long description ".repeat(10)}}]};',
    'const filteredVintedFavourites=()=>state.vintedFavourites;',
    'localStorage.setItem("reseller:table-widths:v2:favourites-table:0",JSON.stringify({labels:["Favourite","Price","Seller","Actions","Status","Favourites","Listing age","Details"],widths:Array(8).fill(118)}));',
    'renderVintedFavourites();',
    'const favHost=document.querySelector("#favourites-table");',
    'const favTable=favHost.querySelector("table");',
    'const favRow=favTable.tBodies[0].rows[0];',
    'const favHeaders=Array.from(favTable.tHead.rows[0].cells);',
    'const favMeasure=()=>{const title=favRow.querySelector(".favourite-title-text"); const rect=c=>c.getBoundingClientRect();return {host:favHost.clientWidth,scroll:favHost.scrollWidth,display:getComputedStyle(favRow).display,title:rect(title).width,price:rect(favRow.cells[1]).width,favourites:rect(favRow.cells[5]).width,alignment:Math.max(...favHeaders.map((h,i)=>Math.max(Math.abs(rect(h).left-rect(favRow.cells[i]).left),Math.abs(rect(h).width-rect(favRow.cells[i]).width)))),headers:favHeaders.map(h=>h.textContent.trim()),rowCells:favRow.cells.length,actions:favRow.querySelectorAll("[data-favourite-action]").length,details:rect(favRow.cells[7]).width,expandable:!!favRow.querySelector(".favourite-expanded")};};',
    'const favBefore=favMeasure();',
    'if(favBefore.display==="table-row"){',
    '  const handle=favHeaders[0].querySelector(".table-resize-handle");',
    '  handle.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}));',
    '  if(favMeasure().title<=favBefore.title)throw Error("Favourite title resize did not work");',
    '  handle.dispatchEvent(new MouseEvent("dblclick",{bubbles:true}));',
    '  if(Math.abs(favMeasure().title-favBefore.title)>2)throw Error("Favourite width reset did not restore baseline");',
    '}',
    'const listingHost=document.querySelector("#listings-table");',
    'const listingMarkup=listingHost.innerHTML;',
    'const prefs={category:"bag",layouts:{bag:{order:["base:Price","attr:model","base:Views"],hidden:["base:Status"],shown:["attr:model"]}}};',
    'const me={user:{id:"user"},workspace:{id:"ws",settings:{reseller_table_preferences:{user:{listing:prefs}}}}};',
    'const sample=[{table_attributes:{brand:"APC",model:"Grace"}},{table_attributes:{brand:"Sézane",model:"Claude"}}];',
    'CategoryTables.category("listing",me,()=>{});',
    'const configured=CategoryTables.markup("listing",listingMarkup,sample);',
    'replaceStableTable("#listings-table",configured);',
    'const viewName=document.querySelector(`#listing-table-settings input[aria-label="Name of saved view"]`);',
    'viewName.value="Unsaved view";',
    'CategoryTables.markup("listing",listingMarkup,sample);',
    'const preservedControl=document.querySelector(`#listing-table-settings input[aria-label="Name of saved view"]`)===viewName&&viewName.value==="Unsaved view";',
    'const categoryTable=listingHost.querySelector("table");',
    'const categoryHeader=Array.from(categoryTable.tHead.rows[0].cells);',
    'const categoryRows=Array.from(categoryTable.tBodies[0].rows);',
    'const categoryKeys=categoryHeader.map(cell=>cell.dataset.columnKey);',
    'const identityAligned=categoryRows.every(row=>Array.from(row.cells).every((cell,i)=>cell.dataset.columnKey===categoryKeys[i])&&row.cells.length===categoryHeader.length);',
    'const priceIndex=categoryKeys.indexOf("base:Price");',
    'const categoryNumeric=categoryHeader[priceIndex].dataset.columnAlign==="end"&&categoryRows.every(row=>row.cells[priceIndex].dataset.columnAlign==="end");',
    'const rect=c=>c.getBoundingClientRect();',
    'const categoryGeometry=categoryRows.reduce((max,row)=>Math.max(max,...categoryHeader.map((h,i)=>Math.max(Math.abs(rect(h).left-rect(row.cells[i]).left),Math.abs(rect(h).width-rect(row.cells[i]).width)))),0);',
    'const categoryMetrics={keys:categoryKeys,identityAligned,categoryNumeric,preservedControl,alignment:categoryGeometry,display:getComputedStyle(categoryRows[0]).display};',
    'const inventory=document.querySelector("#inventory-table table");',
    'const headerSelect=document.querySelector("#inventory-select-all");',
    'headerSelect.addEventListener("change",()=>{inventory.querySelectorAll(".inventory-select").forEach(box=>box.checked=headerSelect.checked);});',
    'document.querySelectorAll(".table-wrap table").forEach(table=>{activateResizableTable(table);activateMobileCardTable(table);});',
    'let clicked=0;',
    'document.querySelector(".fixture-action").addEventListener("click",()=>clicked++);',
    'document.querySelector(".fixture-action").click();',
    'const mobile=document.querySelector("#inventory-mobile-select-all");',
    'if(mobile){mobile.checked=true;mobile.dispatchEvent(new Event("change",{bubbles:true}));}',
    'const selected=Array.from(inventory.querySelectorAll(".inventory-select")).every(box=>box.checked);',
    'const sort=document.querySelector("#inventory-table .mobile-table-sort select");',
    'if(sort){sort.value="4:desc";sort.dispatchEvent(new Event("change",{bubbles:true}));}',
    'const sorted=inventory.tBodies[0].rows[0].cells[4].textContent.trim()==="3";',
    '// Measure the live sort control before replacing the host. Detached DOM',
    '// nodes have no container-query context and give misleading computed styles.',
    'const mobileSortVisible=sort && getComputedStyle(sort.closest(".mobile-table-tools")).display!=="none";',
    '// A long title must not change any column widths or cause row geometry to shift.',
    'const headings=()=>Array.from(inventory.tHead.rows[0].cells).map(cell=>cell.getBoundingClientRect().width);',
    'const widthsBefore=headings();',
    'inventory.tBodies[0].rows[0].cells[1].textContent="An exceptionally long book title repeated: "+("a very long title ".repeat(20));',
    'const widthsAfter=headings();',
    'const columnShift=Math.max(...widthsBefore.map((n,i)=>Math.abs(n-widthsAfter[i])));',
    'if(columnShift>2)throw Error("Column width changed after a long row value: "+columnShift);',
    'const originalHTML=inventory.outerHTML;',
    'const inventoryHost=document.querySelector("#inventory-table");',
    'inventoryHost.scrollLeft=85;',
    'const beforeScroll=inventoryHost.scrollLeft;',
    'replaceStableTable("#inventory-table",originalHTML,{preserveSelection:true});',
    'const rendered=inventoryHost.querySelector("table");',
    'const skipped=!replaceStableTable("#inventory-table",originalHTML,{preserveSelection:true});',
    'if(!skipped||inventoryHost.querySelector("table")!==rendered)',
    '  throw Error("Identical table data unnecessarily replaced the DOM");',
    'if(Math.abs(inventoryHost.scrollLeft-beforeScroll)>2)',
    '  throw Error("Table refresh reset the horizontal scroll position");',
    'if(!Array.from(rendered.querySelectorAll(".inventory-select")).every(box=>box.checked))',
    '  throw Error("Table refresh lost checked inventory items");',
    'const measure=id=>{const host=document.getElementById(id);const table=host.querySelector("table");const tr=table.tBodies[0].rows[0];return {host:host.clientWidth,hostScroll:host.scrollWidth,table:Math.round(table.getBoundingClientRect().width),tableDisplay:getComputedStyle(table).display,rowDisplay:getComputedStyle(tr).display,gridColumns:getComputedStyle(tr).gridTemplateColumns.trim().split(/\\s+/).filter(Boolean).length,cards:table.classList.contains("mobile-cards"),labels:tr.cells[1].dataset.label||null};};',
    'const output=document.createElement("output");',
    'output.id="responsive-table-metrics";',
    'output.dataset.state=encodeURIComponent(JSON.stringify({requestedWidth:parseInt(shell.dataset.width),shellWidth:shell.clientWidth,shellScroll:shell.scrollWidth,bodyScroll:document.documentElement.scrollWidth,viewport:innerWidth,buttonClicked:clicked,selected,sorted,columnShift,identicalRenderSkipped:skipped,mobileSortVisible,category:categoryMetrics,favourites:favBefore,inventory:measure("inventory-table"),listings:measure("listings-table"),sales:measure("sales-table"),editable:measure("editable-table")}));',
    'document.body.appendChild(output);',
  ].join("\n");
  const html='<!doctype html><html lang="en"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<style>'+styles+'</style><script>window.addEventListener("error",event=>{const output=document.createElement("output");output.id="responsive-table-error";output.dataset.error=encodeURIComponent(event.message+" at "+event.lineno+":"+event.colno);document.body.appendChild(output);});</script></head><body>'+
    '<div class="shell" data-width="'+width+'" style="width:'+width+'px;max-width:100%">'+
    '<aside><div class="brand"><strong>Reseller</strong></div></aside><main>'+
    '<h1>Inventory and orders</h1>'+tables+'</main></div>'+
    '<script>'+inline+'</script></body></html>';
  const file=path.join("ui-evidence","responsive-tables-"+width+".html");
  fs.writeFileSync(file,html);
  const fileUrl="file://"+path.resolve(file);
  const flags=["--headless=new","--no-sandbox","--disable-gpu","--disable-dev-shm-usage",
    "--virtual-time-budget=900","--window-size="+width+",1100"];
  const dom=execFileSync(browser,[...flags,"--dump-dom",fileUrl],{
    encoding:"utf8",stdio:["ignore","pipe","pipe"],timeout:30000,maxBuffer:10*1024*1024,
  });
  const value=dom.match(/<output id="responsive-table-metrics" data-state="([^"]+)"/);
  const browserError=dom.match(/<output id="responsive-table-error" data-error="([^"]+)"/);
  assert(value,"Browser did not run responsive table helpers at "+width+(browserError?": "+decodeURIComponent(browserError[1]):" (no browser exception captured)"));
  const data=JSON.parse(decodeURIComponent(value[1]));
  // Chromium may subtract the vertical scrollbar (about 15px) from the
  // requested window width. Assert against the real content viewport.
  assert(data.shellWidth<=width && data.shellWidth>=width-20,
    "Unexpected Chromium viewport dimensions: "+JSON.stringify(data));
  assert(data.shellScroll<=data.shellWidth+2,
    "Table must not expand the page at "+width+": "+JSON.stringify(data));
  assert.equal(data.buttonClicked,1,"Row action no longer clickable");
  assert(data.selected,"Mobile Select all did not select inventory rows");
  assert(data.sorted,"Mobile table sorting did not change the row order");
  assert(data.columnShift<=2,"Long row content changed column geometry");
  assert(data.identicalRenderSkipped,"Identical row data rebuilt the table");
  const shouldBeCards=data.inventory.host<=580;
  for(const key of ["inventory","listings","sales"]){
    assert.equal(data[key].rowDisplay,shouldBeCards?"grid":"table-row",
      "Unexpected "+key+" row layout at "+width+": "+JSON.stringify(data[key]));
    if(shouldBeCards){
      assert(data[key].table<=data[key].host+2,"Card is wider than its container");
      const columns=2;
      assert.equal(data[key].gridColumns,columns,
        "Card facts should use available tablet/phone width: "+key+" at "+width);
    }
  }
  assert.equal(data.category.identityAligned,true,"Shared category column identities must align after reordering");
  assert.deepEqual(data.category.keys.slice(0,4),["base:Listing","base:Price","attr:model","base:Views"]);
  assert(!data.category.keys.includes("base:Status"));
  assert(data.category.categoryNumeric,"Numeric column metadata must match header and body");
  assert(data.category.preservedControl,"Refreshing rows must preserve the reusable view controls");
  if(data.category.display==="table-row") assert(data.category.alignment<=2,"Reordered table columns must align");
  const fav=data.favourites;
  assert.equal(fav.rowCells,8,"Favourite data/header count must stay aligned");
  assert.equal(fav.headers.length,8);
  assert.deepEqual(fav.headers.slice(0,4),["Favourite","Price","Seller","Actions"]);
  assert.equal(fav.actions,3,"All existing export actions remain accessible");
  assert(fav.title>=150,"Favourite title must never collapse into a narrow strip: "+JSON.stringify(fav));
  if(fav.host<=580){
    assert.equal(fav.display,"grid","Phone-sized favourites should be readable cards");
    assert(fav.scroll<=fav.host+2,"Favourite cards must fit their container");
  }else{
    assert.equal(fav.display,"table-row");
    assert(fav.title>=220,"Desktop item text should have room beside the photo");
    assert(fav.price<=110 && fav.favourites<=120,"Short numeric fields must stay compact");
    assert(fav.details>=220 && fav.expandable,"Detailed metadata must remain accessible without widening the table");
    assert(fav.alignment<=2,"Header and body columns must align: "+JSON.stringify(fav));
    assert(fav.scroll>fav.host,"Wide table must scroll locally");
  }
  assert.equal(data.mobileSortVisible,shouldBeCards,
    "Mobile sort should appear only in card mode");
  assert.notEqual(data.editable.rowDisplay,"grid",
    "Editable table must remain a real table");
  assert(data.editable.hostScroll>=data.editable.host,
    "Editable table must retain local horizontal scrolling");
  const png=path.join("ui-evidence","responsive-tables-"+width+".png");
  execFileSync(browser,[...flags,"--screenshot="+path.resolve(png),fileUrl],{
    stdio:["ignore","pipe","pipe"],timeout:30000,
  });
  results.push(data);
}
fs.writeFileSync("ui-evidence/responsive-tables-results.json",JSON.stringify(results,null,2));
console.log("RESPONSIVE_TABLE_VIEWPORTS "+JSON.stringify(results.map(r=>({
  width:r.requestedWidth,shell:r.shellWidth,overflow:r.shellScroll>r.shellWidth+2,
  cards:r.inventory.rowDisplay==="grid",editableScroll:r.editable.hostScroll>r.editable.host,
}))));
console.log("Responsive table layout, sorting, row actions and selection: PASS");
