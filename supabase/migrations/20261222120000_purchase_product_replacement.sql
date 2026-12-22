BEGIN;

CREATE OR REPLACE FUNCTION public.backoffice_replace_purchase_product(
  p_row jsonb, p_expected_updated_at text, p_action jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  purchase public.purchase_orders%ROWTYPE;
  source_order public.orders%ROWTYPE;
  source_line public.order_items%ROWTYPE;
  old_item jsonb;
  replacement jsonb;
  audit jsonb;
  position integer;
  purchase_id text := p_row->>'id';
  old_id text := p_action->>'purchase_item_id';
  product_name text := pg_catalog.btrim(COALESCE(p_action->>'name',''));
  category text := pg_catalog.btrim(COALESCE(p_action->>'category',''));
  source_id text;
  line_key text;
  old_ordered boolean;
  previous_cost numeric;
  saved_at timestamptz;
BEGIN
  IF public.dk_require_backoffice() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'admin only';
  END IF;
  IF product_name='' OR pg_catalog.length(product_name)>500 OR category='' OR pg_catalog.length(category)>100 THEN
    RAISE EXCEPTION '請填寫有效的商品類別與名稱';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dk-po:' || purchase_id,0));
  SELECT * INTO purchase FROM public.purchase_orders WHERE id=purchase_id FOR UPDATE;
  IF NOT FOUND OR purchase.deleted_at IS NOT NULL OR purchase.status NOT IN ('draft','ordered','partial') THEN
    RAISE EXCEPTION '找不到可更換商品的叫貨單';
  END IF;
  IF p_expected_updated_at IS NULL OR
    (CASE WHEN p_expected_updated_at='legacy:null' THEN purchase.updated_at IS NOT NULL
      ELSE purchase.updated_at IS DISTINCT FROM p_expected_updated_at::timestamptz END) THEN
    RAISE EXCEPTION '叫貨單已由其他裝置更新，請重新載入後再核對';
  END IF;
  SELECT item,(n-1)::integer INTO old_item,position
    FROM pg_catalog.jsonb_array_elements(purchase.items_json) WITH ORDINALITY AS entry(item,n)
    WHERE item->>'id'=old_id;
  IF old_item IS NULL THEN RAISE EXCEPTION '品項已異動，請重新載入叫貨單'; END IF;
  IF old_item->>'procurementStatus'='received'
    OR COALESCE(old_item->>'receivedAt','')<>''
    OR COALESCE(old_item->>'receiptLedgerId','')<>''
    OR COALESCE(old_item->>'receiptInventoryItemId','')<>''
    OR (pg_catalog.jsonb_typeof(old_item->'serialNumbers')='array' AND old_item->'serialNumbers'<>'[]'::jsonb)
    OR EXISTS (SELECT 1 FROM public.inventory_ledger
      WHERE ref_type='PURCHASE_RECEIPT' AND ref_id='purchase-order:'||purchase.id||':'||old_id) THEN
    RAISE EXCEPTION '此品項已有到貨或入庫紀錄，請使用退換貨流程';
  END IF;
  IF product_name=COALESCE(NULLIF(old_item->>'selectedSpec',''),old_item->>'requestText')
    AND product_name=old_item->>'requestText' AND category=old_item->>'category' THEN
    RAISE EXCEPTION '請輸入不同的商品名稱或類別';
  END IF;
  old_ordered := COALESCE(old_item->>'shortageState','')<>'replacement_pending'
    AND (COALESCE(old_item->>'procurementStatus','')='ordered' OR purchase.status IN ('ordered','partial'));
  IF old_ordered AND p_action->>'supplier_confirmed' IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION '請先確認原廠商取消舊品項，避免重複出貨';
  END IF;
  source_id := NULLIF(old_item->>'sourceSalesOrderId','');
  line_key := NULLIF(old_item->>'sourceSalesOrderLineKey','');
  IF (source_id IS NULL) <> (line_key IS NULL) OR
    (source_id IS NULL AND COALESCE(purchase.data_json->>'sourceSalesOrderId','')<>'') THEN
    RAISE EXCEPTION '來源訂單連結不完整，請先核對原單';
  END IF;

  IF source_id IS NOT NULL THEN
    SELECT * INTO source_order FROM public.orders WHERE id=source_id FOR UPDATE;
    IF NOT FOUND OR source_order.status IS NULL OR source_order.status NOT IN ('confirmed','paid')
      OR source_order.shipped_at IS NOT NULL OR source_order.extra->>'delivery_status'='delivered'
      OR COALESCE(source_order.extra->>'delivered_at','')<>'' THEN
      RAISE EXCEPTION '來源訂單須已確認且尚未交付，已出貨或已交付請使用退換貨流程';
    END IF;
    IF p_action->>'expected_source_updated_at' IS NULL OR source_order.updated_at IS DISTINCT FROM
        (p_action->>'expected_source_updated_at')::timestamptz THEN
      RAISE EXCEPTION '原訂單已異動，請重新同步後再儲存';
    END IF;
    SELECT * INTO STRICT source_line FROM public.order_items
      WHERE order_id=source_id AND (extra->>'line_key'=line_key OR id=source_id||':'||line_key)
      FOR UPDATE;
    IF source_line.item_id IS NOT NULL OR source_line.extra->>'fulfillment_type' IS DISTINCT FROM 'procurement'
      OR COALESCE(source_line.extra->>'procurement_received','false')<>'false'
      OR source_line.qty IS DISTINCT FROM (old_item->>'quantity')::numeric OR source_line.qty<=0
      OR EXISTS (SELECT 1 FROM public.inventory_serials serial
        WHERE serial.order_id=source_id AND serial.order_line_key=old_item->>'sourceSalesOrderLineKey') THEN
      RAISE EXCEPTION '來源品項已入庫、出庫或數量不同，請先核對原單';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.purchase_orders po
      CROSS JOIN LATERAL pg_catalog.jsonb_array_elements(po.items_json) item
      WHERE po.deleted_at IS NULL AND po.status<>'cancelled'
        AND (po.id<>purchase.id OR item->>'id'<>old_id)
        AND item->>'sourceSalesOrderId'=source_id AND item->>'sourceSalesOrderLineKey'=line_key
    ) THEN RAISE EXCEPTION '原品項有重複的採購連結，請先核對叫貨單'; END IF;

    SELECT cost_unit INTO previous_cost FROM public.order_item_costs WHERE order_item_id=source_line.id;
    IF COALESCE(previous_cost,0)<>0 OR EXISTS (
      SELECT 1 FROM public.procurement_cost_snapshots cost
      WHERE cost.order_id=source_id AND cost.line_key=old_item->>'sourceSalesOrderLineKey'
    ) THEN
      PERFORM public.backoffice_clear_procurement_cost(source_id,line_key);
    END IF;
    UPDATE public.order_items SET name=product_name,spec=product_name,sku=NULL,
      extra=(extra-ARRAY['preferred_vendor','procurement_cost_locked','procurement_vendor','procurement_quote_id','procurement_quoted_at']) ||
        pg_catalog.jsonb_build_object('category',category)
      WHERE id=source_line.id;
    UPDATE public.order_scan_checks SET tested_signature=NULL,ship_checked=false,
      exceptions=exceptions-line_key,updated_at=pg_catalog.clock_timestamp()
      WHERE order_id=source_id;
    UPDATE public.orders SET updated_at=GREATEST(pg_catalog.clock_timestamp(),updated_at+interval '1 microsecond')
      WHERE id=source_id;
  END IF;

  -- Keep the old supplier snapshot in history and give the new product a new receipt identity.
  -- The customer line key stays stable so ordinary order sync never creates a second requirement.
  replacement := old_item || pg_catalog.jsonb_build_object(
    'id','poi-replace-'||pg_catalog.replace(pg_catalog.gen_random_uuid()::text,'-',''),
    'replacesPurchaseItemId',old_id,
    'requestText',product_name,'selectedSpec',product_name,'category',category,
    'selectedVendor','','manualVendor','','selectedQuoteId',NULL,'quotedAt','',
    'selectedUnitPrice',NULL,'manualUnitPrice',NULL,'quoteStatus','pending','costSyncedAt','',
    'procurementStatus','pending','shortageExpectedDate','',
    'shortageState',CASE WHEN old_ordered OR purchase.status IN ('ordered','partial') THEN 'replacement_pending' ELSE '' END
  );
  saved_at := GREATEST(pg_catalog.clock_timestamp(),purchase.updated_at+interval '1 microsecond');
  audit := pg_catalog.jsonb_build_object('at',saved_at,'by',auth.uid(),'mode','product',
    'reason',CASE WHEN old_ordered THEN '原廠商已確認取消舊品項' ELSE '' END,
    'before',old_item,'after',replacement,'syncSpec',source_id IS NOT NULL,
    'sourceBefore',CASE WHEN source_id IS NOT NULL THEN pg_catalog.to_jsonb(source_line) END,
    'sourceCostBefore',previous_cost,'supplierConfirmed',old_ordered);
  purchase.items_json := pg_catalog.jsonb_set(purchase.items_json,ARRAY[position::text],replacement);
  purchase.data_json := COALESCE(purchase.data_json,'{}'::jsonb) || pg_catalog.jsonb_build_object(
    'items',purchase.items_json,'updatedAt',saved_at,'cloudUpdatedAt',saved_at,
    'shortageHistory',COALESCE(purchase.data_json->'shortageHistory','[]'::jsonb)||pg_catalog.jsonb_build_array(audit));
  UPDATE public.purchase_orders SET items_json=purchase.items_json,data_json=purchase.data_json,updated_at=saved_at
    WHERE id=purchase.id RETURNING * INTO purchase;
  RETURN pg_catalog.jsonb_build_object('purchase_order',pg_catalog.to_jsonb(purchase),'operation',
    pg_catalog.jsonb_build_object('linked',source_id IS NOT NULL,'replacement_id',replacement->>'id'));
