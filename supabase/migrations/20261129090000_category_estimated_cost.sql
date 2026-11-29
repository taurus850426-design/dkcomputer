-- Only estimation settings; no changes to order, stock, or accounting tables.
begin;
create table if not exists public.category_estimated_cost_settings (
  category text primary key check (category in ('處理器','主機板','顯示卡','記憶體','SSD','硬碟','電源供應器','機殼','散熱','水冷','螢幕','鍵盤','滑鼠','耳機','周邊')),
  margin_pct numeric(5,2) not null check (margin_pct >= 0 and margin_pct <= 50)
);
alter table public.category_estimated_cost_settings enable row level security;
revoke all on public.category_estimated_cost_settings from public, anon, authenticated;
grant select, insert, update on public.category_estimated_cost_settings to authenticated;
drop policy if exists category_estimated_cost_admin on public.category_estimated_cost_settings;
create policy category_estimated_cost_admin on public.category_estimated_cost_settings
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
commit;
