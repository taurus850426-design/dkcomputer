const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const open = require('./helpers/current-db.cjs');

test('replace one confirmed order line and its purchase in a single guarded transaction', {timeout:60000}, async () => {
  const db = await open();
  const admin = '7b333333-3333-4333-8333-333333333333';
  const staff = '8b333333-3333-4333-8333-333333333333';
  const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
  const getOrder = id => one('select *,updated_at::text as version from orders where id=$1', [id]);
  const getLines = id => db.query('select * from order_items where order_id=$1 order by id', [id]).then(r => r.rows);
  const administrator = () => db.exec(`set role authenticated;set request.jwt.claim.sub='${admin}';set request.jwt.claim.role='authenticated';`);
  const replace = async (po, order, action = {}) => (await one(
    'select public.backoffice_replace_purchase_product($1::jsonb,$2,$3::jsonb) r',
    [JSON.stringify({id:po.id, note:'client data must never be trusted'}), po.updated_at, JSON.stringify({
      purchase_item_id:'cpu', category:'處理器', name:'Replacement CPU', supplier_confirmed:true,
      expected_source_updated_at:order.version, ...action,
    })],
  )).r.purchase_order;
  const createPurchase = async row => (await one(
    "select public.backoffice_purchase_operation($1::jsonb,null,'{}') r", [JSON.stringify(row)],
  )).r.purchase_order;
  try {
    const migration = fs.readFileSync('supabase/migrations/20261222120000_purchase_product_replacement.sql', 'utf8');
    await db.exec(migration);
    await db.exec(migration);
    await db.exec(`
      insert into auth.users(id) values('${admin}'),('${staff}');
      insert into profiles(id,username,role,enabled) values('${admin}','replacement-admin','admin',true),('${staff}','replacement-staff','staff',true);
    `);
    await administrator();
    const order = (await one("select public.backoffice_create_order_v2('REPLACE-O','Fixture','','','整機',150,100,'cash','confirmed',$1::jsonb) o",
      [JSON.stringify([
        {line_key:'cpu',fulfillment_type:'procurement',name:'Original CPU',spec:'Original CPU',category:'處理器',qty:2,unit_price:3000},
        {line_key:'ssd',fulfillment_type:'procurement',name:'Other SSD',spec:'Other SSD',category:'硬碟',qty:1,unit_price:1500},
      ])])).o;
    await db.exec('reset role');
    await db.query(`update orders set extra=extra||'{"payment_status":"partial","received_amount":500,"delivery_status":"pending"}'::jsonb where id=$1`, [order.id]);
    await db.query("insert into order_scan_checks(order_id,tested_signature,ship_checked) values($1,'old',true)", [order.id]);
    const cpu = {id:'cpu',requestText:'Original CPU',selectedSpec:'Original CPU',category:'處理器',quantity:2,
      selectedVendor:'Old Supplier',selectedUnitPrice:2000,procurementStatus:'ordered',itemNote:'Keep this',
      sourceSalesOrderId:order.id,sourceSalesOrderLineKey:'cpu'};
    const ssd = {...cpu,id:'ssd',requestText:'Other SSD',selectedSpec:'Other SSD',quantity:1,sourceSalesOrderLineKey:'ssd'};
    const fixture = {id:'replace-po',order_no:'PO-REPLACE',status:'ordered',created_at:'2026-12-22',
      note:'Keep purchase note',data_json:{sourceSalesOrderId:order.id},items_json:[cpu,ssd]};
    await administrator();
    const po = await createPurchase(fixture);
    await db.exec('reset role');
    const original = await getOrder(order.id);
    const beforeLines = await getLines(order.id);
    await administrator();
    await assert.rejects(replace(po, original, {supplier_confirmed:false}), /原廠商/);
    await assert.rejects(replace(po, original, {expected_source_updated_at:'2020-01-01'}), /原訂單已異動/);
    await db.exec(`set request.jwt.claim.sub='${staff}';`);
    await assert.rejects(replace(po, original), /admin only/);
    await db.exec('reset role');
    await db.query('update orders set extra=extra||\'{"delivery_status":"delivered"}\'::jsonb where id=$1', [order.id]);
    await administrator();
    await assert.rejects(replace(po, original), /尚未交付/);
    await db.exec('reset role');
    await db.query('update orders set extra=$2 where id=$1', [order.id, original.extra]);
    await db.query("update purchase_orders set items_json=jsonb_set(items_json,'{0,procurementStatus}','\"received\"') where id=$1", [po.id]);
    await administrator();
    await assert.rejects(replace(po, original), /到貨或入庫/);
    await db.exec('reset role');
    await db.query("update purchase_orders set items_json=$2 where id=$1", [po.id, JSON.stringify(po.items_json)]);
    assert.deepEqual(await getLines(order.id), beforeLines);
    await administrator();
    await db.exec('reset role');
    const current = await getOrder(order.id);
    await administrator();
    const saved = await replace(po, current);
    const [newItem, unchanged] = saved.items_json;
    assert.notEqual(newItem.id, cpu.id);
    assert.equal(newItem.sourceSalesOrderLineKey, cpu.sourceSalesOrderLineKey);
    assert.equal(newItem.quantity, cpu.quantity);
    assert.equal(newItem.itemNote, cpu.itemNote);
    assert.equal(saved.note, fixture.note);
    assert.equal(newItem.shortageState, 'replacement_pending');
    assert.equal(newItem.selectedUnitPrice, null);
    assert.deepEqual(unchanged, po.items_json[1]);
    const [history] = saved.data_json.shortageHistory;
    assert.deepEqual(history.before, po.items_json[0]);
    assert.deepEqual(history.after, newItem);
    assert.equal(history.sourceCostBefore, 2000);
    assert.equal(history.supplierConfirmed, true);
    await assert.rejects(replace(po, original), /叫貨單已由其他裝置更新/);
    await assert.rejects(one("select public.backoffice_purchase_operation($1,$2,$3) r", [JSON.stringify(saved),saved.updated_at,
      JSON.stringify({type:'shortage',mode:'ordered',reason:'Attempt before quote',supplier_confirmed:true,purchase_item_id:newItem.id,
        expected_source_updated_at:null})]), /客戶訂單已更新/);
    await db.exec('reset role');
    const after = await getOrder(order.id);
    const {updated_at: changedAt, version, ...unchangedOrder} = after;
    const {updated_at: previousAt, version: previousVersion, ...originalOrder} = original;
    assert.ok(changedAt > previousAt || version !== previousVersion);
    assert.deepEqual(unchangedOrder, originalOrder);
    const [newLine, otherLine] = await getLines(order.id);
    assert.equal(newLine.id, beforeLines[0].id);
    assert.equal(newLine.name, 'Replacement CPU');
    assert.equal(newLine.spec, 'Replacement CPU');
    assert.equal(newLine.qty, beforeLines[0].qty);
    assert.equal(newLine.unit_price, beforeLines[0].unit_price);
    assert.deepEqual(otherLine, beforeLines[1]);
    assert.equal((await one('select cogs_total::int as value from order_costs where order_id=$1',[order.id])).value, 2000);
    assert.equal((await one('select count(*)::int as value from inventory_ledger')).value, 0);
    assert.equal((await one('select count(*)::int as value from inventory_serials')).value, 0);
    assert.equal((await one('select ship_checked from order_scan_checks where order_id=$1',[order.id])).ship_checked, false);
    await administrator();
    await assert.rejects(one("select public.backoffice_purchase_operation($1,$2,$3) r", [JSON.stringify(saved),saved.updated_at,
      JSON.stringify({type:'shortage',mode:'ordered',reason:'Attempt before quote',supplier_confirmed:true,purchase_item_id:newItem.id,
        expected_source_updated_at:version})]), /採用廠商報價/);
    const quoted = {...saved, items_json:[{...newItem, selectedVendor:'New Supplier', selectedUnitPrice:1700},unchanged]};
    const refreshed = (await one('select public.backoffice_purchase_operation($1,$2,$3) r', [
      JSON.stringify(quoted),saved.updated_at,JSON.stringify({type:'save'}),
    ])).r.purchase_order;
    await db.exec('reset role');
    assert.equal((await one('select cogs_total::int as value from order_costs where order_id=$1',[order.id])).value, 5400);
    const withQuote = await getOrder(order.id);
    await administrator();
    const ordered = (await one('select public.backoffice_purchase_operation($1,$2,$3) r', [
      JSON.stringify(refreshed),refreshed.updated_at,JSON.stringify({type:'shortage',mode:'ordered',
        reason:'Supplier confirmed',supplier_confirmed:true,purchase_item_id:newItem.id,expected_source_updated_at:withQuote.version}),
    ])).r.purchase_order;
    assert.equal(ordered.items_json[0].procurementStatus,'ordered');
    assert.deepEqual(ordered.items_json[1],unchanged);
    assert.deepEqual(ordered.data_json.shortageHistory[0],history);
  } finally { await db.close(); }
});
