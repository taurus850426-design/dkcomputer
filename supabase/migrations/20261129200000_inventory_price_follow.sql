-- Opt-in exact catalogue row following. Private data, admin-only configuration,
-- no fuzzy matching or client-supplied price updates.
begin;
create schema if not exists private;
create table if not exists private.inventory_price_catalog (
 singleton boolean primary key default true check(singleton), captured_at timestamptz not null, products jsonb not null
);
create table if not exists private.inventory_price_follow (
 item_id text primary key references public.inventory_items(id) on delete cascade,
 catalog_id text not null, catalog_name text not null, catalog_category integer not null, identity jsonb not null,
 last_price numeric, enabled boolean not null default true, status text not null default 'following',
 checked_at timestamptz, changed_at timestamptz, previous_price numeric, configured_by uuid not null
);
alter table private.inventory_price_catalog enable row level security;
alter table private.inventory_price_follow enable row level security;
revoke all on private.inventory_price_catalog,private.inventory_price_follow from public,anon,authenticated;

create or replace function private.dk_price_identity(i public.inventory_items) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_array(i.name,i.spec,i.brand,i.model,i.sku,i.category,i.condition)
$$;
create or replace function private.dk_price_eligible(p jsonb) returns boolean language sql immutable set search_path='' as $$
 select coalesce(jsonb_typeof(p)='object' and p->>'id' ~ '^cp-[0-9]+-[a-f0-9]{20}$'
 and length(p->>'name') between 1 and 600
 and (p->>'name'||' '||coalesce(p->>'group','')) !~* '搭板|搭機|搭購|任搭|限搭|需搭|須搭|組裝價|組合|套裝|加購|現省|福利品|拆封|展示品|二手|中古|內洽|驚喜價|獨家|專賣|特仕|限定|加價|優惠價|下殺|限量優惠|[+＋].*(電源|螢幕|主機板|處理器|記憶體|SSD|顯示卡)'
 and p->>'price' ~ '^[1-9][0-9]{0,7}$'
 and (p->>'category') ~ '^[0-9]{1,2}$'
 and case when (p->>'category') ~ '^[0-9]{1,2}$' then (p->>'category')::int between 4 and 29 else false end,false)
$$;
create or replace function private.dk_price_category(c text,n int) returns boolean language sql immutable set search_path='' as $$
 select case c when '處理器' then n=4 when '主機板' then n=5 when '記憶體' then n=6 when '硬碟' then n in (7,8,9) when 'SSD' then n=7 when '顯示卡' then n=12 when '螢幕' then n=13 when '機殼' then n=14 when '電源供應器' then n=15 when '散熱' then n in(10,16) when '水冷' then n=11 when '滑鼠' then n in(17,18) when '鍵盤' then n in(17,18) when '周邊' then n in(9,10,13,16,17,18,19,21,22,23,24,25,26,27,28) else false end
$$;
create or replace function private.dk_price_ingest(p jsonb) returns integer language plpgsql set search_path='' as $$
declare ts timestamptz; n integer; existing timestamptz;
begin
 if p->>'sourceUrl' is distinct from 'https://www.coolpc.com.tw/evaluate.php' or p->>'schemaVersion' is distinct from '1' or jsonb_typeof(p->'products') is distinct from 'array' then raise exception '來源格式異常'; end if;
 ts:=(p->>'updatedAt')::timestamptz;
 if ts is null or ts>now()+interval '5 minutes' or ts<now()-interval '24 hours' then raise exception '來源時間過期'; end if;
 n:=jsonb_array_length(p->'products');
 if n<1000 or n>20000 then raise exception '來源商品數異常'; end if;
 select captured_at into existing from private.inventory_price_catalog where singleton for update;
 if existing is not null and ts<existing then raise exception '不可使用較舊來源'; end if;
 insert into private.inventory_price_catalog(singleton,captured_at,products) values(true,ts,p->'products')
 on conflict(singleton) do update set captured_at=excluded.captured_at,products=excluded.products;
 return n;
