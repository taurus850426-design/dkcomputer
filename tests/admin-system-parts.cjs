const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { JSDOM } = require("jsdom");

test("whole system specifications round-trip into the editor and the quotation without extra stock or amounts", () => {
  const dom = new JSDOM(fs.readFileSync("admin.html", "utf8"), { runScripts: "outside-only" });
  try {
    const w = dom.window;
    const el = id => w.document.getElementById(id);
    w.eval(fs.readFileSync("admin-system-parts.js", "utf8"));
    const editor = w.DKSystemParts.bind(w.document);
    const category = el("itemCategory");
    category.add(new w.Option("整機", "整機"));
    category.add(new w.Option("其他", "其他"));
    category.value = "整機";
    editor.open(null);
    assert.equal(el("itemSystemParts").hidden, false);
    el("itemSystemPartAdd").click();
    const row = el("itemSystemPartsRows").firstElementChild;
    assert.throws(() => editor.encode(), /未填型號/);
    row.children[0].value = "顯示卡";
    row.children[1].value = "RTX 3070｜8GB";
    row.children[2].value = "2";
    const spec = editor.encode();
    editor.open({ spec });
    assert.equal(editor.encode(), spec);
    const lines = [{ name: "測試整機", spec, category: "整機", item_id: "system-1", qty: 1, unit_price: 30000, cost_unit: 22000 }];
    const source = fs.readFileSync("admin3.js", "utf8");
    const start = source.indexOf("    function collectQuoteDataFromForm()");
    const end = source.indexOf("    function quoteFilename", start);
    const collect = new Function("window", "document", "orderLineItems", "todayStr",
      source.slice(start, end) + "return collectQuoteDataFromForm();");
    el("orderTotalSale").value = "30000";
    el("orderDiscount").value = "1000";
    const quote = collect(w, w.document, lines, () => "2026-12-07");
    assert.equal(lines.length, 1);
    assert.equal(quote.linesSum, 30000);
    assert.equal(quote.originalTotal, 30000);
    assert.equal(quote.cashPrice, 29000);
    assert.deepEqual(quote.items, [
      { title: "測試整機", category: "整機", qty: 1, unit_price: 0 },
      { title: "RTX 3070｜8GB", category: "顯示卡", qty: 2, unit_price: 0 }
    ]);
    assert.ok(!JSON.stringify(quote).includes("22000"));
    category.value = "其他";
    category.dispatchEvent(new w.Event("change"));
    assert.equal(el("itemSystemParts").hidden, true);
    assert.equal(editor.encode(), "");
    assert.equal(w.DKSystemParts.read("舊庫存的自由文字").length, 0);
  } finally {
    dom.window.close();
  }
});
