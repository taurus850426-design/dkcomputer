(function(w){
'use strict';
const d=w.document,el=id=>d.getElementById(id),panel=el('storeDirectReceipt');if(!panel)return;
const ascii=x=>/^[!-~]{1,120}$/.test(String(x||'').trim());
const norm=x=>String(x||'').trim().toUpperCase();
const conditionLabel=x=>({NEW:'全新',USED:'中古',REFURB:'整新'}[x]||x||'未標示');
const user=()=>w.DK?.getCurrentAdminUser?.()?.userId||'';
const authorized=()=>w.DK?.isAdminAuthed?.()===true&&w.stage7IsAdminRole?.()===true&&!!user();
const key=()=> 'dk_store_receipt_pending_v1:'+user();
let active=false,direct=true,backfill=false,lookupGeneration=0,barcode='',product=null,newItem=null,candidate=null,serials=[],busy=false,pending=null,actor='',identity='barcode',savedLabels=[],batchPart='',stagedSerial='';
const parse=raw=>w.DKStoreScanCode?.parse(raw)||{kind:'plain',code:String(raw||'').trim()};
const serialOnly=()=>identity!=='barcode';
const hasDraft=()=>!!(barcode||product||newItem||serials.length||stagedSerial);
const msg=(value,error=false)=>{el('receiptStatus').textContent=value;el('receiptStatus').dataset.error=String(error);};
const make=(tag,value,cls)=>{const e=d.createElement(tag);e.textContent=value;if(cls)e.className=cls;return e;};
const compact=v=>norm(v).normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
const words=v=>norm(v).normalize('NFKC').match(/[A-Z0-9]+|[\p{Script=Han}]+/gu)||[];
const itemText=x=>[x.name,x.sku,x.spec,x.brand,x.model].filter(Boolean).join(' ');
const capacities=v=>[...norm(v).matchAll(/(\d+(?:\.\d+)?)\s*(TB|GB|T|G)\b/g)].map(m=>Number(m[1])*(m[2].startsWith('T')?1024:1));
function relevance(item,row){
 const hay=compact(itemText(item)),name=compact(row.name),model=compact(row.model),brand=compact(row.brand);
 const terms=words(row.name).filter(t=>/[A-Z]/.test(t)&&/\d/.test(t)&&!/^\d+(GB|TB)$/.test(t));
 const modelHit=!!model&&model.length>=4&&hay.includes(model);
 const termHits=terms.filter(t=>hay.includes(t)).length;
 const nameHit=!!name&&name.length>=5&&hay.includes(name);
 const hasBrand=!!brand&&hay.includes(brand);
 const expected=capacities(row.name+" "+(row.spec||"")),actual=capacities(item.name+" "+(item.spec||""));
 const conflict=expected.length>0&&actual.length>0&&!expected.some(c=>actual.includes(c));
 if(!modelHit&&!termHits&&!nameHit)return 0;
 if(conflict)return 0;
 return (modelHit?100:0)+(nameHit?40:0)+termHits*25+(hasBrand?8:0)+(expected.some(c=>actual.includes(c))?6:0);
}
const button=(label,fn)=>{const b=make('button',label,'btn btn-ghost btn-sm');b.type='button';b.addEventListener('click',fn);return b;};
function focus(){if(active&&direct&&!busy&&!pending)(product||newItem?(identity==='generated'?el('receiptGenerate'):el('receiptSerial')):serialOnly()?(identity==='serial'&&!stagedSerial?el('receiptBarcode'):el('receiptSearch')):el('receiptBarcode')).focus();}
function resetConfirm(){el('receiptConfirmed').checked=false;}
function render(){
 const locked=busy||!!pending;
 const selected=!!product||!!newItem;
 el('receiptIdentity').value=identity;el('receiptIdentity').disabled=locked;
 el('receiptBarcodeFields').hidden=identity==='generated'||(identity==='serial'&&selected);
 el('receiptBarcodeLabel').textContent=identity==='serial'?'1. 可先掃 S/N＋P/N 自動推薦，或直接搜尋庫存':'1. 掃商品共用條碼或 S/N＋P/N';
 el('receiptParsed').hidden=!batchPart&&!stagedSerial;
 el('receiptParsed').textContent=[stagedSerial?'待加入 S/N：'+stagedSerial:'',batchPart?'P/N：'+batchPart:''].filter(Boolean).join('｜');
 el('receiptSerialFields').hidden=identity==='generated';
 el('receiptGenerateFields').hidden=identity!=='generated';
 el('receiptGenerate').disabled=locked||serials.length>=100;
 el('receiptPrintSaved').hidden=!savedLabels.length;el('receiptPrintSaved').disabled=locked;
 el('receiptConditionField').hidden=!serialOnly();
 el('receiptCondition').disabled=locked;
 el('receiptNewSummary').textContent=serialOnly()?'找不到既有品項？建立商品':'找不到既有品項？建立全新品項';
 el('receiptNew').hidden=backfill;el('receiptCostFields').hidden=backfill;
 const renameVisible=backfill&&!!product&&!!candidate?.name;
 el('receiptRename').hidden=!renameVisible;
 el('receiptOldName').textContent=renameVisible?'原名稱：'+product.name:'';
 el('receiptRenameEnabled').disabled=locked;el('receiptRenameName').disabled=locked||!el('receiptRenameEnabled').checked;
 el('receiptLookup').hidden=(!barcode&&!batchPart)||!!newItem||!!product&&(!backfill||!!candidate);
 el('receiptConfirmText').textContent=backfill?'已確認這些是現有庫存實物的條碼；只補登，不增加庫存':'已核對數量、成本、出資方，確認本批尚未入庫';
 el('receiptSerialLabel').textContent=identity==='generated'?'2. 每件產生一個 DK 專屬序號':backfill&&!serialOnly()?'2. 掃個別 S/N（選填；只補商品條碼可跳過）':'2. 逐件掃描側邊 S/N（個別序號）';
 el('receiptUnknown').hidden=(!barcode&&!serialOnly())||selected;
 el('receiptDetails').hidden=!selected&&!pending;
 el('receiptProduct').textContent=product?product.name+'｜'+conditionLabel(product.condition)+'｜目前庫存 '+(product.qty??product.qty_on_hand??0):newItem?'新商品：'+newItem.name+'｜'+conditionLabel(newItem.condition||'NEW')+'（尚未建檔）':'';
 const cost=Number(el('receiptCost').value);
 el('receiptTotal').textContent=backfill?'本次補登 '+serials.length+' 個序號｜庫存數量不變':serials.length+' 件｜本批成本 NT$ '+(Number.isFinite(cost)&&cost>0?Number((cost*serials.length).toFixed(2)).toLocaleString('zh-TW'):'—');
 const list=el('receiptSerials');list.replaceChildren();
 for(const sn of serials){const chip=make('span',sn);const b=button('移除',()=>{if(locked)return;serials=serials.filter(s=>s!==sn);resetConfirm();render();focus();});b.disabled=locked;chip.append(b);list.append(chip);}
 for(const id of ['receiptBarcode','receiptFind','receiptSearch','receiptName','receiptBrand','receiptModel','receiptSpec','receiptCategory','receiptPrice','receiptUseNew','receiptSerial','receiptAddSerial','receiptCost','receiptFunding','receiptNote','receiptConfirmed','receiptReset','receiptRescan','storeReceiptDirect','storeReceiptPurchase','storeReceiptBackfill'])el(id).disabled=locked;
 el('receiptBarcode').readOnly=!!barcode||!!stagedSerial;el('receiptRescan').hidden=!barcode&&!stagedSerial;
 el('receiptSubmit').textContent=pending?'重試／核對原入庫':backfill?'確認補登（不入庫）':'確認入庫';
 el('receiptSubmit').disabled=busy||(!pending&&(!selected||(serialOnly()&&!serials.length)||(!backfill&&(!serials.length||!Number.isFinite(cost)||cost<=0||Math.round(cost*100)/100!==cost))||!el('receiptConfirmed').checked||(renameVisible&&el('receiptRenameEnabled').checked&&!el('receiptRenameName').value.trim())));
}
function reset(){
 lookupGeneration++;el('receiptLookup').replaceChildren();barcode='';product=null;newItem=null;candidate=null;serials=[];batchPart='';stagedSerial='';el('receiptRenameEnabled').checked=false;el('receiptRenameName').value='';el('receiptChoiceHint').textContent='';el('receiptBarcode').value='';el('receiptSerial').value='';el('receiptSearch').value='';el('receiptName').value='';for(const id of ['receiptBrand','receiptModel','receiptSpec'])el(id).value='';el('receiptPrice').value='';el('receiptCost').value='';el('receiptNote').value='';el('receiptFunding').value='hala';el('receiptCondition').value='USED';el('receiptNew').open=false;el('receiptChoices').replaceChildren();resetConfirm();render();
}
function restore(){
 pending=null;
 try{const x=JSON.parse(w.localStorage.getItem(key())||'null');if(x?.id&&(x?.payload?.barcode||x?.payload?.identity_mode==='serial_only')&&Array.isArray(x.payload.serials))pending=x;}catch(_){}
 if(pending){const p=pending.payload;identity=p.identity_mode==='serial_only'?(pending.identity==='generated'?'generated':'serial'):'barcode';barcode=p.barcode||'';product=pending.product;newItem=p.new_item;serials=p.serials.slice();el('receiptBarcode').value=barcode;el('receiptCost').value=p.unit_cost;el('receiptFunding').value=p.funding_owner;el('receiptNote').value=p.note||'';el('receiptConfirmed').checked=true;msg('上一筆入庫結果待確認；請重試／核對原入庫，勿重新掃碼入庫。',true);}
 render();
}
function clearRecord(id){try{const saved=JSON.parse(w.localStorage.getItem(key())||'null');if(saved?.id===id)w.localStorage.removeItem(key());}catch(_){}}
function beforeLeave(){
 if(!active||!direct)return true;
 if(busy||pending){msg('請先核對此筆入庫結果，避免重複入庫。',true);return false;}
 if(hasDraft()&&!w.confirm('這批資料尚未儲存，確定清空？'))return false;
 reset();return true;
}
function applyMode(){
 el('storeReceiptModes').hidden=!active;
 panel.hidden=!active||!direct;
 el('storeGenericScan').hidden=active&&direct;
 el('storePurchaseList').hidden=!active||direct;
 if(active){el('storeModeHint').textContent=backfill?'只補登已在庫商品的條碼與序號，不改數量或成本。':direct?'先掃商品共用條碼，再掃每件序號。':'掃描或輸入叫貨單編號，再使用原本的到貨與序號登記。';el('storeMessage').textContent='';el('storeResult').replaceChildren();}
 el('receiptHelp').textContent=backfill?'只補登既有庫存：確認實物與品項一致，不會增加庫存或改成本。':'只用於尚未登記的新到貨；已有叫貨單請走原流程。';el('storeReceiptBackfill').className='btn '+(backfill?'btn-primary':'btn-ghost');el('storeReceiptDirect').className='btn '+(direct&&!backfill?'btn-primary':'btn-ghost');el('storeReceiptPurchase').className='btn '+(!direct?'btn-primary':'btn-ghost');
 if(active){if(direct)focus();else el('storeCode').focus();}
}
function activate(on){
 active=on;if(!on){direct=true;backfill=false;el('storeReceiptModes').hidden=true;panel.hidden=true;el('storeGenericScan').hidden=false;return;}
 actor=user();direct=true;backfill=false;identity='barcode';savedLabels=[];reset();msg('');restore();
 const select=el('receiptCategory');select.replaceChildren(new w.Option('請選擇分類',''));const cats=w.DKPurchaseBridge?.getCategories?.()||['處理器','主機板','記憶體','硬碟','SSD','顯示卡','電源供應器','機殼','散熱','水冷','周邊','其他'];for(const c of cats)select.add(new w.Option(c,c));
 applyMode();
}
function choices(){
 const host=el('receiptChoices');host.replaceChildren();const q=norm(el('receiptSearch').value),hint=el('receiptChoiceHint');
 const items=w.DK.getItems?.()||[];
 const ranked=items.map(item=>({item,score:candidate?relevance(item,candidate):0})).filter(({item,score})=>q?(norm(itemText(item)).includes(q)||(compact(q)&&compact(itemText(item)).includes(compact(q)))||(words(q).length>0&&words(q).every(t=>compact(itemText(item)).includes(compact(t))))):score>0).sort((a,b)=>b.score-a.score);
 hint.textContent=ranked.length?(q?'搜尋結果：請核對型號、容量及品相。':'建議對應庫存：請核對型號、容量及品相，再選取。'):(q||candidate?'找不到相符品項，請改用較短的型號、品牌或 SKU 搜尋。':'輸入庫存品名或 SKU 搜尋。');
 for(const {item} of ranked.slice(0,16)){
  const row=make('div',[item.name,item.brand,item.model,item.spec,conditionLabel(item.condition),item.sku||'無 SKU','庫存 '+(item.qty_on_hand||0)].filter(Boolean).join('｜'),'store-search-choice');
  row.append(button('選取既有品項',()=>{if(busy||pending||(!barcode&&!serialOnly())||product||newItem||!authorized())return;if(stagedSerial&&norm(stagedSerial)===norm(item.sku)){msg('掃到商品共用 SKU，請重掃個別 S/N。',true);return;}if(stagedSerial&&batchPart&&!w.confirm('請核對實物 P/N '+batchPart+' 是否與所選品項「'+item.name+'」完全相符。'))return;
 product={item_id:item.id,name:item.name,qty:item.qty_on_hand,sku:item.sku,condition:item.condition};
 acceptStaged();resetConfirm();render();msg(backfill?'已選取；請核對實物與序號，確認補登才會儲存。':'已選取；確認入庫時才儲存商品及序號。');focus();}));host.append(row);
 }
}
async function lookupExternal(code,part=false){
 if(!w.DKBarcodeLookup)return;const t=++lookupGeneration,host=el('receiptLookup');host.textContent='正在查詢商品資料…';
 const r=await w.DKBarcodeLookup.lookup(code,{part});const currentCode=()=>barcode||batchPart;if(t!==lookupGeneration||!active||!direct||(product&&!backfill)||newItem||norm(currentCode())!==norm(code)||!authorized())return;
 if(batchPart&&r.candidates?.length===1&&norm(r.candidates[0].model)===norm(code)){
  candidate=r.candidates[0];el('receiptSearch').value='';choices();
 }
 w.DKBarcodeLookup.render(host,r,row=>{if(t!==lookupGeneration||(product&&!backfill)||newItem||norm(currentCode())!==norm(code)||!authorized())return;candidate=row;if(backfill){el('receiptSearch').value='';el('receiptRenameName').value=String(row.name||'').slice(0,160);el('receiptRenameEnabled').checked=!!row.name&&!batchPart;resetConfirm();choices();render();}else{el('receiptSearch').value='';choices();}if(!backfill){el('receiptName').value=row.name||'';el('receiptBrand').value=row.brand||'';el('receiptModel').value=row.model||'';el('receiptSpec').value=row.spec||'';const cat=el('receiptCategory');cat.value=[...cat.options].some(o=>o.value===row.category)?row.category:(row.category==='SSD'&&[...cat.options].some(o=>o.value==='硬碟')?'硬碟':'');el('receiptNew').open=true;}msg(backfill&&product?'已帶入商品名稱，請核對後確認補登。':'已帶入候選資料，請核對實物與既有庫存再選取。');},()=>lookupExternal(code,true));
}
function acceptStaged(){
 if(stagedSerial){serials.push(stagedSerial);stagedSerial='';el('receiptBarcode').value='';}
}
async function find(){
 if(identity==='generated'||busy||pending||barcode||stagedSerial||product||newItem||!authorized()||!active||!direct)return;
 const parsed=parse(el('receiptBarcode').value);
 if(parsed.kind==='serial'||identity==='serial'&&parsed.kind==='plain'&&ascii(parsed.code)){
  identity='serial';stagedSerial=parsed.serial||parsed.code;batchPart=norm(parsed.part);
  el('receiptBarcode').value=stagedSerial;el('receiptSearch').value=batchPart;
  if(batchPart)el('receiptModel').value=batchPart;
  choices();render();msg('已拆解個別 S/N'+(batchPart?' 與 P/N':'')+'；請選取正確品項，確認後才儲存。');focus();
  if(batchPart)lookupExternal(batchPart,true);
  return;
 }
 const code=parsed.code||'';if(!ascii(code)){msg('請切換英文輸入法（Win + 空白鍵 → ENG），重新掃商品共用條碼。',true);return;}
 busy=true;render();msg('辨識商品中…');
 try{const r=await w.stage7Rpc('backoffice_store_scan',{p_code:code});
  if(!authorized()||actor!==user())return;
  if(!r?.ok){msg(r?.error||'查詢失敗',true);return;}
  if(r.data?.kind==='product'){barcode=norm(code);product={...r.data,condition:(w.DK.getItems?.()||[]).find(i=>i.id===r.data.item_id)?.condition};msg(backfill?'已找到商品；可逐件補登 S/N，或只確認商品條碼。':'已找到商品，請逐件掃側邊 S/N。');if(backfill)lookupExternal(code);}
  else if(r.data?.kind==='unknown'){barcode=norm(code);msg(backfill?'條碼尚未綁定；請搜尋既有庫存。':'條碼尚未綁定；請搜尋既有品項或建立新品。');choices();lookupExternal(code);}
  else msg('掃到已知序號或不明條碼，請改掃盒背 EAN／商品共用條碼。',true);
 }catch(_){msg('條碼查詢失敗，請重試。',true);}finally{busy=false;render();if(barcode&&!product)el('receiptSearch').focus();else focus();}
}
function addSerial(generated=false){
 if(busy||pending||!active||!direct||(!product&&!newItem))return;
 if(identity==='generated'&&generated!==true)return;
 const parsed=generated?{kind:'plain',code:'DK-'+Array.from(w.crypto.getRandomValues(new Uint8Array(10)), b=>b.toString(16).padStart(2,'0')).join('').toUpperCase()}:parse(el('receiptSerial').value);
 const sn=parsed.serial||parsed.code||'',part=norm(parsed.part);
 if(part&&batchPart&&part!==batchPart){msg('P/N 與本批商品不符（'+batchPart+'），請分開登記。',true);return;}
 if(!ascii(sn)){msg('序號格式不正確；請切換 ENG 後重掃。',true);return;}
 if(norm(sn)===barcode||norm(sn)===norm(product?.sku)){msg('這是商品共用條碼；請掃側邊個別 S/N。',true);return;}
 if(serials.some(s=>norm(s)===norm(sn))){msg('此序號已加入，不會重複計入。',true);el('receiptSerial').value='';focus();return;}
 if(serials.length>=(identity==='generated'?100:1000)){msg(identity==='generated'?'每批最多產生 100 張貼紙。':'每批最多 1000 件。',true);return;}
 if(part&&!batchPart){const selected=product||newItem;if(!w.confirm('掃出 P/N：'+part+'；請核對實物是否與「'+selected.name+'」完全相符。'))return;batchPart=part;}
 serials.push(sn);el('receiptSerial').value='';resetConfirm();render();msg('已加入 '+sn+'；尚未儲存。');focus();
}
async function submit(){
 if(busy||!authorized()||actor!==user()||!active||!direct)return;
 if(backfill){
  if(!product||(!barcode&&!serialOnly())||(serialOnly()&&!serials.length)||!el('receiptConfirmed').checked)return;
  const rename=!!candidate?.name&&el('receiptRenameEnabled').checked;
  const newName=el('receiptRenameName').value.trim();
  if(rename&&!newName)return;
  if(!w.confirm('只補登已在庫實物的條碼／序號，不增加庫存。'+(rename?'\n原名稱：'+product.name+'\n新名稱：'+newName:'')+'\n確定？'))return;
  busy=true;render();msg('正在補登…');
  try{const args={p_item_id:product.item_id,p_barcode:serialOnly()?null:barcode,p_serials:serials.slice()};const r=await w.stage7Rpc(rename?'backoffice_store_register_stock_codes_and_name':'backoffice_store_register_stock_codes',rename?{...args,p_expected_name:product.name,p_new_name:newName}:args);
   if(!authorized()||actor!==user())return;
   if(!r?.ok||!r.data?.item_id){msg((r?.error||'補登結果未確認')+'；可核對原資料後重試，不會重複增加庫存。',true);return;}
   savedLabels=identity==='generated'?serials.slice():[];reset();msg('補登成功：'+r.data.name+(rename?'（已確認名稱）':'')+'｜新增序號 '+r.data.added+' 個｜原庫存 '+r.data.qty_on_hand+' 件（不變）');
   try{await w.DK.fetchV2DataFromSupabase?.();w.__adminV2Refresh?.();}catch(_){}
  }catch(_){msg('補登結果待確認，可重試原資料，不會增加庫存。',true);}finally{busy=false;render();focus();}return;
 }
 if(!pending){
  const cost=Number(el('receiptCost').value);if((!barcode&&!serialOnly())||(!product&&!newItem)||!serials.length||!Number.isFinite(cost)||cost<=0||Math.round(cost*100)/100!==cost||!el('receiptConfirmed').checked)return;
  try{if(w.localStorage.getItem(key())){restore();return;}}catch(_){msg('無法建立防重複入庫紀錄。',true);return;}
  if(!w.confirm('確認本批為未入庫的新到貨？將正式增加 '+serials.length+' 件庫存並登記成本及序號。'))return;
  const payload={barcode:serialOnly()?null:barcode,...(serialOnly()?{identity_mode:'serial_only'}:{}),item_id:product?.item_id||null,new_item:newItem,serials:serials.slice(),unit_cost:cost,funding_owner:el('receiptFunding').value,note:el('receiptNote').value,confirmed:true};
  pending={id:w.crypto.randomUUID(),payload,product,identity};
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
  savedLabels=identity==='generated'?attempt.payload.serials.slice():[];pending=null;clearRecord(attempt.id);reset();msg('入庫成功：'+r.data.name+' ＋'+r.data.qty+' 件｜目前庫存 '+r.data.qty_on_hand);
  try{await w.DK.fetchV2DataFromSupabase?.();w.__adminV2Refresh?.();}catch(_){msg('入庫成功，畫面尚未刷新；請重新整理，不要再入庫。');}
 }catch(_){msg('入庫結果待確認，請按原入庫重試，不會重複入庫。',true);}finally{busy=false;render();focus();}
}
function enter(id,fn){el(id).addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopPropagation();fn();}});}
el('storeReceiptDirect').addEventListener('click',()=>{if(busy||pending||(direct&&!backfill)||!beforeLeave())return;direct=true;backfill=false;applyMode();render();});
el('storeReceiptBackfill').addEventListener('click',()=>{if(busy||pending||backfill||!beforeLeave())return;direct=true;backfill=true;applyMode();render();});
el('storeReceiptPurchase').addEventListener('click',()=>{if(!direct||!beforeLeave())return;direct=false;backfill=false;applyMode();});
el('receiptFind').addEventListener('click',find);enter('receiptBarcode',find);
el('receiptRenameEnabled').addEventListener('change',()=>{resetConfirm();render();});el('receiptRenameName').addEventListener('input',()=>{resetConfirm();render();});el('receiptSearch').addEventListener('input',choices);el('receiptUseNew').addEventListener('click',()=>{if(busy||pending||backfill||(!barcode&&!serialOnly())||product||newItem||!authorized())return;const name=el('receiptName').value.trim(),category=el('receiptCategory').value,price=el('receiptPrice').value;if(!name||!category||(price&&(!Number.isSafeInteger(Number(price))||Number(price)<=0))){msg('請填商品名稱、分類及有效售價（可留空）。',true);return;}if(stagedSerial&&batchPart&&!w.confirm('請核對新商品資料與原廠 P/N '+batchPart+' 相符。'))return;newItem={name,category,...(serialOnly()?{condition:el('receiptCondition').value}:{}),price_list:price||null,brand:el('receiptBrand').value.trim(),model:el('receiptModel').value.trim()||batchPart,spec:el('receiptSpec').value.trim()};acceptStaged();render();msg('尚未建檔；確認入庫時才正式建立。');focus();});
el('receiptIdentity').addEventListener('change',()=>{const next=el('receiptIdentity').value;if(busy||pending||hasDraft()&&!w.confirm('切換識別方式會清空尚未儲存的本批資料，確定？')){el('receiptIdentity').value=identity;return;}identity=next;reset();choices();msg(serialOnly()?'可先掃複合條碼，或搜尋並選取正確庫存品項。':'請掃商品共用條碼。');focus();});
el('receiptGenerate').addEventListener('click',()=>addSerial(true));
el('receiptPrintSaved').addEventListener('click',()=>{if(savedLabels.length&&authorized()&&!busy&&!pending){if(!w.DKScanner?.printLabels){msg('列印功能尚未載入，請稍後再試。',true);return;}w.DKScanner.printLabels(savedLabels);}});
el('receiptAddSerial').addEventListener('click',()=>addSerial());enter('receiptSerial',()=>addSerial());
function resetDraft(){if(!busy&&!pending&&w.confirm('清空本次未入庫資料？')){reset();msg('');focus();}}
el('receiptReset').addEventListener('click',resetDraft);el('receiptRescan').addEventListener('click',resetDraft);
['receiptCost','receiptFunding','receiptNote'].forEach(id=>el(id).addEventListener('input',()=>{resetConfirm();render();}));el('receiptConfirmed').addEventListener('change',render);el('receiptSubmit').addEventListener('click',submit);
w.addEventListener('beforeunload',e=>{if(active&&direct&&(busy||pending||hasDraft())){e.preventDefault();e.returnValue='';}});
w.DKDirectReceipt={activate,beforeLeave,focus,isDirect:()=>active&&direct};
})(window);
