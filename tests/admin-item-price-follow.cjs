const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
test('price following requires a saved new item, explicit candidate confirmation, and protects unsaved changes',async()=>{
 const dom=new JSDOM(fs.readFileSync('admin.html','utf8'),{runScripts:'outside-only',url:'https://fixture.invalid'}),w=dom.window,d=w.document,modal=d.getElementById('itemEditorModal'),el=id=>modal.querySelector('#'+id),calls=[];
 let item={id:'A',name:'SSD 512GB',spec:'SSD 512GB',category:'硬碟',condition:'NEW',price_list:1500,cost_unit:1000,price_floor:1100},binding=null,confirm=false;
 const p={id:'cp-7-11111111111111111111',name:'SSD 512GB /Gen3',price:1600,category:7};
 w.confirm=()=>confirm;w.stage7IsAdminRole=()=>true;w.DK={findItemById:()=>item,fetchV2DataFromSupabase:async()=>true};
 w.stage7Rpc=async(name,args)=>{calls.push({name,args});if(name.endsWith('_get'))return {ok:true,data:{binding}};if(name.endsWith('_search'))return {ok:true,data:{candidates:[p]}};if(name.endsWith('_set')){item={...item,price_list:p.price};binding={enabled:true,status:'following',catalog_name:p.name,last_price:p.price};return {ok:true,data:{price:p.price}};}if(name.endsWith('_stop')){binding={...binding,enabled:false,status:'fixed'};return {ok:true,data:{ok:true}};}};
 w.eval(fs.readFileSync('admin-item-price-follow.js','utf8'));const tick=()=>new Promise(r=>setTimeout(r,20));
 try{
 el('itemCategory').innerHTML='<option>硬碟</option>';el('itemCategory').value='硬碟';el('itemName').value=item.name;el('itemCondition').value='NEW';el('itemPriceList').value=item.price_list;el('itemCost').value=item.cost_unit;el('itemPriceFloor').value=item.price_floor;
 modal.dataset.itemId='A';modal.hidden=false;await tick();
 assert.equal(el('itemPriceFollow').hidden,false);
 el('itemPriceFollowQuery').value='SSD';el('itemPriceFollowSearch').click();await tick();
 let b=el('itemPriceFollowCandidates').querySelector('button');b.click();await tick();assert.equal(calls.filter(c=>c.name.endsWith('_set')).length,0);
 confirm=true;el('itemName').value='edited';b.click();await tick();assert.equal(calls.filter(c=>c.name.endsWith('_set')).length,0);
 el('itemName').value=item.name;b.click();await tick();assert.equal(calls.filter(c=>c.name.endsWith('_set')).length,1);assert.equal(el('itemPriceList').value,'1600');assert.match(el('itemPriceFollowMode').textContent,/跟隨/);
 el('itemPriceFollowStop').click();await tick();assert.match(el('itemPriceFollowMode').textContent,/固定/);
 el('itemCondition').value='USED';el('itemCondition').dispatchEvent(new w.Event('change'));await tick();assert.equal(el('itemPriceFollow').hidden,true);
 }finally{w.close();}
});
