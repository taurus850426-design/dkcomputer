begin;
create extension if not exists http with schema extensions;
create extension if not exists pg_cron;
-- No client needs outbound HTTP execution privileges. Restrict only the newly
-- installed http extension's functions (not unrelated extensions).
do $$
declare r record;
begin
 for r in select p.oid::regprocedure::text as signature from pg_proc p join pg_depend d on d.objid=p.oid and d.classid='pg_proc'::regclass and d.deptype='e' join pg_extension e on e.oid=d.refobjid where e.extname='http' loop
  execute 'revoke execute on function '||r.signature||' from public,anon,authenticated';
 end loop;
end $$;
create or replace function private.dk_price_refresh() returns jsonb language plpgsql set search_path='' as $$
declare response record; n integer; changes integer;
begin
 perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS','5000');
 perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS','20000');
 select * into response from extensions.http_get('https://taurus850426-design.github.io/dkcomputer/data/builder-catalog.json');
 if response.status<>200 or length(response.content)>6000000 then raise exception '原價屋型錄來源無效'; end if;
 n:=private.dk_price_ingest(response.content::jsonb);
 changes:=private.dk_price_follow_apply();
 return jsonb_build_object('catalog_rows',n,'changed',changes);
end $$;
revoke all on function private.dk_price_refresh() from public,anon,authenticated;
select cron.schedule('dk-inventory-price-follow','45 * * * *','select private.dk_price_refresh()');
commit;
