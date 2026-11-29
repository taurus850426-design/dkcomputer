(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.DKStoreScanCode=api;})(typeof window==='object'?window:globalThis,function(){
'use strict';
const ascii=s=>/^[!-~]{1,120}$/.test(s);
const norm=s=>String(s||'').trim().toUpperCase();
function parse(raw){
 const input=String(raw??'').trim();
 if(!input||input.length>300)return {kind:'invalid'};
 // Only accept explicitly labelled S/N and P/N fields. Never guess how an
 // arbitrary manufacturer payload is split, or use P/N as a serial.
 const sn='(?:S/N|SN)',pn='(?:P/N|PN)',val='([A-Za-z0-9._/-]{1,120})',sep='(?:[ \\t]+|[ \\t]*[;,|][ \\t]*)';
 const s=new RegExp('^'+sn+'[ \\t]*:[ \\t]*'+val+'(?:'+sep+pn+'[ \\t]*:[ \\t]*'+val+')?$','i').exec(input);
 const p=new RegExp('^'+pn+'[ \\t]*:[ \\t]*'+val+sep+sn+'[ \\t]*:[ \\t]*'+val+'$','i').exec(input);
 if(s||p){
  const serial=s?s[1]:p[2],part=s?s[2]||'':p[1];
  if(part&&norm(serial)===norm(part))return {kind:'invalid'};
  return {kind:'serial',serial,part};
 }
 if(/(?:S\/?N|P\/?N)\s*:/i.test(input))return {kind:'invalid'};
 return ascii(input)?{kind:'plain',code:input}:{kind:'invalid'};
}
return {parse};
});