EXCEPTION
  WHEN no_data_found OR too_many_rows THEN
    RAISE EXCEPTION '找不到唯一對應的原訂單品項，請先核對';
END;
$$;
REVOKE ALL ON FUNCTION public.backoffice_replace_purchase_product(jsonb,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.backoffice_replace_purchase_product(jsonb,text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.dk_guard_replacement_supplier_quote()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_catalog.jsonb_array_elements(NEW.items_json) item
    JOIN LATERAL pg_catalog.jsonb_array_elements(OLD.items_json) previous
      ON previous->>'id'=item->>'id'
    WHERE item->>'replacesPurchaseItemId' IS NOT NULL
      AND item->>'procurementStatus'='ordered'
      AND previous->>'procurementStatus' IS DISTINCT FROM 'ordered'
      AND (COALESCE(NULLIF(item->>'selectedVendor',''),item->>'manualVendor','')=''
        OR GREATEST(COALESCE((item->>'selectedUnitPrice')::numeric,0),
                    COALESCE((item->>'manualUnitPrice')::numeric,0))<=0)
  ) THEN RAISE EXCEPTION '請先為替代品採用廠商報價，再確認叫貨'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.dk_guard_replacement_supplier_quote() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS dk_guard_replacement_supplier_quote ON public.purchase_orders;
CREATE TRIGGER dk_guard_replacement_supplier_quote BEFORE UPDATE OF items_json ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.dk_guard_replacement_supplier_quote();

COMMIT;
