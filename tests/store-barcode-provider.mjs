import {test} from 'node:test';import assert from 'node:assert/strict';import {gtin,sameGtin,candidates,queryProvider} from '../supabase/functions/store-barcode-lookup/provider.mjs';
test('barcode exact checksum, no fuzzy variant, provider no prices or private data',async()=>{
 assert.equal(gtin('6955914620971'),true);assert.equal(gtin('6955914620972'),false);assert.equal(sameGtin('887184018973','0887184018973'),true);
 const data={items:[{ean:'6955914620971',title:'Biwin NV3500 512GB SSD',brand:'Biwin',model:'BNV3500512G-RGX',offers:[{price:3}]},{ean:'4711085937841',title:'Other SSD',model:'OTHER'}]};
 const arr=candidates(data,'6955914620971','gtin');assert.equal(arr.length,1);assert.equal(arr[0].category,'SSD');assert.equal(arr[0].price,undefined);
 assert.equal(candidates(data,'BNV3500512G-RGX','part').length,1);assert.equal(candidates(data,'BNV3500','part').length,0);
 let url;const result=await queryProvider('6955914620971','gtin',async u=>{url=u;return new Response(JSON.stringify(data))});assert.equal(result.status,'ok');assert.match(url,/trial\/lookup\?upc=6955914620971$/);
 assert.equal((await queryProvider('6955914620971','gtin',async()=>new Response('',{status:429}))).status,'rate_limited');
 assert.equal((await queryProvider('6955914620971','gtin',async()=>new Response('',{status:404}))).status,'not_found');
});
test('Edge requires an enabled administrator before external lookup',async()=>{
 const oldFetch=globalThis.fetch,oldDeno=globalThis.Deno;let handler,role='staff',providerCalls=0;
 globalThis.Deno={env:{get:k=>({SUPABASE_URL:'https://fixture.invalid',SUPABASE_ANON_KEY:'public-test'})[k]},serve:fn=>{handler=fn}};
 globalThis.fetch=async url=>{
  url=String(url);
  if(url.startsWith('https://fixture.invalid/auth/'))return Response.json({id:'33333333-3333-4333-8333-333333333333'});
  if(url.startsWith('https://fixture.invalid/rest/'))return Response.json([{role,enabled:true}]);
  if(url.startsWith('https://api.upcitemdb.com/')){providerCalls++;return Response.json({items:[{ean:'6955914620971',title:'Example SSD',model:'EX123'}]});}
  throw Error('unexpected source');
 };
 try{
  await import('../supabase/functions/store-barcode-lookup/index.ts');
  const request=(auth=true,code='6955914620971')=>new Request('https://fixture.invalid/lookup',{method:'POST',headers:{origin:'https://taurus850426-design.github.io',...(auth?{authorization:'Bearer fixture'}:{})},body:JSON.stringify({code,kind:'gtin'})});
  assert.equal((await handler(request(false))).status,401);
  assert.equal((await handler(request())).status,403);assert.equal(providerCalls,0);
  role='admin';assert.equal((await handler(request(true,'6955914620972'))).status,400);
  const ok=await (await handler(request())).json();assert.equal(ok.candidates[0].name,'Example SSD');assert.equal(providerCalls,1);
  const cached=await (await handler(request())).json();assert.equal(cached.cached,true);assert.equal(providerCalls,1);
 }finally{globalThis.fetch=oldFetch;globalThis.Deno=oldDeno;}
});
