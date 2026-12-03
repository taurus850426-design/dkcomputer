(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else {root.DKCategoryCost=api;api.bind(root);}
})(typeof window==='object'?window:globalThis,function(){
  'use strict';
  const categories=Object.freeze(['處理器','主機板','顯示卡','記憶體','SSD','硬碟','電源供應器','機殼','散熱','水冷','螢幕','鍵盤','滑鼠','耳機','周邊']);
  const aliases={'CPU':'處理器','GPU':'顯示卡','RAM':'記憶體','傳統硬碟':'硬碟','散熱器':'散熱','水冷散熱':'水冷','鍵盤滑鼠與周邊':'周邊','耳機麥克風':'耳機'};
  const cat=c=>aliases[String(c||'').trim()]||String(c||'').trim();
  const norm=v=>String(v||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const pos=n=>Number.isFinite(Number(n))&&Number(n)>0;
  const validRate=n=>n!==null&&n!==undefined&&String(n).trim()!==''&&Number.isFinite(Number(n))&&Number(n)>=0&&Number(n)<=50;
  const ratesFrom=rows=>Object.assign({},...(Array.isArray(rows)?rows:[]).filter(r=>categories.includes(r.category)&&validRate(r.margin_pct)).map(r=>({[r.category]:Number(r.margin_pct)})));
  const dayNumber=date=>Date.parse(String(date||'').slice(0,10)+'T00:00:00Z')/86400000;
  const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(new Date());
  const age=(date,now)=>dayNumber(now)-dayNumber(date);
  const recent=(q,now,days)=>!q.deletedAt&&!q.deleted_at&&age(q.date,now)>=0&&age(q.date,now)<days;
  const quoteNames=q=>[q.spec,[q.brand,q.spec].filter(Boolean).join(' ')].map(norm).filter(Boolean);
  const lineNames=l=>[l.name,l.spec,[l.name,l.spec].filter(Boolean).join(' ')].map(norm).filter(Boolean);
  const exact=(a,b)=>a.some(n=>b.includes(n));
  function statistics(quotes,category,now,days){
    // Use latest valid record per vendor/spec; suppress obvious outliers from recommendations.
    const latest=new Map();
    for(const q of quotes||[]){
      if(cat(q.category)!==category||!recent(q,now,days)||!pos(q.price)||!pos(q.marketPrice)||!norm(q.vendor)||!norm(q.spec))continue;
      const key=norm(q.vendor)+'\x00'+norm(q.spec);
      const old=latest.get(key);
      if(!old||String(q.date)>String(old.date)||String(q.date)===String(old.date)&&String(q.updatedAt||'')>String(old.updatedAt||''))latest.set(key,q);
    }
    const values=[...latest.values()].map(q=>100*(Number(q.marketPrice)-Number(q.price))/Number(q.marketPrice)).filter(n=>n>=-50&&n<=50).sort((a,b)=>a-b);
    const n=values.length,mid=n? (values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2:null;
    return {n,median:mid,excluded:latest.size-n,suggested:n>=5?Math.max(0,Math.round(mid*10)/10):null};
  }
  function catalogue(data,accepts,now=Date.now()){
    const timestamp=Date.parse(data?.updatedAt);
    if(data?.schemaVersion!==1||data.sourceUrl!=='https://www.coolpc.com.tw/evaluate.php'||!Number.isFinite(timestamp)||timestamp>now||now-timestamp>86400000||!Array.isArray(data.products)||!Array.isArray(data.categories)||!accepts)return [];
    const categories=new Map(data.categories.map(x=>[Number(x.id),cat(x.name)]));
    return data.products.filter(p=>pos(p.price)&&p.name&&accepts(p)).map(p=>({name:p.name,category:categories.get(Number(p.category)),price:Number(p.price),date:data.updatedAt}));
  }
  function resolve(line,{quotes=[],products=[],rates={},now=today(),allowEstimate=true}={}){
    const type=line.fulfillment_type||line.fulfillmentType||(line.item_id?'inventory':'service');
    const stored=Number(line.cost_unit);
    if(pos(stored)||(type==='service'&&line.manual_cost_unit!=null&&String(line.manual_cost_unit).trim()!==''&&Number(line.manual_cost_unit)===0&&stored===0))return {unit:stored,source:'actual',detail:'已登錄成本'};
    if(type!=='procurement'||!allowEstimate||line.procurement_cost_locked||line.procurement_received)return {unit:null,source:'unknown',detail:'成本待確認'};
    const category=cat(line.category),names=lineNames(line);
    if(!category||!names.length)return {unit:null,source:'unknown',detail:'規格或品類未確認'};
    const latest=new Map();
    for(const q of quotes){
      if(!recent(q,now,30)||cat(q.category)!==category||!pos(q.price)||!norm(q.vendor)||!exact(names,quoteNames(q)))continue;
      if(line.preferred_vendor&&norm(q.vendor)!==norm(line.preferred_vendor))continue;
      const key=norm(q.vendor),old=latest.get(key);
      if(!old||String(q.date)>String(old.date)||String(q.date)===String(old.date)&&String(q.updatedAt||'')>String(old.updatedAt||''))latest.set(key,q);
    }
    const ref=[...latest.values()].sort((a,b)=>Number(a.price)-Number(b.price))[0];
    if(ref)return {unit:Number(ref.price),source:'quote',detail:ref.vendor+'｜'+ref.date+'｜'+(ref.taxIncluded?'含稅':'稅額待確認')+'／'+(ref.shippingIncluded?'含運':'運費待確認')};
    if(!Object.hasOwn(rates,category)||!validRate(rates[category]))return {unit:null,source:'unknown',detail:'未設定品類比例'};
    const matches=products.filter(p=>p.category===category&&exact(names,[norm(p.name)])&&pos(p.price));
    const prices=[...new Set(matches.map(p=>p.price))];
    if(prices.length!==1)return {unit:null,source:'unknown',detail:'沒有可精準配對的24小時內行情'};
    return {unit:Math.round(prices[0]*(1-Number(rates[category])/100)),source:'estimate',detail:'原價屋 '+prices[0].toLocaleString('zh-TW')+' × '+(100-Number(rates[category]))+'%'};
  }
  function summarize(lines,options,formalCost,revenue){
    const rows=lines.map(line=>({line,...resolve(line,options),qty:Number(line.qty)}));
    const pricedRows=rows.filter(r=>r.unit!==null&&pos(r.qty));
    const unknown=rows.length-pricedRows.length;
    const knownSubtotal=pricedRows.length?pricedRows.reduce((sum,r)=>sum+r.unit*r.qty,0):null;
    const pending=rows.some(r=>r.source!=='actual');
    const actual=rows.reduce((sum,r)=>sum+(r.source==='actual'&&pos(r.qty)?r.unit*r.qty:0),0);
    const override=pending&&Math.abs(Number(formalCost)-actual)>.01;
    const total=!rows.length||unknown||override?null:pending?knownSubtotal:Number(formalCost);
    const profit=total===null?null:Number(revenue)-total;
    return {rows,unknown,knownSubtotal,pending,override,total,profit,margin:profit!==null&&revenue>0?profit/revenue*100:null};
  }
  function bind(w){
    const d=w.document,el=id=>d.getElementById(id);
    const admin=()=>w.stage7IsAdminRole?.()===true&&w.DK?.isAdminAuthed?.()===true;
    const quotes=()=>w.DKPurchaseBridge?.loadVendorQuotes?.()||[];
    let rates=null,rateLoad=null,rateTime=0,rateError='',catalogData=null,catalogLoad=null,catalogTime=0,last=null,settingsBusy=false,epoch=0;
    const money=x=>'NT$ '+Number(x).toLocaleString('zh-TW',{maximumFractionDigits:2});
    const settings=el('categoryCostSettings');
    function clear(){
      last=null;rates=null;rateTime=0;rateError='';epoch++;
      if(settings){settings.hidden=true;settings.open=false;el('categoryCostRows')?.replaceChildren();}
      el('orderCostSummary')?.replaceChildren();el('orderCostBreakdown')?.replaceChildren();
    }
    function redraw(){if(last&&admin()&&!el('orderForm')?.hidden)render(last.lines,last.formalCost,last.revenue,last.status);}
    function loadRates(force=false){
      if(!admin())return Promise.resolve(false);
      if(rateLoad)return rateLoad;
      if(!force&&Date.now()-rateTime<60000)return Promise.resolve(!!rates);
      const started=epoch;rateTime=Date.now();
      rateLoad=Promise.resolve().then(()=>w.stage7RestJson('category_estimated_cost_settings?select=category,margin_pct')).then(r=>{
        if(started!==epoch||!admin())return false;
        if(!r?.ok||!Array.isArray(r.data)){rates=null;rateError='無法讀取雲端比例；暫不進行分類預估。';return false;}
        rates=ratesFrom(r.data);rateError='';return true;
      }).catch(()=>{if(started===epoch){rates=null;rateError='無法讀取雲端比例；暫不進行分類預估。';}return false;}).finally(()=>{rateLoad=null;redraw();});
      return rateLoad;
    }
    function loadCatalogue(){
      if(catalogLoad||Date.now()-catalogTime<60000)return;
      catalogTime=Date.now();
      catalogLoad=w.fetch('./data/builder-catalog.json',{cache:'no-cache'}).then(r=>{if(!r.ok)throw Error('catalogue');return r.json();}).then(data=>{catalogData=data;}).catch(()=>{catalogData=null;}).finally(()=>{catalogLoad=null;redraw();});
    }
    function render(lines,formalCost,revenue,status){
      if(!admin()){clear();return false;}
      if(settings)settings.hidden=false;
      last={lines,formalCost,revenue,status};
      const closed=['lost','cancelled','completed','refunded'].includes(status);
      const pending=lines.some(l=>(l.fulfillment_type||l.fulfillmentType)==='procurement'&&!pos(l.cost_unit));
      if(pending&&!closed){loadRates();loadCatalogue();}
      const result=summarize(lines,{quotes:quotes(),products:catalogue(catalogData,w.DKCatalogPricePolicy?.accepts),rates:rates||{},allowEstimate:!closed},formalCost,revenue);
      const summary=el('orderCostSummary'),display=el('orderGrossProfitDisplay'),body=el('orderCostBreakdown');
      if(!summary||!display||!body)return false;
      const title=result.pending?'預估毛利':'訂單毛利';
      const shown=result.profit===null?(lines.length?'成本待確認':'—'):title+' '+money(result.profit);
      summary.textContent=shown;
      summary.className='order-cost-summary '+(result.profit!==null&&result.profit<0?'muted':'');
      display.textContent=result.profit===null?(result.override?'整單成本與明細不同，請核對成本；不重複預估。':lines.length?'有 '+result.unknown+' 項成本尚未確認，暫不顯示毛利。':'加入品項後顯示毛利。'):
        shown+' ／ 毛利率 '+(result.margin===null?'—':result.margin.toFixed(1)+'%')+' ／ '+(result.pending?'預估總成本 ':'整單成本 ')+money(result.total);
      body.replaceChildren();
      if(lines.length){
        const table=d.createElement('table');table.className='table table-compact';
        const head=table.createTHead().insertRow();
        ['品項','單位成本','來源'].forEach(label=>{const th=d.createElement('th');th.textContent=label;head.append(th);});
        const tbody=table.createTBody();
        for(const row of result.rows){
          const tr=tbody.insertRow();tr.insertCell().textContent=(row.line.name||row.line.spec||'未命名')+' × '+row.qty;
          tr.insertCell().textContent=row.unit===null?'—':money(row.unit);
          const cell=tr.insertCell(),badge=d.createElement('span');badge.className='badge '+({actual:'ok',quote:'',estimate:'warn',unknown:'warn'}[row.source]);badge.textContent={actual:'實際成本',quote:'參考報價',estimate:'預估成本',unknown:'待確認'}[row.source];cell.append(badge);
          const detail=d.createElement('div');detail.className='muted small';detail.textContent=row.detail;cell.append(detail);
        }
        const footer=table.createTFoot().insertRow();
        const label=d.createElement('th');
        label.scope='row';
        label.textContent=result.total===null?'目前可計算成本小計':result.pending?'預估成本總額':'整單成本總額';
        footer.append(label);
        const amount=footer.insertCell(),strong=d.createElement('strong');
        const cost=result.total??result.knownSubtotal;
        strong.textContent=cost===null?'—':money(cost);
        amount.append(strong);
        const statusCell=footer.insertCell();
        const statusNotes=[];
        if(result.unknown)statusNotes.push(result.unknown+' 項待確認，未計入');
        if(result.override)statusNotes.push('整單成本與明細待核對');
        statusCell.textContent=statusNotes.join('｜');
        const wrap=d.createElement('div');wrap.className='table-wrap';wrap.append(table);body.append(wrap);
      }
      if(result.pending){
        const note=d.createElement('p');note.className='form-hint';note.textContent='預估僅供報價參考，不寫入正式成本或財務報表；稅費、運費及保固等費用仍需核對。'+(rateError?' '+rateError:'');body.append(note);
      }
      return true;
    }
    async function showSettings(){
      if(!admin()||!settings?.open)return;
      const status=el('categoryCostStatus'),save=el('categoryCostSave'),tbody=el('categoryCostRows');
      save.disabled=true;status.textContent='讀取設定中…';
      const ok=await loadRates(true);
      if(!admin()||!settings.open)return;
      tbody.replaceChildren();
      if(!ok){status.textContent=rateError||'設定讀取失敗，重新展開可重試。';return;}
      const all=quotes(),now=today();
      for(const category of categories){
        const tr=tbody.insertRow();tr.insertCell().textContent=category;
        const cell=tr.insertCell(),input=d.createElement('input');input.type='number';input.min='0';input.max='50';input.step='.1';input.value=String(rates[category]??'');input.dataset.category=category;input.setAttribute('aria-label',category+' 預估毛利率 (%)');cell.append(input);
        const stats=[30,90].map(days=>statistics(all,category,now,days));
        stats.forEach(s=>tr.insertCell().textContent=s.median===null?'—':s.median.toFixed(1)+'%（'+s.n+' 筆）');
        const suggestion=stats[0].suggested??stats[1].suggested;
        tr.insertCell().textContent=suggestion===null?'樣本不足':suggestion+'%';
      }
      status.textContent='目前採用比例可調整；建議採近30天（不足5筆改用90天）中位數，排除絕對值逾50%的異常值。';save.disabled=false;
    }
    async function saveSettings(){
      if(!admin()||!rates||settingsBusy)return;
      const button=el('categoryCostSave'),status=el('categoryCostStatus');
      const changes=[];
      for(const input of el('categoryCostRows').querySelectorAll('input[data-category]')){
        const category=input.dataset.category;
        if(!categories.includes(category)||!validRate(input.value)){status.textContent='請輸入 0–50% 的有效比例。';return;}
        if(Number(input.value)!==rates[category])changes.push({category,margin_pct:Number(input.value)});
      }
      if(!changes.length){status.textContent='比例沒有變更。';return;}
      settingsBusy=true;button.disabled=true;
      try{
        const r=await w.stage7RestJson('category_estimated_cost_settings?on_conflict=category',{method:'POST',body:changes,prefer:'resolution=merge-duplicates,return=representation'});
        if(!admin())return;
        if(!r?.ok){status.textContent='儲存失敗或結果待確認，請重新展開設定核對。';rates=null;rateTime=0;return;}
        await showSettings();if(rates)status.textContent='已儲存雲端設定。';
      }catch(_){status.textContent='儲存結果待確認，請重新展開設定核對。';rates=null;rateTime=0;}
      finally{settingsBusy=false;if(admin()&&rates)button.disabled=false;redraw();}
    }
    if(settings){
      settings.addEventListener('toggle',()=>{if(settings.open)showSettings();});
      el('categoryCostSave').addEventListener('click',saveSettings);
      const update=()=>{if(admin())settings.hidden=false;else clear();};
      new w.MutationObserver(update).observe(d.body,{attributes:true,attributeFilter:['class']});
      w.addEventListener('dk:vendor-quotes-updated',()=>{update();redraw();});
      w.addEventListener('dk:v2-tab-changed',update);
      update();
    }
    api.render=render;
  }
  const api={categories,cat,validRate,ratesFrom,statistics,catalogue,resolve,summarize,bind};
  return api;
});
