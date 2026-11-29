-- Permit S/N-only registration and direct receipt, without inventing a shared barcode.
begin;
create or replace function public.backoffice_store_register_stock_codes(p_item_id text,p_barcode text,p_serials jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare i public.inventory_items; s public.inventory_serials; code text; sn text; n integer:=0; already integer:=0; registered integer; added text[]:='{}';
begin
 if public.dk_require_backoffice()<>'admin' or not public.is_admin() then raise exception '僅管理員可補登既有庫存條碼' using errcode='42501'; end if;
 code:=case when p_barcode is null then null else upper(btrim(p_barcode)) end;
 if code is not null and (length(code) not between 1 and 120 or code !~ '^[!-~]+$') then raise exception '請輸入商品共用條碼'; end if;
 if jsonb_typeof(p_serials) is distinct from 'array' or jsonb_array_length(p_serials)>1000 then raise exception '序號清單格式不符'; end if;
 if code is null and jsonb_array_length(p_serials)=0 then raise exception '請至少補登一個個別序號'; end if;
 if (select count(distinct upper(btrim(value))) from jsonb_array_elements_text(p_serials))<>jsonb_array_length(p_serials) then raise exception '序號重複'; end if;
 -- Same locking order as direct receipt: product barcode first, then item.
 if code is not null then perform pg_advisory_xact_lock(hashtextextended('store-barcode:'||code,0)); end if;
 select * into i from public.inventory_items x where x.id=p_item_id for update;
 if not found then raise exception '找不到既有庫存品項'; end if;
 for sn in select btrim(value) from jsonb_array_elements_text(p_serials) order by upper(btrim(value)) loop
  if sn is null or length(sn) not between 1 and 120 or sn !~ '^[!-~]+$' or upper(sn)=code then raise exception '請掃個別序號，不可掃商品共用條碼'; end if;
  if exists(select 1 from public.inventory_items x where upper(btrim(x.sku))=upper(sn)) or exists(select 1 from public.store_product_barcodes b where b.code=upper(sn)) then raise exception '掃到商品共用條碼而非個別序號：%',sn; end if;
  select * into s from public.inventory_serials x where upper(btrim(x.serial_no))=upper(sn) for update;
  if found then
   if s.item_id<>p_item_id or s.status<>'in_stock' or s.order_id is not null or s.assembly_id is not null then raise exception '序號已屬其他品項、已售出或預留：%',sn; end if;
   already:=already+1;
  else
   added:=array_append(added,sn);n:=n+1;
  end if;
 end loop;
 if n>0 then
  select count(*) into registered from public.inventory_serials x where x.item_id=p_item_id and x.status='in_stock';
  if registered+n>coalesce(i.qty_on_hand,0) then raise exception '補登序號數量超過尚未登記的現有庫存；請先盤點，不可增加庫存'; end if;
 end if;
 if code is not null then perform public.backoffice_store_bind_barcode(code,p_item_id); end if;
 foreach sn in array added loop
  insert into public.inventory_serials(serial_no,item_id,status,note) values(sn,p_item_id,'in_stock','既有庫存序號補登（不增加庫存）；原到貨日期未推測');
 end loop;
 return jsonb_build_object('item_id',p_item_id,'name',i.name,'qty_on_hand',i.qty_on_hand,'added',n,'already',already,'barcode',code);
end $$;
revoke all on function public.backoffice_store_register_stock_codes(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.backoffice_store_register_stock_codes(text,text,jsonb) to authenticated;

-- Preserve original receipt transaction and old payloads; explicit serial-only mode permits no shared barcode.
create or replace function public.backoffice_store_direct_receipt(p_request_id uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 old public.store_receipt_requests; actor uuid; code text; v_item_id text; new_item jsonb; i public.inventory_items;
 found_code jsonb; serials jsonb; sn text; qty integer; unit_cost numeric; sale numeric; funding text;
 ledger jsonb; lot jsonb; outcome jsonb; actual_owner text; d date; serial_only boolean; item_condition text;
begin
 if public.dk_require_backoffice()<>'admin' or not public.is_admin() then raise exception '僅管理員可直接入庫' using errcode='42501'; end if;
 actor:=auth.uid();
 if p_request_id is null or jsonb_typeof(p_payload) is distinct from 'object' then raise exception '入庫資料無效'; end if;
 perform pg_advisory_xact_lock(hashtextextended('store-receipt:'||p_request_id::text,0));
 select * into old from public.store_receipt_requests where request_id=p_request_id;
 if found then
  if old.actor_id<>actor or old.payload<>p_payload then raise exception '入庫編號已使用，請核對原交易' using errcode='42501'; end if;
  return old.result||jsonb_build_object('idempotent',true);
 end if;
 if p_payload->>'confirmed' is distinct from 'true' then raise exception '請確認這是尚未登記的新到貨，不是既有庫存'; end if;
 serial_only:=coalesce(p_payload->>'identity_mode','')='serial_only';
 if serial_only and nullif(btrim(coalesce(p_payload->>'barcode','')),'') is not null then raise exception '僅序號模式不可混用商品條碼'; end if;
 code:=case when serial_only then null else upper(btrim(coalesce(p_payload->>'barcode',''))) end;
 if not serial_only and (length(code) not between 1 and 120 or code !~ '^[!-~]+$') then raise exception '請輸入英文／數字商品條碼'; end if;
 serials:=p_payload->'serials';
 if jsonb_typeof(serials) is distinct from 'array' or jsonb_array_length(serials) not between 1 and 1000 then raise exception '請逐件掃描 S/N（最多1000件）'; end if;
 qty:=jsonb_array_length(serials);
 if (select count(distinct upper(btrim(value))) from jsonb_array_elements_text(serials))<>qty then raise exception '序號重複或空白'; end if;
 unit_cost:=(p_payload->>'unit_cost')::numeric;
 funding:=p_payload->>'funding_owner';
 if unit_cost is null or unit_cost<=0 or unit_cost>100000000 or unit_cost<>round(unit_cost,2) then raise exception '請填正確單位成本'; end if;
 if funding is null or funding not in ('hala','boss') then raise exception '請選擇出資方'; end if;
 -- Serialize product identity creation/binding. Existing bind RPC uses this same lock.
 if serial_only then found_code:=jsonb_build_object('kind','unknown'); else
  perform pg_advisory_xact_lock(hashtextextended('store-barcode:'||code,0));
  found_code:=public.backoffice_store_scan(code);
 end if;
 if found_code->>'kind' in ('serial','ambiguous') then raise exception '掃到序號或不明條碼；請掃商品共用 EAN／SKU'; end if;
 v_item_id:=nullif(btrim(coalesce(p_payload->>'item_id','')),'');
 new_item:=p_payload->'new_item';
 if v_item_id is null then
  if found_code->>'kind'<>'unknown' or jsonb_typeof(new_item) is distinct from 'object' then raise exception '此商品已建檔或缺少商品資料，請重新辨識'; end if;
  if length(btrim(coalesce(new_item->>'name',''))) not between 1 and 160 or length(btrim(coalesce(new_item->>'category',''))) not between 1 and 40 then raise exception '請填商品名稱與分類'; end if;
  item_condition:=case when serial_only then coalesce(new_item->>'condition','USED') else 'NEW' end;
  if item_condition not in ('NEW','USED','REFURB') then raise exception '請選擇有效品相'; end if;
  perform pg_advisory_xact_lock(hashtextextended('store-new-item:'||item_condition||':'||lower(btrim(new_item->>'name')),0));
  if exists(select 1 from public.inventory_items x where lower(btrim(x.name))=lower(btrim(new_item->>'name')) and x.condition=item_condition) then raise exception '已有同名同品相品項，請搜尋原品項而非重複建立'; end if;
  sale:=nullif(new_item->>'price_list','')::numeric;
  if sale is not null and (sale<=0 or sale<>trunc(sale) or sale>100000000) then raise exception '售價須為正整數或留空'; end if;
  outcome:=public.backoffice_upsert_item(jsonb_build_object('sku',case when serial_only then 'DK-ITEM-'||upper(replace(p_request_id::text,'-','')) else code end,'name',btrim(new_item->>'name'),'category',btrim(new_item->>'category'),'brand',left(btrim(coalesce(new_item->>'brand','')),80),'model',left(btrim(coalesce(new_item->>'model','')),100),'spec',left(btrim(coalesce(new_item->>'spec','')),300),'condition',item_condition,'status','READY','price_list',sale),null);
  v_item_id:=outcome->>'id';
 elsif found_code->>'kind'='product' and found_code->>'item_id'<>v_item_id then
  raise exception '商品條碼與所選品項不符';
 end if;
 select * into i from public.inventory_items x where x.id=v_item_id for update;
 if not found or nullif(btrim(coalesce(i.category,'')),'') is null then raise exception '商品不存在或尚未分類'; end if;
 -- Manual receipt cannot bypass a preassembled system's inventory guard.
 for sn in select btrim(value) from jsonb_array_elements_text(serials) order by upper(btrim(value)) loop
  if sn is null or length(sn) not between 1 and 120 or sn !~ '^[!-~]+$' or upper(sn)=code then raise exception '序號空白、不合法或等於商品條碼'; end if;
  if exists(select 1 from public.inventory_serials s where upper(btrim(s.serial_no))=upper(sn)) then raise exception '此序號已登記，不能重複入庫：%',sn; end if;
  if exists(select 1 from public.inventory_items x where upper(btrim(x.sku))=upper(sn)) or exists(select 1 from public.store_product_barcodes b where b.code=upper(sn)) then raise exception '掃到商品共用條碼而非個別序號：%',sn; end if;
 end loop;
 if not serial_only and found_code->>'kind'='unknown' then
  perform public.backoffice_store_bind_barcode(code,v_item_id);
 end if;
 d:=public.dk_taiwan_today();
 ledger:=public.backoffice_admin_adjust_stock(v_item_id,qty,'IN',unit_cost,'門市直接掃碼入庫：'||left(coalesce(p_payload->>'note',''),160),d,'MANUAL_IN','store_receipt',p_request_id::text);
 if coalesce(ledger->>'ledger_id','')='' or coalesce((ledger->>'idempotent')::boolean,false) then raise exception '入庫流水未確認，請核對原交易'; end if;
 lot:=public.backoffice_assign_inbound_funding(ledger->>'ledger_id',funding);
 select f.owner into actual_owner from public.inventory_funding_lots f where f.id=lot->>'lot_id';
 if actual_owner is distinct from funding then raise exception '出資來源未正確登記'; end if;
 for sn in select btrim(value) from jsonb_array_elements_text(serials) loop
  insert into public.inventory_serials(serial_no,item_id,received_at,status,note)
    values(sn,v_item_id,d,'in_stock','門市直接掃碼入庫 '||p_request_id::text);
 end loop;
 outcome:=jsonb_build_object('item_id',v_item_id,'name',i.name,'qty',qty,'qty_on_hand',ledger->'qty_on_hand','ledger_id',ledger->>'ledger_id','funding_owner',funding);
 insert into public.store_receipt_requests(request_id,actor_id,payload,result) values(p_request_id,actor,p_payload,outcome);
 return outcome;
end $$;

commit;
