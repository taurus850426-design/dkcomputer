const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {JSDOM} = require('jsdom');
const source = fs.readFileSync('admin3.js', 'utf8');
const slice = (start,end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const line = (category,name,price,qty=1) => ({category,name,qty,unit_price:price,quote_unit_price:price,cost_unit:price/2,line_key:name,fulfillment_type:'procurement'});
function setup(lines) {
  const dom = new JSDOM(fs.readFileSync('admin.html','utf8'), {runScripts:'outside-only'});
  const w = dom.window, d=w.document;
  w.eval(fs.readFileSync('admin-system-parts.js','utf8'));
  const tbody=d.getElementById('orderLineTbody');
  const draws=[];
  const ctx=new Proxy({measureText:s=>({width:[...String(s)].length*17}),fillText:(text,x,y)=>draws.push({text:String(text),x,y}),createLinearGradient:()=>({addColorStop(){}})},{get:(obj,key)=>key in obj?obj[key]:()=>{}});
  const create = d.createElement.bind(d);
  d.createElement = tag => tag==='canvas'?{getContext:()=>ctx}:create(tag);
  const context=vm.createContext({window:w,document:d,orderLineItems:lines,orderLineTbody:tbody,
    DK:{findItemById:id=>id==='legacy-CPU'?{category:'處理器'}:null},editingV2OrderId:null,
    canPerm:()=>true,v2Esc:String,v2FmtNum:String,Option:w.Option,editingManualOrderLineIndex:-1,
    fillV2CategoryOptions(){},configureManualCost(){},updateOrderTotalsFromLines(){},todayStr:()=> '2026-12-31'});
  vm.runInContext(slice('    function renderOrderLineTbody()', '    function updateOrderTotalsFromLines()')+'\n'+slice('    function fmtQuoteMoney(', '    async function buildQuoteCanvas()'),context);
  return {dom,w,d,context,tbody,draws,render:()=>context.renderOrderLineTbody(),quote:()=>context.collectQuoteDataFromForm(),rows:()=>[...tbody.rows]};
}
test('remove CPU then append replacement: order table and actual canvas move it to top without shifting saved indices',()=>{
  const original=[line('主機板','MB',2500),line('顯示卡','GPU',7990),line('SSD','SSD',3199),line('散熱','Cooler',1250),line('電源供應器','PSU',2490),line('機殼','Case',1590),line('記憶體','RAM',8399),line('處理器','OLD CPU',6500)];
  const s=setup(original);
  try {
    s.render();
    assert.match(s.rows()[0].textContent,/OLD CPU/);
    assert.equal(s.rows()[0].querySelector('.order-line-remove').dataset.i,'7');
    s.rows()[0].querySelector('.order-line-remove').click();
    assert.equal(s.context.orderLineItems.some(x=>x.line_key==='OLD CPU'),false);
    s.context.orderLineItems.push(line('處理器','NEW CPU',7500));
    s.render();
    assert.match(s.rows()[0].textContent,/NEW CPU/);
    assert.equal(s.context.orderLineItems.at(-1).line_key,'NEW CPU');
    assert.equal(s.rows()[0].querySelector('[data-order-funding]').dataset.orderFunding,'7');
    s.rows()[0].querySelector('.order-line-edit-manual').click();
    assert.equal(s.context.editingManualOrderLineIndex,7);
    assert.equal(s.d.getElementById('orderManualName').value,'NEW CPU');
    s.d.getElementById('orderTotalSale').value='34918';
    const q=s.quote();
    assert.deepEqual(Array.from(q.items,x=>x.title),['NEW CPU','MB','RAM','SSD','GPU','Cooler','PSU','Case']);
    assert.equal(q.linesSum,34918);
    assert.equal(q.cashPrice,34918);
    s.context.drawQuoteCanvas(q,true);
    assert.ok(s.draws.find(x=>x.text==='NEW CPU').y<s.draws.find(x=>x.text==='MB').y);
    // Removing the visual second row removes MB rather than the second stored line (GPU).
    s.rows()[1].querySelector('.order-line-remove').click();
    assert.equal(s.context.orderLineItems.some(x=>x.line_key==='MB'),false);
    assert.equal(s.context.orderLineItems.some(x=>x.line_key==='GPU'),true);
  } finally{s.dom.window.close();}
});
test('same-category stability, old aliases, unknown categories and stock fallback preserve every line and price',()=>{
  const lines=[line('自訂','custom',11),line('ram','RAM A',200,2),line('記憶體','RAM B',100),line('','legacy CPU',500),line('CPU','CPU2',700),line('服務／其他','service',1500)];
  lines[3].item_id='legacy-CPU';
  const s=setup(lines);
  try {
    const before=JSON.stringify(lines);
    const q=s.quote();
    assert.deepEqual(Array.from(q.items,x=>x.title),['legacy CPU','CPU2','RAM A','RAM B','service','custom']);
    assert.equal(q.linesSum,3211);
    assert.equal(JSON.stringify(lines),before);
    assert.equal(q.items.find(x=>x.title==='RAM A').qty,2);
    assert.equal(q.items.find(x=>x.title==='RAM A').unit_price,200);
  } finally{s.dom.window.close();}
});
test('expanded complete systems remain grouped, sorted internally, with no extra price or quantity',()=>{
  const systems=[line('整機','System A',10000,2),line('處理器','Separate CPU',1500),line('整機','System B',20000)];
  systems[0].spec='整機零件明細\n顯示卡｜GPU A × 1\n處理器｜CPU A × 1\n記憶體｜RAM A × 2';
  systems[2].spec='整機零件明細\n主機板｜MB B × 1\n處理器｜CPU B × 1';
  const s=setup(systems);
  s.d.getElementById("orderTotalSale").value="41500";
  try {
    const q=s.quote();
    assert.deepEqual(Array.from(q.items,x=>x.title),['Separate CPU','System A','CPU A','RAM A','GPU A','System B','CPU B','MB B']);
    assert.equal(q.items.find(x=>x.title==='RAM A').qty,4);
    assert.equal(q.items.find(x=>x.title==='System A').unit_price,0);
    assert.equal(q.linesSum,41500);
    assert.equal(q.cashPrice,41500);
  } finally{s.dom.window.close();}
});
