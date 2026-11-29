const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const html=fs.readFileSync('admin.html','utf8'),read=f=>fs.readFileSync(f,'utf8');
const tick=()=>new Promise(r=>setTimeout(r,25));
test('scan form: IME rejection, two-step direct receipt, duplicates, retry, purchase path',async()=>{
 const dom=new JSDOM(html,{url:'https://fixture.invalid',runScripts:'outside-only'}),w=dom.window,d=w.document,el=id=>d.getElementById(id),calls=[];let attempts=0;
 const product={kind:'product',item_id:'SSD',name:'Example SSD',sku:'SKU-SSD',qty:0,price:1500};
 w.confirm=()=>true;w.DK={isAdminAuthed:()=>true,canPermission:()=>true,getCurrentAdminUser:()=>({userId:'admin'}),getItems:()=>[{id:'SSD',name:'Example SSD',sku:'SKU-SSD',qty_on_hand:0}],getOrders:()=>[],loadPurchaseOrdersRaw:()=>[{id:'P',orderNo:'PO1'}],fetchV2DataFromSupabase:async()=>true};w.stage7IsAdminRole=()=>true;
 w.stage7Rpc=async(name,args)=>{calls.push({name,args});if(name==='backoffice_store_scan')return {ok:true,data:args.p_code==='4710000000001'?product:{kind:'unknown'}};if(name==='backoffice_store_direct_receipt'){attempts++;return attempts===1?{ok:false,resultUnknown:true,error:'timeout'}:{ok:true,data:{ledger_id:'L',name:'Example SSD',qty:2,qty_on_hand:2}};}return {ok:true};};
 const dialog=el('storeWorkspace');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
 w.eval(read('admin-store-receipt.js'));w.eval(read('admin-store-workspace.js'));
 const scan=(id,code)=>{el(id).value=code;el(id).dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));};
 try{
  el('storeOpen').click();el('storeModes').querySelector('[data-mode=receive]').click();
  assert.equal(el('storeDirectReceipt').hidden,false);assert.equal(el('storeGenericScan').hidden,true);
  scan('receiptBarcode','ㄅㄆㄇ');await tick();assert.match(el('receiptStatus').textContent,/ENG/);assert.equal(calls.length,0);
  scan('receiptBarcode','4710000000001');await tick();assert.equal(el('receiptDetails').hidden,false);assert.equal(d.activeElement.id,'receiptSerial');
  scan('receiptSerial','4710000000001');assert.match(el('receiptStatus').textContent,/共用條碼/);
  scan('receiptSerial','SN-A');scan('receiptSerial','sn-a');assert.match(el('receiptStatus').textContent,/重複/);
  scan('receiptSerial','SN-B');assert.match(el('receiptTotal').textContent,/2 件/);
  assert.equal(calls.filter(c=>c.name.includes('direct_receipt')).length,0);
  el('receiptCost').value='1000';el('receiptCost').dispatchEvent(new w.Event('input'));el('receiptConfirmed').checked=true;el('receiptConfirmed').dispatchEvent(new w.Event('change'));
  el('receiptSubmit').click();await tick();assert.match(el('receiptStatus').textContent,/核對/);assert.equal(el('receiptBarcode').disabled,true);
  el('storeReceiptPurchase').click();assert.equal(el('storeDirectReceipt').hidden,false);
  el('receiptSubmit').click();await tick();assert.match(el('receiptStatus').textContent,/入庫成功/);
  const reqs=calls.filter(c=>c.name.includes('direct_receipt'));assert.equal(reqs.length,2);assert.deepEqual(reqs[0].args,reqs[1].args);
  scan('receiptBarcode','UNKNOWN-EAN');await tick();assert.equal(el('receiptUnknown').hidden,false);
  el('receiptSearch').value='Example';el('receiptSearch').dispatchEvent(new w.Event('input'));el('receiptChoices').querySelector('button').click();assert.equal(el('receiptDetails').hidden,false);
  el('receiptReset').click();scan('receiptBarcode','UNKNOWN-EAN');await tick();el('receiptName').value='New item';el('receiptCategory').value='硬碟';el('receiptUseNew').click();assert.match(el('receiptProduct').textContent,/新商品/);assert.equal(reqs.length,2);
  el('receiptReset').click();el('storeReceiptPurchase').click();assert.equal(el('storeDirectReceipt').hidden,true);assert.equal(el('storeGenericScan').hidden,false);scan('storeCode','PO1');await tick();assert.match(el('storeResult').textContent,/PO1/);
 }finally{dom.window.close();}
});
test('direct receipt panel fits desktop and mobile and preserves scan focus',async()=>{
 const {chromium}=require('playwright'),packaged=process.env.DK_TEST_CHROME?null:require('@sparticuz/chromium');
 const browser=await chromium.launch({executablePath:process.env.DK_TEST_CHROME||await packaged.executablePath(),args:packaged?.args||['--no-sandbox','--disable-dev-shm-usage']});
 try{const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
 for(const width of [1440,390]){
  await page.goto('about:blank');await page.setViewportSize({width,height:844});await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
  for(const f of ['styles.css','admin-wide.css','admin-theme.css','admin-store-workspace.css'])await page.addStyleTag({content:read(f)});
  await page.evaluate(()=>{document.getElementById('panel').hidden=false;window.DK={isAdminAuthed:()=>true,canPermission:()=>true,getCurrentAdminUser:()=>({userId:'u'}),getItems:()=>[]};window.stage7IsAdminRole=()=>true;window.stage7Rpc=async()=>({ok:true,data:{kind:'product',item_id:'A',name:'Example SSD',sku:'A',qty:0}});});
  for(const f of ['admin-store-receipt.js','admin-store-workspace.js'])await page.addScriptTag({content:read(f)});
  await page.locator('#storeOpen').click();await page.locator('[data-mode=receive]').click();await page.locator('#receiptBarcode').fill('4710000000001');await page.locator('#receiptBarcode').press('Enter');await page.locator('#receiptSerial').waitFor();
  await page.locator('#receiptSerial').fill('SN-A');await page.locator('#receiptSerial').press('Enter');assert.match(await page.locator('#receiptTotal').textContent(),/1 件/);
  assert.equal(await page.locator('#receiptSerial').evaluate(e=>e===document.activeElement),true);assert.equal(await page.locator('#storeWorkspace').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);assert.equal(await page.locator('#receiptSubmit').isDisabled(),true);
 }
 assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
