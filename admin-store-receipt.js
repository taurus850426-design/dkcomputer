(function(w){
'use strict';
const d=w.document,el=id=>d.getElementById(id),panel=el('storeDirectReceipt');if(!panel)return;
const ascii=x=>/^[!-~]{1,120}$/.test(String(x||'').trim());
const norm=x=>String(x||'').trim().toUpperCase();
const conditionLabel=x=>({NEW:'全新',USED:'中古',REFURB:'整新'}[x]||x||'未標示');
const user=()=>w.DK?.getCurrentAdminUser?.()?.userId||'';
const authorized=()=>w.DK?.isAdminAuthed?.()===true&&w.stage7IsAdminRole?.()===true&&!!user();
const key=()=> 'dk_store_receipt_pending_v1:'+user();
let active=false,direct=true,barcode='',product=null,newItem=null,serials=[],busy=false,pending=null,actor='';
const msg=(value,error=false)=>{el('receiptStatus').textContent=value;el('receiptStatus').dataset.error=String(error);};
const make=(tag,value,cls)=>{const e=d.createElement(tag);e.textContent=value;if(cls)e.className=cls;return e;};
const button=(label,fn)=>{const b=make('button',label,'btn btn-ghost btn-sm');b.type='button';b.addEventListener('click',fn);return b;};
function focus(){if(active&&direct&&!busy&&!pending)(product||newItem?el('receiptSerial'):el('receiptBarcode')).focus();}
function resetConfirm(){el('receiptConfirmed').checked=false;}
function render(){
 const locked=busy||!!pending;
 const selected=!!product||!!newItem;
 el('receiptUnknown').hidden=!barcode||selected;
 el('receiptDetails').hidden=!selected&&!pending;
 el('receiptProduct').textContent=product?product.name+'｜'+conditionLabel(product.condition)+'｜目前庫存 '+(product.qty??product.qty_on_hand??0):newItem?'新商品：'+newItem.name+'（尚未建檔）':'';
 const cost=Number(el('receiptCost').value);
 el('receiptTotal').textContent=serials.length+' 件｜本批成本 NT$ '+(Number.isFinite(cost)&&cost>0?Number((cost*serials.length).toFixed(2)).toLocaleString('zh-TW'):'—');
 const list=el('receiptSerials');list.replaceChildren();
 for(const sn of serials){const chip=make('span',sn);const b=button('移除',()=>{if(locked)return;serials=serials.filter(s=>s!==sn);resetConfirm();render();focus();});b.disabled=locked;chip.append(b);list.append(chip);}
 for(const id of ['receiptBarcode','receiptFind','receiptSearch','receiptName','receiptCategory','receiptPrice','receiptUseNew','receiptSerial','receiptAddSerial','receiptCost','receiptFunding','receiptNote','receiptConfirmed','receiptReset','receiptRescan','storeReceiptDirect','storeReceiptPurchase'])el(id).disabled=locked;
 el('receiptBarcode').readOnly=!!barcode;el('receiptRescan').hidden=!barcode;
 el('receiptSubmit').textContent=pending?'重試／核對原入庫':'確認入庫';
 el('receiptSubmit').disabled=busy||(!pending&&(!selected||!serials.length||!Number.isFinite(cost)||cost<=0||Math.round(cost*100)/100!==cost||!el('receiptConfirmed').checked));
}
function reset(){
 barcode='';product=null;newItem=null;serials=[];el('receiptBarcode').value='';el('receiptSerial').value='';el('receiptSearch').value='';el('receiptName').value='';el('receiptPrice').value='';el('receiptCost').value='';el('receiptNote').value='';el('receiptFunding').value='hala';el('receiptNew').open=false;el('receiptChoices').replaceChildren();resetConfirm();render();
}
function restore(){
 pending=null;
 try{const x=JSON.parse(w.localStorage.getItem(key())||'null');if(x?.id&&x?.payload?.barcode&&Array.isArray(x.payload.serials))pending=x;}catch(_){}
 if(pending){const p=pending.payload;barcode=p.barcode;product=pending.product;newItem=p.new_item;serials=p.serials.slice();el('receiptBarcode').value=barcode;el('receiptCost').value=p.unit_cost;el('receiptFunding').value=p.funding_owner;el('receiptNote').value=p.note||'';el('receiptConfirmed').checked=true;msg('上一筆入庫結果待確認；請重試／核對原入庫，勿重新掃碼入庫。',true);}
 render();
}
function clearRecord(id){try{const saved=JSON.parse(w.localStorage.getItem(key())||'null');if(saved?.id===id)w.localStorage.removeItem(key());}catch(_){}}
function beforeLeave(){
 if(!active||!direct)return true;
 if(busy||pending){msg('請先核對此筆入庫結果，避免重複入庫。',true);return false;}
 if(barcode&&!w.confirm('這批尚未入庫，確定清空？'))return false;
 reset();return true;
}
function applyMode(){
 el('storeReceiptModes').hidden=!active;
 panel.hidden=!active||!direct;
 el('storeGenericScan').hidden=active&&direct;
 el('storePurchaseList').hidden=!active||direct;
 if(active){el('storeModeHint').textContent=direct?'先掃商品共用條碼，再掃每件序號。':'掃描或輸入叫貨單編號，再使用原本的到貨與序號登記。';el('storeMessage').textContent='';el('storeResult').replaceChildren();}
 el('storeReceiptDirect').className='btn '+(direct?'btn-primary':'btn-ghost');el('storeReceiptPurchase').className='btn '+(!direct?'btn-primary':'btn-ghost');
 if(active){if(direct)focus();else el('storeCode').focus();}
}
function activate(on){
 active=on;if(!on){direct=true;el('storeReceiptModes').hidden=true;panel.hidden=true;el('storeGenericScan').hidden=false;return;}
 actor=user();direct=true;reset();msg('');restore();
 const select=el('receiptCategory');select.replaceChildren(new w.Option('請選擇分類',''));const cats=w.DKPurchaseBridge?.getCategories?.()||['處理器','主機板','記憶體','硬碟','SSD','顯示卡','電源供應器','機殼','散熱','水冷','周邊','其他'];for(const c of cats)select.add(new w.Option(c,c));
 applyMode();
}
function choices(){
 const host=el('receiptChoices');host.replaceChildren();const q=norm(el('receiptSearch').value);if(!q)return;
 for(const item of (w.DK.getItems?.()||[]).filter(x=>norm(x.name+' '+x.sku+' '+x.spec).includes(q)).slice(0,16)){
  const row=make('div',item.name+'｜'+conditionLabel(item.condition)+'｜'+(item.sku||'無 SKU')+'｜庫存 '+(item.qty_on_hand||0),'store-search-choice');
  row.append(button('選取既有品項',()=>{if(busy||pending||!barcode||product||newItem||!authorized())return;product={item_id:item.id,name:item.name,qty:item.qty_on_hand,sku:item.sku,condition:item.condition};resetConfirm();render();msg('已選取；確認入庫時才儲存條碼綁定。');focus();}));host.append(row);
 }
}
async function find(){
 if(busy||pending||barcode||!authorized()||!active||!direct)return;
 const code=el('receiptBarcode').value.trim();if(!ascii(code)){msg('請切換英文輸入法（Win + 空白鍵 → ENG），重新掃商品共用條碼。',true);return;}
 busy=true;render();msg('辨識商品中…');
 try{const r=await w.stage7Rpc('backoffice_store_scan',{p_code:code});
  if(!authorized()||actor!==user())return;
  if(!r?.ok){msg(r?.error||'查詢失敗',true);return;}
  if(r.data?.kind==='product'){barcode=norm(code);product={...r.data,condition:(w.DK.getItems?.()||[]).find(i=>i.id===r.data.item_id)?.condition};msg('已找到商品，請逐件掃側邊 S/N。');}
  else if(r.data?.kind==='unknown'){barcode=norm(code);msg('這個條碼尚未綁定；請搜尋既有品項，找不到再建立新品項。');}
  else msg('掃到已知序號或不明條碼，請改掃盒背 EAN／商品共用條碼。',true);
 }catch(_){msg('條碼查詢失敗，請重試。',true);}finally{busy=false;render();if(barcode&&!product)el('receiptSearch').focus();else focus();}
}
function addSerial(){
 if(busy||pending||!active||!direct||(!product&&!newItem))return;
 const sn=el('receiptSerial').value.trim();
 if(!ascii(sn)){msg('序號格式不正確；請切換 ENG 後重掃。',true);return;}
 if(norm(sn)===barcode||norm(sn)===norm(product?.sku)){msg('這是商品共用條碼；請掃側邊個別 S/N。',true);return;}
 if(serials.some(s=>norm(s)===norm(sn))){msg('此序號已加入，不會重複計入。',true);el('receiptSerial').value='';focus();return;}
 if(serials.length>=1000){msg('每批最多 1000 件。',true);return;}
 serials.push(sn);el('receiptSerial').value='';resetConfirm();render();msg('已加入 '+sn+'；尚未正式入庫。');focus();
}
async function submit(){
 if(busy||!authorized()||actor!==user()||!active||!direct)return;
 if(!pending){
  const cost=Number(el('receiptCost').value);if(!barcode||(!product&&!newItem)||!serials.length||!Number.isFinite(cost)||cost<=0||Math.round(cost*100)/100!==cost||!el('receiptConfirmed').checked)return;
  try{if(w.localStorage.getItem(key())){restore();return;}}catch(_){msg('無法建立防重複入庫紀錄。',true);return;}
  if(!w.confirm('確認本批為未入庫的新到貨？將正式增加 '+serials.length+' 件庫存並登記成本及序號。'))return;
  const payload={barcode,item_id:product?.item_id||null,new_item:newItem,serials:serials.slice(),unit_cost:cost,funding_owner:el('receiptFunding').value,note:el('receiptNote').value,confirmed:true};
  pending={id:w.crypto.randomUUID(),payload,product};
  try{w.localStorage.setItem(key(),JSON.stringify(pending));}catch(_){pending=null;msg('無法保存防重複入庫紀錄，未送出。',true);return;}
 }
 const attempt=pending;busy=true;render();msg('正在確認正式入庫…');
 try{
  const r=await w.stage7Rpc('backoffice_store_direct_receipt',{p_request_id:attempt.id,p_payload:attempt.payload});
  if(!authorized()||actor!==user())return;
  if(!r?.ok||!r.data?.ledger_id){
   if(r?.status===400&&!r.resultUnknown&&!r.notAuthenticated&&!r.forbidden){pending=null;clearRecord(attempt.id);resetConfirm();msg(r.error||'入庫被拒絕，請核對。',true);}
   else msg((r?.error||'入庫結果未確認')+'；請重試／核對原入庫，勿另開同一批。',true);
   return;
  }
  pending=null;clearRecord(attempt.id);reset();msg('入庫成功：'+r.data.name+' ＋'+r.data.qty+' 件｜目前庫存 '+r.data.qty_on_hand);
  try{await w.DK.fetchV2DataFromSupabase?.();w.__adminV2Refresh?.();}catch(_){msg('入庫成功，畫面尚未刷新；請重新整理，不要再入庫。');}
 }catch(_){msg('入庫結果待確認，請按原入庫重試，不會重複入庫。',true);}finally{busy=false;render();focus();}
}
function enter(id,fn){el(id).addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopPropagation();fn();}});}
el('storeReceiptDirect').addEventListener('click',()=>{if(busy||pending||direct)return;direct=true;applyMode();});
el('storeReceiptPurchase').addEventListener('click',()=>{if(!direct||!beforeLeave())return;direct=false;applyMode();});
el('receiptFind').addEventListener('click',find);enter('receiptBarcode',find);
el('receiptSearch').addEventListener('input',choices);el('receiptUseNew').addEventListener('click',()=>{if(busy||pending||!barcode||product||newItem||!authorized())return;const name=el('receiptName').value.trim(),category=el('receiptCategory').value,price=el('receiptPrice').value;if(!name||!category||(price&&(!Number.isSafeInteger(Number(price))||Number(price)<=0))){msg('請填商品名稱、分類及有效售價（可留空）。',true);return;}newItem={name,category,price_list:price||null};render();msg('尚未建檔；確認入庫時才正式建立。');focus();});
el('receiptAddSerial').addEventListener('click',addSerial);enter('receiptSerial',addSerial);
function resetDraft(){if(!busy&&!pending&&w.confirm('清空本次未入庫資料？')){reset();msg('');focus();}}
el('receiptReset').addEventListener('click',resetDraft);el('receiptRescan').addEventListener('click',resetDraft);
['receiptCost','receiptFunding','receiptNote'].forEach(id=>el(id).addEventListener('input',()=>{resetConfirm();render();}));el('receiptConfirmed').addEventListener('change',render);el('receiptSubmit').addEventListener('click',submit);
w.addEventListener('beforeunload',e=>{if(active&&direct&&(busy||pending||barcode)){e.preventDefault();e.returnValue='';}});
w.DKDirectReceipt={activate,beforeLeave,focus,isDirect:()=>active&&direct};
})(window);
