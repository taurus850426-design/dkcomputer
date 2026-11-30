(function () {
  'use strict';
  const el = id => document.getElementById(id);
  let order = null, generation = 0, busy = false, auto=false, autoBusy=false, queue=[], state=null, savedLines=[], canScan=()=>true, audio=null;
  const validOrder=()=>!!order?.id&&['confirmed','pending','paid'].includes(order.status)&&canScan();
  const feedback=(msg,kind='info')=>{const node=el('dkAutoFeedback');if(node){node.textContent=msg;node.dataset.kind=kind;}};
  function tone(ok){
    if(!el('dkAutoSound')?.checked||!audio)return;
    try{const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime;o.type='sine';o.frequency.setValueAtTime(ok?880:260,t);g.gain.setValueAtTime(.08,t);g.gain.exponentialRampToValueAtTime(.001,t+.18);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.2);}catch(_){}
  }
  function syncAuto(){
    if(!el('dkAutoScan'))return;
    el('dkAutoStart').hidden=auto;el('dkAutoStart').disabled=busy||autoBusy||!state||!validOrder();
    el('dkAutoStop').hidden=!auto;el('dkAutoInputRow').hidden=!auto;
  }
  function stopAuto(){const discarded=queue.length;auto=false;queue=[];syncAuto();return discarded;}
  function failAuto(msg){const n=stopAuto();feedback(msg+'；已暫停，請核對後重新開始。'+(n?' 未送出的 '+n+' 筆請重掃。':''),'error');tone(false);}
  function startAuto(){
    if(busy||autoBusy||!state||!validOrder())return;
    try{const Audio=window.AudioContext||window.webkitAudioContext;if(Audio&&el('dkAutoSound').checked){audio??=new Audio();audio.resume()?.catch(()=>{});}}catch(_){}
    auto=true;syncAuto();feedback('已開始連續掃碼，請掃實際裝入的零件。');el('dkAutoCode').value='';el('dkAutoCode').focus();
  }
  function enqueueAuto(){
    if(!auto||!validOrder()){if(auto)failAuto('訂單已修改或關閉，請先儲存');return;}
    const raw=el('dkAutoCode').value.trim();if(!raw)return;
    const parsed=window.DKStoreScanCode?.parse(raw)||{kind:'plain',code:raw};
    const serial=parsed.serial||parsed.code||'';
    if(parsed.kind==='invalid'||! /^[!-~]{1,120}$/.test(serial)){failAuto('無法辨識個別序號，請切換英文輸入法或核對原廠標籤');return;}
    if(queue.length>=20){failAuto('掃描過快，請等待上一筆完成');return;}
    queue.push(serial);el('dkAutoCode').value='';drainAuto();
  }
  async function drainAuto(){
    if(autoBusy||!auto||!queue.length)return;
    autoBusy=true;const token=generation,id=order.id,serial=queue.shift();
    try{
      if(!validOrder()){failAuto('請先儲存目前訂單');return;}
      const r=await window.stage7Rpc('backoffice_assembly_auto_scan',{p_order_id:id,p_serial:serial});
      if(token!==generation)return;
      if(!r?.ok){failAuto(r?.error||'登記結果未確認，請重新核對');return;}
      const data=r.data||{};if(data.state)render(data.state);
      if(!auto)return;
      if(data.outcome==='bound'){const matched=data.state?.lines?.find(l=>l.line_key===data.line_key);feedback('✓ '+(matched?matched.name+'｜':'')+data.serial+' 已登記組裝','success');tone(true);}
      else if(data.outcome==='duplicate'){feedback('此序號已登記，未重複計入','warning');tone(false);}
      else {if(data.outcome==='ambiguous'&&el('dkScanCode')){el('dkScanCode').value=serial;el('dkScanLine').value='';}failAuto(data.message||'無法核對');}
    }catch(_){if(token===generation)failAuto('連線失敗，請按重新核對確認上一筆');}
    finally{autoBusy=false;syncAuto();if(auto&&validOrder()){if(document.activeElement===el('dkAutoCode')||document.activeElement===el('dkAutoSubmit'))el('dkAutoCode').focus();drainAuto();}else if(auto)failAuto('訂單已修改或關閉');else if(token!==generation&&order?.id&&!state&&!busy)run('read');}
  }
  const message = text => { if(el('dkScanMessage')) el('dkScanMessage').textContent = text; };
  function render(data) {
    const list = el('dkScanResults'); if (!list) return;
    state=data;list.replaceChildren();
    const lines=data.lines||[],waiting=savedLines.filter(l=>!l.item_id&&l.fulfillment_type==='procurement'),total=lines.reduce((n,l)=>n+Number(l.qty||0),0)+waiting.reduce((n,l)=>n+Number(l.qty||0),0),done=lines.reduce((n,l)=>n+Math.min(Number(l.qty||0),l.exception?Number(l.qty||0):(l.serials||[]).length),0);
    if(el('dkAutoProgress')){el('dkAutoProgress').max=total||1;el('dkAutoProgress').value=done;el('dkAutoProgressText').textContent='組裝核對 '+done+' / '+total+' 件'+(total?'（'+Math.round(done/total*100)+'%）':'')+'｜'+(data.tested?'檢測已登記':'尚未確認檢測');}
    for (const line of data.lines || []) {
      const li = document.createElement('li');
      li.textContent = line.name + '：' + line.serials.length + '/' + line.qty + ' 件已核對' + (line.exception ? '（無序號：' + line.exception + '）' : '') + (line.serials.length ? '｜' + line.serials.join('、') : '');
      li.dataset.progress=line.exception||line.serials.length===Number(line.qty)?'done':line.serials.length?'partial':'pending';list.append(li);
    }
    message((data.enabled ? '本單已啟用掃碼核對。' : '尚未啟用；確認裝入或登記無序號後啟用。') + (data.tested ? ' 測試已登記。' : ' 尚未登記測試。') + (data.ship_checked ? ' 出貨編號已核對；仍須儲存交付與結單。' : ' 尚未核對出貨編號。'));
  }
  async function run(action) {
    if (busy||autoBusy||auto) {if(auto)message('請先暫停連續掃碼，再執行人工核對。');return;}
    if (!order?.id) return message('請先儲存訂單，再重新開啟做掃碼核對。');
    if (action !== 'read' && ['completed','shipped','cancelled','lost','refunded'].includes(order.status)) return message('此訂單已結束作業；請使用售後查詢。');
    const raw=el('dkScanCode').value.trim(),parsed=['bind','unbind'].includes(action)?window.DKStoreScanCode?.parse(raw):null;
    const code=parsed?.kind==='serial'?parsed.serial:parsed?.kind==='invalid'?'':raw, line = el('dkScanLine').value, note = el('dkScanNote').value.trim();
    if (['bind','unbind','ship'].includes(action) && !code) return message('請先掃描或輸入編號。');
    if (['bind','unbind','waive'].includes(action) && !line) return message('請先選擇零件。');
    if (['test','waive'].includes(action) && note.length < 5) return message('請填至少 5 個字的檢測紀錄或無序號原因。');
    if (action !== 'read' && !window.confirm('確認登記這次' + ({bind:'組裝序號',unbind:'移除綁定',waive:'無序號說明',test:'測試通過',ship:'出貨編號核對'}[action] || '作業') + '？')) return;
    const token = generation, id = order.id;
    busy = true;
    try {
      const result = await window.dkScanOperation(action, id, code, line, note);
      if(token !== generation) return;
      if(!result?.ok) return message(result?.error || '連線失敗，請重新核對，勿重複操作。');
      render(result.data);
      if(action === 'bind' || action === 'unbind' || action === 'ship') el('dkScanCode').value = '';
    } catch (error) { if(token === generation) message('作業未確認成功：' + error.message); }
    finally { busy = false; syncAuto(); if(token!==generation&&order?.id&&!state&&!autoBusy)run('read'); }
  }
  function printLabels(codes) {
    if (!codes.length || codes.length > 100) return message('請先輸入序號，每次最多列印 100 張。');
    const labels = [];
    try {
      for (const code of codes) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        window.JsBarcode(svg, code, {format:'CODE128',width:2,height:55,margin:20,fontSize:14});
        labels.push(svg);
      }
    } catch (_) { return message('此編號無法產生條碼，請使用英文字母與數字。'); }
    const frame = document.createElement('iframe'); frame.title = 'DK 條碼貼紙'; frame.style.cssText = 'position:fixed;width:1px;height:1px;left:-9999px';
    document.body.append(frame);
    const doc = frame.contentDocument;
    doc.open(); doc.write('<!doctype html><html><head><title>DK 條碼貼紙</title><style>@page{margin:10mm}body{font-family:sans-serif}.label{break-inside:avoid;display:inline-block;border:1px dashed #999;margin:4mm;padding:2mm;text-align:center}svg{max-width:85mm;height:auto}</style></head><body></body></html>'); doc.close();
    for(const svg of labels) { const div=doc.createElement('div'); div.className='label'; const heading=doc.createElement('strong'); heading.textContent='DK Computer'; div.append(heading,doc.createElement('br'),doc.importNode(svg,true)); doc.body.append(div); }
    frame.contentWindow.onafterprint=()=>frame.remove();
    try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (_) { frame.remove(); message('列印視窗無法開啟，請檢查瀏覽器設定。'); }
  }
  el('dkScanPrintOrder')?.addEventListener('click', () => { if(!order?.id) return message('請先儲存訂單。'); printLabels([order.order_no]); });
  el('dkScanGenerateSerial')?.addEventListener('click', () => {
    const field=el('poReceiveSerials'); if(!field || field.disabled) return;
    const serial='DK-'+Array.from(window.crypto.getRandomValues(new Uint8Array(10)), b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
    field.value+=(field.value.trim()?'\n':'')+serial;
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  el('dkScanPrintSerials')?.addEventListener('click', () => printLabels((el('poReceiveSerials')?.value || '').split(/[\r\n,，;；]+/).map(x=>x.trim()).filter(Boolean)));
  window.DKScanner = { printLabels, open(o, lines, options={}) {
    window.DKCameraScan?.close();
    stopAuto();state=null;savedLines=lines||[];order = o; generation++;canScan=options.canScan||(()=>true);
    if(el('dkAutoScan')){el('dkAutoScan').hidden=!o?.id;el('dkAutoOrder').textContent=[o?.order_no,o?.customer_name].filter(Boolean).join('｜')||'組裝';el('dkAutoProgress').value=0;el('dkAutoProgressText').textContent='讀取組裝進度…';feedback('');syncAuto();}
    el('dkScanCode').value = ''; el('dkScanNote').value = ''; el('dkScanResults').replaceChildren();
    el('dkScanLookup').value = ''; el('dkScanLookupResult').textContent = '';
    el('dkScanLine').replaceChildren();
    for(const line of lines || []) if(line.item_id) {
      const option = document.createElement('option'); option.value = line.line_key; option.textContent = line.name + ' × ' + line.qty; el('dkScanLine').append(option);
    }
    if(o?.id) run('read'); else message('請先儲存訂單，再重新開啟做掃碼核對。');
  } ,stopAuto };
  el('dkAutoStart')?.addEventListener('click',startAuto);el('dkAutoStop')?.addEventListener('click',()=>{const n=stopAuto();feedback('已暫停連續掃碼。'+(n?' 未送出的 '+n+' 筆請重掃。':'')+(autoBusy?' 上一筆仍在確認中。':''));});el('dkAutoSubmit')?.addEventListener('click',enqueueAuto);el('dkAutoCode')?.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();e.stopPropagation();enqueueAuto();}});
  for(const [suffix, action] of Object.entries({Bind:'bind', Unbind:'unbind', Refresh:'read', Waive:'waive', Test:'test', Ship:'ship'})) el('dkScan'+suffix)?.addEventListener('click', () => run(action));
  // Manual fields retain explicit confirmation; only dedicated auto input writes on Enter.
  ['dkScanCode','dkScanLookup'].forEach(id => el(id)?.addEventListener('keydown', event => { if(event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); } }));
  el('dkScanLookupBtn')?.addEventListener('click', async () => {
    const code = el('dkScanLookup').value.trim(), token = generation;
    if(!code) return;
    try {
      const r = await window.dkScanOperation('lookup', '', code);
      if(token !== generation) return;
      el('dkScanLookupResult').textContent = !r?.ok ? (r?.error || '查詢失敗') : JSON.stringify(r.data, null, 2);
    } catch(e) { if(token === generation) el('dkScanLookupResult').textContent = e.message; }
  });
})();
