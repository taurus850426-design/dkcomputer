const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),open=require('./helpers/current-db.cjs');
test('auto scan matches saved item ID, reserved destination and quantity; duplicate is read-only; no inventory or finance writes',{timeout:60000},async()=>{
 const db=await open(),uid='33333333-3333-4333-8333-333333333333';
 try{
 for(const f of ['20261107001254_assembled_system_inventory.sql','20261130110000_assembly_auto_scan.sql','20261212090000_assembly_serial_exchange.sql','20261212090000_assembly_serial_exchange.sql'])await db.exec(fs.readFileSync('supabase/migrations/'+f,'utf8'));
 await db.exec(`insert into auth.users(id) values('${uid}');insert into profiles(id,username,role,enabled) values('${uid}','auto-admin','admin',true);
 insert into inventory_items(id,sku,name,category,condition,status,qty_on_hand,price_list) values('CPU','CPU','CPU','處理器','NEW','READY',9,5000),('GPU','GPU','GPU','顯示卡','NEW','READY',9,6000),('OTHER','OTHER','Other','硬碟','NEW','READY',9,2000);
 insert into inventory_costs(item_id,cost_unit) values('CPU',3000),('GPU',4000),('OTHER',1000);
 insert into inventory_serials(serial_no,item_id,status) values('CPU1','CPU','in_stock'),('CPU2','CPU','in_stock'),('CPU3','CPU','in_stock'),('GPU1','GPU','in_stock'),('GPU2','GPU','in_stock'),('GPU3','GPU','in_stock'),('BAD','OTHER','in_stock');`);
 const role=async()=>db.exec("reset role;set role authenticated;set request.jwt.claim.sub='"+uid+"';set request.jwt.claim.role='authenticated';");
 const rpc=async(name,args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') r',args)).rows[0].r;
 const line=(id,key,qty=1)=>({line_key:key,item_id:id,fulfillment_type:'inventory',name:id,qty,unit_price:5000});
 await role();
 const o=await rpc('backoffice_create_order_v2',['AUTO-O','TEST','','','整機',0,0,'cash','confirmed',JSON.stringify([line('CPU','cpu'),line('GPU','gpu1'),line('GPU','gpu2')])]);
 const auto=sn=>rpc('backoffice_assembly_scan_with_exchange',[o.id,sn]);
 await db.exec('reset role');
 await db.query("update inventory_serials set order_id=$1,order_line_key='gpu2',status='reserved' where serial_no='GPU2'",[o.id]);
 const baseline=(await db.query('select id,qty_on_hand from inventory_items order by id')).rows;
 const ledger=Number((await db.query('select count(*) n from inventory_ledger')).rows[0].n);
 await role();assert.equal((await auto('UNKNOWN')).outcome,'unknown');assert.equal((await auto('BAD')).outcome,'rejected');assert.equal((await auto('GPU1')).outcome,'ambiguous');
 assert.equal((await auto('CPU1')).outcome,'bound');assert.equal((await auto('cpu1')).outcome,'duplicate');
 const reserved=await auto('GPU2');assert.equal(reserved.outcome,'bound');assert.equal(reserved.line_key,'gpu2');
 assert.equal((await auto('GPU1')).line_key,'gpu1');assert.equal((await auto('GPU3')).outcome,'rejected');
 const done=await rpc('backoffice_scan_operation',['test',o.id,'','','完成壓力測試及溫度檢查']);assert.equal(done.tested,true);
 assert.equal((await auto('CPU1')).state.tested,true);
 const swapped=await auto('CPU2');
 assert.equal(swapped.outcome,'replaced');assert.equal(swapped.previous_serial,'CPU1');
 assert.equal(swapped.state.tested,false);assert.equal(swapped.state.ship_checked,false);
 assert.deepEqual(swapped.state.lines.find(row=>row.line_key==='cpu').serials,['CPU2']);
 await assert.rejects(()=>rpc('backoffice_assembly_scan_with_exchange',[o.id,'SN:ABC PN:DEF']),/個別/);
 await db.exec('reset role');assert.deepEqual((await db.query('select id,qty_on_hand from inventory_items order by id')).rows,baseline);assert.equal(Number((await db.query('select count(*) n from inventory_ledger')).rows[0].n),ledger);
 assert.deepEqual((await db.query("select serial_no,status,order_id from inventory_serials where serial_no in ('CPU1','CPU2') order by serial_no")).rows,
 [{serial_no:'CPU1',status:'in_stock',order_id:null},{serial_no:'CPU2',status:'reserved',order_id:o.id}]);
 assert.equal(Number((await db.query("select count(*) n from inventory_serials where assembled_at is not null")).rows[0].n),3);
 await db.exec("set role anon;set request.jwt.claim.sub=''");await assert.rejects(()=>auto('CPU1'),/permission denied/);
 }finally{await db.close();}
});
