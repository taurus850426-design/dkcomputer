const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {receivables,build}=require("../admin-report-export.js");
const payment=require("../admin-order-payment.js");
const from="2026-12-01",to="2026-12-31";
const base={order_no:"ORD-SAMPLE",customer_name:"客戶",status:"confirmed",date:"2026-12-02",total_sale:1000,shipping_income:100,discount:100,received_amount:0,payment_status:"unpaid"};
test("receivables include valid orders across months and never double-count deposits",()=>{
 const data=[
  base,{...base,order_no:"partial",status:"completed",received_amount:300,deposit_amount:300,payment_status:"partial"},
  {...base,order_no:"prior",date:"2026-11-22",status:"pending",received_amount:500,payment_status:"partial"},
  {...base,order_no:"paid",received_amount:1000,payment_status:"paid"},
  {...base,order_no:"overpaid",received_amount:1100,payment_status:"paid"},
  ...["lost","cancelled","refunded","negotiating"].map(status=>({...base,status})),
  {...base,deleted_at:"2026-12-03"},
 ];
 const r=receivables(data,from,to,undefined,payment.summary);
 assert.equal(r.total,2200);assert.equal(r.periodTotal,1700);assert.equal(r.count,3);assert.equal(r.periodCount,2);assert.equal(r.review.length,0);
 assert.deepEqual(r.rows.map(x=>x.balance),[1000,700,500]);
});
test("uncertain legacy payment records separated, not counted as known debt",()=>{
 const data=[{...base,payment_status:"paid",received_amount:0},{...base,payment_status:"partial",received_amount:null},{...base,payment_status:"unpaid",received_amount:200},{...base,received_amount:-10},{...base,total_sale:null},{...base,received_amount:null,payment_status:"unpaid"}];
 const r=receivables(data,from,to);
 assert.equal(r.total,1000);assert.equal(r.review.length,5);assert.equal(r.review.find(x=>x.reason==="未填實收金額").receivedKnown,false);
});
test("XLSX contains four formatted sheets, numeric cells and non-executable literal customer strings",()=>{
 const r=receivables([base],from,to);
 const buf=Buffer.from(build({label:"本月",range:from+" ~ "+to,revenue:1000,gross:-100,ordersCount:1,opex:0,cogs:200,distributable:-100,settleStatus:"預估",settledAt:"",inventoryValue:3000,inboundAmount:0,inboundStart:"",inboundNote:"追蹤",receivables:r,salesRows:[{salesType:"整機",count:1,revenue:1000,profit:-100,avg:1000}],orders:[{...base,customer_name:"=1+2 & <test>",gross_profit:-100,gross_margin:-0.1,cogs_total:1100,reportDate:base.date,salesType:"整機"}]}));
 assert.equal(buf.readUInt32LE(0),0x04034b50);const files={};for(let pos=0;buf.readUInt32LE(pos)===0x04034b50;){const size=buf.readUInt32LE(pos+18),len=buf.readUInt16LE(pos+26),extra=buf.readUInt16LE(pos+28),start=pos+30+len+extra;files[buf.subarray(pos+30,pos+30+len).toString()]=buf.subarray(start,start+size).toString();pos=start+size;}
 assert.match(files["xl/workbook.xml"],/財務總覽.*銷售類型.*已完成訂單.*應收款與核對/);
 assert.match(files["xl/styles.xml"],/numFmtId="164".*FDEBEC/);
 assert.match(files["xl/worksheets/sheet1.xml"],/<c r="B4" s="5"><v>-100<\/v>/);
 assert.match(files["xl/worksheets/sheet3.xml"],/t="inlineStr"><is><t xml:space="preserve">=1\+2 &amp; &lt;test&gt;/);
 assert.doesNotMatch(files["xl/worksheets/sheet3.xml"],/<f>/);
 assert.match(files["xl/worksheets/sheet4.xml"],/尚欠尾款|待收金額/);
});
test("actual admin entry point has both export options and receivables rendering",()=>{
 const html=fs.readFileSync(path.join(__dirname,"../admin.html"),"utf8"),js=fs.readFileSync(path.join(__dirname,"../admin3.js"),"utf8");
 assert.match(html,/id="btnExportReport"/);assert.match(html,/id="btnExportReportExcel"/);
 assert.ok(html.indexOf("admin-report-export.js")<html.indexOf("admin3.js"));
 assert.match(js,/btnExportReportExcel"\)\?\.addEventListener\("click", \(\) => exportReportCSV\("xlsx"\)\)/);
 assert.match(js,/renderReportReceivables\(params\);/);
});
test("report page renders totals and Excel button exports the same live order snapshot", async()=>{
 const {JSDOM}=require("jsdom");
 const html=fs.readFileSync(path.join(__dirname,"../admin.html"),"utf8"),source=fs.readFileSync(path.join(__dirname,"../admin3.js"),"utf8");
 const dom=new JSDOM(html,{runScripts:"outside-only"}),document=dom.window.document;
 try{
  const data=[base,{...base,order_no:"old",date:"2026-10-01",status:"completed",received_amount:400,payment_status:"partial"},{...base,order_no:"quote",status:"negotiating"}];
  const params={period:"month",periodMonth:from,fromStr:from,toStr:to,label:"本月"};
  const live={ordersCount:1,revenueTotal:1000,ordersProfit:-100,operatingExpenseTotal:50,cogsExpenseTotal:0,distributableProfit:-150,inventoryValue:2000};
  let captured=null,filename=null,downloadCount=0;
  const DK={getOrders:()=>data,getOrdersInDateRange:()=>[{...base,status:"completed"}],enrichOrder:o=>({...o,gross_profit:-100,gross_margin:-0.1,cogs_total:1100}),reportSummaryByDateRange:()=>live,reportSalesTypeStats:()=>({rows:[{salesType:"整機",count:1,revenue:1000,profit:-100,avg:1000}]}),orderSalesTypeLabel:()=>"整機"};
  const window={DKFinanceReport:{receivables,download:(x,f)=>{captured=x;filename=f;downloadCount++;}},DKOrderPayment:payment};
  const ctx={document,window,DK,getReportQueryParams:()=>params,loadReportProfit:async()=>({revenue:1000,grossProfit:-100,operatingExpense:50,distributable:-150,cogsExpense:0,inventoryValue:2000,alreadySettled:false}),numProfit:v=>Number(v)||0,v2FmtNum:v=>Number(v).toLocaleString("zh-TW"),v2Esc:v=>String(v).replaceAll("&","&amp;").replaceAll("<","&lt;"),requirePerm:()=>true,canPerm:()=>true,getOrderDateStr:o=>o.date,alert:()=>assert.fail("unexpected alert"),console};
  const report=source.slice(source.indexOf("    function kpiCard("),source.indexOf("    async function renderV2Reports()"));
  const exportCode=source.slice(source.indexOf("    function csvCell("),source.indexOf('    document.getElementById("itemsPagination")'));
  const fn=new Function(...Object.keys(ctx),report+exportCode+"\nreturn {renderReportReceivables,exportReportCSV};")(...Object.values(ctx));
  fn.renderReportReceivables(params);
  assert.match(document.getElementById("reportReceivablesKpi").textContent,/NT\$ 1,600/);
  assert.match(document.getElementById("reportReceivablesKpi").textContent,/NT\$ 1,000/);
  assert.match(document.getElementById("reportReceivablesDetail").textContent,/old/);
  assert.doesNotMatch(document.getElementById("reportReceivablesDetail").textContent,/quote/);
  document.getElementById("btnExportReportExcel").click();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(downloadCount,1);assert.equal(captured.receivables.total,1600);assert.equal(captured.receivables.periodTotal,1000);assert.equal(captured.gross,-100);assert.equal(captured.orders.length,1);assert.match(filename,/\.xlsx$/);
  assert.equal(Buffer.from(build(captured)).readUInt32LE(0),0x04034b50);
 }finally{dom.window.close();}
});
