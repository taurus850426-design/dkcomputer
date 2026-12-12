-- Resolve a scanned individual serial against the saved order, then reuse
-- the checked reservation operation. A same-item swap changes units, not quantities.
begin;
create or replace function public.backoffice_assembly_scan_with_exchange(p_order_id text,p_serial text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; s public.inventory_serials; code text; keys text[]; state jsonb; target text; previous public.inventory_serials;
begin
 perform public.dk_require_backoffice();
 code:=btrim(coalesce(p_serial,''));
 if length(code) not between 1 and 120 or code !~ '^[!-~]+$' then raise exception '請掃描有效的個別 S/N'; end if;
 select * into o from public.orders where id=p_order_id for update;
 if not found or o.status not in ('confirmed','pending','paid') then raise exception '請先確認訂單；結束訂單不可組裝'; end if;
 select * into s from public.inventory_serials where upper(btrim(serial_no))=upper(code) for update;
 if not found then return jsonb_build_object('outcome','unknown','message','序號尚未入庫，請先補登或登記到貨'); end if;
 if s.assembly_id is not null or s.status not in ('in_stock','reserved') or (s.status='reserved' and s.order_id is null) or (s.order_id is not null and s.order_id<>o.id) then
  return jsonb_build_object('outcome','rejected','message','此序號已售出、停用、組入整機或保留給其他訂單');
 end if;
 state:=public.backoffice_scan_operation('read',o.id);
 if exists(select 1 from jsonb_array_elements(state->'lines') l cross join lateral jsonb_array_elements_text(l->'serials') x where upper(btrim(x))=upper(code)) then
  return jsonb_build_object('outcome','duplicate','message','此序號已核對，不重複登記','state',state);
 end if;
 select array_agg(k order by k) into keys from (
  select coalesce(l.extra->>'line_key',substr(l.id,length(o.id)+2)) k
  from public.order_items l where l.order_id=o.id and l.item_id=s.item_id
  and (s.order_id is null or s.order_line_key=coalesce(l.extra->>'line_key',substr(l.id,length(o.id)+2)))
  and exists(select 1 from jsonb_array_elements(state->'lines') j where j->>'line_key'=coalesce(l.extra->>'line_key',substr(l.id,length(o.id)+2))
   and j->>'exception' is null and jsonb_array_length(j->'serials')<l.qty)
 ) possible;
 if coalesce(cardinality(keys),0)=0 then
  -- A full one-unit line identifies exactly which serial can be swapped.
  select array_agg(j->>'line_key') into keys
  from jsonb_array_elements(state->'lines') j
  join public.order_items l on l.order_id=o.id
   and coalesce(l.extra->>'line_key',substr(l.id,length(o.id)+2))=j->>'line_key'
  where l.item_id=s.item_id and j->>'exception' is null
   and (s.order_id is null or s.order_line_key=j->>'line_key');
  if cardinality(keys)=1 then
   select x.* into previous from public.inventory_serials x
   join public.order_items l on l.order_id=o.id
     and coalesce(l.extra->>'line_key',substr(l.id,length(o.id)+2))=keys[1] and l.qty=1
   where x.order_id=o.id and x.order_line_key=keys[1] and x.item_id=s.item_id
    and x.status='reserved' and x.assembled_at is not null and x.assembly_id is null
   for update of x;
   if found then
    update public.inventory_serials set status='in_stock',order_id=null,order_line_key=null,
      assembled_at=null,updated_at=now() where serial_no=previous.serial_no;
    state:=public.backoffice_scan_operation('bind',o.id,s.serial_no,keys[1],'');
    return jsonb_build_object('outcome','replaced','message','已替換序號並更新庫存',
     'serial',s.serial_no,'previous_serial',previous.serial_no,'line_key',keys[1],'state',state);
   end if;
  end if;
  return jsonb_build_object('outcome','rejected','message','無法確定可替換的零件；請核對品項與原序號','state',state);
 end if;
 if cardinality(keys)<>1 then return jsonb_build_object('outcome','ambiguous','message','同一零件對應多個未完成品項，請人工選擇','line_keys',to_jsonb(keys),'state',state); end if;
 target:=keys[1];
 state:=public.backoffice_scan_operation('bind',o.id,s.serial_no,target,'');
 return jsonb_build_object('outcome','bound','message','已登記組裝序號','serial',s.serial_no,'line_key',target,'state',state);
end $$;
revoke all on function public.backoffice_assembly_scan_with_exchange(text,text) from public,anon,authenticated;
grant execute on function public.backoffice_assembly_scan_with_exchange(text,text) to authenticated;
CREATE OR REPLACE FUNCTION public.sync_receipt_serial_destination() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE x jsonb; prior jsonb;
BEGIN
 FOR x IN SELECT value FROM jsonb_array_elements(NEW.items_json) LOOP
  SELECT value INTO prior FROM jsonb_array_elements(OLD.items_json) WHERE value->>'id'=x->>'id';
  IF prior->>'procurementStatus'='received' AND x->>'procurementStatus'='received' AND prior->>'receiptDestination' IS DISTINCT FROM x->>'receiptDestination' THEN
   -- A replacement may have a different purchase receipt than the original unit.
   IF prior->>'receiptDestination'='customer' AND EXISTS(
    SELECT 1 FROM public.inventory_serials a WHERE a.order_id=prior->>'sourceSalesOrderId'
     AND a.order_line_key=prior->>'sourceSalesOrderLineKey' AND a.assembled_at IS NOT NULL
   ) THEN RAISE EXCEPTION '此到貨品項已有組裝核對，請先解除組裝再修改用途'; END IF;
   PERFORM 1 FROM public.inventory_serials WHERE purchase_order_id=NEW.id AND purchase_item_id=x->>'id' FOR UPDATE;
   IF EXISTS(SELECT 1 FROM public.inventory_serials WHERE purchase_order_id=NEW.id AND purchase_item_id=x->>'id' AND (assembled_at IS NOT NULL OR status NOT IN ('in_stock','reserved'))) THEN
    RAISE EXCEPTION '此到貨品項已有組裝核對或售後狀態，請先核對並解除組裝再修改用途';
   END IF;
   UPDATE public.inventory_serials SET
    order_id=CASE WHEN x->>'receiptDestination'='customer' THEN nullif(x->>'sourceSalesOrderId','') ELSE NULL END,
    order_line_key=CASE WHEN x->>'receiptDestination'='customer' THEN nullif(x->>'sourceSalesOrderLineKey','') ELSE NULL END,
    status=CASE WHEN x->>'receiptDestination'='customer' THEN 'reserved' ELSE 'in_stock' END,
    assembled_at=NULL,updated_at=now()
   WHERE purchase_order_id=NEW.id AND purchase_item_id=x->>'id';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.sync_receipt_serial_destination() FROM PUBLIC,anon,authenticated;
commit;
