-- Keep historical checkout attempts separate from the new gateway flow.
BEGIN;
ALTER TABLE public.shop_orders ADD COLUMN IF NOT EXISTS card_checkout boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.shop_submit(p_key uuid,p_token_hash text,p_request_hash text,p_ip_hash text,p_customer jsonb,p_cart jsonb,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE old public.shop_orders; stock public.inventory; line jsonb; snapshot jsonb:='[]'; total integer:=0; n integer;
BEGIN
 -- Global serialization also makes idempotent retries safe across workers.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dk-shop-submit',0));
 SELECT * INTO old FROM public.shop_orders WHERE request_key=p_key;
 IF FOUND THEN
  IF old.token_hash IS DISTINCT FROM p_token_hash OR old.request_hash IS DISTINCT FROM p_request_hash THEN RAISE EXCEPTION 'request key conflict'; END IF;
  RETURN to_jsonb(old);
 END IF;
 IF (SELECT count(*) FROM public.shop_orders WHERE ip_hash=p_ip_hash AND created_at>now()-interval '10 minutes')>=5
  OR (SELECT count(*) FROM public.shop_orders WHERE created_at>now()-interval '1 hour')>=100 THEN RAISE EXCEPTION 'too many requests'; END IF;
 IF p_cart IS NULL OR jsonb_typeof(p_cart)<>'array' OR jsonb_array_length(p_cart) NOT BETWEEN 1 AND 20 THEN RAISE EXCEPTION 'invalid cart'; END IF;
 IF p_customer IS NULL OR coalesce(length(trim(p_customer->>'name')),0) NOT BETWEEN 2 AND 80
  OR coalesce(p_customer->>'phone','') !~ '^\+?[0-9]{8,15}$'
  OR coalesce(p_customer->>'email','') !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  OR coalesce(length(p_customer->>'email'),999)>160
  OR coalesce(p_customer->>'fulfillment','') NOT IN ('pickup','delivery')
  OR coalesce(p_customer->>'payment','') NOT IN ('transfer','store','credit')
  OR coalesce(length(p_customer->>'note'),0)>500 THEN RAISE EXCEPTION 'invalid customer'; END IF;
 IF p_customer->>'fulfillment'='delivery' AND (coalesce(length(trim(p_customer->>'address')),0) NOT BETWEEN 8 AND 300 OR p_customer->>'payment'='store') THEN RAISE EXCEPTION 'invalid delivery'; END IF;
 FOR line IN SELECT * FROM jsonb_array_elements(p_cart) LOOP
  IF coalesce(line->>'qty','') !~ '^[1-9][0-9]?$' OR coalesce(length(line->>'id'),0) NOT BETWEEN 1 AND 160 THEN RAISE EXCEPTION 'invalid quantity'; END IF;
  n:=(line->>'qty')::integer;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(snapshot) x WHERE x->>'id'=line->>'id') THEN RAISE EXCEPTION 'duplicate product'; END IF;
  SELECT * INTO stock FROM public.inventory WHERE id=line->>'id';
  IF NOT FOUND OR stock.price IS NULL OR stock.price<=0 OR stock.price<>trunc(stock.price) OR stock.qty IS NULL OR stock.qty<n
   OR stock.stock_status IN ('售完','售出','停售','缺貨')
   OR EXISTS(SELECT 1 FROM public.shop_product_rules WHERE product_id=stock.id AND requires_quote) THEN RAISE EXCEPTION 'product unavailable'; END IF;
  snapshot:=snapshot||jsonb_build_array(jsonb_build_object('id',stock.id,'name',stock.name,'qty',n,'unit_price',stock.price));
  total:=total+(stock.price*n)::integer;
 END LOOP;
 INSERT INTO public.shop_orders(request_key,token_hash,request_hash,ip_hash,customer,items,subtotal,payment,environment,card_checkout)
 VALUES(p_key,p_token_hash,p_request_hash,p_ip_hash,p_customer,snapshot,total,p_customer->>'payment',p_environment,p_customer->>'payment'='credit') RETURNING * INTO old;
 RETURN to_jsonb(old);
END $$;

