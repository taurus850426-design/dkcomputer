-- Resolve a scanned individual serial against the saved order, then reuse
-- the existing checked reservation operation. No new inventory movement.
begin;
create or replace function public.backoffice_assembly_auto_scan(p_order_id text,p_serial text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.orders; s public.inventory_serials; code text; keys text[]; state jsonb; target text;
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
 if coalesce(cardinality(keys),0)=0 then return jsonb_build_object('outcome','rejected','message','零件不屬於本單、尚未到貨或核對數量已滿','state',state); end if;
 if cardinality(keys)<>1 then return jsonb_build_object('outcome','ambiguous','message','同一零件對應多個未完成品項，請人工選擇','line_keys',to_jsonb(keys),'state',state); end if;
 target:=keys[1];
 state:=public.backoffice_scan_operation('bind',o.id,s.serial_no,target,'');
 return jsonb_build_object('outcome','bound','message','已登記組裝序號','serial',s.serial_no,'line_key',target,'state',state);
end $$;
revoke all on function public.backoffice_assembly_auto_scan(text,text) from public,anon,authenticated;
grant execute on function public.backoffice_assembly_auto_scan(text,text) to authenticated;
commit;
