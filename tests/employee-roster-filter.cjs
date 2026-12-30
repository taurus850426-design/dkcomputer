const {test}=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),{JSDOM}=require("jsdom");
const root=path.join(__dirname,".."),source=fs.readFileSync(path.join(root,"attendance.js"),"utf8"),html=fs.readFileSync(path.join(root,"admin.html"),"utf8");
const rows={active:{name:"在職甲",status:"未排班"},working:{name:"在職乙",status:"上班中"},off:{name:"離職甲",status:"已離職"},disabled:{name:"停用甲",status:"帳號停用"}};
test("actual employee list defaults to active, and historical filters remain accessible",()=>{
 const dom=new JSDOM(html),document=dom.window.document,filter=document.getElementById("attPeopleStatusFilter");
 try{
  assert.equal(filter.value,"active");
  const start=source.indexOf("  function peopleRows()"),end=source.indexOf("  function renderPeopleOverview()",start);
  assert.ok(start>=0&&end>start);
  const literal=source.match(/let peopleStatusFilter = "([^"]+)";/)[1];
  const fn=new Function("profileMap","personName","employeeTodayStatus","employeeTodayShiftLabel","employeeTodayClock","pendingLeaveCount",`let peopleSearch="",peopleStatusFilter="${literal}";${source.slice(start,end)};return {list:peopleRows,filter:(st,q="")=>{peopleStatusFilter=st;peopleSearch=q;return peopleRows();}};`)(rows,id=>rows[id].name,id=>rows[id].status,()=>"—",()=>"—",()=>0);
  assert.deepEqual(new Set(fn.list().map(r=>r.uid)),new Set(["active","working"]));
  assert.equal(fn.filter("已離職")[0].uid,"off");
  assert.equal(fn.filter("帳號停用")[0].uid,"disabled");
  assert.equal(fn.filter("").length,4);
  assert.equal(fn.filter("上班中")[0].uid,"working");
  assert.equal(fn.filter("active","離職").length,0);
  assert.equal(fn.filter("","離職")[0].uid,"off");
  assert.equal(Object.keys(rows).length,4);
 }finally{dom.window.close();}
});
test("attendance permission and historical detail entry point unchanged; script cache refreshed",()=>{
 assert.match(source,/if \(!tbody \|\| !isAdmin\(\)\) return/);
 assert.match(source,/openEmployeeDetail\(btn.getAttribute\("data-id"\)\)/);
 assert.match(source,/backoffice_finalize_employee_offboarding/);
 assert.match(html,/attendance\.js\?v=20261230active1/);
 assert.match(html,/id="attEmpOverview"/);
});
