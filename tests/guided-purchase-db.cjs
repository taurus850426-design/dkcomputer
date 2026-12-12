const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const open = require('./helpers/current-db.cjs');

test('guided receipts split customer demand and roll back invalid serials or stale retries', { timeout: 60000 }, async () => {
  const db = await open();
  const admin = '7b333333-3333-4333-8333-333333333333';
  const reader = '8b333333-3333-4333-8333-333333333333';
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
  const receive = async (po, action) => (await one(
    'select public.backoffice_receive_guided_purchase($1::jsonb,$2,$3::jsonb) as result',
    [JSON.stringify(po), po.updated_at, JSON.stringify({
      type: 'receive', purchase_item_id: 'ssd', destination: 'customer',
      received_at: '2026-12-12', received_quantity: 1, ...action,
    })],
  )).result.purchase_order;
  try {
    const sql = fs.readFileSync('supabase/migrations/20261212091000_guided_purchase_receipt.sql', 'utf8');
    await db.exec(sql);
    await db.exec(sql);
    await db.exec(`
      insert into auth.users(id) values('${admin}'),('${reader}');
      insert into profiles(id,username,role,enabled) values('${admin}','guided-admin','admin',true),('${reader}','guided-staff','staff',true);
      set role authenticated;set request.jwt.claim.sub='${admin}';set request.jwt.claim.role='authenticated';
    `);
    const order = (await one("select public.backoffice_create_order_v2('GUIDED-O','TEST','','','整機',0,0,'cash','confirmed',$1::jsonb) o", [
      JSON.stringify([{line_key:'ssd',fulfillment_type:'procurement',name:'SSD',spec:'SSD',qty:2,unit_price:3000}]),
    ])).o;
    const row = {id:'guided-po',order_no:'GUIDED-PO',status:'ordered',created_at:'2026-12-12',data_json:{},items_json:[
      {id:'ssd',requestText:'SSD',selectedSpec:'SSD',category:'SSD',quantity:2,selectedVendor:'TEST',selectedUnitPrice:2000,procurementStatus:'ordered',sourceSalesOrderId:order.id,sourceSalesOrderLineKey:'ssd'},
    ]};
    const po = (await one("select public.backoffice_purchase_operation($1::jsonb,null,'{}') r", [JSON.stringify(row)])).r.purchase_order;
    await assert.rejects(receive(po, {serial_numbers:['中文']}), /有效/);
    const partial = await receive(po, {serial_numbers:['SSD-ONE']});
    assert.equal(partial.status, 'partial');
    const [done, waiting] = partial.items_json;
    assert.deepEqual([done.quantity, done.serialNumbers, waiting.id, waiting.quantity], [1, ['SSD-ONE'], 'ssd', 1]);
    await assert.rejects(receive(po, {serial_numbers:['SSD-STALE']}), /已更新/);
    await assert.rejects(receive(partial, {serial_numbers:['ssd-one']}), /duplicate serial/i);
    const complete = await receive(partial, {serial_numbers:['SSD-TWO']});
    assert.equal(complete.status, 'received');
    await db.exec('reset role');
    assert.deepEqual((await db.query(
      "select qty::int,unit_price::int,extra->>'fulfillment_type' as fulfillment from order_items where order_id=$1 order by id", [order.id],
    )).rows, [{qty:1,unit_price:3000,fulfillment:'inventory'}, {qty:1,unit_price:3000,fulfillment:'inventory'}]);
    assert.equal((await one("select cogs_total::int as cost from order_costs where order_id=$1", [order.id])).cost, 4000);
    assert.equal((await one("select sum(qty)::int as qty from inventory_ledger where ref_type='PURCHASE_RECEIPT'")).qty, 2);
    assert.deepEqual((await db.query("select serial_no,status,order_id from inventory_serials order by serial_no")).rows,
      ['SSD-ONE','SSD-TWO'].map(serial_no => ({serial_no,status:'reserved',order_id:order.id})));
    await db.exec(`set role authenticated;set request.jwt.claim.sub='${reader}';`);
    await assert.rejects(receive(complete, {serial_numbers:[]}), /admin only/);
  } finally { await db.close(); }
});
