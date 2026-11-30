(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else{root.DKStoreWorkspace=api;api.bind(root);}})(typeof window==='object'?window:globalThis,function(){
'use strict';
const norm=x=>String(x??'').trim().toUpperCase();
const assemblyStatuses={negotiating:'洽談中',confirmed:'已確認',pending:'待處理',paid:'已付款'};
const assemblyActive=o=>!!o?.id&&Object.prototype.hasOwnProperty.call(assemblyStatuses,o.status);
function assemblyOrders(orders,query=''){
 const q=norm(query).normalize('NFKC'),tokens=q.split(/\s+/).filter(Boolean);
 const active=(orders||[]).filter(assemblyActive),exact=q?active.filter(o=>norm(o.order_no).normalize('NFKC')===q):[];
 return (exact.length?exact:active).filter(o=>tokens.every(t=>norm([o.order_no,o.customer_name,o.sales_type,...(o.items||[]).map(i=>i.name)].filter(Boolean).join(' ')).normalize('NFKC').includes(t))).sort((a,b)=>String(b.date||b.created_at||'').localeCompare(String(a.date||a.created_at||''))||String(b.order_no||'').localeCompare(String(a.order_no||'')));
}
const money=n=>'NT$ '+Number(n).toLocaleString('zh-TW');
const integer=n=>Number.isSafeInteger(Number(n));
function addScan(cart,product){
 if(!product||!['product','serial'].includes(product.kind))return {error:product?.message||'找不到商品'};
 if(!product.sellable||!integer(product.qty)||Number(product.qty)<=0)return {error:'商品沒有可售庫存，或狀態尚未可出售'};
 if(!integer(product.price)||Number(product.price)<=0)return {error:'尚未設定有效售價，請先到庫存確認'};
 if(!String(product.category||'').trim())return {error:'商品尚未分類，請先完成庫存建檔'};
 if(product.kind==='serial'&&!product.serial_available)return {error:'序號已售出、預留或不可用'};
 if(product.kind==='product'&&product.requires_serial)return {error:'此商品有序號紀錄，請掃描每件商品的 S/N'};
 const i=cart.findIndex(x=>x.item_id===product.item_id),old=cart[i],serial=product.kind==='serial'?product.serial_no:null;
 if(serial&&cart.some(x=>x.serials.some(s=>norm(s)===norm(serial))))return {error:'此序號已加入，不重複計入'};
 if(old&&Number(old.unit_price)!==Number(product.price))return {error:'售價已變更，請先移除此商品後重新掃描'};
 if(old&&(old.serials.length>0)!==!!serial)return {error:'同一商品不可混用共用條碼與個別序號'};
 const qty=(old?.qty||0)+1;
 if(qty>Number(product.qty)||qty>1000)return {error:'超過可售庫存'};
 const row={item_id:product.item_id,name:product.name,sku:product.sku,qty,unit_price:Number(product.price),serials:[...(old?.serials||[]),...(serial?[serial]:[])]};
 return {cart:i<0?[...cart,row]:cart.map((x,j)=>j===i?row:x)};
}
function totals(cart,discount){const subtotal=cart.reduce((sum,x)=>sum+x.qty*x.unit_price,0),disc=Number(discount);return {subtotal,due:subtotal-disc,valid:cart.length>0&&integer(subtotal)&&subtotal<=100000000&&integer(disc)&&disc>=0&&subtotal-disc>0};}
function bind(w){
 const d=w.document,el=id=>d.getElementById(id),dialog=el('storeWorkspace');if(!dialog)return;
 const entry=el('storeOpen')?.closest('.store-entry'),mainSlot=el('storeMainEntry'),sidebarSlot=el('storeSidebarEntry'),desktop=w.matchMedia?.('screen and (min-width: 1100px)');
 if(entry&&mainSlot&&sidebarSlot){
  const placeEntry=()=>{const target=desktop?.matches?sidebarSlot:mainSlot;if(entry.parentElement!==target)target.append(entry);};
  placeEntry();desktop?.addEventListener?.('change',placeEntry);
 }
 const auth=()=>w.DK?.isAdminAuthed?.()===true&&w.DK?.canPermission?.('orders')===true;
 const isAdmin=()=>auth()&&w.stage7IsAdminRole?.()===true;
 const rpc=(name,args)=>w.stage7Rpc(name,args);
 const user=()=>w.DK?.getCurrentAdminUser?.()?.userId||'';
 const pendingKey=()=> 'dk_store_pending_v1:'+user();
 const modes={checkout:['快速結帳','掃商品條碼或 S/N；每次辨識只加入清單，確認收款後才正式結帳。'],receive:['到貨入庫','直接掃描商品及序號，或使用原本的叫貨單到貨。'],assembly:['電腦組裝','選取下方進行中訂單，或搜尋客戶姓名、訂單編號、零件名稱；也可直接掃訂單條碼。'],delivery:['訂單交付','掃描原訂單編號，核對尾款及交付，不建立第二張訂單。'],product:['商品查詢','掃商品條碼、SKU 或 S/N，查詢售價及可用庫存。'],aftersale:['售後查詢','掃 S/N 或原始訂單編號，查詢原交易及檢測紀錄。']};
 let lookupGeneration=0,assemblyLimit=12,assemblyRefreshing=false,openingOrder=false;
 let mode='checkout',cart=[],queue=Promise.resolve(),queued=0,working=false,unknownCode='',pending=null,generation=0,owner='';
 const status=(msg,error=false)=>{el('storeMessage').textContent=msg;el('storeMessage').dataset.error=String(error);};
 const focus=()=>{if(dialog.open&&!pending&&!working){if(mode==='receive'&&w.DKDirectReceipt?.isDirect())w.DKDirectReceipt.focus();else if(mode!=='assembly'||desktop?.matches)el('storeCode').focus();}};
 const text=(tag,value,cls)=>{const node=d.createElement(tag);node.textContent=value;if(cls)node.className=cls;return node;};
 const button=(label,fn)=>{const b=text('button',label,'btn btn-ghost btn-sm');b.type='button';b.addEventListener('click',fn);return b;};
 const result=()=>el('storeResult');
 function clearLookup(){lookupGeneration++;el('storeLookupResults').replaceChildren();el('storeLookupResults').hidden=true;}
 async function suggest(code,part=false){
  if(!isAdmin()||!w.DKBarcodeLookup)return;const t=++lookupGeneration,host=el('storeLookupResults');host.hidden=false;host.textContent='正在查詢商品資料…';
  const r=await w.DKBarcodeLookup.lookup(code,{part});if(t!==lookupGeneration||unknownCode!==code||!dialog.open||!isAdmin())return;
  w.DKBarcodeLookup.render(host,r,row=>{if(t!==lookupGeneration||unknownCode!==code)return;el('storeSearch').value=row.model||row.name;renderSearch();status('已帶入候選搜尋字，請核對並選擇既有品項。');},()=>suggest(code,true));
 }
 function lockControls(){
  const locked=!!pending||working;
  for(const id of ['storeCode','storeScan','storeSalesType','storePayment','storeCustomer','storeDiscount','storePaymentReference','storeReceived','storeConfirmed','storeClear','storeSearch','storeFillReceived'])el(id).disabled=locked;
  el('storeModes').querySelectorAll('button').forEach(b=>b.disabled=locked);
  el('storeCheckout').textContent=pending?'重試／核對原結帳':'確認收款並結帳';
  const t=totals(cart,el('storeDiscount').value);
  el('storeCheckout').disabled=working||queued>0||(!pending&&(!t.valid||!el('storeConfirmed').checked||String(el('storeReceived').value)===''||Number(el('storeReceived').value)!==t.due));
 }
 function renderCart(){
  const tbody=el('storeCartRows');tbody.replaceChildren();
  if(!cart.length){const tr=tbody.insertRow(),td=tr.insertCell();td.colSpan=5;td.textContent='尚未掃描商品';}
  for(const item of cart){
   const tr=tbody.insertRow(),cell=tr.insertCell();cell.append(text('strong',item.name),text('div',item.sku||'','muted small'));
   if(item.serials.length)cell.append(text('div',item.serials.join('、'),'muted small'));
   tr.insertCell().textContent=item.qty;tr.insertCell().textContent=money(item.unit_price);tr.insertCell().textContent=money(item.qty*item.unit_price);
   const b=button('移除',()=>{if(pending||working)return;cart=cart.filter(x=>x.item_id!==item.item_id);resetConfirmation();renderCart();focus();});b.disabled=!!pending||working;const actions=tr.insertCell();
   if(item.qty>1){const minus=button('減1',()=>{if(pending||working)return;cart=cart.map(x=>x.item_id===item.item_id?{...x,qty:x.qty-1,serials:x.serials.slice(0,-1)}:x);resetConfirmation();renderCart();focus();});minus.disabled=!!pending||working;actions.append(minus);}
   actions.append(b);
  }
  const t=totals(cart,el('storeDiscount').value);el('storeCount').textContent=cart.reduce((n,x)=>n+x.qty,0)+' 件';
  el('storeSubtotal').textContent=money(t.subtotal);el('storeDue').textContent=t.valid?money(t.due):'—';lockControls();
 }
 function resetConfirmation(){el('storeConfirmed').checked=false;el('storeReceived').value='';}
 function switchMode(next){
  if(pending||working||queued||openingOrder||!modes[next]||(next==='receive'&&!isAdmin()))return;
  if(mode==='receive'&&next==='receive'&&w.DKDirectReceipt)return;
  if(mode==='receive'&&next!=='receive'&&w.DKDirectReceipt?.beforeLeave()===false)return;
  mode=next;generation++;clearLookup();unknownCode='';result().replaceChildren();el('storeSearchResults').replaceChildren();el('storeSearch').value='';el('storeCode').value='';
  el('storeModes').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
  el('storeModeTitle').textContent=modes[mode][0];el('storeModeHint').textContent=modes[mode][1];
  el('storeAssemblyOrders').hidden=mode!=='assembly';
  el('storeCode').placeholder=mode==='assembly'?'搜尋客戶姓名、訂單編號或零件':'掃描或輸入條碼後按 Enter';
  el('storeCode').setAttribute('aria-label',mode==='assembly'?'搜尋進行中訂單或掃描訂單編號':'掃描或輸入條碼');
  el('storeScan').textContent=mode==='assembly'?'搜尋':'辨識';
  assemblyLimit=12;if(mode==='assembly'){renderAssembly();refreshAssembly();}else{el('storeAssemblyList').replaceChildren();el('storeAssemblyCount').textContent='';}
  el('storeCart').hidden=mode!=='checkout';el('storeSearchPanel').hidden=!['checkout','product'].includes(mode);el('storePurchaseList').hidden=mode!=='receive';
  w.DKDirectReceipt?.activate(mode==='receive');
  status('');focus();renderCart();
 }
 function close(force=false){
  if(working||queued||openingOrder&&!force)return;
  if(mode==='receive'&&w.DKDirectReceipt?.beforeLeave()===false)return;
  if(!force&&!pending&&cart.length&&!w.confirm('本次商品尚未結帳，確定清空並返回完整後台？'))return;
  if(!pending){cart=[];resetConfirmation();}generation++;clearLookup();dialog.close();result().replaceChildren();el('storeCode').value='';
 }
 function clearPendingRecord(id){try{const saved=JSON.parse(w.localStorage.getItem(pendingKey())||'null');if(saved?.id===id)w.localStorage.removeItem(pendingKey());}catch(_){}}
 function restore(){
  pending=null;try{const raw=w.localStorage.getItem(pendingKey());if(raw){const x=JSON.parse(raw);if(x?.id&&x?.payload?.items&&Array.isArray(x.cart))pending=x;}}catch(_){}
  if(pending){cart=pending.cart;el('storeDiscount').value=pending.payload.discount;el('storePayment').value=pending.payload.payment_method;el('storeSalesType').value=pending.payload.sales_type;el('storeCustomer').value=pending.payload.customer_name||'';el('storePaymentReference').value=pending.payload.payment_reference||'';el('storeReceived').value=pending.payload.received_amount;el('storeConfirmed').checked=true;}
 }
 function show(){
  if(!auth()||!user())return;
  owner=user();cart=[];el('storeDiscount').value='0';el('storeCustomer').value='';el('storePaymentReference').value='';resetConfirmation();restore();
  if(!dialog.open){if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');}
  const resumed=pending;pending=null;switchMode('checkout');pending=resumed;
  if(pending)status('上一筆結帳結果待確認，請重試／核對原結帳；不會新增第二筆。',true);
  renderCart();focus();
 }
 async function productScan(code,asProduct=false,serialScan=false){
  const r=await rpc('backoffice_store_scan',{p_code:code});
  if(!r?.ok){status(r?.error||'條碼查詢失敗',true);return;}
  const p=r.data;if(!p||!['product','serial'].includes(p.kind)){
   unknownCode=!serialScan&&p?.kind==='unknown'?code:'';status(serialScan?'找不到已登記的個別 S/N，請先到既有庫存補登。':p?.message||'找不到條碼',true);renderSearch();if(unknownCode)suggest(unknownCode);return;
  }
  if(serialScan&&p.kind!=='serial'){status('掃到共用商品條碼，請核對個別 S/N。',true);return;}
  unknownCode='';result().replaceChildren();
  const card=text('div','','store-result-card');card.append(text('strong',p.name),text('div','SKU：'+(p.sku||'—')+'｜庫存：'+p.qty+'｜售價：'+money(p.price||0)));
  if(p.kind==='serial')card.append(text('div','S/N：'+p.serial_no+'｜'+({in_stock:'在庫',reserved:'已預留',sold:'已售出',returned:'已退貨',assembled:'已組裝',void:'停用'}[p.serial_status]||'待核對')));
  result().append(card);
  if(mode==='checkout'&&!asProduct){const added=addScan(cart,p);if(added.error){status(added.error,true);return;}cart=added.cart;resetConfirmation();renderCart();status('已加入 '+p.name+'；尚未扣庫存。');}
  else{status('查詢完成，未異動庫存。');if(isAdmin()&&p.kind==='serial')card.append(button('列印個別序號條碼',()=>w.DKScanner?.printLabels([p.serial_no])));else if(isAdmin()&&p.sku)card.append(button('列印商品 SKU 條碼',()=>w.DKScanner?.printLabels([p.sku])));}
  renderSearch();
 }
 function renderAssembly(){
  if(mode!=='assembly'||!dialog.open||!auth()||owner!==user())return;
  const host=el('storeAssemblyList'),q=el('storeCode').value.trim(),rows=assemblyOrders(w.DK.getOrders?.()||[],q);
  host.replaceChildren();
  el('storeAssemblyCount').textContent=(assemblyRefreshing?'更新中…｜':'')+(rows.length?'找到 '+rows.length+' 筆進行中訂單':'沒有符合的進行中訂單');
  for(const o of rows.slice(0,assemblyLimit)){
   const card=text('div','','store-result-card store-assembly-card'),meta=text('div','');
   meta.append(text('strong',o.customer_name||'未填姓名'),text('div',[o.order_no,assemblyStatuses[o.status],o.sales_type,(o.date||o.created_at||'').slice(0,10)].filter(Boolean).join('｜'),'muted small'));
   const parts=(o.items||[]).map(i=>i.name+' × '+i.qty).join('、');if(parts)meta.append(text('div',parts,'small store-assembly-parts'));
   card.append(meta,button('開啟組裝核對',()=>navigateOrder(o.id)));host.append(card);
  }
  el('storeAssemblyMore').hidden=rows.length<=assemblyLimit;
  el('storeAssemblyRefresh').disabled=assemblyRefreshing;
 }
 async function refreshAssembly(){
  if(assemblyRefreshing||mode!=='assembly'||!auth()||owner!==user())return;
  const token=generation;assemblyRefreshing=true;renderAssembly();
  try{const r=await w.DK.fetchV2DataFromSupabase?.();if(r==null||r===false){if(token===generation&&mode==='assembly')status('雲端更新未確認，目前顯示已載入的訂單。',true);}}
  catch(_){if(token===generation&&mode==='assembly')status('雲端更新失敗，目前顯示已載入的訂單。',true);}
  finally{assemblyRefreshing=false;if(dialog.open&&mode==='assembly'&&owner===user())renderAssembly();}
 }
 async function orderByCode(code){
  let order=(w.DK.getOrders?.()||[]).find(o=>norm(o.order_no)===norm(code));
  if(!order){await w.DK.fetchV2DataFromSupabase?.();order=(w.DK.getOrders?.()||[]).find(o=>norm(o.order_no)===norm(code));}
  return order;
 }
 async function handle(code,token,serialScan=false){
  if(!dialog.open||token!==generation||!auth()||owner!==user())return;
  result().replaceChildren();clearLookup();unknownCode='';renderSearch();status('辨識中…');
  if(['checkout','product'].includes(mode)){await productScan(code,false,serialScan);return;}
  if(mode==='receive'){
   const find=()=> (w.DK.loadPurchaseOrdersRaw?.(false)||[]).find(o=>norm(o.orderNo||o.order_no)===norm(code)||norm(o.id)===norm(code));
   let po=find();if(!po){await w.DK.pullPurchaseOrdersFromCloud?.();po=find();}
   if(!po){status('找不到叫貨單，請確認單號或開啟叫貨單清單。',true);return;}
   result().append(text('p','找到叫貨單 '+(po.orderNo||po.order_no)),button('開啟到貨登記',()=>navigatePurchase(po.id)));
   status('請確認後開啟原叫貨單。');return;
  }
  if(mode==='assembly'||mode==='delivery'){
   const o=await orderByCode(code);if(!o){status('找不到訂單，請掃描訂單編號。',true);return;}
   const sums=w.DKOrderPayment?.summary(o);const card=text('div','','store-result-card');
   card.append(text('strong',o.order_no+'｜'+(o.customer_name||'未填姓名')),text('p','應收 '+money(sums?.due||0)+'｜已收 '+money(sums?.received||0)+'｜尾款 '+money(sums?.balance||0)),text('p','品項：'+(o.items||[]).map(i=>i.name+' × '+i.qty).join('、')));
   card.append(button(mode==='assembly'?'開啟組裝核對':'開啟交付與收款',()=>navigateOrder(o.id)));
   result().append(card);status('已找到原訂單，尚未修改。');return;
  }
  if(mode==='aftersale'){
   const r=await w.dkScanOperation('lookup','',code);if(!r?.ok){status(r?.error||'查詢失敗',true);return;}
   const rows=r.data?.['紀錄']||[];for(const row of rows){const card=text('div','','store-result-card');for(const [k,v] of Object.entries(row))if(v!=null&&v!=='')card.append(text('div',k+'：'+v));result().append(card);}
   const orderCode=rows.find(r=>r['訂單編號'])?.['訂單編號']||code;const o=await orderByCode(orderCode);
   if(o){result().append(text('p','原訂單：'+o.order_no+'｜'+(o.date||o.created_at||'').slice(0,10)+'｜'+(o.customer_name||'未填姓名')),text('p',(o.items||[]).map(i=>i.name+' × '+i.qty).join('、')),button('開啟原訂單',()=>navigateOrder(o.id)));}
   status(rows.length||o?'查詢完成，未修改資料。':'找不到序號或訂單紀錄。',!rows.length&&!o);
  }
 }
 function enqueue(raw){
  const original=String(raw||'').trim();if(pending||working||!auth()||!dialog.open)return;
  if(mode==='assembly'){assemblyLimit=12;renderAssembly();status('');return;}
  if(!original)return;
  const parsed=['checkout','product','aftersale'].includes(mode)?w.DKStoreScanCode?.parse(original):null;
  const serialScan=parsed?.kind==='serial';const code=serialScan?parsed.serial:parsed?.kind==='invalid'?'':original;
  if(!/^[!-~]+$/.test(code)){status('條碼有非英文／數字字元；請按 Win + 空白鍵切換 ENG 後重掃。',true);return;}
  if(code.length>120){status('條碼長度超過限制',true);return;}
  el('storeCode').value='';const token=generation;queued++;lockControls();
  queue=queue.then(()=>handle(code,token,serialScan)).catch(()=>status('辨識失敗，請確認連線後重試。',true)).finally(()=>{queued--;lockControls();focus();});
 }
 function renderSearch(){
  const host=el('storeSearchResults');host.replaceChildren();
  const q=norm(el('storeSearch').value);if(!q||!['checkout','product'].includes(mode))return;
  for(const i of (w.DK.getItems?.()||[]).filter(i=>norm(i.name+' '+i.sku+' '+i.spec+' '+i.brand+' '+i.model).includes(q)).slice(0,12)){
   const row=text('div','','store-search-choice');row.append(text('span',i.name+'｜'+(i.sku||'未填 SKU')));
   const actions=text('span','');if(i.sku)actions.append(button(mode==='checkout'?'加入／查核':'查詢',()=>enqueue(i.sku)));
   if(unknownCode&&isAdmin())actions.append(button('將此條碼綁定',async()=>{
    if(working||pending||queued||!isAdmin()||!unknownCode)return;
    const code=unknownCode;if(!w.confirm('確認將條碼 '+code+' 綁定至 '+i.name+'？此為商品共用條碼，不是個別 S/N。'))return;
    working=true;lockControls();try{const r=await rpc('backoffice_store_bind_barcode',{p_code:code,p_item_id:i.id});if(!r?.ok){status(r?.error||'綁定未確認，請重新掃描查詢。',true);return;}unknownCode='';clearLookup();status('已綁定商品條碼；請重新掃描。');renderSearch();}catch(_){status('綁定結果待核對，請重新掃描。',true);}finally{working=false;lockControls();focus();}
   }));
   row.append(actions);host.append(row);
  }
 }
 async function navigateOrder(id){
  if(working||queued||pending||openingOrder||!auth()||owner!==user())return;
  if(mode==='assembly'&&!assemblyActive((w.DK.getOrders?.()||[]).find(o=>String(o.id)===String(id)))){status('此訂單已非進行中，請更新清單。',true);renderAssembly();return;}
  if(cart.length&&!w.confirm('尚未結帳的商品清單將清空，確定返回原訂單？'))return;
  openingOrder=true;
  try{if(await w.DKStoreBridge?.openOrder(id,mode)){close(true);}else status('請先儲存或關閉原本的編輯內容，再重新開啟。',true);}
  catch(_){status('無法開啟訂單，請重新整理再試。',true);}
  finally{openingOrder=false;}
 }
 function navigatePurchase(id){
  if(working||queued||pending||!isAdmin())return;
  if(cart.length&&!w.confirm('尚未結帳的商品清單將清空，是否繼續？'))return;
  if(w.DKStoreBridge?.openPurchase(id))close(true);else status('請先完成原本的編輯作業。',true);
 }
 async function checkout(){
  if(!auth()||owner!==user()||working||queued)return;
  if(!pending){
   try{if(w.localStorage.getItem(pendingKey())){restore();renderCart();status('此帳號已有待確認的原結帳，請先核對；不要重新收款。',true);return;}}catch(_){status('無法讀取防重複結帳紀錄，請檢查瀏覽器設定。',true);return;}
   const t=totals(cart,el('storeDiscount').value);if(!t.valid||!el('storeConfirmed').checked||Number(el('storeReceived').value)!==t.due||!el('storeReceived').value)return;
   if(!w.confirm('確認已收款 '+money(t.due)+' 並交付全部商品？將建立正式訂單並扣除庫存。'))return;
   const payload={items:cart.map(({item_id,qty,unit_price,serials})=>({item_id,qty,unit_price,serials})),sales_type:el('storeSalesType').value,payment_method:el('storePayment').value,customer_name:el('storeCustomer').value.trim(),discount:Number(el('storeDiscount').value),received_amount:t.due,payment_reference:el('storePaymentReference').value,confirmed:true};
   pending={id:w.crypto.randomUUID(),payload,cart};
   try{w.localStorage.setItem(pendingKey(),JSON.stringify(pending));}catch(_){pending=null;status('無法建立防重複結帳紀錄，請檢查瀏覽器設定。',true);return;}
  }
  const attempt=pending;working=true;renderCart();status('正在確認正式結帳，請勿關閉或重複收款…');
  try{
   const r=await rpc('backoffice_store_checkout',{p_request_id:attempt.id,p_payload:attempt.payload});
   if(!auth()||owner!==user()){status('登入已變更，請由原帳號核對結帳結果。',true);return;}
   if(!r?.ok||!r.data?.id){
    // Every uncertain response keeps the original request. An explicit database
    // validation rejection is transactional and permits the cart to be corrected.
    if(r?.status===400&&!r.resultUnknown&&!r.notAuthenticated&&!r.forbidden){
      pending=null;clearPendingRecord(attempt.id);resetConfirmation();
      status(r?.error||'結帳被拒絕，請核對商品。',true);
    }else status((r?.error||'結帳結果未確認')+'；請使用原結帳按鈕核對，不要重新收款。',true);
    return;
   }
   pending=null;clearPendingRecord(attempt.id);cart=[];resetConfirmation();el('storeDiscount').value='0';el('storeCustomer').value='';el('storePaymentReference').value='';
   status('結帳成功｜'+r.data.order_no+'｜'+money(r.data.total));result().replaceChildren();result().append(text('strong','正式訂單 '+r.data.order_no),button('列印訂單條碼',()=>w.DKScanner?.printLabels([r.data.order_no])));
   try{await w.DK.fetchV2DataFromSupabase?.();w.__adminV2Refresh?.();}catch(_){status('結帳已成功，後台畫面尚未刷新；請重新整理，勿重複結帳。');}
  }catch(_){status('交易結果待確認；請使用原結帳按鈕重試，不會重複扣庫存。',true);}
  finally{working=false;renderCart();focus();}
 }
 el('storeOpen').addEventListener('click',show);el('storeClose').addEventListener('click',()=>close());dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
 el('storeModes').addEventListener('click',e=>{const b=e.target.closest('button[data-mode]');if(b)switchMode(b.dataset.mode);});
 el('storeCode').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopPropagation();enqueue(e.target.value);}});
 el('storeCode').addEventListener('input',()=>{if(mode==='assembly'){assemblyLimit=12;renderAssembly();status('');}});
 el('storeAssemblyRefresh').addEventListener('click',refreshAssembly);
 el('storeAssemblyMore').addEventListener('click',()=>{assemblyLimit+=12;renderAssembly();});
 el('storeScan').addEventListener('click',()=>enqueue(el('storeCode').value));el('storeSearch').addEventListener('input',renderSearch);el('storePurchaseList').addEventListener('click',()=>navigatePurchase(null));
 el('storeClear').addEventListener('click',()=>{if(!working&&!pending&&!queued&&w.confirm('清空本次商品？（尚未扣庫存）')){cart=[];resetConfirmation();renderCart();focus();}});
 el('storeDiscount').addEventListener('input',()=>{resetConfirmation();renderCart();});
 ['storeReceived','storeConfirmed','storePayment','storeSalesType','storeCustomer','storePaymentReference'].forEach(id=>el(id).addEventListener('input',lockControls));
 el('storeFillReceived').addEventListener('click',()=>{const t=totals(cart,el('storeDiscount').value);if(t.valid&&!pending&&!working){el('storeReceived').value=String(t.due);el('storeConfirmed').checked=true;lockControls();}});
 el('storeCheckout').addEventListener('click',checkout);
 w.addEventListener('beforeunload',e=>{if(working||pending||dialog.open&&(queued||cart.length)){e.preventDefault();e.returnValue='';}});
}
return {bind,addScan,totals,assemblyOrders};
});
