const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),open=require('./helpers/current-db.cjs');
test('opt-in exact catalogue binding: no default writes, stop on cost, manual change, identity, exclusion, stale and large changes',{timeout:60000},async()=>{
 const db=await open(),uid='33333333-3333-4333-8333-333333333333',staff='44444444-4444-4444-8444-444444444444';
 try{
 const migration=fs.readFileSync('supabase/migrations/20261129200000_inventory_price_follow.sql','utf8');await db.exec(migration);await db.exec(migration);
 await db.exec(`insert into auth.users(id) values('${uid}'),('${staff}');insert into profiles(id,username,role,enabled) values('${uid}','price-admin','admin',true),('${staff}','price-staff','staff',true);
 insert into inventory_items(id,sku,name,category,condition,status,qty_on_hand,price_list,price_floor) values('A','SKU-A','Exact SSD 512GB','硬碟','NEW','READY',2,1500,1100),('B','SKU-B','Other SSD','硬碟','NEW','READY',3,1300,null),('U','SKU-U','Used SSD','硬碟','USED','READY',1,800,null);
 insert into inventory_costs(item_id,cost_unit) values('A',1000),('B',1100),('U',500);`);
 const role=async id=>db.exec("reset role;set role authenticated;set request.jwt.claim.sub='"+id+"';set request.jwt.claim.role='authenticated';");
 const rpc=async(name,args)=>(await db.query('select '+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') r',args)).rows[0].r;
 const id='cp-7-11111111111111111111',name='Exact SSD 512GB';const product={id,name,category:7,price:1600,group:'SSD'};
 const catalog=(p,ts=new Date().toISOString())=>({sourceUrl:'https://www.coolpc.com.tw/evaluate.php',schemaVersion:1,updatedAt:ts,products:[p,...Array.from({length:999},(_,i)=>({id:'unused'+i}))]});
 const ingest=async p=>{await db.exec('reset role');return rpc('private.dk_price_ingest',[JSON.stringify(p)]);};
 const apply=async()=>{await db.exec('reset role');return rpc('private.dk_price_follow_apply',[]);};
 const binding=async()=>{await role(uid);return (await rpc('public.backoffice_price_follow_get',['A'])).binding;};
 const set=async(price,old=1500,pname=name,item='A')=>{await role(uid);return rpc('public.backoffice_price_follow_set',[item,id,pname,price,old,item==='A'?name:'Used SSD']);};
 await ingest(catalog(product));assert.equal(await apply(),0);
 await role(uid);assert.equal((await rpc('public.backoffice_price_follow_search',['A','SSD 512GB'])).candidates.length,1);
 await assert.rejects(()=>set(999),/價格已更新/);await assert.rejects(()=>set(1600,1501),/重新整理/);await assert.rejects(()=>set(1600,800,name,'U'),/全新/);
 assert.equal((await set(1600)).price,1600);
 await ingest(catalog({...product,price:1700}));assert.equal(await apply(),1);
 assert.equal((await binding()).last_price,1700);
 await ingest(catalog({...product,price:900}));assert.equal(await apply(),0);assert.equal((await binding()).status,'below_cost');
 await ingest(catalog({...product,price:1700}));await set(1700,1700);await ingest(catalog({...product,price:3000}));assert.equal(await apply(),0);assert.equal((await binding()).status,'large_change');
 await ingest(catalog({...product,price:1700}));await set(1700,1700);await db.exec("reset role;update inventory_items set price_list=1850 where id='A'");await apply();assert.equal((await binding()).status,'manual_price');
 await set(1700,1850);await db.exec("reset role;update inventory_items set spec='changed' where id='A'");await apply();assert.equal((await binding()).status,'identity_changed');
 await db.exec("reset role;update inventory_items set spec=null where id='A'");await set(1700,1700);await ingest(catalog({...product,name:name+' 搭機價'}));await apply();assert.equal((await binding()).status,'source_changed');
 await ingest(catalog({...product,price:1700}));await set(1700,1700);await db.exec("reset role;update private.inventory_price_catalog set captured_at=now()-interval '25 hours'");await apply();assert.equal((await binding()).status,'stale_source');
 await assert.rejects(()=>ingest(catalog(product,new Date(Date.now()-25*3600e3).toISOString())),/過期/);
 await role(uid);await rpc('public.backoffice_price_follow_stop',['A']);assert.equal((await binding()).status,'fixed');
 await role(staff);await assert.rejects(()=>rpc('public.backoffice_price_follow_get',['A']),/管理員/);await db.exec("reset role;set role anon;set request.jwt.claim.sub=''");await assert.rejects(()=>rpc('public.backoffice_price_follow_get',['A']),/permission denied/);
 await db.exec('reset role');const rows=(await db.query("select id,qty_on_hand,price_list from inventory_items order by id")).rows;assert.deepEqual(rows.map(x=>[x.id,Number(x.qty_on_hand),Number(x.price_list)]),[['A',2,1700],['B',3,1300],['U',1,800]]);
 assert.equal(Number((await db.query('select count(*) n from inventory_ledger')).rows[0].n),0);
 }finally{await db.close();}
});
