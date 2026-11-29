(function(w){
'use strict';
const d=w.document,modal=d.getElementById('itemEditorModal'),root=d.getElementById('itemPriceFollow');if(!modal||!root)return;
const el=id=>modal.querySelector('#'+id),id=()=>modal.dataset.itemId||'',rpc=(name,args)=>w.stage7Rpc(name,args);
const status=(s)=>el('itemPriceFollowStatus').textContent=s;
const modes={fixed:'固定售價',following:'跟隨原價屋',stale_source:'等待新來源',manual_price:'已手動調價，停止跟價',identity_changed:'商品規格已更動，停止跟價',missing_product:'來源下架或不唯一，停止跟價',source_changed:'原價屋規格變動，停止跟價',below_cost:'低於成本／最低價，停止跟價',large_change:'價格變動超過 20%，待核對'};
let gen=0,busy=false;
function valid(){return !modal.hidden&&w.stage7IsAdminRole?.()===true&&!!id()&&el('itemCondition').value==='NEW';}
function current(t,itemId){return t===gen&&valid()&&id()===itemId;}
async function reload(){
 const t=++gen,itemId=id();root.hidden=!valid();root.open=false;el('itemPriceFollowCandidates').replaceChildren();el('itemPriceFollowStop').hidden=true;el('itemPriceFollowMode').textContent='固定售價';el('itemPriceFollowSearch').disabled=true;
 if(!valid())return;
 el('itemPriceFollowQuery').value='';status('讀取售價模式…');
 try{const r=await rpc('backoffice_price_follow_get',{p_item_id:itemId});if(!current(t,itemId))return;if(!r?.ok){status(r?.error||'讀取失敗');return;}
 const b=r.data?.binding;el('itemPriceFollowMode').textContent=modes[b?.status||'fixed']||'待核對';el('itemPriceFollowStop').hidden=!b?.enabled;
 status(b?[b.catalog_name,'上次確認價 NT$ '+b.last_price,b.checked_at?'檢查：'+new Date(b.checked_at).toLocaleString('zh-TW'):''].filter(Boolean).join('｜'):'尚未選擇跟價品項；目前售價保持不變。');el('itemPriceFollowSearch').disabled=false;
 }catch(_){if(current(t,itemId))status('讀取失敗，售價維持不變。');}
}
function editableIdentity(item){
 const original=(item.name===item.spec||!String(item.spec||'').trim())?(item.name||item.spec||''):[item.name,item.spec].filter(Boolean).join(' ').trim();
 return el('itemName').value.trim()===original.trim()&&el('itemCategory').value===item.category&&el('itemCondition').value===item.condition
 &&Number(el('itemPriceList').value||0)===Number(item.price_list||0)&&Number(el('itemCost').value||0)===Number(item.cost_unit||0)&&Number(el('itemPriceFloor').value||0)===Number(item.price_floor||0);
}
async function choose(p,t,itemId){
 const item=w.DK?.findItemById?.(itemId);
 if(busy||!current(t,itemId)||!item||!editableIdentity(item)){status('請先儲存原品項的名稱／分類／成本／售價修改，再設定跟價。');return;}
 if(!w.confirm('確認品牌、型號、容量、版本及品相完全相符？\n庫存：'+item.name+'\n原價屋：'+p.name+'\n售價 NT$ '+p.price+'；啟用後將直接更新建議售價。'))return;
 busy=true;try{const r=await rpc('backoffice_price_follow_set',{p_item_id:itemId,p_catalog_id:p.id,p_catalog_name:p.name,p_catalog_price:p.price,p_expected_price:item.price_list??null,p_expected_name:item.name});
 if(!current(t,itemId))return;if(!r?.ok){status(r?.error||'未確認成功，請重新開啟核對。');return;}
 el('itemPriceList').value=String(r.data.price);await w.DK.fetchV2DataFromSupabase?.();w.__adminV2Refresh?.();await reload();if(id()===itemId)root.open=true;
 }catch(_){if(current(t,itemId))status('設定結果待核對，請重新開啟品項。');}finally{busy=false;}
}
async function search(){
 const itemId=id(),q=el('itemPriceFollowQuery').value.trim(),t=++gen;
 if(!valid()||busy||q.length<2){status('請輸入至少兩個字元的完整型號。');return;}
 const host=el('itemPriceFollowCandidates');host.replaceChildren();status('查詢已驗證的原價屋型錄…');
 try{const r=await rpc('backoffice_price_follow_search',{p_item_id:itemId,p_query:q});if(!current(t,itemId))return;
 if(!r?.ok){status(r?.error||'查詢失敗，原價保留。');return;}
 const rows=r.data?.candidates||[];status(rows.length?'請逐一核對完整規格；不會自動選取。':'無完全相符候選，請更換搜尋詞或保留固定售價。');
 for(const p of rows){const row=d.createElement('div');row.className='store-search-choice';const name=d.createElement('span');name.textContent=p.name+'｜NT$ '+p.price;const b=d.createElement('button');b.type='button';b.className='btn btn-ghost btn-sm';b.textContent='確認跟價';b.addEventListener('click',()=>choose(p,t,itemId));row.append(name,b);host.append(row);}
 }catch(_){if(current(t,itemId))status('查詢失敗，原價保留。');}
}
el('itemPriceFollowSearch').addEventListener('click',search);
el('itemPriceFollowQuery').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();search();}});
el('itemPriceFollowStop').addEventListener('click',async()=>{const itemId=id(),t=gen;if(!valid()||busy)return;busy=true;try{const r=await rpc('backoffice_price_follow_stop',{p_item_id:itemId});if(current(t,itemId)){if(r?.ok){await reload();root.open=true;}else status(r?.error||'停止結果未確認');}}catch(_){if(current(t,itemId))status('停止結果待核對，請重新開啟品項。');}finally{busy=false;}});
el('itemCondition').addEventListener('change',reload);
new MutationObserver(reload).observe(modal,{attributes:true,attributeFilter:['hidden','data-item-id']});
})(window);
