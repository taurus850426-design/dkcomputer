const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const open=require('./helpers/current-db.cjs');

test('ECPay order flow uses approved totals and commits only authenticated, reconciled callbacks',{timeout:60000},async()=>{
 const db=await open();
 const priorFetch=global.fetch,priorDeno=global.Deno;
 const merchant='3002607', key='pwFHCqoQZGmho4w6', iv='EkRm7iFT261dpevs';
 const host='https://stage.example', origin='https://preview.example';
 const vars={SUPABASE_URL:host,SUPABASE_SERVICE_ROLE_KEY:'server-only',SUPABASE_ANON_KEY:'anon',SHOP_ORIGIN:origin,
  SHOP_STAGE_PROJECT_URL:host,SHOP_CARD_ENABLED:'true',ECPAY_MODE:'test',ECPAY_MERCHANT_ID:merchant,ECPAY_HASH_KEY:key,ECPAY_HASH_IV:iv};
 const orderKey='00000000-0000-4000-8000-000000000001',token='b'.repeat(64);
 const {checkMac}=await import('../supabase/functions/shop-checkout/ecpay.mjs');
 const {issueChallenge,hmac}=await import('../supabase/functions/shop-checkout/manual.mjs');
 const rpc=async(name,args={})=>{
  const parameters=Object.keys(args).map((key,i)=>key+'=> $'+(i+1));
  return (await db.query('select public.'+name+'('+parameters.join(',')+') r',Object.values(args))).rows[0].r;
 };
 let handler, trade, gatewayPaid=false, queries=0, liveRow;
 try{
  await db.exec(fs.readFileSync('supabase/migrations/20261219000000_shop_ecpay_checkout.sql','utf8'));
  await db.exec(fs.readFileSync('supabase/migrations/20261219000000_shop_ecpay_checkout.sql','utf8'));
  await db.exec("insert into inventory(id,name,category,price,qty,stock_status,note,photos) values('pc','Test PC','整機',100,2,'現貨','','[]')");
  global.Deno={env:{get:name=>vars[name]},serve:fn=>{handler=fn;}};
  global.fetch=async(url,options={})=>{
   const target=new URL(url);
   if(target.hostname==='payment-stage.ecpay.com.tw'){
    queries++;
    const request=Object.fromEntries(options.body);
    assert.equal(request.MerchantTradeNo,trade);
    assert.equal(request.CheckMacValue,await checkMac(request,key,iv));
    const payload={MerchantID:merchant,MerchantTradeNo:trade,TradeNo:'2026121900000001',TradeAmt:'215',
     PaymentType:'Credit_CreditCard',TradeStatus:gatewayPaid?'1':'0'};
    payload.CheckMacValue=await checkMac(payload,key,iv);
    return new Response(new URLSearchParams(payload).toString());
   }
   if(target.pathname.endsWith('/shop_settings'))return Response.json([{enabled:true}]);
   if(target.pathname.includes('/rpc/'))return Response.json(await rpc(target.pathname.split('/').pop(),JSON.parse(options.body)));
   if(target.pathname.endsWith('/shop_orders')){
    const filter=target.searchParams.get('trade_no')?.slice(3),id=target.searchParams.get('id')?.slice(3);
    const hash=target.searchParams.get('token_hash')?.slice(3);
    return Response.json((await db.query(
     'select *,updated_at::text as updated_at from shop_orders where ($1::text is null or trade_no=$1) and ($2::uuid is null or id=$2) and ($3::text is null or token_hash=$3)',
     [filter||null,id||null,hash||null])).rows);
   }
   throw Error('Unexpected request '+target.pathname);
  };
  await import('../supabase/functions/shop-checkout/index.ts');
  const post=body=>handler(new Request(host+'/functions/v1/shop-checkout',{method:'POST',headers:{origin,'content-type':'application/json','x-forwarded-for':'127.0.0.1'},body:JSON.stringify(body)}));
  const notify=fields=>handler(new Request(host+'/functions/v1/shop-checkout/ecpay-notify',{method:'POST',body:new URLSearchParams(fields)}));
  assert.equal((await (await post({action:'config'})).json()).card_enabled,true);
  const challenge=await issueChallenge('server-only',await hmac('server-only','dk-shop-ip:127.0.0.1'),Date.now()-2000);
  const made=await (await post({action:'create',key:orderKey,token,challenge,consent:true,cart:[{id:'pc',qty:2,price:1}],
   customer:{name:'測試客戶',phone:'0912345678',email:'test@example.com',fulfillment:'delivery',address:'台灣測試地址門市二樓',payment:'credit'}})).json();
  assert.equal(made.environment,'test');assert.equal(made.subtotal,200);
  assert.equal((await post({action:'pay',id:made.id,token})).status,400);
  const row=(await db.query('select updated_at::text as version from shop_orders where id=$1',[made.id])).rows[0];
  await rpc('shop_approve_manual',{p_id:made.id,p_version:row.version,p_shipping:15,p_message:'確認後請到付款頁刷卡'});
  assert.equal((await post({action:'pay',id:made.id,token:'a'.repeat(64)})).status,400);
  const pay=async()=>(await post({action:'pay',id:made.id,token,amount:1})).json();
  const checkout=await pay();trade=checkout.fields.MerchantTradeNo;
  assert.match(trade,/^DKC[A-F0-9]{17}$/);
  assert.equal(checkout.fields.TotalAmount,'215');
  assert.equal(checkout.fields.ChoosePayment,'ALL');
  assert.match(checkout.fields.IgnorePayment,/DigitalPayment/);
  assert.equal(checkout.fields.CheckMacValue,await checkMac(checkout.fields,key,iv));
  assert.equal((await pay()).fields.MerchantTradeNo,trade);
  assert.ok(!checkout.fields.ClientBackURL.includes(token));
  const fields={MerchantID:merchant,MerchantTradeNo:trade,TradeNo:'2026121900000001',TradeAmt:'215',
   PaymentType:'Credit_CreditCard',RtnCode:'1',SimulatePaid:'0'};
  fields.CheckMacValue=await checkMac(fields,key,iv);
  const state=async()=>(await (await post({action:'status',id:made.id,token})).json()).status;
  assert.equal(await state(),'payment_pending');
  assert.equal((await notify({...fields,TradeAmt:'1'})).status,400);
  const simulated={...fields,SimulatePaid:'1'};simulated.CheckMacValue=await checkMac(simulated,key,iv);
  assert.equal(await (await notify(simulated)).text(),'1|OK');
  assert.equal((await notify(fields)).status,503);
  assert.equal(await state(),'payment_pending');
  gatewayPaid=true;
  assert.equal(await (await notify(fields)).text(),'1|OK');
  assert.equal(await state(),'test_paid');
  assert.equal(await (await notify(fields)).text(),'1|OK');
  assert.equal(queries,2);
  liveRow=(await db.query("select qty from inventory where id='pc'")).rows[0];
  assert.equal(liveRow.qty,2);
  await db.exec('set role anon');
  await assert.rejects(rpc('shop_apply_card',{p_trade:trade,p_amount:215,p_gateway_trade:fields.TradeNo,p_environment:'test',p_success:true}),/permission denied/);
 }finally{global.fetch=priorFetch;global.Deno=priorDeno;await db.close();}
});
