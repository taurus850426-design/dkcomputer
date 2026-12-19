import {sha256,hmac,issueChallenge,verifyChallenge,customer,cart,publicOrder} from './manual.mjs';
import { paymentConfiguration, paymentFields, verifyNotification, parsePaymentForm, queryPayment } from './ecpay.mjs';
const env=(key:string)=>Deno.env.get(key)||'';
const project=env('SUPABASE_URL');
const secret=env('SUPABASE_SERVICE_ROLE_KEY')||JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default||'';
const anon=env('SUPABASE_ANON_KEY')||JSON.parse(env('SUPABASE_PUBLISHABLE_KEYS')||'{}').default||'';
const origin=env('SHOP_ORIGIN')||'https://taurus850426-design.github.io';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function json(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'content-type,authorization,apikey','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store','Vary':'Origin'}});}
async function request(path:string,options:RequestInit={}){
 const response=await fetch(project+path,{...options,headers:{apikey:secret,...(secret.startsWith('eyJ')?{Authorization:'Bearer '+secret}:{}),'Content-Type':'application/json',...options.headers},signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('Database operation failed: '+(await response.text()).slice(0,500));
 return response.status===204?null:await response.json();
}
const rpc=(name:string,args:unknown={})=>request('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(args)});
async function admin(req:Request){
 const auth=req.headers.get('Authorization')||'';if(!/^Bearer .+/.test(auth))throw Error('Admin sign-in required');
 const response=await fetch(project+'/auth/v1/user',{headers:{apikey:anon,Authorization:auth},signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Admin sign-in required');const user=await response.json();
 if(!uuid.test(user.id))throw Error('Admin sign-in required');
 const rows=await request('/rest/v1/profiles?id=eq.'+user.id+'&select=role,enabled');
 if(rows[0]?.role!=='admin'||rows[0]?.enabled!==true)throw Error('Admin permission required');
}
async function owned(id:unknown,token:unknown){
 if(typeof id!=='string'||!uuid.test(id)||typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Error('Request not found');
 const rows=await request('/rest/v1/shop_orders?id=eq.'+id+'&token_hash=eq.'+await sha256(token)+'&select=*');if(!rows.length)throw Error('Request not found');return rows[0];
}
async function readText(req:Request){
 const reader=req.body?.getReader();if(!reader)throw Error('Invalid request');let size=0;const chunks:Uint8Array[]=[];
 while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>16000){await reader.cancel();throw Error('Request too large');}chunks.push(value);}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}return new TextDecoder().decode(bytes);
}
function cardConfiguration() {
 if (!env('ECPAY_MODE')) return null;
 try {
  const config = paymentConfiguration(env);
  if (config.mode === 'test' &&
      (project !== env('SHOP_STAGE_PROJECT_URL') || new URL(project).hostname === 'npynqrsmduukulwgylkz.supabase.co')) return null;
  return config;
 } catch (_) { return null; }
}

const cardTrade = /^DKC[A-F0-9]{17}$/;
const gatewayTrade = /^[A-Za-z0-9]{1,20}$/;

async function applyCard(trade: string, amount: number, reference: string, mode: string, success: boolean) {
 return rpc('shop_apply_card', {
  p_trade: trade, p_amount: amount, p_gateway_trade: reference, p_environment: mode, p_success: success,
 });
}

async function notifyCard(req: Request, config: NonNullable<ReturnType<typeof cardConfiguration>>) {
 const reply = (body: string, status = 200) => new Response(body, {
  status, headers: {'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'},
 });
 if (req.method !== 'POST') return reply('0|Method not allowed', 405);
 if (!req.headers.get('content-type')?.toLowerCase().startsWith('application/x-www-form-urlencoded')) return reply('0|Invalid content type', 400);
 let notification;
 let method: string;
 try {
  const fields = parsePaymentForm(await readText(req));
  notification = await verifyNotification(fields, config);
  method = fields.PaymentType || '';
  if (!cardTrade.test(notification.trade_no) || !gatewayTrade.test(notification.gateway_trade_no)) return reply('0|Invalid notice', 400);
  if (notification.simulated) return reply('1|OK');
 } catch (_) { return reply('0|Invalid notice', 400); }
 try {
  const [order] = await request('/rest/v1/shop_orders?trade_no=eq.' + notification.trade_no +
    '&select=card_checkout,payment,environment,status,subtotal,shipping_fee,gateway_trade_no');
  if (!order?.card_checkout || order.payment !== 'credit' || order.environment !== config.mode ||
      notification.amount !== order.subtotal + order.shipping_fee) return reply('0|Order mismatch', 400);
  const alreadyPaid = ['paid','test_paid','fulfilled'].includes(order.status);
  if (notification.success && !alreadyPaid) {
   const verified = await queryPayment(notification.trade_no, config);
   if (verified.TradeStatus !== '1' || verified.TradeNo !== notification.gateway_trade_no ||
       verified.TradeAmt !== String(notification.amount) || !method || verified.PaymentType !== method) {
    return reply('0|Awaiting verification', 503);
   }
  }
  await applyCard(notification.trade_no, notification.amount, notification.gateway_trade_no, config.mode, notification.success && /^Credit_/i.test(method));
  return reply('1|OK');
 } catch (_) { return reply('0|Retry later', 503); }
}

Deno.serve(async(req:Request)=>{
 const pathname = new URL(req.url).pathname;
 const cardConfig = cardConfiguration();
 const cardEnabled = !!cardConfig && env('SHOP_CARD_ENABLED') === 'true';
 if (pathname.endsWith('/ecpay-notify')) {
  if (!cardConfig) return json({error:'信用卡服務未啟用'},410);
  return notifyCard(req, cardConfig);
 }
 if(pathname.endsWith('/notify'))return json({error:'信用卡服務未啟用'},410);
 if(req.headers.get('origin')!==origin)return json({error:'Origin not allowed'},403);
 if(req.method==='OPTIONS')return json({ok:true});
 if(req.method!=='POST')return json({error:'Method not allowed'},405);
 try{
  const body=JSON.parse(await readText(req)),action=body?.action;
  if(!secret||!project)throw Error('Service not configured');
  if(action==='pay'){
   if(!cardEnabled || !cardConfig)return json({error:'刷卡未啟用'},410);
   const [settings] = await request('/rest/v1/shop_settings?singleton=eq.true&select=enabled');
   if(settings?.enabled!==true)return json({error:'購物服務暫停，請聯絡店家'},503);
   await owned(body.id,body.token);
   const backUrl = new URL(env('SHOP_CARD_BACK_URL') || origin + '/dkcomputer/shop.html');
   if (backUrl.origin !== origin || backUrl.protocol !== 'https:') throw Error('Invalid checkout return URL');
   const order = await rpc('shop_start_card',{p_id:body.id,p_token_hash:await sha256(body.token),p_environment:cardConfig.mode});
   backUrl.searchParams.set('paymentOrder',order.id);
   const fields = await paymentFields(order,cardConfig,project+'/functions/v1/shop-checkout/ecpay-notify',backUrl.href);
   return json({action:cardConfig.action,fields});
  }
  if(['list','approve','cancel','manual_payment','fulfill','reconcile_card'].includes(action)){
   await admin(req);await rpc('shop_expire_unpaid');
   if(action==='list'){
    const page=Math.max(0,Math.min(1000,Math.floor(Number(body.page)||0)));
    const rows=await request('/rest/v1/shop_orders?select=id,order_no,customer,items,subtotal,shipping_fee,payment,status,environment,card_checkout,gateway_trade_no,customer_message,hold_until,transfer_last5,created_at,updated_at&order=created_at.desc,id.desc&limit=26&offset='+page*25);
    return json({rows:rows.slice(0,25),hasMore:rows.length>25,page});
   }
   if(!uuid.test(body.id)||typeof body.version!=='string')throw Error('Invalid order reference');
   if(action==='reconcile_card'){
    if(!cardConfig)return json({error:'無法核對信用卡金流設定'},409);
    const [row]=await request('/rest/v1/shop_orders?id=eq.'+body.id+'&select=*');
    if(!row?.card_checkout || row.environment!==cardConfig.mode || row.updated_at!==body.version ||
       !['payment_pending','payment_review'].includes(row.status) || !cardTrade.test(row.trade_no || '')){
     return json({error:'請重新載入訂單後再核對'},409);
    }
    if(Date.now()-Date.parse(row.payment_started_at)<600000)return json({error:'請於刷卡後至少 10 分鐘再向綠界核對'},409);
    const verified=await queryPayment(row.trade_no,cardConfig);
    if(verified.TradeStatus!=='1')return json({error:'綠界尚未確認付款，請先保留這筆訂單'},409);
    if(!/^Credit_/i.test(verified.PaymentType || ''))return json({error:'綠界顯示已付款，但付款方式需人工核對，請至綠界確認後續處理'},409);
    if(!gatewayTrade.test(verified.TradeNo || '') ||
       verified.TradeAmt!==String(row.subtotal+row.shipping_fee))throw Error('Gateway payment mismatch');
    return json(publicOrder(await applyCard(row.trade_no,Number(verified.TradeAmt),verified.TradeNo,cardConfig.mode,true)));
   }
   if(action==='approve'){
    const settings=await request('/rest/v1/shop_settings?singleton=eq.true&select=enabled');if(settings[0]?.enabled!==true)throw Error('Ordering is not enabled');
    const fee=Number(body.shipping_fee);if(!Number.isInteger(fee)||fee<0||fee>10000)throw Error('Invalid shipping fee');
    return json(publicOrder(await rpc('shop_approve_manual',{p_id:body.id,p_version:body.version,p_shipping:fee,p_message:String(body.message||'')})));
   }
   if(action==='cancel')return json(publicOrder(await rpc('shop_cancel',{p_id:body.id,p_version:body.version})));
   if(action==='manual_payment')return json(publicOrder(await rpc('shop_manual_payment',{p_id:body.id,p_version:body.version,p_reference:String(body.reference||'')})));
   return json(publicOrder(await rpc('shop_fulfill',{p_id:body.id,p_version:body.version})));
  }
  if(['status','recover','report_transfer','catalog'].includes(action))await rpc('shop_expire_unpaid');
  if(action==='recover'){
   if(!uuid.test(body.key)||typeof body.token!=='string'||!/^[0-9a-f]{64}$/.test(body.token))throw Error('Request not found');
   const rows=await request('/rest/v1/shop_orders?request_key=eq.'+body.key+'&token_hash=eq.'+await sha256(body.token)+'&select=*');
   if(!rows.length)throw Error('Request not found');return json(publicOrder(rows[0]));
  }
  if(action==='status')return json(publicOrder(await owned(body.id,body.token)));
  if(action==='report_transfer'){
   const row=await owned(body.id,body.token);return json(publicOrder(await rpc('shop_report_transfer',{p_id:row.id,p_token_hash:await sha256(body.token),p_last5:String(body.last5||'')})));
  }
  const settings=await request('/rest/v1/shop_settings?singleton=eq.true&select=enabled');
  const ip=req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()||req.headers.get('cf-connecting-ip')||'unknown';
  const ipHash=await hmac(secret,'dk-shop-ip:'+ip);
  if(action==='config')return json({enabled:settings[0]?.enabled===true,mode:'manual',card_enabled:settings[0]?.enabled===true&&cardEnabled,payments:cardEnabled?['transfer','store','credit']:['transfer','store'],challenge:await issueChallenge(secret,ipHash)});
  if(action==='catalog')return json({items:await rpc('shop_catalog')});
  if(settings[0]?.enabled!==true)return json({error:'購物服務暫停接單，請透過官方 LINE 聯絡'},503);
  if(action==='create'){
   if(body.website||body.consent!==true||!await verifyChallenge(body.challenge,secret,ipHash))return json({error:'驗證已失效或尚未完成，請重新整理後再送出；購物車已保留'},400);
   if(!uuid.test(body.key)||typeof body.token!=='string'||!/^[0-9a-f]{64}$/.test(body.token))throw Error('Invalid request token');
   const contact=customer(body.customer,cardEnabled),lines=cart(body.cart);
   await rpc('shop_expire_unpaid');
   const row=await rpc('shop_submit',{p_key:body.key,p_token_hash:await sha256(body.token),p_request_hash:await sha256(JSON.stringify({customer:contact,cart:lines})),p_ip_hash:ipHash,p_customer:contact,p_cart:lines,p_environment:cardEnabled&&cardConfig?.mode==='test'?'test':'live'});
   return json(publicOrder(row));
  }
  return json({error:'Unknown action'},400);
 }catch(e){
  const message=String((e as Error)?.message||'Operation failed');
  const translated=/Admin/.test(message)?'請先以管理員登入後台':/version conflict/.test(message)?'資料已有更新，請重新載入核對':/insufficient.*stock|product unavailable/.test(message)?'商品供貨狀態已變更，請更新商品後重新確認':/price changed/.test(message)?'商品價格已更新，請客人重新確認訂購內容':/too many/.test(message)?'送單較頻繁，請稍後再試或聯絡官方 LINE':/not found/.test(message)?'查不到這筆訂購，請確認完整查單連結':/instructions required/.test(message)?'請填寫客人可見的付款／取貨說明（5至2000字）':/Invalid contact|Invalid cart|invalid quantity|invalid customer|Invalid shipping|Invalid request token/.test(message)?'資料不完整或格式錯誤，請重新核對':'本次操作未完成，請重新查詢進度；如已轉帳請先聯絡店家，勿重複付款。';
  return json({error:translated},/Admin/.test(message)?403:400);
 }
});
