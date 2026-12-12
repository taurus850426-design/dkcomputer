-- The scanner can receive part of a line. Split the pending quantities in
-- the same transaction as the standard receipt, preserving its ledger rules.
BEGIN;
CREATE OR REPLACE FUNCTION public.backoffice_receive_guided_purchase(
  p_row jsonb, p_expected_updated_at text, p_action jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  po public.purchase_orders;
  item jsonb;
  receipt_item jsonb;
  source_order public.orders;
  source_line public.order_items;
  total numeric;
  received numeric;
  position integer;
  receipt_key text;
  order_id text;
  line_key text;
  linked_order_id text;
  result jsonb;
  serials jsonb := coalesce(p_action->'serial_numbers','[]'::jsonb);
BEGIN
  IF public.dk_require_backoffice() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'admin only'; END IF;
  IF p_action->>'type' IS DISTINCT FROM 'receive' OR jsonb_typeof(serials) IS DISTINCT FROM 'array'
    THEN RAISE EXCEPTION 'invalid guided receipt'; END IF;
  IF coalesce(p_row->>'id','')='' THEN RAISE EXCEPTION '缺少叫貨單'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('dk-po:'||(p_row->>'id'),0));
  SELECT * INTO po FROM public.purchase_orders WHERE id=p_row->>'id' FOR UPDATE;
  IF NOT FOUND OR po.deleted_at IS NOT NULL OR po.status NOT IN ('ordered','partial')
    THEN RAISE EXCEPTION '目前叫貨單不可登記到貨'; END IF;
  IF p_expected_updated_at IS NULL OR
     (CASE WHEN p_expected_updated_at='legacy:null' THEN po.updated_at IS NOT NULL
       ELSE po.updated_at IS DISTINCT FROM p_expected_updated_at::timestamptz END)
    THEN RAISE EXCEPTION '叫貨單已更新，請重新載入'; END IF;

  SELECT x,(n-1)::integer INTO item,position
  FROM jsonb_array_elements(po.items_json) WITH ORDINALITY t(x,n)
  WHERE x->>'id'=p_action->>'purchase_item_id';
  IF item IS NULL OR item->>'procurementStatus'='received' OR coalesce(item->>'shortageState','')<>''
    THEN RAISE EXCEPTION '品項已到貨或目前不可登記到貨'; END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_ledger l WHERE l.ref_type='PURCHASE_RECEIPT'
    AND l.ref_id='purchase-order:'||po.id||':'||(item->>'id'))
    THEN RAISE EXCEPTION '原品項已有入庫流水，請先核對'; END IF;
  total:=(item->>'quantity')::numeric;
  received:=(p_action->>'received_quantity')::numeric;
  IF received IS NULL OR total IS NULL OR received::text IN ('NaN','Infinity','-Infinity')
     OR total::text IN ('NaN','Infinity','-Infinity') OR received<1 OR received>total
     OR received<>trunc(received) OR total<>trunc(total) OR jsonb_array_length(serials)>received
    THEN RAISE EXCEPTION '請核對到貨數量與序號'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(serials) x
    WHERE jsonb_typeof(x)<>'string' OR (x#>>'{}') !~ '^[!-~]{1,120}$')
    THEN RAISE EXCEPTION '請掃描有效的個別 S/N'; END IF;

  order_id:=nullif(item->>'sourceSalesOrderId','');
  line_key:=nullif(item->>'sourceSalesOrderLineKey','');
  linked_order_id:=coalesce(order_id,nullif(po.data_json->>'sourceSalesOrderId',''));
  IF linked_order_id IS NOT NULL THEN
    SELECT * INTO source_order FROM public.orders WHERE id=linked_order_id FOR UPDATE;
    IF NOT FOUND OR source_order.status IN ('refunded','cancelled','lost') OR
      (source_order.status IN ('shipped','completed') AND received<total)
      THEN RAISE EXCEPTION '來源訂單已結束或不存在，請逐項核對'; END IF;
    IF source_order.status IN ('shipped','completed') AND p_action->'reviewed_closed_source' IS DISTINCT FROM 'true'::jsonb
      THEN RAISE EXCEPTION '來源訂單已交付或完成，請核對是否曾入庫'; END IF;
  END IF;

  IF (order_id IS NULL) <> (line_key IS NULL) THEN RAISE EXCEPTION '來源品項連結不完整，請先核對'; END IF;
  IF p_action->>'destination'='customer' AND order_id IS NULL THEN RAISE EXCEPTION '缺少來源訂單'; END IF;
  IF p_action->>'destination'='customer' AND source_order.status NOT IN ('shipped','completed') THEN
    SELECT * INTO source_line FROM public.order_items l
    WHERE l.order_id=source_order.id AND (l.id=source_order.id||':'||line_key OR l.extra->>'line_key'=line_key)
    FOR UPDATE;
    IF NOT FOUND OR source_line.item_id IS NOT NULL OR source_line.qty<>total OR
      source_line.extra->>'fulfillment_type' IS DISTINCT FROM 'procurement' OR
      coalesce(source_line.extra->>'procurement_received','false')='true'
      THEN RAISE EXCEPTION '來源品項的數量或狀態已異動，請重新核對'; END IF;
  END IF;

  IF received<total THEN
    receipt_key:='pr-'||replace(gen_random_uuid()::text,'-','');
    receipt_item:=item||jsonb_build_object('id',receipt_key,'quantity',received);
    IF p_action->>'destination'='customer' THEN
      UPDATE public.order_items SET qty=total-received WHERE id=source_line.id;
      INSERT INTO public.order_items(id,order_id,item_id,sku,name,spec,qty,unit_price,extra)
      VALUES (source_order.id||':'||receipt_key,source_order.id,NULL,source_line.sku,
        source_line.name,source_line.spec,received,source_line.unit_price,
        source_line.extra||jsonb_build_object('line_key',receipt_key));
      receipt_item:=receipt_item||jsonb_build_object('sourceSalesOrderLineKey',receipt_key);
    ELSIF linked_order_id IS NOT NULL THEN
      RAISE EXCEPTION '客戶訂單的品項請以客戶訂單專用方式分批收貨';
    END IF;

    po.items_json:=jsonb_insert(jsonb_set(po.items_json,ARRAY[position::text,'quantity'],to_jsonb(total-received)),
      ARRAY[position::text],receipt_item,false);
    UPDATE public.purchase_orders SET items_json=po.items_json WHERE id=po.id;
    p_action:=p_action||jsonb_build_object('purchase_item_id',receipt_key);
  END IF;
  IF jsonb_array_length(serials)>0 THEN
    result:=public.backoffice_receive_scanned_purchase(to_jsonb(po),p_expected_updated_at,p_action);
  ELSE
    result:=public.backoffice_purchase_operation(to_jsonb(po),p_expected_updated_at,p_action);
  END IF;
  IF p_action->>'destination'='customer' AND source_order.status NOT IN ('shipped','completed') THEN
    UPDATE public.orders SET updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond') WHERE id=source_order.id;
  END IF;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.backoffice_receive_guided_purchase(jsonb,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.backoffice_receive_guided_purchase(jsonb,text,jsonb) TO authenticated;
COMMIT;
