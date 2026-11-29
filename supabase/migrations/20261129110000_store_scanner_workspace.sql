-- Additive front-counter workflow: delegates all stock, cost, funding and order
-- mutations to the existing checked order RPC. No historical data is rewritten.
begin;
create table if not exists public.store_product_barcodes (
 code text primary key check (length(code) between 1 and 120 and code=upper(btrim(code))),
 item_id text not null references public.inventory_items(id) on delete cascade,
 created_by uuid not null,
 created_at timestamptz not null default now()
);
create table if not exists public.store_checkout_requests (
 request_id uuid primary key,
 actor_id uuid not null,
 payload jsonb not null,
 result jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.store_product_barcodes enable row level security;
alter table public.store_checkout_requests enable row level security;
revoke all on public.store_product_barcodes,public.store_checkout_requests from public,anon,authenticated;

create or replace function public.backoffice_store_scan(p_code text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_code text:=upper(btrim(coalesce(p_code,''))); i public.inventory_items; s public.inventory_serials; ids text[]; n integer;
begin
 perform public.dk_require_backoffice();
 if length(v_code) not between 1 and 120 then raise exception '請掃描有效條碼'; end if;
 select * into s from public.inventory_serials where upper(btrim(serial_no))=v_code;
 select array_agg(distinct iid) into ids from (
  select id iid from public.inventory_items where upper(btrim(sku))=v_code
  union select item_id from public.store_product_barcodes b where b.code=v_code
 ) x;
 n:=coalesce(cardinality(ids),0);
 if s.serial_no is not null and (n>1 or (n=1 and ids[1]<>s.item_id)) or n>1 then
  return jsonb_build_object('kind','ambiguous','message','條碼對應多個品項，請先核對庫存建檔');
 end if;
 if s.serial_no is not null then select * into i from public.inventory_items where id=s.item_id;
 elsif n=1 then select * into i from public.inventory_items where id=ids[1];
 else return jsonb_build_object('kind','unknown','message','找不到條碼，請搜尋商品或由管理員綁定商品條碼'); end if;
 if i.id is null then return jsonb_build_object('kind','unknown'); end if;
 return jsonb_build_object('kind',case when s.serial_no is null then 'product' else 'serial' end,
  'item_id',i.id,'sku',i.sku,'name',i.name,'category',i.category,'spec',i.spec,'qty',i.qty_on_hand,'price',i.price_list,
  'sellable',coalesce(i.qty_on_hand,0)>0 and not coalesce(i.is_archived,false) and coalesce(i.status,'') in ('READY','CLEARANCE'),'item_status',i.status,
  'requires_serial',exists(select 1 from public.inventory_serials x where x.item_id=i.id and x.status in ('in_stock','reserved','sold','assembled')),
  'serial_no',s.serial_no,'serial_available',s.status='in_stock' and s.order_id is null and s.assembly_id is null,'serial_status',s.status);
end $$;

create or replace function public.backoffice_store_bind_barcode(p_code text,p_item_id text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c text:=upper(btrim(coalesce(p_code,''))); old_id text;
begin
 if public.dk_require_backoffice()<>'admin' then raise exception '僅管理員可綁定商品條碼' using errcode='42501'; end if;
 if length(c) not between 1 and 120 or not exists(select 1 from public.inventory_items where id=p_item_id) then raise exception '條碼或商品無效'; end if;
 perform pg_advisory_xact_lock(hashtextextended('store-barcode:'||c,0));
 if exists(select 1 from public.inventory_serials where upper(btrim(serial_no))=c) then raise exception '此為產品序號，不可綁成共用條碼'; end if;
 if exists(select 1 from public.inventory_items where upper(btrim(sku))=c and id<>p_item_id) then raise exception '條碼已由其他商品使用'; end if;
 select item_id into old_id from public.store_product_barcodes where code=c;
 if old_id is not null and old_id<>p_item_id then raise exception '條碼已綁定其他商品，不可覆蓋'; end if;
 insert into public.store_product_barcodes(code,item_id,created_by) values(c,p_item_id,auth.uid()) on conflict(code) do nothing;
 return public.backoffice_store_scan(c);
end $$;

create or replace function public.backoffice_store_checkout(p_request_id uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 old public.store_checkout_requests; i public.inventory_items; s public.inventory_serials;
 line jsonb; rec record; sn text; seen text[]:='{}'; serials jsonb; needed numeric; price numeric;
 subtotal numeric:=0; disc numeric; due numeric; lines jsonb:='[]'; outcome jsonb;
 oid text; ono text; d date; st text; pay text; actor uuid; order_payload jsonb; version text;
begin
 perform public.dk_require_backoffice();
 actor:=auth.uid();
 if p_request_id is null or jsonb_typeof(p_payload) is distinct from 'object' then raise exception '結帳資料無效'; end if;
 perform pg_advisory_xact_lock(hashtextextended('store-checkout:'||p_request_id::text,0));
 select * into old from public.store_checkout_requests where request_id=p_request_id;
 if found then
  if old.actor_id<>actor or old.payload<>p_payload then raise exception '結帳編號已使用，請核對原交易' using errcode='42501'; end if;
  return old.result||jsonb_build_object('idempotent',true);
 end if;
 if jsonb_typeof(p_payload->'items') is distinct from 'array' or jsonb_array_length(p_payload->'items') not between 1 and 100 then raise exception '請加入商品（最多100種）'; end if;
 pay:=p_payload->>'payment_method'; st:=p_payload->>'sales_type';
 if pay is null or pay not in ('cash','transfer','card') or st is null or st not in ('整機','零組件','零件升級','周邊') then raise exception '請選擇付款方式及銷售類型'; end if;
 if (p_payload->>'confirmed') is distinct from 'true' then raise exception '請確認已實際收款與交付'; end if;
 disc:=coalesce((p_payload->>'discount')::numeric,0);
 if disc<0 or disc<>trunc(disc) or disc>100000000 then raise exception '折扣金額不正確'; end if;
 -- Lock in the original order writer's item order; one row per product.
 for rec in select value l from jsonb_array_elements(p_payload->'items') order by value->>'item_id' loop
  line:=rec.l;
  if coalesce(line->>'item_id','')='' or line->>'item_id'=any(seen) then raise exception '商品重複或缺少編號'; end if;
  seen:=array_append(seen,line->>'item_id');
  select * into i from public.inventory_items where id=line->>'item_id' for update;
  if not found or coalesce(i.is_archived,false) or coalesce(i.qty_on_hand,0)<=0 or coalesce(i.status,'') not in ('READY','CLEARANCE') then raise exception '商品已無可售庫存'; end if;
  needed:=(line->>'qty')::numeric; price:=(line->>'unit_price')::numeric;
  if needed is null or needed<=0 or needed<>trunc(needed) or needed>1000 or needed>i.qty_on_hand then raise exception '庫存不足或數量不正確：%',i.name; end if;
  if price is null or price<=0 or price<>trunc(price) or price>100000000 or price is distinct from i.price_list then raise exception '商品售價已變更或未設定：%，請重新掃描核對',i.name; end if;
  if nullif(btrim(coalesce(i.category,'')),'') is null then raise exception '商品尚未分類：%',i.name; end if;
  serials:=coalesce(line->'serials','[]'::jsonb);
  if jsonb_typeof(serials) is distinct from 'array' then raise exception '序號資料無效'; end if;
  if jsonb_array_length(serials) not in (0,needed) then raise exception '序號數量與商品數量不符'; end if;
  if jsonb_array_length(serials)=0 and exists(select 1 from public.inventory_serials x where x.item_id=i.id and x.status in ('in_stock','reserved','sold','assembled')) then raise exception '此商品須逐件掃描序號：%',i.name; end if;
  for sn in select btrim(value) from jsonb_array_elements_text(serials) order by upper(btrim(value)) loop
   select * into s from public.inventory_serials where upper(btrim(serial_no))=upper(sn) for update;
   if not found or s.item_id<>i.id or s.status<>'in_stock' or s.order_id is not null or s.assembly_id is not null then raise exception '序號不符或已售出／預留：%',sn; end if;
  end loop;
  if (select count(distinct upper(btrim(value))) from jsonb_array_elements_text(serials))<>jsonb_array_length(serials) then raise exception '序號重複'; end if;
  subtotal:=subtotal+needed*price;
  lines:=lines||jsonb_build_array(jsonb_build_object('line_key','pos-'||i.id,'fulfillment_type','inventory','item_id',i.id,'sku',i.sku,'name',i.name,'spec',i.spec,'category',i.category,'qty',needed,'unit_price',price));
 end loop;
 due:=subtotal-disc;
 if due<=0 or due>100000000 or (p_payload->>'received_amount')::numeric is distinct from due then raise exception '請核對實際收款及折扣'; end if;
 d:=public.dk_taiwan_today();
 ono:='POS-'||to_char(d,'YYYYMMDD')||'-'||upper(left(replace(p_request_id::text,'-',''),16));
 order_payload:=jsonb_build_object('order_no',ono,'customer_name',left(coalesce(p_payload->>'customer_name',''),80),'customer_source','路過／門市','sales_type',st,
 'status','confirmed','payment_method',pay,'payment_status','paid','received_amount',due,'payment_date',d,'delivery_status','delivered','delivered_at',d,
 'payment_reference',left(coalesce(p_payload->>'payment_reference',''),120),'shipping_income',0,'discount',disc,'items',lines);
 outcome:=public.backoffice_create_order_checked(order_payload);
 oid:=outcome->>'id';
 if coalesce(oid,'')='' then raise exception '結帳未取得訂單編號'; end if;
 -- The existing completion guard requires delivery recorded first. Both existing
 -- writes execute within this one transaction and use the same lines.
 select updated_at::text into version from public.orders where id=oid;
 perform public.backoffice_update_order_checked(version,order_payload||jsonb_build_object('id',oid,'status','completed'));
 -- Record the exact goods sold without fabricating assembly, test or shipment scans.
 for rec in select value l from jsonb_array_elements(p_payload->'items') loop
  line:=rec.l;
  for sn in select btrim(value) from jsonb_array_elements_text(coalesce(line->'serials','[]'::jsonb)) loop
   update public.inventory_serials set order_id=oid,order_line_key='pos-'||(line->>'item_id'),status='sold',updated_at=now()
    where upper(btrim(serial_no))=upper(sn) and item_id=line->>'item_id'
      and ((status='in_stock' and order_id is null) or (status in ('reserved','sold') and order_id=oid));
   if not found then raise exception '序號未成功登記：%',sn; end if;
  end loop;
 end loop;
 outcome:=jsonb_build_object('id',oid,'order_no',ono,'total',due,'status','completed');
 insert into public.store_checkout_requests(request_id,actor_id,payload,result) values(p_request_id,actor,p_payload,outcome);
 return outcome;
end $$;
revoke all on function public.backoffice_store_scan(text),public.backoffice_store_bind_barcode(text,text),public.backoffice_store_checkout(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.backoffice_store_scan(text),public.backoffice_store_bind_barcode(text,text),public.backoffice_store_checkout(uuid,jsonb) to authenticated;
commit;