end $$;
create or replace function public.backoffice_price_follow_get(p_item_id text) returns jsonb language plpgsql security definer set search_path='' as $$
declare ret jsonb;
begin
 if public.dk_require_backoffice()<>'admin' or not public.is_admin() then raise exception '僅管理員可設定跟價' using errcode='42501'; end if;
 select to_jsonb(f)-'identity'-'configured_by' into ret from private.inventory_price_follow f where item_id=p_item_id;
 return jsonb_build_object('binding',ret,'captured_at',(select captured_at from private.inventory_price_catalog where singleton));
end $$;
create or replace function public.backoffice_price_follow_search(p_item_id text,p_query text) returns jsonb language plpgsql security definer set search_path='' as $$
declare i public.inventory_items; ts timestamptz; catalog jsonb; results jsonb;
begin
 if public.dk_require_backoffice()<>'admin' or not public.is_admin() then raise exception '僅管理員可設定跟價' using errcode='42501'; end if;
 select * into i from public.inventory_items where id=p_item_id;
 if not found or i.condition<>'NEW' or coalesce(i.is_archived,false) then raise exception '僅限全新品項'; end if;
 if length(btrim(coalesce(p_query,''))) not between 2 and 120 then raise exception '請輸入品牌或完整型號'; end if;
 select captured_at,products into ts,catalog from private.inventory_price_catalog where singleton;
 if ts is null or ts<now()-interval '24 hours' then raise exception '原價屋型錄尚未取得或已過期'; end if;
 select coalesce(jsonb_agg(x),'[]'::jsonb) into results from (
  select jsonb_build_object('id',p->>'id','name',p->>'name','price',p->'price','category',p->'category') x
  from jsonb_array_elements(catalog) p where private.dk_price_eligible(p)
    and private.dk_price_category(i.category,case when p->>'category' ~ '^[0-9]{1,2}$' then (p->>'category')::int else 0 end)
    and not exists(select 1 from regexp_split_to_table(lower(btrim(p_query)), '\s+') t where strpos(lower(p->>'name'),t)=0)
  order by p->>'name' limit 30
 ) s;
 return jsonb_build_object('captured_at',ts,'candidates',results);
end $$;
create or replace function public.backoffice_price_follow_set(p_item_id text,p_catalog_id text,p_catalog_name text,p_catalog_price numeric,p_expected_price numeric,p_expected_name text) returns jsonb language plpgsql security definer set search_path='' as $$
declare i public.inventory_items; c numeric; p jsonb; ts timestamptz; catalog jsonb; n integer; v numeric;
begin
 if public.dk_require_backoffice()<>'admin' or not public.is_admin() then raise exception '僅管理員可設定跟價' using errcode='42501'; end if;
 select * into i from public.inventory_items where id=p_item_id for update;
 if not found or i.condition<>'NEW' or coalesce(i.is_archived,false) or nullif(i.extra->>'assembly_id','') is not null then raise exception '僅限未封存的全新零件'; end if;
 if i.price_list is distinct from p_expected_price or i.name is distinct from p_expected_name then raise exception '資料已更新，請重新整理'; end if;
 select captured_at,products into ts,catalog from private.inventory_price_catalog where singleton;
 if ts is null or ts<now()-interval '24 hours' then raise exception '原價屋型錄尚未取得或已過期'; end if;
 select count(*) into n from jsonb_array_elements(catalog) x where x->>'id'=p_catalog_id;
 if n<>1 then raise exception '來源品項不唯一或下架'; end if;
 select x into p from jsonb_array_elements(catalog) x where x->>'id'=p_catalog_id;
 if not private.dk_price_eligible(p) or p->>'name' is distinct from p_catalog_name or not private.dk_price_category(i.category,(p->>'category')::int) then raise exception '來源品項不符或為非正常單品價'; end if;
 v:=(p->>'price')::numeric;
 if v is distinct from p_catalog_price then raise exception '來源價格已更新，請重新查詢'; end if;
 select cost_unit into c from public.inventory_costs where item_id=i.id;
 if c is null or c<=0 or v<greatest(c,coalesce(i.price_floor,0)) then raise exception '低於成本／最低價，或尚無有效成本'; end if;
 insert into private.inventory_price_follow(item_id,catalog_id,catalog_name,catalog_category,identity,last_price,enabled,status,checked_at,changed_at,previous_price,configured_by)
 values(i.id,p_catalog_id,p_catalog_name,(p->>'category')::int,private.dk_price_identity(i),v,true,'following',now(),now(),i.price_list,auth.uid())
 on conflict(item_id) do update set catalog_id=excluded.catalog_id,catalog_name=excluded.catalog_name,catalog_category=excluded.catalog_category,identity=excluded.identity,last_price=excluded.last_price,enabled=true,status='following',checked_at=now(),changed_at=now(),previous_price=excluded.previous_price,configured_by=auth.uid();
 update public.inventory_items set price_list=v where id=i.id and price_list is distinct from v;
 return jsonb_build_object('price',v,'name',p_catalog_name);
