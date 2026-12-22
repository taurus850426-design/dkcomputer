/* purchase-orders.js - 採購／叫貨單 1.0（僅後台；與廠商報價共用資料） */
(function () {
  "use strict";

  const PO_KEY = "dk_purchase_orders_v1";
  const STATUS_LABEL = {
    draft: "編輯中",
    ordered: "已叫貨",
    partial: "部分到貨",
    received: "已到貨",
    cancelled: "已取消",
  };
  const QUOTE_PAGE_SIZE = 10;
  const ALLOWED_TRANSITIONS = {
    draft: ["draft", "ordered", "cancelled"],
    ordered: ["ordered", "partial", "received", "cancelled"],
    partial: ["partial", "received"],
    received: ["received"],
    cancelled: ["cancelled"],
  };

  let currentOrder = null;
  let purchaseUnsyncedId = null;
  let purchaseSavePromise = null;
  let quoteDraftBaseline = null;
  let replacementDraft = null;
  function quoteDraftSnapshot() {
    return ["poQuoteVendor", "poQuoteDate", "poQuoteCategory", "poQuoteSpec", "poQuotePrice", "poQuoteMarketPrice", "poQuoteTaxIncluded", "poQuoteShippingIncluded", "poQuoteWarranty", "poQuoteInStock", "poQuoteNote"].map(id => {
      const field = el(id); return field?.type === "checkbox" ? field.checked : field?.value || "";
    });
  }
  function pendingQuoteDraft() {
    return !el("poQuoteModal")?.hidden && quoteDraftBaseline !== null && JSON.stringify(quoteDraftSnapshot()) !== quoteDraftBaseline;
  }
  function pendingPurchaseItem() {
    return !el("poManualBox")?.hidden && !!String(el("poRequestText")?.value || "").trim();
  }
  function purchaseDraft(order, fromEditor) {
    if (!order) return null;
    return {
      id: order.id, orderNo: order.orderNo, items: order.items,
      status: fromEditor ? el("poStatus")?.value || order.status : order.status,
      supplierOrderDate: fromEditor ? el("poSupplierOrderDate")?.value || "" : order.supplierOrderDate || "",
      expectedDate: fromEditor ? el("poExpectedDate")?.value || "" : order.expectedDate || "",
      note: fromEditor ? el("poNote")?.value || "" : order.note || "",
      manual: fromEditor && pendingPurchaseItem() ? ["poRequestText", "poItemCategory", "poItemQty", "poManualVendor", "poItemNote"].map(id => el(id)?.value || "") : null,
      quote: fromEditor && pendingQuoteDraft() ? quoteDraftSnapshot() : null
    };
  }
  const purchaseGuard = window.DKUnsaved?.register("purchase", {
    label: "叫貨單", root: el("poEditorView"),
    read: () => purchaseDraft(currentOrder, true),
    pending: () => (!!currentOrder && purchaseUnsyncedId === currentOrder.id) || !!window.DKPurchaseShortage?.pending() || !!replacementDraft?.name,
    busy: () => purchaseOperationBusy || !!purchaseSavePromise,
    save: () => { if(window.DKPurchaseShortage?.pending() || replacementDraft) { showMsg("請先儲存或關閉品項處理視窗。",5000); return false; } return purchaseSavePromise || persistCurrent(); },
    discard: () => { closeQuoteModal(); window.DKPurchaseShortage?.close(true); if (replacementDraft) el("poReplaceDialog").close(); currentOrder = null; purchaseGuard?.reset(); setListVisible(true); renderList(); }
  });
  let purchaseOperationBusy = false;
  let bulkReceiveSnapshot = null;
  let guidedReceipt = null;
  let editingItemId = null;
  let searchTimer = null;
  let lastSearchRows = [];
  let quotePage = 1;
  let lastAddedItemId = null;
  let expandedOrderId = null;
  let quoteModalItemId = null;
  let receiveModalItemId = null;
  let receiveModalMode = "receive";
  let poPreviewTimer = null;

  function bridge() {
    return window.DKPurchaseBridge || {};
  }

  function esc(s) {
    try {
      if (bridge().esc) return bridge().esc(s);
    } catch (_) {}
    const d = document.createElement("div");
    d.textContent = s == null ? "" : String(s);
    return d.innerHTML;
  }

  function safeParse(raw, fallback) {
    try {
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function uid(prefix) {
    return String(prefix || "id") + "_" + Date.now().toString(16) + "_" + Math.random().toString(16).slice(2, 8);
  }

  function todayYMD() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function ymdCompact(d) {
    const x = d instanceof Date ? d : new Date();
    return (
      x.getFullYear() +
      String(x.getMonth() + 1).padStart(2, "0") +
      String(x.getDate()).padStart(2, "0")
    );
  }

  function toNum(v) {
    if (v === "" || v == null) return null;
    const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
    return Number.isFinite(n) ? n : null;
  }

  function fmtNT(n) {
    const x = toNum(n);
    if (x == null) return "—";
    return "NT$" + Math.round(x).toLocaleString("zh-TW");
  }

  function fmtDate(s) {
    const t = String(s || "").trim();
    if (!t) return "—";
    return t.slice(0, 10).replace(/-/g, "/");
  }

  function daysAgo(dateStr) {
    const t = String(dateStr || "").trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
    const d = new Date(t + "T00:00:00");
    if (Number.isNaN(d.getTime())) return null;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.floor((today - d) / 86400000);
    return diff >= 0 ? diff : 0;
  }

  function ageLabel(days) {
    if (days == null) return { text: "日期未知", tone: "tag" };
    if (days === 0) return { text: "今日", tone: "ok" };
    if (days <= 7) return { text: days + " 天前 · 近期", tone: "ok" };
    if (days <= 30) return { text: days + " 天前 · 注意", tone: "warn" };
    return { text: days + " 天前 · 過期參考", tone: "danger" };
  }

  function showMsg(text, ms) {
    const el = document.getElementById("poMsg");
    if (!el) return;
    const t = String(text || "").trim();
    if (!t) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = t;
    if (ms) setTimeout(function () { if (el.textContent === t) showMsg(""); }, ms);
  }

  function loadOrders() {
    let list = [];
    if (window.DK && typeof window.DK.loadPurchaseOrdersRaw === "function") {
      list = window.DK.loadPurchaseOrdersRaw(false);
    } else {
      const raw = safeParse(localStorage.getItem(PO_KEY), null);
      list = Array.isArray(raw) ? raw : [];
      list = list.filter(function (o) { return !poIsDeleted(o); });
    }
    return list.map(normalizeOrder).filter(Boolean);
  }

  function loadOrdersAll() {
    if (window.DK && typeof window.DK.loadPurchaseOrdersRaw === "function") {
      return window.DK.loadPurchaseOrdersRaw(true).map(normalizeOrder).filter(Boolean);
    }
    const raw = safeParse(localStorage.getItem(PO_KEY), null);
    return (Array.isArray(raw) ? raw : []).map(normalizeOrder).filter(Boolean);
  }

  function poIsDeleted(o) {
    if (window.DK && typeof window.DK.vpIsDeleted === "function") return window.DK.vpIsDeleted(o);
    const d = o && (o.deletedAt != null ? o.deletedAt : o.deleted_at);
    return d != null && String(d).trim() !== "";
  }

  function saveOrders(list) {
    try {
      const active = Array.isArray(list) ? list.map(normalizeOrder).filter(Boolean) : [];
      const tombstones = loadOrdersAll().filter(function (o) { return poIsDeleted(o); });
      const activeIds = {};
      active.forEach(function (o) { activeIds[String(o.id)] = true; });
      const merged = tombstones.filter(function (t) { return !activeIds[String(t.id)]; }).concat(active);
      if (window.DK && typeof window.DK.savePurchaseOrdersRaw === "function") {
        window.DK.savePurchaseOrdersRaw(merged, { skipEvent: true, source: "local" });
      } else {
        localStorage.setItem(PO_KEY, JSON.stringify(merged));
      }
      return true;
    } catch (e) {
      showMsg("儲存失敗：" + String(e && e.message ? e.message : e));
      return false;
    }
  }

  function syncPurchaseOrderToCloud(order, okMsg) {
    if (!order || !window.DK || typeof window.DK.upsertPurchaseOrderToSupabase !== "function") return Promise.resolve({ ok: false });
    if (window.DK.isVpApplyingCloud && window.DK.isVpApplyingCloud()) return Promise.resolve({ ok: false });
    const dispatchedAt = order.updatedAt;
    const dispatchedDraft = JSON.stringify(purchaseDraft(order, false));
    return Promise.resolve().then(() => window.DK.upsertPurchaseOrderToSupabase(order)).then(function (res) {
      if (res?.ok && currentOrder?.id === order.id && currentOrder.updatedAt === dispatchedAt) {
        if (JSON.stringify(purchaseDraft(currentOrder, false)) === dispatchedDraft) currentOrder = normalizeOrder(order);
        purchaseGuard?.clean(dispatchedDraft);
      }
      renderPurchaseOrdersSyncPanel();
      const authMsg = window.DK.vpCloudUserMessage ? window.DK.vpCloudUserMessage(res) : null;
      if (res && res.ok) showMsg(okMsg || "已同步到雲端", 2500);
      else if (res && res.notEnabled) showMsg("本機已儲存。雲端尚未啟用。", 3500);
      else if (authMsg) showMsg("本機已儲存。" + authMsg, 3500);
      else showMsg("本機已儲存，雲端同步失敗" + (res && res.error ? "：" + res.error : ""), 3500);
      return res;
    }).catch(function () {
      renderPurchaseOrdersSyncPanel();
      showMsg("本機已儲存，雲端同步失敗", 3500);
      return { ok: false };
    });
  }

  function normalizeItem(it) {
    const r = it && typeof it === "object" ? it : {};
    const qty = Math.max(1, Math.floor(Number(r.quantity) || 1));
    return {
      ...r,
      id: String(r.id || uid("poi")),
      requestText: String(r.requestText || ""),
      category: String(r.category || ""),
      quantity: qty,
      selectedVendor: String(r.selectedVendor || ""),
      selectedQuoteId: r.selectedQuoteId == null || r.selectedQuoteId === "" ? null : String(r.selectedQuoteId),
      selectedSpec: String(r.selectedSpec || ""),
      selectedUnitPrice: toNum(r.selectedUnitPrice),
      quotedAt: String(r.quotedAt || ""),
      manualVendor: String(r.manualVendor || ""),
      manualUnitPrice: toNum(r.manualUnitPrice),
      quoteStatus: String(r.quoteStatus || (
        Number(r.selectedUnitPrice) > 0 || Number(r.manualUnitPrice) > 0 ? "quoted" : "pending"
      )),
      itemNote: String(r.itemNote || ""),
      procurementStatus: String(r.procurementStatus || "pending"),
      sourceSalesOrderId: String(r.sourceSalesOrderId || ""),
      sourceSalesOrderLineKey: String(r.sourceSalesOrderLineKey || ""),
      costSyncedAt: String(r.costSyncedAt || ""),
      receivedAt: String(r.receivedAt || ""),
      receiptDestination: String(r.receiptDestination || ""),
      receiptInventoryItemId: String(r.receiptInventoryItemId || ""),
      receiptLedgerId: String(r.receiptLedgerId || ""),
      receiptNote: String(r.receiptNote || ""),
    };
  }

  function normalizeOrder(o) {
    const r = o && typeof o === "object" ? o : null;
    if (!r) return null;
    let status = String(r.status || "draft");
    if (!STATUS_LABEL[status]) status = "draft";
    const out = {
      ...r,
      id: String(r.id || uid("po")),
      orderNo: String(r.orderNo || ""),
      createdAt: String(r.createdAt || new Date().toISOString()),
      updatedAt: String(r.updatedAt || new Date().toISOString()),
      cloudUpdatedAt: r.cloudUpdatedAt ?? null,
      status: status,
      supplierOrderDate: String(r.supplierOrderDate || ""),
      expectedDate: String(r.expectedDate || ""),
      note: String(r.note || ""),
      sourceSalesOrderId: String(r.sourceSalesOrderId || ""),
      sourceSalesOrderNo: String(r.sourceSalesOrderNo || ""),
      sourceCustomerName: String(r.sourceCustomerName || ""),
      items: Array.isArray(r.items) ? r.items.map(normalizeItem) : [],
    };
    if (r.deletedAt || r.deleted_at) out.deletedAt = String(r.deletedAt || r.deleted_at);
    return out;
  }

  async function syncFromSalesOrder(salesOrder) {
    if (purchaseOperationBusy) return showMsg("前一筆採購作業處理中，請稍候", 3500);
    const src = salesOrder && typeof salesOrder === "object" ? salesOrder : null;
    if (!src || !src.id) return { ok: false, error: "缺少來源訂單 ID" };
    const sourceId = String(src.id);
    const all = loadOrders();
    const linked = all.filter(o => String(o.sourceSalesOrderId || "") === sourceId);
    const closed = linked.filter(o => o.status === "received");
    // A local draft may have appended a line after the cloud document was locked.
    // Never write that document back or duplicate a receipt; explicitly reload it first.
    if (closed.some(o => o.items.some(it => it.procurementStatus !== "received"))) {
      return {ok:false,warnings:["叫貨單與到貨紀錄不一致，請在訂單採購進度按「補建遺漏叫貨單」，先核對雲端原單。"]};
    }
    const archivedKeys = new Set(closed.flatMap(o => o.items.map(it => String(it.sourceSalesOrderLineKey || ""))));
    const open = linked.filter(o => ["draft","ordered","partial"].includes(o.status));
    let order = open.find(o => o.status === "draft") || open[0] || null;
    const otherKeys = new Set(open.filter(o => o !== order).flatMap(o => o.items.map(it => String(it.sourceSalesOrderLineKey || ""))));
    const wanted = (Array.isArray(src.items) ? src.items : []).filter(function (line) {
      return String(line.fulfillment_type || line.fulfillmentType || "") === "procurement"
        && !archivedKeys.has(String(line.line_key || line.lineKey || line.id || ""))
        && !otherKeys.has(String(line.line_key || line.lineKey || line.id || ""));
    });
    const warnings = [];
    const costKeysToClear = [];
    if (closed.some(o => o.items.some(it => (src.items || []).some(line =>
        String(line.fulfillment_type || line.fulfillmentType || "") === "procurement" &&
        String(line.line_key || line.lineKey || line.id || "") === it.sourceSalesOrderLineKey)))) {
      warnings.push("已有到貨紀錄但訂單尚未連結，請核對原出庫紀錄；未重複建立採購。");
    }
    if (!order && !wanted.length) return { ok: !warnings.length, skipped: true, warnings };
    if (!order) {
      const baseId = "po-sales-" + sourceId;
      const supplement = linked.length || loadOrdersAll().some(o => o.id === baseId);
      const suffix = supplement ? "-supp-" + String(wanted[0].line_key || wanted[0].lineKey || wanted[0].id || "") : "";
      if (supplement && suffix === "-supp-") return {ok:false,warnings:["缺少來源品項識別碼，請重新核對訂單。"]};
      if (loadOrdersAll().some(o => o.id === baseId + suffix)) return {ok:false,warnings:["補充叫貨單已存在或已取消，請核對原紀錄。"]};
      order = normalizeOrder({
        id: baseId + suffix,
        orderNo: "PO-" + String(src.order_no || src.orderNo || sourceId) + (supplement ? "-補-" + String(linked.length + 1) : ""),
        status: "draft",
        note: String(src.customer_name || src.customerName || "") + "｜來源訂單：" + String(src.order_no || src.orderNo || ""),
        sourceSalesOrderId: sourceId,
        sourceSalesOrderNo: String(src.order_no || src.orderNo || ""),
        sourceCustomerName: String(src.customer_name || src.customerName || ""),
        items: [],
      });
    }

    const existingByKey = new Map((order.items || []).filter(function (it) {
      return String(it.sourceSalesOrderLineKey || "") !== "";
    }).map(function (it) { return [String(it.sourceSalesOrderLineKey), it]; }));
    const nextLinked = [];
    wanted.forEach(function (line, index) {
      const lineKey = String(line.line_key || line.lineKey || line.id || (sourceId + ":" + index));
      const latestCancellation = linked.flatMap(o => o.shortageHistory || []).concat(order.shortageHistory || []).slice().reverse().find(entry => entry.before?.sourceSalesOrderLineKey === lineKey && entry.mode === "cancel");
      if (latestCancellation && !existingByKey.has(lineKey)) {
        warnings.push("「" + String(line.name || line.spec || "品項") + "」已取消採購，未自動重新加入；仍有需求請重新確認叫貨。");
        return;
      }
      const old = existingByKey.get(lineKey) || null;
      const desiredVendor = String(line.preferred_vendor || line.preferredVendor || "").trim();
      const locked = old && (old.shortageState || old.procurementStatus === "ordered" || old.procurementStatus === "received" || String(src.status || "") === "completed");
      if (locked) {
        const changed = Math.max(1, Number(line.qty) || 1) !== old.quantity
          || String(line.name || line.spec || "") !== old.requestText
          || String(line.spec || line.name || "") !== old.selectedSpec
          || desiredVendor !== itemVendor(old);
        if (changed) warnings.push("「" + (old.selectedSpec || old.requestText) + "」已叫貨／到貨，保留原廠商、價格、數量與規格；訂單變更請另向廠商確認。");
        nextLinked.push(old);
        existingByKey.delete(lineKey);
        return;
      }

      const oldVendor = old ? itemVendor(old) : "";
      const vendorChanged = !!old && desiredVendor !== oldVendor;
      let vendor = desiredVendor;
      if (locked && vendorChanged) {
        vendor = oldVendor;
        warnings.push("「" + String(line.name || line.spec || "品項") + "」已向 " + (vendor || "原廠商") + " 叫貨，未自動改成 " + (desiredVendor || "尚未指定") + "；請先在叫貨單取消原叫貨。");
      }
      const quoteReset = vendorChanged && !locked ? {
        selectedQuoteId: null,
        selectedUnitPrice: null,
        manualUnitPrice: null,
        quotedAt: "",
        quoteStatus: "pending",
        costSyncedAt: "",
      } : {};
      if (vendorChanged && !locked && old && old.sourceSalesOrderLineKey) costKeysToClear.push(String(old.sourceSalesOrderLineKey));
      const keepQuotedSpec = !!old && !vendorChanged && (!!old.selectedQuoteId || itemPrice(old) > 0);
      if (keepQuotedSpec && String(line.spec || line.name || "") !== old.selectedSpec) {
        warnings.push("「" + (old.requestText || old.selectedSpec) + "」需求規格已變更，保留原採用報價規格與價格；請確認廠商報價是否仍適用。");
      }
      const next = normalizeItem(Object.assign({}, old || {}, quoteReset, {
        id: old ? old.id : ("poi-sales-" + lineKey),
        requestText: String(line.name || line.spec || ""),
        category: String(line.category || ""),
        quantity: Math.max(1, Number(line.qty) || 1),
        selectedVendor: vendor,
        manualVendor: vendor,
        selectedSpec: keepQuotedSpec ? old.selectedSpec : String(line.spec || line.name || ""),
        quoteStatus: vendorChanged && !locked ? "pending" : (old ? old.quoteStatus : "pending"),
        itemNote: old ? old.itemNote : ("來源訂單：" + String(src.order_no || src.orderNo || "") + "｜客戶：" + String(src.customer_name || src.customerName || "")),
        sourceSalesOrderId: sourceId,
        sourceSalesOrderLineKey: lineKey,
      }));
      nextLinked.push(next);
      existingByKey.delete(lineKey);
    });

    existingByKey.forEach(function (old) {
      if (old.shortageState || old.procurementStatus === "ordered" || old.procurementStatus === "received") {
        nextLinked.push(old);
        warnings.push("已叫貨品項「" + (old.selectedSpec || old.requestText) + "」已從訂單移除，但叫貨紀錄仍保留，需人工處理取消。");
      } else if (old.sourceSalesOrderLineKey) {
        costKeysToClear.push(String(old.sourceSalesOrderLineKey));
      }
    });
    const unrelated = (order.items || []).filter(function (it) { return !it.sourceSalesOrderLineKey; });
    order.items = unrelated.concat(nextLinked);
    if (!order.items.length && !all.some(o => o.id === order.id)) return {ok:!warnings.length,skipped:true,warnings};
    order.updatedAt = new Date().toISOString();
    order.sourceSalesOrderNo = String(src.order_no || src.orderNo || order.sourceSalesOrderNo || "");
    order.sourceCustomerName = String(src.customer_name || src.customerName || order.sourceCustomerName || "");
    // Preserve the existing free-text PO note; source metadata has its own fields.

    const idx = all.findIndex(function (o) { return String(o.id) === String(order.id); });
    if (idx >= 0) all[idx] = order; else all.unshift(order);
    if (!saveOrders(all)) return { ok: false, error: "叫貨單本機儲存失敗" };
    const result = window.DK?.upsertPurchaseOrderToSupabase
      ? await window.DK.upsertPurchaseOrderToSupabase(order) : { ok: false, error: "雲端同步功能未載入" };
    if (order.items.some(it => it.procurementStatus !== "received" && (!itemVendor(it) || !itemPrice(it)))) warnings.push("仍有採購品項未選廠商或未填進價，請先完成比價／補報價。");
    if (!result?.ok) warnings.push("訂單已儲存，但叫貨單雲端同步未完成：" + String(result?.error || "請核對原單"));
    try { window.dispatchEvent(new CustomEvent("dk:purchase-orders-updated", { detail: { source: "sales-sync" } })); } catch (_) {}
    return { ok: !!result?.ok, order: order, warnings: warnings };
  }

  window.DKPurchaseOrderSync = window.DKPurchaseOrderSync || {};
  window.DKPurchaseOrderSync.syncFromSalesOrder = syncFromSalesOrder;
  window.DKPurchaseOrderSync.repairMissing = async function(src) {
    if (purchaseOperationBusy || !window.stage7IsAdminRole?.() || !window.DK?.canPermission?.("purchase")) return {ok:false,warnings:["沒有採購補登權限或已有作業進行中。"]};
    const stale = loadOrders().filter(o => o.sourceSalesOrderId === String(src.id) && o.status === "received" && o.items.some(it => it.procurementStatus !== "received"));
    if (!window.DK.pullPurchaseOrdersFromCloud) return {ok:false,warnings:["無法核對雲端叫貨單。"]};
    for (const o of stale.length ? stale : [null]) {
      const result = await window.DK.pullPurchaseOrdersFromCloud(o ? {preferCloudId:o.id,localDraft:o} : {});
      if (!result?.ok) return {ok:false,warnings:[result?.error || "雲端核對失敗，未新增單據。"]};
    }
    return syncFromSalesOrder(src);
  };


  function nextOrderNo(list) {
    const day = ymdCompact(new Date());
    const prefix = "PO-" + day + "-";
    let max = 0;
    (list || []).forEach(function (o) {
      const no = String(o.orderNo || "");
      if (!no.startsWith(prefix)) return;
      const n = Number(no.slice(prefix.length));
      if (Number.isFinite(n) && n > max) max = n;
    });
    return prefix + String(max + 1).padStart(3, "0");
  }

  /** 搜尋正規化（僅採購功能使用） */
  function normalizePurchaseSearchText(text) {
    let s = String(text || "");
    s = s.replace(/　/g, " ");
    s = s.toLowerCase();
    s = s.replace(/[‐‑‒–—―−﹣－]/g, "-");
    s = s.replace(/(\d)\s*-\s*(\d)/g, "$1 $2");
    s = s.replace(/ddr\s*([345])/g, "ddr$1");
    s = s.replace(/(\d+(?:\.\d+)?)\s*gb\b/g, "$1g");
    s = s.replace(/(\d+(?:\.\d+)?)\s*g\b/g, "$1g");
    s = s.replace(/(\d+(?:\.\d+)?)\s*tb\b/g, "$1t");
    s = s.replace(/(\d+(?:\.\d+)?)\s*t\b/g, "$1t");
    s = s.replace(/[^a-z0-9\u4e00-\u9fff.\-\s]/g, " ");
    s = s.replace(/\s+/g, " ").trim();
    return s;
  }

  function tokenize(norm) {
    return String(norm || "")
      .split(/[\s-]+/)
      .filter(function (t) {
        return t && (t.length >= 2 || /^\d/.test(t));
      });
  }

  function searchTokenMatches(hay, token) {
    if (/\d/.test(token)) return tokenize(hay).indexOf(token) !== -1;
    return hay.indexOf(token) !== -1;
  }

  function quoteHaystack(q) {
    const b = bridge();
    const name = b.getVendorQuoteDisplayName ? b.getVendorQuoteDisplayName(q) : [q.brand, q.spec].filter(Boolean).join(" ");
    return normalizePurchaseSearchText(
      [name, q.vendor, q.category, q.brand, q.spec, q.note].filter(Boolean).join(" ")
    );
  }

  function matchLevel(queryRaw, quote) {
    const qn = normalizePurchaseSearchText(queryRaw);
    const tokens = tokenize(qn);
    if (!tokens.length) return "other";
    const hay = quoteHaystack(quote);

    const qDdr = tokens.filter(function (t) { return /^ddr[345]$/.test(t); });
    const hDdr = hay.match(/ddr[345]/g) || [];
    if (qDdr.length) {
      const ok = qDdr.every(function (d) { return hDdr.indexOf(d) !== -1; });
      if (!ok) return "other";
      // 搜尋指定 DDR 世代時，若報價含其他世代且缺目標世代 → 已在 ok 擋下
    }

    const qCap = tokens.filter(function (t) { return /^\d+(?:\.\d+)?[gt]$/.test(t); });
    for (let i = 0; i < qCap.length; i++) {
      if (!searchTokenMatches(hay, qCap[i])) {
        // 容量不符：不得高度符合（例 32g vs 16g）
        const hit = tokens.filter(function (t) { return searchTokenMatches(hay, t); }).length;
        if (hit >= Math.ceil(tokens.length * 0.5)) return "partial";
        return "other";
      }
    }

    const hits = tokens.filter(function (t) { return searchTokenMatches(hay, t); });
    if (hits.length === tokens.length) return "high";
    if (hits.length >= Math.ceil(tokens.length * 0.6)) return "partial";
    if (hits.length > 0) return "other";
    return null;
  }

  function loadQuotes() {
    try {
      if (bridge().loadVendorQuotes) return bridge().loadVendorQuotes() || [];
    } catch (_) {}
    const raw = safeParse(localStorage.getItem("dk_vendor_quotes_v1"), null);
    return Array.isArray(raw) ? raw : [];
  }

  function displayName(q) {
    try {
      if (bridge().getVendorQuoteDisplayName) return bridge().getVendorQuoteDisplayName(q);
    } catch (_) {}
    return [q && q.brand, q && q.spec].filter(Boolean).join(" ").trim() || "未填寫";
  }

  function itemVendor(it) {
    return String(it.selectedVendor || it.manualVendor || "").trim();
  }

  function itemPrice(it) {
    if (it.selectedUnitPrice != null && Number.isFinite(Number(it.selectedUnitPrice)) && Number(it.selectedUnitPrice) > 0) return Number(it.selectedUnitPrice);
    if (it.manualUnitPrice != null && Number.isFinite(Number(it.manualUnitPrice)) && Number(it.manualUnitPrice) > 0) return Number(it.manualUnitPrice);
    return null;
  }

  function itemSpec(it) {
    return String(it.selectedSpec || it.requestText || "").trim();
  }

  function itemSubtotal(it) {
    const p = itemPrice(it);
    if (p == null) return null;
    return p * (Number(it.quantity) || 0);
  }

  function orderTotals(order) {
    const items = (order && order.items) || [];
    let qty = 0;
    let amount = 0;
    let hasAmount = false;
    let unassigned = 0;
    let unquoted = 0;
    let stale = 0;
    const vendors = new Set();
    items.forEach(function (it) {
      qty += Number(it.quantity) || 0;
      const v = itemVendor(it);
      if (!v) unassigned += 1;
      else vendors.add(v);
      const sub = itemSubtotal(it);
      if (itemPrice(it) == null) unquoted += 1;
      if (sub != null) {
        amount += sub;
        hasAmount = true;
      }
      const d = daysAgo(it.quotedAt);
      if (d != null && d > 30) stale += 1;
    });
    return {
      itemCount: items.length,
      totalQty: qty,
      totalAmount: hasAmount ? amount : null,
      unassigned: unassigned,
      unquoted: unquoted,
      stale: stale,
      vendorCount: vendors.size,
    };
  }

  function isEditable(order) {
    return !order || order.status === "draft";
  }

  function canUpdateQuote(order) {
    return !!order && (order.status === "draft" || order.status === "ordered" || order.status === "partial");
  }

  function canReceiveItem(order, item) {
    return !!order && !!item && (order.status === "ordered" || order.status === "partial")
      && item.procurementStatus !== "received" && !item.shortageState;
  }

  function canRemoveItem(order, item) {
    if (!order || !item || item.procurementStatus === "received" || item.shortageState) return false;
    return order.status === "draft" || order.status === "ordered" || order.status === "partial";
  }

  async function removePurchaseItem(itemId) {
    if (purchaseOperationBusy) return showMsg("前一筆採購作業處理中，請稍候", 3500);
    if (!currentOrder) return;
    const idx = (currentOrder.items || []).findIndex(function (it) { return String(it.id) === String(itemId); });
    if (idx < 0) return showMsg("找不到要取消的叫貨品項", 3000);
    const item = currentOrder.items[idx];
    if (item.shortageState) return showMsg("此品項有缺貨處理紀錄，請使用「缺貨／換貨」取消並保留紀錄。", 4000);
    if (!canRemoveItem(currentOrder, item)) {
      return showMsg(item.procurementStatus === "received"
        ? "此品項已登記到貨，不能直接刪除；請先處理入庫紀錄"
        : "目前狀態不能取消此品項", 4000);
    }
    const isAlreadyOrdered = currentOrder.status === "ordered" || currentOrder.status === "partial";
    if (isAlreadyOrdered && !confirm("確定取消這個已叫貨品項？\n\n請同時向廠商確認取消；系統會從叫貨單移除並清除訂單內的舊採購成本。")) return;

    currentOrder.items.splice(idx, 1);
    currentOrder.updatedAt = new Date().toISOString();
    const list = loadOrders();
    const orderIdx = list.findIndex(function (o) { return String(o.id) === String(currentOrder.id); });
    const copy = normalizeOrder(JSON.parse(JSON.stringify(currentOrder)));
    if (orderIdx >= 0) list[orderIdx] = copy;
    else list.push(copy);
    if (!saveOrders(list)) return;
    currentOrder = copy;

    const costWarning = "";
    renderItems();
    renderVendorGroups();
    refreshVisibleQuoteResults();
    renderList();
    renderPurchaseOrdersSyncPanel();
    syncPurchaseOrderToCloud(copy, "已取消叫貨品項並同步雲端" + costWarning);
    showMsg("已取消「" + (itemSpec(item) || item.requestText || "叫貨品項") + "」" + costWarning, costWarning ? 6000 : 3500);
    try { window.dispatchEvent(new CustomEvent("dk:purchase-orders-updated")); } catch (_) {}
  }

  function el(id) {
    return document.getElementById(id);
  }

  function isQuoteInCurrentCart(quoteId) {
    if (!currentOrder || quoteId == null || quoteId === "") return false;
    const id = String(quoteId);
    return (currentOrder.items || []).some(function (it) {
      return String(it.selectedQuoteId || "") === id;
    });
  }

  function renderCurrentPick(item) {
    const box = el("poCurrentPick");
    if (!box) return;
    if (!item) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    const vendor = itemVendor(item) || "—";
    const spec = itemSpec(item) || item.requestText || "—";
    const price = itemPrice(item);
    const qty = Number(item.quantity) || 0;
    const sub = itemSubtotal(item);
    const priceBit = price == null
      ? '<span class="warning-number">缺少單價</span> × ' + esc(String(qty))
      : esc(fmtNT(price)) + " × " + esc(String(qty));
    box.hidden = false;
    box.innerHTML =
      '<div class="po-current-pick-label">目前選擇</div>' +
      '<div class="po-current-pick-vendor">' + esc(vendor) + "</div>" +
      '<div class="po-current-pick-spec">' + esc(spec) + "</div>" +
      '<div class="po-current-pick-line">' + priceBit + "</div>" +
      '<div class="po-current-pick-sub">小計 ' + (sub == null ? '<span class="warning-number">缺少單價</span>' : esc(fmtNT(sub))) + "</div>";
    try {
      box.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } catch (_) {}
  }

  function updateStickyCart() {
    const sticky = el("poStickyCart");
    const meta = el("poStickyCartMeta");
    const editor = el("poEditorView");
    if (!sticky) return;
    const show = !!(currentOrder && editor && !editor.hidden);
    sticky.hidden = !show;
    if (editor) {
      if (show) editor.classList.add("po-editor-has-sticky");
      else editor.classList.remove("po-editor-has-sticky");
    }
    if (!show || !meta) return;
    const tot = orderTotals(currentOrder);
    meta.innerHTML =
      "<span>" + esc(String(tot.itemCount)) + " 項</span>" +
      "<span>總數量 " + esc(String(tot.totalQty)) + "</span>" +
      "<span>預計採購 " + esc(fmtNT(tot.totalAmount)) + "</span>";
  }

  function refreshVisibleQuoteResults() {
    const box = el("poSearchResults");
    if (box && !box.hidden && lastSearchRows.length) renderQuoteResultPage();
  }

  function setListVisible(showList) {
    const list = el("poListView");
    const editor = el("poEditorView");
    if (list) list.hidden = false;
    if (editor) editor.hidden = showList;
    document.body.classList.toggle("po-workspace-open", !showList);
    if (showList) {
      const sticky = el("poStickyCart");
      if (sticky) sticky.hidden = true;
      if (editor) editor.classList.remove("po-editor-has-sticky");
    } else {
      updateStickyCart();
      schedulePurchasePreview();
    }
  }

  function fillCategorySelect() {
    const sel = el("poItemCategory");
    if (!sel) return;
    const cur = sel.value;
    const cats = (bridge().getCategories && bridge().getCategories()) || [];
    sel.innerHTML = '<option value="">（可空白）</option>' + cats.map(function (c) {
      return '<option value="' + esc(c) + '">' + esc(c) + "</option>";
    }).join("");
    if (cur) sel.value = cur;
  }

  function fillManualVendorSelect() {
    const sel = el("poManualVendor");
    if (!sel) return;
    const list = (bridge().getVendors && bridge().getVendors()) || [];
    sel.innerHTML = '<option value="">暫不指定廠商</option>' + list.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + "</option>";
    }).join("");
  }

  function buildExpandedOrderHtml(order) {
    const tot = orderTotals(order);
    const items = order.items || [];
    const itemRows = items.length
      ? items.map(function (it) {
          return (
            "<tr>" +
            '<td data-label="品項">' + esc(it.requestText || "—") + "</td>" +
            '<td data-label="規格">' + esc(itemSpec(it) || "—") + "</td>" +
            '<td data-label="廠商">' + esc(itemVendor(it) || "未指定") + "</td>" +
            '<td data-label="單價" class="po-list-detail__number">' + esc(fmtNT(itemPrice(it))) + "</td>" +
            '<td data-label="數量" class="po-list-detail__number">' + esc(String(Number(it.quantity) || 0)) + "</td>" +
            '<td data-label="小計" class="po-list-detail__number">' + esc(fmtNT(itemSubtotal(it))) + "</td>" +
            '<td data-label="報價日" class="nowrap">' + esc(fmtDate(it.quotedAt)) + "</td>" +
            '<td data-label="備註">' + esc(it.itemNote || "—") + "</td>" +
            "</tr>"
          );
        }).join("")
      : '<tr class="po-list-detail__empty"><td colspan="8">此叫貨單尚無品項</td></tr>';

    return (
      '<tr class="po-list-detail-row" data-po-detail-for="' + esc(order.id) + '">' +
      '<td colspan="9">' +
      '<section class="po-list-detail" aria-label="' + esc(order.orderNo) + ' 叫貨單內容">' +
      '<div class="po-list-detail__head">' +
      '<div><div class="po-list-detail__eyebrow">叫貨單內容</div><div class="po-list-detail__title">' + esc(order.orderNo) + "</div></div>" +
      '<span class="' + statusBadgeClass(order.status) + '">' + esc(purchaseStatusText(order)) + "</span>" +
      "</div>" +
      '<div class="po-list-detail__meta">' +
      '<div><span>建立日期</span><strong>' + esc(fmtDate(order.createdAt)) + "</strong></div>" +
      '<div><span>叫貨日期</span><strong>' + esc(fmtDate(order.supplierOrderDate)) + "</strong></div>" +
      '<div><span>預計到貨</span><strong>' + esc(fmtDate(order.expectedDate)) + "</strong></div>" +
      '<div><span>廠商／品項</span><strong>' + esc(String(tot.vendorCount)) + " 間／" + esc(String(tot.itemCount)) + " 項</strong></div>" +
      '<div><span>總數量</span><strong>' + esc(String(tot.totalQty)) + "</strong></div>" +
      '<div><span>預計總額</span><strong>' + esc(fmtNT(tot.totalAmount)) + "</strong></div>" +
      "</div>" +
      '<div class="po-list-detail__items"><table class="po-list-detail__table">' +
      "<thead><tr><th>品項</th><th>規格</th><th>廠商</th><th>單價</th><th>數量</th><th>小計</th><th>報價日</th><th>備註</th></tr></thead>" +
      "<tbody>" + itemRows + "</tbody></table></div>" +
      '<div class="po-list-detail__note"><span>整單備註</span><p>' + esc(order.note || "無") + "</p></div>" +
      "</section></td></tr>"
    );
  }

  function toggleExpandedOrder(id) {
    expandedOrderId = String(expandedOrderId) === String(id) ? null : id;
    renderList();
  }

  function buildMobileOrderCard(order) {
    const tot = orderTotals(order);
    const expanded = String(expandedOrderId) === String(order.id);
    const note = String(order.note || "").trim() || "未填客戶姓名／備註";
    const items = (order.items || []).map(function (it) {
      const price = itemPrice(it);
      return '<div class="po-mobile-item">' +
        '<div><strong>' + esc(itemSpec(it) || it.requestText || "未填規格") + '</strong>' +
        '<div class="muted small">' + esc(itemVendor(it) || "未指定廠商") + '｜數量 ' + esc(String(it.quantity || 1)) + '</div></div>' +
        '<strong>' + esc(price == null ? "待報價" : fmtNT(price)) + '</strong>' +
        '</div>';
    }).join("");
    return '<article class="po-mobile-card" data-po-row-id="' + esc(order.id) + '">' +
      '<button class="po-mobile-card__summary" type="button" data-po-act="view" data-id="' + esc(order.id) + '" aria-expanded="' + (expanded ? "true" : "false") + '">' +
        '<span><strong>' + esc(note) + '</strong><small>' + esc(order.orderNo) + '｜' + esc(fmtDate(order.createdAt)) + '</small></span>' +
        '<span class="po-mobile-card__status"><span class="' + statusBadgeClass(order.status) + '">' + esc(purchaseStatusText(order)) + '</span><small>' + (expanded ? "收合" : "展開") + '</small></span>' +
      '</button>' +
      '<div class="po-mobile-card__metrics"><span>品項 <strong>' + esc(String(tot.itemCount)) + '</strong></span><span>數量 <strong>' + esc(String(tot.totalQty)) + '</strong></span><span>總額 <strong>' + esc(fmtNT(tot.totalAmount)) + '</strong></span></div>' +
      (expanded ? '<div class="po-mobile-card__detail">' + (items || '<p class="muted small">尚無品項</p>') +
        '<div class="po-mobile-card__actions">' +
          '<button type="button" class="btn btn-primary btn-sm" data-po-act="edit" data-id="' + esc(order.id) + '">開啟叫貨單</button>' +
          '<button type="button" class="btn btn-ghost btn-sm" data-po-act="copy" data-id="' + esc(order.id) + '">複製叫貨文字</button>' +
          '<details><summary>其他操作</summary><div class="actions"><button type="button" class="btn btn-ghost btn-sm" data-po-act="print" data-id="' + esc(order.id) + '">列印</button><button type="button" class="btn btn-danger btn-sm" data-po-act="del" data-id="' + esc(order.id) + '">刪除</button></div></details>' +
        '</div></div>' : '') +
      '</article>';
  }

  function renderList() {
    const tbody = el("poListTbody");
    const cards = el("poListCards");
    if (!tbody) return;
    const q = normalizePurchaseSearchText(el("poListSearch") && el("poListSearch").value);
    const st = String((el("poListStatusFilter") && el("poListStatusFilter").value) || "");
    let list = loadOrders().slice().sort(function (a, b) {
      return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
    });
    if(window.DKRecordHistory) list=window.DKRecordHistory.filter(list,{type:"purchase",view:q||st?"all":el("poHistoryView")?.value||"active",status:q?"":st});
    if (st&&!q) list = list.filter(function (o) { return o.status === st; });
    if (q) {
      list = list.filter(function (o) {
        const parts = [o.orderNo, o.note, o.status, o.sourceSalesOrderNo, o.sourceCustomerName];
        (o.items || []).forEach(function (it) {
          parts.push(it.requestText, it.selectedSpec, it.selectedVendor, it.manualVendor, it.itemNote);
        });
        return normalizePurchaseSearchText(parts.join(" ")).indexOf(q) !== -1;
      });
    }
    if (!list.length) {
      tbody.innerHTML = '<tr><td class="muted" colspan="9">此範圍沒有叫貨單，可切換歷史紀錄或搜尋全部紀錄。</td></tr>';
      if (cards) cards.innerHTML = '<div class="po-mobile-empty muted">此範圍沒有叫貨單，可切換歷史紀錄或搜尋全部紀錄。</div>';
      return;
    }
    if (cards) cards.innerHTML = list.map(buildMobileOrderCard).join("");
    tbody.innerHTML = list.map(function (o) {
      const tot = orderTotals(o);
      const orderNote = String(o.note || "").trim();
      const expanded = String(expandedOrderId) === String(o.id);
      return (
        '<tr class="po-list-row' + (expanded ? " is-expanded" : "") + '" data-po-row-id="' + esc(o.id) + '" tabindex="0" aria-expanded="' + (expanded ? "true" : "false") + '">' +
        "<td class=\"nowrap\">" + esc(o.orderNo) + "</td>" +
        "<td class=\"nowrap\">" + esc(fmtDate(o.createdAt)) + "</td>" +
        "<td><span class=\"" + statusBadgeClass(o.status) + "\">" + esc(purchaseStatusText(o)) + "</span></td>" +
        '<td><div class="po-list-note' + (orderNote ? "" : " is-missing") + '" title="' + esc(orderNote || "未填備註") + '">' + esc(orderNote || "未填備註") + "</div></td>" +
        '<td style="text-align:right">' + esc(String(tot.itemCount)) + "</td>" +
        '<td style="text-align:right">' + esc(fmtNT(tot.totalAmount)) + "</td>" +
        "<td class=\"nowrap\">" + esc(fmtDate(o.expectedDate)) + "</td>" +
        "<td class=\"nowrap\">" + esc(fmtDate(o.updatedAt)) + "</td>" +
        '<td style="text-align:right;white-space:nowrap">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-po-act="view" data-id="' + esc(o.id) + '" aria-expanded="' + (expanded ? "true" : "false") + '">' + (expanded ? "收合" : "查看") + "</button> " +
        '<button type="button" class="btn btn-ghost btn-sm" data-po-act="edit" data-id="' + esc(o.id) + '">編輯</button> ' +
        '<button type="button" class="btn btn-ghost btn-sm" data-po-act="copy" data-id="' + esc(o.id) + '">複製</button> ' +
        '<button type="button" class="btn btn-ghost btn-sm" data-po-act="print" data-id="' + esc(o.id) + '">列印</button> ' +
        '<button type="button" class="btn btn-ghost btn-sm" data-po-act="del" data-id="' + esc(o.id) + '">刪除</button>' +
        "</td></tr>" +
        (expanded ? buildExpandedOrderHtml(o) : "")
      );
    }).join("");
  }

  function statusBadgeClass(st) {
    if (st === "draft") return "status-badge status-info";
    if (st === "ordered") return "badge info";
    if (st === "partial") return "badge warn";
    if (st === "received") return "badge ok";
    if (st === "cancelled") return "badge danger";
    return "badge tag";
  }

  function openOrder(id, forceView) {
    const list = loadOrders();
    const found = list.find(function (o) { return o.id === id; });
    if (!found) {
      showMsg("找不到叫貨單");
      return;
    }
    currentOrder = normalizeOrder(JSON.parse(JSON.stringify(found)));
    editingItemId = null;
    fillEditor(forceView || currentOrder.status !== "draft");
    setListVisible(false);
    purchaseGuard?.clean();
  }

  function newOrder() {
    const list = loadOrders();
    currentOrder = normalizeOrder({
      id: uid("po"),
      orderNo: nextOrderNo(list),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: "draft",
      items: [],
    });
    editingItemId = null;
    fillEditor(false);
    setListVisible(false);
    purchaseGuard?.clean();
    showMsg("已建立叫貨單（記得按儲存）", 2500);
  }

  function fillEditor(readOnlyHint) {
    const o = currentOrder;
    if (!o) return;
    fillCategorySelect();
    fillManualVendorSelect();
    if (el("poOrderNo")) el("poOrderNo").value = o.orderNo;
    if (el("poStatus")) el("poStatus").value = o.status;
    if (el("poSupplierOrderDate")) el("poSupplierOrderDate").value = (o.supplierOrderDate || "").slice(0, 10);
    if (el("poExpectedDate")) el("poExpectedDate").value = (o.expectedDate || "").slice(0, 10);
    if (el("poNote")) el("poNote").value = o.note || "";
    if (el("poEditorMeta")) {
      el("poEditorMeta").textContent =
        "建立：" + fmtDate(o.createdAt) + "｜更新：" + fmtDate(o.updatedAt) + "｜狀態：" + (STATUS_LABEL[o.status] || o.status);
    }
    const lock = el("poEditorLockHint");
    const addCard = el("poAddItemCard");
    const editable = isEditable(o) && !readOnlyHint;
    if (lock) {
      if (!editable) {
        lock.hidden = false;
        lock.textContent = "此單狀態為「" + (STATUS_LABEL[o.status] || o.status) + "」，品項與數量已鎖定。" +
          (canUpdateQuote(o) ? "仍可使用「補廠商報價」更新報價與比價資料。" : "");
      } else {
        lock.hidden = true;
      }
    }
    if (lock && String(o.id).includes("-supp-")) {
      lock.hidden = false;
      lock.textContent = "補充叫貨單：只處理遺漏品項，原到貨紀錄不變。若已付款，請先核對廠商對帳及既有付款，勿重複付款或記帳。";
    }
    if (addCard) addCard.hidden = !isEditable(o);
    if (el("poManualBox")) el("poManualBox").hidden = true;
    if (el("poCompareSummary")) el("poCompareSummary").hidden = true;
    if (el("poSearchResults")) el("poSearchResults").hidden = true;
    renderCurrentPick(null);
    renderItems();
    renderVendorGroups();
    updateStickyCart();
  }

  function readEditorMetaIntoCurrent() {
    if (!currentOrder) return;
    const nextStatus = String((el("poStatus") && el("poStatus").value) || currentOrder.status);
    const allowed = ALLOWED_TRANSITIONS[currentOrder.status] || [currentOrder.status];
    if (allowed.indexOf(nextStatus) === -1) {
      showMsg("不允許的狀態變更：" + (STATUS_LABEL[currentOrder.status] || currentOrder.status) + " → " + (STATUS_LABEL[nextStatus] || nextStatus));
      if (el("poStatus")) el("poStatus").value = currentOrder.status;
      return false;
    }
    if (nextStatus === "ordered") {
      const tot = orderTotals(currentOrder);
      if (tot.unassigned > 0) {
        showMsg("尚有 " + tot.unassigned + " 個品項未指定廠商，無法改為已叫貨。");
        if (el("poStatus")) el("poStatus").value = currentOrder.status;
        return false;
      }
      if (tot.unquoted > 0) {
        showMsg("尚有 " + tot.unquoted + " 個品項等待報價，請先填寫報價再叫貨。");
        if (el("poStatus")) el("poStatus").value = currentOrder.status;
        return false;
      }
      if (tot.stale > 0) {
        const ok = confirm("部分品項使用超過 30 天的歷史報價（" + tot.stale + " 項），請確認已向廠商重新詢價。是否繼續改為已叫貨？");
        if (!ok) {
          if (el("poStatus")) el("poStatus").value = currentOrder.status;
          return false;
        }
      }
    }
    if (nextStatus === "received" && (currentOrder.items || []).some(function (it) { return it.procurementStatus !== "received"; })) {
      showMsg("仍有品項尚未逐項登記到貨，請使用叫貨清單內的「登記到貨」。");
      if (el("poStatus")) el("poStatus").value = currentOrder.status;
      return false;
    }
    if (nextStatus === "partial" && !(currentOrder.items || []).some(function (it) { return it.procurementStatus === "received"; })) {
      showMsg("尚未登記任何到貨品項，不能改為部分到貨。");
      if (el("poStatus")) el("poStatus").value = currentOrder.status;
      return false;
    }
    if (nextStatus === "ordered" && currentOrder.status !== "ordered") {
      currentOrder.items = (currentOrder.items || []).map(function (it) {
        if (it.shortageState) return it;
        return Object.assign({}, it, { procurementStatus: "ordered" });
      });
    }
    currentOrder.status = nextStatus;
    currentOrder.supplierOrderDate = String((el("poSupplierOrderDate") && el("poSupplierOrderDate").value) || "");
    currentOrder.expectedDate = String((el("poExpectedDate") && el("poExpectedDate").value) || "");
    currentOrder.note = String((el("poNote") && el("poNote").value) || "");
    return true;
  }

  // Async callbacks persist the captured document, even after navigating to another one.
  async function persistAsyncPurchaseOrder(order) {
    if (loadOrdersAll().some(function (o) { return String(o.id) === String(order.id) && poIsDeleted(o); })) {
      return { ok: false, error: "原叫貨單已刪除，未重新建立；請核對已完成的庫存作業" };
    }
    const copy = normalizeOrder(JSON.parse(JSON.stringify(order)));
    copy.updatedAt = new Date().toISOString();
    const list = loadOrders();
    const index = list.findIndex(function (o) { return String(o.id) === String(copy.id); });
    if (index >= 0) list[index] = copy; else list.push(copy);
    if (!saveOrders(list)) return { ok: false, error: "本機保存失敗，請重新載入原單核對作業結果" };
    if (currentOrder && String(currentOrder.id) === String(copy.id)) currentOrder = copy;
    let result;
    try {
      result = window.DK && typeof window.DK.upsertPurchaseOrderToSupabase === "function"
        ? await window.DK.upsertPurchaseOrderToSupabase(copy) : { ok: false, error: "雲端同步功能未載入" };
    } catch (e) { result = { ok: false, error: String(e?.message || e) }; }
    if (result?.ok && currentOrder && String(currentOrder.id) === String(copy.id)) currentOrder = normalizeOrder(copy);
    if (result?.ok && currentOrder?.id === copy.id) purchaseGuard?.clean(JSON.stringify(purchaseDraft(normalizeOrder(copy), false)));
    renderList();
    renderPurchaseOrdersSyncPanel();
    if (currentOrder && String(currentOrder.id) === String(copy.id)) { renderItems(); renderVendorGroups(); }
    return result && result.ok ? result : { ok: false, localSaved: true,
      error: "本機已保留，但叫貨單雲端同步未完成：" + String(result?.error || "請重新核對原單") };
  }

  async function persistCurrent(options) {
    if (purchaseSavePromise) return purchaseSavePromise;
    if (purchaseOperationBusy) return showMsg("前一筆採購作業處理中，請稍候", 3500);
    if (!currentOrder) return;
    if (pendingQuoteDraft()) { showMsg("廠商報價表單尚未送出，請先完成或取消報價輸入，再儲存叫貨單。", 5000); return false; }
    if (pendingPurchaseItem()) { showMsg("手動品項尚未加入叫貨單，請先加入或取消該筆輸入，再儲存。", 5000); return false; }
    const quoteOnly = !!(options && options.quoteOnly);
    if (!quoteOnly && readEditorMetaIntoCurrent() === false) return;
    currentOrder.updatedAt = new Date().toISOString();
    const list = loadOrders();
    const idx = list.findIndex(function (o) { return o.id === currentOrder.id; });
    const copy = normalizeOrder(JSON.parse(JSON.stringify(currentOrder)));
    if (idx >= 0) list[idx] = copy;
    else list.push(copy);
    if (!saveOrders(list)) return;
    currentOrder = copy;
    purchaseUnsyncedId = copy.id;
    purchaseGuard?.clean(JSON.stringify(purchaseDraft(copy, false)));
    showMsg("已儲存 " + currentOrder.orderNo + "（本機）", 2000);
    fillEditor(false);
    renderList();
    renderPurchaseOrdersSyncPanel();
    schedulePurchasePreview();
    purchaseSavePromise = syncPurchaseOrderToCloud(copy, "已儲存並同步 " + copy.orderNo);
    try {
      const result = await purchaseSavePromise;
      if (result?.ok && purchaseUnsyncedId === copy.id) purchaseUnsyncedId = null;
      return !!result?.ok;
    } finally { purchaseSavePromise = null; }
  }

  function renderItems() {
    const tbody = el("poItemsTbody");
    const sum = el("poItemsSummary");
    if (!tbody || !currentOrder) return;
    const items = currentOrder.items || [];
    renderShortageHistory();
    for (const id of ["poReceiveAllBtn", "poReceiveScanBtn"]) {
      const bulkBtn = el(id);
      if (!bulkBtn) continue;
      bulkBtn.hidden = !window.stage7IsAdminRole?.() || !["ordered", "partial"].includes(currentOrder.status);
      bulkBtn.disabled = purchaseOperationBusy || !items.some(function(it){ return canReceiveItem(currentOrder,it); });
    }
    const warning = el("poCompletedSourceWarning");
    if (warning) {
      const sources = window.DK?.getOrders?.() || [];
      const mismatch = items.some(function(it){ return it.procurementStatus !== "received" && sources.some(function(o){ return String(o.id) === String(it.sourceSalesOrderId || currentOrder.sourceSalesOrderId || "") && o.status === "completed"; }); });
      warning.hidden = !mismatch;
      warning.textContent = mismatch ? "來源訂單已完成，但仍有品項未登記到貨。請先核對是否已用其他方式入庫，再補登到貨，避免重複增加庫存。" : "";
    }
    const tot = orderTotals(currentOrder);
    if (sum) {
      sum.innerHTML =
        "<span>到貨 " + items.filter(it => it.procurementStatus === "received").length + "/" + items.length + " 項</span>" +
        (tot.unassigned ? "<span class=\"badge danger\">" + tot.unassigned + " 項未選廠商</span>" : "") +
        "<span>品項 " + esc(String(tot.itemCount)) + "</span>" +
        "<span>總數量 " + esc(String(tot.totalQty)) + "</span>" +
        "<span>預計採購 " + esc(fmtNT(tot.totalAmount)) + "</span>";
    }
    updateStickyCart();
    if (!items.length) {
      lastAddedItemId = null;
      tbody.innerHTML = '<tr><td class="muted" colspan="10">尚未加入品項</td></tr>';
      schedulePurchasePreview();
      return;
    }
    const highlightId = lastAddedItemId;
    tbody.innerHTML = items.map(function (it) {
      const d = daysAgo(it.quotedAt);
      const age = ageLabel(d);
      const hasQuote = itemPrice(it) != null;
      const tip = !itemVendor(it)
        ? (hasQuote ? '<span class="badge danger">未選廠商</span>' : '<span class="badge warn">等待報價・未指定廠商</span>')
        : (!hasQuote
          ? '<span class="badge warn">等待報價</span>'
          : (d != null && d > 30
            ? '<span class="badge warn">過期參考</span>'
            : '<span class="badge ok">已報價／待確認</span>'));
      const canEdit = isEditable(currentOrder);
      const canShortage = canUpdateQuote(currentOrder) && it.procurementStatus !== "received";
      const canQuote = canShortage && (!it.shortageState || (it.replacesPurchaseItemId && it.shortageState === "replacement_pending"));
      const canReceive = canReceiveItem(currentOrder, it);
      const canRemove = canRemoveItem(currentOrder, it);
      const quoteLabel = currentOrder.status === "draft" ? "比價／新增報價" : "補廠商報價";
      const receiptBadge = it.procurementStatus === "received"
        ? '<div style="margin-top:4px"><span class="badge ok">已到貨・' + esc(it.receiptDestination === "inventory" ? "一般庫存" : "客戶專用") + '</span></div>'
        : (it.shortageState ? '<div><span class="badge warn">' + esc(it.shortageState === "waiting" ? "缺貨待補" + (it.shortageExpectedDate ? "・" + it.shortageExpectedDate : "") : "替代品待叫貨") + '</span></div>' : currentOrder.status === "ordered" || currentOrder.status === "partial"
          ? '<div style="margin-top:4px"><span class="badge info">等待到貨</span></div>' : "");
      const actions =
        '<button type="button" class="btn btn-ghost btn-sm" data-poi-act="replace-product" data-id="' + esc(it.id) + '"' +
          (canShortage ? "" : ' disabled title="已到貨或已結束的品項不能直接更換"') + '>更換商品</button> ' +
        (canShortage ? '<button type="button" class="btn btn-ghost btn-sm" data-poi-act="shortage" data-id="' + esc(it.id) + '">缺貨／換貨</button> ' : "") +
        (canQuote ? '<button type="button" class="btn btn-primary btn-sm" data-poi-act="quote" data-id="' + esc(it.id) + '">' + quoteLabel + '</button> ' : "") +
        (canReceive ? '<button type="button" class="btn btn-ghost btn-sm secondary-action" data-poi-act="receive" data-id="' + esc(it.id) + '">登記到貨</button> ' : "") +
        (it.procurementStatus === "received" ? '<button type="button" class="btn btn-ghost btn-sm secondary-action" data-poi-act="destination" data-id="' + esc(it.id) + '">修改用途</button> ' : "") +
        (canRemove ? '<button type="button" class="btn btn-ghost btn-sm danger-action" data-poi-act="rm" data-id="' + esc(it.id) + '">' + (canEdit ? "移除" : "取消叫貨") + '</button>' : "");
      const hl = highlightId && String(it.id) === String(highlightId) ? " ui-enter-soft" : "";
      return (
        '<tr class="' + hl.trim() + '" data-poi-row="' + esc(it.id) + '">' +
        "<td>" + esc(it.requestText || "—") + "</td>" +
        "<td>" + esc(itemSpec(it) || "—") + "</td>" +
        "<td>" + esc(itemVendor(it) || "—") + "</td>" +
        '<td style="text-align:right">' + esc(fmtNT(itemPrice(it))) + "</td>" +
        '<td style="text-align:right">' + esc(String(it.quantity)) + "</td>" +
        '<td style="text-align:right">' + esc(fmtNT(itemSubtotal(it))) + "</td>" +
        "<td class=\"nowrap\">" + esc(fmtDate(it.quotedAt)) + "</td>" +
        "<td>" + tip + receiptBadge + "</td>" +
        "<td>" + esc(it.itemNote || "") + "</td>" +
        '<td style="text-align:right;white-space:nowrap">' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;min-width:180px;max-width:280px">' + (actions || "—") + '</div>' +
        "</td></tr>"
      );
    }).join("");
    lastAddedItemId = null;
    schedulePurchasePreview();
  }

  function replacementMessage(message) {
    const status = el("poReplaceMessage");
    status.textContent = message;
    status.hidden = !message;
  }

  function renderReplacementMatches() {
    const name = el("poReplaceName").value.trim();
    replacementDraft.name = name;
    const terms = name.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = el("poReplaceMatches");
    matches.replaceChildren();
    matches.hidden = true;
    if (name.length < 2) return;
    const shown = new Set();
    for (const item of replacementDraft.catalog) {
      const title = String(item.name || "").trim();
      const category = String(item.category || "").trim();
      const spec = String(item.spec || "").trim();
      const label = spec && title && !title.includes(spec) ? title + " " + spec : title || spec;
      const searchText = [label, category, item.sku, item.model].join(" ").toLowerCase();
      const key = category + "|" + label;
      if (!label || label.length > 500 || shown.has(key) || !terms.every(term => searchText.includes(term))) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn-ghost";
      button.textContent = [category, label].filter(Boolean).join("｜");
      button.addEventListener("click", () => {
        el("poReplaceName").value = label;
        replacementDraft.name = label;
        if (category) el("poReplaceCategory").value = category;
        matches.hidden = true;
        el("poReplaceCategory").focus();
      });
      matches.appendChild(button);
      shown.add(key);
      if (shown.size === 6) break;
    }
    matches.hidden = shown.size === 0;
  }

  function openProductReplacement(itemId) {
    if (purchaseOperationBusy || !currentOrder || replacementDraft) return;
    if (purchaseGuard?.dirty?.() || purchaseUnsyncedId === currentOrder.id || !currentOrder.cloudUpdatedAt) {
      return showMsg("請先儲存並同步叫貨單，再更換商品。", 5000);
    }
    const item = currentOrder.items.find(row => row.id === itemId);
    if (!item || !canUpdateQuote(currentOrder) || item.procurementStatus === "received") return;
    const source = (window.DK?.getOrders?.() || []).find(order => String(order.id) === item.sourceSalesOrderId);
    if (source && (!["confirmed", "paid"].includes(source.status) || source.delivery_status === "delivered" || source.shipped_at || source.delivered_at)) {
      return showMsg("來源訂單須已確認且尚未交付，已交付請使用退換貨流程。", 5000);
    }
    const catalog = [...(window.DK?.getItems?.() || []), ...(window.DK?.getInventory?.() || [])];
    const needsConfirmation = item.shortageState !== "replacement_pending" &&
      (item.procurementStatus === "ordered" || ["ordered", "partial"].includes(currentOrder.status));
    const category = el("poReplaceCategory");
    const categories = new Set([...(window.DK?.getInventoryCategories?.() || []),
      ...Array.from(el("poItemCategory")?.options || [], option => option.value), item.category,
      ...catalog.map(row => String(row.category || "").trim())].filter(Boolean));
    category.replaceChildren(new Option("選擇類別", ""), ...Array.from(categories, value => new Option(value, value)));
    replacementDraft = { order: currentOrder, item, source, catalog, needsConfirmation, name: "" };
    el("poReplaceForm").reset();
    category.value = item.category;
    el("poReplaceOriginal").textContent = itemSpec(item) + " × " + item.quantity;
    el("poReplaceMatches").hidden = true;
    el("poReplaceConfirmField").hidden = !needsConfirmation;
    replacementMessage("");
    el("poReplaceSave").disabled = false;
    el("poReplaceDialog").showModal();
    el("poReplaceName").focus();
  }

  async function saveProductReplacement(event) {
    event.preventDefault();
    if (!replacementDraft || purchaseOperationBusy || el("poReplaceSave").disabled) return;
    const { order, item, source, needsConfirmation } = replacementDraft;
    const category = el("poReplaceCategory").value;
    const name = el("poReplaceName").value.trim();
    const confirmed = el("poReplaceConfirmed").checked;
    if (!name || !category) return replacementMessage("請選擇商品類別並輸入新商品名稱。");
    if (needsConfirmation && !confirmed) return replacementMessage("請先向原廠商確認取消舊品項。");
    const sourceVersion = source?.updated_at || source?.updatedAt;
    if (item.sourceSalesOrderId && !sourceVersion) return replacementMessage("尚未載入原訂單，請先重新整理後台。");
    const controls = Array.from(el("poReplaceForm").querySelectorAll("input,select,button"));
    purchaseOperationBusy = true;
    controls.forEach(control => { control.disabled = true; });
    let reloadRequired = false;
    replacementMessage("正在同步更換…");
    try {
      const result = await window.DK.upsertPurchaseOrderToSupabase(order, {
        type: "replace_product", purchase_item_id: item.id, name, category,
        supplier_confirmed: confirmed, expected_source_updated_at: sourceVersion || null,
      });
      if (!result?.ok) {
        reloadRequired = !!(result?.resultUnknown || result?.cloudSaved);
        return replacementMessage(result?.error || "儲存結果待確認，請重新載入原單。");
      }
      if (currentOrder?.id === order.id) {
        currentOrder = normalizeOrder(result.order);
        fillEditor(currentOrder.status !== "draft");
        purchaseGuard?.clean();
      }
      renderList();
      renderPurchaseOrdersSyncPanel();
      let refreshed = !source;
      if (source) {
        try { refreshed = !!(await window.DK.fetchV2DataFromSupabase()); } catch (_) {}
      }
      el("poReplaceDialog").close();
      showMsg(source
        ? (refreshed ? "商品已更換，原訂單與叫貨單已同步。" : "商品已在雲端更換。請重新載入後台取得更新的訂單。")
        : "叫貨單商品已更換。", 5000);
    } catch (error) {
      reloadRequired = true;
      replacementMessage("儲存結果待確認，請重新載入原單核對。" + String(error?.message || ""));
    } finally {
      purchaseOperationBusy = false;
      controls.forEach(control => { control.disabled = false; });
      el("poReplaceSave").disabled = reloadRequired;
    }
  }

  function openShortage(itemId) {
    if (!currentOrder || purchaseOperationBusy) return;
    if (purchaseGuard?.dirty?.() || purchaseUnsyncedId === currentOrder.id) return showMsg("請先儲存叫貨單並確認同步成功，再處理缺貨。", 5000);
    const item = currentOrder.items.find(it => String(it.id) === String(itemId));
    if (!item || !canUpdateQuote(currentOrder) || item.procurementStatus === "received") return;
    if (!window.DKPurchaseShortage) return showMsg("缺貨處理功能尚未載入，請重新整理。",4000);
    const orderId = currentOrder.id;
    window.DKPurchaseShortage.open({order:JSON.parse(JSON.stringify(currentOrder)),item:JSON.parse(JSON.stringify(item)),quotes:loadQuotes(),
      isBusy:()=>purchaseOperationBusy,setBusy:value=>{purchaseOperationBusy=value;},
      onSaved:async saved=>{
        if(currentOrder?.id===orderId){currentOrder=normalizeOrder(saved);fillEditor(currentOrder.status!=="draft");purchaseGuard?.clean();}
        renderList();renderPurchaseOrdersSyncPanel();showMsg("缺貨處理已儲存；原紀錄保留，可展開「缺貨／更換紀錄」查詢。",5000);
      }});
  }

  function purchaseStatusText(order) {
    const waiting=(order.items||[]).filter(it=>it.shortageState==="waiting").length;
    const pending=(order.items||[]).filter(it=>it.shortageState==="replacement_pending").length;
    return (STATUS_LABEL[order.status]||order.status)+(waiting?"・缺貨待補 "+waiting+" 項":"")+(pending?"・替代品待叫貨 "+pending+" 項":"");
  }

  function renderShortageHistory() {
    const host=el("poShortageHistoryRows"), panel=el("poShortageHistory");
    if(!host||!panel)return;
    const history=currentOrder?.shortageHistory||[];
    panel.hidden=!history.length;
    const describe = item => [itemSpec(item), "× " + (item.quantity || "—"), item.category,
      itemVendor(item), itemPrice(item) != null ? fmtNT(itemPrice(item)) + "／件" : ""].filter(Boolean).join(" ");
    host.innerHTML = history.map((entry, index) => {
      const title = window.DKPurchaseShortage?.labels[entry.mode] || entry.mode;
      const time = String(entry.at || "").replace("T", " ").slice(0, 19);
      const next = entry.after ? describe(entry.after) : "已取消採購，客戶需求仍保留";
      const note = [entry.reason, entry.syncSpec ? "已同步客戶訂單規格" : ""].filter(Boolean).join("｜");
      const notice = entry.mode !== "product" || (entry.supplierConfirmed && itemVendor(entry.before || {}))
        ? '<button type="button" class="btn btn-ghost btn-sm" data-shortage-notice="' + index + '">複製廠商異動通知</button>' : "";
      return '<div class="section-card-soft" style="margin-top:8px"><strong>' + esc(title) + '</strong> ' + esc(time) +
        '<p>' + esc(describe(entry.before || {}) + " → " + next) + '</p>' +
        (note ? '<p>' + esc(note) + '</p>' : '') + notice + '</div>';
    }).join("");
  }

  function groupByVendor(order) {
    const map = new Map();
    (order.items || []).forEach(function (it) {
      const v = itemVendor(it) || "未指定廠商";
      if (!map.has(v)) map.set(v, []);
      map.get(v).push(it);
    });
    return map;
  }

  function vendorCopyNote(note, customerNames) {
    return String(note || "").split(/[｜|\r\n]+/).map(function (part) {
      return part.trim();
    }).filter(function (part) {
      return part && !/^(?:來源訂單|客戶(?:姓名|名稱)?)\s*[:：]/.test(part) && customerNames.indexOf(part) === -1;
    }).join("｜");
  }

  function buildVendorText(order, vendorName, items, mode) {
    const inquiry = mode === "inquiry";
    const customerNames = [String(order.sourceCustomerName || "").trim()].concat(order.customerNames || []);
    [order.note].concat((order.items || []).map(function (it) { return it.itemNote; })).forEach(function (note) {
      String(note || "").split(/[｜|\r\n]+/).forEach(function (part) {
        const match = part.trim().match(/^客戶(?:姓名|名稱)?\s*[:：]\s*(.+)$/);
        if (match) customerNames.push(match[1].trim());
      });
    });
    const lines = [];
    lines.push(inquiry ? "DK Computer 詢價（尚未下單）" : "DK Computer 確認叫貨");
    if (order.orderNo) lines.push("單號：" + order.orderNo);
    lines.push("日期：" + fmtDate(order.createdAt || todayYMD()));
    lines.push("");
    lines.push("廠商：" + vendorName);
    lines.push(inquiry ? "以下先詢問價格與庫存，請先不要出貨：" : "以下品項確認訂購，請協助安排：");
    lines.push("");
    items.forEach(function (it, i) {
      let row = (i + 1) + ". " + (itemSpec(it) || it.requestText || "品項") + " × " + it.quantity;
      const p = itemPrice(it);
      if (!inquiry) row += p != null ? "｜報價單價：" + fmtNT(p) : "｜單價待廠商確認";
      lines.push(row);
      const note = vendorCopyNote(it.itemNote, customerNames);
      if (note) lines.push("   品項備註：" + note);
      lines.push("");
    });
    const note = vendorCopyNote(order.note, customerNames);
    if (note) {
      lines.push("整單備註：" + note);
    }
    lines.push("");
    lines.push(inquiry ? "請回覆各品項單價、是否有貨及預計到貨時間；確認後會再統一叫貨，謝謝。" : "請回覆接單確認及預計到貨時間；如有缺貨或價格異動，請先告知，勿自行替換，謝謝。");
    return lines.join("\n");
  }

  // Only pending lines enter a new vendor batch; copying never changes business data.
  function vendorBatchRows(orders) {
    const groups = new Map();
    orders.forEach(function (order) {
      if (poIsDeleted(order) || ["cancelled", "received"].includes(order.status)) return;
      (order.items || []).forEach(function (it) {
        if (it.shortageState === "waiting" || (order.status === "ordered" && it.shortageState !== "replacement_pending")) return;
        if ((it.procurementStatus || "pending") !== "pending") return;
        const vendor = itemVendor(it) || "未指定廠商";
        if (!groups.has(vendor)) groups.set(vendor, []);
        groups.get(vendor).push({ order: order, item: it });
      });
    });
    return groups;
  }

  let vendorBatchSnapshot = "";
  function openVendorBatch() {
    const orders = loadOrders();
    vendorBatchSnapshot = JSON.stringify(orders);
    const host = el("poVendorBatchRows");
    host.innerHTML = "";
    vendorBatchRows(orders).forEach(function (rows, vendor) {
      const section = document.createElement("section");
      section.className = "po-vendor-block card";
      section.innerHTML = "<h4>" + esc(vendor) + "</h4>" + rows.map(function (row, i) {
        return '<label style="display:block;margin:10px 0"><input type="checkbox" data-batch-index="' + i + '"> ' + esc(itemSpec(row.item)) + " × " + esc(row.item.quantity) + "<span class=\"muted small\">（" + esc(row.order.orderNo) + "）</span></label>";
      }).join("") + '<div class="actions"><button type="button" class="btn btn-ghost" data-batch-mode="inquiry">複製勾選詢價</button><button type="button" class="btn btn-primary" data-batch-mode="order">複製勾選確認叫貨</button></div>';
      section.addEventListener("click", async function (event) {
        const button = event.target.closest("[data-batch-mode]");
        if (!button) return;
        const message = el("poVendorBatchMsg");
        if (JSON.stringify(loadOrders()) !== vendorBatchSnapshot) {
          message.textContent = "叫貨資料已變更，請關閉後重新開啟彙整，再核對品項。";
          return;
        }
        const selected = Array.from(section.querySelectorAll("input:checked")).map(input => rows[Number(input.dataset.batchIndex)]);
        if (!selected.length) { message.textContent = "請先勾選要傳給這間廠商的品項。"; return; }
        const inquiry = button.dataset.batchMode === "inquiry";
        if (!inquiry && (!itemVendor(selected[0].item) || selected.some(row => !itemPrice(row.item)))) {
          message.textContent = "請先指定廠商並採用報價，再複製確認叫貨；尚未報價可先複製詢價。";
          return;
        }
        const combined = { createdAt: todayYMD(), items: selected.map(row => row.item), customerNames: orders.map(order => order.sourceCustomerName) };
        const ok = await copyText(buildVendorText(combined, vendor, combined.items, inquiry ? "inquiry" : "order"));
        message.textContent = ok ? "已複製「" + vendor + "」" + selected.length + " 項" + (inquiry ? "詢價文字；尚未下單。" : "確認叫貨文字；傳給廠商後，請回原叫貨單登記已叫貨。") : "複製失敗，請重試。";
      });
      host.appendChild(section);
    });
    if (!host.children.length) host.textContent = "目前沒有待叫貨品項；已叫貨、已到貨及已取消不列入。";
    el("poVendorBatchMsg").textContent = "";
    el("poVendorBatchModal").hidden = false;
    el("poVendorBatchCloseBtn").focus();
  }

  function pendingVendorCopyItems(order, items = order.items || []) {
    if (order.status === "draft" || !order.shortageHistory?.some(entry => entry.mode === "product")) return items;
    return items.filter(item => item.shortageState === "replacement_pending" && item.procurementStatus === "pending");
  }

  function buildAllText(order) {
    const groups = groupByVendor({ ...order, items: pendingVendorCopyItems(order) });
    const chunks = [];
    groups.forEach(function (items, vendor) {
      chunks.push(buildVendorText(order, vendor, items));
      chunks.push("--------------------");
    });
    return chunks.join("\n");
  }

  function readyForConfirmedText(items) {
    if (items.some(it => it.shortageState === "waiting")) { showMsg("含缺貨待補品項，請先確認供貨，或使用按廠商彙整只勾選本次要叫貨的品項。",5000); return false; }
    if (!items.length) {
      showMsg("目前沒有可複製確認叫貨的品項。", 5000);
      return false;
    }
    if (items.some(it => !itemVendor(it) || itemPrice(it) == null)) {
      showMsg("請先指定廠商並採用報價，再複製確認叫貨；尚未報價請使用「複製詢價」。", 5000);
      return false;
    }
    return true;
  }

  async function copyText(text) {
    const t = String(text || "");
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(t);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement("textarea");
      ta.value = t;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return !!ok;
    } catch (_) {
      return false;
    }
  }

  function renderVendorGroups() {
    const wrap = el("poVendorGroups");
    if (!wrap || !currentOrder) return;
    const groups = groupByVendor(currentOrder);
    if (!groups.size) {
      wrap.innerHTML = '<p class="muted">尚無品項可分組</p>';
      return;
    }
    let html = "";
    groups.forEach(function (items, vendor) {
      let sub = 0;
      let has = false;
      const rows = items.map(function (it) {
        const p = itemPrice(it);
        if (p != null) {
          sub += p * (Number(it.quantity) || 0);
          has = true;
        }
        return "<li>" + esc(itemSpec(it) || it.requestText) + " × " + esc(String(it.quantity)) +
          (p != null ? "（參考 " + esc(fmtNT(p)) + "）" : "") + "</li>";
      }).join("");
      html +=
        '<div class="po-vendor-block card" style="margin-bottom:10px" data-vendor="' + esc(vendor) + '">' +
        "<h4 class=\"h3\">" + esc(vendor) + "</h4>" +
        "<ul>" + rows + "</ul>" +
        '<div class="muted">小計：' + esc(has ? fmtNT(sub) : "—") + "</div>" +
        '<div class="actions" style="margin-top:8px">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-po-vg="inquiry" data-vendor="' + esc(vendor) + '">複製詢價（未下單）</button> ' +
        '<button type="button" class="btn btn-primary btn-sm" data-po-vg="copy" data-vendor="' + esc(vendor) + '">複製確認叫貨</button> ' +
        '<button type="button" class="btn btn-ghost btn-sm" data-po-vg="print" data-vendor="' + esc(vendor) + '">列印此廠商</button>' +
        "</div></div>";
    });
    wrap.innerHTML = html;
  }

  function renderQuoteResultPage() {
    const box = el("poSearchResults");
    if (!box) return;
    const total = lastSearchRows.length;
    const levelTitle = { high: "高度符合", partial: "部分符合", other: "其他可能相關" };
    if (!total) {
      box.innerHTML = '<p class="muted">沒有符合的歷史報價。可改關鍵字，或手動加入。</p>';
      box.hidden = false;
      return;
    }
    const totalPages = Math.max(1, Math.ceil(total / QUOTE_PAGE_SIZE));
    if (quotePage > totalPages) quotePage = totalPages;
    if (quotePage < 1) quotePage = 1;
    const start = (quotePage - 1) * QUOTE_PAGE_SIZE;
    const pageRows = lastSearchRows.slice(start, start + QUOTE_PAGE_SIZE);
    const groups = { high: [], partial: [], other: [] };
    pageRows.forEach(function (row) {
      if (groups[row.level]) groups[row.level].push(row);
    });
    let html = '<div class="po-search-heading">搜尋歷史報價結果</div>';
    ["high", "partial", "other"].forEach(function (lv) {
      const arr = groups[lv];
      if (!arr.length) return;
      const allCount = lastSearchRows.filter(function (r) { return r.level === lv; }).length;
      html += '<div class="po-result-group"><div class="po-result-group-title">' + esc(levelTitle[lv]) + "（" + allCount + "）</div>";
      html += '<div class="po-quote-cards">';
      arr.forEach(function (row) {
        const age = ageLabel(row.days);
        const added = isQuoteInCurrentCart(row.quote.id);
        const btnClass = added ? "btn btn-ghost btn-sm po-pick-added" : "btn btn-primary btn-sm";
        const btnLabel = added ? "✓ 目前採用" : "採用此報價";
        html +=
          '<div class="po-quote-card">' +
          '<div class="po-quote-card-top">' +
          '<span class="badge ' + (lv === "high" ? "ok" : lv === "partial" ? "warn" : "tag") + '">' + esc(levelTitle[lv]) + "</span>" +
          '<span class="badge ' + age.tone + '">' + esc(age.text) + "</span>" +
          "</div>" +
          '<div class="po-quote-card-vendor">' + esc(row.quote.vendor || "—") + "</div>" +
          '<div class="po-quote-card-spec">' + esc(row.name) + "</div>" +
          '<div class="po-quote-card-meta">' + esc(row.quote.category || "—") + " · " + esc(fmtDate(row.quote.date)) + "</div>" +
          (row.quote.note ? '<div class="po-quote-card-note muted small">' + esc(row.quote.note) + "</div>" : "") +
          '<div class="po-quote-card-row">' +
          '<div class="po-quote-card-price">' + (row.price == null ? '<span class="muted">價格未確認</span>' : esc(fmtNT(row.price))) + "</div>" +
          '<button type="button" class="' + btnClass + '" data-po-pick="' + esc(row.quote.id) + '">' + btnLabel + "</button>" +
          "</div></div>";
      });
      html += "</div></div>";
    });
    if (total > QUOTE_PAGE_SIZE) {
      html +=
        '<div class="po-quote-pager">' +
        '<button type="button" class="btn btn-ghost po-quote-pager-btn" data-po-quote-page="prev"' + (quotePage <= 1 ? " disabled" : "") + ">上一頁</button>" +
        '<span class="po-quote-pager-status">第 ' + quotePage + " / " + totalPages + " 頁</span>" +
        '<button type="button" class="btn btn-ghost po-quote-pager-btn" data-po-quote-page="next"' + (quotePage >= totalPages ? " disabled" : "") + ">下一頁</button>" +
        "</div>";
    }
    html = annotateLowBadges(html, lastSearchRows.filter(function (r) { return r.level === "high"; }));
    box.innerHTML = html;
    box.hidden = false;
  }

  function searchQuotes(query) {
    const q = String(query || "").trim();
    const summary = el("poCompareSummary");
    const box = el("poSearchResults");
    if (!box) return;
    if (!q) {
      box.hidden = true;
      if (summary) summary.hidden = true;
      box.innerHTML = "";
      lastSearchRows = [];
      quotePage = 1;
      return;
    }
    const quotes = loadQuotes();
    const buckets = { high: [], partial: [], other: [] };
    quotes.forEach(function (quote) {
      const level = matchLevel(q, quote);
      if (!level) return;
      const price = toNum(quote.price);
      if (price == null || price <= 0) return;
      const days = daysAgo(quote.date);
      buckets[level].push({
        quote: quote,
        level: level,
        price: price,
        days: days,
        name: displayName(quote),
      });
    });

    function sortBucket(arr) {
      arr.sort(function (a, b) {
        const ap = a.price == null ? 1 : 0;
        const bp = b.price == null ? 1 : 0;
        if (ap !== bp) return ap - bp;
        if (a.price != null && b.price != null && a.price !== b.price) return a.price - b.price;
        return String(b.quote.date || "").localeCompare(String(a.quote.date || ""));
      });
    }
    sortBucket(buckets.high);
    sortBucket(buckets.partial);
    sortBucket(buckets.other);
    lastSearchRows = buckets.high.concat(buckets.partial, buckets.other);
    quotePage = 1;

    renderCompareSummary(buckets.high, summary);
    renderQuoteResultPage();
  }

  function annotateLowBadges(html, highRows) {
    // 在摘要已處理；表格內額外標籤透過 summary，這裡簡化回傳
    return html;
  }

  function renderCompareSummary(highRows, summaryEl) {
    if (!summaryEl) return;
    const valid = highRows.filter(function (r) { return r.price != null; });
    const recent = valid.filter(function (r) { return r.days != null && r.days <= 30; });
    if (!highRows.length) {
      summaryEl.hidden = false;
      summaryEl.innerHTML = '<div class="muted">尚無高度符合結果。</div>';
      return;
    }
    // 各廠商最新有效報價（摘要用）
    const byVendor = new Map();
    valid.forEach(function (r) {
      const v = String(r.quote.vendor || "").trim() || "（未填廠商）";
      const cur = byVendor.get(v);
      if (!cur || String(r.quote.date || "") > String(cur.quote.date || "")) byVendor.set(v, r);
    });
    const vendorLatest = Array.from(byVendor.values()).sort(function (a, b) { return a.price - b.price; });

    let recentLow = null;
    recent.forEach(function (r) {
      if (!recentLow || r.price < recentLow.price) recentLow = r;
    });
    let histLow = null;
    valid.forEach(function (r) {
      if (!histLow || r.price < histLow.price) histLow = r;
    });

    let html = '<div class="po-summary-card">';
    if (recentLow) {
      html += "<div><strong>近期最低：</strong>" + esc(recentLow.quote.vendor) + "｜" + esc(recentLow.name) +
        "｜" + esc(fmtNT(recentLow.price)) + "｜" + esc(ageLabel(recentLow.days).text) +
        ' <span class="badge ok">近期最低</span></div>';
    } else {
      html += "<div class=\"muted\">尚無近期報價，請向廠商重新詢價。</div>";
    }
    if (vendorLatest[1]) {
      html += "<div><strong>第二低（各廠最新）：</strong>" + esc(vendorLatest[1].quote.vendor) + "｜" +
        esc(vendorLatest[1].name) + "｜" + esc(fmtNT(vendorLatest[1].price)) + "</div>";
    }
    if (vendorLatest[0] && vendorLatest[1] && vendorLatest[0].price != null && vendorLatest[1].price != null) {
      html += "<div><strong>價差：</strong>" + esc(fmtNT(vendorLatest[1].price - vendorLatest[0].price)) + "</div>";
    }
    if (histLow && (!recentLow || histLow.quote.id !== recentLow.quote.id)) {
      html += "<div><strong>歷史最低：</strong>" + esc(histLow.quote.vendor) + "｜" + esc(histLow.name) +
        "｜" + esc(fmtNT(histLow.price)) + ' <span class="badge warn">歷史最低</span></div>';
    }
    const vendors = new Set(highRows.map(function (r) { return String(r.quote.vendor || ""); }));
    html += "<div class=\"muted\">歷史報價筆數：" + highRows.length + "｜涉及廠商：" + vendors.size + "</div>";
    html += '<div class="muted small">請選擇報價。</div>';
    html += "</div>";
    summaryEl.innerHTML = html;
    summaryEl.hidden = false;
  }

  function pickQuote(quoteId) {
    if (purchaseOperationBusy) return showMsg("前一筆採購作業處理中，請稍候", 3500);
    if (!currentOrder || !isEditable(currentOrder)) {
      showMsg("僅編輯中可加入／變更品項");
      return;
    }
    const row = lastSearchRows.find(function (r) { return String(r.quote.id) === String(quoteId); });
    if (!row) {
      showMsg("找不到該報價");
      return;
    }
    const q = row.quote;
    const qty = Math.max(1, Math.floor(Number((el("poItemQty") && el("poItemQty").value) || 1)));
    const requestText = String((el("poRequestText") && el("poRequestText").value) || "").trim() || displayName(q);
    const category = String((el("poItemCategory") && el("poItemCategory").value) || q.category || "");
    const itemNote = String((el("poItemNote") && el("poItemNote").value) || "");
    const price = toNum(q.price);

    const item = normalizeItem({
      id: editingItemId || uid("poi"),
      requestText: requestText,
      category: category,
      quantity: qty,
      selectedVendor: String(q.vendor || ""),
      selectedQuoteId: String(q.id),
      selectedSpec: displayName(q),
      selectedUnitPrice: price,
      quotedAt: String(q.date || "").slice(0, 10),
      manualVendor: "",
      manualUnitPrice: null,
      itemNote: itemNote,
    });

    if (editingItemId) {
      const idx = currentOrder.items.findIndex(function (x) { return x.id === editingItemId; });
      if (idx >= 0) currentOrder.items[idx] = item;
      else currentOrder.items.push(item);
    } else {
      currentOrder.items.push(item);
    }
    editingItemId = null;
    lastAddedItemId = item.id;
    showMsg("已採用此廠商報價（記得儲存叫貨單）", 2500);
    renderCurrentPick(item);
    renderItems();
    renderVendorGroups();
    refreshVisibleQuoteResults();
  }

  function addManualItem() {
    if (purchaseOperationBusy) return showMsg("前一筆採購作業處理中，請稍候", 3500);
    if (!currentOrder || !isEditable(currentOrder)) {
      showMsg("僅編輯中可加入品項");
      return;
    }
    const vendor = String((el("poManualVendor") && el("poManualVendor").value) || "").trim();
    const requestText = String((el("poRequestText") && el("poRequestText").value) || "").trim();
    const qty = Math.max(1, Math.floor(Number((el("poItemQty") && el("poItemQty").value) || 1)));
    if (!requestText) return showMsg("請填需求規格");

    const item = normalizeItem({
      id: uid("poi"),
      requestText: requestText,
      category: String((el("poItemCategory") && el("poItemCategory").value) || ""),
      quantity: qty,
      selectedVendor: vendor,
      selectedQuoteId: null,
      selectedSpec: requestText,
      selectedUnitPrice: null,
      quotedAt: "",
      manualVendor: vendor,
      manualUnitPrice: null,
      quoteStatus: "pending",
      itemNote: String((el("poItemNote") && el("poItemNote").value) || ""),
    });
    currentOrder.items.push(item);
    editingItemId = null;
    lastAddedItemId = item.id;
    if (el("poManualBox")) el("poManualBox").hidden = true;
    showMsg("已加入等待報價品項（記得儲存叫貨單）", 3000);
    renderCurrentPick(item);
    renderItems();
    renderVendorGroups();
    refreshVisibleQuoteResults();
  }

  function quoteModalMessage(text, isError) {
    const box = el("poQuoteMsg");
    if (!box) return;
    box.hidden = !text;
    box.textContent = String(text || "");
    box.classList.toggle("warning-number", !!isError);
  }

  function resetQuoteModalLookup() {
    const results = el("poQuoteCoolpcResults");
    const msg = el("poQuoteCoolpcMsg");
    if (results) {
      results.hidden = true;
      results.innerHTML = "";
    }
    if (msg) {
      msg.hidden = true;
      msg.textContent = "";
    }
  }

  function closeQuoteModal() {
    quoteDraftBaseline = null;
    const modal = el("poQuoteModal");
    if (modal) modal.hidden = true;
    document.body.classList.remove("po-quote-modal-open");
    quoteModalItemId = null;
    quoteModalMessage("");
    resetQuoteModalLookup();
  }

  function fillQuoteModalSelects(vendor, category) {
    const vendorSel = el("poQuoteVendor");
    const vendors = (bridge().getVendors && bridge().getVendors()) || [];
    const vendorValue = String(vendor || "").trim();
    if (vendorSel) {
      const vendorRows = vendors.slice();
      if (vendorValue && vendorRows.indexOf(vendorValue) === -1) vendorRows.push(vendorValue);
      vendorSel.innerHTML = '<option value="">請選擇廠商</option>' + vendorRows.map(function (v) {
        return '<option value="' + esc(v) + '">' + esc(v) + "</option>";
      }).join("");
      vendorSel.value = vendorValue;
    }

    const categorySel = el("poQuoteCategory");
    const categories = (bridge().getCategories && bridge().getCategories()) || [];
    const categoryValue = String(category || "").trim();
    if (categorySel) {
      const categoryRows = categories.slice();
      if (categoryValue && categoryRows.indexOf(categoryValue) === -1) categoryRows.push(categoryValue);
      categorySel.innerHTML = '<option value="">請選擇品類</option>' + categoryRows.map(function (c) {
        return '<option value="' + esc(c) + '">' + esc(c) + "</option>";
      }).join("");
      categorySel.value = categoryValue;
    }
  }

  function renderQuoteModalHistory(item) {
    const box = el("poQuoteHistory");
    if (!box) return;
    const query = itemSpec(item) || item.requestText || "";
    const category = String(item.category || "").trim();
    const rows = loadQuotes().map(function (q) {
      return { quote: q, level: matchLevel(query, q), price: toNum(q.price), days: daysAgo(q.date) };
    }).filter(function (row) {
      const quoteCategory = String(row.quote.category || "").trim();
      return row.level === "high" && row.price != null && row.price > 0 && row.days != null && row.days >= 0 && row.days <= 30 && (!category || !quoteCategory || quoteCategory === category);
    }).sort(function (a, b) {
      if (a.price !== b.price) return a.price - b.price;
      return String(b.quote.date || "").localeCompare(String(a.quote.date || ""));
    });
    if (!rows.length) {
      box.hidden = false;
      box.innerHTML = '<strong>近 30 天比價：</strong><span class="muted">目前沒有相符的歷史報價，可在下方連續新增多家廠商。</span>';
      return;
    }
    const bestPrice = rows[0].price;
    box.hidden = false;
    box.innerHTML = '<div style="font-weight:700;margin-bottom:8px">近 30 天相符報價（共 ' + esc(String(rows.length)) + ' 筆）</div>' +
      '<div class="table-wrap"><table class="table table-compact"><thead><tr><th>廠商</th><th>日期</th><th style="text-align:right">報價</th><th>庫存</th><th style="text-align:right">操作</th></tr></thead><tbody>' +
      rows.slice(0, 12).map(function (row) {
        const q = row.quote;
        const selected = item.selectedQuoteId && String(item.selectedQuoteId) === String(q.id);
        const low = row.price === bestPrice;
        return '<tr><td>' + esc(q.vendor || "未填廠商") + (low ? ' <span class="badge ok">最低</span>' : '') + '</td>' +
          '<td>' + esc(fmtDate(q.date)) + '</td><td style="text-align:right">' + esc(fmtNT(row.price)) + '</td>' +
          '<td>' + (q.inStock ? '<span class="badge ok">現貨</span>' : '<span class="badge">未確認</span>') + '</td>' +
          '<td style="text-align:right"><button type="button" class="btn btn-sm ' + (selected ? 'btn-primary' : 'btn-ghost') + '" data-poq-apply="' + esc(q.id) + '"' + (selected || purchaseOperationBusy ? ' disabled' : '') + '>' + (selected ? '已採用' : '採用') + '</button></td></tr>';
      }).join("") + '</tbody></table></div><div class="muted small" style="margin-top:8px">最低價只作提示；請依現貨、運送與到貨時間決定最後採用廠商。</div>';
  }

  async function applyQuoteToModalItem(quoteId) {
    if (purchaseOperationBusy) return quoteModalMessage("前一筆採用處理中，請稍候", true);
    if (!currentOrder || !quoteModalItemId || !canUpdateQuote(currentOrder)) return quoteModalMessage("找不到可更新的叫貨品項", true);
    const idx = currentOrder.items.findIndex(function (x) { return String(x.id) === String(quoteModalItemId); });
    if (idx < 0) return quoteModalMessage("找不到可更新的叫貨品項", true);
    const q = loadQuotes().find(function (row) { return String(row.id) === String(quoteId); });
    if (!q || !(toNum(q.price) > 0)) return quoteModalMessage("找不到可採用的廠商報價", true);
    const targetOrder = currentOrder;
    const targetItemId = quoteModalItemId;
    const original = targetOrder.items[idx];
    if (original.procurementStatus === "received") return quoteModalMessage("已到貨品項不可重新採用報價", true);
    const updated = normalizeItem(Object.assign({}, original, {
      category: String(original.replacesPurchaseItemId ? original.category : q.category || original.category || ""),
      selectedVendor: String(q.vendor || ""),
      selectedQuoteId: String(q.id),
      selectedSpec: original.replacesPurchaseItemId ? original.selectedSpec : displayName(q),
      selectedUnitPrice: toNum(q.price),
      quotedAt: String(q.date || "").slice(0, 10),
      manualVendor: "",
      manualUnitPrice: null,
      quoteStatus: "quoted",
      costSyncedAt: "",
    }));
    purchaseOperationBusy = true;
    renderQuoteModalHistory(original);
    const notify = function (text, danger) {
      if (currentOrder && currentOrder.id === targetOrder.id && quoteModalItemId === targetItemId) quoteModalMessage(text, danger);
      else showMsg(targetOrder.orderNo + "：" + text, 6000);
    };
    try {
      targetOrder.items[idx] = updated;
      const saved = await persistAsyncPurchaseOrder(targetOrder);
      if (!saved.ok) return notify("雲端採用結果未確認，請核對原單；" + saved.error, true);
      const successMessage = "已採用 " + updated.selectedVendor + " " + fmtNT(updated.selectedUnitPrice) + (updated.sourceSalesOrderId ? "，並同步訂單成本" : "");
      if (currentOrder?.id === targetOrder.id && quoteModalItemId === targetItemId) {
        closeQuoteModal();
        showMsg(successMessage, 3500);
      } else notify(successMessage, false);
      try { if (window.DK?.fetchV2DataFromSupabase) await window.DK.fetchV2DataFromSupabase(); } catch (_) {}
    } catch (e) {
      notify("採用結果待確認，請重新載入原單核對：" + String(e?.message || e), true);
    } finally {
      purchaseOperationBusy = false;
      const shown = currentOrder?.items?.find(function (it) { return String(it.id) === String(quoteModalItemId); });
      if (shown) { renderCurrentPick(shown); renderQuoteModalHistory(shown); }
    }
  }

  function openQuoteModal(itemId) {
    if (!currentOrder || !canUpdateQuote(currentOrder)) return showMsg("此訂單狀態不可補報價");
    const item = (currentOrder.items || []).find(function (x) { return String(x.id) === String(itemId); });
    if (!item) return showMsg("找不到叫貨品項");
    if (item.procurementStatus === "received") return showMsg("已到貨品項不可重新採用報價", 3500);
    quoteModalItemId = String(item.id);
    const linkedQuote = loadQuotes().find(function (q) {
      return item.selectedQuoteId && String(q.id) === String(item.selectedQuoteId);
    });
    fillQuoteModalSelects(itemVendor(item), item.category);
    if (el("poQuoteDate")) el("poQuoteDate").value = todayYMD();
    if (el("poQuoteSpec")) el("poQuoteSpec").value = itemSpec(item) || item.requestText || "";
    if (el("poQuotePrice")) el("poQuotePrice").value = itemPrice(item) == null ? "" : String(itemPrice(item));
    if (el("poQuoteMarketPrice")) el("poQuoteMarketPrice").value = linkedQuote && toNum(linkedQuote.marketPrice) != null ? String(linkedQuote.marketPrice) : "";
    if (el("poQuoteTaxIncluded")) el("poQuoteTaxIncluded").checked = !!(linkedQuote && linkedQuote.taxIncluded);
    if (el("poQuoteShippingIncluded")) el("poQuoteShippingIncluded").checked = !!(linkedQuote && linkedQuote.shippingIncluded);
    if (el("poQuoteWarranty")) el("poQuoteWarranty").value = linkedQuote ? String(linkedQuote.warranty || "") : "";
    if (el("poQuoteInStock")) el("poQuoteInStock").checked = !!(linkedQuote && linkedQuote.inStock);
    if (el("poQuoteNote")) el("poQuoteNote").value = "";
    if (el("poQuoteItemSummary")) {
      el("poQuoteItemSummary").textContent = (item.requestText || itemSpec(item) || "品項") + "｜數量 " + String(item.quantity || 1);
    }
    quoteModalMessage("");
    resetQuoteModalLookup();
    renderQuoteModalHistory(item);
    const modal = el("poQuoteModal");
    if (modal) modal.hidden = false;
    document.body.classList.add("po-quote-modal-open");
    quoteDraftBaseline = JSON.stringify(quoteDraftSnapshot());
    try { if (el("poQuotePrice")) el("poQuotePrice").focus(); } catch (_) {}
  }

  function renderQuoteModalCoolpcCandidates(result) {
    const results = el("poQuoteCoolpcResults");
    const msg = el("poQuoteCoolpcMsg");
    if (!results) return;
    const candidates = Array.isArray(result && result.candidates) ? result.candidates : [];
    if (!candidates.length) {
      if (msg) {
        msg.hidden = false;
        msg.textContent = "找不到相近商品，請調整規格關鍵字或手動輸入行情價。";
      }
      return;
    }
    if (msg) {
      msg.hidden = false;
      msg.textContent = "找到 " + candidates.length + " 筆候選，請核對完整型號後再套用。";
    }
    results.innerHTML = candidates.map(function (c) {
      const price = Number(c && c.price);
      const eligible = c && c.eligible === true && Number.isFinite(price) && price >= 0;
      return '<div class="po-quote-coolpc-candidate">' +
        '<div><strong>' + esc(String((c && c.title) || "未命名商品")) + '</strong><div class="muted small">原價屋含稅價：' +
        esc(Number.isFinite(price) ? fmtNT(price) : "—") + (c && c.reason ? "｜" + esc(c.reason) : "") + "</div></div>" +
        (eligible
          ? '<button type="button" class="btn btn-primary btn-sm" data-poq-coolpc-price="' + esc(String(price)) + '">套用</button>'
          : '<button type="button" class="btn btn-ghost btn-sm" disabled>條件價不可套用</button>') +
        "</div>";
    }).join("");
    results.hidden = false;
  }

  async function lookupCoolpcForQuoteModal() {
    const targetId = currentOrder?.id;
    const targetItemId = quoteModalItemId;
    const spec = String((el("poQuoteSpec") && el("poQuoteSpec").value) || "").trim();
    const category = String((el("poQuoteCategory") && el("poQuoteCategory").value) || "").trim();
    if (!spec) return quoteModalMessage("請先填品牌／型號／規格", true);
    if (!category) return quoteModalMessage("請先選擇品類", true);
    if (!window.DK || typeof window.DK.lookupCoolpcPrices !== "function") {
      return quoteModalMessage("查價功能尚未載入，請重新整理後再試", true);
    }
    const button = el("poQuoteCoolpcBtn");
    const msg = el("poQuoteCoolpcMsg");
    resetQuoteModalLookup();
    quoteModalMessage("");
    if (msg) {
      msg.hidden = false;
      msg.textContent = "正在查詢原價屋官方含稅價…";
    }
    if (button) {
      button.disabled = true;
      button.textContent = "查詢中…";
    }
    try {
      const result = await window.DK.lookupCoolpcPrices({ query: spec, category: category });
      if (currentOrder?.id !== targetId || quoteModalItemId !== targetItemId
        || String(el("poQuoteSpec")?.value || "").trim() !== spec
        || String(el("poQuoteCategory")?.value || "").trim() !== category) return;
      if (!result || !result.ok) {
        if (msg) msg.textContent = String((result && result.error) || "原價屋查價失敗");
        return;
      }
      renderQuoteModalCoolpcCandidates(result);
    } catch (e) {
      if (currentOrder?.id === targetId && quoteModalItemId === targetItemId && String(el("poQuoteSpec")?.value || "").trim() === spec && msg) msg.textContent = "原價屋查價失敗：" + String((e && e.message) || e || "未知錯誤");
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = "查原價屋";
      }
    }
  }

  async function saveQuoteModal() {
    if (purchaseOperationBusy) return showMsg("前一筆採購作業處理中，請稍候", 3500);
    if (!currentOrder || !quoteModalItemId || !canUpdateQuote(currentOrder)) {
      return quoteModalMessage("找不到可更新的叫貨品項", true);
    }
    const idx = currentOrder.items.findIndex(function (x) { return String(x.id) === String(quoteModalItemId); });
    if (idx < 0) return quoteModalMessage("找不到可更新的叫貨品項", true);
    const date = String((el("poQuoteDate") && el("poQuoteDate").value) || "").trim();
    const vendor = String((el("poQuoteVendor") && el("poQuoteVendor").value) || "").trim();
    const category = String((el("poQuoteCategory") && el("poQuoteCategory").value) || "").trim();
    const spec = String((el("poQuoteSpec") && el("poQuoteSpec").value) || "").trim();
    const price = toNum(el("poQuotePrice") && el("poQuotePrice").value);
    const marketPrice = toNum(el("poQuoteMarketPrice") && el("poQuoteMarketPrice").value);
    const note = String((el("poQuoteNote") && el("poQuoteNote").value) || "").trim();
    if (!date) return quoteModalMessage("請選擇日期", true);
    if (!vendor) return quoteModalMessage("請選擇廠商", true);
    if (!spec) return quoteModalMessage("請填品牌／型號／規格", true);
    if (price == null || price <= 0) return quoteModalMessage("廠商報價必須大於 0", true);
    if (marketPrice != null && marketPrice < 0) return quoteModalMessage("請填正確原價屋行情價", true);
    const createQuote = bridge().createVendorQuote;
    if (typeof createQuote !== "function") return quoteModalMessage("廠商報價模組尚未載入，請重新整理後再試", true);

    const targetOrder = currentOrder;
    const targetItemId = quoteModalItemId;
    const notify = function (text, danger) {
      if (currentOrder?.id === targetOrder.id && quoteModalItemId === targetItemId) quoteModalMessage(text, danger);
      else showMsg(targetOrder.orderNo + "：" + text, 6000);
    };
    purchaseOperationBusy = true;
    const button = el("poQuoteSaveBtn");
    if (button) {
      button.disabled = true;
      button.textContent = "儲存中…";
    }
    quoteModalMessage("正在同步廠商報價與叫貨品項…");
    try {
      const sourceNote = note + (note ? "｜" : "") + "來源：" + currentOrder.orderNo;
      const result = await createQuote({
        date: date,
        vendor: vendor,
        category: category,
        spec: spec,
        price: price,
        marketPrice: marketPrice,
        taxIncluded: !!(el("poQuoteTaxIncluded") && el("poQuoteTaxIncluded").checked),
        shippingIncluded: !!(el("poQuoteShippingIncluded") && el("poQuoteShippingIncluded").checked),
        warranty: String((el("poQuoteWarranty") && el("poQuoteWarranty").value) || "").trim(),
        inStock: !!(el("poQuoteInStock") && el("poQuoteInStock").checked),
        note: sourceNote,
      });
      if (!result || !result.ok || !result.quote) {
        return notify("報價儲存失敗：" + String((result && result.error) || "未知錯誤"), true);
      }
      const q = result.quote;
      if (!currentOrder || currentOrder.id !== targetOrder.id || quoteModalItemId !== targetItemId) {
        return showMsg(targetOrder.orderNo + "：已新增廠商報價" + (result.cloud?.ok ? "並同步雲端" : "，雲端同步未確認，請到廠商報價檢查"), 6000);
      }

      if (el("poQuoteVendor")) el("poQuoteVendor").value = "";
      if (el("poQuotePrice")) el("poQuotePrice").value = "";
      if (el("poQuoteWarranty")) el("poQuoteWarranty").value = "";
      if (el("poQuoteInStock")) el("poQuoteInStock").checked = false;
      if (el("poQuoteTaxIncluded")) el("poQuoteTaxIncluded").checked = false;
      if (el("poQuoteShippingIncluded")) el("poQuoteShippingIncluded").checked = false;
      if (el("poQuoteNote")) el("poQuoteNote").value = "";
      if (result.cloud?.ok) quoteDraftBaseline = JSON.stringify(quoteDraftSnapshot());
      const cloudWarning = !result.cloud?.ok ? "；廠商報價雲端同步失敗，已保留本機資料" : "";
      quoteModalMessage("已新增「" + String(q.vendor || vendor) + "」報價並同步到廠商報價紀錄" + cloudWarning + "。可繼續新增下一家，最後再從上方按『採用』。", !!cloudWarning);
      try { if (el("poQuoteVendor")) el("poQuoteVendor").focus(); } catch (_) {}
    } catch (e) {
      notify("報價儲存失敗：" + String((e && e.message) || e || "未知錯誤"), true);
    } finally {
      purchaseOperationBusy = false;
      if (button) {
        button.disabled = false;
        button.textContent = "新增這筆廠商報價";
      }
      const shown = currentOrder?.items?.find(function (it) { return String(it.id) === String(quoteModalItemId); });
      if (shown) {
        renderQuoteModalHistory({
          ...shown,
          selectedSpec: String(el("poQuoteSpec")?.value || ""),
          category: String(el("poQuoteCategory")?.value || ""),
        });
      }
    }
  }

  function receiveModalMessage(text, danger) {
    const node = el("poReceiveMsg");
    if (!node) return;
    node.hidden = !text;
    node.textContent = String(text || "");
    node.classList.toggle("danger-text", !!danger);
  }

  function closeReceiveModal() {
    receiveModalItemId = null;
    receiveModalMode = "receive";
    if (el("poReceiveSerials")) { el("poReceiveSerials").value = ""; el("poReceiveSerials").disabled = false; }
    const modal = el("poReceiveModal");
    if (modal) modal.hidden = true;
    document.body.classList.remove("po-quote-modal-open");
    receiveModalMessage("");
  }

  function fillReceiveInventoryItems() {
    const select = el("poReceiveInventoryItem");
    if (!select) return;
    let items = [];
    try { items = window.DK && typeof window.DK.getItems === "function" ? window.DK.getItems() : []; } catch (_) {}
    items = (Array.isArray(items) ? items : []).slice().sort(function (a, b) {
      return String(a.name || a.sku || "").localeCompare(String(b.name || b.sku || ""), "zh-Hant");
    });
    select.innerHTML = '<option value="__auto__">自動建立新庫存品項（建議）</option>' + items.map(function (it) {
      const label = [it.sku, it.name, it.spec].filter(Boolean).join("｜") + "（現有 " + String(Number(it.qty_on_hand) || 0) + "）";
      return '<option value="' + esc(it.id) + '">' + esc(label) + '</option>';
    }).join("");
  }

  function toggleReceiveInventoryField() {
    const field = el("poReceiveInventoryField");
    const destination = String((el("poReceiveDestination") && el("poReceiveDestination").value) || "customer");
    if (field) field.hidden = receiveModalMode === "destination" || destination !== "inventory";
  }

  function guidedPlan(itemIds) {
    return window.DKPurchaseBatch.plan(currentOrder, {
      destination: "auto", priceOf: itemPrice, requireVendor: true, itemIds,
      orders: window.DK?.getOrders?.() || [], allowCompleted: true,
    });
  }

  function openGuidedReceipt() {
    if (purchaseOperationBusy || !currentOrder || !window.stage7IsAdminRole?.()) return;
    if (purchaseGuard?.dirty?.() || purchaseUnsyncedId === currentOrder.id || !currentOrder.cloudUpdatedAt)
      return showMsg("請先儲存叫貨單並確認雲端同步。");
    const plan = guidedPlan(new Set(currentOrder.items.filter(it => canReceiveItem(currentOrder, it)).map(it => String(it.id))));
    const rows = plan.ready.map(row => ({
      ...row, units: [], skipped: false, issues: plan.rowIssues.get(row.id),
    }));
    if (!rows.length) return showMsg("目前沒有可掃碼到貨的品項。");
    guidedReceipt = { orderId: currentOrder.id, orderNo: currentOrder.orderNo, version: currentOrder.cloudUpdatedAt, rows, index: 0, actions: [], finished: false };
    el("poReceiveScanDialog").showModal();
    renderGuidedReceipt();
  }

  function closeGuidedReceipt() {
    if (!guidedReceipt || purchaseOperationBusy) return;
    if (!guidedReceipt.finished && guidedReceipt.rows.some(row => row.units.length) &&
      !window.confirm("已掃描的序號尚未登記。確定關閉？")) return;
    el("poReceiveScanDialog").close();
    guidedReceipt = null;
  }

  function renderGuidedReceipt(status) {
    const { orderNo, rows, index, actions, finished } = guidedReceipt;
    const row = rows[index];
    const total = rows.reduce((sum, entry) => sum + entry.quantity, 0);
    const collected = rows.reduce((sum, entry) => sum + entry.units.length, 0);
    const progress = finished ? "本次登記結果" : "已收集 " + collected + "／" + total + " 件";
    el("poReceiveScanProgress").textContent = orderNo + "｜" + progress;
    el("poReceiveScanStep").hidden = !row || finished;
    el("poReceiveScanReview").hidden = !!row || finished;
    el("poReceiveScanStatus").textContent = status || "";
    el("poReceiveScanSave").hidden = !!row || finished || !collected;
    el("poReceiveScanUndo").disabled = !actions.length || finished;
    el("poReceiveScanClose").disabled = purchaseOperationBusy;
    if (finished) {
      el("poReceiveScanClose").focus();
      return;
    }
    if (row) {
      const blocked = row.issues.length > 0;
      el("poReceiveScanItem").textContent =
        "品項 " + (index + 1) + "／" + rows.length + "｜" + row.name +
        (blocked ? "" : "｜第 " + (row.units.length + 1) + "／" + row.quantity + " 件");
      el("poReceiveScanCode").value = "";
      for (const id of ["poReceiveScanCode", "poReceiveScanAdd", "poReceiveScanNoSerial"]) el(id).disabled = blocked;
      if (blocked) el("poReceiveScanStatus").textContent = row.issues.join("；") + "。請先跳過，稍後補齊資料。";
      el(blocked ? "poReceiveScanSkip" : "poReceiveScanCode").focus();
      return;
    }
    el("poReceiveScanReview").innerHTML = rows.map(row =>
      "<li>" + esc(row.name) + "｜本次到貨 " + row.units.length + "／" + row.quantity +
      (row.units.length ? "（" + esc(row.units.map(serial => serial || "無序號").join("、")) + "）" : "") + "</li>"
    ).join("");
    el(collected ? "poReceiveScanSave" : "poReceiveScanClose").focus();
  }

  function guideAction(action) {
    if (purchaseOperationBusy || !guidedReceipt || guidedReceipt.finished) return;
    const row = guidedReceipt.rows[guidedReceipt.index];
    if (!row || (action !== "skip" && row.issues.length)) return;
    let serial = "";
    if (action === "scan") {
      const field = el("poReceiveScanCode");
      const parsed = window.DKStoreScanCode?.parse(field.value);
      serial = parsed?.serial || parsed?.code || "";
      const used = guidedReceipt.rows.some(entry => entry.units.some(code => code && code.toUpperCase() === serial.toUpperCase()));
      if (!serial || used) {
        el("poReceiveScanStatus").textContent = used ? "這個 S/N 本次已掃過，請掃另一件。" : "請切換英文輸入法，再掃描有效的 S/N。";
        field.focus();
        field.select();
        return;
      }
    }
    guidedReceipt.actions.push({ index: guidedReceipt.index, action });
    if (action === "skip") row.skipped = true;
    else row.units.push(serial);
    if (row.skipped || row.units.length === row.quantity) guidedReceipt.index += 1;
    renderGuidedReceipt(serial ? "已收集 " + serial : action === "no-serial" ? "已收集 1 件無序號品項" : "");
  }

  function undoGuideAction() {
    if (!guidedReceipt || purchaseOperationBusy || guidedReceipt.finished) return;
    const previous = guidedReceipt.actions.pop();
    if (!previous) return;
    guidedReceipt.index = previous.index;
    const row = guidedReceipt.rows[previous.index];
    if (previous.action === "skip") row.skipped = false;
    else row.units.pop();
    renderGuidedReceipt("已撤回上一步。");
  }

  async function saveGuidedReceipt() {
    if (purchaseOperationBusy || !guidedReceipt || guidedReceipt.finished || !window.stage7IsAdminRole?.()) return;
    if (currentOrder?.id !== guidedReceipt.orderId || currentOrder.cloudUpdatedAt !== guidedReceipt.version || purchaseGuard?.dirty?.())
      return showMsg("叫貨單已變更，請關閉掃碼視窗並重新核對。");
    if (guidedReceipt.index < guidedReceipt.rows.length) return;
    const selected = new Map(guidedReceipt.rows.filter(row => row.units.length).map(row => [row.id, row.units]));
    if (!selected.size) return;
    const batch = guidedPlan(new Set(selected.keys()));
    if (batch.issues.length || batch.ready.length !== selected.size) {
      el("poReceiveScanStatus").textContent = batch.issues.join("；") || "品項已變更，請重新核對。";
      return;
    }
    const reviewedClosedSource = batch.reviews.length > 0;
    if (reviewedClosedSource && !window.confirm("含已交付或完成的來源訂單。請先確認這些零件尚未入庫，再繼續補登。")) return;
    for (const entry of batch.ready) {
      const units = selected.get(entry.id);
      entry.receivedQuantity = units.length;
      entry.serials = units.filter(Boolean);
    }

    const target = currentOrder;
    purchaseOperationBusy = true;
    for (const id of ["poReceiveScanSave", "poReceiveScanClose", "poReceiveScanUndo"]) el(id).disabled = true;
    const status = el("poReceiveScanStatus");
    status.textContent = "正在登記到貨…";
    let message;
    try {
      const result = await window.DKPurchaseBatch.run(target, batch, {
        date: todayYMD(), reviewedClosedSource, receive: window.stage7ReceivePurchaseItem,
        progress: (done, total) => { status.textContent = "已登記 " + done + "／" + total + " 項…"; },
      });
      message = "本次已登記 " + result.completed.length + " 項。" +
        (result.error ? " " + result.error + "。請重新載入叫貨單，核對剩餘品項。" : "");
      if (currentOrder?.id === target.id) {
        currentOrder = normalizeOrder(target);
        fillEditor(false);
        purchaseGuard?.clean(JSON.stringify(purchaseDraft(currentOrder, false)));
      }
      renderList();
      renderPurchaseOrdersSyncPanel();
      try { await window.DK?.fetchV2DataFromSupabase?.(); } catch (_) {}
    } catch (error) {
      message = "登記中斷，請重新載入核對結果。" + String(error?.message || error);
    } finally {
      guidedReceipt.finished = true;
      purchaseOperationBusy = false;
      if (currentOrder?.id === target.id) renderItems();
      renderGuidedReceipt(message);
      el("poReceiveScanSave").disabled = false;
    }
  }

  function bulkReceiveMessage(text) {
    const node = el("poBulkReceiveMsg");
    if (node) node.textContent = text || "";
  }
  function bulkReceivePlan() {
    return window.DKPurchaseBatch.plan(currentOrder, {
      destination: el("poBulkReceiveDestination").value, priceOf: itemPrice, requireVendor: true,
      orders: window.DK?.getOrders?.() || [], allowCompleted: el("poBulkReceiveReviewed").checked,
      sourceOrderId: bulkReceiveSnapshot?.sourceOrderId || "",
    });
  }
  function renderBulkReceivePlan() {
    if (!currentOrder || !bulkReceiveSnapshot) return;
    const batch = bulkReceivePlan();
    el("poBulkReceiveRows").innerHTML = batch.ready.map(function (row) {
      return '<li>' + esc(row.name) + ' × ' + esc(row.quantity) + '｜' + (row.destination === "customer" ? "客戶訂單專用" : "一般庫存（自動建立品項）") + '</li>';
    }).join("");
    el("poBulkReceiveReviewField").hidden = !batch.reviews.length;
    el("poBulkReceiveSaveBtn").disabled = purchaseOperationBusy || !!batch.issues.length;
    el("poBulkReceiveSummary").textContent = currentOrder.orderNo + "｜本次 " + batch.ready.length + " 項｜已到貨 " + batch.alreadyReceived + " 項不重複處理";
    bulkReceiveMessage(batch.issues.join("；"));
  }
  function openBulkReceiveModal(sourceOrderId) {
    if (purchaseOperationBusy || !currentOrder || !window.stage7IsAdminRole?.()) return;
    if (!window.DKPurchaseBatch) return showMsg("統一到貨功能尚未載入，請重新整理");
    bulkReceiveSnapshot = { id: currentOrder.id, fingerprint: JSON.stringify(currentOrder), sourceOrderId: typeof sourceOrderId === "string" ? sourceOrderId : "" };
    el("poBulkReceiveDate").value = todayYMD();
    el("poBulkReceiveDestination").value = "auto";
    el("poBulkReceiveNote").value = "";
    el("poBulkReceiveReviewed").checked = false;
    el("poBulkReceiveSaveBtn").hidden = false;
    el("poBulkReceiveCloseBtn").textContent = "取消";
    renderBulkReceivePlan();
    el("poBulkReceiveModal").hidden = false;
    document.body.classList.add("po-quote-modal-open");
    el("poBulkReceiveCloseBtn").focus();
  }
  function closeBulkReceiveModal() {
    if (purchaseOperationBusy) return;
    el("poBulkReceiveModal").hidden = true;
    document.body.classList.remove("po-quote-modal-open");
    bulkReceiveSnapshot = null;
  }
  async function saveBulkReceiveModal() {
    if (purchaseOperationBusy || !bulkReceiveSnapshot || !window.stage7IsAdminRole?.()) return;
    if (!currentOrder || currentOrder.id !== bulkReceiveSnapshot.id || JSON.stringify(currentOrder) !== bulkReceiveSnapshot.fingerprint)
      return bulkReceiveMessage("單據已變更，請關閉視窗後重新核對");
    const batch = bulkReceivePlan();
    if (batch.issues.length) return bulkReceiveMessage(batch.issues.join("；"));
    const date = el("poBulkReceiveDate").value;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(new Date(date + "T00:00:00Z").getTime()) || new Date(date + "T00:00:00Z").toISOString().slice(0,10) !== date)
      return bulkReceiveMessage("請選擇有效到貨日期");
    if (typeof window.stage7ReceivePurchaseItem !== "function") return bulkReceiveMessage("到貨功能尚未載入，請重新整理");
    const targetOrder = currentOrder;
    purchaseOperationBusy = true;
    ["poBulkReceiveSaveBtn", "poBulkReceiveCloseBtn", "poBulkReceiveDate", "poBulkReceiveDestination", "poBulkReceiveReviewed", "poBulkReceiveNote"].forEach(function(id){ el(id).disabled = true; });
    bulkReceiveMessage("正在處理，請勿關閉或重新整理…");
    try {
      const result = await window.DKPurchaseBatch.run(targetOrder, batch, {
        date: date, note: el("poBulkReceiveNote").value.trim(), receive: window.stage7ReceivePurchaseItem,
        progress: function(done,total){ bulkReceiveMessage("已完成 " + done + "／" + total + " 項，請稍候…"); },
      });
      if (currentOrder && currentOrder.id === targetOrder.id) {
        currentOrder = normalizeOrder(targetOrder);
        fillEditor(false);
        purchaseGuard?.clean(JSON.stringify(purchaseDraft(currentOrder, false)));
      }
      renderList(); renderPurchaseOrdersSyncPanel();
      const message = "本次已登記 " + result.completed.length + " 項。" + (result.error ? "其餘已停止：" + result.error + "。已成功項目保留；請同步核對後再繼續。" : "本次確認範圍的品項已完成登記；其他訂單品項維持原狀。");
      bulkReceiveMessage(message);
      el("poBulkReceiveSaveBtn").hidden = true;
      el("poBulkReceiveCloseBtn").textContent = "關閉";
      showMsg(targetOrder.orderNo + "：" + message, 10000);
      try { await window.DK?.fetchV2DataFromSupabase?.(); } catch (_) {}
    } catch(e) { bulkReceiveMessage("處理中斷，請同步核對已到貨項目：" + String(e?.message || e)); el("poBulkReceiveSaveBtn").hidden = true; }
    finally {
      purchaseOperationBusy = false;
      if (currentOrder?.id === targetOrder.id) renderItems();
      ["poBulkReceiveSaveBtn", "poBulkReceiveCloseBtn", "poBulkReceiveDate", "poBulkReceiveDestination", "poBulkReceiveReviewed", "poBulkReceiveNote"].forEach(function(id){ el(id).disabled = false; });
    }
  }

  function openReceiveModal(itemId) {
    if (!currentOrder) return;
    const item = (currentOrder.items || []).find(function (it) { return String(it.id) === String(itemId); });
    if (!item || !canReceiveItem(currentOrder, item)) return showMsg("此品項目前不能登記到貨", 3000);
    if (!itemVendor(item) || !(itemPrice(item) > 0)) return showMsg("請先補上實際廠商及進價，再登記到貨", 3500);
    receiveModalItemId = String(item.id);
    receiveModalMode = "receive";
    if (el("poReceiveSerials")) { el("poReceiveSerials").value = ""; el("poReceiveSerials").disabled = false; }
    if (el("poReceiveModalTitle")) el("poReceiveModalTitle").textContent = "登記品項到貨";
    if (el("poReceiveSaveBtn")) el("poReceiveSaveBtn").textContent = "確認到貨";
    if (el("poReceiveDate")) el("poReceiveDate").disabled = false;
    if (el("poReceiveDate")) el("poReceiveDate").value = todayYMD();
    if (el("poReceiveDestination")) el("poReceiveDestination").value = "customer";
    if (el("poReceiveNote")) el("poReceiveNote").value = "";
    if (el("poReceiveItemSummary")) {
      el("poReceiveItemSummary").textContent = itemSpec(item) + "｜" + itemVendor(item) + "｜數量 " + String(item.quantity || 1) + "｜成本 " + fmtNT(itemPrice(item));
    }
    fillReceiveInventoryItems();
    toggleReceiveInventoryField();
    receiveModalMessage("");
    const modal = el("poReceiveModal");
    if (modal) modal.hidden = false;
    document.body.classList.add("po-quote-modal-open");
  }

  function openDestinationModal(itemId) {
    if (!currentOrder) return;
    const item = (currentOrder.items || []).find(function (it) { return String(it.id) === String(itemId); });
    if (!item || item.procurementStatus !== "received") return showMsg("此品項尚未登記到貨", 3000);
    receiveModalItemId = String(item.id);
    receiveModalMode = "destination";
    if (el("poReceiveSerials")) { el("poReceiveSerials").value = (item.serialNumbers || []).join("\n"); el("poReceiveSerials").disabled = true; }
    if (el("poReceiveModalTitle")) el("poReceiveModalTitle").textContent = "修改到貨用途";
    if (el("poReceiveSaveBtn")) el("poReceiveSaveBtn").textContent = "儲存用途";
    if (el("poReceiveDate")) {
      el("poReceiveDate").value = String(item.receivedAt || "").slice(0, 10) || todayYMD();
      el("poReceiveDate").disabled = true;
    }
    if (el("poReceiveDestination")) el("poReceiveDestination").value = item.receiptDestination === "inventory" ? "inventory" : "customer";
    if (el("poReceiveNote")) el("poReceiveNote").value = item.receiptNote || "";
    if (el("poReceiveItemSummary")) {
      el("poReceiveItemSummary").textContent = itemSpec(item) + "｜目前：" + (item.receiptDestination === "inventory" ? "一般庫存" : "客戶訂單專用");
    }
    fillReceiveInventoryItems();
    toggleReceiveInventoryField();
    receiveModalMessage("修改只會調整用途與訂單綁定，不會重複入庫。");
    const modal = el("poReceiveModal");
    if (modal) modal.hidden = false;
    document.body.classList.add("po-quote-modal-open");
  }

  async function saveReceiveModal() {
    if (purchaseOperationBusy) return receiveModalMessage("前一筆採購作業處理中，請稍候", true);
    const targetOrder = currentOrder;
    const targetItemId = receiveModalItemId;
    const notify = function (text, danger) {
      if (currentOrder && currentOrder.id === targetOrder?.id && receiveModalItemId === targetItemId) receiveModalMessage(text, danger);
      else showMsg((targetOrder?.orderNo || "原單") + "：" + text, 6000);
    };
    if (!targetOrder || !receiveModalItemId) return receiveModalMessage("找不到叫貨品項", true);
    const idx = targetOrder.items.findIndex(function (it) { return String(it.id) === String(receiveModalItemId); });
    if (idx < 0) return receiveModalMessage("找不到叫貨品項", true);
    const original = targetOrder.items[idx];
    if (receiveModalMode === "destination") return saveDestinationModal(original, idx);
    if (!canReceiveItem(targetOrder, original)) return receiveModalMessage("此品項已登記到貨", true);
    const receivedAt = String((el("poReceiveDate") && el("poReceiveDate").value) || "").trim();
    const destination = String((el("poReceiveDestination") && el("poReceiveDestination").value) || "customer");
    const selectedInventoryItemId = String((el("poReceiveInventoryItem") && el("poReceiveInventoryItem").value) || "__auto__").trim();
    const inventoryItemId = selectedInventoryItemId === "__auto__" ? "" : selectedInventoryItemId;
    const note = String((el("poReceiveNote") && el("poReceiveNote").value) || "").trim();
    const serialNumbers = String((el("poReceiveSerials") && el("poReceiveSerials").value) || "").split(/[\r\n,，;；]+/).map(function(v){return v.trim();}).filter(Boolean);
    if (new Set(serialNumbers.map(function(v){return v.toUpperCase();})).size !== serialNumbers.length) return receiveModalMessage("S/N 有重複，請核對後再到貨", true);
    if (serialNumbers.length > Math.max(1, Number(original.quantity) || 1)) return receiveModalMessage("S/N 數量不可超過本次到貨數量", true);
    if (!receivedAt) return receiveModalMessage("請選擇到貨日期", true);
    if (!String(original.category || "").trim()) return receiveModalMessage("此叫貨品項尚未設定品類，請先補上品類", true);
    if (destination === "customer" && (!original.sourceSalesOrderId || !original.sourceSalesOrderLineKey)) {
      return receiveModalMessage("此品項沒有來源訂單，請改選「入一般庫存」", true);
    }
    const button = el("poReceiveSaveBtn");
    purchaseOperationBusy = true;
    if (button) { button.disabled = true; button.textContent = "處理中…"; }
    notify(destination === "inventory" ? "正在自動建立／更新庫存…" : "正在入庫並綁定原訂單…");
    try {
      if (typeof window.stage7ReceivePurchaseItem !== "function") return notify("自動入庫功能尚未載入，請先完成 Stage 25 更新", true);
      const stockResult = await window.stage7ReceivePurchaseItem({
        order_id: destination === "customer" ? original.sourceSalesOrderId : "",
        line_key: destination === "customer" ? original.sourceSalesOrderLineKey : "",
        purchase_order: targetOrder,
        destination: destination,
        purchase_order_id: targetOrder.id,
        purchase_item_id: original.id,
        inventory_item_id: destination === "inventory" ? inventoryItemId : "",
        name: itemSpec(original),
        category: original.category,
        qty: Math.max(1, Number(original.quantity) || 1),
        unit_cost: itemPrice(original),
        vendor: itemVendor(original),
        received_at: receivedAt,
        note: serialNumbers.length ? (note + (note ? "｜" : "") + "S/N: " + serialNumbers.join(", ")) : note,
        serial_numbers: serialNumbers,
      });
      if (!stockResult || !stockResult.ok) {
        return notify("入庫失敗：" + String((stockResult && stockResult.error) || "未知錯誤"), true);
      }
      const resultData = stockResult.data && typeof stockResult.data === "object" ? stockResult.data : {};
      if (serialNumbers.length && !resultData.serials_registered) return notify("伺服器未確認序號登記，請重新同步核對；勿重複到貨。", true);

      if (currentOrder && currentOrder.id === targetOrder.id) {
        currentOrder = normalizeOrder(targetOrder);
        if (el("poStatus")) el("poStatus").value = currentOrder.status;
        purchaseGuard?.clean(JSON.stringify(purchaseDraft(currentOrder, false)));
        if (receiveModalItemId === targetItemId) closeReceiveModal();
        renderItems(); renderVendorGroups();
      }
      renderList(); renderPurchaseOrdersSyncPanel();
      try {
        if (window.DK && typeof window.DK.fetchV2DataFromSupabase === "function") await window.DK.fetchV2DataFromSupabase();
      } catch (_) {}
      showMsg("已登記到貨：" + (resultData.reserved_for_order ? "已自動入庫並綁定原訂單，不會重複扣庫存" : "已自動加入一般庫存"), 6000);
    } catch (e) {
      notify("到貨處理失敗：" + String((e && e.message) || e || "未知錯誤"), true);
    } finally {
      purchaseOperationBusy = false;
      if (button) { button.disabled = false; button.textContent = "確認到貨"; }
    }
  }

  async function saveDestinationModal(original, idx) {
    if (purchaseOperationBusy) return receiveModalMessage("前一筆採購作業處理中，請稍候", true);
    const targetOrder = currentOrder;
    const targetItemId = receiveModalItemId;
    const notify = function (text, danger) {
      if (currentOrder && currentOrder.id === targetOrder?.id && receiveModalItemId === targetItemId) receiveModalMessage(text, danger);
      else showMsg((targetOrder?.orderNo || "原單") + "：" + text, 6000);
    };
    const destination = String((el("poReceiveDestination") && el("poReceiveDestination").value) || "customer");
    const note = String((el("poReceiveNote") && el("poReceiveNote").value) || "").trim();
    if (destination === "customer" && (!original.sourceSalesOrderId || !original.sourceSalesOrderLineKey)) {
      return receiveModalMessage("此品項沒有來源訂單，不能改為客戶訂單專用", true);
    }
    if (destination === original.receiptDestination) {
      closeReceiveModal();
      return showMsg("到貨用途沒有變更", 2500);
    }
    const button = el("poReceiveSaveBtn");
    purchaseOperationBusy = true;
    if (button) { button.disabled = true; button.textContent = "處理中…"; }
    notify("正在調整庫存用途與訂單綁定…");
    try {
      if (typeof window.stage7SetPurchaseReceiptDestination !== "function") {
        return notify("修改用途功能尚未載入，請先完成 Stage 25.1 SQL 更新", true);
      }
      const result = await window.stage7SetPurchaseReceiptDestination({
        order_id: original.sourceSalesOrderId,
        line_key: original.sourceSalesOrderLineKey,
        purchase_order: targetOrder,
        destination: destination,
        purchase_order_id: targetOrder.id,
        purchase_item_id: original.id,
        note: note,
      });
      if (!result || !result.ok) {
        let error = String((result && result.error) || "未知錯誤");
        if (/finalized order/i.test(error)) error = "訂單已出貨、完成或退款，不能再修改用途";
        else if (/insufficient stock/i.test(error)) error = "一般庫存數量不足，可能已被其他單據使用，無法改成客戶專用";
        return notify("修改失敗：" + error, true);
      }
      if (currentOrder && currentOrder.id === targetOrder.id) {
        currentOrder = normalizeOrder(targetOrder);
        if (el("poStatus")) el("poStatus").value = currentOrder.status;
        purchaseGuard?.clean(JSON.stringify(purchaseDraft(currentOrder, false)));
        if (receiveModalItemId === targetItemId) closeReceiveModal();
        renderItems(); renderVendorGroups();
      }
      renderList(); renderPurchaseOrdersSyncPanel();
      try {
        if (window.DK && typeof window.DK.fetchV2DataFromSupabase === "function") await window.DK.fetchV2DataFromSupabase();
      } catch (_) {}
      showMsg("已改為「" + (destination === "customer" ? "客戶訂單專用" : "一般庫存") + "」，庫存數量不會重複增加", 6000);
    } catch (e) {
      notify("修改失敗：" + String((e && e.message) || e || "未知錯誤"), true);
    } finally {
      purchaseOperationBusy = false;
      if (button) { button.disabled = false; button.textContent = receiveModalMode === "destination" ? "儲存用途" : "確認到貨"; }
    }
  }

  function buildPrintHtml(order, onlyVendor) {
    const groups = groupByVendor(order);
    let body = "";
    groups.forEach(function (items, vendor) {
      if (onlyVendor && vendor !== onlyVendor) return;
      let sub = 0;
      let has = false;
      body += "<h3>" + esc(vendor) + "</h3><table><thead><tr><th>規格</th><th>數量</th><th>參考單價</th><th>小計</th><th>備註</th></tr></thead><tbody>";
      items.forEach(function (it) {
        const p = itemPrice(it);
        const s = itemSubtotal(it);
        if (s != null) { sub += s; has = true; }
        body += "<tr><td>" + esc(itemSpec(it)) + "</td><td>" + esc(String(it.quantity)) +
          "</td><td>" + esc(fmtNT(p)) + "</td><td>" + esc(fmtNT(s)) + "</td><td>" + esc(it.itemNote || "") + "</td></tr>";
      });
      body += '</tbody></table><p>小計：' + esc(has ? fmtNT(sub) : "—") + "</p>";
    });
    const tot = orderTotals(order);
    return (
      '<div class="po-print-inner">' +
      "<h1>DK Computer 叫貨單</h1>" +
      "<p>單號：" + esc(order.orderNo) + "<br>建立：" + esc(fmtDate(order.createdAt)) +
      "<br>狀態：" + esc(STATUS_LABEL[order.status] || order.status) +
      "<br>預計到貨：" + esc(fmtDate(order.expectedDate)) + "</p>" +
      body +
      "<p><strong>預計總額：" + esc(fmtNT(tot.totalAmount)) + "</strong></p>" +
      "<p>整單備註：" + esc(order.note || "") + "</p>" +
      "<p>確認欄：__________　　到貨欄：__________</p>" +
      '<p class="muted">參考單價為歷史報價快照，實際成交價以廠商確認為準。</p>' +
      "</div>"
    );
  }

  function schedulePurchasePreview() {
    const host = el("poLivePreviewBody");
    const editor = el("poEditorView");
    if (!host || !editor || editor.hidden || !currentOrder || window.innerWidth < 1280) return;
    if (poPreviewTimer) clearTimeout(poPreviewTimer);
    poPreviewTimer = setTimeout(function () {
      poPreviewTimer = null;
      try {
        const previewOrder = Object.assign({}, currentOrder, {
          status: String((el("poStatus") && el("poStatus").value) || currentOrder.status),
          supplierOrderDate: String((el("poSupplierOrderDate") && el("poSupplierOrderDate").value) || currentOrder.supplierOrderDate || ""),
          expectedDate: String((el("poExpectedDate") && el("poExpectedDate").value) || currentOrder.expectedDate || ""),
          note: String((el("poNote") && el("poNote").value) || ""),
        });
        host.innerHTML = buildPrintHtml(previewOrder, "");
      } catch (_) {}
    }, 160);
  }

  function printOrder(order, onlyVendor) {
    const area = el("poPrintArea");
    if (!area) return;
    area.innerHTML = buildPrintHtml(order, onlyVendor || "");
    document.body.classList.add("po-printing");
    window.print();
    setTimeout(function () {
      document.body.classList.remove("po-printing");
    }, 300);
  }

  function bind() {
    const root = el("purchaseOrdersRoot");
    if (!root || root.dataset.poBound === "1") return;
    root.dataset.poBound = "1";
    el("poReplaceForm")?.addEventListener("submit", saveProductReplacement);
    el("poReplaceName")?.addEventListener("input", renderReplacementMatches);
    el("poReplaceClose")?.addEventListener("click", () => el("poReplaceDialog").close());
    el("poReplaceDialog")?.addEventListener("cancel", event => {
      if (purchaseOperationBusy) event.preventDefault();
    });
    el("poReplaceDialog")?.addEventListener("close", () => { replacementDraft = null; });

    el("poVendorBatchBtn")?.addEventListener("click", openVendorBatch);
    el("poVendorBatchCloseBtn")?.addEventListener("click", function () { el("poVendorBatchModal").hidden = true; el("poVendorBatchBtn").focus(); });
    el("poVendorBatchModal")?.addEventListener("keydown", function (event) {
      if (event.key === "Escape") { event.preventDefault(); el("poVendorBatchCloseBtn").click(); }
      if (event.key === "Tab") {
        const controls = Array.from(el("poVendorBatchModal").querySelectorAll("button,input:not(:disabled)"));
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });

    el("poNewBtn") && el("poNewBtn").addEventListener("click", newOrder);
    el("poBackToListBtn") && el("poBackToListBtn").addEventListener("click", function () {
      currentOrder = null;
      setListVisible(true);
      renderList();
    });
    el("poSaveBtn") && el("poSaveBtn").addEventListener("click", persistCurrent);
    el("poCopyAllBtn") && el("poCopyAllBtn").addEventListener("click", async function () {
      if (!currentOrder) return;
      if (!readyForConfirmedText(pendingVendorCopyItems(currentOrder))) return;
      const ok = await copyText(buildAllText(currentOrder));
      showMsg(ok ? "已複製全部叫貨文字" : "複製失敗，請手動選取", 2500);
    });
    el("poPrintBtn") && el("poPrintBtn").addEventListener("click", function () {
      if (currentOrder) printOrder(currentOrder);
    });
    el("poListSearch") && el("poListSearch").addEventListener("input", renderList);
    el("poHistoryView")?.addEventListener("change",function(){if(el("poListSearch"))el("poListSearch").value="";if(el("poListStatusFilter"))el("poListStatusFilter").value="";renderList();});
    el("poListStatusFilter") && el("poListStatusFilter").addEventListener("change", renderList);

    el("poSearchQuotesBtn") && el("poSearchQuotesBtn").addEventListener("click", function () {
      searchQuotes(el("poRequestText") && el("poRequestText").value);
    });
    el("poRequestText") && el("poRequestText").addEventListener("input", function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        const v = el("poRequestText") && el("poRequestText").value;
        if (String(v || "").trim().length >= 2) searchQuotes(v);
      }, 350);
    });

    el("poAddManualItemBtn") && el("poAddManualItemBtn").addEventListener("click", function () {
      editingItemId = null;
      fillManualVendorSelect();
      if (el("poManualBox")) el("poManualBox").hidden = false;
    });
    el("poCancelManualBtn") && el("poCancelManualBtn").addEventListener("click", function () {
      if (el("poManualBox")) el("poManualBox").hidden = true;
    });
    el("poConfirmManualBtn") && el("poConfirmManualBtn").addEventListener("click", addManualItem);
    el("poQuoteCloseBtn") && el("poQuoteCloseBtn").addEventListener("click", closeQuoteModal);
    el("poQuoteCancelBtn") && el("poQuoteCancelBtn").addEventListener("click", closeQuoteModal);
    el("poQuoteSaveBtn") && el("poQuoteSaveBtn").addEventListener("click", saveQuoteModal);
  el("poQuoteHistory") && el("poQuoteHistory").addEventListener("click", function (e) {
    const button = e.target && e.target.closest ? e.target.closest("[data-poq-apply]") : null;
    if (!button) return;
    button.disabled = true;
    applyQuoteToModalItem(button.getAttribute("data-poq-apply")).catch(function (err) {
      quoteModalMessage("採用報價失敗：" + String((err && err.message) || err || "未知錯誤"), true);
      button.disabled = false;
    });
  });
    el("poQuoteCoolpcBtn") && el("poQuoteCoolpcBtn").addEventListener("click", lookupCoolpcForQuoteModal);
  el("poQuoteSpec") && el("poQuoteSpec").addEventListener("input", function () {
    resetQuoteModalLookup();
    const item = currentOrder && (currentOrder.items || []).find(function (row) { return String(row.id) === String(quoteModalItemId); });
    if (item) renderQuoteModalHistory(Object.assign({}, item, { selectedSpec: String(el("poQuoteSpec").value || "") }));
  });
  el("poQuoteCategory") && el("poQuoteCategory").addEventListener("change", function () {
    resetQuoteModalLookup();
    const item = currentOrder && (currentOrder.items || []).find(function (row) { return String(row.id) === String(quoteModalItemId); });
    if (item) renderQuoteModalHistory(Object.assign({}, item, { category: String(el("poQuoteCategory").value || "") }));
  });
    el("poQuoteCoolpcResults") && el("poQuoteCoolpcResults").addEventListener("click", function (e) {
      const button = e.target && e.target.closest ? e.target.closest("[data-poq-coolpc-price]") : null;
      if (!button || button.disabled) return;
      const price = Number(button.getAttribute("data-poq-coolpc-price"));
      if (!Number.isFinite(price) || price < 0) return;
      if (el("poQuoteMarketPrice")) el("poQuoteMarketPrice").value = String(Math.round(price));
      quoteModalMessage("已套用原價屋行情價 " + fmtNT(price) + "，儲存後會一併同步");
    });
    el("poQuoteModal") && el("poQuoteModal").addEventListener("click", function (e) {
      if (e.target === el("poQuoteModal")) closeQuoteModal();
    });
    el("poReceiveCloseBtn") && el("poReceiveCloseBtn").addEventListener("click", closeReceiveModal);
    el("poReceiveCancelBtn") && el("poReceiveCancelBtn").addEventListener("click", closeReceiveModal);
    window.addEventListener("beforeunload", function(e) {
      if (bulkReceiveSnapshot && purchaseOperationBusy) { e.preventDefault(); e.returnValue = ""; }
    });
    el("poReceiveScanBtn")?.addEventListener("click", openGuidedReceipt);
    el("poReceiveScanAdd")?.addEventListener("click", () => guideAction("scan"));
    el("poReceiveScanNoSerial")?.addEventListener("click", () => guideAction("no-serial"));
    el("poReceiveScanSkip")?.addEventListener("click", () => guideAction("skip"));
    el("poReceiveScanUndo")?.addEventListener("click", undoGuideAction);
    el("poReceiveScanSave")?.addEventListener("click", saveGuidedReceipt);
    el("poReceiveScanClose")?.addEventListener("click", closeGuidedReceipt);
    el("poReceiveScanDialog")?.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeGuidedReceipt();
    });
    el("poReceiveScanCode")?.addEventListener("keydown", (event) => {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key !== "Enter" && (event.key !== "Tab" || event.shiftKey || !event.target.value.trim())) return;
      event.preventDefault();
      guideAction("scan");
    });
    el("poReceiveAllBtn")?.addEventListener("click", openBulkReceiveModal);
    el("poBulkReceiveSaveBtn")?.addEventListener("click", saveBulkReceiveModal);
    el("poBulkReceiveCloseBtn")?.addEventListener("click", closeBulkReceiveModal);
    el("poBulkReceiveDestination")?.addEventListener("change", renderBulkReceivePlan);
    el("poBulkReceiveReviewed")?.addEventListener("change", renderBulkReceivePlan);
    el("poBulkReceiveModal")?.addEventListener("click", function(e){ if(e.target === el("poBulkReceiveModal")) closeBulkReceiveModal(); });
    el("poReceiveSaveBtn") && el("poReceiveSaveBtn").addEventListener("click", saveReceiveModal);
    el("poReceiveDestination") && el("poReceiveDestination").addEventListener("change", toggleReceiveInventoryField);
    el("poReceiveModal") && el("poReceiveModal").addEventListener("click", function (e) {
      if (e.target === el("poReceiveModal")) closeReceiveModal();
    });
    el("poEditorView") && el("poEditorView").addEventListener("input", schedulePurchasePreview);
    el("poEditorView") && el("poEditorView").addEventListener("change", schedulePurchasePreview);
    window.addEventListener("resize", schedulePurchasePreview);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && el("poQuoteModal") && !el("poQuoteModal").hidden) closeQuoteModal();
      if (e.key === "Escape" && el("poBulkReceiveModal") && !el("poBulkReceiveModal").hidden) closeBulkReceiveModal();
      if (e.key === "Escape" && el("poReceiveModal") && !el("poReceiveModal").hidden) closeReceiveModal();
    });
    el("poStickyViewBtn") && el("poStickyViewBtn").addEventListener("click", function () {
      const target = el("poItemsSection") || el("poItemsSummary");
      if (target && target.scrollIntoView) {
        try { target.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_) { target.scrollIntoView(true); }
      }
    });

    root.addEventListener("click", function (e) {
      const t = e.target;
      if (!t || !t.closest) return;

      const listBtn = t.closest("[data-po-act]");
      if (listBtn) {
        const id = listBtn.getAttribute("data-id");
        const act = listBtn.getAttribute("data-po-act");
        if (act === "view") toggleExpandedOrder(id);
        else if (act === "edit") openOrder(id, false);
        else if (act === "copy") {
          const o = loadOrders().find(function (x) { return x.id === id; });
          if (o && readyForConfirmedText(pendingVendorCopyItems(o))) copyText(buildAllText(o)).then(function (ok) { showMsg(ok ? "已複製確認叫貨文字" : "複製失敗", 2000); });
        } else if (act === "print") {
          const o = loadOrders().find(function (x) { return x.id === id; });
          if (o) printOrder(o);
        } else if (act === "del") {
          if (window.DK && typeof window.DK.requirePermission === "function" && !window.DK.requirePermission("purchase")) return;
          if (!confirm("確定刪除此叫貨單？（soft delete，另一裝置不會再帶回）")) return;
          const targetId = id;
          if (window.DK && typeof window.DK.softDeletePurchaseOrderToSupabase === "function") {
            window.DK.softDeletePurchaseOrderToSupabase(targetId).then(function (res) {
              if (String(expandedOrderId) === String(targetId)) expandedOrderId = null;
              if (currentOrder && currentOrder.id === targetId) {
                currentOrder = null;
                setListVisible(true);
              }
              renderList();
              renderPurchaseOrdersSyncPanel();
              if (res && res.cloud && res.cloud.ok) showMsg("已刪除（本機＋雲端 soft delete）", 2500);
              else if (res && res.localSaved) {
                const authMsg = window.DK.vpCloudUserMessage ? window.DK.vpCloudUserMessage(res.cloud) : null;
                showMsg(authMsg ? "本機已刪除；" + authMsg : "本機已刪除；雲端同步失敗或尚未啟用", 3500);
              }
              else showMsg("刪除失敗", 2500);
            });
            return;
          }
          const now = new Date().toISOString();
          const all = loadOrdersAll().map(function (x) {
            if (String(x.id) !== String(targetId)) return x;
            return Object.assign({}, x, { deletedAt: now, updatedAt: now });
          });
          if (window.DK && typeof window.DK.savePurchaseOrdersRaw === "function") {
            window.DK.savePurchaseOrdersRaw(all, { skipEvent: true, source: "local" });
          } else {
            localStorage.setItem(PO_KEY, JSON.stringify(all));
          }
          if (currentOrder && currentOrder.id === targetId) {
            currentOrder = null;
            setListVisible(true);
          }
          if (String(expandedOrderId) === String(targetId)) expandedOrderId = null;
          renderList();
          showMsg("已刪除", 2000);
        }
        return;
      }

      const listRow = t.closest("[data-po-row-id]");
      if (listRow && !t.closest("button,a,input,select,textarea,label")) {
        toggleExpandedOrder(listRow.getAttribute("data-po-row-id"));
        return;
      }

      const qpage = t.closest("[data-po-quote-page]");
      if (qpage) {
        if (qpage.disabled) return;
        const dir = qpage.getAttribute("data-po-quote-page");
        if (dir === "prev") quotePage -= 1;
        else if (dir === "next") quotePage += 1;
        renderQuoteResultPage();
        return;
      }

      const pick = t.closest("[data-po-pick]");
      if (pick) {
        pickQuote(pick.getAttribute("data-po-pick"));
        return;
      }

      const notice = t.closest("[data-shortage-notice]");
      if (notice && currentOrder) {
        const entry = currentOrder.shortageHistory?.[Number(notice.dataset.shortageNotice)];
        if (entry && window.DKPurchaseShortage) copyText(window.DKPurchaseShortage.notification(entry)).then(ok=>showMsg(ok?"已複製廠商異動通知，請傳給原廠商核對。":"複製失敗",3500));
        return;
      }
      const poi = t.closest("[data-poi-act]");
      if (poi && currentOrder) {
        const id = poi.getAttribute("data-id");
        const act = poi.getAttribute("data-poi-act");
        if (act === "replace-product") {
          openProductReplacement(id);
        } else if (act === "shortage") {
          openShortage(id);
        } else if (act === "quote") {
          openQuoteModal(id);
        } else if (act === "receive") {
          openReceiveModal(id);
        } else if (act === "destination") {
          openDestinationModal(id);
        } else if (act === "rm") {
          removePurchaseItem(id);
        } else if (act === "reprice") {
          const it = currentOrder.items.find(function (x) { return x.id === id; });
          if (!it) return;
          editingItemId = id;
          if (el("poRequestText")) el("poRequestText").value = it.requestText || "";
          if (el("poItemQty")) el("poItemQty").value = String(it.quantity || 1);
          if (el("poItemNote")) el("poItemNote").value = it.itemNote || "";
          if (el("poItemCategory")) el("poItemCategory").value = it.category || "";
          searchQuotes(it.requestText || it.selectedSpec || "");
          showMsg("請從搜尋結果重新選擇報價", 2500);
        }
        return;
      }

      const vg = t.closest("[data-po-vg]");
      if (vg && currentOrder) {
        const vendor = vg.getAttribute("data-vendor");
        const act = vg.getAttribute("data-po-vg");
        const vendorItems = groupByVendor(currentOrder).get(vendor) || [];
        const items = act === "copy" || act === "inquiry" ? pendingVendorCopyItems(currentOrder, vendorItems) : vendorItems;
        if (act === "copy" || act === "inquiry") {
          if (!items.length) return showMsg("這間廠商目前沒有待叫貨的替代品。", 3500);
          if (act === "copy" && !readyForConfirmedText(items)) return;
          copyText(buildVendorText(currentOrder, vendor, items, act === "inquiry" ? "inquiry" : "order")).then(function (ok) {
            showMsg(ok ? "已複製「" + vendor + "」" + (act === "inquiry" ? "詢價文字（未下單）" : "確認叫貨文字") : "複製失敗", 2500);
          });
        } else if (act === "print") {
          printOrder(currentOrder, vendor);
        }
      }
    });

    root.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " ") return;
      const t = e.target;
      if (!t || !t.closest || t.closest("button,a,input,select,textarea,label")) return;
      const listRow = t.closest("[data-po-row-id]");
      if (!listRow) return;
      e.preventDefault();
      toggleExpandedOrder(listRow.getAttribute("data-po-row-id"));
    });
  }

  function onShow() {
    if (window.DK && typeof window.DK.requirePermission === "function" && !window.DK.requirePermission("purchase")) return;
    try {
      bind();
      fillCategorySelect();
      fillManualVendorSelect();
      renderPurchaseOrdersSyncPanel();
      if (!currentOrder) {
        setListVisible(true);
        renderList();
      } else {
        setListVisible(false);
        fillEditor(false);
      }
    } catch (e) {
      showMsg("叫貨單載入異常：" + String(e && e.message ? e.message : e));
    }
  }

  function poSyncSetMsg(text) {
    const el = document.getElementById("poSyncExtraMsg");
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = text;
  }

  function renderPurchaseOrdersSyncPanel() {
    const badge = document.getElementById("poSyncStatusBadge");
    const detail = document.getElementById("poSyncDetail");
    const uploadBtn = document.getElementById("poSyncUploadBtn");
    if (!badge && !detail) return;
    const meta = (window.DK && window.DK.getPurchaseOrdersSyncMeta && window.DK.getPurchaseOrdersSyncMeta()) || {};
    const status = String(meta.status || "never");
    const label = (window.DK && window.DK.vpStatusLabel && window.DK.vpStatusLabel(status)) || status;
    const localCount = Number(meta.localCount) || loadOrders().length;
    const cloudCount = Number(meta.cloudCount) || 0;
    const src = meta.source === "cloud" ? "雲端" : "本機";
    const last = meta.lastSyncAt ? String(meta.lastSyncAt).replace("T", " ").slice(0, 19) : "—";
    if (badge) {
      badge.textContent = label;
      badge.className = "dk-sync-badge";
      if (status === "synced") badge.classList.add("is-synced");
      else if (status === "syncing") badge.classList.add("is-syncing");
      else if (status === "pending_local") badge.classList.add("is-pending");
      else if (status === "failed" || status === "not_enabled") badge.classList.add("is-failed");
    }
    if (detail) {
      let msg = "本機 " + localCount + " 筆｜雲端 " + cloudCount + " 筆｜來源：" + src + "｜最後同步：" + last;
      if (status === "not_enabled") {
        msg += "。請先在 Supabase SQL Editor 執行 supabase-vendor-purchase-sync.sql（尚未正式可用）。";
      } else if (status === "pending_local") {
        msg += "。雲端尚無資料，可手動「上傳本機資料」。";
      } else if (status === "failed" && meta.lastError) {
        msg += "。錯誤：" + String(meta.lastError).slice(0, 120);
      }
      if (Array.isArray(meta.conflictWarnings) && meta.conflictWarnings.length) {
        msg += "｜衝突警告 " + meta.conflictWarnings.length + " 筆（同時間取雲端）";
      }
      detail.textContent = msg;
    }
    if (uploadBtn) {
      const canUpload = meta.cloudEnabled === true && status !== "not_enabled" && status !== "syncing" && localCount > 0;
      uploadBtn.hidden = !canUpload;
    }
  }

  function bindPurchaseOrdersSyncPanelOnce() {
    if (window.__dkPoSyncPanelBound) return;
    window.__dkPoSyncPanelBound = true;

    const syncNow = async function (event) {
      if (purchaseOperationBusy) return poSyncSetMsg("前一筆作業處理中，請稍候再同步");
      let options = {};
      if (event?.currentTarget?.id === "poSyncPullBtn" && currentOrder) {
        if (!confirm("重新載入目前叫貨單的雲端版本？\n\n會先保留目前草稿備份，再替換此單的本機顯示；不會改寫雲端。可按『下載草稿備份』保留檔案。")) return;
        options = { preferCloudId: currentOrder.id, localDraft: { ...currentOrder,
          status: String(el("poStatus")?.value || currentOrder.status),
          supplierOrderDate: String(el("poSupplierOrderDate")?.value || ""),
          expectedDate: String(el("poExpectedDate")?.value || ""), note: String(el("poNote")?.value ?? currentOrder.note) } };
      }
      poSyncSetMsg("同步中…");
      renderPurchaseOrdersSyncPanel();
      if (!window.DK || typeof window.DK.pullPurchaseOrdersFromCloud !== "function") {
        poSyncSetMsg("同步模組未載入");
        return;
      }
      const editorId = currentOrder?.id;
      const res = await window.DK.pullPurchaseOrdersFromCloud(options);
      renderList();
      if (res?.ok && currentOrder && currentOrder.id === editorId) {
        const fresh = loadOrders().find(function (o) { return o.id === currentOrder.id; });
        if (fresh) {
          currentOrder = fresh;
          fillEditor(false);
          purchaseGuard?.clean();
        }
      }
      renderPurchaseOrdersSyncPanel();
      if (res && res.notEnabled) poSyncSetMsg("雲端尚未啟用：請先執行 supabase-vendor-purchase-sync.sql");
      else if (window.DK && window.DK.vpCloudUserMessage && window.DK.vpCloudUserMessage(res)) poSyncSetMsg(window.DK.vpCloudUserMessage(res));
      else if (res && res.emptyCloud) poSyncSetMsg("雲端為空，已保留本機資料（未覆蓋）");
      else if (res && res.ok) poSyncSetMsg("已從雲端合併完成");
      else poSyncSetMsg("同步失敗，本機資料已保留" + (res?.error ? "：" + res.error : ""));
    };

    document.getElementById("poSyncNowBtn") && document.getElementById("poSyncNowBtn").addEventListener("click", syncNow);
    document.getElementById("poSyncPullBtn") && document.getElementById("poSyncPullBtn").addEventListener("click", syncNow);
    el("poDraftBackupBtn")?.addEventListener("click", function () {
      const raw = localStorage.getItem("dk_po_conflict_drafts_v1");
      if (!raw) return poSyncSetMsg("目前沒有重新載入前的草稿備份");
      const url = URL.createObjectURL(new Blob([raw], { type: "application/json" }));
      const link = document.createElement("a"); link.href = url; link.download = "DK-叫貨單草稿備份.json";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    });


    document.getElementById("poSyncUploadBtn") && document.getElementById("poSyncUploadBtn").addEventListener("click", async function () {
      if (!window.DK || !window.DK.previewPurchaseOrdersUpload || !window.DK.uploadLocalPurchaseOrdersToCloud) {
        poSyncSetMsg("同步模組未載入");
        return;
      }
      poSyncSetMsg("正在計算上傳預覽…");
      const preview = await window.DK.previewPurchaseOrdersUpload();
      if (!preview || !preview.ok) {
        const authMsg = window.DK && window.DK.vpCloudUserMessage ? window.DK.vpCloudUserMessage(preview) : null;
        poSyncSetMsg(preview && preview.notEnabled ? "雲端尚未啟用，無法上傳" : (authMsg || ("預覽失敗：" + ((preview && preview.error) || ""))));
        renderPurchaseOrdersSyncPanel();
        return;
      }
      const ok = confirm(
        "將本機叫貨單同步到雲端？\n\n" +
          "本機筆數（未刪除）：" + preview.localCount + "\n" +
          "雲端筆數（未刪除）：" + preview.cloudCount + "\n" +
          "預計新增：" + preview.toInsert + "\n" +
          "預計更新：" + preview.toUpdate + "\n\n" +
          "會檢查單據版本；遇到衝突會停止，不會覆蓋較新的雲端資料。\n" +
          "僅管理員可寫入雲端。"
      );
      if (!ok) {
        poSyncSetMsg("已取消上傳");
        return;
      }
      poSyncSetMsg("上傳中…");
      const result = await window.DK.uploadLocalPurchaseOrdersToCloud();
      renderList();
      renderPurchaseOrdersSyncPanel();
      if (result && result.ok) {
        poSyncSetMsg("上傳完成：成功 " + result.success + " 筆" + (result.failed ? "，失敗 " + result.failed : ""));
      } else {
        poSyncSetMsg(
          (result && result.notEnabled ? "雲端尚未啟用。" : (window.DK && window.DK.vpCloudUserMessage && window.DK.vpCloudUserMessage(result) ? window.DK.vpCloudUserMessage(result) + "。" : "上傳失敗。")) +
            "成功 " + ((result && result.success) || 0) + "／失敗 " + ((result && result.failed) || 0) +
            (result && result.error && !(window.DK && window.DK.vpCloudUserMessage && window.DK.vpCloudUserMessage(result)) ? "：" + result.error : "") +
            "。本機資料已保留。"
        );
      }
    });

    if (!window.__dkPurchaseOrdersUpdatedBound) {
      window.__dkPurchaseOrdersUpdatedBound = true;
      window.addEventListener("dk:purchase-orders-updated", function () {
        try {
          renderList();
          renderPurchaseOrdersSyncPanel();
          if (currentOrder) {
            // A background pull must not replace the editor's unsaved draft or its baseline.
            const fresh = loadOrdersAll().find(function (o) { return o.id === currentOrder.id; });
            if (fresh && (fresh.cloudUpdatedAt !== currentOrder.cloudUpdatedAt || poIsDeleted(fresh))) {
              showMsg("雲端單據有更新，目前編輯草稿已保留；請核對後按『重新從雲端抓取』。", 7000);
            }
          }
        } catch (_) {}
      });
    }
  }

  window.__dkPurchaseOrdersOnShow = onShow;
  window.__dkPurchaseOrdersOpen = function(id, sourceOrderId) { if (!window.DK?.canPermission?.("purchase")) return; onShow(); openOrder(id, false); if(sourceOrderId && currentOrder?.id===id) openBulkReceiveModal(sourceOrderId); };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      try {
        bind();
        bindPurchaseOrdersSyncPanelOnce();
        renderPurchaseOrdersSyncPanel();
      } catch (_) {}
    });
  } else {
    try {
      bind();
      bindPurchaseOrdersSyncPanelOnce();
      renderPurchaseOrdersSyncPanel();
    } catch (_) {}
  }
})();
