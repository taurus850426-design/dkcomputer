const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),open=require('./helpers/current-db.cjs');
test('backfill codes onto existing stock without inventory/financial movement; exact cap and repeat; direct receipt metadata', {timeout:60000}, async()=>{
 const db=await open(),uid='33333333-3333-4333-8333-333333333333',staff='44444444-4444-4444-8444-444444444444';
 try{
 for(const f of ['20261107001254_assembled_system_inventory.sql','20261129110000_store_scanner_workspace.sql','20261129160000_store_direct_receipt.sql','20261129174500_store_existing_stock_codes.sql','20261129174500_store_existing_stock_codes.sql','20261129180000_store_stock_name_backfill.sql','20261129180000_store_stock_name_backfill.sql'])await db.exec(fs.readFileSync('supabase/migrations/'+f,'utf8'));
 await db.exec(`insert into auth.users(id) values('${uid}'),('${staff}');insert into profiles(id,username,role,enabled) values('${uid}','backfill-admin','admin',true),('${staff}','backfill-staff','staff',true);insert into inventory_inbound_settings(id,tracking_start_date) values('default','2026-01-01') on conflict do nothing;
 insert into inventory_items(id,sku,name,category,condition,status,qty_on_hand,price_list) values('SSD','SSD-SKU','Old SSD','硬碟','NEW','READY',2,2000),('OTHER','OTHER-SKU','Other SSD','硬碟','NEW','READY',1,2000);
 insert into inventory_costs(item_id,cost_unit) values('SSD',1000),('OTHER',900);insert into inventory_serials(serial_no,item_id,status) values('EXIST','SSD','in_stock'),('OTHER-SN','OTHER','in_stock');`);
 const role=async id=>db.exec("reset role;set role authenticated;set request.jwt.claim.sub='"+id+"';set request.jwt.claim.role='authenticated';");
 const rpc=async(name,args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') r',args)).rows[0].r;
 const fill=(id,barcode,serials)=>rpc('backoffice_store_register_stock_codes',[id,barcode,JSON.stringify(serials)]);
 const rename=(id,code,sns,oldName,newName)=>rpc('backoffice_store_register_stock_codes_and_name',[id,code,JSON.stringify(sns),oldName,newName]);
 await role(uid);
 await assert.rejects(()=>rename('SSD','RENAME-FAIL',[],'stale','New SSD'),/其他作業/);
 assert.equal((await rename('SSD','EAN1',[],'Old SSD','Complete SSD 512GB')).name,'Complete SSD 512GB');
 assert.equal((await rename('SSD','EAN1',[],'Old SSD','Complete SSD 512GB')).name_changed,false);
 await assert.rejects(()=>rename('SSD','EAN1',['OTHER-SN'],'Complete SSD 512GB','Wrong rename'),/其他品項/);
 assert.equal((await fill('SSD','EAN1',[])).added,0);
 assert.equal((await fill('SSD','EAN1',['EXIST','NEW-SN'])).added,1);
 assert.equal((await fill('SSD','EAN1',['EXIST','NEW-SN'])).already,2);
 await assert.rejects(()=>fill('SSD','EAN1',['EXTRA']),/超過/);
 await assert.rejects(()=>fill('SSD','EAN1',['OTHER-SN']),/其他品項/);
 await assert.rejects(()=>fill('OTHER','EAN1',[]),/不可覆蓋/);
 await db.exec('reset role');
 assert.equal((await db.query("select name from inventory_items where id='SSD'")).rows[0].name,'Complete SSD 512GB');assert.equal(Number((await db.query("select count(*) n from store_product_barcodes where code='RENAME-FAIL'")).rows[0].n),0);
 assert.equal(Number((await db.query("select qty_on_hand from inventory_items where id='SSD'")).rows[0].qty_on_hand),2);
 assert.equal(Number((await db.query("select cost_unit from inventory_costs where item_id='SSD'")).rows[0].cost_unit),1000);
 assert.equal(Number((await db.query("select count(*) n from inventory_ledger")).rows[0].n),0);
 assert.equal(Number((await db.query("select count(*) n from inventory_funding_lots")).rows[0].n),0);
 assert.equal((await db.query("select received_at from inventory_serials where serial_no='NEW-SN'")).rows[0].received_at,null);
 await role(uid);const receipt=await rpc('backoffice_store_direct_receipt',['11111111-1111-4111-8111-111111111111',JSON.stringify({barcode:'EAN2',new_item:{name:'New example SSD',category:'硬碟',brand:'EXAMPLE',model:'PN-123',spec:'512GB',price_list:2000},serials:['NEW-GPU'],unit_cost:1000,funding_owner:'hala',confirmed:true})]);
 await db.exec('reset role');const item=(await db.query('select brand,model,spec from inventory_items where id=$1',[receipt.item_id])).rows[0];assert.deepEqual(item,{brand:'EXAMPLE',model:'PN-123',spec:'512GB'});
 await role(staff);await assert.rejects(()=>rename('SSD','EAN1',[],'Complete SSD 512GB','Unauthorized'),/管理員/);await assert.rejects(()=>fill('SSD','EAN1',[]),/管理員/);
 await db.exec("reset role;set role anon;set request.jwt.claim.sub=''");await assert.rejects(()=>fill('SSD','EAN1',[]),/permission denied/);
 }finally{await db.close();}
});
