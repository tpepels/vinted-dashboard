const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const context=vm.createContext({});
vm.runInContext(fs.readFileSync("app/product_static/category_tables.js","utf8"),context);
const c=context.CategoryTables;
const definitions=[
  {key:"select",pinned:true,required:true,defaultVisible:true},
  {key:"title",pinned:true,required:true,defaultVisible:true},
  {key:"author",defaultVisible:true},
  {key:"isbn",defaultVisible:true},
  {key:"edition",defaultVisible:false},
  {key:"actions",required:true,defaultVisible:true},
];
const columns=c.resolveLayout(definitions,{order:["edition","isbn","author"],hidden:["author","actions"],shown:["edition"]});
assert.equal(Array.from(columns,d=>d.key).join(","),"select,title,edition,isbn,author,actions");
assert.equal(Array.from(columns.filter(d=>d.visible),d=>d.key).join(","),"select,title,edition,isbn,actions");
assert.equal(c.valueOf({attributes:{color:"cognac"}},"colour"),"cognac");
assert.equal(c.valueOf({attributes:{custom_fields:{Shelf:"B3"}}},"custom:Shelf"),"B3");
assert.equal(Array.from(c.customFields([{attributes:{custom_fields:{Shelf:"B3"}}}],["Repair"])).join(","),"Repair,Shelf");
assert.notEqual(c.preferencesKey("inventory","account1"),c.preferencesKey("inventory","account2"));
console.log("Category table layout tests passed");
