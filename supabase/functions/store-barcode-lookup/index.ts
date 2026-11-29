import {gtin,norm,queryProvider} from './provider.mjs';
const env=(key:string)=>Deno.env.get(key)||'';
const allowed=new Set(['https://taurus850426-design.github.io','https://dkcomputer.com.tw','https://www.dkcomputer.com.tw']);
const cache=new Map<string,{time:number,data:any}>();
let lastRequest=0;
Deno.serve(async(req:Request)=>{
 const origin=req.headers.get('origin')||'',cors={'Vary':'Origin','Content-Type':'application/json','Access-Control-Allow-Headers':'authorization, apikey, content-type, x-client-info','Access-Control-Allow-Methods':'POST, OPTIONS',...(allowed.has(origin)?{'Access-Control-Allow-Origin':origin}:{})};
 const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{headers:cors,status});
 if(req.method==='OPTIONS')return new Response(null,{status:allowed.has(origin)?204:403,headers:cors});
 if(req.method!=='POST'||!allowed.has(origin))return reply({ok:false,error:'禁止此請求'},403);
 try{
  const root=env('SUPABASE_URL'),anon=env('SUPABASE_ANON_KEY')||env('SUPABASE_PUBLISHABLE_KEY'),auth=req.headers.get('Authorization')||'';
  if(!root||!anon||!auth.startsWith('Bearer '))return reply({ok:false,error:'請先登入'},401);
  const headers={apikey:anon,Authorization:auth};
  const ur=await fetch(root+'/auth/v1/user',{headers,signal:AbortSignal.timeout(5000)});
  if(!ur.ok)return reply({ok:false,error:'請先登入'},401);
  const user=await ur.json();if(!/^[a-f0-9-]{36}$/i.test(user.id||''))return reply({ok:false,error:'請先登入'},401);
  const pr=await fetch(root+'/rest/v1/profiles?id=eq.'+encodeURIComponent(user.id)+'&select=role,enabled&limit=1',{headers,signal:AbortSignal.timeout(5000)});
  const profiles=pr.ok?await pr.json():[];
  if(!profiles[0]?.enabled||profiles[0].role!=='admin')return reply({ok:false,error:'僅管理員可查商品資料'},403);
  if(Number(req.headers.get('content-length')||0)>1024)return reply({ok:false,error:'格式錯誤'},400);
  const input=await req.json(),code=norm(input?.code),kind=input?.kind;
  if(!((kind==='gtin'&&gtin(code))||(kind==='part'&&/^(?=.*[A-Z])(?=.*\d)[A-Z0-9._/-]{5,60}$/.test(code))))return reply({ok:false,error:'商品條碼或原廠料號格式不符'},400);
  const key=kind+':'+code,hit=cache.get(key);
  if(hit&&Date.now()-hit.time<3600000)return reply({ok:true,...hit.data,cached:true});
  if(Date.now()-lastRequest<10000)return reply({ok:true,status:'rate_limited',candidates:[]});
  lastRequest=Date.now();
  const data=await queryProvider(code,kind);
  if(data.status==='ok'||data.status==='not_found'){if(cache.size>=250)cache.delete(cache.keys().next().value!);cache.set(key,{time:Date.now(),data});}
  return reply({ok:true,...data});
 }catch{return reply({ok:true,status:'unavailable',candidates:[]});}
});
