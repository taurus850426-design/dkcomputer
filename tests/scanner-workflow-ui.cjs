const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{JSDOM}=require('jsdom');
const read=n=>fs.readFileSync(path.join(__dirname,'..',n),'utf8');
function setup(){const dom=new JSDOM(read('admin.html'),{runScripts:'outside-only',url:'https://test.invalid'}),w=dom.window,calls=[];w.confirm=()=>true;w.dkScanOperation=async(...args)=>{calls.push(args);return {ok:true,data:{enabled:true,lines:[{name:'CPU',serials:['SN-001'],qty:1}],tested:false}};};w.eval(read('scanner-workflow.js'));return {w,dom,calls,el:id=>w.document.getElementById(id)};}
const flush=()=>new Promise(r=>setImmediate(r));
test('scanner Enter only fills input; explicit confirmation performs assembly and clears code',async()=>{const s=setup();s.w.DKScanner.open({id:'o',status:'confirmed'},[{line_key:'cpu',name:'CPU',qty:1,item_id:'i'}]);await flush();s.el('dkScanCode').value='SN-001';s.el('dkScanCode').dispatchEvent(new s.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));assert.equal(s.calls.length,1);s.el('dkScanBind').click();await flush();assert.deepEqual(s.calls[1],['bind','o','SN-001','cpu','']);assert.equal(s.el('dkScanCode').value,'');assert.match(s.el('dkScanResults').textContent,/CPU：1\/1/);s.dom.window.close();});
test('unsaved orders, cancelled confirmation and short test notes never write',async()=>{const s=setup();s.w.DKScanner.open(null,[]);s.el('dkScanBind').click();await flush();assert.equal(s.calls.length,0);s.w.DKScanner.open({id:'o',status:'confirmed'},[{line_key:'cpu',name:'CPU',qty:1,item_id:'i'}]);await flush();s.el('dkScanCode').value='SN-001';s.w.confirm=()=>false;s.el('dkScanBind').click();s.el('dkScanTest').click();await flush();assert.equal(s.calls.length,1);s.dom.window.close();});
test('late response cannot populate another order',async()=>{const s=setup();let resolve;s.w.dkScanOperation=()=>new Promise(r=>resolve=r);s.w.DKScanner.open({id:'old',status:'confirmed'},[]);s.w.DKScanner.open(null,[]);resolve({ok:true,data:{lines:[{name:'OLD',qty:1,serials:['OLD']}],enabled:true}});await flush();assert.equal(s.el('dkScanResults').textContent,'');assert.match(s.el('dkScanMessage').textContent,/請先儲存/);s.dom.window.close();});
test('completed order remains read only',async()=>{const s=setup();s.w.DKScanner.open({id:'o',status:'completed'},[]);await flush();s.el('dkScanCode').value='SN-001';s.el('dkScanBind').click();await flush();assert.equal(s.calls.length,1);assert.match(s.el('dkScanMessage').textContent,/已結束/);s.dom.window.close();});
test('receipt newline delimiters and modal reset match scanner keyboard input',()=>{const src=read('purchase-orders.js');assert.ok(src.includes('.split(/[\\r\\n,，;；]+/)'));assert.ok(src.includes('el("poReceiveSerials").value = ""'));assert.deepEqual('SN001\r\nSN002\nSN003'.split(/[\r\n,，;；]+/),['SN001','SN002','SN003']);});
test('explicit continuous mode parses composite serial, updates progress, handles duplicate and ambiguity, and never writes when stopped',async()=>{
 const s=setup(),{w,el}=s;const calls=[];let serials=[],guard=true;
 const row={line_key:'cpu',name:'CPU',qty:2,serials:[]};w.eval(read('store-scan-code.js'));
 w.dkScanOperation=async()=>({ok:true,data:{enabled:true,lines:[{...row,serials}],tested:false}});
 w.stage7Rpc=async(name,args)=>{calls.push([name,args]);const code=args.p_serial;if(code==='WRONG')return {ok:true,data:{outcome:'rejected',message:'零件不符'}};if(code==='AMB')return {ok:true,data:{outcome:'ambiguous',message:'請人工選擇',line_keys:['cpu','cpu2']}};if(serials.includes(code))return {ok:true,data:{outcome:'duplicate'}};serials=[...serials,code];return {ok:true,data:{outcome:'bound',serial:code,state:{lines:[{...row,serials}],enabled:true}}};};
 const scan=code=>{el('dkAutoCode').value=code;el('dkAutoCode').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));};
 try{
 w.DKScanner.open({id:'o',order_no:'O-1',status:'confirmed'},[{line_key:'cpu',item_id:'i',name:'CPU',qty:2}],{canScan:()=>guard});await flush();
 scan('SN:ONE PN:CPU123');assert.equal(calls.length,0);
 el('dkAutoStart').click();scan('SN:ONE PN:CPU123');scan('TWO');await flush();await flush();
 assert.equal(calls.length,2);assert.equal(calls[0][1].p_serial,'ONE');assert.match(el('dkAutoProgressText').textContent,/2 \/ 2.*100%/);assert.match(el('dkAutoFeedback').textContent,/TWO/);
 scan('ONE');await flush();assert.match(el('dkAutoFeedback').textContent,/不重複|未重複/);
 scan('AMB');await flush();assert.match(el('dkAutoFeedback').textContent,/人工選擇/);assert.equal(el('dkScanCode').value,'AMB');assert.equal(el('dkScanLine').value,'');assert.equal(el('dkAutoInputRow').hidden,true);
 scan('THREE');assert.equal(calls.length,4);
 el('dkAutoStart').click();guard=false;scan('THREE');await flush();assert.equal(calls.length,4);assert.match(el('dkAutoFeedback').textContent,/儲存/);
 }finally{w.close();}
});
test('diagnostic scan receives text, supports Tab, never writes in test mode, and displays pending status',async()=>{
 const s=setup(),{w,el}=s;let calls=0,resolve;
 w.eval(read('store-scan-code.js'));w.stage7Rpc=()=>{calls++;return new Promise(r=>resolve=r);};
 const field=el('dkAutoCode');
 const enter=(key='Enter')=>field.dispatchEvent(new w.KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
 try{
 w.DKScanner.open({id:'o',status:'confirmed'},[{line_key:'cpu',item_id:'i',name:'CPU',qty:1}]);await flush();
 el('dkAutoTest').click();assert.match(el('dkAutoReceived').textContent,/尚未收到/);
 el('dkAutoSubmit').click();assert.match(el('dkAutoFeedback').textContent,/沒有收到/);
 field.value='SN:ABC123 PN:MODEL123';field.dispatchEvent(new w.Event('input',{bubbles:true}));assert.match(el('dkAutoReceived').textContent,/收到文字.*ABC123/);assert.equal(calls,0);
 enter('Tab');assert.match(el('dkAutoFeedback').textContent,/測試成功.*ABC123.*未登記/);assert.equal(calls,0);
 el('dkAutoStop').click();el('dkAutoStart').click();field.value='SN-NEW';field.dispatchEvent(new w.Event('input',{bubbles:true}));enter();
 assert.equal(calls,1);assert.match(el('dkAutoFeedback').textContent,/正在核對 SN-NEW/);assert.match(el('dkAutoReceived').textContent,/SN-NEW/);
 resolve({ok:true,data:{outcome:'bound',serial:'SN-NEW',state:{lines:[],enabled:true}}});await flush();assert.match(el('dkAutoFeedback').textContent,/已登記/);
 enter();assert.match(el('dkAutoFeedback').textContent,/已登記/);assert.equal(calls,1);
 }finally{w.close();}
});