CREATE OR REPLACE FUNCTION public.shop_approve_manual(p_id uuid,p_version timestamptz,p_shipping integer,p_message text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE target public.shop_orders; line jsonb;
BEGIN
 SELECT * INTO target FROM public.shop_orders WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR target.updated_at IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'version conflict'; END IF;
 IF coalesce(length(trim(p_message)),0) NOT BETWEEN 5 AND 2000 OR (target.payment NOT IN ('transfer','store') AND NOT target.card_checkout) THEN RAISE EXCEPTION 'payment instructions required'; END IF;
 FOR line IN SELECT * FROM jsonb_array_elements(target.items) LOOP
  IF EXISTS(SELECT 1 FROM public.shop_product_rules WHERE product_id=line->>'id' AND requires_quote) THEN RAISE EXCEPTION 'product unavailable'; END IF;
 END LOOP;
 PERFORM public.shop_approve(p_id,p_version,p_shipping);
 UPDATE public.shop_orders SET customer_message=trim(p_message),hold_until=CASE WHEN payment IN ('transfer','credit') THEN now()+interval '48 hours' ELSE NULL END,updated_at=clock_timestamp() WHERE id=p_id RETURNING * INTO target;
 RETURN to_jsonb(target);
END $$;

CREATE OR REPLACE FUNCTION public.shop_expire_unpaid() RETURNS void
LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 UPDATE public.shop_orders SET status='cancelled',customer_message='付款期限已過，本次訂購已取消。如已付款，請先聯絡店家核對，勿重複付款。',updated_at=clock_timestamp()
 WHERE id IN (SELECT id FROM public.shop_orders WHERE status='awaiting_payment' AND (payment='transfer' OR card_checkout) AND hold_until<now() FOR UPDATE SKIP LOCKED);
$$;

CREATE OR REPLACE FUNCTION public.shop_cancel(p_id uuid,p_version timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE target public.shop_orders;
BEGIN
 SELECT * INTO target FROM public.shop_orders WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR target.updated_at IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'version conflict'; END IF;
 IF target.status NOT IN ('awaiting_confirmation','awaiting_payment','payment_review') OR target.paid_at IS NOT NULL OR (target.payment NOT IN ('transfer','store') AND (NOT target.card_checkout OR target.trade_no IS NOT NULL)) THEN RAISE EXCEPTION 'cancellation not allowed, reconcile payment first'; END IF;
 UPDATE public.shop_orders SET status='cancelled',customer_message='本次訂購已取消。如已付款，請聯絡店家核對款項，勿重複付款。',updated_at=clock_timestamp() WHERE id=p_id RETURNING * INTO target;
 RETURN to_jsonb(target);
END $$;

CREATE OR REPLACE FUNCTION public.backoffice_convert_shop_order(p_shop_id uuid,p_version timestamptz,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE source public.shop_orders; linked text; result jsonb; payload jsonb; line jsonb; total numeric:=0;
BEGIN
 IF public.dk_require_backoffice()<>'admin' THEN RAISE EXCEPTION 'permission denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO source FROM public.shop_orders WHERE id=p_shop_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION '找不到網站訂購'; END IF;
 SELECT core_order_id INTO linked FROM public.shop_order_links WHERE shop_order_id=p_shop_id;
 IF linked IS NOT NULL THEN RETURN jsonb_build_object('id',linked,'shop_already_linked',true); END IF;
 IF source.environment<>'live' OR source.status NOT IN ('awaiting_payment','payment_review','paid') OR source.shipping_fee IS NULL THEN
  RAISE EXCEPTION '請先確認網站供貨與運費；測試、取消或已交付的歷史單不能轉單';
 END IF;
 IF source.payment='credit' AND (NOT source.card_checkout OR source.status<>'paid') THEN
  RAISE EXCEPTION '信用卡訂單需先由綠界驗證付款';
 END IF;
 IF source.updated_at IS DISTINCT FROM p_version THEN RAISE EXCEPTION '網站訂購已更新，請重新載入後再轉單'; END IF;
 IF source.hold_until<now() AND source.status='awaiting_payment' THEN RAISE EXCEPTION '網站訂購保留期限已過，請先核對'; END IF;
 IF p_payload->>'shop_reviewed' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION '請先核對此網站單未曾手動建單，且實際零件與整機未重複加入'; END IF;
 IF EXISTS(SELECT 1 FROM public.orders WHERE order_no=source.order_no OR strpos(coalesce(extra->>'quote_note',''),source.order_no)>0) THEN RAISE EXCEPTION '已有記錄此網站單號的後台訂單，請先核對，避免重複建單'; END IF;
 IF p_payload->>'status' IS DISTINCT FROM 'confirmed' THEN RAISE EXCEPTION '轉單時請選擇已確認，先核對實際零件或整機'; END IF;
 IF jsonb_typeof(p_payload->'items') IS DISTINCT FROM 'array' OR jsonb_array_length(p_payload->'items') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION '請加入實際零件或整機'; END IF;
 FOR line IN SELECT * FROM jsonb_array_elements(p_payload->'items') LOOP
  IF coalesce(line->>'fulfillment_type','') NOT IN ('inventory','procurement') OR coalesce(trim(line->>'category'),'')='' THEN
   RAISE EXCEPTION '網站轉單請選擇實際庫存或需要採購，並填品類；不能以零成本服務代替商品';
  END IF;
  IF coalesce((line->>'qty')::numeric,0)<=0 OR coalesce((line->>'unit_price')::numeric,-1)<0 THEN RAISE EXCEPTION '品項數量或售價錯誤'; END IF;
  total:=total+(line->>'qty')::numeric*(line->>'unit_price')::numeric;
 END LOOP;
 IF total IS DISTINCT FROM source.subtotal::numeric OR coalesce((p_payload->>'shipping_income')::numeric,0)<>source.shipping_fee OR coalesce((p_payload->>'discount')::numeric,0)<>0 THEN
  RAISE EXCEPTION '轉單商品合計與運費須符合網站原單；請勿重複加入整機與零件售價';
 END IF;
 payload:=p_payload||jsonb_build_object('customer_name',source.customer->>'name','customer_phone',source.customer->>'phone',
  'customer_source','其他','payment_method',CASE source.payment WHEN 'store' THEN 'cash' WHEN 'credit' THEN 'card' ELSE 'transfer' END,
  'payment_status',CASE WHEN source.status='paid' THEN 'paid' ELSE 'unpaid' END,
  'received_amount',CASE WHEN source.status='paid' THEN source.subtotal+source.shipping_fee ELSE 0 END,
  'deposit_amount',0,'payment_date',CASE WHEN source.status='paid' THEN (source.paid_at AT TIME ZONE 'Asia/Taipei')::date::text ELSE NULL END,
  'payment_reference',CASE WHEN source.status='paid' THEN source.order_no||'：'||coalesce(source.gateway_trade_no,source.manual_reference,'網站已核實收款') ELSE '' END,
  'delivery_status','pending','delivered_at',NULL,
  'delivery_note',CASE WHEN source.customer->>'fulfillment'='pickup' THEN '到店自取' ELSE coalesce(source.customer->>'address','') END,
  'quote_note','來源網站訂購：'||source.order_no||E'\n'||coalesce(p_payload->>'quote_note',''));
 result:=public.backoffice_create_order_checked(payload);
 linked:=result->>'id';
 INSERT INTO public.shop_order_links(shop_order_id,core_order_id,created_by) VALUES(p_shop_id,linked,auth.uid());
 UPDATE public.orders SET extra=coalesce(extra,'{}')||jsonb_build_object('shop_order_id',p_shop_id,'shop_order_no',source.order_no) WHERE id=linked;
 -- Converted orders use the core workflow; unpaid expiry no longer cancels them silently.
 UPDATE public.shop_orders SET hold_until=NULL,updated_at=clock_timestamp() WHERE id=p_shop_id;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION public.shop_start_card(p_id uuid,p_token_hash text,p_environment text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE target public.shop_orders;
BEGIN
 SELECT * INTO target FROM public.shop_orders WHERE id=p_id AND token_hash=p_token_hash FOR UPDATE;
 IF NOT FOUND OR NOT target.card_checkout OR target.payment<>'credit' OR target.environment IS DISTINCT FROM p_environment THEN
  RAISE EXCEPTION 'request not found';
 END IF;
 IF target.status='payment_pending' AND target.trade_no LIKE 'DKC%' AND target.hold_until>clock_timestamp() THEN
  RETURN to_jsonb(target);
 END IF;
 IF target.status<>'awaiting_payment' OR target.hold_until IS NULL OR target.hold_until<=clock_timestamp() THEN
  RAISE EXCEPTION 'card payment not available';
 END IF;
 UPDATE public.shop_orders SET status='payment_pending',
  trade_no='DKC'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,17)),
  payment_started_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=p_id RETURNING * INTO target;
 RETURN to_jsonb(target);
END $$;

CREATE OR REPLACE FUNCTION public.shop_apply_card(p_trade text,p_amount integer,p_gateway_trade text,p_environment text,p_success boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE target public.shop_orders;
BEGIN
 SELECT * INTO target FROM public.shop_orders WHERE trade_no=p_trade FOR UPDATE;
 IF NOT FOUND OR NOT target.card_checkout OR target.payment<>'credit' OR p_trade !~ '^DKC[A-F0-9]{17}$' THEN
  RAISE EXCEPTION 'unknown card trade';
 END IF;
 IF NOT p_success AND target.status='payment_review' AND target.environment=p_environment
  AND p_amount=target.subtotal+target.shipping_fee THEN RETURN to_jsonb(target); END IF;
 RETURN public.shop_apply_payment(p_trade,p_amount,p_gateway_trade,p_environment,false,p_success);
END $$;

REVOKE ALL ON FUNCTION public.shop_start_card(uuid,text,text),public.shop_apply_card(text,integer,text,text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.shop_start_card(uuid,text,text),public.shop_apply_card(text,integer,text,text,boolean) TO service_role;

COMMIT;
