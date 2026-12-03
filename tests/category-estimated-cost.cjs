const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const api=require('../admin-category-cost.js'),{JSDOM}=require('jsdom');
const base={fulfillment_type:'procurement',category:'顯示卡',name:'GPU Example 12GB',qty:2,cost_unit:0,unit_price:6000};
const now='2026-11-29',products=[{name:base.name,category:'顯示卡',price:10000}];
const options={now,products,rates:{'顯示卡':7}};
test('estimate from exact fresh market price, never client sale, and do not modify the source line',()=>{
 const original=JSON.stringify(base);
 assert.equal(api.resolve(base,options).unit,9300);
 const total=api.summarize([base],options,0,20000);
 assert.equal(total.total,18600);assert.equal(total.profit,1400);assert.equal(total.pending,true);
 assert.equal(JSON.stringify(base),original);
 assert.equal(api.resolve({...base,name:'GPU Example 16GB'},options).unit,null);
 assert.equal(api.resolve(base,{...options,rates:{}}).unit,null);
 assert.equal(api.resolve(base,{...options,allowEstimate:false}).unit,null);
 assert.equal(api.resolve({...base,procurement_cost_locked:true},options).unit,null);
 assert.equal(api.resolve({...base,category:'GPU'},options).unit,9300);
});
test('confirmed cost outranks quotes; latest exact vendor quote outranks catalogue; no ambiguous estimate',()=>{
 const q=(date,price,vendor='A',spec=base.name)=>({date,price,vendor,spec,category:'顯示卡',marketPrice:10000});
 const quotes=[q('2026-11-01',100),q('2026-11-28',8800),q('2026-11-27',9000,'B'),q('2026-11-28',200,'C','GPU Example 16GB'),q('2026-10-01',10,'D')];
 assert.equal(api.resolve(base,{...options,quotes}).unit,8800);
 assert.equal(api.resolve({...base,preferred_vendor:'B'},{...options,quotes}).unit,9000);
 assert.equal(api.resolve({...base,cost_unit:9500},{...options,quotes}).source,'actual');
 assert.equal(api.resolve(base,{...options,products:[...products,{...products[0],price:11000}]}).unit,null);
 assert.equal(api.summarize([base],options,7000,20000).override,true);
 assert.equal(api.summarize([base,{...base,category:'其他'}],options,0,20000).profit,null);
 assert.equal(api.resolve({fulfillment_type:'service',cost_unit:0,manual_cost_unit:0},options).source,'actual');
});
test('catalogue validity and robust dated suggestions',()=>{
 const stamp=Date.parse('2026-11-29T00:00:00Z');
 const data={schemaVersion:1,sourceUrl:'https://www.coolpc.com.tw/evaluate.php',updatedAt:new Date(stamp).toISOString(),categories:[{id:1,name:'傳統硬碟'}],products:[{name:'Disk',category:1,price:1000}]};
 assert.equal(api.catalogue(data,()=>true,stamp+1000)[0].category,'硬碟');
 assert.equal(api.catalogue(data,()=>true,stamp+86400001).length,0);
 assert.equal(api.catalogue(data,()=>false,stamp).length,0);
 const quotes=[10,12,14,16,18,90,-4].map((m,i)=>({category:'顯示卡',vendor:'A',spec:'GPU '+i,date:now,price:100-m,marketPrice:100}));
 assert.deepEqual(api.statistics(quotes,'顯示卡',now,30),{n:6,median:13,excluded:1,suggested:13});
 assert.equal(api.statistics(quotes.slice(0,2),'顯示卡',now,30).suggested,null);
 assert.equal(api.ratesFrom([{category:'顯示卡',margin_pct:7},{category:'其他',margin_pct:50}])['顯示卡'],7);
 assert.equal(api.validRate(''),false);
});
test('real editor UI only shows estimates to admin, settings are saved separately, formal values untouched',async()=>{
 const dom=new JSDOM(fs.readFileSync('admin.html','utf8'),{url:'https://fixture.invalid',runScripts:'outside-only'}),w=dom.window,d=w.document;
 let admin=true;const writes=[];let rate=7;
 w.DK={isAdminAuthed:()=>true};w.stage7IsAdminRole=()=>admin;w.DKPurchaseBridge={loadVendorQuotes:()=>[]};
 w.DKCatalogPricePolicy={accepts:()=>true};w.fetch=async()=>({ok:true,json:async()=>({schemaVersion:1,sourceUrl:'https://www.coolpc.com.tw/evaluate.php',updatedAt:new Date().toISOString(),categories:[{id:12,name:'顯示卡'}],products:[{name:base.name,category:12,price:10000}]})});
 w.stage7RestJson=async(path,opts)=>{if(opts){writes.push({path,opts});rate=opts.body[0].margin_pct;return{ok:true,data:opts.body};}return{ok:true,data:api.categories.map(category=>({category,margin_pct:category==='顯示卡'?rate:10}))}};
 const tick=()=>new Promise(r=>setTimeout(r,20));
 try{
  w.eval(fs.readFileSync('admin-category-cost.js','utf8'));
  d.getElementById('orderForm').hidden=false;
  d.getElementById('orderCogs').value='0';
  w.DKCategoryCost.render([base],0,20000,'negotiating');await tick();
  assert.match(d.getElementById('orderCostSummary').textContent,/預估毛利.*1,400/);
  assert.match(d.getElementById('orderCostBreakdown').textContent,/9,300/);
  const footer=()=>d.querySelector('#orderCostBreakdown tfoot').textContent;
  assert.match(footer(),/預估成本總額.*18,600/);
  const unknown={...base,name:'SSD 未估價',category:'其他',qty:1};
  w.DKCategoryCost.render([base,unknown],0,20000,'negotiating');
  assert.match(footer(),/目前可計算成本小計.*18,600.*1 項待確認，未計入/);
  assert.match(d.getElementById('orderGrossProfitDisplay').textContent,/暫不顯示毛利/);
  w.DKCategoryCost.render([unknown],0,20000,'negotiating');
  assert.match(footer(),/目前可計算成本小計.*—.*1 項待確認/);
  w.DKCategoryCost.render([base],7000,20000,'negotiating');
  assert.match(footer(),/目前可計算成本小計.*18,600.*整單成本與明細待核對/);
  w.DKCategoryCost.render([base],0,20000,'negotiating');
  assert.equal(d.getElementById('orderCogs').value,'0');
  assert.equal(writes.length,0);
  const settings=d.getElementById('categoryCostSettings');settings.open=true;await tick();
  const input=settings.querySelector('input[data-category="顯示卡"]');input.value='8';
  d.getElementById('categoryCostSave').click();await tick();
  assert.equal(writes.length,1);assert.equal(writes[0].path,'category_estimated_cost_settings?on_conflict=category');
  assert.deepEqual(JSON.parse(JSON.stringify(writes[0].opts.body)),[{category:'顯示卡',margin_pct:8}]);
  assert.match(d.getElementById('orderCostSummary').textContent,/1,600/);
  assert.equal(d.getElementById('orderCogs').value,'0');
  w.DKCategoryCost.render([{...base,cost_unit:9500}],19000,20000,'confirmed');
  assert.match(d.getElementById('orderCostSummary').textContent,/訂單毛利.*1,000/);
  assert.match(footer(),/整單成本總額.*19,000/);
  admin=false;w.DKCategoryCost.render([base],0,20000,'negotiating');
  assert.equal(settings.hidden,true);assert.equal(d.getElementById('orderCostSummary').textContent,'');
 }finally{dom.window.close();}
});
test('additive migration is idempotent and admin-only in isolated database',async()=>{
 const {PGlite}=require('@electric-sql/pglite');const db=new PGlite();
 try{
  await db.exec("create role anon;create role authenticated;create function public.is_admin() returns boolean language sql stable as $$select current_setting('test.admin',true)='yes'$$;grant usage on schema public to anon,authenticated;");
  const sql=fs.readFileSync('supabase/migrations/20261129090000_category_estimated_cost.sql','utf8');
  await db.exec(sql);await db.exec("insert into category_estimated_cost_settings values ('顯示卡',7)");await db.exec(sql);
  await db.exec("set role authenticated;set test.admin='no'");
  assert.equal((await db.query('select * from category_estimated_cost_settings')).rows.length,0);
  await assert.rejects(db.exec("insert into category_estimated_cost_settings values ('處理器',8)"));
  await db.exec("set test.admin='yes'");
  assert.equal((await db.query('select * from category_estimated_cost_settings')).rows.length,1);
  await db.exec("insert into category_estimated_cost_settings values ('顯示卡',8) on conflict(category) do update set margin_pct=excluded.margin_pct");
  assert.equal(Number((await db.query('select margin_pct from category_estimated_cost_settings')).rows[0].margin_pct),8);
  await assert.rejects(db.exec("insert into category_estimated_cost_settings values ('顯示卡',80) on conflict(category) do update set margin_pct=excluded.margin_pct"));
  await db.exec('reset role;set role anon');
  await assert.rejects(db.query('select * from category_estimated_cost_settings'));
 }finally{await db.close();}
});
test('desktop/mobile estimate stays in collapsed existing panel and expanded content fits',async()=>{
 const {chromium}=require('playwright'),packaged=process.env.DK_TEST_CHROME?null:require('@sparticuz/chromium');
 const browser=await chromium.launch({executablePath:process.env.DK_TEST_CHROME||await packaged.executablePath(),args:packaged?.args||['--no-sandbox','--disable-dev-shm-usage'],headless:true});
 try{
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  for(const width of [1440,390]){
   await page.goto('about:blank');await page.setViewportSize({width,height:844});
   await page.setContent(fs.readFileSync('admin.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'').replace(/<link\b[^>]*>/gi,''));
   for(const css of ['styles.css','admin-wide.css','admin-theme.css','admin-order-editor.css'])await page.addStyleTag({content:fs.readFileSync(css,'utf8')});
   await page.evaluate(()=>{
    for(const id of ['panel','tab-inv','v2-orders','orderForm'])document.getElementById(id).hidden=false;
    document.body.classList.add('order-workspace-open');
    window.DK={isAdminAuthed:()=>true};window.stage7IsAdminRole=()=>true;
    window.DKPurchaseBridge={loadVendorQuotes:()=>[]};
    window.stage7RestJson=async()=>({ok:true,data:[{category:'顯示卡',margin_pct:7}]});
    window.DKCatalogPricePolicy={accepts:()=>true};
    window.fetch=async()=>({ok:true,json:async()=>({schemaVersion:1,sourceUrl:'https://www.coolpc.com.tw/evaluate.php',updatedAt:new Date().toISOString(),categories:[{id:12,name:'顯示卡'}],products:[{name:'GPU Example 12GB',category:12,price:10000}]})});
   });
   await page.addScriptTag({content:fs.readFileSync('admin-category-cost.js','utf8')});
   await page.evaluate(base=>window.DKCategoryCost.render([base],0,20000,'negotiating'),base);
   await page.getByText('預估毛利 NT$ 1,400',{exact:true}).waitFor();
   assert.equal(await page.locator('#orderCostBreakdown').isVisible(),false);
   await page.locator('#orderEditorCosts > summary').click();
   assert.equal(await page.locator('#orderCostBreakdown').isVisible(),true);
   assert.match(await page.locator('#orderCostBreakdown tfoot').innerText(),/預估成本總額[\s\S]*18,600/);
   assert.equal(await page.locator('#orderForm').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
   assert.equal(await page.locator('#orderCogs').inputValue(),'0');
  }
  assert.deepEqual(errors,[]);
 }finally{await browser.close();}
});
