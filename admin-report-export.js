/* DK Financial Report: read-only receivables and dependency-free XLSX export. */
(function (root) {
  "use strict";
  const validStatuses = new Set(["confirmed", "pending", "paid", "shipped", "completed"]);
  const finite = v => v !== null && v !== undefined && String(v).trim() !== "" && Number.isFinite(Number(v));
  const num = v => finite(v) ? Number(v) : 0;
  const cash = v => Math.round(num(v));
  const dateOf = o => String(o.date || o.created_at || "").slice(0, 10);
  const stateNames = {confirmed:"已確認", pending:"待處理", paid:"已付款", shipped:"已出貨", completed:"已完成", unpaid:"未收款", partial:"部分收款"};
  function receivables(orders, from, to, getDate = dateOf, paymentSummary) {
    const rows = [], review = [];
    const calc = paymentSummary || (o => {
      const due = Math.max(0, num(o.total_sale) + num(o.shipping_income) - num(o.discount));
      const received = num(o.received_amount);
      return { due, received, balance: Math.max(0, due - received) };
    });
    for (const o of Array.isArray(orders) ? orders : []) {
      if (!o || !validStatuses.has(String(o.status || "")) || o.deletedAt || o.deleted_at) continue;
      const date = getDate(o) || "", p = String(o.payment_status || "").trim();
      const s = calc(o), due = num(s.due), received = num(s.received), balance = Math.max(0, due - received);
      const inRange = !!date && date >= from && date <= to;
      const row = {orderNo:String(o.order_no || o.orderNo || ""), customer:String(o.customer_name || ""), date, status:stateNames[o.status] || o.status, paymentStatus:stateNames[p] || p || "未標示", due, received, receivedKnown: finite(o.received_amount) || p === "unpaid", balance, inRange};
      // Do not quietly turn incomplete legacy data into definite debt or count a deposit twice.
      const reason = !finite(o.total_sale) || [o.shipping_income,o.discount].some(v=>v != null && String(v).trim() !== "" && !finite(v))
        ? "應收金額欄位異常"
        : !finite(o.received_amount) && p !== "unpaid" ? "未填實收金額"
        : received < 0 ? "實收金額異常"
        : (p === "paid" || (!p && o.status === "paid")) && balance > 0 ? "標示已收款，但實收低於應收"
        : p === "partial" && !(received > 0 && balance > 0) ? "部分收款狀態與實收不符"
        : p === "unpaid" && received > 0 ? "標示未收款，但已有實收" : "";
      if (reason) { review.push({...row, reason}); continue; }
      if (balance > 0) rows.push(row);
    }
    rows.sort((a,b)=>b.balance-a.balance || a.orderNo.localeCompare(b.orderNo));
    const total = rows.reduce((n,r)=>n+r.balance,0);
    const periodRows = rows.filter(r=>r.inRange);
    return {rows, review, total:cash(total), count:rows.length, periodTotal:cash(periodRows.reduce((n,r)=>n+r.balance,0)), periodCount:periodRows.length};
  }

  // Generate a real Office Open XML workbook; all text cells use inline strings,
  // preventing customer names beginning = / + / @ from becoming formulas.
  const enc = new TextEncoder();
  const esc = x => String(x ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g,"").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&apos;");
  const column = n => { let s=""; for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s; return s; };
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const S = { regular:0, header:1, title:2, money:3, good:4, bad:5, percent:6, blue:7, label:8, warning:9, goodPercent:10, badPercent:11, count:12, muted:13 };
  const val=(v,s=0)=>({v,s});
  const profit=v=>val(num(v),num(v)<0?S.bad:S.good);
  const pct=v=>val(v,num(v)<0?S.badPercent:S.goodPercent);
  const mkSheet=(name, rows,widths,freeze=1,filter=false)=>({name,rows,widths,freeze,filter});
  function sheetXML(sheet) {
    const lastCol = column(Math.max(0, sheet.widths.length-1));
    const rows = sheet.rows.map((row,ri) => '<row r="'+(ri+1)+'">'+row.map((cell,ci)=>{
      const obj=cell&&typeof cell==="object"&&!Array.isArray(cell)?cell:val(cell);
      const ref=column(ci)+(ri+1), st=' s="'+(obj.s||0)+'"';
      if(typeof obj.v==="number"&&Number.isFinite(obj.v))return '<c r="'+ref+'"'+st+'><v>'+obj.v+'</v></c>';
      return '<c r="'+ref+'"'+st+' t="inlineStr"><is><t xml:space="preserve">'+esc(obj.v)+'</t></is></c>';
    }).join("")+"</row>").join("");
    const views='<sheetViews><sheetView workbookViewId="0" showGridLines="0">'+(sheet.freeze?'<pane ySplit="'+sheet.freeze+'" topLeftCell="A'+(sheet.freeze+1)+'" activePane="bottomLeft" state="frozen"/>':'')+'</sheetView></sheetViews>';
    const cols='<cols>'+sheet.widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join("")+'</cols>';
    return xml+'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:'+lastCol+Math.max(1,sheet.rows.length)+'"/>'+views+'<sheetFormatPr defaultRowHeight="19"/>'+cols+'<sheetData>'+rows+'</sheetData>'+(sheet.filter&&sheet.rows.length>1?'<autoFilter ref="A1:'+lastCol+sheet.rows.length+'"/>':'')+'</worksheet>';
  }
  function styleXML() {
    const fonts=[["FF263445",false,11],["FFFFFFFF",true,11],["FFFFFFFF",true,15],["FF087443",true,11],["FFB91C1C",true,11],["FF175AA8",true,11],["FF405467",true,11],["FF905B08",true,11],["FF718096",false,10]];
    const bg=["none","gray125","FF19334C","FF224D6C","FFE8F7EE","FFFDEBEC","FFE8F1FD","FFF1F5F9","FFFFF3D8"];
    const fontXML=fonts.map(([c,b,size])=>'<font>'+(b?'<b/>':'')+'<sz val="'+size+'"/><color rgb="'+c+'"/><name val="Microsoft JhengHei"/><family val="2"/></font>').join("");
    const fillXML=bg.map((c,i)=>i<2?'<fill><patternFill patternType="'+c+'"/></fill>':'<fill><patternFill patternType="solid"><fgColor rgb="'+c+'"/><bgColor indexed="64"/></patternFill></fill>').join("");
    const fmt=(f=0,fill=0,n=0)=>'<xf numFmtId="'+n+'" fontId="'+f+'" fillId="'+fill+'" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>';
    const xfs=[fmt(),fmt(1,2),fmt(2,3),fmt(0,0,164),fmt(3,4,164),fmt(4,5,164),fmt(0,0,165),fmt(5,6,164),fmt(6,7),fmt(7,8,164),fmt(3,4,165),fmt(4,5,165),fmt(0,0,1),fmt(8)];
    return xml+'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0;[Red](#,##0);0"/><numFmt numFmtId="165" formatCode="0.00%;[Red](0.00%);0.00%"/></numFmts><fonts count="'+fonts.length+'">'+fontXML+'</fonts><fills count="'+bg.length+'">'+fillXML+'</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="'+xfs.length+'">'+xfs.join("")+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  }
  const crcTable=new Uint32Array(256);
  for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcTable[n]=c>>>0;}
  function crc32(b){let c=0xffffffff;for(const v of b)c=crcTable[(c^v)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
  const u16=(n,x)=>{n.push(x&255,(x>>>8)&255);};
  const u32=(n,x)=>{n.push(x&255,(x>>>8)&255,(x>>>16)&255,(x>>>24)&255);};
  function zip(files){
    const chunks=[],central=[];let offset=0,clen=0;
    for(const [name,content] of files){const file=enc.encode(content),fn=enc.encode(name),crc=crc32(file),header=[],cd=[];
      u32(header,0x04034b50);u16(header,20);u16(header,0x0800);u16(header,0);u16(header,0);u16(header,33);u32(header,crc);u32(header,file.length);u32(header,file.length);u16(header,fn.length);u16(header,0);
      u32(cd,0x02014b50);u16(cd,20);u16(cd,20);u16(cd,0x0800);u16(cd,0);u16(cd,0);u16(cd,33);u32(cd,crc);u32(cd,file.length);u32(cd,file.length);u16(cd,fn.length);u16(cd,0);u16(cd,0);u16(cd,0);u16(cd,0);u32(cd,0);u32(cd,offset);
      chunks.push(Uint8Array.from(header),fn,file);central.push(Uint8Array.from(cd),fn);offset+=header.length+fn.length+file.length;clen+=cd.length+fn.length;
    }
    const end=[];u32(end,0x06054b50);u16(end,0);u16(end,0);u16(end,files.length);u16(end,files.length);u32(end,clen);u32(end,offset);u16(end,0);
    const out=new Uint8Array(offset+clen+end.length);let p=0;for(const b of [...chunks,...central,Uint8Array.from(end)]){out.set(b,p);p+=b.length;}return out;
  }
  function workbook(sheets) {
    const rel="http://schemas.openxmlformats.org/package/2006/relationships", docRel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const files=[
      ["[Content_Types].xml",xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'+sheets.map((s,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join("")+'</Types>'],
      ["_rels/.rels",xml+'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+docRel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
      ["xl/workbook.xml",xml+'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="'+docRel+'"><bookViews><workbookView activeTab="0"/></bookViews><sheets>'+sheets.map((s,i)=>'<sheet name="'+esc(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join("")+'</sheets></workbook>'],
      ["xl/_rels/workbook.xml.rels",xml+'<Relationships xmlns="'+rel+'">'+sheets.map((s,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+docRel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join("")+'<Relationship Id="rId'+(sheets.length+1)+'" Type="'+docRel+'/styles" Target="styles.xml"/></Relationships>'],
      ["xl/styles.xml",styleXML()],
      ...sheets.map((s,i)=>["xl/worksheets/sheet"+(i+1)+".xml",sheetXML(s)])
    ];return zip(files);
  }
  const headers = arr => arr.map(x=>val(x,S.header));
  function build(data){
    const x=data, ar=x.receivables, overview=[
      [val("DK 財務報表",S.title),val(x.label,S.title),val(x.range,S.title)],
      headers(["指標","數值","說明"]),
      [val("營業額",S.label),val(x.revenue,S.blue),"僅已完成訂單；售價＋運費−折扣"],
      [val("訂單毛利",S.label),profit(x.gross),"收入−訂單零件成本"],
      [val("整體毛利率",S.label),x.revenue>0?pct(x.gross/x.revenue):val("—",S.muted),"毛利÷營業額"],
      [val("訂單筆數",S.label),val(x.ordersCount,S.count),"報表查詢期間內已完成"],
      [val("營業支出",S.label),val(x.opex,S.money),x.opex===0?"請確認人事、水電等支出是否已完整記帳":"OPEX＋OTHER"],
      [val("進貨／COGS 支出",S.label),val(x.cogs,S.money),"不納入分潤扣除，避免重複扣成本"],
      [val("可分配淨利",S.label),profit(x.distributable),"沿用原報表結算／預估制度"],
      [val("全部待收款",S.label),val(ar.total,ar.total>0?S.bad:S.good),ar.count+" 筆有效訂單，跨月即時餘額"],
      [val("查詢區間待收款",S.label),val(ar.periodTotal,ar.periodTotal>0?S.bad:S.good),ar.periodCount+" 筆；依訂單營業日期分類，非歷史月底快照"],
      [val("收款資料待核對",S.label),val(ar.review.length,S.count),"不併入確定待收款；詳見應收款頁"],
      [val("結算狀態",S.label),x.settleStatus,x.settledAt||""],
      [val("目前庫存總成本",S.label),val(x.inventoryValue,S.money),"目前庫存成本，非查詢期間月底快照"],
      [val("入庫金額",S.label),x.inboundAmount===""?val("—",S.muted):val(x.inboundAmount,S.money),x.inboundNote],
      [val("入庫追蹤起始日",S.label),x.inboundStart||"—",""],
    ];
    const sales=[headers(["銷售類型","訂單數","營業額","毛利","平均客單"]),...x.salesRows.map(r=>[r.salesType,val(num(r.count),S.count),val(num(r.revenue),S.blue),profit(r.profit),val(num(r.avg),S.money)])];
    const detail=[headers(["訂單編號","客戶","售價","運費","折扣","成本","毛利","毛利率","狀態","日期","銷售類型","應收總額","累計實收","尚欠尾款","收款狀態"]),...x.orders.map(o=>{
      const due=Math.max(0,num(o.total_sale)+num(o.shipping_income)-num(o.discount)), received=finite(o.received_amount)?num(o.received_amount):null;
      const v=n=>finite(n)?val(num(n),S.money):val("—",S.muted);
      return [o.order_no,o.customer_name,v(o.total_sale),v(o.shipping_income),v(o.discount),v(o.cogs_total),profit(o.gross_profit),o.gross_margin!=null&&finite(o.gross_margin)?pct(num(o.gross_margin)):val("—",S.muted),stateNames[o.status]||o.status,o.reportDate,o.salesType,val(due,S.money),received==null?val("待核對",S.muted):val(received,S.money),received==null?val("待核對",S.muted):val(Math.max(0,due-received),due>received?S.bad:S.good),stateNames[o.payment_status]||o.payment_status||"未標示"];
    })];
    const arRows=[headers(["訂單編號","客戶","營業日期","訂單狀態","收款狀態","應收總額","累計實收","待收金額","查詢區間","核對說明"]),...ar.rows.map(r=>[r.orderNo,r.customer,r.date,r.status,r.paymentStatus,val(r.due,S.money),val(r.received,S.money),val(r.balance,S.bad),r.inRange?"是":"否",""]),...ar.review.map(r=>[r.orderNo,r.customer,r.date,r.status,r.paymentStatus,val(r.due,S.money),r.receivedKnown?val(r.received,S.money):val("—",S.muted),val(r.balance,S.warning),r.inRange?"是":"否",r.reason+"（未併入確定待收款）"])];
    return workbook([mkSheet("財務總覽",overview,[29,23,67],2),mkSheet("銷售類型",sales,[24,14,20,20,20],1,true),mkSheet("已完成訂單",detail,[25,26,15,13,13,15,15,13,15,15,20,16,16,16,16],1,true),mkSheet("應收款與核對",arRows,[25,28,16,15,16,17,17,17,13,48],1,true)]);
  }
  function download(data,filename){
    const blob=new Blob([build(data)],{type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"});
    const link=root.document.createElement("a"),url=URL.createObjectURL(blob);link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const api={receivables,build,download};if(typeof module!=="undefined"&&module.exports)module.exports=api;else root.DKFinanceReport=api;
})(typeof window!=="undefined"?window:globalThis);
