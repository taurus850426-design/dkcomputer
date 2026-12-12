const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http'),{chromium}=require('playwright');
test('public editorial layout is legible without card frames; illustrated delivery is reachable on desktop/mobile', {timeout:60000},async()=>{const root=path.resolve(__dirname,'..'),server=http.createServer((req,res)=>{const p=path.resolve(root,'.'+new URL(req.url,'http://local').pathname);if(!p.startsWith(root+path.sep))return res.writeHead(403).end();try{res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':p.endsWith('.json')?'application/json':p.endsWith('.webp')?'image/webp':p.endsWith('.jpg')?'image/jpeg':'text/html');res.end(fs.readFileSync(p));}catch(_){res.writeHead(404).end();}});await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin='http://127.0.0.1:'+server.address().port;let browser;try{browser=await chromium.launch({headless:true,executablePath:process.env.DK_TEST_CHROME,args:['--no-sandbox','--disable-dev-shm-usage']});const page=await browser.newPage(),errors=[],writes=[];
const siteAssets='https://npynqrsmduukulwgylkz.supabase.co/storage/v1/object/public/site-assets/home/';
const serviceEntries=[
 {title:'現貨主機',image:siteAssets+'2026-03-17T03-14-40-568Z-8444fbd7f511f.webp',link:'./machine.html'},
 {title:'幫我選配',image:siteAssets+'2026-03-17T03-30-46-353Z-161538b80aae08.webp',link:'./form.html'},
 {title:'維修',image:siteAssets+'2026-03-17T05-17-22-132Z-73df40de8d9de8.webp',link:'./form.html?type=repair'},
 {title:'自訂服務',image:'./assets/dk-repair-workshop.jpg',link:'./repair.html'},
];
await page.addInitScript(entries=>localStorage.setItem('dk_site_config_v1',JSON.stringify({frontend:{homeEntries:entries}})),serviceEntries);
page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{if(r.request().method()!=='GET'){writes.push(r.request().url());return r.abort();}return r.request().url().startsWith(origin)?r.continue():r.abort();});for(const width of [1440,1024,390]){await page.setViewportSize({width,height:900});await page.goto(origin+'/index.html');await page.locator('#homeBuilderTitle').waitFor();
const cards=page.locator('#homeCategories a');await cards.nth(3).waitFor({state:'attached'});
assert.deepEqual(await cards.evaluateAll(links=>links.map(link=>link.getAttribute('href'))),serviceEntries.map(entry=>entry.link));
assert.deepEqual(await cards.locator('img').evaluateAll(images=>images.map(image=>image.getAttribute('src'))),
 ['./assets/service-pc-dark.webp','./assets/service-setup-dark.webp','./assets/service-repair-dark.webp','./assets/dk-repair-workshop.jpg']);
const serviceImages=cards.locator('img[src*="service-"]');
for(let i=0;i<await serviceImages.count();i++){
 const image=serviceImages.nth(i);
 await image.scrollIntoViewIfNeeded();
 await image.evaluate(el=>{el.loading='eager';});
}
await page.waitForFunction(()=>Array.from(document.querySelectorAll('#homeCategories img[src*="service-"]')).filter(image=>image.naturalWidth===800).length===3);
assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'home overflow '+width);const style=await page.locator('.uv-home-entry').first().evaluate(el=>({background:getComputedStyle(el).backgroundColor,border:getComputedStyle(el).borderTopWidth,color:getComputedStyle(el.querySelector('h2')).color}));assert.equal(style.background,'rgba(0, 0, 0, 0)');assert.equal(style.border,'0px');assert.equal(style.color,'rgb(245, 245, 247)');await page.locator('a.uv-home-entry[href="./delivery.html"]').click();await page.locator('.delivery-steps').waitFor();assert.equal(await page.locator('.delivery-steps li').count(),6);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'delivery overflow '+width);assert.match(await page.locator('.delivery-caption').innerText(),/示意/);for(const el of await page.locator('.delivery-steps .process-visual').all())assert.match(await el.evaluate(x=>getComputedStyle(x).backgroundImage),/delivery-process.webp/);assert.match(await page.locator('.delivery-actions').innerText(),/線上估價/);if(width===390)assert.equal(await page.locator('.dk-mobile-nav').isVisible(),true);}
await page.goto(origin+'/repair.html');assert.equal(await page.locator('.section-card-soft.prose').evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)');assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);}finally{await browser?.close();await new Promise(r=>server.close(r));}});
