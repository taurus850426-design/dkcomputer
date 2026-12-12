const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const read = file => fs.readFileSync(file, 'utf8');

test('mobile guided receipt uses scan, undo, skip and one review before writing', {timeout:30000}, async () => {
  const browser = await chromium.launch({executablePath:process.env.DK_TEST_CHROME, args:['--no-sandbox']});
  try {
    const page = await browser.newPage({viewport:{width:390,height:750}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const html = read('admin.html').split(/<script\b/)[0];
    await page.setContent(html);
    await page.addStyleTag({content:read('styles.css')});
    await page.addStyleTag({content:read('admin-store-workspace.css')});
    await page.evaluate(() => {
      window.calls = [];
      window.DK = {getOrders:()=>[],loadPurchaseOrdersRaw:()=>[]};
      window.stage7IsAdminRole = () => true;
      window.stage7ReceivePurchaseItem = async payload => {
        calls.push({qty:payload.received_quantity, serials:payload.serial_numbers, id:payload.purchase_item_id});
        const row = payload.purchase_order.items.find(item => item.id === payload.purchase_item_id);
        if (row.quantity === payload.received_quantity) row.procurementStatus = 'received';
        else row.quantity -= payload.received_quantity;
        payload.purchase_order.status = 'partial';
        payload.purchase_order.cloudUpdatedAt = 'new-version';
        return {ok:true};
      };
    });
    for (const file of ['purchase-receive-batch.js','store-scan-code.js','purchase-orders.js']) {
      const hook = `window.openTestReceipt = po => { currentOrder = normalizeOrder(po);
        ['poPurchaseView','poEditorView'].forEach(id => { const field = document.getElementById(id); if (field) field.hidden = false; });
        openGuidedReceipt(); };`;
      await page.addScriptTag({content:file === 'purchase-orders.js' ? read(file).replace(/\}\)\(\);\s*$/,hook+'})();') : read(file)});
    }
    await page.evaluate(() => openTestReceipt({
      id:'po',orderNo:'PO-TEST',cloudUpdatedAt:'live-version',status:'ordered',
      items:[['cpu',1],['board',1],['ssd',2]].map(([id,quantity])=>({
        id,quantity,requestText:id,category:id,selectedVendor:'vendor',selectedUnitPrice:100,procurementStatus:'ordered',
      })),
    }));
    const dialog = page.locator('#poReceiveScanDialog');
    assert.equal(await dialog.evaluate(box => box.scrollWidth <= box.clientWidth),true);
    assert.match(await page.locator('#poReceiveScanItem').textContent(),/cpu/);
    const code = page.locator('#poReceiveScanCode');
    assert.equal(await code.evaluate(el => document.activeElement === el),true);
    await code.fill('SN:CPU01 PN:PART01');
    await code.press('Enter');
    await page.locator('#poReceiveScanSkip').click();
    assert.match(await page.locator('#poReceiveScanItem').textContent(),/ssd.*1／2/);
    await code.fill('cpu01');
    await code.press('Tab');
    assert.match(await page.locator('#poReceiveScanStatus').textContent(),/已掃過/);
    await code.fill('SSD01');
    await code.press('Tab');
    assert.match(await page.locator('#poReceiveScanItem').textContent(),/ssd.*2／2/);
    await page.locator('#poReceiveScanNoSerial').click();
    await page.locator('#poReceiveScanUndo').click();
    await page.locator('#poReceiveScanSkip').click();
    assert.match(await page.locator('#poReceiveScanReview').textContent(),/ssd｜本次到貨 1／2/);
    assert.equal(await page.evaluate(() => calls.length),0);
    await page.locator('#poReceiveScanSave').click();
    await page.locator('#poReceiveScanStatus').getByText('本次已登記 2 項。').waitFor();
    assert.deepEqual(await page.evaluate(() => calls),[{qty:1,serials:['CPU01'],id:'cpu'},{qty:1,serials:['SSD01'],id:'ssd'}]);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});
