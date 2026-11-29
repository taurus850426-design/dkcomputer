const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const html=fs.readFileSync('admin.html','utf8'),read=f=>fs.readFileSync(f,'utf8'),tick=()=>new Promise(r=>setTimeout(r,25));
test('unknown barcode verified suggestions fill draft, existing stock backfill sends no stock receipt or costs',async()=>{
 const dom=new JSDOM(html,{url:'https://fixture.invalid',runScripts:'outside-only'}),w=dom.window,d=w.document,el=id=>d.getElementById(id),calls=[],external=[];
 const inventory={id:'SSD',name:'佰維 NV3500 512G SSD',model:'',sku:'SSD',qty_on_hand:3,condition:'NEW'};
 w.confirm=()=>true;w.DK={isAdminAuthed:()=>true,canPermission:()=>true,getCurrentAdminUser:()=>({userId:'admin'}),getItems:()=>[inventory,{id:'WRONG',name:'BIWIN NV3500 1TB SSD',sku:'WRONG',qty_on_hand:2,condition:'NEW'}],fetchV2DataFromSupabase:async()=>true};w.stage7IsAdminRole=()=>true;
 w.fetch=async()=>({ok:true,json:async()=>JSON.parse(read('data/product-barcode-reference.json'))});
 w.callBackofficeEdgeFunction=async(name,p)=>{external.push(p);return {ok:true,data:{status:'not_found',candidates:[]}};};
 w.stage7Rpc=async(name,args)=>{calls.push({name,args});if(name==='backoffice_store_scan')return {ok:true,data:{kind:'unknown'}};if(name==='backoffice_store_register_stock_codes'||name==='backoffice_store_register_stock_codes_and_name')return {ok:true,data:{item_id:'SSD',name:args.p_new_name||inventory.name,qty_on_hand:3,added:1,already:0}};return {ok:true};};
 const dialog=el('storeWorkspace');dialog.showModal=()=>dialog.setAttribute('open','');dialog.close=()=>dialog.removeAttribute('open');
 for(const f of ['admin-barcode-lookup.js','admin-store-receipt.js','admin-store-workspace.js'])w.eval(read(f));
 const scan=(id,code)=>{el(id).value=code;el(id).dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));};
 try{
  el('storeOpen').click();el('storeModes').querySelector('[data-mode=receive]').click();scan('receiptBarcode','6955914620971');await tick();
  assert.match(el('receiptLookup').textContent,/BIWIN.*512GB/);assert.equal(external.length,0);
  el('receiptLookup').querySelector('button').click();assert.equal(el('receiptName').value,'BIWIN 佰維 NV3500 512GB SSD');assert.equal(el('receiptModel').value,'BNV3500512G-RGX');assert.equal(el('receiptPrice').value,'');assert.match(el('receiptChoices').textContent,/佰維 NV3500/);assert.doesNotMatch(el('receiptChoices').textContent,/1TB/);
  assert.equal(calls.filter(x=>x.name!=='backoffice_store_scan').length,0);
  el('receiptRescan').click();el('storeReceiptBackfill').click();assert.equal(el('receiptHelp').textContent.includes('不會增加庫存'),true);
  scan('receiptBarcode','6955914620971');await tick();el('receiptLookup').querySelector('button').click();assert.match(el('receiptChoices').textContent,/佰維 NV3500/);assert.doesNotMatch(el('receiptChoices').textContent,/1TB/);el('receiptChoices').querySelector('button').click();assert.equal(el('receiptRename').hidden,false);assert.match(el('receiptOldName').textContent,/佰維 NV3500 512G/);assert.equal(el('receiptRenameName').value,'BIWIN 佰維 NV3500 512GB SSD');
  assert.equal(el('receiptCostFields').hidden,true);assert.equal(el('receiptNew').hidden,true);
  scan('receiptSerial','SN-001');el('receiptConfirmed').checked=true;el('receiptConfirmed').dispatchEvent(new w.Event('change'));el('receiptSubmit').click();await tick();
  const writes=calls.filter(x=>x.name!=='backoffice_store_scan');assert.equal(writes.length,1);assert.equal(writes[0].name,'backoffice_store_register_stock_codes_and_name');assert.deepEqual(JSON.parse(JSON.stringify(writes[0].args)),{p_item_id:'SSD',p_barcode:'6955914620971',p_serials:['SN-001'],p_expected_name:inventory.name,p_new_name:'BIWIN 佰維 NV3500 512GB SSD'});assert.match(el('receiptStatus').textContent,/原庫存 3 件（不變）/);
  // User can explicitly decline name changes and keep the original barcode-only RPC.
  scan('receiptBarcode','6955914620971');await tick();el('receiptLookup').querySelector('button').click();el('receiptChoices').querySelector('button').click();
  el('receiptRenameEnabled').click();assert.equal(el('receiptRenameName').disabled,true);
  el('receiptConfirmed').checked=true;el('receiptConfirmed').dispatchEvent(new w.Event('change'));el('receiptSubmit').click();await tick();
  assert.equal(calls.at(-1).name,'backoffice_store_register_stock_codes');assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).args)),{p_item_id:'SSD',p_barcode:'6955914620971',p_serials:[]});
  assert.equal((await w.DKBarcodeLookup.lookup('UNKNOWN-SN')).status,'part_manual');assert.equal(external.length,0);
  await w.DKBarcodeLookup.lookup('4002293401102');assert.deepEqual(JSON.parse(JSON.stringify(external[0])),{code:'4002293401102',kind:'gtin'});
 }finally{dom.window.close();}
});
