-- Optional, administrator-confirmed rename in the same transaction as existing stock code registration.
begin;
create or replace function public.backoffice_store_register_stock_codes_and_name(
 p_item_id text,p_barcode text,p_serials jsonb,p_expected_name text,p_new_name text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; current_name text; next_name text;
begin
 if public.dk_require_backoffice()<>'admin' or not public.is_admin() then
  raise exception '僅管理員可更新既有庫存名稱' using errcode='42501';
 end if;
 next_name:=btrim(coalesce(p_new_name,''));
 if char_length(next_name) not between 1 and 160 or next_name ~ '[[:cntrl:]]' or p_expected_name is null then
  raise exception '請核對有效商品名稱';
 end if;
 -- Reuse the established barcode-first locking order; all changes roll back on any error.
 result:=public.backoffice_store_register_stock_codes(p_item_id,p_barcode,p_serials);
 current_name:=result->>'name';
 if current_name is distinct from p_expected_name and current_name is distinct from next_name then
  raise exception '商品名稱已被其他作業更新，請重新整理並核對';
 end if;
 if current_name is distinct from next_name then
  update public.inventory_items set name=next_name where id=p_item_id;
 end if;
 return result||jsonb_build_object('name',next_name,'name_changed',current_name is distinct from next_name);
end $$;
revoke all on function public.backoffice_store_register_stock_codes_and_name(text,text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.backoffice_store_register_stock_codes_and_name(text,text,jsonb,text,text) to authenticated;
commit;
