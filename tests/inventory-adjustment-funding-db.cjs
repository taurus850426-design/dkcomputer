const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const open = require('./helpers/current-db.cjs');

test('inventory quantity edits fund each added unit and deduct both units when reduced from three to one', {timeout:60000}, async () => {
  const db = await open();
  const admin = 'e1234567-1234-4234-8234-123456789abc';
  const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
  const adjustment = async (target, direction, request) => (await one(
    "select public.backoffice_admin_adjust_stock('test-tablet',$1,'ADJUST',3500,null,null,$2,'client_request',$3) as result",
    [target,direction,request],
  )).result;
  const funding = () => one(`select sum(qty_remaining)::int as qty,
    sum(qty_remaining*unit_cost)::int as value, count(*)::int as lots
    from inventory_funding_lots where item_id='test-tablet' and owner='hala'`);
  try {
    await db.exec(`insert into auth.users(id) values('${admin}');
      insert into profiles(id,username,role,enabled) values('${admin}','funding-adjustment-test','admin',true);
      insert into inventory_items(id,sku,name,qty_on_hand) values('test-tablet','FIXTURE-TABLET','Tablet fixture',0);
      set role authenticated;set request.jwt.claim.sub='${admin}';set request.jwt.claim.role='authenticated';`);
    const first = (await one("select public.backoffice_admin_adjust_stock('test-tablet',1,'IN',3500,null,null,'INITIAL_STOCK','initial_stock','test-tablet') as result")).result;
    await one('select public.backoffice_assign_inbound_funding($1,\'hala\')',[first.ledger_id]);
    await db.exec('reset role');
    const initial = await funding();
    assert.deepEqual(initial,{qty:1,value:3500,lots:1});
    const migration = readFileSync('supabase/migrations/20261223130000_fund_inventory_quantity_increases.sql','utf8');
    await db.exec(migration);
    await db.exec(migration);
    assert.deepEqual(await funding(),initial);

    await db.exec('set role authenticated');
    const up = await adjustment(3,'ADJUSTMENT_IN','test-increase');
    assert.equal((await adjustment(3,'ADJUSTMENT_IN','test-increase')).ledger_id,up.ledger_id);
    await db.exec('reset role');
    assert.deepEqual(await funding(),{qty:3,value:10500,lots:2});
    const tracked = await one('select source_ledger_id,qty_received::int qty from inventory_funding_lots where source_ledger_id=$1',[up.ledger_id]);
    assert.equal(tracked.qty,2);

    await db.exec('set role authenticated');
    const down = await adjustment(1,'ADJUSTMENT_OUT','test-decrease');
    await db.exec('reset role');
    assert.equal(Number(down.qty_on_hand),1);
    assert.deepEqual(await funding(),{qty:1,value:3500,lots:2});
    const deduction = await one('select sum(qty*unit_cost)::int as value from inventory_funding_allocations where outbound_ledger_id=$1',[down.ledger_id]);
    assert.equal(deduction.value,7000);
    assert.equal((await one("select count(*)::int as n from inventory_funding_lots where item_id='test-tablet' and source_key like 'gap:%'")).n,0);
    assert.equal((await one("select has_function_privilege('authenticated','public.dk_fund_inventory_quantity_increase()','execute') as allowed")).allowed,false);
  } finally { await db.close(); }
});