end $$;
create or replace function public.backoffice_price_follow_stop(p_item_id text) returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if public.dk_require_backoffice()<>'admin' or not public.is_admin() then raise exception '僅管理員可設定跟價' using errcode='42501'; end if;
 update private.inventory_price_follow set enabled=false,status='fixed' where item_id=p_item_id;
 return jsonb_build_object('ok',true);
end $$;
create or replace function private.dk_price_follow_apply() returns integer language plpgsql set search_path='' as $$
declare f private.inventory_price_follow; i public.inventory_items; p jsonb; catalog jsonb; ts timestamptz; n integer; c numeric; v numeric; reason text; changed int:=0;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('dk-price-follow',0)) then return 0; end if;
 select captured_at,products into ts,catalog from private.inventory_price_catalog where singleton;
 if ts is null or ts<now()-interval '24 hours' then update private.inventory_price_follow set status='stale_source',checked_at=now() where enabled;return 0; end if;
 for f in select * from private.inventory_price_follow where enabled order by item_id loop
  select * into i from public.inventory_items where id=f.item_id for update;
  -- Lock item first, then follow row; configuration uses same order.
  select * into f from private.inventory_price_follow where item_id=i.id for update;
  if not found or not f.enabled then continue; end if;
  reason:=null;
  if i.condition<>'NEW' or coalesce(i.is_archived,false) or nullif(i.extra->>'assembly_id','') is not null or private.dk_price_identity(i) is distinct from f.identity then reason:='identity_changed';
  elsif i.price_list is distinct from f.last_price then reason:='manual_price';
  else
   select count(*) into n from jsonb_array_elements(catalog) x where x->>'id'=f.catalog_id;
   if n<>1 then reason:='missing_product';
   else
    select x into p from jsonb_array_elements(catalog) x where x->>'id'=f.catalog_id;
    if not private.dk_price_eligible(p) or p->>'name' is distinct from f.catalog_name or (p->>'category')::int<>f.catalog_category then reason:='source_changed';
    else
     v:=(p->>'price')::numeric;select cost_unit into c from public.inventory_costs where item_id=i.id;
     if c is null or c<=0 or v<greatest(c,coalesce(i.price_floor,0)) then reason:='below_cost';
     elsif f.last_price is null or f.last_price<=0 or abs(v-f.last_price)/f.last_price>0.20 then reason:='large_change';
     end if;
    end if;
   end if;
  end if;
  if reason is not null then update private.inventory_price_follow set enabled=false,status=reason,checked_at=now() where item_id=i.id;
  elsif v is distinct from i.price_list then
   update public.inventory_items set price_list=v where id=i.id;
   update private.inventory_price_follow set previous_price=last_price,last_price=v,checked_at=now(),changed_at=now(),status='following' where item_id=i.id;changed:=changed+1;
  else update private.inventory_price_follow set checked_at=now(),status='following' where item_id=i.id;
  end if;
 end loop;
 return changed;
end $$;
revoke all on function private.dk_price_identity(public.inventory_items),private.dk_price_eligible(jsonb),private.dk_price_category(text,int),private.dk_price_ingest(jsonb),private.dk_price_follow_apply() from public,anon,authenticated;
revoke all on function public.backoffice_price_follow_get(text),public.backoffice_price_follow_search(text,text),public.backoffice_price_follow_set(text,text,text,numeric,numeric,text),public.backoffice_price_follow_stop(text) from public,anon,authenticated;
grant execute on function public.backoffice_price_follow_get(text),public.backoffice_price_follow_search(text,text),public.backoffice_price_follow_set(text,text,text,numeric,numeric,text),public.backoffice_price_follow_stop(text) to authenticated;
commit;
