(function(w){
'use strict';
const norm=v=>String(v??'').trim().toUpperCase();
function gtin(s){if(!/^\d{8}$|^\d{12,14}$/.test(s))return false;let sum=0;for(let i=s.length-2,j=0;i>=0;i--,j++)sum+=Number(s[i])*(j%2===0?3:1);return (10-sum%10)%10===Number(s.at(-1));}
const same=(a,b)=>norm(a)===norm(b)||(gtin(norm(a))&&gtin(norm(b))&&norm(a).padStart(14,'0')===norm(b).padStart(14,'0'));
let refRequest=null;
const cache=new Map();
async function lookup(code,{part=false}={}){
 code=norm(code);
 if(!refRequest)refRequest=w.fetch('./data/product-barcode-reference.json?v=1').then(r=>r.ok?r.json():null).catch(()=>null);
 const refs=await refRequest;
 const known=(refs?.products||[]).filter(x=>x.codes?.some(c=>same(c,code)));
 if(known.length)return {status:'ok',candidates:known.map(x=>({...x,source:'已核對商品資料'}))};
 const kind=gtin(code)?'gtin':part&&/^(?=.*[A-Z])(?=.*\d)[A-Z0-9._/-]{5,60}$/.test(code)?'part':null;
 if(!kind)return {status:/^\d+$/.test(code)?'invalid_gtin':'part_manual',candidates:[]};
 const k=kind+':'+code;const cached=cache.get(k);if(cached&&Date.now()-cached.time<3600000)return cached.result;
 try{
  const res=await Promise.race([w.callBackofficeEdgeFunction('store-barcode-lookup',{code,kind}),new Promise(resolve=>w.setTimeout(()=>resolve(null),12000))]);
  const result=res?.ok&&res?.data?res.data:{status:'unavailable',candidates:[]};
  if(['ok','not_found'].includes(result.status)){if(cache.size>=250)cache.delete(cache.keys().next().value);cache.set(k,{time:Date.now(),result});}return result;
 }catch{return {status:'unavailable',candidates:[]};}
}
function render(host,res,onUse,onPart){
 host.replaceChildren();
 const d=host.ownerDocument,span=(tag,t)=>{const el=d.createElement(tag);el.textContent=t;return el;};
 const text={invalid_gtin:'商品條碼校驗碼不符，請重新掃描 EAN／UPC。',not_found:'外部資料庫找不到這個商品；請搜尋或人工建檔。',unavailable:'外部查詢暫時不可用；仍可人工建檔。',rate_limited:'免費查詢頻率已達限制；稍後再試或人工建檔。',part_manual:'非標準 EAN／UPC。如確認是原廠 P/N，可查料號；不要送出個別 S/N。'};
 host.append(span('p',res.candidates?.length?'找到商品資料，請核對完整規格後套用（不會自動寫入庫存）。':text[res.status]||'查無候選資料。'));
 if(onPart&&res.status==='part_manual'){const b=span('button','查詢原廠 P/N');b.type='button';b.className='btn btn-ghost btn-sm';b.addEventListener('click',onPart);host.append(b);}
 for(const row of (res.candidates||[]).slice(0,5)){
  const card=span('div','');card.className='store-result-card';card.append(span('strong',String(row.name||'')),span('div',[row.brand,row.model,row.spec,row.category].filter(Boolean).join('｜')),span('small',row.source||'外部資料庫'));
  for(const source of row.sources||[]){try{const u=new URL(source.url);if(u.protocol!=='https:')continue;const a=span('a',source.label);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';card.append(d.createTextNode(' · '),a);}catch(_){}}
  const b=span('button','使用此商品資料');b.type='button';b.className='btn btn-ghost btn-sm';b.addEventListener('click',()=>onUse(row));card.append(d.createElement('br'),b);host.append(card);
 }
}
w.DKBarcodeLookup={lookup,render,gtin};
})(window);
