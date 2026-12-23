const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium} = require('playwright');
const read = file => fs.readFileSync(file, 'utf8');

test('desktop and mobile purchase replacement can search or type a product', {timeout:30000}, async () => {
  const browser = await chromium.launch({executablePath:process.env.DK_TEST_CHROME, args:['--no-sandbox']});
  try {
    for (const width of [1366,390]) {
      const page = await browser.newPage({viewport:{width,height:760}});
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.setContent(read('admin.html').split(/<script\b/)[0]);
      await page.addStyleTag({content:read('styles.css')});
      await page.evaluate(() => {
        const purchase = document.getElementById('purchaseOrdersRoot');
        const dialog = document.getElementById('poReplaceDialog');
        document.body.replaceChildren(purchase, dialog);
        window.actions = [];
        window.DK = {
          loadPurchaseOrdersRaw: () => [],
          getOrders: () => [{id:'sale',status:'confirmed',updated_at:'2026-12-22T01:00:00.123456Z'}],
          getItems: () => [{name:'New SSD',spec:'2TB',category:'硬碟',sku:'NEW-SSD'}],
          getInventoryCategories: () => ['處理器','硬碟'],
          fetchV2DataFromSupabase: async () => true,
          upsertPurchaseOrderToSupabase: async (po, action) => {
            actions.push(action);
            return {ok:true,order:{...po,items:po.items.map(item => item.id === action.purchase_item_id
              ? {...item,requestText:action.name,selectedSpec:action.name,category:action.category,shortageState:'replacement_pending'} : item)}};
          }
        };
      });
      const hook = `window.openReplacementFixture = () => {
        bind();
        currentOrder = normalizeOrder({id:'po',orderNo:'PO-TEST',status:'ordered',cloudUpdatedAt:'version',items:[
          {id:'old',requestText:'Old CPU',selectedSpec:'Old CPU',quantity:2,category:'處理器',procurementStatus:'ordered',
           sourceSalesOrderId:'sale',sourceSalesOrderLineKey:'cpu'},
          {id:'received',requestText:'Received SSD',quantity:1,category:'硬碟',procurementStatus:'received'}
        ]});
        el('poEditorView').hidden=false;
        renderItems();
      };`;
      await page.addScriptTag({content:read('purchase-orders.js').replace(/\}\)\(\);\s*$/, hook + '})();')});
      await page.evaluate(() => openReplacementFixture());
      const button = page.locator('[data-poi-act="replace-product"][data-id="old"]');
      assert.equal(await page.locator('[data-poi-act="replace-product"][data-id="received"]').isDisabled(), true);
      await button.click();
      const dialog = page.getByRole('dialog', {name:'更換商品'});
      assert.equal(await page.locator('#poReplaceDialog').evaluate(node => node.open), true, errors.join("\n"));
      assert.equal(await dialog.evaluate(node => {
        const box = node.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight && node.scrollWidth <= node.clientWidth;
      }), true);
      assert.match(await dialog.locator('#poReplaceOriginal').textContent(), /Old CPU × 2/);
      const name = dialog.getByRole('searchbox');
      if (width === 390) {
        await name.fill('NEW-SSD');
        await dialog.getByRole('button', {name:'硬碟｜New SSD 2TB'}).click();
        assert.equal(await dialog.locator('#poReplaceCategory').inputValue(), '硬碟');
      } else {
        await name.fill('Manually entered CPU');
        assert.equal(await dialog.locator('#poReplaceCategory').inputValue(), '處理器');
      }
      await dialog.getByRole('button', {name:'儲存更換'}).click();
      assert.match(await dialog.getByRole('status').textContent(), /原廠商/);
      assert.equal(await page.evaluate(() => actions.length), 0);
      await dialog.getByRole('checkbox').check();
      await dialog.getByRole('button', {name:'儲存更換'}).click();
      await dialog.waitFor({state:'hidden'}).catch(async error => {
        throw new Error(await page.locator('#poReplaceMessage').textContent(), {cause:error});
      });
      const [change] = await page.evaluate(() => actions);
      assert.deepEqual(change, {type:'replace_product',purchase_item_id:'old',
        name:width === 390 ? 'New SSD 2TB' : 'Manually entered CPU',
        category:width === 390 ? '硬碟' : '處理器',
        supplier_confirmed:true,expected_source_updated_at:'2026-12-22T01:00:00.123456Z'});
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally { await browser.close(); }
});
