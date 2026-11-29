// Free UPCitemdb lookup, restricted to valid public product identifiers.
// Never send inventory records, individual serials, costs or user information.
export const norm=x=>String(x??'').trim().toUpperCase();
export function gtin(code){
 const s=String(code||'').trim();
 if(!/^\d{8}$|^\d{12,14}$/.test(s))return false;
 let sum=0;for(let i=s.length-2,j=0;i>=0;i--,j++)sum+=Number(s[i])*(j%2===0?3:1);
 return (10-sum%10)%10===Number(s.at(-1));
}
export function sameGtin(a,b){return gtin(a)&&gtin(b)&&String(a).padStart(14,'0')===String(b).padStart(14,'0');}
const clean=(v,n=160)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n);
export function category(title){
 const t=norm(title);
 if(/固態|\bSSD\b|NVME/.test(t))return 'SSD';
 if(/硬碟|\bHDD\b|HARD DRIVE/.test(t))return '硬碟';
 if(/顯示卡|GRAPHICS CARD|GEFORCE RTX|RADEON RX/.test(t))return '顯示卡';
 if(/主機板|MOTHERBOARD/.test(t))return '主機板';
 if(/記憶體|\bDDR[345]\b|\bDIMM\b/.test(t))return '記憶體';
 if(/POWER SUPPLY|電源供應器/.test(t))return '電源供應器';
 if(/PROCESSOR|處理器/.test(t))return '處理器';
 return '';
}
export function candidates(body,code,kind){
 if(!Array.isArray(body?.items))return [];
 const seen=new Set(),out=[];
 for(const item of body.items){
  if(!item||typeof item!=='object')continue;
  if(kind==='gtin'&&![item.ean,item.upc,item.gtin].some(x=>sameGtin(x,code)))continue;
  if(kind==='part'&&norm(item.model)!==norm(code))continue;
  const name=clean(item.title);if(!name||seen.has(name))continue;
  seen.add(name);out.push({name,brand:clean(item.brand,80),model:clean(item.model,100),category:category(name),spec:'',source:'UPCitemdb（資料庫候選，請核對包裝）'});
  if(out.length>=5)break;
 }
 return out;
}
export async function queryProvider(code,kind,fetchImpl=fetch){
 const params=new URLSearchParams(kind==='gtin'?{upc:code}:{s:code});
 const url='https://api.upcitemdb.com/prod/trial/'+(kind==='gtin'?'lookup':'search')+'?'+params;
 const res=await fetchImpl(url,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(6500)});
 if(res.status===404)return {status:'not_found',candidates:[]};
 if(res.status===429)return {status:'rate_limited',candidates:[]};
 if(!res.ok)return {status:'unavailable',candidates:[]};
 const size=Number(res.headers.get('content-length')||0);if(size>1000000)throw Error('provider payload too large');
 const reader=res.body?.getReader();if(!reader)throw Error('empty provider response');
 let received=0;const parts=[];for(;;){const {value,done}=await reader.read();if(done)break;received+=value.length;if(received>1000000){await reader.cancel();throw Error('provider payload too large');}parts.push(value);}
 const bytes=new Uint8Array(received);let offset=0;for(const p of parts){bytes.set(p,offset);offset+=p.length;}
 const rows=candidates(JSON.parse(new TextDecoder().decode(bytes)),code,kind);
 return {status:rows.length?'ok':'not_found',candidates:rows};
}
