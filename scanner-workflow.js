(function () {
  'use strict';
  const el = id => document.getElementById(id);
  let order = null, generation = 0, busy = false, auto=false, testOnly=false, autoBusy=false, queue=[], state=null, savedLines=[], canScan=()=>true, audio=null,lastAccepted=0;
  const validOrder=()=>!!order?.id&&['confirmed','pending','paid'].includes(order.status)&&canScan();
  const feedback=(msg,kind='info')=>{const node=el('dkAutoFeedback');if(node){node.textContent=msg;node.dataset.kind=kind;}};
  const received=msg=>{const node=el('dkAutoReceived');if(node)node.textContent=msg;};
  function focusHint(){if(el('dkAutoFocus'))el('dkAutoFocus').textContent=document.activeElement===el('dkAutoCode')?'掃描欄已就緒：請掃描條碼。':'掃描欄未聚焦：請點「重新定位掃描欄」後掃描。';}
  function tone(ok){
    if(!el('dkAutoSound')?.checked||!audio)return;
    try{const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime;o.type='sine';o.frequency.setValueAtTime(ok?880:260,t);g.gain.setValueAtTime(.08,t);g.gain.exponentialRampToValueAtTime(.001,t+.18);o.connect(g);g.connect(audio.destination);o.start(t);o.stop(t+.2);}catch(_){}
  }
  function syncAuto(){
    if(!el('dkAutoScan'))return;
    el('dkAutoStart').hidden=auto;el('dkAutoStart').disabled=busy||autoBusy||!state||!validOrder();
    el('dkAutoTest').hidden=auto;el('dkAutoTest').disabled=busy||autoBusy||!state||!order?.id;el('dkAutoStop').hidden=!auto;el('dkAutoInputRow').hidden=!auto;el('dkAutoSubmit').textContent=testOnly?'測試辨識（不登記）':'辨識並登記';
  }
  function stopAuto(){const discarded=queue.length;auto=false;testOnly=false;queue=[];syncAuto();return discarded;}
  function failAuto(msg){const n=stopAuto();feedback(msg+'；已暫停，請核對後重新開始。'+(n?' 未送出的 '+n+' 筆請重掃。':''),'error');tone(false);}
  function startAuto(test=false){
    if(busy||autoBusy||!state||(!test&&!validOrder())||!order?.id)return;
    testOnly=test===true;lastAccepted=0;
    try{const Audio=window.AudioContext||window.webkitAudioContext;if(Audio&&el('dkAutoSound').checked){audio??=new Audio();audio.resume()?.catch(()=>{});}}catch(_){}
    auto=true;syncAuto();feedback(testOnly?'測試模式：只顯示掃描結果，不寫入資料。':'已開始連續掃碼，請掃實際裝入的零件。');received('尚未收到條碼。');el('dkAutoCode').value='';el('dkAutoCode').focus();focusHint();
  }
  function enqueueAuto(explicit=false){
    if(!auto||(!testOnly&&!validOrder())){if(auto)failAuto('訂單已修改或關閉，請先儲存');return;}
    const raw=el('dkAutoCode').value.trim();if(!raw){if(!autoBusy&&!queue.length&&(explicit||Date.now()-lastAccepted>800)){received('尚未收到條碼。');feedback('沒有收到掃描內容。請確認掃描槍連線及英文輸入法，再重掃。','warning');}return;}
    lastAccepted=Date.now();received('收到原始條碼：'+raw);

    const parsed=window.DKStoreScanCode?.parse(raw)||{kind:'plain',code:raw};
    const serial=parsed.serial||parsed.code||'';
    if(parsed.kind==='invalid'||! /^[!-~]{1,120}$/.test(serial)){if(testOnly){feedback('收到資料，但格式無法辨識為 S/N；請核對英文輸入法及標籤。','warning');el('dkAutoCode').value='';el('dkAutoCode').focus();return;}failAuto('無法辨識個別序號，請切換英文輸入法或核對原廠標籤');return;}
    if(testOnly){feedback('✓ 測試成功｜S/N：'+serial+(parsed.part?'｜P/N：'+parsed.part:'')+'｜未登記','success');tone(true);el('dkAutoCode').value='';el('dkAutoCode').focus();return;}
    if(queue.length>=20){failAuto('掃描過快，請等待上一筆完成');return;}
    queue.push(serial);el('dkAutoCode').value='';if(autoBusy)feedback('已收到 '+serial+'；等待前一筆核對（排隊 '+queue.length+' 筆）');drainAuto();
  }
  async function drainAuto(){
    if(autoBusy||!auto||!queue.length)return;
    autoBusy=true;const token=generation,id=order.id,serial=queue.shift();feedback('正在核對 '+serial+'… 等待後台確認。');
    try{
      if(!validOrder()){failAuto('請先儲存目前訂單');return;}
      const r=await window.stage7Rpc('backoffice_assembly_scan_with_exchange',{p_order_id:id,p_serial:serial});
      if(token!==generation)return;
      if(!r?.ok){failAuto(r?.error||'登記結果未確認，請重新核對');return;}
      const data=r.data||{};if(data.state)render(data.state);
      if(!auto)return;
      if(data.outcome==='replaced'){
        feedback('✓ '+data.previous_serial+' 已釋回庫存，改用 '+data.serial+'。請重新做整機測試。','success');
        tone(true);
      }
      else if(data.outcome==='bound'){const matched=data.state?.lines?.find(l=>l.line_key===data.line_key);feedback('✓ '+(matched?matched.name+'｜':'')+data.serial+' 已登記組裝','success');tone(true);}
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
  function printLabels(codes, workOrder) {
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
    if (workOrder) {
      doc.title = '組裝工作單 ' + workOrder.order_no;
      const title = doc.createElement('h1');
      title.textContent = 'DK Computer 組裝工作單';
      const reference = doc.createElement('p');
      reference.textContent = [workOrder.order_no, workOrder.customer_name].filter(Boolean).join('｜');
      doc.body.append(title, reference);
    }
    for(const svg of labels) { const div=doc.createElement('div'); div.className='label'; const heading=doc.createElement('strong'); heading.textContent='DK Computer'; div.append(heading,doc.createElement('br'),doc.importNode(svg,true)); doc.body.append(div); }
    if (workOrder) {
      const parts = doc.createElement('ol');
      for (const line of savedLines) {
        const part = doc.createElement('li');
        part.textContent = (line.name || line.spec || '未命名品項') + ' × ' + line.qty;
        parts.append(part);
      }
      doc.body.append(parts);
    }
    frame.contentWindow.onafterprint=()=>frame.remove();
    try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (_) { frame.remove(); message('列印視窗無法開啟，請檢查瀏覽器設定。'); }
  }
  el('dkScanPrintWorkOrder')?.addEventListener('click', () => {
    if (order?.id && canScan()) printLabels([order.order_no], order);
    else window.alert('請先儲存訂單，再列印組裝工作單。');
  });
  el('dkScanPrintOrder')?.addEventListener('click', () => { if(!order?.id) return message('請先儲存訂單。'); printLabels([order.order_no]); });
  el('dkScanGenerateSerial')?.addEventListener('click', () => {
    const field=el('poReceiveSerials'); if(!field || field.disabled) return;
    const serial='DK-'+Array.from(window.crypto.getRandomValues(new Uint8Array(10)), b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
    field.value+=(field.value.trim()?'\n':'')+serial;
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  el('dkScanPrintSerials')?.addEventListener('click', () => printLabels((el('poReceiveSerials')?.value || '').split(/[\r\n,，;；]+/).map(x=>x.trim()).filter(Boolean)));
  window.DKScanner = { printLabels, open(o, lines, options={}) {
    stopAuto();state=null;savedLines=lines||[];order = o; generation++;canScan=options.canScan||(()=>true);
    if(el('dkAutoScan')){el('dkAutoScan').hidden=!o?.id;el('dkAutoOrder').textContent=[o?.order_no,o?.customer_name].filter(Boolean).join('｜')||'組裝';el('dkAutoProgress').value=0;el('dkAutoProgressText').textContent='讀取組裝進度…';feedback('');received('');syncAuto();}
    el('dkScanCode').value = ''; el('dkScanNote').value = ''; el('dkScanResults').replaceChildren();
    el('dkScanLookup').value = ''; el('dkScanLookupResult').textContent = '';
    el('dkScanLine').replaceChildren();
    for(const line of lines || []) if(line.item_id) {
      const option = document.createElement('option'); option.value = line.line_key; option.textContent = line.name + ' × ' + line.qty; el('dkScanLine').append(option);
    }
    if(o?.id) run('read'); else message('請先儲存訂單，再重新開啟做掃碼核對。');
  } ,stopAuto };
  el('dkAutoStart')?.addEventListener('click',()=>startAuto());el('dkAutoTest')?.addEventListener('click',()=>startAuto(true));el('dkAutoRefocus')?.addEventListener('click',()=>{el('dkAutoCode').focus();focusHint();});el('dkAutoStop')?.addEventListener('click',()=>{const n=stopAuto();feedback('已暫停連續掃碼。'+(n?' 未送出的 '+n+' 筆請重掃。':'')+(autoBusy?' 上一筆仍在確認中。':''));});el('dkAutoSubmit')?.addEventListener('click',()=>{enqueueAuto(true);if(auto)el('dkAutoCode').focus();});const autoInput=el('dkAutoCode');
  autoInput?.addEventListener('focus',focusHint);autoInput?.addEventListener('blur',()=>queueMicrotask(focusHint));
  autoInput?.addEventListener('input',()=>{if(auto&&autoInput.value){received('收到文字：'+autoInput.value+'（等待 Enter／Tab；也可按上方按鈕）');}});
  autoInput?.addEventListener('keydown',e=>{if(!auto||e.shiftKey&&e.key==='Tab')return;if(e.key==='Enter'||e.key==='Tab'||e.code==='NumpadEnter'||e.keyCode===13||e.keyCode===9){if(e.isComposing||e.keyCode===229){feedback('目前是中文輸入法；請切換英文 ENG 後重掃。','warning');return;}if(e.key==='Tab'&&!autoInput.value.trim())return;e.preventDefault();e.stopPropagation();enqueueAuto();}});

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
