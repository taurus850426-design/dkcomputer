const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const {parse}=require('../store-scan-code.js'),read=f=>fs.readFileSync(f,'utf8');
test('strict labelled compound scans extract S/N and P/N without accepting malformed or ambiguous payloads',()=>{
 assert.deepEqual(parse('SN:2533EADBA119 PN:CT1000E100SSD8'),{kind:'serial',serial:'2533EADBA119',part:'CT1000E100SSD8'});
 assert.deepEqual(parse('P/N: A1-23; S/N: aBc9'),{kind:'serial',part:'A1-23',serial:'aBc9'});
 assert.deepEqual(parse('SN: ABC'),{kind:'serial',serial:'ABC',part:''});
 assert.deepEqual(parse('4711085937841'),{kind:'plain',code:'4711085937841'});
 for(const v of ['SN:A PN:','SN:A SN:B','PN:A','SN:A PN:A','SN:A PN:B extra','SN:A PN:B PN:C','SN:中文 PN:B','x y','SN:'+'X'.repeat(121)])assert.equal(parse(v).kind,'invalid',v);
});
test('first compound scan recommends correct existing item and later scans store only unique serials; checkout never binds unknown S/N',async()=>{
 const dom=new JSDOM(read('admin.html'),{url:'https://fixture.invalid',runScripts:'outside-only'}),w=dom.window,d=w.document,el=id=>d.getElementById(id),calls=[],external=[];
 const item={id:'E100',name:'美光 Crucial E100 1TB/M.2 PCIe Gen4',sku:'E100-SKU',qty_on_hand:2,condition:'NEW'};
 w.confirm=()=>true;w.DK={isAdminAuthed:()=>true,canPermission:()=>true,getCurrentAdminUser:()=>({userId:'admin'}),getItems:()=>[item,{...item,id:'WRONG',name:'Crucial E100 2TB SSD',sku:'WRONG'}],fetchV2DataFromSupabase:async()=>true};
 w.stage7IsAdminRole=()=>true;
 w.fetch=async()=>({ok:true,json:async()=>JSON.parse(read('data/product-barcode-reference.json'))});
 w.callBackofficeEdgeFunction=async(name,p)=>{external.push(p);return {ok:true,data:{status:'not_found',candidates:[]}};};
 const existing={kind:'serial',item_id:'E100',name:item.name,sku:item.sku,qty:2,price:2000,category:'SSD',sellable:true,serial_available:true,serial_no:'2533EADBA119'};
 w.stage7Rpc=async(name,args)=>{calls.push({name,args});if(name==='backoffice_store_register_stock_codes')return {ok:true,data:{item_id:item.id,name:item.name,qty_on_hand:2,added:args.p_serials.length}};if(name==='backoffice_store_scan')return {ok:true,data:args.p_code===existing.serial_no?existing:{kind:'unknown'}};return {ok:true};};
 const dialog=el('storeWorkspace');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
 for(const f of ['store-scan-code.js','admin-barcode-lookup.js','admin-store-receipt.js','admin-store-workspace.js'])w.eval(read(f));
 const tick=()=>new Promise(r=>setTimeout(r,30));
 const scan=(id,code)=>{el(id).value=code;el(id).dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));};
 const compound='SN:2533EADBA119 PN:CT1000E100SSD8';
 try{
  el('storeOpen').click();el('storeModes').querySelector('[data-mode=receive]').click();el('storeReceiptBackfill').click();
  scan('receiptBarcode',compound);await tick();
  assert.equal(el('receiptIdentity').value,'serial');
  assert.match(el('receiptParsed').textContent,/2533EADBA119.*CT1000E100SSD8/);
  assert.match(el('receiptChoices').textContent,/E100 1TB/);assert.doesNotMatch(el('receiptChoices').textContent,/2TB/);
  assert.equal(calls.length,0);assert.equal(external.length,0);
  el('receiptChoices').querySelector('button').click();
  assert.match(el('receiptSerials').textContent,/2533EADBA119/);
  scan('receiptSerial',compound);assert.match(el('receiptStatus').textContent,/重複/);
  scan('receiptSerial','SN:OTHER PN:DIFFERENT');assert.match(el('receiptStatus').textContent,/P\/N.*不符/);
  scan('receiptSerial','SN:SECOND PN:CT1000E100SSD8');assert.match(el('receiptTotal').textContent,/2 個序號/);
  el('receiptConfirmed').checked=true;el('receiptConfirmed').dispatchEvent(new w.Event('change'));el('receiptSubmit').click();await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].args)),{p_item_id:'E100',p_barcode:null,p_serials:['2533EADBA119','SECOND']});
  // Original reported workflow: inventory item selected before scanning the complex label.
  el('receiptSearch').value='美光';el('receiptSearch').dispatchEvent(new w.Event('input'));el('receiptChoices').querySelector('button').click();
  scan('receiptSerial',compound);assert.match(el('receiptSerials').textContent,/2533EADBA119/);
  el('receiptReset').click();
  scan('receiptBarcode','SN:PRIVATE-UNIT-SN PN:UNKNOWN12345');await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(external[0])),{code:'UNKNOWN12345',kind:'part'});
  assert.equal(external.length,1);el('receiptRescan').click();
  el('storeModes').querySelector('[data-mode=checkout]').click();
  scan('storeCode',compound);await tick();assert.equal(el('storeCount').textContent,'1 件');
  scan('storeCode',compound);await tick();assert.equal(el('storeCount').textContent,'1 件');assert.match(el('storeMessage').textContent,/不重複/);
  scan('storeCode','SN:NOT-REGISTERED PN:CT1000E100SSD8');await tick();assert.equal(el('storeCount').textContent,'1 件');assert.match(el('storeMessage').textContent,/個別 S\/N/);
  el('storeSearch').value='E100';el('storeSearch').dispatchEvent(new w.Event('input'));assert.doesNotMatch(el('storeSearchResults').textContent,/綁定/);
  assert.equal(calls.at(-1).args.p_code,'NOT-REGISTERED');assert.equal(external.length,1);
 }finally{w.close();}
});
