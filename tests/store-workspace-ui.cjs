const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const api=require('../admin-store-workspace.js');
const product={kind:'product',item_id:'A',name:'Example SSD',sku:'SSD',qty:3,price:2000,category:'硬碟',sellable:true,requires_serial:false};
const serial={...product,item_id:'B',kind:'serial',name:'Example GPU',sku:'GPU',price:10000,category:'顯示卡',serial_no:'SN-1',serial_available:true,requires_serial:true};
test('cart counts repeated SKU but rejects duplicate serial, mixed codes, stale prices and unavailable stock',()=>{
 let cart=api.addScan([],product).cart;cart=api.addScan(cart,product).cart;assert.equal(cart[0].qty,2);
 cart=api.addScan(cart,serial).cart;assert.match(api.addScan(cart,{...serial,serial_no:'sn-1'}).error,/不重複/);
 assert.match(api.addScan(cart,{...serial,kind:'product'}).error,/S\/N/);
 assert.match(api.addScan(cart,{...product,price:2100}).error,/售價/);
 assert.match(api.addScan(cart,{...product,qty:2}).error,/庫存/);
 assert.match(api.addScan([], {...product,sellable:false}).error,/庫存/);
 assert.deepEqual(api.totals(cart,100),{subtotal:14000,due:13900,valid:true});
});
function setup(){
 const dom=new JSDOM(fs.readFileSync('admin.html','utf8'),{url:'https://fixture.invalid',runScripts:'outside-only'}),w=dom.window,d=w.document;
 const el=id=>d.getElementById(id),calls=[],nav=[];let admin=true,attempts=0;
 w.confirm=()=>true;w.DK={isAdminAuthed:()=>true,canPermission:()=>true,getCurrentAdminUser:()=>({userId:'test-user'}),getItems:()=>[product],getOrders:()=>[{id:'O',order_no:'ORDER1',items:[],total_sale:100,received_amount:0}],loadPurchaseOrdersRaw:()=>[{id:'P',orderNo:'PO1'}],fetchV2DataFromSupabase:async()=>true};
 w.stage7IsAdminRole=()=>admin;w.DKOrderPayment={summary:()=>({due:100,received:0,balance:100})};
 w.DKStoreBridge={openOrder:async(id,mode)=>{nav.push([id,mode]);return true},openPurchase:id=>{nav.push([id,'purchase']);return true}};
 w.dkScanOperation=async()=>({ok:true,data:{'紀錄':[{'序號':'SN-1','訂單編號':'ORDER1'}]}});
 w.stage7Rpc=async(name,args)=>{calls.push({name,args});if(name==='backoffice_store_scan')return {ok:true,data:args.p_code==='SN-1'?serial:args.p_code==='SSD'?product:{kind:'unknown',message:'找不到條碼'}};if(name==='backoffice_store_checkout'){attempts++;return attempts===1?{ok:false,resultUnknown:true,error:'timeout'}:{ok:true,data:{id:'O',order_no:'POS-X',total:13900}};}return{ok:true};};
 const dialog=el('storeWorkspace');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
 w.eval(fs.readFileSync('admin-store-workspace.js','utf8'));
 return{dom,w,el,calls,nav,setStaff:()=>{admin=false}};
}
const tick=()=>new Promise(r=>setTimeout(r,25));
test('real UI scanners only add items, confirmation creates one retryable request, navigation reuses original order',async()=>{
 const s=setup(),{w,el,calls,nav}=s;
 try{
  el('storeOpen').click();assert.equal(el('storeWorkspace').open,true);
  const scan=code=>{el('storeCode').value=code;el('storeCode').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));};
  scan('SSD');scan('SSD');scan('SN-1');scan('SN-1');await tick();assert.equal(el('storeCount').textContent,'3 件');assert.match(el('storeMessage').textContent,/不重複/);
  assert.equal(calls.filter(c=>c.name.includes('checkout')).length,0);
  el('storeDiscount').value='100';el('storeDiscount').dispatchEvent(new w.Event('input'));assert.equal(el('storeDue').textContent,'NT$ 13,900');
  el('storeFillReceived').click();el('storeCheckout').click();await tick();
  assert.equal(calls.filter(c=>c.name.includes('checkout')).length,1);assert.match(el('storeMessage').textContent,/核對/);assert.equal(el('storeCode').disabled,true);
  const first=calls.find(c=>c.name.includes('checkout')).args;
  el('storeClose').click();el('storeOpen').click();assert.match(el('storeMessage').textContent,/上一筆/);
  el('storeCheckout').click();await tick();
  const retries=calls.filter(c=>c.name.includes('checkout'));assert.equal(retries.length,2);assert.deepEqual(retries[1].args,first);
  assert.match(el('storeMessage').textContent,/結帳成功/);assert.equal(el('storeCount').textContent,'0 件');
  el('storeModes').querySelector('[data-mode="delivery"]').click();scan('ORDER1');await tick();
  const b=el('storeResult').querySelector('button');assert.match(b.textContent,/交付/);b.click();await tick();assert.deepEqual(nav,[['O','delivery']]);assert.equal(el('storeWorkspace').open,false);
  el('storeOpen').click();el('storeModes').querySelector('[data-mode="receive"]').click();scan('PO1');await tick();el('storeResult').querySelector('button').click();assert.deepEqual(nav[1],['P','purchase']);
  el('storeOpen').click();el('storeModes').querySelector('[data-mode="aftersale"]').click();scan('SN-1');await tick();assert.match(el('storeResult').textContent,/原訂單.*ORDER1/);
 }finally{s.dom.window.close();}
});
test('store workspace desktop/mobile, six task entry points, no overflow and scanner focus',async()=>{
 const {chromium}=require('playwright'),packaged=process.env.DK_TEST_CHROME?null:require('@sparticuz/chromium');
 const browser=await chromium.launch({executablePath:process.env.DK_TEST_CHROME||await packaged.executablePath(),args:packaged?.args||['--no-sandbox','--disable-dev-shm-usage']});
 try{
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const width of [1440,390]){
   await page.goto('about:blank');await page.setViewportSize({width,height:844});
   await page.setContent(fs.readFileSync('admin.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
   for(const f of ['styles.css','admin-wide.css','admin-theme.css','admin-store-workspace.css'])await page.addStyleTag({content:fs.readFileSync(f,'utf8')});
   await page.evaluate(p=>{document.getElementById('panel').hidden=false;window.DK={isAdminAuthed:()=>true,canPermission:()=>true,getCurrentAdminUser:()=>({userId:'u'}),getItems:()=>[],getOrders:()=>[{id:'A',order_no:'DK-01',customer_name:'測試客人',status:'confirmed',items:[{name:'超長商品規格測試 RTX 顯示卡 1234567890123456789012345678901234567890',qty:1}]}],fetchV2DataFromSupabase:async()=>true};window.stage7IsAdminRole=()=>true;window.stage7Rpc=async()=>({ok:true,data:p});},product);
   await page.addScriptTag({content:fs.readFileSync('admin-store-workspace.js','utf8')});
   assert.equal(await page.locator('#storeOpen').evaluate(e=>e.closest('#storeMainEntry,#storeSidebarEntry').id),width>=1100?'storeSidebarEntry':'storeMainEntry');
   assert.equal(await page.locator('#storeOpen').count(),1);
   if(width>=1100){
    const nav=await page.locator('nav.admin-nav').boundingBox(),entry=await page.locator('#storeOpen').boundingBox();
    assert.ok(entry.x>=nav.x&&entry.x+entry.width<=nav.x+nav.width+1);
    assert.ok(entry.y>=nav.y);
    await page.setViewportSize({width:1099,height:844});
    await page.waitForFunction(()=>document.querySelector('#storeMainEntry #storeOpen'));
    await page.setViewportSize({width:1100,height:844});
    await page.waitForFunction(()=>document.querySelector('#storeSidebarEntry #storeOpen'));
    await page.setViewportSize({width,height:844});
   }
   await page.locator('#storeOpen').click();assert.equal(await page.locator('#storeModes button').count(),6);
   await page.locator('#storeCode').fill('SSD');await page.locator('#storeCode').press('Enter');
   await page.waitForFunction(()=>document.getElementById('storeCount').textContent==='1 件');
   assert.equal(await page.locator('#storeCode').evaluate(e=>e===document.activeElement),true);
   assert.equal(await page.locator('#storeWorkspace').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
   assert.equal(await page.locator('#storeCheckout').isDisabled(),true);
   await page.locator('[data-mode=assembly]').click();
   await page.locator('#storeAssemblyList').getByText('測試客人').waitFor();
   assert.equal(await page.locator('#storeWorkspace').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
   if(width===390)assert.equal(await page.locator('#storeCode').evaluate(e=>e===document.activeElement),false);
   await page.locator('#storeCode').fill('測試客人');assert.equal(await page.locator('#storeAssemblyList button').count(),1);
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
test('assembly shows active orders and supports customer/parts/name search, scan exact order and direct navigation without writes',async()=>{
 const s=setup(),{w,el,calls,nav}=s;
 const list=[
  {id:'A',order_no:'DK-A001',customer_name:'王小明',status:'confirmed',sales_type:'整機',date:'2026-11-29',items:[{name:'Crucial E100 1TB SSD',qty:1}]},
  {id:'B',order_no:'DK-A0012',customer_name:'陳先生',status:'pending',sales_type:'升級',date:'2026-11-30',items:[{name:'RTX 3070',qty:1}]},
  {id:'C',order_no:'OLD',customer_name:'王小明',status:'completed',date:'2026-11-30',items:[]},
  {id:'D',order_no:'SHIP',customer_name:'王小明',status:'shipped',items:[]},
  {id:'E',order_no:'VOID',customer_name:'取消',status:'cancelled',items:[]},
  ...Array.from({length:12},(_,i)=>({id:'X'+i,order_no:'X'+i,customer_name:'測試'+i,status:'paid',items:[]}))
 ];
 let refreshed=0;
 w.DK.getOrders=()=>list;w.DK.fetchV2DataFromSupabase=async()=>{refreshed++;return true;};
 const change=q=>{el('storeCode').value=q;el('storeCode').dispatchEvent(new w.Event('input'));};
 try{
  el('storeOpen').click();el('storeModes').querySelector('[data-mode=assembly]').click();await tick();
  assert.equal(el('storeAssemblyOrders').hidden,false);assert.match(el('storeAssemblyCount').textContent,/14 筆/);assert.equal(el('storeAssemblyList').querySelectorAll('button').length,12);
  el('storeAssemblyMore').click();assert.equal(el('storeAssemblyList').querySelectorAll('button').length,14);
  change('王小明');assert.match(el('storeAssemblyList').textContent,/DK-A001/);assert.doesNotMatch(el('storeAssemblyList').textContent,/OLD|SHIP/);
  change('Crucial 1TB');assert.equal(el('storeAssemblyList').querySelectorAll('button').length,1);
  change('DK-A001');el('storeCode').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));assert.equal(el('storeAssemblyList').querySelectorAll('button').length,1);assert.doesNotMatch(el('storeAssemblyList').textContent,/DK-A0012/);
  el('storeAssemblyRefresh').click();await tick();assert.equal(refreshed,2);
  el('storeAssemblyList').querySelector('button').click();await tick();assert.deepEqual(nav,[['A','assembly']]);assert.equal(el('storeWorkspace').open,false);assert.equal(calls.length,0);
  el('storeOpen').click();assert.equal(el('storeAssemblyOrders').hidden,true);
 }finally{s.dom.window.close();}
});
