const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),open=require('./helpers/current-db.cjs');
test('direct receipt: existing/new product, exact barcode, stock/funding/serial atomicity, repeat and permission',{timeout:60000},async()=>{
 const db=await open(),uid='33333333-3333-4333-8333-333333333333',staff='44444444-4444-4444-8444-444444444444';
 const mig=f=>fs.readFileSync('supabase/migrations/'+f,'utf8');
 try{
  for(const f of ['20261107001254_assembled_system_inventory.sql','20261129110000_store_scanner_workspace.sql','20261129160000_store_direct_receipt.sql','20261129160000_store_direct_receipt.sql'])await db.exec(mig(f));
  await db.exec(`insert into auth.users(id) values('${uid}'),('${staff}');insert into profiles(id,username,role,enabled) values('${uid}','receipt-admin','admin',true),('${staff}','receipt-staff','staff',true);insert into inventory_inbound_settings(id,tracking_start_date) values('default','2026-01-01') on conflict do nothing;
  insert into inventory_items(id,sku,name,category,condition,status,qty_on_hand,price_list) values('SSD1','SSD-SKU','Example SSD','硬碟','NEW','READY',0,2000);`);
  const role=async id=>db.exec("reset role;set role authenticated;set request.jwt.claim.sub='"+id+"';set request.jwt.claim.role='authenticated';");
  const rpc=async(name,args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') r',args)).rows[0].r;
  const req=(n,p)=>rpc('backoffice_store_direct_receipt',[n.repeat(8)+'-'+n.repeat(4)+'-4'+n.repeat(3)+'-8'+n.repeat(3)+'-'+n.repeat(12),JSON.stringify(p)]);
  const payload={barcode:'4710000000001',item_id:'SSD1',serials:['SN-A','SN-B'],unit_cost:1200,funding_owner:'boss',confirmed:true,note:'test'};
  await role(uid);
  await assert.rejects(()=>req('1',{...payload,serials:['SN-A','sn-a']}),/重複/);
  await assert.rejects(()=>req('1',{...payload,serials:[payload.barcode]}),/商品條碼/);
  await assert.rejects(()=>req('1',{...payload,serials:['注音測試']}),/不合法/);
  await assert.rejects(()=>req('1',{...payload,confirmed:false}),/尚未登記/);
  await db.exec("reset role;create function public.test_fail_receipt() returns trigger language plpgsql as $$begin raise exception 'synthetic late failure';end$$;create trigger test_fail_receipt before insert on store_receipt_requests for each row execute function public.test_fail_receipt()");
  await role(uid);await assert.rejects(()=>req('1',payload),/late failure/);
  await db.exec("reset role;drop trigger test_fail_receipt on store_receipt_requests;drop function public.test_fail_receipt()");
  assert.equal(Number((await db.query("select qty_on_hand from inventory_items where id='SSD1'")).rows[0].qty_on_hand),0);
  assert.equal(Number((await db.query("select count(*) n from inventory_serials")).rows[0].n),0);
  await role(uid);const r=await req('1',payload);assert.equal(Number(r.qty_on_hand),2);
  assert.equal((await req('1',payload)).idempotent,true);
  await assert.rejects(()=>req('2',payload),/已登記/);
  assert.equal((await rpc('backoffice_store_scan',[payload.barcode])).item_id,'SSD1');
  assert.equal((await rpc('backoffice_store_scan',['SN-A'])).serial_available,true);
  const newPayload={barcode:'4710000000002',item_id:null,new_item:{name:'New GPU',category:'顯示卡',price_list:10000},serials:['GPU-SN'],unit_cost:8000,funding_owner:'hala',confirmed:true};
  const nr=await req('2',newPayload);assert.equal(Number(nr.qty),1);assert.ok(nr.item_id);
  await assert.rejects(()=>req('3',{...newPayload,item_id:null,serials:['GPU-SN2']}),/已建檔/);
  await db.exec('reset role');
  assert.equal(Number((await db.query("select count(*) n from inventory_ledger where source_type='store_receipt'")).rows[0].n),2);
  const f=(await db.query('select owner,qty_received,unit_cost from inventory_funding_lots where source_ledger_id=$1',[r.ledger_id])).rows[0];
  assert.equal(f.owner,'boss');assert.equal(Number(f.qty_received),2);assert.equal(Number(f.unit_cost),1200);
  await role(staff);await assert.rejects(()=>req('3',{...payload,serials:['STAFF']}),/管理員/);
  await assert.rejects(()=>db.query('select * from store_receipt_requests'),/permission denied/);
  await db.exec("reset role;set role anon;set request.jwt.claim.sub=''");await assert.rejects(()=>req('3',payload),/permission denied/);
 }finally{await db.close();}
});
