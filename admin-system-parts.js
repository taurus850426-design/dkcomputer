(function (root) {
  "use strict";

  const heading = "整機零件明細";
  const categories = ["處理器", "主機板", "記憶體", "顯示卡", "SSD", "硬碟", "電源供應器", "散熱", "水冷", "機殼", "其他"];

  function read(spec) {
    const [first, ...lines] = String(spec || "").split("\n");
    if (first !== heading || !lines.length) return [];
    const parts = [];
    for (const line of lines) {
      const match = /^([^｜]+)｜(.+) × ([1-9][0-9]?)$/.exec(line);
      if (!match || !categories.includes(match[1])) return [];
      parts.push({ category: match[1], name: match[2], qty: Number(match[3]) });
    }
    return parts;
  }

  function bind(document) {
    const field = document.getElementById("itemSystemParts");
    const list = document.getElementById("itemSystemPartsRows");
    const category = document.getElementById("itemCategory");
    if (!field || !list || !category) return;
    let assembly = false;

    function addRow(part = {}) {
      const row = document.createElement("div");
      row.className = "form-grid";
      const select = document.createElement("select");
      select.setAttribute("aria-label", "零件類別");
      for (const name of categories) select.add(new root.Option(name, name));
      select.value = part.category || categories[0];
      const model = document.createElement("input");
      model.placeholder = "品牌／完整型號";
      model.maxLength = 180;
      model.value = part.name || "";
      model.setAttribute("aria-label", "零件型號");
      const qty = document.createElement("input");
      qty.type = "number";
      qty.min = "1";
      qty.max = "99";
      qty.step = "1";
      qty.value = part.qty || 1;
      qty.setAttribute("aria-label", "零件數量");
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "btn btn-ghost btn-sm";
      remove.textContent = "移除";
      remove.addEventListener("click", () => row.remove());
      row.append(select, model, qty, remove);
      list.append(row);
      return model;
    }

    function updateVisibility() {
      field.hidden = assembly || category.value !== "整機";
    }
    category.addEventListener("change", updateVisibility);
    document.getElementById("itemSystemPartAdd")?.addEventListener("click", () => addRow().focus());

    return {
      open(item) {
        assembly = Boolean(item?.assembly_id);
        list.replaceChildren();
        for (const part of read(item?.spec)) addRow(part);
        updateVisibility();
      },
      encode() {
        if (field.hidden) return "";
        const lines = [];
        for (const row of list.children) {
          const [select, model, qty] = row.children;
          const name = model.value.trim();
          const count = Number(qty.value);
          if (!name) throw new Error("有一列整機零件未填型號，請填寫或移除該列。");
          if (!categories.includes(select.value) || !Number.isInteger(count) || count < 1 || count > 99) {
            throw new Error("請核對整機零件的類別與數量，數量須為 1–99 的整數。");
          }
          lines.push(select.value + "｜" + name + " × " + count);
        }
        return lines.length ? [heading, ...lines].join("\n") : "";
      }
    };
  }

  root.DKSystemParts = { read, bind };
})(window);
