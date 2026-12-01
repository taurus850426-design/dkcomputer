const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const line={line_key:'miss',name:'PSU',category:'電源供應器',qty:1,fulfillment_type:'procurement'};
const src={id:'sales',order_no:'ORD-X',status:'confirmed',items:[line]};
const received={id:'po-sales-sales',orderNo:'PO-ORD-X',sourceSalesOrderId:'sales',status:'received',items:[{id:'done',sourceSalesOrderId:'sales',sourceSalesOrderLineKey:'done',procurementStatus:'received',quantity:1,selectedVendor:'V',selectedUnitPrice:100}]};
function setup(stale=false){
 const dom=new JSDOM('<body/>',{url:'https://test.invalid',runScripts:'outside-only'}),w=dom.window;
 let orders=structuredClone([received]),writes=[],pulls=[];
 if(stale)orders[0].items.push({id:'poi-sales-miss',sourceSalesOrderId:'sales',sourceSalesOrderLineKey:'miss',procurementStatus:'pending',quantity:1});
 w.stage7IsAdminRole=()=>true;
 w.DK={canPermission:()=>true,loadPurchaseOrdersRaw:()=>structuredClone(orders),savePurchaseOrdersRaw:x=>orders=structuredClone(x),pullPurchaseOrdersFromCloud:async opts=>{pulls.push(opts);if(opts.preferCloudId)orders=structuredClone([received]);return {ok:true}},upsertPurchaseOrderToSupabase:async o=>{writes.push(structuredClone(o));return {ok:true}}};
 w.eval(fs.readFileSync('purchase-orders.js','utf8'));
 return {dom,api:w.DKPurchaseOrderSync,writes,pulls,orders:()=>orders};
}
test('closed received PO stays intact; only unresolved new line becomes stable supplemental draft',async()=>{
 const s=setup();try{const result=await s.api.syncFromSalesOrder(src);assert.equal(result.ok,true);assert.equal(s.writes.length,1);const po=s.writes[0];assert.equal(po.id,'po-sales-sales-supp-miss');assert.equal(po.status,'draft');assert.equal(po.items.length,1);assert.equal(po.items[0].sourceSalesOrderLineKey,'miss');assert.equal(po.items[0].procurementStatus,'pending');assert.equal(po.items[0].selectedVendor,'');assert.equal(s.orders().find(o=>o.id===received.id).items.length,1);await s.api.syncFromSalesOrder(src);assert.equal(s.orders().length,2);assert.equal(s.writes[1].id,po.id);}finally{s.dom.window.close()}
});
test('legacy divergent local copy requires cloud recovery before supplemental draft',async()=>{
 const s=setup(true);try{assert.equal((await s.api.syncFromSalesOrder(src)).ok,false);assert.equal(s.writes.length,0);assert.equal((await s.api.repairMissing(src)).ok,true);assert.equal(s.pulls[0].preferCloudId,received.id);assert.equal(s.writes.length,1);assert.equal(s.orders().find(o=>o.id===received.id).items.length,1);}finally{s.dom.window.close()}
});
test('existing received key is never purchased twice, even if sales line still says procurement',async()=>{
 const s=setup();try{const result=await s.api.syncFromSalesOrder({...src,items:[{...line,line_key:'done'}]});assert.equal(result.ok,false);assert.equal(s.writes.length,0);}finally{s.dom.window.close()}
});
