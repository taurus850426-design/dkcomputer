/* admin3.js - 後台 3 大模組：庫存 / 訂單 / 報表（localStorage + Supabase 前台商品） */

(async function () {
  // ---------- storage ----------
  const KEYS = {
    items: "dk_im_items_v1",
    orders: "dk_im_orders_v1",
    seq: "dk_im_seq_v1",
  };

  const INV_STATUSES = ["可售", "待測", "待整理", "保留", "待出清", "報廢拆料", "已售出"];
  const INV_STATUS_LEGACY_MAP = { "在庫": "可售", "測試中": "待測", "已預定": "保留", "不良品": "報廢拆料" };
  const INV_PRODUCT_TYPES = ["成品", "核心零件", "耗材", "維修待處理"];
  const CLEAN_STATUSES = ["未清潔", "已清潔"];
  const SHIP_STATUSES = ["未出貨", "已出貨", "已取消"];
  const ORD_INCOME_TYPES = ["整新主機銷售", "顯卡銷售", "零件/耗材銷售", "維修/安裝服務費", "運費收入", "加購升級費", "其他"];
  const INV_AGE_DAYS = { normal: 14, attention: 30, warning: 60 }; // 0-14 正常, 15-30 注意, 31-60 警戒, 60+ 出清

  function safeParse(v, fallback) {
    try {
      if (!v) return fallback;
      return JSON.parse(v);
    } catch {
      return fallback;
    }
  }

  // v2Esc：HTML escape helper（部分區塊會用到；避免因未定義而中斷整支後台 JS）
  // 這裡提供上層可用版本；v2 DK 區塊內若有同名函式，屬於區域遮蔽，不互相影響。
  function v2Esc(s) {
    if (s == null || s === undefined) return "";
    const t = String(s);
    if (window.DK && typeof window.DK.escapeHtml === "function") return window.DK.escapeHtml(t);
    const div = document.createElement("div");
    div.textContent = t;
    return div.innerHTML;
  }

  /** 品項編輯 modal 內的欄位（頁面另有舊 #itemCategory／#itemName，不可用全域 getElementById） */
  function getItemEditorField(id) {
    const modal = document.getElementById("itemEditorModal");
    if (modal) {
      const el = modal.querySelector("#" + id);
      if (el) return el;
    }
    return document.getElementById(id);
  }

  function ensureItemEditorCategoryOption(value) {
    const catSel = getItemEditorField("itemCategory");
    const catStr = String(value || "").trim();
    if (!catSel || !catStr) return;
    const exists = Array.from(catSel.options || []).some((o) => String(o.value) === catStr);
    if (!exists) {
      const opt = document.createElement("option");
      opt.value = catStr;
      opt.textContent = catStr;
      catSel.appendChild(opt);
    }
    catSel.value = catStr;
  }

  // ---------- keys（放在最前面避免 TDZ：Cannot access before initialization） ----------
  const CUSTOMER_RECORDS_KEY = "dk_customer_records_v1";
  const CREATE_ORDER_FROM_CUSTOMER_KEY = "dk_create_order_from_customer";
  const PENDING_CUSTOMER_ORDER_LINK_KEY = "dk_pending_customer_order_link";
  const VENDOR_QUOTES_KEY = "dk_vendor_quotes_v1";

  // ---------- 緊急救援：repairAdmin=1 時只補回 config.admin ----------
  (function repairAdminIfRequested() {
    let repair = null;
    try {
      const sp = new URLSearchParams(String(location.search || "").replace(/^\?/, ""));
      repair = sp.get("repairAdmin");
    } catch (_) {
      repair = null;
    }
    if (repair !== "1") return;
    if (window.DK && typeof window.DK.isAuthLoginModeSupabase === "function" && window.DK.isAuthLoginModeSupabase()) {
      alert("Auth 模式下不使用 repairAdmin。請以 Supabase Auth 帳號登入。");
      return;
    }

    try {
      const cfgKey = window.DK?.STORAGE_KEYS?.config || "dk_site_config_v1";
      const raw = localStorage.getItem(cfgKey);
      const saved = safeParse(raw, null);
      const base = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};

      const hasAdmin = base.admin && typeof base.admin === "object" && !Array.isArray(base.admin);
      if (!hasAdmin) {
        alert("尚未設定有效的管理員帳號");
        return;
      }
      // 只保留既有 admin 物件，不寫入任何預設帳密；寫入前仍必須 strip password
      const sanitizer = window.DK?.sanitizeSiteConfigForStorage;
      const clean = typeof sanitizer === "function" ? sanitizer(base) : base;
      localStorage.setItem(cfgKey, JSON.stringify(clean));
      alert("admin 設定已檢查，請移除網址 repairAdmin=1 後使用既有帳號登入");
    } catch (e) {
      alert("admin 修復失敗：" + String(e?.message || e || "未知錯誤"));
    }
  })();

  function loadArr(key) {
    const v = safeParse(localStorage.getItem(key), null);
    return Array.isArray(v) ? v : [];
  }

  function saveArr(key, arr) {
    localStorage.setItem(key, JSON.stringify(arr));
  }

  function loadObj(key) {
    const v = safeParse(localStorage.getItem(key), null);
    return v && typeof v === "object" ? v : {};
  }

  function saveObj(key, obj) {
    localStorage.setItem(key, JSON.stringify(obj));
  }

  function pad3(n) {
    return String(n).padStart(3, "0");
  }

  function isoDate(d = new Date()) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function norm(s) {
    return String(s ?? "").trim().toLowerCase();
  }

  function toNum(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function nextSeq(scopeKey) {
    const seq = loadObj(KEYS.seq);
    const cur = Number(seq[scopeKey] || 0);
    const next = cur + 1;
    seq[scopeKey] = next;
    saveObj(KEYS.seq, seq);
    return next;
  }

  function sanitizeCode(s) {
    return String(s || "")
      .toUpperCase()
      .replaceAll(/[^A-Z0-9]/g, "")
      .slice(0, 12);
  }

  function makeItemId(prefix, modelCode) {
    const p = sanitizeCode(prefix) || "ITEM";
    const m = sanitizeCode(modelCode) || "X";
    const base = `${p}-${m}`;
    const n = nextSeq(`item:${base}`);
    return `${base}-${pad3(n)}`;
  }

  function makeOrderId(dateStr) {
    const d = String(dateStr || isoDate()).replaceAll("-", "");
    const n = nextSeq(`ord:${d}`);
    return `ORD-${d}-${pad3(n)}`;
  }

  function makeWebItemId() {
    const n = nextSeq("web");
    return `WEB-${pad3(n)}`;
  }

  function sellableQty(it) {
    const qty = Number(it?.qty || 0);
    if (!Number.isFinite(qty) || qty <= 0) return 0;
    const s = normalizeInvStatus(it?.status);
    return s === "可售" ? qty : 0;
  }

  function normalizeInvStatus(s) {
    return INV_STATUS_LEGACY_MAP[s] || s || "可售";
  }

  function getDaysOnHand(it) {
    const d = String(it?.dateIn || it?.createdAt || "").slice(0, 10);
    if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
    const then = new Date(d);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    then.setHours(0, 0, 0, 0);
    return Math.floor((today - then) / (24 * 60 * 60 * 1000));
  }

  function getAgeLevel(days) {
    if (days == null || days < 0) return null;
    if (days <= INV_AGE_DAYS.normal) return "normal";
    if (days <= INV_AGE_DAYS.attention) return "attention";
    if (days <= INV_AGE_DAYS.warning) return "warning";
    return "clearout";
  }

  // ---------- DOM ----------
  const loginCard = document.getElementById("loginCard");
  const panel = document.getElementById("panel");
  const loginBtn = document.getElementById("loginBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  const loginError = document.getElementById("loginError");
  const usernameEl = document.getElementById("username");
  const passwordEl = document.getElementById("password");

  // 只針對功能 tab（有 data-tab 的）做切換，避免點 v2 子 tab 把整個 panel 關掉
  const tabs = Array.from(document.querySelectorAll("#panel .admin-nav-children .tab[data-tab]"));
  const tabInv = document.getElementById("tab-inv");
  const tabPublish = document.getElementById("tab-publish");
  const tabFrontend = document.getElementById("tab-frontend");
  const tabVendors = document.getElementById("tab-vendors");
  const tabPurchase = document.getElementById("tab-purchase");
  const tabAp = document.getElementById("tab-ap");
  const tabCustomers = document.getElementById("tab-customers");
  const tabAttendance = document.getElementById("tab-attendance");
  const tabAccounts = document.getElementById("tab-accounts");
  const tabUsedMarket = document.getElementById("tab-used-market");
  const tabUsedEngine = document.getElementById("tab-used-engine");
  const tabUsedAcquisition = document.getElementById("tab-used-acquisition");

  // publish
  const publishSubmitBtn = document.getElementById("publishSubmitBtn");
  const publishWebGrid = document.getElementById("publishWebGrid");
  const publishMsg = document.getElementById("publishMsg");
  const publishFormCard = document.getElementById("publishFormCard");
  const publishEditor = document.getElementById("publishEditor");
  const publishEditorTitle = document.getElementById("publishEditorTitle");
  const publishEditorCloseBtn = document.getElementById("publishEditorCloseBtn");
  const publishEditorMsg = document.getElementById("publishEditorMsg");
  const webEditName = document.getElementById("webEditName");
  const webEditCategory = document.getElementById("webEditCategory");
  const webEditStockStatus = document.getElementById("webEditStockStatus");
  const webEditPrice = document.getElementById("webEditPrice");
  const webEditQty = document.getElementById("webEditQty");
  const webEditCpu = document.getElementById("webEditCpu");
  const webEditGpu = document.getElementById("webEditGpu");
  const webEditRam = document.getElementById("webEditRam");
  const webEditSsd = document.getElementById("webEditSsd");
  const webEditHighlight = document.getElementById("webEditHighlight");
  const webEditUsage = document.getElementById("webEditUsage");
  const webEditWarranty = document.getElementById("webEditWarranty");
  const webEditDelivery = document.getElementById("webEditDelivery");
  const webEditNote = document.getElementById("webEditNote");
  const webEditSaveBtn = document.getElementById("webEditSaveBtn");
  const webEditOffBtn = document.getElementById("webEditOffBtn");
  const webEditPhotosInput = document.getElementById("webEditPhotosInput");
  const webEditPhotoStrip = document.getElementById("webEditPhotoStrip");
  const publishQty = document.getElementById("publishQty");
  const publishProductName = document.getElementById("publishProductName");
  const publishCategory = document.getElementById("publishCategory");
  const publishCpu = document.getElementById("publishCpu");
  const publishGpu = document.getElementById("publishGpu");
  const publishRam = document.getElementById("publishRam");
  const publishSsd = document.getElementById("publishSsd");
  const publishHighlight = document.getElementById("publishHighlight");
  const publishUsage = document.getElementById("publishUsage");
  const publishWarranty = document.getElementById("publishWarranty");
  const publishDelivery = document.getElementById("publishDelivery");
  const publishPrice = document.getElementById("publishPrice");
  const publishPhotosInput = document.getElementById("publishPhotosInput");
  const publishPhotoStrip = document.getElementById("publishPhotoStrip");
  const publishPhotoHint = document.getElementById("publishPhotoHint");
  const publishFeaturedHome = document.getElementById("publishFeaturedHome");
  const publishFeaturedOrder = document.getElementById("publishFeaturedOrder");
  const webEditFeaturedHome = document.getElementById("webEditFeaturedHome");
  const webEditFeaturedOrder = document.getElementById("webEditFeaturedOrder");
  if (!loginCard || !panel) return;
  const authBootCard = document.getElementById("authBootCard");
  if (window.DK?.isAuthLoginModeSupabase?.()) {
    window.__dkAuthBootPending = true;
    loginCard.hidden = true;
    panel.hidden = true;
    if (logoutBtn) logoutBtn.hidden = true;
    if (authBootCard) authBootCard.hidden = false;
  }

  // ---------- 產品介紹富文本編輯器（Quill）----------
  let publishQuill = null;
  let webEditQuill = null;
  if (typeof Quill !== "undefined") {
    try {
      const SizeStyle = Quill.import("attributors/style/size");
      if (SizeStyle) {
        SizeStyle.whitelist = ["10px", "12px", "14px", "16px", "18px", "20px", "24px", "32px"];
        Quill.register(SizeStyle, true);
      }
    } catch (_) {}
    const toolbarOpt = [
      [{ size: ["small", false, "large", "huge"] }],
      ["bold", "italic", "underline"],
      [{ list: "ordered" }, { list: "bullet" }],
      ["link", "image"],
      ["clean"],
    ];
    const publishEditorEl = document.getElementById("publishSpecSummaryEditor");
    const webEditEditorEl = document.getElementById("webEditNoteEditor");
    if (publishEditorEl) {
      publishQuill = new Quill(publishEditorEl, { theme: "snow", modules: { toolbar: toolbarOpt } });
    }
    if (webEditEditorEl) {
      webEditQuill = new Quill(webEditEditorEl, { theme: "snow", modules: { toolbar: toolbarOpt } });
    }
  }

  // ---------- state ----------
  let editingWebId = null;
  let publishPhotos = []; // data URLs
  let editPhotos = []; // 編輯時的商品照片

  // ---------- helpers UI ----------
  function show(el, text) {
    if (!el) return;
    el.hidden = false;
    el.textContent = text;
  }

  function hide(el) {
    if (!el) return;
    el.hidden = true;
    el.textContent = "";
  }

  function inferFeedbackType(message) {
    const text = String(message || "");
    if (/處理中|儲存中|同步中|載入中|上傳中|建立中|更新中|正在/.test(text)) return "loading";
    if (/失敗|錯誤|異常|無法|找不到|不足|禁止|未完成|沒有.*權限|請先登入/.test(text)) return "error";
    if (/警告|注意|尚未|仍有|請先|請確認|未設定|僅存於本機/.test(text)) return "warning";
    if (/成功|已儲存|已同步|已完成|已建立|已更新|已刪除|已登記|已改為|已加入|已匯出|已複製|完成/.test(text)) return "success";
    return "info";
  }

  function initAdminFeedback() {
    const toast = document.getElementById("adminToast");
    if (!toast || toast.dataset.feedbackReady === "1") return;
    toast.dataset.feedbackReady = "1";
    let hideTimer = null;
    let lastKey = "";
    let lastAt = 0;
    let lastSource = null;
    let loadingSource = null;
    let feedbackVersion = 0;

    function hideFeedback() {
      const version = ++feedbackVersion;
      loadingSource = null;
      lastKey = "";
      lastSource = null;
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = null;
      toast.classList.remove("show");
      setTimeout(() => { if (version === feedbackVersion) toast.hidden = true; }, 220);
    }

    function showFeedback(message, type, options) {
      const text = String(message || "").trim();
      if (!text) return;
      const tone = type || inferFeedbackType(text);
      const now = Date.now();
      const key = tone + "|" + text;
      const source = (options && options.source) || null;
      if (key === lastKey && source === lastSource && now - lastAt < 900) return;
      const version = ++feedbackVersion;
      loadingSource = tone === "loading" ? source : null;
      lastSource = source;
      lastKey = key;
      lastAt = now;
      if (hideTimer) clearTimeout(hideTimer);

      const icon = document.createElement("span");
      icon.className = "admin-toast__icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = tone === "success" ? "✓" : tone === "error" ? "×" : tone === "warning" ? "!" : tone === "loading" ? "" : "i";
      const body = document.createElement("span");
      body.className = "admin-toast__body";
      const title = document.createElement("strong");
      title.textContent = tone === "success" ? "操作成功" : tone === "error" ? "操作失敗" : tone === "warning" ? "請注意" : tone === "loading" ? "處理中" : "系統通知";
      const detail = document.createElement("span");
      detail.textContent = text;
      body.append(title, detail);
      const close = document.createElement("button");
      close.type = "button";
      close.className = "admin-toast__close";
      close.setAttribute("aria-label", "關閉通知");
      close.textContent = "×";
      close.addEventListener("click", hideFeedback, { once: true });

      toast.replaceChildren(icon, body, close);
      toast.className = "admin-toast admin-toast--" + tone;
      toast.setAttribute("role", tone === "error" ? "alert" : "status");
      toast.setAttribute("aria-live", tone === "error" ? "assertive" : "polite");
      toast.hidden = false;
      requestAnimationFrame(() => { if (version === feedbackVersion) toast.classList.add("show"); });
      if (tone !== "loading") {
        const duration = Number(options && options.duration) || (tone === "error" ? 8000 : tone === "warning" ? 6000 : 4000);
        hideTimer = setTimeout(hideFeedback, duration);
      }
    }

    window.DKAdminFeedback = { show: showFeedback, hide: hideFeedback, inferType: inferFeedbackType };

    const pending = new Set();
    const flushMessage = (node) => {
      pending.delete(node);
      if (!node || node.hidden || node.closest("[hidden]") || node.dataset.noGlobalFeedback === "1") return;
      const text = String(node.textContent || "").trim();
      if (text) showFeedback(text, inferFeedbackType(text), { source: node });
    };
    const observer = new MutationObserver((mutations) => {
      // A mirrored progress message must end when its source completes or leaves the page.
      if (loadingSource && (!loadingSource.isConnected || loadingSource.closest("[hidden]") ||
          loadingSource.dataset.noGlobalFeedback === "1" || !String(loadingSource.textContent || "").trim() ||
          inferFeedbackType(loadingSource.textContent) !== "loading")) hideFeedback();
      mutations.forEach((mutation) => {
        const target = mutation.target.nodeType === 1 ? mutation.target : mutation.target.parentElement;
        const node = target && target.closest ? target.closest('[id$="Msg"]') : null;
        if (!node || pending.has(node)) return;
        pending.add(node);
        queueMicrotask(() => flushMessage(node));
      });
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "class"] });
  }

  function showCenterToast(msg, type) {
    if (!window.DKAdminFeedback) initAdminFeedback();
    window.DKAdminFeedback?.show(msg, type || inferFeedbackType(msg));
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initAdminFeedback, { once: true });
  else initAdminFeedback();

  function updateSyncStatusBar() {
    const bar = document.getElementById("syncStatusBar");
    const txt = document.getElementById("syncStatusText");
    if (!bar || !txt) return;
    const configured = window.DK?.isSupabaseConfigured?.() === true;
    if (!configured) {
      bar.className = "sync-status-bar error";
      txt.textContent = "⚠ Supabase 未設定，新增／編輯的資料僅存於本機，其他裝置無法看到。請在 shared.js 填寫 SUPABASE_URL 與 SUPABASE_ANON_KEY。";
      return;
    }
    const meta = window.DK?.getConfigSyncMeta?.() || {
      currentSource: "local",
      lastCloudSyncStatus: "never",
      lastCloudReadAt: null,
      lastCloudWriteAt: null,
      lastCloudError: null,
    };
    if (meta.lastCloudSyncStatus === "failed" && meta.lastCloudError) {
      bar.className = "sync-status-bar error";
      txt.textContent = "⚠ 上次同步失敗：" + String(meta.lastCloudError).slice(0, 80);
      return;
    }
    if (meta.lastCloudSyncStatus === "never") {
      bar.className = "sync-status-bar warning";
      txt.textContent = "Supabase 已設定，尚未驗證連線或尚未同步設定。";
      return;
    }
    bar.className = "sync-status-bar";
    const src = meta.currentSource === "cloud" ? "雲端" : "本機";
    if (meta.lastCloudWriteAt) {
      const t = new Date(meta.lastCloudWriteAt);
      const ts = Number.isNaN(t.getTime())
        ? meta.lastCloudWriteAt
        : t.toLocaleString("zh-TW", { hour12: false });
      txt.textContent = `✅ 已同步到雲端（最後寫入：${ts}，目前來源：${src}）`;
      return;
    }
    if (meta.lastCloudReadAt) {
      const t = new Date(meta.lastCloudReadAt);
      const ts = Number.isNaN(t.getTime())
        ? meta.lastCloudReadAt
        : t.toLocaleString("zh-TW", { hour12: false });
      txt.textContent = `✅ 已從雲端載入設定（最後讀取：${ts}）`;
      return;
    }
    txt.textContent = "✅ Supabase 已設定，最近一次同步成功。";
  }

  function showSyncToast(result, context) {
    const ok = result && result.ok === true;
    const failMsg = inventoryCloudFailMsg(result, result?.error || "未知錯誤");
    const msg = ok
      ? (context ? context + " 已儲存並同步到 Supabase ✓" : "已同步到 Supabase ✓")
      : "同步失敗，其他裝置無法看到： " + failMsg;
    showCenterToast(msg);
    if (!ok) {
      const bar = document.getElementById("syncStatusBar");
      const txt = document.getElementById("syncStatusText");
      if (bar && txt) {
        bar.className = "sync-status-bar error";
        txt.textContent = "⚠ 上次同步失敗：" + failMsg.slice(0, 60);
      }
    } else {
      updateSyncStatusBar();
    }
  }

  function canPerm(perm) {
    if (window.DK && typeof window.DK.canPermission === "function") return window.DK.canPermission(perm);
    return window.DK?.isAdminAuthed?.() === true;
  }
  function requirePerm(perm) {
    if (window.DK && typeof window.DK.requirePermission === "function") return window.DK.requirePermission(perm);
    return canPerm(perm);
  }
  function auditAction(action, targetId) {
    try { window.DK?.appendAuditLog?.({ action, targetId: targetId || "" }); } catch (_) {}
  }

  function applyRoleUI() {
    const user = window.DK?.getCurrentAdminUser?.() || null;
    const role = user && user.role ? user.role : "";
    document.body.classList.toggle("dk-role-staff", role === "staff");
    window.DKAssembly?.resetIfUnauthorized();
    try { syncAdminNavVisibility(); } catch (_) {}
    const label = document.getElementById("adminCurrentUser");
    if (label) {
      if (user && window.DK?.isAdminAuthed?.()) {
        const roleText = window.DK.roleLabel ? window.DK.roleLabel(user.role) : (user.role === "staff" ? "員工" : "管理員");
        label.textContent = (user.displayName || user.username || "") + "｜" + roleText;
        label.hidden = false;
      } else {
        label.textContent = "";
        label.hidden = true;
      }
    }
  }

  function applyAuthUI() {
    if (window.__dkAuthBootPending) return;
    try { window.DK?.validateAdminSession?.(); } catch (_) {}
    const authed = window.DK?.isAdminAuthed?.() === true;
    if (authBootCard) authBootCard.hidden = true;
    if (loginCard) loginCard.hidden = authed;
    if (panel) panel.hidden = !authed;
    if (logoutBtn) logoutBtn.hidden = !authed;
    applyRoleUI();
    if (authed) updateSyncStatusBar();
    if (authed) {
      const saved = (function () { try { return localStorage.getItem("dk_admin_active_tab"); } catch (_) { return null; } })();
      if (saved && !canPerm(saved)) {
        try { switchTab("inv"); } catch (_) {}
      }
    }
  }

  const ADMIN_TAB_KEY = "dk_admin_tab";
  const ADMIN_V2_KEY = "dk_admin_active_v2";
  const ADMIN_NAV_LAST_KEY = "dk_admin_nav_last_child";
  const VALID_TABS = ["inv", "publish", "frontend", "vendors", "purchase", "ap", "customers", "used-market", "used-engine", "used-acquisition", "attendance", "accounts"];
  const VALID_V2 = ["items", "ledger", "orders", "expenses", "reports"];
  const NAV_CHILD_PERM = {
    items: "items",
    orders: "orders",
    customers: "customers",
    "used-market": "used-market",
    "used-engine": "used-engine",
    "used-acquisition": "used-acquisition",
    vendors: "vendors",
    purchase: "purchase",
    ap: "ap",
    ledger: "ledger",
    expenses: "expenses",
    reports: "reports",
    publish: "publish",
    frontend: "frontend",
    attendance: "attendance",
    accounts: "accounts",
  };

  function readSavedV2() {
    try {
      const v = localStorage.getItem(ADMIN_V2_KEY);
      if (v && VALID_V2.includes(v)) return v;
    } catch (_) {}
    const active = document.querySelector(".admin-nav-children .v2-tab.active");
    const fromDom = active && active.getAttribute("data-v2");
    return (fromDom && VALID_V2.includes(fromDom)) ? fromDom : "items";
  }
  function persistV2(name) {
    if (!name || !VALID_V2.includes(name)) return;
    try { localStorage.setItem(ADMIN_V2_KEY, name); } catch (_) {}
  }
  function readAdminRouteFromHash() {
    const raw = (location.hash || "").replace(/^#/, "").trim().toLowerCase();
    const parts = raw.split("/").filter(Boolean);
    const tab = VALID_TABS.includes(parts[0]) ? parts[0] : "";
    const v2 = tab === "inv" && VALID_V2.includes(parts[1]) ? parts[1] : "";
    return { tab, v2 };
  }
  function writeAdminRoute(tabName, v2Name) {
    if (!VALID_TABS.includes(tabName)) return;
    const route = tabName === "inv"
      ? "inv/" + (VALID_V2.includes(v2Name) ? v2Name : readSavedV2())
      : tabName;
    try {
      if ((location.hash || "").replace(/^#/, "") !== route) location.hash = route;
    } catch (_) {}
  }
  function readNavLast() {
    try {
      const raw = localStorage.getItem(ADMIN_NAV_LAST_KEY);
      const o = raw ? JSON.parse(raw) : {};
      return (o && typeof o === "object" && !Array.isArray(o)) ? o : {};
    } catch (_) {
      return {};
    }
  }
  function writeNavLast(group, childKey) {
    if (!group || !childKey) return;
    const o = readNavLast();
    o[group] = childKey;
    try { localStorage.setItem(ADMIN_NAV_LAST_KEY, JSON.stringify(o)); } catch (_) {}
  }
  function navChildKeyFromBtn(btn) {
    if (!btn) return "";
    const v2 = btn.getAttribute("data-v2");
    if (v2) return "v2:" + v2;
    const tab = btn.getAttribute("data-tab");
    if (tab) return "tab:" + tab;
    return "";
  }
  function navGroupForFeature(tabName, v2Name) {
    if (tabName === "customers") return "ops";
    if (tabName === "used-market" || tabName === "used-engine" || tabName === "used-acquisition") return "used";
    if (tabName === "vendors" || tabName === "purchase" || tabName === "ap") return "purchase";
    if (tabName === "publish" || tabName === "frontend") return "site";
    if (tabName === "attendance" || tabName === "accounts") return "system";
    if (tabName === "inv") {
      if (v2Name === "ledger" || v2Name === "expenses" || v2Name === "reports") return "finance";
      return "ops";
    }
    return "ops";
  }
  function currentMainTabName() {
    if (tabPublish && !tabPublish.hidden) return "publish";
    if (tabFrontend && !tabFrontend.hidden) return "frontend";
    if (tabVendors && !tabVendors.hidden) return "vendors";
    if (tabPurchase && !tabPurchase.hidden) return "purchase";
    if (tabAp && !tabAp.hidden) return "ap";
    if (tabCustomers && !tabCustomers.hidden) return "customers";
    if (tabUsedMarket && !tabUsedMarket.hidden) return "used-market";
    if (tabUsedEngine && !tabUsedEngine.hidden) return "used-engine";
    if (tabUsedAcquisition && !tabUsedAcquisition.hidden) return "used-acquisition";
    if (tabAttendance && !tabAttendance.hidden) return "attendance";
    if (tabAccounts && !tabAccounts.hidden) return "accounts";
    return "inv";
  }
  function childPermForBtn(btn) {
    if (!btn) return "";
    const v2 = btn.getAttribute("data-v2");
    if (v2) return NAV_CHILD_PERM[v2] || v2;
    const tab = btn.getAttribute("data-tab");
    return NAV_CHILD_PERM[tab] || tab;
  }
  function isNavChildPermitted(btn) {
    const perm = childPermForBtn(btn);
    if (!perm) return false;
    return canPerm(perm);
  }
  function navChildButtons() {
    return Array.from(document.querySelectorAll("#panel .admin-nav-children .admin-nav-child"));
  }
  function navGroupButtons() {
    return Array.from(document.querySelectorAll("#panel .admin-nav-groups .admin-nav-group"));
  }
  function syncAdminNavVisibility() {
    const authed = window.DK?.isAdminAuthed?.() === true;
    const groups = navGroupButtons();
    const children = navChildButtons();
    groups.forEach(function (g) {
      const id = g.getAttribute("data-nav-group");
      if (!authed) {
        g.hidden = false;
        return;
      }
      const any = children.some(function (c) {
        return c.getAttribute("data-nav-parent") === id && isNavChildPermitted(c);
      });
      g.hidden = !any;
    });
  }
  function applyV2TabActive(name) {
    const v2 = (name && VALID_V2.includes(name)) ? name : "items";
    document.querySelectorAll(".v2-tab").forEach(function (t) {
      t.classList.toggle("active", (t.getAttribute("data-v2") || "") === v2);
    });
    persistV2(v2);
    if (currentMainTabName() === "inv") writeAdminRoute("inv", v2);
  }
  function syncAdminNav(tabName) {
    const tab = tabName || currentMainTabName();
    const v2 = readSavedV2();
    const group = navGroupForFeature(tab, v2);
    navGroupButtons().forEach(function (g) {
      g.classList.toggle("active", g.getAttribute("data-nav-group") === group);
    });
    navChildButtons().forEach(function (c) {
      const parent = c.getAttribute("data-nav-parent");
      c.hidden = parent !== group;
      let on = false;
      if (tab === "inv") on = c.getAttribute("data-v2") === v2;
      else on = c.getAttribute("data-tab") === tab;
      c.classList.toggle("active", on);
      if (on && parent === group) writeNavLast(group, navChildKeyFromBtn(c));
    });
    syncAdminNavVisibility();
  }
  function scrollAdminNavActiveIntoView() {
    const groupBtn = document.querySelector("#panel .admin-nav-groups .admin-nav-group.active");
    const childBtn = document.querySelector("#panel .admin-nav-children .admin-nav-child.active:not([hidden])");
    [groupBtn, childBtn].forEach(function (btn) {
      if (!btn || typeof btn.scrollIntoView !== "function") return;
      try {
        btn.scrollIntoView({ inline: "nearest", block: "nearest" });
      } catch (_) {
        try { btn.scrollIntoView(); } catch (__) {}
      }
    });
  }
  function confirmLeaveForTab(toTab) {
    if (toTab !== "publish" && tabPublish && !tabPublish.hidden && publishFormCard && !publishFormCard.hidden) {
      if (!confirm("上架表單尚未送出，確定要離開？")) return false;
    }
    const itemModal = document.getElementById("itemEditorModal");
    if (toTab !== "inv" && itemModal && !itemModal.hidden) {
      if (!confirm("品項編輯尚未儲存，確定要離開？")) return false;
    }
    const poEditor = document.getElementById("poEditorView");
    if (toTab !== "purchase" && tabPurchase && !tabPurchase.hidden && poEditor && !poEditor.hidden) {
      document.getElementById("poBackToListBtn")?.click();
    }
    return true;
  }
  function firstPermittedChildInGroup(group) {
    return navChildButtons().find(function (c) {
      return c.getAttribute("data-nav-parent") === group && isNavChildPermitted(c);
    }) || null;
  }
  function findNavChildByKey(group, childKey) {
    if (!childKey) return null;
    return navChildButtons().find(function (c) {
      return c.getAttribute("data-nav-parent") === group && navChildKeyFromBtn(c) === childKey && isNavChildPermitted(c);
    }) || null;
  }
  function activateNavGroup(group) {
    if (!group) return;
    const last = readNavLast()[group];
    const child = findNavChildByKey(group, last) || firstPermittedChildInGroup(group);
    if (!child) return;
    child.click();
  }

  function switchTab(name) {
    if (!canPerm(name)) {
      requirePerm(name);
      return;
    }
    try { sessionStorage.setItem(ADMIN_TAB_KEY, name); } catch (_) {}
    try { localStorage.setItem("dk_admin_active_tab", name); } catch (_) {}
    writeAdminRoute(name, name === "inv" ? readSavedV2() : "");
    for (const t of tabs) {
      if (t.getAttribute("data-tab") === name) t.classList.add("active");
      else t.classList.remove("active");
    }
    if (tabInv) tabInv.hidden = name !== "inv";
    if (tabPublish) tabPublish.hidden = name !== "publish";
    if (tabFrontend) tabFrontend.hidden = name !== "frontend";
    if (tabVendors) tabVendors.hidden = name !== "vendors";
    if (tabPurchase) tabPurchase.hidden = name !== "purchase";
    if (tabAp) tabAp.hidden = name !== "ap";
    if (tabCustomers) tabCustomers.hidden = name !== "customers";
    if (tabUsedMarket) tabUsedMarket.hidden = name !== "used-market";
    if (tabUsedEngine) tabUsedEngine.hidden = name !== "used-engine";
    if (tabUsedAcquisition) tabUsedAcquisition.hidden = name !== "used-acquisition";
    if (tabAttendance) tabAttendance.hidden = name !== "attendance";
    if (tabAccounts) tabAccounts.hidden = name !== "accounts";
    if (name === "inv") {
      let v2Now = readSavedV2();
      if ((v2Now === "ledger" || v2Now === "expenses" || v2Now === "reports") && !canPerm(v2Now)) {
        v2Now = canPerm("items") ? "items" : "orders";
      }
      applyV2TabActive(v2Now);
      const doRefresh = () => {
        if (typeof window.__adminV2Refresh === "function") window.__adminV2Refresh();
      };
      if (window.DK && typeof window.DK.fetchV2DataFromSupabase === "function") {
        window.DK.fetchV2DataFromSupabase().then(doRefresh).catch(doRefresh);
      } else {
        doRefresh();
      }
    }
    if (name === "publish") {
      if (publishFormCard) publishFormCard.hidden = true;
      renderPublish();
    }
    if (name === "frontend") loadFrontendForm();
    if (name === "vendors") {
      showVendorManageMsg("");
      renderVendorOptions();
      if (typeof renderVendorQuoteVendorSelect === "function") renderVendorQuoteVendorSelect();
      if (typeof renderVendorQuoteCategorySelect === "function") renderVendorQuoteCategorySelect();
      if (typeof renderVendorQuotes === "function") renderVendorQuotes();
      if (typeof renderVendorQuotesSyncPanel === "function") renderVendorQuotesSyncPanel();
    }
    if (name === "purchase") {
      try {
        if (typeof window.__dkPurchaseOrdersOnShow === "function") window.__dkPurchaseOrdersOnShow();
      } catch (_) {}
    }
    if (name === "ap") {
      try {
        if (typeof window.__dkApOnShow === "function") window.__dkApOnShow();
      } catch (_) {}
    }
    if (name === "customers") {
      if (typeof renderCustomerRecordsPage === "function") renderCustomerRecordsPage();
    }
    if (name === "used-market") {
      try {
        if (typeof window.__dkUsedMarketOnShow === "function") window.__dkUsedMarketOnShow();
      } catch (_) {}
    }
    if (name === "used-engine") {
      try {
        if (typeof window.__dkUsedEngineOnShow === "function") window.__dkUsedEngineOnShow();
      } catch (_) {}
    }
    if (name === "used-acquisition") {
      try {
        if (typeof window.__dkUsedAcquisitionOnShow === "function") window.__dkUsedAcquisitionOnShow();
      } catch (_) {}
    }
    if (name === "attendance") {
      try {
        if (typeof window.__dkAttendanceOnShow === "function") window.__dkAttendanceOnShow();
      } catch (_) {}
    }
    if (name === "accounts") {
      if (typeof renderAccountsPage === "function") renderAccountsPage();
    }
    syncAdminNav(name);
    scrollAdminNavActiveIntoView();
  }

  // ---------- 上架管理（publish）：renderPublish / submitPublish / 編輯／圖片壓縮 ----------
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image load failed"));
      img.src = src;
    });
  }
  async function fileToCompressedDataUrl(file, opts = {}) {
    const { maxW = 960, maxH = 960, quality = 0.78 } = opts;
    const src = await readFileAsDataUrl(file);
    const img = await loadImage(src);
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const scale = Math.min(1, maxW / iw, maxH / ih);
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL("image/jpeg", quality);
  }

  function dataURLToBlob(dataUrl) {
    const parts = dataUrl.split(",");
    const mime = (parts[0].match(/:(.*?);/) || [])[1] || "image/jpeg";
    const bin = atob(parts[1] || "");
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  /**
   * 壓縮並取得照片 URL。
   * Auth / 401 / 403 不得 fallback data URL（會掩蓋權限錯誤並把 base64 寫進 inventory）。
   * 僅網路／Storage 非權限失敗時保留 data URL fallback。
   */
  async function compressAndResolvePhotoUrl(file, opts = {}) {
    const dataUrl = await fileToCompressedDataUrl(file, opts);
    const upload = window.DK?.uploadImageToSupabaseStorage;
    if (typeof upload !== "function") return dataUrl;
    const blob = dataURLToBlob(dataUrl);
    const path = "products/" + Date.now() + "-" + Math.random().toString(36).slice(2, 8) + ".jpg";
    const result = await upload(blob, path);
    if (typeof result === "string" && result) return result;
    if (result && result.ok && result.url) return result.url;
    if (isStorageAuthDenied(result)) {
      const err = new Error(inventoryCloudFailMsg(result, "你沒有此資料權限"));
      err.code = result.code || (result.notAuthenticated ? "not_authenticated" : "permission_denied");
      throw err;
    }
    return dataUrl;
  }

  function renderPublishPhotoStrip() {
    if (!publishPhotoStrip) return;
    const n = publishPhotos.length;
    publishPhotoStrip.innerHTML = publishPhotos.map((url, i) => `<span class="photo-thumb" data-i="${i}">
      <img src="${escapeHtml(url)}" alt="" />
      <button type="button" class="btn-remove-photo" data-i="${i}">×</button>
      <div class="photo-thumb-order">
        <button type="button" class="btn-move-photo btn-move-up" data-i="${i}" title="上移" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="btn-move-photo btn-move-down" data-i="${i}" title="下移" ${i === n - 1 ? "disabled" : ""}>↓</button>
      </div>
    </span>`).join("");
    publishPhotoStrip.querySelectorAll(".btn-remove-photo").forEach((btn) => {
      btn.addEventListener("click", () => {
        publishPhotos.splice(Number(btn.getAttribute("data-i")), 1);
        renderPublishPhotoStrip();
      });
    });
    publishPhotoStrip.querySelectorAll(".btn-move-up").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.getAttribute("data-i"));
        if (i > 0) {
          [publishPhotos[i - 1], publishPhotos[i]] = [publishPhotos[i], publishPhotos[i - 1]];
          renderPublishPhotoStrip();
        }
      });
    });
    publishPhotoStrip.querySelectorAll(".btn-move-down").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.getAttribute("data-i"));
        if (i < publishPhotos.length - 1) {
          [publishPhotos[i], publishPhotos[i + 1]] = [publishPhotos[i + 1], publishPhotos[i]];
          renderPublishPhotoStrip();
        }
      });
    });
  }

  function renderPublish() {
    const items = window.DK?.getInventory?.() || [];
    const publishEmpty = document.getElementById("publishWebEmpty");
    if (publishWebEmpty) publishEmpty.hidden = items.length > 0;
    if (!publishWebGrid) return;
    publishWebGrid.innerHTML = items.map((it) => {
      const name = escapeHtml(it.name || it.id || "");
      const cat = escapeHtml(it.category || "");
      const price = typeof it.price === "number" ? it.price.toLocaleString("zh-TW") : "-";
      const firstPhoto = Array.isArray(it.photos) && it.photos.length > 0 ? it.photos[0] : "";
      return `<div class="publish-web-card" data-id="${escapeHtml(it.id)}">
        <div class="publish-web-card-img">${firstPhoto ? `<img src="${escapeHtml(firstPhoto)}" alt="" />` : "<span class=\"publish-web-card-noimg\">無圖片</span>"}</div>
        <div class="publish-web-card-body">
          <div class="publish-web-card-title">${name}</div>
          <div class="muted">${cat} · NT$ ${price}</div>
        </div>
        <button type="button" class="btn btn-ghost btn-sm btn-edit-web">編輯</button>
      </div>`;
    }).join("");
    publishWebGrid.querySelectorAll(".btn-edit-web").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.closest(".publish-web-card")?.getAttribute("data-id");
        if (id) openPublishEditor(id);
      });
    });
    updatePublishStorageInfo(items);
  }

  async function updatePublishStorageInfo(items) {
    const el = document.getElementById("publishStorageInfo");
    if (!el) return;
    const raw = window.DK?.getInventory ? window.DK.getInventory() : items;
    const list = Array.isArray(raw) ? raw : [];
    const jsonStr = JSON.stringify(list);
    const bytes = new Blob([jsonStr]).size;
    const kb = (bytes / 1024).toFixed(1);
    let html = `商品資料約 ${kb} KB`;
    try {
      if (typeof navigator !== "undefined" && navigator.storage && typeof navigator.storage.estimate === "function") {
        const est = await navigator.storage.estimate();
        const used = (est.usage || 0) / 1024 / 1024;
        const quota = (est.quota || 0) / 1024 / 1024;
        html += ` · 本網站儲存已用約 ${used.toFixed(1)} MB / 上限約 ${quota.toFixed(0)} MB`;
      }
    } catch (_) {}
    html += "（本機約 5MB 上限，無法升級；若儲存失敗請減少照片或縮小圖）";
    el.textContent = html;
  }

  function renderEditPhotoStrip() {
    if (!webEditPhotoStrip) return;
    const n = editPhotos.length;
    webEditPhotoStrip.innerHTML = editPhotos.map((url, i) => `<span class="photo-thumb" data-i="${i}">
      <img src="${escapeHtml(url)}" alt="" />
      <button type="button" class="btn-remove-photo" data-i="${i}">×</button>
      <div class="photo-thumb-order">
        <button type="button" class="btn-move-photo btn-move-up" data-i="${i}" title="上移" ${i === 0 ? "disabled" : ""}>↑</button>
        <button type="button" class="btn-move-photo btn-move-down" data-i="${i}" title="下移" ${i === n - 1 ? "disabled" : ""}>↓</button>
      </div>
    </span>`).join("");
    webEditPhotoStrip.querySelectorAll(".btn-remove-photo").forEach((btn) => {
      btn.addEventListener("click", () => {
        editPhotos.splice(Number(btn.getAttribute("data-i")), 1);
        renderEditPhotoStrip();
      });
    });
    webEditPhotoStrip.querySelectorAll(".btn-move-up").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.getAttribute("data-i"));
        if (i > 0) {
          [editPhotos[i - 1], editPhotos[i]] = [editPhotos[i], editPhotos[i - 1]];
          renderEditPhotoStrip();
        }
      });
    });
    webEditPhotoStrip.querySelectorAll(".btn-move-down").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.getAttribute("data-i"));
        if (i < editPhotos.length - 1) {
          [editPhotos[i], editPhotos[i + 1]] = [editPhotos[i + 1], editPhotos[i]];
          renderEditPhotoStrip();
        }
      });
    });
  }

  function syncFeaturedOrderEnabled(checkEl, orderEl) {
    if (!orderEl) return;
    const on = !!(checkEl && checkEl.checked);
    orderEl.disabled = !on;
  }

  function readFeaturedFromForm(checkEl, orderEl) {
    const featuredHome = !!(checkEl && checkEl.checked);
    let featuredOrder = null;
    if (featuredHome && orderEl) {
      const n = Number(orderEl.value);
      if (Number.isFinite(n) && n >= 1) featuredOrder = Math.floor(n);
    } else if (orderEl && orderEl.value !== "" && orderEl.value != null) {
      const n = Number(orderEl.value);
      if (Number.isFinite(n) && n >= 1) featuredOrder = Math.floor(n);
    }
    return { featuredHome, featuredOrder };
  }

  function fillFeaturedToForm(checkEl, orderEl, item) {
    const on = item?.featuredHome === true || String(item?.featuredHome).toLowerCase() === "true";
    if (checkEl) checkEl.checked = on;
    if (orderEl) {
      const n = Number(item?.featuredOrder);
      orderEl.value = Number.isFinite(n) && n >= 1 ? String(Math.floor(n)) : "";
    }
    syncFeaturedOrderEnabled(checkEl, orderEl);
  }

  function openPublishEditor(webId) {
    editingWebId = webId || null;
    const items = window.DK?.getInventory?.() || [];
    const it = webId ? items.find((x) => x.id === webId) : null;
    const v2Item = webId && typeof window.DK?.getItems === "function" ? window.DK.getItems().find((x) => String(x?.id) === String(webId)) : null;
    const qtyFromStock = v2Item != null && Number.isFinite(Number(v2Item.qty_on_hand)) ? Number(v2Item.qty_on_hand) : null;
    if (publishEditorTitle) publishEditorTitle.textContent = it ? "編輯：" + (it.name || it.id) : "";
    if (webEditName) webEditName.value = it?.name ?? "";
    if (webEditCategory) webEditCategory.value = it?.category ?? "文書";
    if (webEditStockStatus) webEditStockStatus.value = it?.stockStatus ?? "現貨";
    if (webEditPrice) webEditPrice.value = it?.price ?? "";
    if (webEditCpu) webEditCpu.value = it?.cpu ?? it?.spec_cpu ?? "";
    if (webEditGpu) webEditGpu.value = it?.gpu ?? it?.spec_gpu ?? "";
    if (webEditRam) webEditRam.value = it?.ram ?? it?.spec_ram ?? "";
    if (webEditSsd) webEditSsd.value = it?.ssd ?? it?.spec_ssd ?? "";
    if (webEditHighlight) webEditHighlight.value = it?.highlight ?? "";
    if (webEditUsage) webEditUsage.value = it?.suitableUse ?? "";
    if (webEditWarranty) webEditWarranty.value = it?.warrantyInfo ?? "";
    if (webEditDelivery) webEditDelivery.value = it?.deliveryInfo ?? "";
    if (webEditQty) {
      if (qtyFromStock != null) {
        webEditQty.value = String(qtyFromStock);
        webEditQty.readOnly = true;
        webEditQty.title = "此商品對應庫存+記帳品項，數量由庫存+記帳自動帶入";
      } else {
        webEditQty.value = it?.qty ?? it?.stock ?? 1;
        webEditQty.readOnly = false;
        webEditQty.title = "";
      }
    }
    const qtyHint = document.getElementById("webEditQtyHint");
    if (qtyHint) qtyHint.style.display = qtyFromStock != null ? "block" : "none";
    fillFeaturedToForm(webEditFeaturedHome, webEditFeaturedOrder, it);
    if (webEditQuill && webEditQuill.root) webEditQuill.root.innerHTML = it?.note?.trim() ?? "";
    editPhotos = Array.isArray(it?.photos) ? [...it.photos] : [];
    renderEditPhotoStrip();
    if (webEditPhotosInput) webEditPhotosInput.value = "";
    if (publishEditor) publishEditor.hidden = false;
    if (publishEditorMsg) publishEditorMsg.hidden = true;
  }

  function closePublishEditor() {
    if (publishEditor) publishEditor.hidden = true;
    editingWebId = null;
  }

  function inventoryCloudFailMsg(result, fallback) {
    if (result && result.notAuthenticated) return "請先登入後台";
    if (result && (result.forbidden || result.permissionDenied || result.code === "permission_denied")) {
      return "你沒有此資料權限";
    }
    const err = result && result.error ? String(result.error) : "";
    if (err === "請先登入後台" || err === "你沒有此資料權限") return err;
    return err || fallback || "雲端同步失敗";
  }

  function isStorageAuthDenied(result) {
    if (!result || typeof result !== "object") return false;
    if (result.notAuthenticated || result.permissionDenied || result.forbidden) return true;
    return result.code === "not_authenticated" || result.code === "permission_denied";
  }

  function storagePublicUrlFromUpload(result) {
    if (typeof result === "string" && result) return result;
    if (result && result.ok && result.url) return result.url;
    return "";
  }

  function photoProcessFailMsg(e) {
    const code = e && e.code;
    const msg = String((e && e.message) || "");
    if (code === "not_authenticated" || msg === "請先登入後台") return "請先登入後台";
    if (code === "permission_denied" || msg === "你沒有此資料權限") return "你沒有此資料權限";
    return "相片處理失敗：" + (msg || String(e));
  }

  async function savePublishEditor() {
    if (!requirePerm("publish")) return;
    if (!editingWebId) {
      showCenterToast("請先選擇要編輯的商品");
      return;
    }
    const items = window.DK?.getInventory?.() || [];
    const idx = items.findIndex((x) => x.id === editingWebId);
    if (idx < 0) {
      showCenterToast("找不到該商品，請重新整理後再試");
      return;
    }
    if (webEditSaveBtn) {
      webEditSaveBtn.disabled = true;
      webEditSaveBtn.textContent = "儲存中…";
    }
    showCenterToast("儲存中…");
    try {
    const v2Item = typeof window.DK?.getItems === "function" ? window.DK.getItems().find((x) => String(x?.id) === String(editingWebId)) : null;
    const resolvedQty = v2Item != null && Number.isFinite(Number(v2Item.qty_on_hand)) ? Number(v2Item.qty_on_hand) : (Number(webEditQty?.value) ?? items[idx].qty);
    const featured = readFeaturedFromForm(webEditFeaturedHome, webEditFeaturedOrder);
    items[idx] = {
        ...items[idx],
        name: webEditName?.value?.trim() ?? items[idx].name,
        category: webEditCategory?.value ?? items[idx].category,
        stockStatus: webEditStockStatus?.value ?? items[idx].stockStatus,
        price: Number(webEditPrice?.value) || items[idx].price,
        qty: resolvedQty,
        cpu: webEditCpu?.value?.trim() ?? items[idx].cpu,
        gpu: webEditGpu?.value?.trim() ?? items[idx].gpu,
        ram: webEditRam?.value?.trim() ?? items[idx].ram,
        ssd: webEditSsd?.value?.trim() ?? items[idx].ssd,
        highlight: webEditHighlight?.value?.trim() ?? items[idx].highlight,
        suitableUse: webEditUsage?.value?.trim() ?? items[idx].suitableUse,
        warrantyInfo: webEditWarranty?.value?.trim() ?? items[idx].warrantyInfo,
        deliveryInfo: webEditDelivery?.value?.trim() ?? items[idx].deliveryInfo,
        note: webEditQuill && webEditQuill.root ? webEditQuill.root.innerHTML.trim() : (items[idx].note || ""),
        photos: [...editPhotos],
        featuredHome: featured.featuredHome,
        featuredOrder: featured.featuredOrder,
      };
      window.DK?.saveInventory?.(items);
      let msg = "已儲存";
      if (window.DK?.upsertInventoryItemToSupabase) {
        try {
          const result = await window.DK.upsertInventoryItemToSupabase(items[idx]);
          if (result && !result.ok && result?.error) msg = "已存本機，Supabase 同步失敗：" + inventoryCloudFailMsg(result, result.error);
        } catch (e) {
          msg = "已存本機，Supabase 同步失敗：" + (e?.message || String(e));
        }
      }
      renderPublish();
      showCenterToast(msg);
    } catch (e) {
      const isQuota = e && (e.name === "QuotaExceededError" || e.code === 22);
      const msg = isQuota
        ? "瀏覽器本機儲存已滿（約 5MB 上限，無法升級）。請減少照片張數或改用較小圖片後再儲存。"
        : "儲存失敗：" + (e?.message || String(e));
      showCenterToast(msg);
    } finally {
      if (webEditSaveBtn) {
        webEditSaveBtn.disabled = false;
        webEditSaveBtn.textContent = "儲存";
      }
    }
  }

  async function removeFromWeb(webId) {
    if (!requirePerm("publish")) return;
    const items = (window.DK?.getInventory?.() || []).filter((x) => x.id !== webId);
    window.DK?.saveInventory?.(items);
    let syncOk = true;
    if (window.DK?.deleteInventoryItemFromSupabase) {
      try {
        const result = await window.DK.deleteInventoryItemFromSupabase(webId);
        syncOk = result && result.ok === true;
        if (!syncOk) {
          show(publishMsg, "已從本機下架，但 Supabase 同步刪除失敗：" + inventoryCloudFailMsg(result, "下架同步失敗"));
          if (typeof showSyncToast === "function") showSyncToast({ ok: false, error: inventoryCloudFailMsg(result, "下架同步失敗") }, "下架");
        }
      } catch (e) {
        syncOk = false;
        show(publishMsg, "已從本機下架，Supabase 同步失敗：" + (e?.message || String(e)));
        if (typeof showSyncToast === "function") showSyncToast({ ok: false, error: e?.message || String(e) }, "下架");
      }
    }
    renderPublish();
    closePublishEditor();
    if (syncOk && publishMsg) { show(publishMsg, "已下架"); publishMsg.hidden = false; setTimeout(() => hide(publishMsg), 2000); }
  }

  async function submitPublish() {
    if (!requirePerm("publish")) return;
    const name = document.getElementById("publishProductName")?.value?.trim();
    const category = document.getElementById("publishCategory")?.value ?? "文書";
    const priceEl = document.getElementById("publishPrice");
    const price = Number(priceEl?.value) || 0;
    const qty = Number(document.getElementById("publishQty")?.value) || 1;
    if (!name) {
      show(publishMsg, "請填寫商品名稱");
      if (publishMsg) publishMsg.hidden = false;
      return;
    }
    const id = makeWebItemId();
    const featured = readFeaturedFromForm(publishFeaturedHome, publishFeaturedOrder);
    const item = {
      id,
      name,
      category,
      stockStatus: "現貨",
      price: price || 0,
      tags: [],
      cpu: publishCpu?.value?.trim() || "",
      gpu: publishGpu?.value?.trim() || "",
      ram: publishRam?.value?.trim() || "",
      ssd: publishSsd?.value?.trim() || "",
      highlight: publishHighlight?.value?.trim() || "",
      suitableUse: publishUsage?.value?.trim() || "",
      warrantyInfo: publishWarranty?.value?.trim() || "",
      deliveryInfo: publishDelivery?.value?.trim() || "",
      note: (publishQuill && publishQuill.root ? publishQuill.root.innerHTML.trim() : "") ?? "",
      photos: [...publishPhotos],
      featuredHome: featured.featuredHome,
      featuredOrder: featured.featuredOrder,
    };
    const items = window.DK?.getInventory?.() || [];
    items.push(item);
    window.DK?.saveInventory?.(items);
    let syncOk = true;
    if (window.DK?.upsertInventoryItemToSupabase) {
      try {
        const result = await window.DK.upsertInventoryItemToSupabase(item);
        syncOk = result && result.ok === true;
        if (!syncOk) {
          show(publishMsg, "已存於本機，但 Supabase 同步失敗：" + inventoryCloudFailMsg(result, "上架同步失敗"));
          if (typeof showSyncToast === "function") showSyncToast({ ok: false, error: inventoryCloudFailMsg(result, "上架同步失敗") }, "上架");
        }
      } catch (e) {
        syncOk = false;
        show(publishMsg, "已存於本機，Supabase 同步失敗：" + (e?.message || String(e)));
        if (typeof showSyncToast === "function") showSyncToast({ ok: false, error: e?.message || String(e) }, "上架");
      }
    }
    publishPhotos.length = 0;
    renderPublishPhotoStrip();
    [publishProductName, publishCpu, publishGpu, publishRam, publishSsd, publishHighlight, publishUsage, publishWarranty, publishDelivery, publishPrice].forEach((el) => {
      if (el) el.value = "";
    });
    if (publishQuill && publishQuill.root) publishQuill.root.innerHTML = "";
    if (publishFormCard) publishFormCard.hidden = true;
    if (syncOk) show(publishMsg, "已上架：" + name);
    if (publishMsg) publishMsg.hidden = false;
    renderPublish();
    setTimeout(() => hide(publishMsg), syncOk ? 3000 : 8000);
  }

  for (const t of tabs) {
    t.addEventListener("click", () => {
      const toTab = t.dataset.tab;
      if (!confirmLeaveForTab(toTab)) return;
      switchTab(toTab);
    });
  }
  navGroupButtons().forEach(function (btn) {
    btn.addEventListener("click", function () {
      const group = btn.getAttribute("data-nav-group");
      activateNavGroup(group);
    });
  });
  /* F5 重新整理後還原上次分頁：網址優先，並保留庫存區的子分頁 */
  function restoreAdminTab() {
    const fromRoute = readAdminRouteFromHash();
    const fromStorage = (function () { try { return localStorage.getItem("dk_admin_active_tab"); } catch (_) { return null; } })();
    const hasPanel = (name) =>
      (name === "inv" && tabInv) ||
      (name === "publish" && tabPublish) ||
      (name === "frontend" && tabFrontend) ||
      (name === "vendors" && tabVendors) ||
      (name === "purchase" && tabPurchase) ||
      (name === "ap" && tabAp) ||
      (name === "customers" && tabCustomers) ||
      (name === "used-market" && tabUsedMarket) ||
      (name === "used-engine" && tabUsedEngine) ||
      (name === "used-acquisition" && tabUsedAcquisition) ||
      (name === "attendance" && tabAttendance) ||
      (name === "accounts" && tabAccounts);
    function restoreV2ForInv(routeV2) {
      let v2 = (routeV2 && VALID_V2.includes(routeV2)) ? routeV2 : readSavedV2();
      if ((v2 === "ledger" || v2 === "expenses" || v2 === "reports") && !canPerm(v2)) {
        v2 = canPerm("items") ? "items" : "orders";
      }
      applyV2TabActive(v2);
      const handler = window.__adminV2Handler;
      if (typeof handler === "function") {
        try { handler(v2); } catch (_) {}
      }
    }
    const preferredTab = (fromRoute.tab && hasPanel(fromRoute.tab) && canPerm(fromRoute.tab))
      ? fromRoute.tab
      : ((fromStorage && VALID_TABS.includes(fromStorage) && hasPanel(fromStorage) && canPerm(fromStorage)) ? fromStorage : "");
    if (preferredTab) {
      if (preferredTab === "inv") restoreV2ForInv(fromRoute.tab === "inv" ? fromRoute.v2 : "");
      switchTab(preferredTab);
      return;
    }
    const saved = (function () { try { return sessionStorage.getItem(ADMIN_TAB_KEY); } catch (_) { return null; } })();
    if (saved && VALID_TABS.includes(saved) && canPerm(saved)) {
      if (saved === "inv") restoreV2ForInv();
      switchTab(saved);
    }
  }
  function formatSupabaseLoginError(code) {
    const c = String(code || "");
    if (c === "profile_disabled") return "此帳號已停用";
    if (c === "profile_missing" || c === "role_invalid") return "帳號資料不完整，無法登入";
    if (c === "username_mismatch") return "帳號資料不一致，無法登入";
    if (c === "network" || c === "email_not_confirmed") {
      if (c === "email_not_confirmed") return "帳號尚未確認，無法登入";
      return "登入服務暫時無法連線，請稍後再試。";
    }
    return "帳號或密碼錯誤。";
  }
  async function doLogin() {
    hide(loginError);
    const u = String(usernameEl?.value || "").trim();
    const p = String(passwordEl?.value || "");
    if (window.DK?.isAuthLoginModeSupabase?.()) {
      if (loginBtn) loginBtn.disabled = true;
      try {
        const fn = window.DK.signInSupabaseAdmin;
        const res = typeof fn === "function" ? await fn(u, p) : null;
        if (res && res.ok) {
          applyAuthUI();
          try {
            if (typeof window.DK.pullVendorQuotesFromCloud === "function") {
              window.DK.pullVendorQuotesFromCloud().catch(function () {});
            }
            if (typeof window.DK.pullPurchaseOrdersFromCloud === "function") {
              window.DK.pullPurchaseOrdersFromCloud().catch(function () {});
            }
            if (typeof window.DK.fetchV2DataFromSupabase === "function") {
              window.DK.fetchV2DataFromSupabase().then(function () {
                try { if (typeof window.__adminV2Refresh === "function") window.__adminV2Refresh(); } catch (_) {}
              }).catch(function () {});
            }
          } catch (_) {}
          try {
            const saved = localStorage.getItem("dk_admin_active_tab") || sessionStorage.getItem(ADMIN_TAB_KEY);
            if (saved && VALID_TABS.includes(saved) && canPerm(saved)) switchTab(saved);
            else switchTab("inv");
          } catch (_) {
            try { switchTab("inv"); } catch (__) {}
          }
          return;
        }
        show(loginError, formatSupabaseLoginError(res && res.code));
      } catch (_) {
        show(loginError, "登入服務暫時無法連線，請稍後再試。");
      } finally {
        if (loginBtn) loginBtn.disabled = false;
      }
      return;
    }
    const found = window.DK?.findAdminUserByCredentials ? window.DK.findAdminUserByCredentials(u, p) : null;
    if (found) {
      if (found.enabled === false) {
        show(loginError, "此帳號已停用。");
        return;
      }
      try { window.DK.ensureAdminUsersPersisted?.(); } catch (_) {}
      window.DK.setAdminSession?.({
        userId: found.id,
        username: found.username,
        displayName: found.displayName,
        role: found.role,
        loginAt: new Date().toISOString(),
      });
      applyAuthUI();
      try {
        const saved = localStorage.getItem("dk_admin_active_tab") || sessionStorage.getItem(ADMIN_TAB_KEY);
        if (saved && VALID_TABS.includes(saved) && canPerm(saved)) switchTab(saved);
        else switchTab("inv");
      } catch (_) {
        try { switchTab("inv"); } catch (__) {}
      }
      return;
    }
    const hasAdmin = window.DK?.hasEnabledAdminAccount ? window.DK.hasEnabledAdminAccount() : false;
    if (!hasAdmin) {
      show(loginError, "尚未設定有效的管理員帳號");
      return;
    }
    show(loginError, "帳號或密碼錯誤。");
  }

  // 先綁定登入/登出，避免 restoreAdminTab 若拋錯導致登入事件未綁定
  loginBtn?.addEventListener("click", doLogin);
  passwordEl?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") doLogin();
  });
  logoutBtn?.addEventListener("click", () => {
    // 登出只清登入狀態，不清除 config / 業務資料
    if (window.DK?.isAuthLoginModeSupabase?.()) {
      const fn = window.DK.signOutSupabaseAdmin;
      Promise.resolve(typeof fn === "function" ? fn() : null).then(function (res) {
        applyAuthUI();
        if (res && res.apiOk === false) {
          show(loginError, "本機登入狀態已清除；雲端登出未完成。");
        }
      }).catch(function () {
        try { window.DK?.setAdminAuthed?.(false); } catch (_) {}
        applyAuthUI();
        show(loginError, "本機登入狀態已清除；雲端登出未完成。");
      });
      return;
    }
    window.DK?.setAdminAuthed?.(false);
    applyAuthUI();
  });
  window.addEventListener("dk:config-updated", () => {
    applyAuthUI();
    if (typeof renderAccountsPage === "function" && tabAccounts && !tabAccounts.hidden) renderAccountsPage();
  });

  function showAccountMsg(text) {
    const el = document.getElementById("accountMsg");
    if (!el) return;
    if (!text) { el.hidden = true; el.textContent = ""; return; }
    el.hidden = false;
    el.textContent = text;
  }
  function isAccountEditMode() {
    return !!String(document.getElementById("accountEditId")?.value || "").trim();
  }
  function isCurrentLoggedInAccount(id, username) {
    const me = window.DK.getCurrentAdminUser ? window.DK.getCurrentAdminUser() : null;
    if (!me) return false;
    const idStr = String(id || "").trim();
    if (idStr && String(me.userId || "") === idStr) return true;
    const u = String(username || "").trim().toLowerCase();
    const mine = String(me.username || "").trim().toLowerCase();
    return !!(u && mine && u === mine);
  }
  let __dkAccountProfiles = [];
  function mapAccountProfile(row) {
    if (!row || !row.id) return null;
    return {
      id: String(row.id),
      username: String(row.username || ""),
      displayName: String(row.displayName || row.display_name || row.username || ""),
      role: row.role === "admin" ? "admin" : "staff",
      enabled: row.enabled === true,
      createdAt: row.createdAt || row.created_at || null,
    };
  }
  function sortAccountProfiles(list) {
    return (list || []).slice().sort(function (a, b) {
      if (!!a.enabled !== !!b.enabled) return a.enabled ? -1 : 1;
      const ua = String(a.username || "").toLowerCase();
      const ub = String(b.username || "").toLowerCase();
      if (ua !== ub) return ua < ub ? -1 : 1;
      const ta = Date.parse(a.createdAt || 0) || 0;
      const tb = Date.parse(b.createdAt || 0) || 0;
      return ta - tb;
    });
  }
  function countEnabledAdmins(users, exceptId) {
    return (users || []).filter((u) => u.role === "admin" && u.enabled && u.id !== exceptId).length;
  }
  function syncAccountFormMode() {
    const isEdit = isAccountEditMode();
    const titleEl = document.getElementById("accountFormTitle");
    const noteText = document.getElementById("accountAuthNoteText");
    const saveBtn = document.getElementById("accountSaveBtn");
    const createBtn = document.getElementById("accountCreateBtn");
    const provisionEl = document.getElementById("accountProvisionBanner");
    const pwField = document.getElementById("accountPasswordField");
    const enField = document.getElementById("accountEnabledField");
    const canCreate = !!(window.DK?.isAuthLoginModeSupabase?.() && typeof window.DK.createBackofficeAuthUser === "function");
    if (titleEl) titleEl.textContent = isEdit ? "編輯帳號" : "新增帳號";
    if (noteText) {
      noteText.textContent = isEdit
        ? "此帳號使用 Supabase Auth。登入帳號不可更改。角色與啟用狀態會寫入 profiles。"
        : "密碼由 Supabase Auth 管理，不會儲存在 DK 後台。";
    }
    if (saveBtn) {
      saveBtn.hidden = !isEdit;
      saveBtn.disabled = !isEdit;
      saveBtn.textContent = "儲存帳號";
    }
    if (createBtn) {
      createBtn.hidden = isEdit;
      createBtn.disabled = isEdit || !canCreate;
      createBtn.textContent = "建立登入帳號";
    }
    if (pwField) pwField.hidden = isEdit;
    if (enField) enField.hidden = !isEdit;
    if (provisionEl) provisionEl.hidden = isEdit;
    const userEl = document.getElementById("accountUsername");
    if (userEl) userEl.readOnly = isEdit;
    const editingSelf = isEdit && isCurrentLoggedInAccount(
      document.getElementById("accountEditId")?.value,
      userEl && userEl.value
    );
    const selfLock = document.getElementById("accountSelfLockHint");
    if (selfLock) selfLock.hidden = !editingSelf;
    const roleEl = document.getElementById("accountRole");
    const enEl = document.getElementById("accountEnabled");
    const staffOpt = roleEl && roleEl.querySelector('option[value="staff"]');
    if (staffOpt) staffOpt.disabled = !!editingSelf;
    const offOpt = enEl && enEl.querySelector('option[value="0"]');
    if (offOpt) offOpt.disabled = !!editingSelf;
  }
  function clearAccountPasswordField() {
    const passEl = document.getElementById("accountInitialPassword");
    if (passEl) {
      passEl.value = "";
      passEl.type = "password";
    }
    const tog = document.getElementById("accountPasswordToggle");
    if (tog) tog.textContent = "顯示";
  }
  function resetAccountForm() {
    const idEl = document.getElementById("accountEditId");
    if (idEl) idEl.value = "";
    const nameEl = document.getElementById("accountDisplayName");
    const userEl = document.getElementById("accountUsername");
    const roleEl = document.getElementById("accountRole");
    const enEl = document.getElementById("accountEnabled");
    if (nameEl) nameEl.value = "";
    if (userEl) userEl.value = "";
    if (roleEl) roleEl.value = "staff";
    if (enEl) enEl.value = "1";
    clearAccountPasswordField();
    showAccountMsg("");
    const formHelp = document.getElementById("accountFormRoleHelp");
    if (formHelp && !formHelp.hidden) fillRoleHelpPanel(formHelp, "staff");
    syncAccountFormMode();
  }
  /** 僅供帳號管理畫面說明，對應目前 STAFF_ALLOWED_PERMS / ADMIN_ONLY_PERMS，不改實際權限 */
  const ROLE_PERM_GUIDE = {
    admin: {
      title: "管理員",
      badge: "完整後台權限",
      intro: "管理員可使用所有後台功能，包括：",
      allow: ["庫存管理", "流水帳", "訂單", "支出", "報表", "上架管理", "前台管理", "廠商管理", "採購／叫貨單", "廠商對帳", "客戶紀錄", "員工打卡", "出勤管理", "出勤稽核", "帳號管理", "成本／毛利資訊", "刪除操作"],
      deny: [],
    },
    staff: {
      title: "員工",
      badge: "日常作業權限",
      intro: "日常作業可用，成本與管理功能不可用。",
      allow: ["查看庫存", "新增庫存", "編輯庫存", "補貨", "新增訂單", "編輯訂單", "製作報價單", "客戶紀錄", "員工打卡", "搜尋／篩選"],
      deny: ["查看單位成本", "查看成本小計", "查看毛利／毛利率", "查看庫存總成本", "刪除庫存", "刪除訂單", "刪除客戶", "流水帳", "支出", "報表", "上架管理", "前台管理", "廠商管理", "採購／叫貨單", "廠商對帳", "出勤管理", "出勤稽核", "帳號管理", "網站／同步設定"],
    },
  };
  function rolePermChipsHtml(items, kind) {
    const mark = kind === "allow" ? "✓" : "✕";
    const cls = kind === "allow" ? "is-allow" : "is-deny";
    return (items || []).map((t) => `<tr><td>${v2Esc(t)}</td><td class="${cls}">${mark}</td></tr>`).join("");
  }
  function rolePermCardHtml(role, opts) {
    const g = ROLE_PERM_GUIDE[role === "admin" ? "admin" : "staff"];
    const compact = !!(opts && opts.compact);
    const badgeCls = role === "admin" ? "status-badge role-badge-admin" : "status-badge role-badge-staff";
    let body = "";
    if (role === "admin") {
      body = `<p class="role-perm-intro">${v2Esc(g.intro)}</p>
        <table class="role-perm-table"><thead><tr><th>權限</th><th>狀態</th></tr></thead><tbody>${rolePermChipsHtml(g.allow, "allow")}</tbody></table>`;
    } else {
      body = (compact ? "" : `<p class="role-perm-intro">${v2Esc(g.intro)}</p>`) +
        `<div class="role-perm-sub">可以使用</div><table class="role-perm-table"><thead><tr><th>權限</th><th>狀態</th></tr></thead><tbody>${rolePermChipsHtml(g.allow, "allow")}</tbody></table>` +
        `<div class="role-perm-sub">無權限</div><table class="role-perm-table"><thead><tr><th>權限</th><th>狀態</th></tr></thead><tbody>${rolePermChipsHtml(g.deny, "deny")}</tbody></table>`;
    }
    return `<div class="role-perm-card"${compact ? "" : ` id="rolePermCard-${role === "admin" ? "admin" : "staff"}"`}>
      <div class="role-perm-card-head"><h3 class="h3">${v2Esc(g.title)}</h3><span class="${badgeCls}">${v2Esc(g.badge)}</span></div>
      ${body}
    </div>`;
  }
  function renderRolePermCards() {
    const host = document.getElementById("rolePermCards");
    if (!host) return;
    host.innerHTML = rolePermCardHtml("admin") + rolePermCardHtml("staff");
  }
  function fillRoleHelpPanel(el, role) {
    if (!el) return;
    el.innerHTML = rolePermCardHtml(role, { compact: true });
  }
  function showRoleHelpPanel(el, role, open) {
    if (!el) return;
    const nextOpen = open == null ? el.hidden : !!open;
    if (nextOpen) {
      fillRoleHelpPanel(el, role);
      el.hidden = false;
    } else {
      el.hidden = true;
    }
  }
  function highlightRolePermCard(role) {
    const key = role === "admin" ? "admin" : "staff";
    document.querySelectorAll(".role-perm-card").forEach((c) => c.classList.remove("is-highlight"));
    const card = document.getElementById("rolePermCard-" + key);
    if (!card) return;
    card.classList.add("is-highlight");
    try { card.scrollIntoView({ behavior: "smooth", block: "nearest" }); } catch (_) {}
    setTimeout(() => { try { card.classList.remove("is-highlight"); } catch (_) {} }, 2200);
  }
  function selectedAccountRole() {
    return document.getElementById("accountRole")?.value === "admin" ? "admin" : "staff";
  }
  function renderAuthMigrationStatus() {
    const box = document.getElementById("authMigrationStatus");
    if (!box) return;
    try {
      const isAdmin = window.DK?.getCurrentRole?.() === "admin";
      if (!isAdmin) {
        box.hidden = true;
        return;
      }
      box.hidden = false;
      const modeEl = document.getElementById("authMigLoginMode");
      if (modeEl) {
        modeEl.textContent = window.DK?.isAuthLoginModeSupabase?.() ? "Supabase Auth" : "目前仍使用舊系統";
      }
      const sessEl = document.getElementById("authDiagSession");
      const profEl = document.getElementById("authDiagProfile");
      const userEl = document.getElementById("authDiagUsername");
      const roleEl = document.getElementById("authDiagRole");
      const enEl = document.getElementById("authDiagEnabled");
      if (sessEl) sessEl.textContent = "檢查中…";
      if (profEl) profEl.textContent = "檢查中…";
      const user = window.DK?.getCurrentAdminUser?.() || null;
      const loadStatus = window.DK?.getAuthMigrationStatus
        ? window.DK.getAuthMigrationStatus()
        : Promise.resolve(null);
      Promise.resolve(loadStatus).then(function (st) {
        const s = st || {};
        if (sessEl) sessEl.textContent = s.authSession ? "有" : "無";
        const profileOk = !!(user && user.username && (user.role === "admin" || user.role === "staff") && user.enabled !== false);
        if (profEl) profEl.textContent = profileOk ? "正常" : "異常";
        if (userEl) userEl.textContent = user && user.username ? String(user.username) : "—";
        if (roleEl) roleEl.textContent = user && user.role ? String(user.role) : "—";
        if (enEl) enEl.textContent = user && user.enabled !== false ? "是" : "否";
      }).catch(function () {
        if (sessEl) sessEl.textContent = "無";
        if (profEl) profEl.textContent = "異常";
        if (userEl) userEl.textContent = "—";
        if (roleEl) roleEl.textContent = "—";
        if (enEl) enEl.textContent = "—";
      });
    } catch (_) {
      try { box.hidden = true; } catch (__) {}
    }
  }
  async function renderAccountsPage() {
    if (!requirePerm("accounts")) return;
    try { renderAuthMigrationStatus(); } catch (_) {}
    const hint = document.getElementById("authAccountsLegacyHint");
    if (hint) hint.hidden = !window.DK?.isAuthLoginModeSupabase?.();
    const tbody = document.getElementById("accountsTbody");
    if (!tbody) return;
    const roleText = (r) => (window.DK.roleLabel ? window.DK.roleLabel(r) : (r === "staff" ? "員工" : "管理員"));
    tbody.innerHTML = `<tr><td class="muted" colspan="6">讀取帳號列表…</td></tr>`;
    renderRolePermCards();
    syncAccountFormMode();
    if (typeof window.DK.stage7FetchProfiles !== "function") {
      tbody.innerHTML = `<tr><td class="muted" colspan="6">無法讀取 profiles</td></tr>`;
      return;
    }
    let res = null;
    try {
      res = await window.DK.stage7FetchProfiles();
    } catch (_) {
      res = { ok: false, error: "無法讀取帳號列表", rows: [] };
    }
    if (!res || !res.ok) {
      tbody.innerHTML = `<tr><td class="muted" colspan="6">${v2Esc((res && res.error) || "無法讀取帳號列表")}</td></tr>`;
      return;
    }
    const users = sortAccountProfiles((res.rows || []).map(mapAccountProfile).filter(Boolean));
    __dkAccountProfiles = users;
    const enabledAdminCount = users.filter((u) => u.role === "admin" && u.enabled).length;
    tbody.innerHTML = users.length
      ? users.map((u) => {
          const created = u.createdAt ? String(u.createdAt).slice(0, 10) : "—";
          const roleCls = u.role === "admin" ? "status-badge role-badge-admin" : "status-badge role-badge-staff";
          const enabledCls = u.enabled ? "status-badge status-success" : "status-badge status-muted status-danger-low";
          const isSelf = isCurrentLoggedInAccount(u.id, u.username);
          const blockDisable = u.enabled && (isSelf || (u.role === "admin" && enabledAdminCount < 2));
          const togLabel = u.enabled ? "停用" : "啟用";
          const togDisabled = blockDisable ? " disabled" : "";
          return `<tr>
            <td class="table-primary">${v2Esc(u.displayName)}</td>
            <td class="table-secondary">${v2Esc(u.username)}</td>
            <td class="nowrap"><span class="${roleCls}">${v2Esc(roleText(u.role))}</span> <button type="button" class="btn btn-ghost btn-sm btn-account-perm" data-role="${v2Esc(u.role === "admin" ? "admin" : "staff")}">權限</button></td>
            <td><span class="${enabledCls}">${u.enabled ? "啟用" : "停用"}</span></td>
            <td class="nowrap table-secondary">${v2Esc(created)}</td>
            <td class="table-actions" style="text-align:right;white-space:nowrap">
              <button type="button" class="btn btn-ghost btn-sm btn-account-edit" data-id="${v2Esc(u.id)}">編輯</button>
              <button type="button" class="btn btn-ghost btn-sm btn-account-resetpw" data-id="${v2Esc(u.id)}" data-username="${v2Esc(u.username)}">重設密碼</button>
              <button type="button" class="btn btn-ghost btn-sm btn-account-toggle" data-id="${v2Esc(u.id)}"${togDisabled}>${togLabel}</button>
            </td>
          </tr>`;
        }).join("")
      : `<tr><td class="muted" colspan="6">尚無帳號</td></tr>`;
    syncAccountFormMode();
  }
  function fillAccountForm(id) {
    const u = __dkAccountProfiles.find((x) => x.id === id);
    if (!u) return;
    document.getElementById("accountEditId").value = u.id;
    document.getElementById("accountDisplayName").value = u.displayName || "";
    document.getElementById("accountUsername").value = u.username || "";
    document.getElementById("accountRole").value = u.role === "admin" ? "admin" : "staff";
    document.getElementById("accountEnabled").value = u.enabled ? "1" : "0";
    syncAccountFormMode();
    showAccountMsg("正在編輯：" + (u.displayName || u.username));
    const formHelp = document.getElementById("accountFormRoleHelp");
    if (formHelp && !formHelp.hidden) fillRoleHelpPanel(formHelp, u.role === "admin" ? "admin" : "staff");
  }
  async function saveAccountFromForm() {
    if (!requirePerm("accounts")) return;
    const editId = String(document.getElementById("accountEditId")?.value || "").trim();
    const displayName = String(document.getElementById("accountDisplayName")?.value || "").trim();
    const username = String(document.getElementById("accountUsername")?.value || "").trim();
    const role = document.getElementById("accountRole")?.value === "admin" ? "admin" : "staff";
    const enabled = document.getElementById("accountEnabled")?.value !== "0";
    if (!editId) return showAccountMsg("請先從列表選擇要編輯的帳號");
    if (!displayName) return showAccountMsg("請填顯示名稱");
    if (isCurrentLoggedInAccount(editId, username) && (!enabled || role !== "admin")) {
      return showAccountMsg("目前登入中的管理員不能停用或降權自己。");
    }
    if (typeof window.DK.updateBackofficeUser !== "function") {
      return showAccountMsg("更新服務尚未就緒");
    }
    const saveBtn = document.getElementById("accountSaveBtn");
    if (saveBtn) saveBtn.disabled = true;
    showAccountMsg("正在更新帳號…");
    let result = null;
    try {
      result = await window.DK.updateBackofficeUser({
        userId: editId,
        displayName,
        role,
        enabled,
      });
    } catch (_) {
      result = { ok: false, error: "網路錯誤，無法更新帳號" };
    }
    if (saveBtn) saveBtn.disabled = false;
    if (!result || !result.ok) {
      return showAccountMsg((result && result.error) || "無法更新帳號");
    }
    resetAccountForm();
    await renderAccountsPage();
    applyRoleUI();
    showAccountMsg("已更新帳號。角色與啟用狀態以 profiles 為準。");
  }
  async function createAccountFromForm() {
    if (!requirePerm("accounts")) return;
    if (isAccountEditMode()) return;
    const displayName = String(document.getElementById("accountDisplayName")?.value || "").trim();
    const username = String(document.getElementById("accountUsername")?.value || "").trim();
    const role = document.getElementById("accountRole")?.value === "admin" ? "admin" : "staff";
    const passEl = document.getElementById("accountInitialPassword");
    let password = String(passEl?.value || "");
    if (!displayName) return showAccountMsg("請填顯示名稱");
    if (!username) return showAccountMsg("請填登入帳號");
    if (!password) return showAccountMsg("請填初始密碼");
    if (typeof window.DK?.createBackofficeAuthUser !== "function") {
      password = "";
      return showAccountMsg("建立服務尚未就緒");
    }
    const createBtn = document.getElementById("accountCreateBtn");
    if (createBtn) createBtn.disabled = true;
    showAccountMsg("正在建立登入帳號…");
    let result = null;
    try {
      result = await window.DK.createBackofficeAuthUser({ displayName, username, password, role });
    } catch (_) {
      result = { ok: false, code: "network", error: "網路錯誤，無法建立帳號" };
    } finally {
      password = "";
    }
    if (!result || !result.ok) {
      if (createBtn) createBtn.disabled = false;
      return showAccountMsg((result && result.error) || "無法建立登入帳號");
    }
    if (passEl) passEl.value = "";
    resetAccountForm();
    await renderAccountsPage();
    applyRoleUI();
    showAccountMsg("已建立登入帳號「" + String((result.user && result.user.username) || username) + "」，可立即用此帳號與密碼登入。");
  }
  async function toggleAccountEnabled(id) {
    if (!requirePerm("accounts")) return;
    const prev = __dkAccountProfiles.find((u) => u.id === id);
    if (!prev) return;
    if (prev.enabled) {
      if (isCurrentLoggedInAccount(id, prev.username)) {
        return showAccountMsg("目前登入中的管理員不能停用或降權自己。");
      }
      if (prev.role === "admin" && countEnabledAdmins(__dkAccountProfiles, id) < 1) {
        return showAccountMsg("不能停用最後一位管理員");
      }
    }
    if (typeof window.DK.updateBackofficeUser !== "function") {
      return showAccountMsg("更新服務尚未就緒");
    }
    showAccountMsg(prev.enabled ? "正在停用…" : "正在啟用…");
    let result = null;
    try {
      result = await window.DK.updateBackofficeUser({
        userId: prev.id,
        displayName: prev.displayName,
        role: prev.role,
        enabled: !prev.enabled,
      });
    } catch (_) {
      result = { ok: false, error: "網路錯誤，無法更新帳號" };
    }
    if (!result || !result.ok) {
      return showAccountMsg((result && result.error) || "無法更新帳號");
    }
    await renderAccountsPage();
    showAccountMsg(
      result.user && result.user.enabled
        ? "已啟用。此帳號可再次使用 DK 後台。"
        : "已停用。此帳號仍存在於 Supabase Auth，但無法使用 DK 後台。"
    );
  }
  function showAccountResetPwMsg(text) {
    const el = document.getElementById("accountResetPwMsg");
    if (!el) return;
    if (!text) { el.hidden = true; el.textContent = ""; return; }
    el.hidden = false;
    el.textContent = text;
  }
  function clearAccountResetPwFields() {
    const a = document.getElementById("accountResetPwNew");
    const b = document.getElementById("accountResetPwConfirm");
    if (a) { a.value = ""; a.type = "password"; }
    if (b) b.value = "";
    const tog = document.getElementById("accountResetPwToggle");
    if (tog) tog.textContent = "顯示";
  }
  function closeAccountResetPwModal() {
    const modal = document.getElementById("accountResetPwModal");
    if (modal) modal.hidden = true;
    const idEl = document.getElementById("accountResetPwUserId");
    if (idEl) idEl.value = "";
    clearAccountResetPwFields();
    showAccountResetPwMsg("");
  }
  function openAccountResetPwModal(id) {
    const u = __dkAccountProfiles.find((x) => x.id === id);
    if (!u) return;
    const modal = document.getElementById("accountResetPwModal");
    const idEl = document.getElementById("accountResetPwUserId");
    const target = document.getElementById("accountResetPwTarget");
    if (idEl) idEl.value = u.id;
    if (target) target.textContent = "帳號：" + (u.username || "") + "。密碼已更新後，之後登入請使用新密碼。";
    clearAccountResetPwFields();
    showAccountResetPwMsg("");
    if (modal) modal.hidden = false;
  }
  async function submitAccountResetPassword() {
    if (!requirePerm("accounts")) return;
    const userId = String(document.getElementById("accountResetPwUserId")?.value || "").trim();
    const aEl = document.getElementById("accountResetPwNew");
    const bEl = document.getElementById("accountResetPwConfirm");
    let pw = String(aEl?.value || "");
    let pw2 = String(bEl?.value || "");
    if (!userId) return showAccountResetPwMsg("找不到帳號");
    if (!pw) return showAccountResetPwMsg("請填新密碼");
    if (pw.length < 6) return showAccountResetPwMsg("請填新密碼（至少 6 碼）");
    if (pw !== pw2) return showAccountResetPwMsg("兩次密碼不一致");
    if (typeof window.DK.resetBackofficeUserPassword !== "function") {
      pw = "";
      pw2 = "";
      return showAccountResetPwMsg("重設服務尚未就緒");
    }
    const btn = document.getElementById("accountResetPwSubmit");
    if (btn) btn.disabled = true;
    showAccountResetPwMsg("正在更新密碼…");
    let result = null;
    try {
      result = await window.DK.resetBackofficeUserPassword({ userId, newPassword: pw });
    } catch (_) {
      result = { ok: false, error: "網路錯誤，無法更新密碼" };
    } finally {
      pw = "";
      pw2 = "";
    }
    if (btn) btn.disabled = false;
    if (!result || !result.ok) {
      return showAccountResetPwMsg((result && result.error) || "無法更新密碼");
    }
    clearAccountResetPwFields();
    showAccountResetPwMsg("密碼已更新，之後登入請使用新密碼。");
    showAccountMsg("密碼已更新，之後登入請使用新密碼。");
  }
  document.getElementById("accountSaveBtn")?.addEventListener("click", saveAccountFromForm);
  document.getElementById("accountCreateBtn")?.addEventListener("click", () => {
    createAccountFromForm();
  });
  document.getElementById("accountPasswordToggle")?.addEventListener("click", () => {
    const passEl = document.getElementById("accountInitialPassword");
    const tog = document.getElementById("accountPasswordToggle");
    if (!passEl) return;
    const show = passEl.type === "password";
    passEl.type = show ? "text" : "password";
    if (tog) tog.textContent = show ? "隱藏" : "顯示";
  });
  document.getElementById("accountResetFormBtn")?.addEventListener("click", resetAccountForm);
  try { syncAccountFormMode(); } catch (_) {}
  document.getElementById("accountRoleHelpBtn")?.addEventListener("click", () => {
    const el = document.getElementById("accountFormRoleHelp");
    if (!el) return;
    showRoleHelpPanel(el, selectedAccountRole(), el.hidden);
  });
  document.getElementById("accountRole")?.addEventListener("change", () => {
    const el = document.getElementById("accountFormRoleHelp");
    if (el && !el.hidden) fillRoleHelpPanel(el, selectedAccountRole());
  });
  document.getElementById("accountsTbody")?.addEventListener("click", (e) => {
    const editBtn = e.target.closest?.(".btn-account-edit");
    const togBtn = e.target.closest?.(".btn-account-toggle");
    const pwBtn = e.target.closest?.(".btn-account-resetpw");
    const permBtn = e.target.closest?.(".btn-account-perm");
    if (editBtn) fillAccountForm(editBtn.getAttribute("data-id"));
    else if (pwBtn) openAccountResetPwModal(pwBtn.getAttribute("data-id"));
    else if (togBtn && !togBtn.disabled) toggleAccountEnabled(togBtn.getAttribute("data-id"));
    else if (permBtn) {
      const role = permBtn.getAttribute("data-role") === "admin" ? "admin" : "staff";
      const listHelp = document.getElementById("accountListRoleHelp");
      showRoleHelpPanel(listHelp, role, true);
      highlightRolePermCard(role);
    }
  });
  document.getElementById("accountResetPwClose")?.addEventListener("click", closeAccountResetPwModal);
  document.getElementById("accountResetPwCancel")?.addEventListener("click", closeAccountResetPwModal);
  document.getElementById("accountResetPwSubmit")?.addEventListener("click", () => {
    submitAccountResetPassword();
  });
  document.getElementById("accountResetPwToggle")?.addEventListener("click", () => {
    const passEl = document.getElementById("accountResetPwNew");
    const tog = document.getElementById("accountResetPwToggle");
    if (!passEl) return;
    const show = passEl.type === "password";
    passEl.type = show ? "text" : "password";
    if (tog) tog.textContent = show ? "隱藏" : "顯示";
  });

  try { restoreAdminTab(); } catch (_) {}
  setTimeout(function () { try { restoreAdminTab(); } catch (_) {} }, 0);

  // publish events
  publishSubmitBtn?.addEventListener("click", () => {
    if (!requirePerm("publish")) return;
    if (publishFormCard) publishFormCard.hidden = false;
    fillFeaturedToForm(publishFeaturedHome, publishFeaturedOrder, null);
    publishFormCard?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  publishFeaturedHome?.addEventListener("change", () => syncFeaturedOrderEnabled(publishFeaturedHome, publishFeaturedOrder));
  webEditFeaturedHome?.addEventListener("change", () => syncFeaturedOrderEnabled(webEditFeaturedHome, webEditFeaturedOrder));
  document.getElementById("publishConfirmBtn")?.addEventListener("click", submitPublish);
  publishEditorCloseBtn?.addEventListener("click", closePublishEditor);
  webEditSaveBtn?.addEventListener("click", savePublishEditor);
  webEditOffBtn?.addEventListener("click", () => {
    if (editingWebId && confirm("確定下架此商品？")) removeFromWeb(editingWebId);
  });
  webEditPhotosInput?.addEventListener("change", async () => {
    const files = Array.from(webEditPhotosInput.files || []).filter((f) => f && f.type && f.type.startsWith("image/"));
    if (files.length === 0) return;
    const remaining = 5 - editPhotos.length;
    if (remaining <= 0) {
      show(publishEditorMsg, "最多 5 張照片，請先移除再新增。");
      if (publishEditorMsg) publishEditorMsg.hidden = false;
      return;
    }
    const toAdd = files.slice(0, remaining);
    show(publishEditorMsg, "正在處理相片…請稍候再按儲存。");
    if (publishEditorMsg) publishEditorMsg.hidden = false;
    try {
      for (const file of toAdd) {
        const url = await compressAndResolvePhotoUrl(file, { maxW: 640, maxH: 960, quality: 0.65 });
        editPhotos.push(url);
      }
      renderEditPhotoStrip();
      if (publishEditorMsg) publishEditorMsg.hidden = true;
    } catch (e) {
      show(publishEditorMsg, photoProcessFailMsg(e));
      if (publishEditorMsg) publishEditorMsg.hidden = false;
    }
    webEditPhotosInput.value = "";
  });
  publishPhotosInput?.addEventListener("change", async () => {
    const files = Array.from(publishPhotosInput.files || []).filter((f) => f && f.type && f.type.startsWith("image/"));
    if (files.length === 0) return;
    const remaining = 5 - publishPhotos.length;
    if (remaining <= 0) {
      show(publishMsg, "最多 5 張照片，請先移除再新增。");
      return;
    }
    const toAdd = files.slice(0, remaining);
    show(publishMsg, `正在處理相片…（${toAdd.length} 張）`);
    try {
      for (const file of toAdd) {
        const url = await compressAndResolvePhotoUrl(file, { maxW: 640, maxH: 960, quality: 0.65 });
        publishPhotos.push(url);
      }
      renderPublishPhotoStrip();
      hide(publishMsg);
    } catch (e) {
      show(publishMsg, photoProcessFailMsg(e));
    }
    publishPhotosInput.value = "";
  });
  // ---------- frontend (前台管理) ----------
  function updateHeroLivePreview() {
    const taglineEl = document.getElementById("heroLivePreviewTagline");
    const subEl = document.getElementById("heroLivePreviewSub");
    const btn1El = document.getElementById("heroLivePreviewBtn1");
    const btn2El = document.getElementById("heroLivePreviewBtn2");
    const tagline = document.getElementById("feHeroTagline")?.value ?? "";
    const sub = document.getElementById("feHeroSub")?.value ?? "";
    const btn1 = document.getElementById("feHeroBtn1")?.value ?? "";
    const btn2 = document.getElementById("feHeroBtn2")?.value ?? "";
    if (taglineEl) taglineEl.textContent = tagline || "主標語";
    if (subEl) subEl.textContent = sub || "副標語";
    if (btn1El) btn1El.textContent = btn1 || "主按鈕 1";
    if (btn2El) btn2El.textContent = btn2 || "主按鈕 2";
  }

  function updateBrandLivePreview() {
    const markEl = document.getElementById("brandLivePreviewMark");
    const titleEl = document.getElementById("brandLivePreviewTitle");
    const subtitleEl = document.getElementById("brandLivePreviewSubtitle");
    const mark = document.getElementById("feBrandMark")?.value ?? "";
    const title = document.getElementById("feBrandTitle")?.value ?? "";
    const subtitle = document.getElementById("feBrandSubtitle")?.value ?? "";
    if (markEl) markEl.textContent = mark || "品牌縮寫";
    if (titleEl) titleEl.textContent = title || "品牌名稱";
    if (subtitleEl) subtitleEl.textContent = subtitle || "品牌副標";
  }

  function updateBrandLogoAdminPreview() {
    const prev = document.getElementById("feBrandLogoPreview");
    const url = (document.getElementById("feBrandLogoUrl")?.value ?? "").trim();
    if (!prev) return;
    prev.innerHTML = "";
    if (url) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = "";
      img.style.cssText = "max-height:72px;max-width:200px;object-fit:contain;border-radius:8px;border:1px solid rgba(17,24,39,0.12);";
      img.onerror = function () {
        prev.textContent = "預覽失敗（網址無效或無法載入）";
        prev.className = "muted small";
      };
      prev.appendChild(img);
    } else {
      prev.textContent = "未設定";
      prev.className = "muted small";
    }
  }

  function updateTrustLivePreview() {
    const titleEl = document.getElementById("trustLivePreviewTitle");
    const itemsEl = document.getElementById("trustLivePreviewItems");
    const noteEl = document.getElementById("trustLivePreviewNote");
    const title = document.getElementById("feTrustTitle")?.value ?? "";
    const itemsText = document.getElementById("feTrustItems")?.value ?? "";
    const note = document.getElementById("feTrustNote")?.value ?? "";
    const items = itemsText.split(/\n/).map((s) => s.trim()).filter(Boolean);
    if (titleEl) titleEl.textContent = title || "標題";
    if (itemsEl) {
      itemsEl.innerHTML = "";
      items.forEach((line) => {
        const li = document.createElement("li");
        li.textContent = line;
        li.style.marginBottom = "4px";
        itemsEl.appendChild(li);
      });
      if (items.length === 0) {
        const li = document.createElement("li");
        li.textContent = "（尚無項目）";
        li.style.color = "#9ca3af";
        itemsEl.appendChild(li);
      }
    }
    if (noteEl) noteEl.textContent = note || "備註說明";
  }

  function loadFrontendForm() {
    const cfg = window.DK?.getConfig?.() || {};
    const fe = cfg.frontend || {};
    const def = window.DK?.DEFAULT_CONFIG?.frontend || {};
    document.getElementById("feSiteTitle").value = cfg.siteTitle ?? "";
    document.getElementById("feOgTitle").value = fe.ogTitle ?? cfg.siteTitle ?? def.ogTitle ?? "";
    document.getElementById("feOgDescription").value = fe.ogDescription ?? def.ogDescription ?? "";
    document.getElementById("feOgImageUrl").value = fe.ogImageUrl ?? "";
    document.getElementById("feBrandMark").value = cfg.brand?.mark ?? "";
    document.getElementById("feBrandTitle").value = cfg.brand?.title ?? "";
    document.getElementById("feBrandSubtitle").value = cfg.brand?.subtitle ?? "";
    const feBrandLogoUrlEl = document.getElementById("feBrandLogoUrl");
    if (feBrandLogoUrlEl) feBrandLogoUrlEl.value = (fe.brandLogo ?? "").trim();
    updateBrandLogoAdminPreview();
    document.getElementById("feHeroTagline").value = fe.heroTagline ?? def.heroTagline ?? "";
    document.getElementById("feHeroSub").value = fe.heroSub ?? def.heroSub ?? "";
    document.getElementById("feHeroBtn1").value = fe.heroBtn1 ?? def.heroBtn1 ?? "";
    document.getElementById("feHeroBtn2").value = fe.heroBtn2 ?? def.heroBtn2 ?? "";
    document.getElementById("feTrustTitle").value = fe.trustTitle ?? def.trustTitle ?? "";
    document.getElementById("feTrustItems").value = Array.isArray(fe.trustItems) ? fe.trustItems.join("\n") : (def.trustItems || []).join("\n");
    document.getElementById("feTrustNote").value = fe.trustNote ?? def.trustNote ?? "";
    const homeTrust = fe.homeTrust && typeof fe.homeTrust === "object" ? fe.homeTrust : {};
    const htItems = Array.isArray(homeTrust.items) ? homeTrust.items : [];
    document.getElementById("feHomeTrustTitle").value = homeTrust.title ?? "";
    [1, 2, 3].forEach((i) => {
      const item = htItems[i - 1] || {};
      const titleEl = document.getElementById("feHomeTrust" + i + "Title");
      const textEl = document.getElementById("feHomeTrust" + i + "Text");
      if (titleEl) titleEl.value = item.title ?? "";
      if (textEl) textEl.value = item.text ?? "";
    });
    document.getElementById("feContactTitle").value = fe.contactTitle ?? def.contactTitle ?? "";
    document.getElementById("feContactSub").value = fe.contactSub ?? def.contactSub ?? "";
    document.getElementById("feMachinePageTitle").value = fe.machinePageTitle ?? def.machinePageTitle ?? "";
    document.getElementById("feMachinePageSub").value = fe.machinePageSub ?? def.machinePageSub ?? "";
    const catTitles = fe.catTitles || (window.DK?.DEFAULT_CONFIG?.frontend?.catTitles ?? {});
    document.getElementById("feCatTitleOffice").value = catTitles.office ?? "文書／上網／學生";
    document.getElementById("feCatTitleGameEntry").value = catTitles["game-entry"] ?? "遊戲入門";
    document.getElementById("feCatTitleGameMid").value = catTitles["game-mid"] ?? "遊戲中階（主力）";
    document.getElementById("feCatTitleWork").value = catTitles.work ?? "工作／效能取向";
    document.getElementById("feCatTitlePeripherals").value = catTitles.peripherals ?? "電腦周邊";
    const rangeDef = fe.catPriceRanges || def?.frontend?.catPriceRanges || {};
    const setRange = (cat, minId, maxId) => {
      const r = rangeDef[cat] || {};
      const minEl = document.getElementById(minId);
      const maxEl = document.getElementById(maxId);
      if (minEl) minEl.value = r.min != null && r.min !== "" ? String(r.min) : "";
      if (maxEl) maxEl.value = r.max != null && r.max !== "" ? String(r.max) : "";
    };
    setRange("office", "feCatRangeOfficeMin", "feCatRangeOfficeMax");
    setRange("game-entry", "feCatRangeGameEntryMin", "feCatRangeGameEntryMax");
    setRange("game-mid", "feCatRangeGameMidMin", "feCatRangeGameMidMax");
    setRange("work", "feCatRangeWorkMin", "feCatRangeWorkMax");
    setRange("peripherals", "feCatRangePeripheralsMin", "feCatRangePeripheralsMax");
    document.getElementById("feLineUrl").value = cfg.line?.url ?? "";
    const feLineCta = document.getElementById("feLineCtaText");
    if (feLineCta) feLineCta.value = cfg.line?.lineCtaText ?? (window.DK?.DEFAULT_CONFIG?.line?.lineCtaText ?? "");
    const feFooterLine = document.getElementById("feFooterLineSentence");
    if (feFooterLine) feFooterLine.value = cfg.line?.footerLineSentence ?? (window.DK?.DEFAULT_CONFIG?.line?.footerLineSentence ?? "");
    const catIds = ["office", "game-entry", "game-mid", "work", "peripherals"];
    const catImages = fe.catImages || {};
    catIds.forEach((cat) => {
      const el = document.getElementById("feCatPreview" + cat.replace(/-([a-z])/g, (_, c) => c.toUpperCase()).replace(/^([a-z])/, (_, c) => c.toUpperCase()));
      if (el) {
        el.innerHTML = "";
        if (catImages[cat]) {
          const img = document.createElement("img");
          img.src = catImages[cat];
          img.alt = "";
          img.style.cssText = "max-width:100%;max-height:120px;object-fit:cover;border-radius:8px;";
          el.appendChild(img);
        } else {
          el.textContent = "未設定";
          el.className = "cat-image-preview muted";
        }
      }
    });
    // 前台首頁 Banner 管理
    try {
      const listEl = document.getElementById("feHomeBannersList");
      if (listEl) {
        const banners = Array.isArray(fe.homeBanners) ? fe.homeBanners : [];
        renderHomeBanners(listEl, banners);
      }
    } catch (_) {
      // 若後台版本不支援或 DOM 缺失，略過 Banner 區塊，避免影響其他設定
    }

    // 首頁第二區分類卡片：從 frontend.homeEntries 載入並 render 出所有 row（重整後才能看到已儲存的卡片）
    try {
      const entries = Array.isArray(fe.homeEntries) ? fe.homeEntries : [];
      const safeEntries = entries.filter(
        (e) => e && typeof e === "object" && (e.id != null || e.title != null)
      );
      const listEl = document.getElementById("feHomeEntriesList");
      if (listEl && typeof renderHomeEntriesAdmin === "function") {
        renderHomeEntriesAdmin(listEl, safeEntries);
      }
    } catch (_) {}

    // 首頁視覺效果（可選；缺欄位用預設，不寫回）
    try {
      const hs =
        typeof window.DK?.normalizeHomeStyle === "function"
          ? window.DK.normalizeHomeStyle(fe.homeStyle)
          : {
              heroContentPosition: "left",
              heroOverlayStrength: 70,
              heroAccentGlow: true,
              sectionReveal: true,
              mouseGlow: true,
              cardTilt: false,
            };
      const posEl = document.getElementById("feHomeStyleHeroPos");
      const overlayEl = document.getElementById("feHomeStyleOverlay");
      const overlayVal = document.getElementById("feHomeStyleOverlayVal");
      const glowEl = document.getElementById("feHomeStyleAccentGlow");
      const revealEl = document.getElementById("feHomeStyleSectionReveal");
      const mouseEl = document.getElementById("feHomeStyleMouseGlow");
      const tiltEl = document.getElementById("feHomeStyleCardTilt");
      if (posEl) posEl.value = hs.heroContentPosition || "left";
      if (overlayEl) overlayEl.value = String(hs.heroOverlayStrength ?? 70);
      if (overlayVal) overlayVal.textContent = String(hs.heroOverlayStrength ?? 70);
      if (glowEl) glowEl.checked = hs.heroAccentGlow !== false;
      if (revealEl) revealEl.checked = hs.sectionReveal !== false;
      if (mouseEl) mouseEl.checked = hs.mouseGlow !== false;
      if (tiltEl) tiltEl.checked = hs.cardTilt === true;
    } catch (_) {}

    const msg = document.getElementById("frontendMsg");
    if (msg) msg.hidden = true;
    updateHeroLivePreview();
    updateBrandLivePreview();
  }

  // ===== 廠商清單（vendorOptions）：存於 config.frontend.vendorOptions =====
  function normalizeVendorName(name) {
    return String(name || "").trim();
  }

  function getVendorOptionsFromConfig() {
    const cfg = window.DK?.getConfig?.() || {};
    const raw = cfg?.frontend?.vendorOptions;
    const list = Array.isArray(raw) ? raw : [];
    const out = [];
    const seen = new Set();
    for (const v of list) {
      const name = normalizeVendorName(v);
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(name);
    }
    return out;
  }

  function saveVendorOptionsToConfig(nextList) {
    if (!requirePerm("vendors")) return;
    // 重要：只更新 config.frontend.vendorOptions，且必須保留 config 其他欄位（包含後台登入狀態相關設定）
    // 若 DK.getConfig 不可用或回傳異常，退回讀 localStorage 目前整份設定，避免把 config 覆蓋成只剩 frontend.vendorOptions
    let cfg = window.DK?.getConfig?.();
    if (!cfg || typeof cfg !== "object") {
      try {
        const key = window.DK?.STORAGE_KEYS?.config || "dk_site_config_v1";
        cfg = safeParse(localStorage.getItem(key), {}) || {};
      } catch (_) {
        cfg = {};
      }
    }
    const fe = cfg.frontend || {};
    const next = { ...cfg, frontend: { ...fe, vendorOptions: Array.isArray(nextList) ? nextList : [] } };
    // 1) 先寫入本機（不得清除 localStorage / sessionStorage，不做 reload）
    try {
      window.DK?.saveConfig?.(next, { skipSupabase: true });
    } catch (e) {
      showVendorManageMsg("儲存失敗：" + String(e?.message || e || "未知錯誤"));
      return;
    }
    // 2) 再嘗試同步到雲端（若有）
    if (window.DK?.saveSiteConfigToSupabase) {
      window.DK
        .saveSiteConfigToSupabase(next)
        .then((r) => showSyncToast(r, "廠商清單"))
        .catch((e) => showSyncToast({ ok: false, error: String(e?.message || e || "同步失敗") }, "廠商清單"));
    }
  }

  function renderVendorSelect(currentValue) {
    const sel = document.getElementById("itemVendor");
    if (!sel) return;
    const list = getVendorOptionsFromConfig();
    const cur = normalizeVendorName(currentValue);
    const hasCur = cur && list.some((x) => x.toLowerCase() === cur.toLowerCase());
    const options = [];
    options.push('<option value="">請選擇廠商</option>');
    for (const v of list) {
      options.push(`<option value="${v2Esc(v)}">${v2Esc(v)}</option>`);
    }
    // 舊資料相容：若目前品項 vendor 不在清單內，動態補進 select，避免被洗掉
    if (cur && !hasCur) {
      options.push(`<option value="${v2Esc(cur)}">${v2Esc(cur)}（舊）</option>`);
    }
    sel.innerHTML = options.join("");
    sel.value = cur || "";
  }

  function renderVendorOptions() {
    const tbody = document.getElementById("vendorOptionsTbody");
    const cards = document.getElementById("vendorOptionsCards");
    const list = getVendorOptionsFromConfig();
    const fmt = (n) => (n == null || !Number.isFinite(Number(n)) ? "—" : Number(n).toLocaleString("zh-TW"));
    const statsFor = (name) => {
      const quotes = (typeof loadVendorQuotes === "function" ? loadVendorQuotes() : []).filter((q) => String(q?.vendor || "").trim() === name);
      const prices = quotes.map((q) => Number(q.price)).filter((n) => Number.isFinite(n));
      const avg = prices.length ? prices.reduce((a, b) => a + b, 0) / prices.length : null;
      const min = prices.length ? Math.min.apply(null, prices) : null;
      const last = quotes
        .map((q) => String(q.date || "").slice(0, 10))
        .filter(Boolean)
        .sort()
        .reverse()[0] || "—";
      return { avg, min, last, count: quotes.length };
    };
    if (list.length === 0) {
      if (tbody) tbody.innerHTML = `<tr><td class="muted" colspan="5">尚無廠商</td></tr>`;
      if (cards) cards.innerHTML = `<div class="muted">尚無廠商</div>`;
      return;
    }
    if (cards) {
      cards.innerHTML = list
        .map((v) => {
          const s = statsFor(v);
          return `<div class="vendor-card">
            <div class="vendor-card-title">${v2Esc(v)}</div>
            <div class="vendor-card-meta">
              <div>平均成本：<span class="table-number cost-muted-num">${v2Esc(fmt(s.avg))}</span></div>
              <div>最低成本：<span class="table-number cost-muted-num">${v2Esc(fmt(s.min))}</span></div>
              <div>最近更新：${v2Esc(s.last)}</div>
              <div class="form-hint">${v2Esc(String(s.count))} 筆報價</div>
            </div>
            <div class="table-actions"><button type="button" class="btn btn-ghost btn-sm danger-action btn-remove-vendor" data-name="${v2Esc(v)}">移除</button></div>
          </div>`;
        })
        .join("");
      cards.querySelectorAll(".btn-remove-vendor").forEach((btn) => {
        btn.addEventListener("click", () => removeVendorOption(btn.getAttribute("data-name")));
      });
    }
    if (tbody) {
      tbody.innerHTML = list
        .map((v) => {
          const s = statsFor(v);
          return `<tr>
            <td class="table-primary">${v2Esc(v)}</td>
            <td class="table-number cost-muted-num">${v2Esc(fmt(s.avg))}</td>
            <td class="table-number cost-muted-num">${v2Esc(fmt(s.min))}</td>
            <td class="table-secondary">${v2Esc(s.last)}</td>
            <td style="text-align:right"><button type="button" class="btn btn-ghost btn-sm btn-remove-vendor" data-name="${v2Esc(v)}">移除</button></td>
          </tr>`;
        })
        .join("");
      tbody.querySelectorAll(".btn-remove-vendor").forEach((btn) => {
        btn.addEventListener("click", () => removeVendorOption(btn.getAttribute("data-name")));
      });
    }
  }

  function showVendorManageMsg(text) {
    const el = document.getElementById("vendorManageMsg");
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = text;
  }

  function addVendorOption() {
    const inp = document.getElementById("newVendorName");
    const raw = normalizeVendorName(inp?.value);
    if (!raw) {
      showVendorManageMsg("廠商名稱不能為空");
      return false;
    }
    const list = getVendorOptionsFromConfig();
    const exists = list.some((x) => x.toLowerCase() === raw.toLowerCase());
    if (exists) {
      showVendorManageMsg("已存在相同廠商（忽略空白與大小寫）");
      return false;
    }
    const next = [...list, raw];
    saveVendorOptionsToConfig(next);
    if (inp) inp.value = "";
    showVendorManageMsg("");
    renderVendorOptions();
    // 若目前正在編輯品項，同步更新 select（保留目前選擇）
    renderVendorSelect(document.getElementById("itemVendor")?.value || "");
    return true;
  }

  function removeVendorOption(name) {
    const target = normalizeVendorName(name);
    if (!target) return;
    const list = getVendorOptionsFromConfig();
    const next = list.filter((x) => x.toLowerCase() !== target.toLowerCase());
    saveVendorOptionsToConfig(next);
    showVendorManageMsg("");
    renderVendorOptions();
    // 更新 select，但如果目前選到被移除的廠商，要保留舊值（動態補 option）
    renderVendorSelect(document.getElementById("itemVendor")?.value || "");
  }

  function saveFrontend() {
    if (!requirePerm("frontend")) return;
    const trustItemsText = document.getElementById("feTrustItems").value;
    const trustItems = trustItemsText
      .split(/\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const cfg = window.DK?.getConfig?.() || {};
    const next = {
      ...cfg,
      siteTitle: document.getElementById("feSiteTitle").value?.trim() || cfg.siteTitle,
      brand: {
        ...cfg.brand,
        mark: document.getElementById("feBrandMark").value?.trim() || cfg.brand?.mark,
        title: document.getElementById("feBrandTitle").value?.trim() || cfg.brand?.title,
        subtitle: document.getElementById("feBrandSubtitle").value?.trim() || cfg.brand?.subtitle,
      },
      frontend: {
        ...cfg.frontend,
        brandLogo: (document.getElementById("feBrandLogoUrl")?.value ?? "").trim(),
        ogTitle: document.getElementById("feOgTitle").value?.trim(),
        ogDescription: document.getElementById("feOgDescription").value?.trim(),
        ogImageUrl: document.getElementById("feOgImageUrl").value?.trim(),
        heroTagline: document.getElementById("feHeroTagline").value?.trim(),
        heroSub: document.getElementById("feHeroSub").value?.trim(),
        heroBtn1: document.getElementById("feHeroBtn1").value?.trim(),
        heroBtn2: document.getElementById("feHeroBtn2").value?.trim(),
        trustTitle: document.getElementById("feTrustTitle").value?.trim(),
        trustItems: trustItems.length > 0 ? trustItems : (cfg.frontend?.trustItems || []),
        trustNote: document.getElementById("feTrustNote").value?.trim(),
        homeTrust: (function () {
          const title = (document.getElementById("feHomeTrustTitle")?.value ?? "").trim();
          const items = [1, 2, 3].map((i) => ({
            id: String(i),
            title: (document.getElementById("feHomeTrust" + i + "Title")?.value ?? "").trim(),
            text: (document.getElementById("feHomeTrust" + i + "Text")?.value ?? "").trim(),
          }));
          return { title: title || "為什麼選 DK 電腦", items };
        })(),
        contactTitle: document.getElementById("feContactTitle").value?.trim(),
        contactSub: document.getElementById("feContactSub").value?.trim(),
        machinePageTitle: document.getElementById("feMachinePageTitle").value?.trim(),
        machinePageSub: document.getElementById("feMachinePageSub").value?.trim(),
        // 保留原本設定中的 catPrices（前台現在已不顯示價格文字）
        catPrices: cfg.frontend?.catPrices || (window.DK?.DEFAULT_CONFIG?.frontend?.catPrices ?? {}),
        catTitles: {
          office: document.getElementById("feCatTitleOffice").value?.trim() || "文書／上網／學生",
          "game-entry": document.getElementById("feCatTitleGameEntry").value?.trim() || "遊戲入門",
          "game-mid": document.getElementById("feCatTitleGameMid").value?.trim() || "遊戲中階（主力）",
          work: document.getElementById("feCatTitleWork").value?.trim() || "工作／效能取向",
          peripherals: document.getElementById("feCatTitlePeripherals").value?.trim() || "電腦周邊",
        },
        catPriceRanges: {
          office: { min: parseInt(document.getElementById("feCatRangeOfficeMin")?.value, 10) || 0, max: parseInt(document.getElementById("feCatRangeOfficeMax")?.value, 10) || 6000 },
          "game-entry": { min: parseInt(document.getElementById("feCatRangeGameEntryMin")?.value, 10) || 7000, max: parseInt(document.getElementById("feCatRangeGameEntryMax")?.value, 10) || 12000 },
          "game-mid": { min: parseInt(document.getElementById("feCatRangeGameMidMin")?.value, 10) || 13000, max: parseInt(document.getElementById("feCatRangeGameMidMax")?.value, 10) || 20000 },
          work: { min: parseInt(document.getElementById("feCatRangeWorkMin")?.value, 10) || 18000, max: parseInt(document.getElementById("feCatRangeWorkMax")?.value, 10) || 999999 },
          peripherals: { min: parseInt(document.getElementById("feCatRangePeripheralsMin")?.value, 10) || 0, max: parseInt(document.getElementById("feCatRangePeripheralsMax")?.value, 10) || 999999 },
        },
        catImages: cfg.frontend?.catImages || {},
        homeBanners: (function collectHomeBanners() {
          const listEl = document.getElementById("feHomeBannersList");
          if (!listEl) return Array.isArray(cfg.frontend?.homeBanners) ? cfg.frontend.homeBanners : [];
          const rows = Array.from(listEl.querySelectorAll(".banner-row"));
          const out = [];
          for (const row of rows) {
            const imgInput = row.querySelector(".banner-image");
            const linkInput = row.querySelector(".banner-link");
            const fxInput = row.querySelector(".banner-focus-x");
            const fyInput = row.querySelector(".banner-focus-y");
            if (!imgInput) continue;
            const image = (imgInput.value || "").trim();
            const linkRaw = (linkInput && linkInput.value) ? linkInput.value.trim() : "";
            if (!image) continue; // image 必填，空的不存
            const banner = { image };
            if (linkRaw) banner.link = linkRaw;
            const clamp = (n) => {
              const v = Number(n);
              if (!Number.isFinite(v)) return 50;
              if (v < 0) return 0;
              if (v > 100) return 100;
              return v;
            };
            banner.focusX = clamp(fxInput?.value);
            banner.focusY = clamp(fyInput?.value);
            out.push(banner);
          }
          return out;
        })(),
        homeEntries: (function () {
          const listEl = document.getElementById("feHomeEntriesList");
          const fromDom = collectHomeEntriesFromDom(listEl);
          if (!fromDom.length) {
            return Array.isArray(cfg.frontend?.homeEntries) ? cfg.frontend.homeEntries : [];
          }
          return fromDom;
        })(),
        // 僅合併 homeStyle；保留既有 frontend 其餘欄位（由上方 ...cfg.frontend 保證）
        homeStyle: (function () {
          const existing =
            cfg.frontend && cfg.frontend.homeStyle && typeof cfg.frontend.homeStyle === "object"
              ? cfg.frontend.homeStyle
              : {};
          const pos = (document.getElementById("feHomeStyleHeroPos")?.value || "left").trim();
          let strength = parseInt(document.getElementById("feHomeStyleOverlay")?.value, 10);
          if (!Number.isFinite(strength)) strength = 70;
          if (strength < 40) strength = 40;
          if (strength > 90) strength = 90;
          const nextStyle = {
            heroContentPosition: pos === "center" || pos === "right" ? pos : "left",
            heroOverlayStrength: strength,
            heroAccentGlow: !!document.getElementById("feHomeStyleAccentGlow")?.checked,
            sectionReveal: !!document.getElementById("feHomeStyleSectionReveal")?.checked,
            mouseGlow: !!document.getElementById("feHomeStyleMouseGlow")?.checked,
            cardTilt: !!document.getElementById("feHomeStyleCardTilt")?.checked,
          };
          return { ...existing, ...nextStyle };
        })(),
      },
      line: {
        ...cfg.line,
        url: document.getElementById("feLineUrl").value?.trim() || cfg.line?.url,
        lineCtaText: document.getElementById("feLineCtaText")?.value?.trim() ?? cfg.line?.lineCtaText,
        footerLineSentence: document.getElementById("feFooterLineSentence")?.value?.trim() ?? cfg.line?.footerLineSentence,
      },
    };
    // 1) 先只寫入本機，避免這裡再重複觸發 saveSiteConfigToSupabase
    window.DK?.saveConfig?.(next, { skipSupabase: true });

    const msg = document.getElementById("frontendMsg");
    if (msg) {
      msg.hidden = false;
      msg.textContent = "已儲存（本機）。正在同步到雲端…";
      msg.style.color = "";
    }

    // 2) 再嘗試同步到 Supabase，並回報真實結果
    if (window.DK?.saveSiteConfigToSupabase) {
      window.DK
        .saveSiteConfigToSupabase(next)
        .then((result) => {
          showSyncToast(result, "前台設定");
          if (msg) {
            msg.hidden = false;
            if (result && result.ok === true) {
              msg.textContent = "已儲存並同步到雲端。";
              msg.style.color = "";
            } else {
              msg.textContent = "本機已儲存。" + inventoryCloudFailMsg(result, "雲端同步失敗");
              msg.style.color = "";
            }
          }
        })
        .catch((e) => {
          showSyncToast({ ok: false, error: String(e?.message || e || "同步失敗") }, "前台設定");
          if (msg) {
            msg.hidden = false;
            msg.textContent = "本機已儲存。雲端同步失敗";
          }
        });
    } else {
      showSyncToast({ ok: false, error: "環境未提供 saveSiteConfigToSupabase" }, "前台設定");
    }
  }

  function resetFrontend() {
    const def = window.DK?.DEFAULT_CONFIG;
    if (!def) return;
    window.DK?.saveConfig?.({ ...def });
    loadFrontendForm();
    const msg = document.getElementById("frontendMsg");
    if (msg) {
      msg.hidden = false;
      msg.textContent = "已重置為預設。";
      msg.style.color = "";
    }
  }

  document.getElementById("frontendSaveBtn")?.addEventListener("click", saveFrontend);
  document.getElementById("frontendSaveBtn2")?.addEventListener("click", saveFrontend);
  document.getElementById("frontendResetBtn")?.addEventListener("click", () => {
    if (confirm("確定重置前台設定為預設值？")) resetFrontend();
  });
  ["feHeroTagline", "feHeroSub", "feHeroBtn1", "feHeroBtn2"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateHeroLivePreview);
  });
  ["feBrandMark", "feBrandTitle", "feBrandSubtitle"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateBrandLivePreview);
  });
  document.getElementById("feHomeStyleOverlay")?.addEventListener("input", function () {
    const v = document.getElementById("feHomeStyleOverlay")?.value || "70";
    const label = document.getElementById("feHomeStyleOverlayVal");
    if (label) label.textContent = v;
  });
  document.getElementById("feBrandLogoFile")?.addEventListener("change", async function (e) {
    const inp = e.target;
    const file = inp.files && inp.files[0];
    if (inp) inp.value = "";
    if (!file || !file.type || !file.type.startsWith("image/")) return;
    if (!window.DK?.uploadSiteAssetToSupabaseStorage) {
      alert("Supabase 站內資產（site-assets）未設定或無法上傳，請檢查 shared.js。");
      return;
    }
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const rand = Math.random().toString(16).slice(2);
    const ext = file.type.includes("png") ? "png" : file.type.includes("webp") ? "webp" : file.type.includes("gif") ? "gif" : "jpg";
    const path = "brand/" + ts + "-" + rand + "." + ext;
    try {
      const result = await window.DK.uploadSiteAssetToSupabaseStorage(file, path);
      const url = storagePublicUrlFromUpload(result);
      if (!url) {
        alert(inventoryCloudFailMsg(result, "Logo 上傳失敗，請稍後再試。"));
        return;
      }
      const urlEl = document.getElementById("feBrandLogoUrl");
      if (urlEl) urlEl.value = url;
      updateBrandLogoAdminPreview();
    } catch (err) {
      console.warn("Logo 上傳錯誤", err);
      alert(inventoryCloudFailMsg(err, "Logo 上傳失敗，請稍後再試。"));
    }
  });
  document.getElementById("feBrandLogoClear")?.addEventListener("click", function () {
    const urlEl = document.getElementById("feBrandLogoUrl");
    if (urlEl) urlEl.value = "";
    updateBrandLogoAdminPreview();
  });
  ["feTrustTitle", "feTrustItems", "feTrustNote"].forEach((id) => {
    document.getElementById(id)?.addEventListener("input", updateTrustLivePreview);
  });

  // 初始化廠商管理區塊
  (function initVendorManage() {
    renderVendorOptions();
    renderVendorSelect("");
    const modal = document.getElementById("vendorFormModal");
    const input = document.getElementById("newVendorName");
    function setVendorModalOpen(open) {
      if (!modal) return;
      modal.hidden = !open;
      document.body.classList.toggle("admin-modal-open", !!open);
      if (open) {
        showVendorManageMsg("");
        setTimeout(() => input?.focus(), 0);
      }
    }
    document.getElementById("vendorFormToggleBtn")?.addEventListener("click", () => setVendorModalOpen(true));
    document.getElementById("vendorFormCloseBtn")?.addEventListener("click", () => setVendorModalOpen(false));
    document.getElementById("vendorFormCancelBtn")?.addEventListener("click", () => setVendorModalOpen(false));
    modal?.addEventListener("click", (e) => { if (e.target === modal) setVendorModalOpen(false); });
    document.getElementById("addVendorBtn")?.addEventListener("click", () => {
      if (addVendorOption()) setVendorModalOpen(false);
    });
    document.getElementById("newVendorName")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        if (addVendorOption()) setVendorModalOpen(false);
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modal && !modal.hidden) setVendorModalOpen(false);
    });
  })();

  // ===== 廠商報價紀錄（localStorage：dk_vendor_quotes_v1）=====

  const VQ_PAGE_SIZE = 10;
  let vqListPage = 1;
  const VQ_ANALYSIS_PAGE_SIZE = 10;
  let vqAnalysisPage = 1;
  let vqSummaryExpandedVendor = "";
  let vqAnalysisPagerBound = false;

  // 統計欄位顯示用（相容庫存品類別名；不改資料結構）
  const VQ_SUMMARY_CAT_COLS = [
    { label: "CPU", aliases: ["CPU", "處理器", "Processor"] },
    { label: "主機板", aliases: ["主機板", "MB", "Motherboard", "Mainboard"] },
    { label: "顯示卡", aliases: ["顯示卡", "GPU", "VGA", "Graphics Card", "顯卡"] },
    { label: "SSD", aliases: ["SSD", "固態硬碟", "固態碟", "NVMe", "M.2 SSD", "SATA SSD", "硬碟"] },
    { label: "記憶體", aliases: ["記憶體", "RAM", "Memory", "DRAM"] },
    { label: "電源", aliases: ["電源", "電源供應器", "PSU", "Power Supply"] },
    { label: "機殼", aliases: ["機殼", "Case", "Chassis"] },
    { label: "螢幕", aliases: ["螢幕", "顯示器", "Monitor", "Display"] },
    { label: "鍵盤", aliases: ["鍵盤", "Keyboard"] },
    { label: "滑鼠", aliases: ["滑鼠", "Mouse"] },
    { label: "耳機", aliases: ["耳機", "Headset", "Headphone", "Earphone"] },
  ];
  const VQ_SUMMARY_OTHER_LABEL = "其他";
  const VQ_SUMMARY_COLSPAN = 2 + VQ_SUMMARY_CAT_COLS.length + 1 + 3; // 廠商+總筆數+品類欄+其他+3統計

  function vqSummaryCatHeaderHtml() {
    return VQ_SUMMARY_CAT_COLS.map((c) => `<th style="text-align:right">${vqEsc(c.label)}</th>`).join("")
      + `<th style="text-align:right">${vqEsc(VQ_SUMMARY_OTHER_LABEL)}</th>`;
  }

  function vqSummaryCatCellsHtml(cats) {
    const map = cats && typeof cats === "object" ? cats : {};
    return VQ_SUMMARY_CAT_COLS.map((c) => `<td style="text-align:right">${vqEsc(String(map[c.label] || 0))}</td>`).join("")
      + `<td style="text-align:right">${vqEsc(String(map[VQ_SUMMARY_OTHER_LABEL] || 0))}</td>`;
  }

  function vqSummaryEmptyCats() {
    const cats = Object.fromEntries(VQ_SUMMARY_CAT_COLS.map((c) => [c.label, 0]));
    cats[VQ_SUMMARY_OTHER_LABEL] = 0;
    return cats;
  }

  function vqClassifySummaryCategory(category) {
    const cat = String(category || "").trim();
    for (const col of VQ_SUMMARY_CAT_COLS) {
      if (vqCategoryMatchesAliases(cat, col.aliases)) return col.label;
    }
    return VQ_SUMMARY_OTHER_LABEL;
  }

  function vqNowISODate() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function vqNum(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function vqHasValidPrice(q) {
    const price = Number(q?.price);
    return Number.isFinite(price) && price > 0;
  }

  function vqNormalize(q) {
    const r = q && typeof q === "object" ? q : {};
    const out = {
      id: String(r.id || ("vq_" + Date.now() + "_" + Math.random().toString(16).slice(2))),
      date: String(r.date || ""),
      vendor: String(r.vendor || ""),
      category: String(r.category || ""),
      brand: String(r.brand || ""),
      spec: String(r.spec || ""),
      price: vqNum(r.price),
      marketPrice: vqNum(r.marketPrice != null ? r.marketPrice : r.market_price),
      taxIncluded: !!r.taxIncluded,
      shippingIncluded: !!r.shippingIncluded,
      warranty: String(r.warranty || ""),
      inStock: !!r.inStock,
      note: String(r.note || ""),
    };
    // 同步用時間戳／tombstone：有才保留，不批次改寫舊資料內容
    if (r.createdAt || r.created_at) out.createdAt = String(r.createdAt || r.created_at);
    if (r.updatedAt || r.updated_at) out.updatedAt = String(r.updatedAt || r.updated_at);
    if (r.deletedAt || r.deleted_at) out.deletedAt = String(r.deletedAt || r.deleted_at);
    return out;
  }

  function vqIsDeleted(q) {
    if (window.DK && typeof window.DK.vpIsDeleted === "function") return window.DK.vpIsDeleted(q);
    const d = q && (q.deletedAt != null ? q.deletedAt : q.deleted_at);
    return d != null && String(d).trim() !== "";
  }

  function vqStampNew(q) {
    const now = new Date().toISOString();
    const out = vqNormalize(q);
    if (!out.createdAt) out.createdAt = now;
    out.updatedAt = now;
    if (out.deletedAt) delete out.deletedAt;
    return out;
  }

  function vqEsc(s) {
    return typeof v2Esc === "function" ? v2Esc(String(s ?? "")) : String(s ?? "");
  }

  /** 廠商報價品項顯示名（相容舊 brand + spec；不改寫資料） */
  function getVendorQuoteDisplayName(quote) {
    const brand = String(quote?.brand || "").trim();
    const spec = String(quote?.spec || "").trim();
    if (!brand && !spec) return "未填寫";
    if (!brand) return spec;
    if (!spec) return brand;
    const brandLower = brand.toLowerCase();
    const specLower = spec.toLowerCase();
    // 型號／規格開頭已含相同品牌時不重複
    if (
      specLower === brandLower
      || specLower.startsWith(brandLower + " ")
      || specLower.startsWith(brandLower + "/")
      || specLower.startsWith(brandLower + "／")
    ) {
      return spec;
    }
    return brand + " " + spec;
  }

  async function createVendorQuoteFromPurchase(payload) {
    if (!requirePerm("vendors")) return { ok: false, error: "沒有廠商報價權限" };
    const r = payload && typeof payload === "object" ? payload : {};
    const q = vqStampNew({
      date: String(r.date || vqNowISODate()).trim(),
      vendor: String(r.vendor || "").trim(),
      category: String(r.category || "").trim(),
      brand: "",
      spec: String(r.spec || "").trim(),
      price: vqNum(r.price),
      marketPrice: vqNum(r.marketPrice),
      taxIncluded: !!r.taxIncluded,
      shippingIncluded: !!r.shippingIncluded,
      warranty: String(r.warranty || "").trim(),
      inStock: !!r.inStock,
      note: String(r.note || "").trim(),
    });
    if (!q.vendor) return { ok: false, error: "請選擇廠商" };
    if (!q.spec) return { ok: false, error: "請填完整規格" };
    if (!vqHasValidPrice(q)) return { ok: false, error: "廠商報價必須大於 0" };
    if (q.marketPrice != null && q.marketPrice < 0) return { ok: false, error: "請填正確原價屋行情價" };

    const list = loadVendorQuotes();
    list.push(q);
    saveVendorQuotes(list);
    renderVendorQuotes();
    renderVendorQuotesSyncPanel();

    let cloud = null;
    if (window.DK && typeof window.DK.upsertVendorQuoteToSupabase === "function" && !window.DK.isVpApplyingCloud?.()) {
      try {
        cloud = await window.DK.upsertVendorQuoteToSupabase(q);
      } catch (e) {
        cloud = { ok: false, error: String(e?.message || e || "雲端同步失敗") };
      }
      renderVendorQuotesSyncPanel();
    }
    return { ok: true, quote: q, cloud: cloud };
  }

  // 供採購／叫貨單模組沿用（不複製另一套顯示規則）
  try {
    window.DKPurchaseBridge = {
      loadVendorQuotes: function () { return loadVendorQuotes(); },
      createVendorQuote: createVendorQuoteFromPurchase,
      getVendorQuoteDisplayName: getVendorQuoteDisplayName,
      esc: v2Esc,
      getVendors: function () { return getVendorOptionsFromConfig(); },
      getCategories: function () {
        try {
          if (window.DK && typeof window.DK.getInventoryCategories === "function") {
            return window.DK.getInventoryCategories() || [];
          }
        } catch (_) {}
        return ["處理器", "主機板", "記憶體", "硬碟", "顯示卡", "電源供應器", "機殼", "散熱", "水冷", "螢幕", "鍵盤", "滑鼠", "耳機", "周邊", "其他"];
      },
    };
  } catch (_) {}

  function loadVendorQuotes() {
    let list = [];
    if (window.DK && typeof window.DK.loadVendorQuotesRaw === "function") {
      list = window.DK.loadVendorQuotesRaw(false);
    } else {
      const raw = safeParse(localStorage.getItem(VENDOR_QUOTES_KEY), null);
      list = Array.isArray(raw) ? raw : [];
      list = list.filter((q) => !vqIsDeleted(q));
    }
    return list.map(vqNormalize);
  }

  function loadVendorQuotesAll() {
    if (window.DK && typeof window.DK.loadVendorQuotesRaw === "function") {
      return window.DK.loadVendorQuotesRaw(true).map(vqNormalize);
    }
    const raw = safeParse(localStorage.getItem(VENDOR_QUOTES_KEY), null);
    return (Array.isArray(raw) ? raw : []).map(vqNormalize);
  }

  function saveVendorQuotes(list) {
    const active = Array.isArray(list) ? list.map(vqNormalize) : [];
    const tombstones = loadVendorQuotesAll().filter((q) => vqIsDeleted(q));
    const activeIds = new Set(active.map((q) => String(q.id)));
    const merged = tombstones.filter((t) => !activeIds.has(String(t.id))).concat(active);
    if (window.DK && typeof window.DK.saveVendorQuotesRaw === "function") {
      window.DK.saveVendorQuotesRaw(merged, { skipEvent: true, source: "local" });
    } else {
      localStorage.setItem(VENDOR_QUOTES_KEY, JSON.stringify(merged));
    }
  }

  function renderVendorQuoteVendorSelect() {
    const sel = document.getElementById("vqVendor");
    if (!sel) return;
    const list = getVendorOptionsFromConfig();
    const opts = ['<option value="">請選擇廠商</option>']
      .concat(list.map((v) => `<option value="${vqEsc(v)}">${vqEsc(v)}</option>`));
    sel.innerHTML = opts.join("");
  }

  function renderVendorQuoteCategorySelect(currentValue) {
    const sel = document.getElementById("vqCategory");
    if (!sel) return;
    const cats = DK.getInventoryCategories
      ? DK.getInventoryCategories()
      : ["處理器", "主機板", "記憶體", "硬碟", "顯示卡", "電源供應器", "機殼", "散熱", "水冷", "螢幕", "鍵盤", "滑鼠", "耳機", "周邊", "其他"];
    const cur = String(currentValue != null ? currentValue : (sel.value || "")).trim();
    const opts = ['<option value="">請選擇品類</option>'].concat(
      cats.map((c) => `<option value="${vqEsc(c)}">${vqEsc(c)}</option>`),
    );
    // 舊資料相容：若目前值不在清單內，動態補進 select（僅供顯示/不報錯，不影響資料原樣保留）
    if (cur && !cats.includes(cur)) {
      opts.push(`<option value="${vqEsc(cur)}">${vqEsc(cur)}</option>`);
    }
    sel.innerHTML = opts.join("");
    if (cur) sel.value = cur;
  }

  function vqShowMsg(text) {
    const el = document.getElementById("vqMsg");
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = text;
  }

  function getVendorQuoteSearchQuery() {
    const el = document.getElementById("vendorQuoteSearch");
    return String(el?.value || "").trim().toLowerCase();
  }

  function getVendorQuoteVendorFilter() {
    const el = document.getElementById("vendorQuoteVendorFilter");
    return String(el?.value || "").trim();
  }

  function getVendorQuoteCategoryFilter() {
    const el = document.getElementById("vendorQuoteCategoryFilter");
    return String(el?.value || "").trim();
  }

  function matchVendorQuoteFilters(q, search, vendorFilter, categoryFilter) {
    if (vendorFilter && String(q?.vendor || "").trim() !== vendorFilter) return false;
    if (categoryFilter && String(q?.category || "").trim() !== categoryFilter) return false;
    if (!search) return true;
    const remark = String(q?.remark != null ? q.remark : (q?.note || ""));
    const hay = [
      String(q?.vendor || ""),
      String(q?.category || ""),
      String(q?.brand || ""),
      String(q?.spec || ""),
      remark,
    ].join(" ").toLowerCase();
    return hay.includes(search);
  }

  function compareVendorQuotesNewestFirst(a, b) {
    const aCreated = Date.parse(String(a?.createdAt || a?.created_at || ""));
    const bCreated = Date.parse(String(b?.createdAt || b?.created_at || ""));
    if (Number.isFinite(aCreated) && Number.isFinite(bCreated) && aCreated !== bCreated) return bCreated - aCreated;
    if (Number.isFinite(aCreated) !== Number.isFinite(bCreated)) return Number.isFinite(bCreated) ? 1 : -1;
    return String(b?.date || "").localeCompare(String(a?.date || ""));
  }

  function getFilteredVendorQuotes(allQuotes) {
    const list = Array.isArray(allQuotes) ? allQuotes : loadVendorQuotes();
    const search = getVendorQuoteSearchQuery();
    const vendorFilter = getVendorQuoteVendorFilter();
    const categoryFilter = getVendorQuoteCategoryFilter();
    return list
      .filter((q) => matchVendorQuoteFilters(q, search, vendorFilter, categoryFilter))
      .slice()
      .sort(compareVendorQuotesNewestFirst);
  }

  function populateVendorQuoteFilterSelects(allQuotes) {
    const list = Array.isArray(allQuotes) ? allQuotes : loadVendorQuotes();
    const vendorSel = document.getElementById("vendorQuoteVendorFilter");
    const catSel = document.getElementById("vendorQuoteCategoryFilter");
    const curVendor = vendorSel ? String(vendorSel.value || "") : "";
    const curCat = catSel ? String(catSel.value || "") : "";

    const vendors = Array.from(new Set(
      list.map((q) => String(q?.vendor || "").trim()).filter(Boolean),
    )).sort((a, b) => a.localeCompare(b, "zh-Hant"));
    const cats = Array.from(new Set(
      list.map((q) => String(q?.category || "").trim()).filter(Boolean),
    )).sort((a, b) => a.localeCompare(b, "zh-Hant"));

    if (vendorSel) {
      vendorSel.innerHTML = ['<option value="">全部</option>']
        .concat(vendors.map((v) => `<option value="${vqEsc(v)}">${vqEsc(v)}</option>`))
        .join("");
      if (curVendor && vendors.includes(curVendor)) vendorSel.value = curVendor;
      else vendorSel.value = "";
    }
    if (catSel) {
      catSel.innerHTML = ['<option value="">全部</option>']
        .concat(cats.map((c) => `<option value="${vqEsc(c)}">${vqEsc(c)}</option>`))
        .join("");
      if (curCat && cats.includes(curCat)) catSel.value = curCat;
      else catSel.value = "";
    }
  }

  function renderVendorQuotePagination(total, page, totalPages) {
    const pager = document.getElementById("vendorQuotePagination");
    if (!pager) return;
    const count = Number(total) || 0;
    const pages = count <= 0 ? 0 : Math.max(1, Number(totalPages) || 1);
    const cur = count <= 0 ? 0 : Math.min(Math.max(1, Number(page) || 1), pages);
    const prevDisabled = count <= 0 || cur <= 1;
    const nextDisabled = count <= 0 || cur >= pages || pages <= 1;
    let html = `<span class="pagination-info">共 ${count} 筆｜每頁 ${VQ_PAGE_SIZE} 筆｜第 ${cur} / ${pages} 頁</span>`;
    html += `<span class="pagination-btns">`;
    html += `<button type="button" class="btn btn-ghost btn-sm page-btn prev" data-vq-page="${Math.max(1, cur - 1)}" ${prevDisabled ? "disabled" : ""}>上一頁</button>`;
    if (pages > 1) {
      for (let p = 1; p <= pages; p++) {
        const active = p === cur ? " current" : "";
        html += `<button type="button" class="btn btn-ghost btn-sm page-btn${active}" data-vq-page="${p}">${p}</button>`;
      }
    }
    html += `<button type="button" class="btn btn-ghost btn-sm page-btn next" data-vq-page="${Math.min(pages || 1, cur + 1)}" ${nextDisabled ? "disabled" : ""}>下一頁</button>`;
    html += `</span>`;
    pager.innerHTML = html;
  }

  function renderVendorQuotes() {
    const tbody = document.getElementById("vendorQuotesTbody");
    if (!tbody) return;
    const all = loadVendorQuotes();
    populateVendorQuoteFilterSelects(all);
    const list = getFilteredVendorQuotes(all);
    const total = list.length;
    const totalPages = total <= 0 ? 0 : Math.max(1, Math.ceil(total / VQ_PAGE_SIZE) || 1);
    if (total <= 0) {
      vqListPage = 1;
    } else {
      if (vqListPage > totalPages) vqListPage = totalPages;
      if (vqListPage < 1) vqListPage = 1;
    }
    const start = total <= 0 ? 0 : (vqListPage - 1) * VQ_PAGE_SIZE;
    const pageRows = total <= 0 ? [] : list.slice(start, start + VQ_PAGE_SIZE);

    if (total === 0) {
      tbody.innerHTML = `<tr><td class="muted" colspan="9">尚無報價</td></tr>`;
      renderVendorQuotePagination(0, 0, 0);
    } else {
      const fmt = (n) => (n == null ? "" : Number(n).toLocaleString("zh-TW"));
      const fmt1 = (n) => (n == null || !Number.isFinite(Number(n))) ? "" : Number(n).toFixed(1);
      tbody.innerHTML = pageRows
        .map((q) => {
          const stock = q.inStock ? `<span class="badge ok">現貨</span>` : `<span class="badge">—</span>`;
          const mp = (q.marketPrice == null) ? null : Number(q.marketPrice);
          const validPrice = vqHasValidPrice(q);
          const p = validPrice ? Number(q.price) : null;
          const diff = (mp != null && p != null) ? (mp - p) : null;
          const margin = (mp != null && mp > 0 && p != null) ? ((mp - p) / mp) : null;
          const mpText = mp == null ? "-" : fmt(mp);
          const diffText = diff == null ? "-" : fmt(diff);
          const marginText = margin == null ? "-" : fmt1(margin * 100) + "%";
          const marginBadge = (function () {
            if (margin == null) return `<span class="badge">-</span>`;
            if (margin < 0) return `<span class="badge danger">${vqEsc(marginText)}</span>`;
            if (margin >= 0.001) return `<span class="badge ok">${vqEsc(marginText)}</span>`;
            return `<span class="badge">${vqEsc(marginText)}</span>`;
          })();
          return `<tr>
            <td class="nowrap">${vqEsc((q.date || "").slice(0, 10))}</td>
            <td>${vqEsc(q.vendor)}</td>
            <td>${vqEsc(getVendorQuoteDisplayName(q))}</td>
            <td style="text-align:right">${validPrice ? vqEsc(fmt(q.price)) : `<span class="badge warn">未報價（舊資料）</span>`}</td>
            <td style="text-align:right">${vqEsc(mpText)}</td>
            <td style="text-align:right">${vqEsc(diffText)}</td>
            <td style="text-align:right">${marginBadge}</td>
            <td>${stock}</td>
            <td style="text-align:right; white-space:nowrap">
              <button type="button" class="btn btn-ghost btn-sm btn-vq-create-inv" data-id="${vqEsc(q.id)}" ${validPrice ? "" : "disabled"}>建立庫存</button>
              <button type="button" class="btn btn-ghost btn-sm btn-vq-del" data-id="${vqEsc(q.id)}">刪除</button>
            </td>
          </tr>`;
        })
        .join("");
      renderVendorQuotePagination(total, vqListPage, totalPages);
    }

    // 明確各呼叫一次（不改分析公式；不由 analysis 內部再串 summary）
    const quotesForPanels = all;
    if (typeof renderVendorAnalysis === "function") renderVendorAnalysis();
    if (typeof renderVendorCategoryAdvantage === "function") renderVendorCategoryAdvantage(quotesForPanels);
    if (typeof renderVendorQuoteSummary === "function") renderVendorQuoteSummary(quotesForPanels);
  }

  function vqCategoryMatchesAliases(category, aliases) {
    const cat = String(category || "").trim().toLowerCase();
    if (!cat) return false;
    return (aliases || []).some((a) => cat === String(a || "").trim().toLowerCase());
  }

  function buildVendorQuoteSummaryStats(quotes) {
    const list = (Array.isArray(quotes) ? quotes : []).filter(vqHasValidPrice);
    const lowest = getLowestQuotesBySpec(list);
    const winByVendor = new Map();
    for (const row of lowest) {
      const v = String(row?.vendor || "").trim() || "（未填廠商）";
      winByVendor.set(v, (winByVendor.get(v) || 0) + 1);
    }

    const now = Date.now();
    const day30 = 30 * 24 * 60 * 60 * 1000;
    const byVendor = new Map();

    for (const q of list) {
      const vendor = String(q?.vendor || "").trim() || "（未填廠商）";
      if (!byVendor.has(vendor)) {
        byVendor.set(vendor, {
          vendor,
          total: 0,
          cats: vqSummaryEmptyCats(),
          lowestWins: 0,
          recent30: 0,
          quotes: [],
        });
      }
      const row = byVendor.get(vendor);
      row.total += 1;
      row.quotes.push(q);
      const bucket = vqClassifySummaryCategory(q?.category);
      row.cats[bucket] = (row.cats[bucket] || 0) + 1;
      const ts = Date.parse(String(q?.date || "").slice(0, 10));
      if (Number.isFinite(ts) && (now - ts) <= day30 && (now - ts) >= 0) row.recent30 += 1;
    }

    for (const [vendor, wins] of winByVendor.entries()) {
      if (!byVendor.has(vendor)) {
        byVendor.set(vendor, {
          vendor,
          total: 0,
          cats: vqSummaryEmptyCats(),
          lowestWins: 0,
          recent30: 0,
          quotes: [],
        });
      }
      byVendor.get(vendor).lowestWins = wins;
    }

    return Array.from(byVendor.values())
      .map((r) => {
        const winRate = r.total > 0 ? (r.lowestWins / r.total) : 0;
        return { ...r, winRate };
      })
      .sort((a, b) => b.total - a.total || a.vendor.localeCompare(b.vendor, "zh-Hant"));
  }

  function renderVendorQuoteSummaryDetail(stat) {
    const fmt = (n) => (n == null || !Number.isFinite(Number(n))) ? "-" : Number(n).toLocaleString("zh-TW");
    const fmt1 = (n) => (n == null || !Number.isFinite(Number(n))) ? "-" : Number(n).toFixed(1) + "%";
    const catBits = VQ_SUMMARY_CAT_COLS
      .map((c) => `${vqEsc(c.label)}：${vqEsc(String(stat.cats[c.label] || 0))}筆`)
      .concat([`${vqEsc(VQ_SUMMARY_OTHER_LABEL)}：${vqEsc(String(stat.cats[VQ_SUMMARY_OTHER_LABEL] || 0))}筆`])
      .join("　");
    const recent = (stat.quotes || [])
      .slice()
      .sort(compareVendorQuotesNewestFirst)
      .slice(0, 10);
    const recentRows = recent.length
      ? recent.map((q) => {
          const mp = (q.marketPrice == null) ? null : Number(q.marketPrice);
          const p = (q.price == null) ? null : Number(q.price);
          const margin = (mp != null && mp > 0 && p != null) ? ((mp - p) / mp) * 100 : null;
          const specText = getVendorQuoteDisplayName(q);
          const rawCat = String(q?.category || "").trim() || "—";
          return `<tr>
            <td class="nowrap">${vqEsc((q.date || "").slice(0, 10))}</td>
            <td>${vqEsc(rawCat)}</td>
            <td>${vqEsc(specText)}</td>
            <td style="text-align:right">${vqEsc(fmt(p))}</td>
            <td style="text-align:right">${vqEsc(fmt(mp))}</td>
            <td style="text-align:right">${vqEsc(fmt1(margin))}</td>
          </tr>`;
        }).join("")
      : `<tr><td class="muted" colspan="6">尚無報價</td></tr>`;
    return `<div class="vq-summary-detail-inner">
      <div class="vq-summary-cats">${catBits}</div>
      <div>
        <div class="muted small" style="margin-bottom:4px">最近報價（最近10筆）</div>
        <table class="vq-summary-recent">
          <thead>
            <tr>
              <th>日期</th>
              <th>品類</th>
              <th>品項</th>
              <th style="text-align:right">報價</th>
              <th style="text-align:right">行情價</th>
              <th style="text-align:right">毛利%</th>
            </tr>
          </thead>
          <tbody>${recentRows}</tbody>
        </table>
      </div>
    </div>`;
  }

  function renderVendorQuoteSummary(quotes) {
    const list = Array.isArray(quotes) ? quotes : loadVendorQuotes();
    let wrap = document.getElementById("vendorQuoteSummarySection");
    const advantage = document.getElementById("vendorCategoryAdvantageSection");
    const analysis = document.getElementById("vendorAnalysisSection");
    const host = advantage?.parentElement
      || analysis?.parentElement
      || document.getElementById("vendorInsightsHost")
      || document.getElementById("vendor-section")
      || document.getElementById("tab-vendors");
    if (!host) return;

    if (!wrap) {
      wrap = document.createElement("div");
      wrap.id = "vendorQuoteSummarySection";
      wrap.className = "card";
      wrap.style.marginBottom = "12px";
      wrap.innerHTML = `
        <h3 class="h3">廠商報價統計</h3>
        <div class="table-wrap" style="margin-top:10px">
          <table class="table">
            <thead>
              <tr>
                <th>廠商</th>
                <th style="text-align:right">總報價筆數</th>
                ${vqSummaryCatHeaderHtml()}
                <th style="text-align:right">最低價次數</th>
                <th style="text-align:right">最低價勝率</th>
                <th style="text-align:right">最近30天新增</th>
              </tr>
            </thead>
            <tbody id="vendorQuoteSummaryTbody"></tbody>
          </table>
        </div>
        <div id="vendorQuoteSummaryEmpty" class="muted" style="margin-top:8px" hidden>尚無報價統計</div>
      `;
      wrap.addEventListener("click", (e) => {
        const row = e.target && e.target.closest ? e.target.closest("tr.vq-summary-row") : null;
        if (!row) return;
        const vendor = row.getAttribute("data-vendor") || "";
        vqSummaryExpandedVendor = (vqSummaryExpandedVendor === vendor) ? "" : vendor;
        renderVendorQuoteSummary(loadVendorQuotes());
      });
    }

    // 固定放在「廠商品類優勢分析」上方
    if (advantage) host.insertBefore(wrap, advantage);
    else if (analysis && analysis.nextSibling) host.insertBefore(wrap, analysis.nextSibling);
    else if (!wrap.parentElement) host.appendChild(wrap);

    // 確保表頭與品類欄同步（相容舊 DOM）
    const theadRow = wrap.querySelector("thead tr");
    if (theadRow) {
      theadRow.innerHTML = `
        <th>廠商</th>
        <th style="text-align:right">總報價筆數</th>
        ${vqSummaryCatHeaderHtml()}
        <th style="text-align:right">最低價次數</th>
        <th style="text-align:right">最低價勝率</th>
        <th style="text-align:right">最近30天新增</th>
      `;
    }

    const tbody = document.getElementById("vendorQuoteSummaryTbody");
    const emptyEl = document.getElementById("vendorQuoteSummaryEmpty");
    if (!tbody || !emptyEl) return;

    const stats = buildVendorQuoteSummaryStats(list);
    if (stats.length === 0) {
      tbody.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    const pct = (n) => (n == null || !Number.isFinite(Number(n))) ? "-" : (Number(n) * 100).toFixed(1) + "%";
    const rows = [];
    for (const s of stats) {
      const expanded = vqSummaryExpandedVendor === s.vendor;
      rows.push(`<tr class="vq-summary-row${expanded ? " is-open" : ""}" data-vendor="${vqEsc(s.vendor)}">
        <td>${vqEsc(s.vendor)}</td>
        <td style="text-align:right">${vqEsc(String(s.total))}</td>
        ${vqSummaryCatCellsHtml(s.cats)}
        <td style="text-align:right">${vqEsc(String(s.lowestWins || 0))}</td>
        <td style="text-align:right">${vqEsc(pct(s.winRate))}</td>
        <td style="text-align:right">${vqEsc(String(s.recent30 || 0))}</td>
      </tr>`);
      if (expanded) {
        rows.push(`<tr class="vq-summary-detail"><td colspan="${VQ_SUMMARY_COLSPAN}">${renderVendorQuoteSummaryDetail(s)}</td></tr>`);
      }
    }
    tbody.innerHTML = rows.join("");
  }

  // ===== 廠商報價：比價分析系統 =====
  function normalizeSpecKey(q) {
    const spec = String(q?.spec || "").trim();
    if (spec) return spec.toLowerCase();
    // 需求寫 brand + name；本系統結構沒有 name，故以 brand + (可能存在的 name/model) 退回，至少保持穩定 key
    const brand = String(q?.brand || "").trim();
    const name = String(q?.name || q?.model || "").trim();
    return (brand + " " + name).trim().toLowerCase();
  }

  function getLowestQuotesBySpec(quotes) {
    const list = Array.isArray(quotes) ? quotes : [];
    const best = new Map(); // specKey -> quote
    for (const q of list) {
      const key = normalizeSpecKey(q);
      if (!key) continue;
      const price = Number(q?.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      const cur = best.get(key);
      if (!cur || price < Number(cur.price)) best.set(key, q);
    }
    return Array.from(best.entries()).map(([specKey, original]) => ({
      specKey,
      vendor: String(original?.vendor || ""),
      price: Number(original?.price) || 0,
      original,
    }));
  }

  function getQuotesGroupedBySpec(quotes) {
    const list = Array.isArray(quotes) ? quotes : [];
    const out = {};
    for (const q of list) {
      const key = normalizeSpecKey(q);
      if (!key) continue;
      const price = Number(q?.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      (out[key] = out[key] || []).push({
        vendor: String(q?.vendor || ""),
        price: price,
        date: String(q?.date || ""),
        marketPrice: (q?.marketPrice == null ? null : Number(q.marketPrice)),
      });
    }
    return out;
  }

  function getPurchaseSuggestion(group) {
    const rows = Array.isArray(group) ? group : [];
    const prices = rows.map((x) => Number(x?.price)).filter((n) => Number.isFinite(n));
    if (prices.length === 0) return { min: null, avg: null, diff: null, avgMarketPrice: null, margin: null, label: "不建議" };
    const min = Math.min(...prices);
    const avg = prices.reduce((a, b) => a + b, 0) / prices.length;

    const mps = rows.map((x) => Number(x?.marketPrice)).filter((n) => Number.isFinite(n) && n > 0);
    if (mps.length > 0) {
      const avgMarketPrice = mps.reduce((a, b) => a + b, 0) / mps.length;
      const margin = avgMarketPrice > 0 ? (avgMarketPrice - min) / avgMarketPrice : null;
      const label = (margin != null && margin >= 0.20) ? "可進" : (margin != null && margin >= 0.10) ? "觀望" : "不建議";
      return { min, avg, diff: null, avgMarketPrice, margin, label };
    }

    const diff = avg > 0 ? (avg - min) / avg : 0;
    const label = diff >= 0.15 ? "可進" : diff >= 0.07 ? "觀望" : "不建議";
    return { min, avg, diff, avgMarketPrice: null, margin: null, label };
  }

  function renderVendorAnalysisPagination(total, page, totalPages) {
    const pager = document.getElementById("vendorAnalysisPagination");
    if (!pager) return;
    const count = Number(total) || 0;
    const pages = count <= 0 ? 0 : Math.max(1, Number(totalPages) || 1);
    const cur = count <= 0 ? 0 : Math.min(Math.max(1, Number(page) || 1), pages);
    const prevDisabled = count <= 0 || cur <= 1;
    const nextDisabled = count <= 0 || cur >= pages || pages <= 1;
    let html = `<span class="pagination-info">共 ${count} 筆｜每頁 ${VQ_ANALYSIS_PAGE_SIZE} 筆｜第 ${cur} / ${pages} 頁</span>`;
    html += `<span class="pagination-btns">`;
    html += `<button type="button" class="btn btn-ghost btn-sm page-btn prev" data-vq-analysis-page="${Math.max(1, cur - 1)}" ${prevDisabled ? "disabled" : ""}>上一頁</button>`;
    if (pages > 1) {
      for (let p = 1; p <= pages; p++) {
        const active = p === cur ? " current" : "";
        html += `<button type="button" class="btn btn-ghost btn-sm page-btn${active}" data-vq-analysis-page="${p}">${p}</button>`;
      }
    }
    html += `<button type="button" class="btn btn-ghost btn-sm page-btn next" data-vq-analysis-page="${Math.min(pages || 1, cur + 1)}" ${nextDisabled ? "disabled" : ""}>下一頁</button>`;
    html += `</span>`;
    pager.innerHTML = html;
  }

  function renderVendorAnalysis() {
    // 建立/取得容器
    let wrap = document.getElementById("vendorAnalysisSection");
    if (!wrap) {
      const host = document.getElementById("vendorInsightsHost") || document.getElementById("vendor-section") || document.getElementById("tab-vendors");
      if (!host) return;
      wrap = document.createElement("div");
      wrap.id = "vendorAnalysisSection";
      wrap.className = "card";
      wrap.style.marginBottom = "12px";
      wrap.innerHTML = `
        <h3 class="h3">比價分析</h3>
        <div class="table-wrap" style="margin-top:10px">
          <table class="table">
            <thead>
              <tr>
                <th>規格</th>
                <th style="text-align:right">最低價</th>
                <th>最低廠商</th>
                <th style="text-align:right">平均價</th>
                <th style="text-align:right">價差%</th>
                <th style="text-align:right">行情平均價</th>
                <th style="text-align:right">平均毛利空間%</th>
                <th>建議</th>
              </tr>
            </thead>
            <tbody id="vendorAnalysisTbody"></tbody>
          </table>
        </div>
        <div id="vendorAnalysisPagination" class="pagination"></div>
        <div id="vendorAnalysisEmpty" class="muted" style="margin-top:8px" hidden>尚無可分析的報價</div>
      `;
      host.appendChild(wrap);
    } else if (!document.getElementById("vendorAnalysisPagination")) {
      const emptyEl0 = document.getElementById("vendorAnalysisEmpty");
      const pager = document.createElement("div");
      pager.id = "vendorAnalysisPagination";
      pager.className = "pagination";
      if (emptyEl0) wrap.insertBefore(pager, emptyEl0);
      else wrap.appendChild(pager);
    }

    if (!vqAnalysisPagerBound) {
      wrap.addEventListener("click", (e) => {
        const btn = e.target && e.target.closest ? e.target.closest("[data-vq-analysis-page]") : null;
        if (!btn || btn.disabled) return;
        const page = Number(btn.getAttribute("data-vq-analysis-page"));
        if (!Number.isFinite(page) || page < 1) return;
        vqAnalysisPage = page;
        renderVendorAnalysis();
      });
      vqAnalysisPagerBound = true;
    }

    const tbody = document.getElementById("vendorAnalysisTbody");
    const emptyEl = document.getElementById("vendorAnalysisEmpty");
    if (!tbody || !emptyEl) return;

    // 先用完整報價做分析（不先 slice 原始資料）
    const quotes = loadVendorQuotes();
    const grouped = getQuotesGroupedBySpec(quotes);
    const keys = Object.keys(grouped);
    if (keys.length === 0) {
      tbody.innerHTML = "";
      emptyEl.hidden = false;
      vqAnalysisPage = 1;
      renderVendorAnalysisPagination(0, 0, 0);
      return;
    }
    emptyEl.hidden = true;

    const lowest = new Map(getLowestQuotesBySpec(quotes).map((x) => [x.specKey, x]));
    const fmt = (n) => (n == null || !Number.isFinite(Number(n))) ? "" : Number(n).toLocaleString("zh-TW");
    const pct = (n) => (n == null || !Number.isFinite(Number(n))) ? "" : (Number(n) * 100).toFixed(1) + "%";
    const badge = (label) => {
      if (label === "可進") return `<span class="badge ok">${vqEsc(label)}</span>`;
      if (label === "觀望") return `<span class="badge warn">${vqEsc(label)}</span>`;
      return `<span class="badge">${vqEsc(label)}</span>`;
    };
    const marginBadge = (n) => {
      if (n == null || !Number.isFinite(Number(n))) return `<span class="badge">-</span>`;
      const t = (Number(n) * 100).toFixed(1) + "%";
      if (Number(n) < 0) return `<span class="badge danger">${vqEsc(t)}</span>`;
      if (Number(n) >= 0.001) return `<span class="badge ok">${vqEsc(t)}</span>`;
      return `<span class="badge">${vqEsc(t)}</span>`;
    };

    const allRows = keys
      .slice()
      .sort((a, b) => a.localeCompare(b))
      .map((specKey) => {
        const group = grouped[specKey] || [];
        const sug = getPurchaseSuggestion(group);
        const low = lowest.get(specKey);
        const mp = group.map((x) => Number(x?.marketPrice)).filter((n) => Number.isFinite(n) && n > 0);
        const avgMarket = mp.length ? (mp.reduce((a, b) => a + b, 0) / mp.length) : null;
        const margins = group
          .map((x) => {
            const m = Number(x?.marketPrice);
            const p = Number(x?.price);
            if (!Number.isFinite(m) || m <= 0) return null;
            if (!Number.isFinite(p)) return null;
            return (m - p) / m;
          })
          .filter((n) => n != null && Number.isFinite(Number(n)));
        const avgMargin = margins.length ? (margins.reduce((a, b) => a + b, 0) / margins.length) : null;
        return `<tr>
          <td>${vqEsc(specKey)}</td>
          <td style="text-align:right">${vqEsc(fmt(sug.min))}</td>
          <td>${vqEsc(low?.vendor || "")}</td>
          <td style="text-align:right">${vqEsc(fmt(sug.avg))}</td>
          <td style="text-align:right">${vqEsc(pct(sug.diff))}</td>
          <td style="text-align:right">${vqEsc(fmt(avgMarket))}</td>
          <td style="text-align:right">${marginBadge(avgMargin)}</td>
          <td>${badge(sug.label)}</td>
        </tr>`;
      });

    const total = allRows.length;
    const totalPages = Math.max(1, Math.ceil(total / VQ_ANALYSIS_PAGE_SIZE) || 1);
    if (vqAnalysisPage > totalPages) vqAnalysisPage = totalPages;
    if (vqAnalysisPage < 1) vqAnalysisPage = 1;
    const start = (vqAnalysisPage - 1) * VQ_ANALYSIS_PAGE_SIZE;
    const pageRows = allRows.slice(start, start + VQ_ANALYSIS_PAGE_SIZE);
    tbody.innerHTML = pageRows.join("");
    renderVendorAnalysisPagination(total, vqAnalysisPage, totalPages);
  }

  function renderVendorCategoryAdvantage(quotes) {
    const list = Array.isArray(quotes) ? quotes : loadVendorQuotes();

    // 依 category -> specKey 找最低價，統計 vendor 低價次數
    const byCat = new Map(); // category -> Map(specKey -> lowestQuote)
    for (const q of list) {
      const cat = String(q?.category || "").trim() || "未分類";
      const specKey = normalizeSpecKey(q);
      const price = Number(q?.price);
      if (!specKey || !Number.isFinite(price) || price <= 0) continue;
      if (!byCat.has(cat)) byCat.set(cat, new Map());
      const m = byCat.get(cat);
      const cur = m.get(specKey);
      if (!cur || price < Number(cur.price)) m.set(specKey, q);
    }

    // 確保容器存在，放在 vendorAnalysisSection 下方
    let wrap = document.getElementById("vendorCategoryAdvantageSection");
    if (!wrap) {
      const anchor = document.getElementById("vendorAnalysisSection");
      const host = anchor?.parentElement || document.getElementById("vendorInsightsHost") || document.getElementById("vendor-section") || document.getElementById("tab-vendors");
      if (!host) return;
      wrap = document.createElement("div");
      wrap.id = "vendorCategoryAdvantageSection";
      wrap.className = "card";
      wrap.style.marginBottom = "12px";
      wrap.innerHTML = `
        <h3 class="h3">廠商品類優勢分析</h3>
        <div class="table-wrap" style="margin-top:10px">
          <table class="table">
            <thead>
              <tr>
                <th>品類</th>
                <th>優勢廠商</th>
                <th style="text-align:right">最低價次數</th>
                <th style="text-align:right">該品類報價筆數</th>
                <th>建議</th>
              </tr>
            </thead>
            <tbody id="vendorCategoryAdvantageTbody"></tbody>
          </table>
        </div>
        <div id="vendorCategoryAdvantageEmpty" class="muted" style="margin-top:8px" hidden>尚無可分析的品類</div>
      `;
      if (anchor && anchor.nextSibling) host.insertBefore(wrap, anchor.nextSibling);
      else host.appendChild(wrap);
    }

    const tbody = document.getElementById("vendorCategoryAdvantageTbody");
    const emptyEl = document.getElementById("vendorCategoryAdvantageEmpty");
    if (!tbody || !emptyEl) return;

    const cats = Array.from(byCat.keys());
    if (cats.length === 0) {
      tbody.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    const catQuoteCount = new Map(); // category -> count (raw quotes)
    for (const q of list) {
      const cat = String(q?.category || "").trim() || "未分類";
      const price = Number(q?.price);
      const specKey = normalizeSpecKey(q);
      if (!specKey || !Number.isFinite(price) || price <= 0) continue;
      catQuoteCount.set(cat, (catQuoteCount.get(cat) || 0) + 1);
    }

    function suggestionBadge(label) {
      if (label === "優先詢價") return `<span class="badge ok">${vqEsc(label)}</span>`;
      if (label === "持續觀察") return `<span class="badge warn">${vqEsc(label)}</span>`;
      return `<span class="badge">${vqEsc(label)}</span>`;
    }

    const rows = cats
      .slice()
      .sort((a, b) => a.localeCompare(b))
      .map((cat) => {
        const lowestBySpec = byCat.get(cat);
        const winCount = new Map(); // vendor -> times lowest
        for (const q of lowestBySpec.values()) {
          const v = String(q?.vendor || "").trim() || "（未填廠商）";
          winCount.set(v, (winCount.get(v) || 0) + 1);
        }
        let bestVendor = "";
        let bestTimes = 0;
        for (const [v, c] of winCount.entries()) {
          if (c > bestTimes) { bestTimes = c; bestVendor = v; }
        }
        const totalQuotes = catQuoteCount.get(cat) || 0;
        let suggestion = "持續觀察";
        if (totalQuotes < 3) suggestion = "樣本不足";
        else if (bestTimes >= 3) suggestion = "優先詢價";
        return `<tr>
          <td>${vqEsc(cat)}</td>
          <td>${vqEsc(bestVendor)}</td>
          <td style="text-align:right">${vqEsc(String(bestTimes))}</td>
          <td style="text-align:right">${vqEsc(String(totalQuotes))}</td>
          <td>${suggestionBadge(suggestion)}</td>
        </tr>`;
      });
    tbody.innerHTML = rows.join("");
  }

  function addVendorQuoteFromForm() {
    if (!requirePerm("vendors")) return;
    const dateEl = document.getElementById("vqDate");
    const vendorEl = document.getElementById("vqVendor");
    const catEl = document.getElementById("vqCategory");
    const brandEl = document.getElementById("vqBrand");
    const specEl = document.getElementById("vqSpec");
    const priceEl = document.getElementById("vqPrice");
    const mpEl = document.getElementById("vqMarketPrice");
    const taxEl = document.getElementById("vqTaxIncluded");
    const shipEl = document.getElementById("vqShippingIncluded");
    const warrantyEl = document.getElementById("vqWarranty");
    const stockEl = document.getElementById("vqInStock");
    const noteEl = document.getElementById("vqNote");

    // 新表單：單一欄「品牌／型號／規格」寫入 spec；brand 存空字串（欄位仍保留相容）
    const q = vqStampNew({
      date: String(dateEl?.value || "").trim(),
      vendor: String(vendorEl?.value || "").trim(),
      category: String(catEl?.value || "").trim(),
      brand: "",
      spec: String(specEl?.value || "").trim(),
      price: vqNum(priceEl?.value),
      marketPrice: vqNum(mpEl?.value),
      taxIncluded: !!taxEl?.checked,
      shippingIncluded: !!shipEl?.checked,
      warranty: String(warrantyEl?.value || "").trim(),
      inStock: !!stockEl?.checked,
      note: String(noteEl?.value || "").trim(),
    });

    if (!q.date) return vqShowMsg("請選日期");
    if (!q.vendor) return vqShowMsg("請選廠商");
    if (!q.spec) return vqShowMsg("請填品牌／型號／規格");
    if (!vqHasValidPrice(q)) return vqShowMsg("廠商報價必須大於 0");

    const list = loadVendorQuotes();
    list.push(q); // 每次新增，不覆蓋
    saveVendorQuotes(list);
    vqShowMsg("已新增報價（本機）");
    renderVendorQuotes();
    renderVendorQuotesSyncPanel();
    const formModal = document.getElementById("vqFormWrap");
    if (formModal) formModal.hidden = true;
    document.body.classList.remove("admin-modal-open");
    ["vqSpec", "vqPrice", "vqMarketPrice", "vqWarranty", "vqNote"].forEach((id) => {
      const field = document.getElementById(id);
      if (field) field.value = "";
    });
    ["vqTaxIncluded", "vqShippingIncluded", "vqInStock"].forEach((id) => {
      const field = document.getElementById(id);
      if (field) field.checked = false;
    });
    formModal?.querySelectorAll("details").forEach((details) => { details.open = false; });
    // 雲端 upsert（失敗不回滾本機）
    if (window.DK && typeof window.DK.upsertVendorQuoteToSupabase === "function" && !window.DK.isVpApplyingCloud?.()) {
      window.DK.upsertVendorQuoteToSupabase(q).then((res) => {
        const authMsg = window.DK.vpCloudUserMessage?.(res);
        if (res && res.ok) vqShowMsg("已新增報價，已同步到雲端");
        else if (res && res.notEnabled) vqShowMsg("已新增報價（本機）。雲端尚未啟用，未上傳。");
        else if (authMsg) vqShowMsg("已新增報價（本機）。" + authMsg);
        else vqShowMsg("本機已儲存，雲端同步失敗" + (res?.error ? "：" + res.error : ""));
        renderVendorQuotesSyncPanel();
      }).catch(() => {
        vqShowMsg("本機已儲存，雲端同步失敗");
        renderVendorQuotesSyncPanel();
      });
    }
    // 新增成功後自動收合表單
    try {
      const wrap = document.getElementById("vqFormWrap");
      if (wrap) wrap.hidden = true;
    } catch (_) {}
    setTimeout(() => vqShowMsg(""), 3500);

    // 清空部分欄位（保留日期/廠商較方便連續輸入）
    if (catEl) catEl.value = "";
    if (brandEl) brandEl.value = "";
    if (specEl) specEl.value = "";
    if (priceEl) priceEl.value = "";
    if (mpEl) mpEl.value = "";
    vqResetCoolpcLookup();
    if (taxEl) taxEl.checked = false;
    if (shipEl) shipEl.checked = false;
    if (warrantyEl) warrantyEl.value = "";
    if (stockEl) stockEl.checked = false;
    if (noteEl) noteEl.value = "";
  }


  function vqResetCoolpcLookup() {
    const results = document.getElementById("vqCoolpcLookupResults");
    const msg = document.getElementById("vqCoolpcLookupMsg");
    if (results) {
      results.hidden = true;
      results.innerHTML = "";
    }
    if (msg) {
      msg.hidden = true;
      msg.textContent = "";
    }
  }

  function vqRenderCoolpcCandidates(result) {
    const results = document.getElementById("vqCoolpcLookupResults");
    const msg = document.getElementById("vqCoolpcLookupMsg");
    if (!results) return;
    const candidates = Array.isArray(result?.candidates) ? result.candidates : [];
    if (!candidates.length) {
      results.hidden = true;
      results.innerHTML = "";
      if (msg) {
        msg.hidden = false;
        msg.textContent = "找不到相近商品，請調整規格關鍵字或手動輸入行情價。";
      }
      return;
    }
    if (msg) {
      msg.hidden = false;
      msg.textContent = "找到 " + candidates.length + " 筆候選。請核對完整型號後再套用，系統不會自動覆蓋。";
    }
    const sourceUrl = String(result?.sourceUrl || "");
    const checkedAt = String(result?.checkedAt || "");
    const rows = candidates.map((c, index) => {
      const price = Number(c?.price);
      const eligible = c?.eligible === true && Number.isFinite(price) && price >= 0;
      const reason = String(c?.reason || "");
      const badge = eligible
        ? '<span class="status-badge status-success">正常單品候選</span>'
        : '<span class="status-badge status-warning">條件價，不可直接套用</span>';
      const button = eligible
        ? '<button type="button" class="btn btn-primary btn-sm" data-vq-coolpc-price="' + vqEsc(String(price)) + '" data-vq-coolpc-index="' + index + '">套用 NT$' + vqEsc(price.toLocaleString("zh-TW")) + '</button>'
        : '<button type="button" class="btn btn-ghost btn-sm" disabled>不可套用</button>';
      return '<div class="section-card-soft" style="padding:12px;margin-top:8px">'
        + '<div style="display:flex;gap:10px;align-items:flex-start;justify-content:space-between;flex-wrap:wrap">'
        + '<div style="flex:1;min-width:220px"><div style="font-weight:700">' + vqEsc(String(c?.title || "未命名商品")) + '</div>'
        + '<div class="muted small" style="margin-top:6px">原價屋含稅價：NT$' + vqEsc(Number.isFinite(price) ? price.toLocaleString("zh-TW") : "—")
        + (reason ? "｜" + vqEsc(reason) : "") + '</div><div style="margin-top:6px">' + badge + '</div></div>'
        + '<div>' + button + '</div></div></div>';
    });
    const source = sourceUrl
      ? '<div class="muted small" style="margin-top:10px">來源：<a href="' + vqEsc(sourceUrl) + '" target="_blank" rel="noopener noreferrer">原價屋官方品類頁</a>'
        + (checkedAt ? "｜查詢時間：" + vqEsc(checkedAt.replace("T", " ").slice(0, 19)) : "") + '</div>'
      : "";
    results.innerHTML = '<div style="font-weight:700">原價屋相近商品</div>' + rows.join("") + source;
    results.hidden = false;
  }

  async function lookupCoolpcForVendorQuote() {
    if (!requirePerm("vendors")) return;
    const button = document.getElementById("vqCoolpcLookupBtn");
    const spec = String(document.getElementById("vqSpec")?.value || "").trim();
    const category = String(document.getElementById("vqCategory")?.value || "").trim();
    const msg = document.getElementById("vqCoolpcLookupMsg");
    if (!spec) return vqShowMsg("請先填品牌／型號／規格，再查原價屋");
    if (!category) return vqShowMsg("請先選擇品類，再查原價屋");
    if (!window.DK || typeof window.DK.lookupCoolpcPrices !== "function") {
      return vqShowMsg("查價功能尚未載入，請重新整理後再試");
    }
    vqResetCoolpcLookup();
    if (msg) {
      msg.hidden = false;
      msg.textContent = "正在查詢原價屋官方含稅價…";
    }
    const oldText = button?.textContent || "查原價屋";
    if (button) {
      button.disabled = true;
      button.textContent = "查詢中…";
    }
    try {
      const result = await window.DK.lookupCoolpcPrices({ query: spec, category: category });
      if (!result?.ok) {
        if (msg) {
          msg.hidden = false;
          msg.textContent = String(result?.error || "原價屋查價失敗");
        }
        return;
      }
      vqRenderCoolpcCandidates(result);
    } catch (e) {
      if (msg) {
        msg.hidden = false;
        msg.textContent = "原價屋查價失敗：" + String(e?.message || e || "未知錯誤");
      }
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = oldText;
      }
    }
  }

  async function deleteVendorQuoteById(id) {
    if (!requirePerm("vendors")) return;
    const target = String(id || "");
    if (!target) return;
    if (window.DK && typeof window.DK.softDeleteVendorQuoteToSupabase === "function") {
      const res = await window.DK.softDeleteVendorQuoteToSupabase(target);
      renderVendorQuotes();
      renderVendorQuotesSyncPanel();
      if (res && res.cloud && res.cloud.ok) vqShowMsg("已刪除（本機＋雲端 soft delete）");
      else if (res && res.localSaved) {
        const authMsg = window.DK.vpCloudUserMessage?.(res.cloud);
        vqShowMsg(authMsg ? "本機已刪除；" + authMsg : "本機已刪除；雲端同步失敗或尚未啟用");
      }
      else vqShowMsg("刪除失敗");
      setTimeout(() => vqShowMsg(""), 3500);
      return;
    }
    // fallback：無 DK 時改為標記 deletedAt
    const list = loadVendorQuotesAll();
    const now = new Date().toISOString();
    const next = list.map((x) =>
      String(x.id) === target ? { ...x, deletedAt: now, updatedAt: now } : x,
    );
    if (window.DK && typeof window.DK.saveVendorQuotesRaw === "function") {
      window.DK.saveVendorQuotesRaw(next, { skipEvent: true, source: "local" });
    } else {
      localStorage.setItem(VENDOR_QUOTES_KEY, JSON.stringify(next));
    }
    renderVendorQuotes();
  }

  function createInventoryFromVendorQuote(id) {
    if (!requirePerm("vendors")) return;
    const target = String(id || "");
    if (!target) {
      vqShowMsg("找不到該筆報價，無法建立庫存");
      setTimeout(() => vqShowMsg(""), 3500);
      return;
    }
    const list = loadVendorQuotes();
    const q = list.find((x) => String(x.id) === target);
    if (!q) {
      vqShowMsg("找不到該筆報價，無法建立庫存");
      setTimeout(() => vqShowMsg(""), 3500);
      return;
    }
    if (typeof window.__openV2ItemEditor !== "function") {
      vqShowMsg("庫存編輯器尚未就緒，請稍後再試");
      setTimeout(() => vqShowMsg(""), 3500);
      return;
    }

    const displayName = getVendorQuoteDisplayName(q);
    const name = displayName === "未填寫" ? "" : displayName;
    window.__dkVqCreatePending = { name: name || "品項" };

    const extraNote = "來源：廠商報價" + (q.note ? "｜" + q.note : "");
    try {
      window.__openV2ItemEditor(null, {
        category: q.category || "",
        vendor: q.vendor || "",
        name: name,
        cost: q.price != null ? q.price : 0,
        notes: extraNote,
      });
    } catch (e) {
      window.__dkVqCreatePending = null;
      vqShowMsg("開啟品項編輯失敗：" + String(e?.message || e || ""));
      setTimeout(() => vqShowMsg(""), 3500);
      return;
    }
  }

  (function initVendorQuotes() {
    const root = document.getElementById("vendorQuotesCard");
    if (!root) return;
    const dateEl = document.getElementById("vqDate");
    if (dateEl && !dateEl.value) dateEl.value = vqNowISODate();
    renderVendorQuoteVendorSelect();
    renderVendorQuoteCategorySelect();
    renderVendorQuotes();
    renderVendorQuotesSyncPanel();
    // 表單收合
    (function initVendorQuoteFormCollapse() {
      const wrap = document.getElementById("vqFormWrap");
      const toggleBtn = document.getElementById("vqFormToggleBtn");
      const cancelBtn = document.getElementById("vqCancelBtn");
      if (!wrap || !toggleBtn) return;
      function setOpen(open) {
        wrap.hidden = !open;
        document.body.classList.toggle("admin-modal-open", !!open);
        if (open) {
          setTimeout(() => document.getElementById("vqVendor")?.focus(), 0);
        }
      }
      toggleBtn.addEventListener("click", () => setOpen(wrap.hidden));
      cancelBtn?.addEventListener("click", () => setOpen(false));
      document.getElementById("vqFormCloseBtn")?.addEventListener("click", () => setOpen(false));
      wrap.addEventListener("click", (e) => { if (e.target === wrap) setOpen(false); });
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape" && !wrap.hidden) setOpen(false);
      });
    })();
    document.getElementById("vqAddBtn")?.addEventListener("click", addVendorQuoteFromForm);
    document.getElementById("vqCoolpcLookupBtn")?.addEventListener("click", lookupCoolpcForVendorQuote);
    document.getElementById("vqSpec")?.addEventListener("input", vqResetCoolpcLookup);
    document.getElementById("vqCategory")?.addEventListener("change", vqResetCoolpcLookup);
    document.getElementById("vqCoolpcLookupResults")?.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest("[data-vq-coolpc-price]") : null;
      if (!btn || btn.disabled) return;
      const price = Number(btn.getAttribute("data-vq-coolpc-price"));
      if (!Number.isFinite(price) || price < 0) return;
      const target = document.getElementById("vqMarketPrice");
      if (target) {
        target.value = String(Math.round(price));
        try { target.focus(); } catch (_) {}
      }
      vqShowMsg("已套用原價屋行情價 NT$" + Math.round(price).toLocaleString("zh-TW") + "；按「新增報價」後才會儲存。");
    });

    function resetVendorQuotePageAndRender() {
      vqListPage = 1;
      renderVendorQuotes();
    }
    document.getElementById("vendorQuoteSearch")?.addEventListener("input", resetVendorQuotePageAndRender);
    document.getElementById("vendorQuoteVendorFilter")?.addEventListener("change", resetVendorQuotePageAndRender);
    document.getElementById("vendorQuoteCategoryFilter")?.addEventListener("change", resetVendorQuotePageAndRender);
    document.getElementById("vendorQuotePagination")?.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest("[data-vq-page]") : null;
      if (!btn || btn.disabled) return;
      const page = Number(btn.getAttribute("data-vq-page"));
      if (!Number.isFinite(page) || page < 1) return;
      vqListPage = page;
      renderVendorQuotes();
    });

    root.addEventListener("click", (e) => {
      const createBtn = e.target && e.target.closest ? e.target.closest(".btn-vq-create-inv") : null;
      if (createBtn) {
        createInventoryFromVendorQuote(createBtn.getAttribute("data-id") || "");
        return;
      }
      const delBtn = e.target && e.target.closest ? e.target.closest(".btn-vq-del") : null;
      if (delBtn) {
        const id = delBtn.getAttribute("data-id") || "";
        if (confirm("確定刪除此筆報價？（soft delete，另一裝置不會再帶回）")) deleteVendorQuoteById(id);
      }
    });

    bindVendorQuotesSyncPanelOnce();
    // 啟動後再拉一次狀態（shared 可能已在拉）
    if (window.DK && typeof window.DK.pullVendorQuotesFromCloud === "function") {
      window.DK.pullVendorQuotesFromCloud().then(() => {
        renderVendorQuotes();
        renderVendorQuotesSyncPanel();
      }).catch(() => renderVendorQuotesSyncPanel());
    }
  })();

  function vqSyncSetMsg(text) {
    const el = document.getElementById("vqSyncMsg");
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = text;
  }

  function renderVendorQuotesSyncPanel() {
    const badge = document.getElementById("vqSyncStatusBadge");
    const detail = document.getElementById("vqSyncDetail");
    const uploadBtn = document.getElementById("vqSyncUploadBtn");
    if (!badge && !detail) return;
    const meta = window.DK?.getVendorQuotesSyncMeta?.() || {};
    const status = String(meta.status || "never");
    const label = window.DK?.vpStatusLabel?.(status) || status;
    const localCount = Number(meta.localCount) || loadVendorQuotes().length;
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
      else if (status === "not_enabled") badge.classList.add("is-not-enabled");
    }
    if (detail) {
      let msg = `本機 ${localCount} 筆｜雲端 ${cloudCount} 筆｜來源：${src}｜最後同步：${last}`;
      if (status === "not_enabled") {
        msg += "。請先在 Supabase SQL Editor 執行 supabase-vendor-purchase-sync.sql（尚未正式可用）。";
      } else if (status === "pending_local") {
        msg += "。雲端尚無資料，可手動「上傳本機資料」。";
      } else if (status === "failed" && meta.lastError) {
        msg += "。錯誤：" + String(meta.lastError).slice(0, 120);
      }
      if (Array.isArray(meta.conflictWarnings) && meta.conflictWarnings.length) {
        msg += `｜衝突警告 ${meta.conflictWarnings.length} 筆（同時間取雲端）`;
      }
      detail.textContent = msg;
    }
    if (uploadBtn) {
      const canUpload = meta.cloudEnabled === true && status !== "not_enabled" && status !== "syncing" && localCount > 0;
      uploadBtn.hidden = !canUpload;
    }
  }

  function bindVendorQuotesSyncPanelOnce() {
    if (window.__dkVqSyncPanelBound) return;
    window.__dkVqSyncPanelBound = true;

    document.getElementById("vqSyncNowBtn")?.addEventListener("click", async () => {
      vqSyncSetMsg("同步中…");
      renderVendorQuotesSyncPanel();
      if (!window.DK?.pullVendorQuotesFromCloud) {
        vqSyncSetMsg("同步模組未載入");
        return;
      }
      const res = await window.DK.pullVendorQuotesFromCloud();
      renderVendorQuotes();
      renderVendorQuotesSyncPanel();
      if (res?.notEnabled) vqSyncSetMsg("雲端尚未啟用：請先執行 supabase-vendor-purchase-sync.sql");
      else if (window.DK?.vpCloudUserMessage?.(res)) vqSyncSetMsg(window.DK.vpCloudUserMessage(res));
      else if (res?.emptyCloud) vqSyncSetMsg("雲端為空，已保留本機資料（未覆蓋）");
      else if (res?.ok) vqSyncSetMsg("已從雲端合併完成");
      else vqSyncSetMsg("同步失敗，本機資料已保留");
    });

    document.getElementById("vqSyncPullBtn")?.addEventListener("click", async () => {
      document.getElementById("vqSyncNowBtn")?.click();
    });

    document.getElementById("vqSyncUploadBtn")?.addEventListener("click", async () => {
      if (!window.DK?.previewVendorQuotesUpload || !window.DK?.uploadLocalVendorQuotesToCloud) {
        vqSyncSetMsg("同步模組未載入");
        return;
      }
      vqSyncSetMsg("正在計算上傳預覽…");
      const preview = await window.DK.previewVendorQuotesUpload();
      if (!preview?.ok) {
        const authMsg = window.DK?.vpCloudUserMessage?.(preview);
        vqSyncSetMsg(preview?.notEnabled ? "雲端尚未啟用，無法上傳" : (authMsg || ("預覽失敗：" + (preview?.error || ""))));
        renderVendorQuotesSyncPanel();
        return;
      }
      const ok = confirm(
        "將本機廠商報價同步到雲端？\n\n" +
          `本機筆數（未刪除）：${preview.localCount}\n` +
          `雲端筆數（未刪除）：${preview.cloudCount}\n` +
          `預計新增：${preview.toInsert}\n` +
          `預計更新：${preview.toUpdate}\n\n` +
          "將依 id upsert，不會刪除雲端其他資料。\n" +
          "僅管理員可寫入雲端。",
      );
      if (!ok) {
        vqSyncSetMsg("已取消上傳");
        return;
      }
      vqSyncSetMsg("上傳中…");
      const result = await window.DK.uploadLocalVendorQuotesToCloud();
      renderVendorQuotes();
      renderVendorQuotesSyncPanel();
      if (result?.ok) {
        vqSyncSetMsg(`上傳完成：成功 ${result.success} 筆` + (result.failed ? `，失敗 ${result.failed}` : ""));
      } else {
        vqSyncSetMsg(
          (result?.notEnabled ? "雲端尚未啟用。" : (window.DK?.vpCloudUserMessage?.(result) ? window.DK.vpCloudUserMessage(result) + "。" : "上傳失敗。")) +
            `成功 ${result?.success || 0}／失敗 ${result?.failed || 0}` +
            (result?.error && !window.DK?.vpCloudUserMessage?.(result) ? "：" + result.error : "") +
            "。本機資料已保留。",
        );
      }
    });

    if (!window.__dkVendorQuotesUpdatedBound) {
      window.__dkVendorQuotesUpdatedBound = true;
      window.addEventListener("dk:vendor-quotes-updated", (ev) => {
        // 只重新渲染，不因 cloud 事件再上傳（避免循環）
        try {
          renderVendorQuotes();
          renderVendorQuotesSyncPanel();
        } catch (_) {}
      });
    }
  }

  // ===== 客戶紀錄（Supabase 主檔；localStorage 僅作畫面快取）=====
  function crNowISODate() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }

  function crSafeNum(v) {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  function crNormalize(rec) {
    const r = rec && typeof rec === "object" ? rec : {};
    return {
      id: String(r.id || ("cr_" + Date.now() + "_" + Math.random().toString(16).slice(2))),
      date: String(r.date || ""),
      name: String(r.name || ""),
      phone: String(r.phone || ""),
      line: String(r.line || ""),
      source: String(r.source || "其他"),
      type: String(r.type || "其他"),
      budget: crSafeNum(r.budget),
      use: String(r.use || ""),
      status: String(r.status || "未回覆"),
      dealAmount: crSafeNum(r.dealAmount),
      grossProfit: crSafeNum(r.grossProfit),
      questions: String(r.questions || ""),
      lostReason: String(r.lostReason || ""),
      note: String(r.note || ""),
    };
  }

  function loadCustomerRecords() {
    const raw = safeParse(localStorage.getItem(CUSTOMER_RECORDS_KEY), null);
    const list = Array.isArray(raw) ? raw : [];
    return list.map(crNormalize);
  }

  function saveCustomerRecords(list) {
    const safe = Array.isArray(list) ? list.map(crNormalize) : [];
    localStorage.setItem(CUSTOMER_RECORDS_KEY, JSON.stringify(safe));
  }

  async function saveCustomerRecordToCloud(record) {
    if (typeof window.stage7UpsertCustomerRecord !== "function") return { ok: false, error: "客戶雲端功能尚未載入" };
    return window.stage7UpsertCustomerRecord(crNormalize(record));
  }

  async function syncCustomerRecordsFromCloud() {
    if (typeof window.stage7ListCustomerRecords !== "function" || typeof window.stage7UpsertCustomerRecord !== "function") return;
    const local = loadCustomerRecords();
    const first = await window.stage7ListCustomerRecords();
    if (!first?.ok) return;
    const cloud = Array.isArray(first.data?.records) ? first.data.records.map(crNormalize) : [];
    const cloudIds = new Set(cloud.map((r) => String(r.id)));
    const cloudPhones = new Set(cloud.map((r) => String(r.phone || "").replace(/\D/g, "")).filter(Boolean));
    for (const rec of local) {
      const phone = String(rec.phone || "").replace(/\D/g, "");
      if (cloudIds.has(String(rec.id)) || (phone && cloudPhones.has(phone))) continue;
      await window.stage7UpsertCustomerRecord(rec);
    }
    const refreshed = await window.stage7ListCustomerRecords();
    if (refreshed?.ok && Array.isArray(refreshed.data?.records)) {
      saveCustomerRecords(refreshed.data.records);
      renderCustomerRecordsPage();
    }
  }

  function crEsc(s) {
    // 使用既有 escapeHtml（shared.js 全域）避免插入 HTML
    if (typeof escapeHtml === "function") return escapeHtml(String(s ?? ""));
    return v2Esc(String(s ?? ""));
  }

  function crEscNl(s) {
    return crEsc(s).replaceAll("\n", "<br>");
  }

  function crWeekStart(d) {
    const x = new Date(d);
    x.setHours(0, 0, 0, 0);
    const day = x.getDay(); // 0 Sun ... 6 Sat
    const diff = (day + 6) % 7; // Mon=0
    x.setDate(x.getDate() - diff);
    return x;
  }

  function crParseDate(dateStr) {
    const s = String(dateStr || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const d = new Date(s + "T00:00:00");
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function crTopCounts(texts, topN) {
    const map = new Map();
    for (const t of texts) {
      const parts = String(t || "")
        .split(/\n|、|，|,|;|；|\||\/|／/)
        .map((x) => x.trim())
        .filter(Boolean);
      for (const p of parts) {
        map.set(p, (map.get(p) || 0) + 1);
      }
    }
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, topN);
  }

  function renderCustomerDashboard(records) {
    const cardsEl = document.getElementById("customerStatsCards");
    const srcEl = document.getElementById("customerSourceRank");
    const winSrcEl = document.getElementById("customerWinSourceRank");
    const qEl = document.getElementById("customerQuestionTop");
    const lostEl = document.getElementById("customerLostTop");
    if (!cardsEl || !srcEl || !winSrcEl || !qEl || !lostEl) return;

    const today = new Date();
    const start = crWeekStart(today);
    const weekRecs = records.filter((r) => {
      const d = crParseDate(r.date);
      return d && d >= start && d <= today;
    });

    const inquiries = weekRecs.length;
    const wins = weekRecs.filter((r) => r.status === "成交").length;
    const rate = inquiries > 0 ? (wins / inquiries) : 0;
    const sumDeal = weekRecs.reduce((acc, r) => acc + (Number(r.dealAmount) || 0), 0);
    const sumProfit = weekRecs.reduce((acc, r) => acc + (Number(r.grossProfit) || 0), 0);

    const fmt = (n) => Number(n || 0).toLocaleString("zh-TW");
    const pct = (n) => (Number.isFinite(n) ? (n * 100).toFixed(1) : "0.0") + "%";
    const profitCls = (n) => {
      const v = Number(n);
      if (!Number.isFinite(v) || v === 0) return "neutral-number";
      return v > 0 ? "positive-number" : "negative-number";
    };
    const profitSurface = Number(sumProfit) > 0 ? "surface-success" : (Number(sumProfit) < 0 ? "surface-danger" : "surface-neutral");
    const kpi = (title, value, valueClass, surface, icon) =>
      `<div class="kpi-card ${surface || "surface-neutral"}"><span class="kpi-icon" aria-hidden="true">${icon || "•"}</span><div class="kpi-label">${crEsc(title)}</div><div class="kpi-value ${valueClass || "neutral-number"}">${crEsc(value)}</div></div>`;

    cardsEl.innerHTML = [
      kpi("本週詢問數", String(inquiries), "neutral-number", "surface-info", "👥"),
      kpi("本週成交數", String(wins), "neutral-number", "surface-success", "✅"),
      kpi("本週成交率", pct(rate), "neutral-number", "surface-neutral", "📊"),
      kpi("本週預估成交金額", "NT$ " + fmt(sumDeal), "neutral-number", "surface-info", "💵"),
      kpi("本週預估毛利", "NT$ " + fmt(sumProfit), profitCls(sumProfit), profitSurface, "💜"),
    ].join("");

    const bySource = new Map();
    for (const r of weekRecs) bySource.set(r.source, (bySource.get(r.source) || 0) + 1);
    const srcRank = Array.from(bySource.entries()).sort((a, b) => b[1] - a[1]);

    const byWinSource = new Map();
    for (const r of weekRecs) {
      if (r.status !== "成交") continue;
      byWinSource.set(r.source, (byWinSource.get(r.source) || 0) + 1);
    }
    const winRank = Array.from(byWinSource.entries()).sort((a, b) => b[1] - a[1]);

    const renderRank = (pairs) => {
      if (!pairs.length) return `<div class="muted">無資料</div>`;
      return `<ol style="margin:6px 0 0 18px">${pairs
        .map(([k, v]) => `<li>${crEsc(k)} <span class="muted">(${crEsc(String(v))})</span></li>`)
        .join("")}</ol>`;
    };

    srcEl.innerHTML = renderRank(srcRank);
    winSrcEl.innerHTML = renderRank(winRank);

    const qTop = crTopCounts(weekRecs.map((r) => r.questions), 5);
    const lostTop = crTopCounts(weekRecs.map((r) => r.lostReason), 5);
    qEl.innerHTML = renderRank(qTop);
    lostEl.innerHTML = renderRank(lostTop);
  }

  function renderCustomerList(records) {
    const tbody = document.getElementById("customerRecordsTbody");
    if (!tbody) return;
    if (!records.length) {
      tbody.innerHTML = `<tr><td class="muted" colspan="12">尚無紀錄</td></tr>`;
      return;
    }
    const statusBadgeClass = (s) => {
      const v = String(s || "").trim();
      if (v === "成交") return "status-badge status-success";
      if (v === "流失") return "status-badge status-danger";
      if (v === "已報價" || v === "洽談中") return "status-badge status-info";
      if (v === "未回覆") return "status-badge status-warning";
      return "status-badge status-muted";
    };
    const profitCls = (n) => {
      const v = Number(n);
      if (n == null || n === "" || !Number.isFinite(v) || v === 0) return "neutral-number";
      return v > 0 ? "positive-number" : "negative-number";
    };
    const fmt = (n) => (n == null || n === "" ? "" : Number(n).toLocaleString("zh-TW"));
    const rows = records
      .slice()
      .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
      .map((r) => {
        const initial = String(r.name || "?").trim().charAt(0) || "?";
        const profitBadgeCls = profitCls(r.grossProfit);
        const profitBadge =
          profitBadgeCls === "positive-number" ? "status-badge status-success" :
          profitBadgeCls === "negative-number" ? "status-badge status-danger" :
          "status-badge status-muted";
        return `<tr data-id="${crEsc(r.id)}">
          <td class="nowrap table-secondary">${crEsc((r.date || "").slice(0, 10))}</td>
          <td class="table-primary"><div class="customer-name-cell"><span class="avatar-circle" aria-hidden="true">${crEsc(initial)}</span><span>${crEsc(r.name)}</span></div></td>
          <td><span class="status-badge status-info">${crEsc(r.source)}</span></td>
          <td class="table-secondary">${crEsc(r.type)}</td>
          <td><span class="${statusBadgeClass(r.status)}">${crEsc(r.status)}</span></td>
          <td class="table-number nowrap neutral-number">${crEsc(fmt(r.dealAmount))}</td>
          <td class="table-number nowrap" data-admin-only><span class="${profitBadge}">${crEsc(fmt(r.grossProfit) || "0")}</span></td>
          <td class="table-secondary">${crEsc(r.use)}</td>
          <td class="table-secondary">${crEscNl(r.questions)}</td>
          <td class="table-secondary">${crEsc(r.lostReason)}</td>
          <td class="table-secondary">${crEscNl(r.note)}</td>
          <td class="table-actions">
            <button type="button" class="btn btn-ghost btn-sm secondary-action btn-cr-create-order" data-id="${crEsc(r.id)}">建立訂單</button>
            <button type="button" class="btn btn-ghost btn-sm danger-action btn-cr-del" data-id="${crEsc(r.id)}" data-admin-only>刪除</button>
          </td>
        </tr>`;
      });
    tbody.innerHTML = rows.join("");
  }

  function renderCustomerTodayTodo(records) {
    const tbody = document.getElementById("customerTodayTodoTbody");
    const emptyEl = document.getElementById("customerTodayTodoEmpty");
    const countEl = document.getElementById("customerTodayTodoCount");
    if (!tbody || !emptyEl) return;

    const allowed = new Set(["未回覆", "洽談中", "已報價"]);
    const statusOrder = { "已報價": 0, "洽談中": 1, "未回覆": 2 };
    const statusBadgeClass = (s) => {
      const v = String(s || "").trim();
      if (v === "已報價" || v === "洽談中") return "status-badge status-info";
      if (v === "未回覆") return "status-badge status-warning";
      return "status-badge status-muted";
    };
    const fmt = (n) => (n == null || n === "" ? "" : Number(n).toLocaleString("zh-TW"));

    const list = (Array.isArray(records) ? records : [])
      .filter((r) => allowed.has(String(r.status || "").trim()))
      .slice()
      .sort((a, b) => {
        const ao = statusOrder[String(a.status || "").trim()] ?? 9;
        const bo = statusOrder[String(b.status || "").trim()] ?? 9;
        if (ao !== bo) return ao - bo;
        return String(b.date || "").localeCompare(String(a.date || ""));
      });

    if (countEl) {
      countEl.textContent = list.length + " 項";
      countEl.className = list.length ? "status-badge status-warning" : "status-badge status-muted";
    }

    if (list.length === 0) {
      tbody.innerHTML = "";
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;
    tbody.innerHTML = list
      .map((r) => {
        return `<tr>
          <td class="table-primary">${crEsc(r.name)}</td>
          <td class="table-secondary">${crEsc(r.source)}</td>
          <td class="table-secondary">${crEsc(r.type)}</td>
          <td class="table-number nowrap neutral-number">${crEsc(fmt(r.dealAmount))}</td>
          <td class="table-secondary">${crEsc(r.use)}</td>
          <td class="table-secondary">${crEscNl(r.questions)}</td>
          <td><span class="${statusBadgeClass(r.status)}">${crEsc(r.status)}</span></td>
          <td class="table-actions">
            <button type="button" class="btn btn-ghost btn-sm secondary-action btn-cr-create-order" data-id="${crEsc(r.id)}">建立訂單</button>
          </td>
        </tr>`;
      })
      .join("");
  }

  function renderCustomerRecordsPage() {
    const list = loadCustomerRecords();
    renderCustomerDashboard(list);
    renderCustomerTodayTodo(list);
    renderCustomerList(list);
  }

  function crShowMsg(text) {
    const el = document.getElementById("customerMsg");
    if (!el) return;
    if (!text) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = text;
  }

  async function addCustomerRecordFromForm() {
    const dateEl = document.getElementById("crDate");
    const nameEl = document.getElementById("crName");
    const phoneEl = document.getElementById("crPhone");
    const lineEl = document.getElementById("crLine");
    const sourceEl = document.getElementById("crSource");
    const typeEl = document.getElementById("crType");
    const budgetEl = document.getElementById("crBudget");
    const useEl = document.getElementById("crUse");
    const statusEl = document.getElementById("crStatus");
    const dealEl = document.getElementById("crDealAmount");
    const gpEl = document.getElementById("crGrossProfit");
    const qEl = document.getElementById("crQuestions");
    const lostEl = document.getElementById("crLostReason");
    const noteEl = document.getElementById("crNote");

    const rec = crNormalize({
      date: String(dateEl?.value || "").trim(),
      name: String(nameEl?.value || "").trim(),
      phone: String(phoneEl?.value || "").trim(),
      line: String(lineEl?.value || "").trim(),
      source: String(sourceEl?.value || "其他"),
      type: String(typeEl?.value || "其他"),
      budget: crSafeNum(budgetEl?.value),
      use: String(useEl?.value || "").trim(),
      status: String(statusEl?.value || "未回覆"),
      dealAmount: crSafeNum(dealEl?.value),
      grossProfit: crSafeNum(gpEl?.value),
      questions: String(qEl?.value || "").trim(),
      lostReason: String(lostEl?.value || "").trim(),
      note: String(noteEl?.value || "").trim(),
    });

    if (!rec.date) return crShowMsg("請選日期");
    if (!rec.name) return crShowMsg("請填客戶名稱 / 暱稱");

    const cloudRes = await saveCustomerRecordToCloud(rec);
    if (!cloudRes?.ok) return crShowMsg("客戶資料雲端儲存失敗：" + String(cloudRes?.error || "未知錯誤"));
    const saved = crNormalize(cloudRes.data?.record || rec);
    const list = loadCustomerRecords().filter((x) => String(x.id) !== String(saved.id));
    list.push(saved);
    saveCustomerRecords(list);
    crShowMsg("已新增");
    renderCustomerRecordsPage();
    // 新增成功後自動收合表單
    try {
      const formCard = document.getElementById("customerFormCard");
      if (formCard) formCard.hidden = true;
    } catch (_) {}

    // 清空部分欄位（保留來源/類型/狀態讓你連續輸入更快）
    if (nameEl) nameEl.value = "";
    if (phoneEl) phoneEl.value = "";
    if (lineEl) lineEl.value = "";
    if (budgetEl) budgetEl.value = "";
    if (useEl) useEl.value = "";
    if (dealEl) dealEl.value = "";
    if (gpEl) gpEl.value = "";
    if (qEl) qEl.value = "";
    if (lostEl) lostEl.value = "";
    if (noteEl) noteEl.value = "";
    setTimeout(() => crShowMsg(""), 2500);
  }

  async function deleteCustomerRecordById(id) {
    if (!requirePerm("deleteCustomer")) return;
    const target = String(id || "");
    if (!target) return;
    if (typeof window.stage7DeleteCustomerRecord !== "function") return crShowMsg("客戶雲端刪除功能尚未載入");
    const cloudRes = await window.stage7DeleteCustomerRecord(target);
    if (!cloudRes?.ok) return crShowMsg("刪除失敗：" + String(cloudRes?.error || "未知錯誤"));
    const list = loadCustomerRecords();
    const next = list.filter((x) => String(x.id) !== target);
    saveCustomerRecords(next);
    renderCustomerRecordsPage();
  }

  function createOrderFromCustomerRecord(id) {
    const target = String(id || "");
    if (!target) return;
    const list = loadCustomerRecords();
    const rec = list.find((x) => String(x.id) === target);
    if (!rec) return;

    const parts = [];
    if (rec.use) parts.push("用途：" + rec.use);
    if (rec.questions) parts.push("客人問題：\n" + rec.questions);
    if (rec.note) parts.push("備註：\n" + rec.note);
    const note = parts.join("\n\n").trim();

    const payload = {
      customerId: String(rec.id || ""),
      name: String(rec.name || ""),
      amount: Number(rec.dealAmount) || 0,
      note: note,
    };

    try {
      sessionStorage.setItem(CREATE_ORDER_FROM_CUSTOMER_KEY, JSON.stringify(payload));
    } catch (_) {
      // 若 sessionStorage 寫入失敗，不做任何副作用
      return;
    }

    // 切到「庫存＋記帳」並開啟「訂單」子分頁與新增訂單 UI
    switchTab("inv");
    setTimeout(() => {
      try {
        const tabBtn = document.querySelector('.v2-tab[data-v2="orders"]');
        if (tabBtn) tabBtn.click();
      } catch (_) {}
      setTimeout(() => {
        try {
          const btn = document.getElementById("btnNewOrder");
          if (btn) btn.click();
        } catch (_) {}
      }, 0);
    }, 0);
  }

  (function initCustomerRecords() {
    const root = document.getElementById("customer-section");
    if (!root) return;
    const dateEl = document.getElementById("crDate");
    if (dateEl && !dateEl.value) dateEl.value = crNowISODate();
    const formCard = document.getElementById("customerFormCard");
    const toggleBtn = document.getElementById("customerFormToggleBtn");
    const cancelBtn = document.getElementById("crCancelBtn");
    function setFormOpen(open) {
      if (!formCard) return;
      formCard.hidden = !open;
      if (open) {
        try { formCard.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (_) {}
      }
    }
    toggleBtn?.addEventListener("click", () => setFormOpen(formCard ? formCard.hidden : true));
    cancelBtn?.addEventListener("click", () => setFormOpen(false));
    document.getElementById("crAddBtn")?.addEventListener("click", addCustomerRecordFromForm);
    root.addEventListener("click", (e) => {
      const createBtn = e.target && e.target.closest ? e.target.closest(".btn-cr-create-order") : null;
      if (createBtn) {
        const id = createBtn.getAttribute("data-id") || "";
        createOrderFromCustomerRecord(id);
        return;
      }
      const delBtn = e.target && e.target.closest ? e.target.closest(".btn-cr-del") : null;
      if (!delBtn) return;
      const id = delBtn.getAttribute("data-id") || "";
      if (confirm("確定刪除此筆客戶紀錄？")) deleteCustomerRecordById(id);
    });
    // 初始化一次（避免空白頁）
    renderCustomerRecordsPage();
    syncCustomerRecordsFromCloud().catch(() => {});
  })();

  function updateCatImage(cat, dataUrl) {
    if (!requirePerm("frontend")) return;
    const cfg = window.DK?.getConfig?.() || {};
    const fe = cfg.frontend || {};
    const catImages = { ...(fe.catImages || {}), [cat]: dataUrl || undefined };
    if (!dataUrl) delete catImages[cat];
    const next = { ...cfg, frontend: { ...fe, catImages } };
    window.DK?.saveConfig?.(next);
    loadFrontendForm();
  }

  function renderCatPreview(cat, dataUrl) {
    const id = "feCatPreview" + cat.replace(/-([a-z])/g, (_, c) => c.toUpperCase()).replace(/^([a-z])/, (_, c) => c.toUpperCase());
    const el = document.getElementById(id);
    if (!el) return;
    el.innerHTML = "";
    el.className = "cat-image-preview";
    if (dataUrl) {
      const img = document.createElement("img");
      img.src = dataUrl;
      img.alt = "";
      img.style.cssText = "width:100%;height:100%;object-fit:cover;display:block;";
      el.appendChild(img);
    } else {
      el.textContent = "未設定";
      el.className = "cat-image-preview muted";
    }
  }

  ["office", "game-entry", "game-mid", "work", "peripherals"].forEach((cat) => {
    const input = document.getElementById("feCatFile" + cat.replace(/-([a-z])/g, (_, c) => c.toUpperCase()).replace(/^([a-z])/, (_, c) => c.toUpperCase()));
    const clearBtn = document.querySelector(".cat-image-clear[data-cat=\"" + cat + "\"]");
    input?.addEventListener("change", async (e) => {
      const file = e.target?.files?.[0];
      e.target.value = "";
      if (!file || !file.type.startsWith("image/")) return;
      try {
        const url = await fileToCompressedDataUrl(file, { maxW: 800, maxH: 1200, quality: 0.8 });
        updateCatImage(cat, url);
      } catch (err) {
        alert("圖片處理失敗：" + (err?.message || String(err)));
      }
    });
    clearBtn?.addEventListener("click", () => {
      updateCatImage(cat, null);
    });
  });

  // ---- 首頁第二區分類卡片：從 DOM 收集 homeEntries ----
  function collectHomeEntriesFromDom(listEl) {
    const container = listEl || document.getElementById("feHomeEntriesList");
    if (!container) return [];

    const rows = Array.from(container.querySelectorAll(".home-entry-row"));
    const out = [];

    rows.forEach((row) => {
      const id = row.dataset.entryId || "";
      const titleInput = row.querySelector(".entry-title");
      const subtitleInput = row.querySelector(".entry-subtitle");
      const linkInput = row.querySelector(".entry-link");
      const imageInput = row.querySelector(".entry-image-url");
      const themeInput = row.querySelector(".entry-theme");

      let title = (titleInput?.value || "").trim();
      const subtitle = (subtitleInput?.value || "").trim();
      const link = (linkInput?.value || "").trim();
      const image = (imageInput?.value || "").trim();
      const theme = (themeInput?.value || "").trim();

      if (!title && !subtitle && !link && !image) {
        title = "未命名分類";
      }

      out.push({ id, title, subtitle, link, image, theme });
    });

    return out;
  }

  function renderHomeEntriesAdmin(listEl, entries) {
    if (!listEl) return;

    const safe = Array.isArray(entries) ? entries : [];
    listEl.innerHTML = "";

    safe.forEach((entry, index) => {
      const id = entry?.id || ("home_" + Date.now() + "_" + Math.floor(Math.random() * 1000));
      if (entry && !entry.id) entry.id = id;
      const row = document.createElement("div");
      row.className = "home-entry-row home-entry-card";
      row.dataset.entryId = id;
      row.setAttribute("draggable", "true");

      const n = index + 1;
      row.innerHTML = `
        <div class="home-entry-card-head"><span class="home-entry-drag-hint" title="拖曳排序">⋮⋮</span> 第 ${n} 張</div>
        <input class="entry-title" type="text" placeholder="標題" />
        <input class="entry-subtitle" type="text" placeholder="說明" />
        <input class="entry-link" type="url" placeholder="連結（例如 ./machine.html）" />
        <select class="entry-theme">
          <option value="">預設</option>
          <option value="dark">深色</option>
          <option value="light">淺色</option>
          <option value="blue">藍色</option>
        </select>
        <div class="entry-image-preview-wrap">
          <div class="entry-image-preview">尚未設定圖片</div>
        </div>
        <input class="entry-image-url" type="url" placeholder="圖片網址" />
        <label class="btn btn-ghost btn-sm" style="margin:0">上傳圖片 <input type="file" class="entry-image-file" accept="image/*" style="display:none" /></label>
        <button type="button" class="entry-delete-btn btn btn-ghost btn-sm">刪除</button>
      `;

      const t = row.querySelector(".entry-title");
      const s = row.querySelector(".entry-subtitle");
      const l = row.querySelector(".entry-link");
      const img = row.querySelector(".entry-image-url");
      const theme = row.querySelector(".entry-theme");
      const preview = row.querySelector(".entry-image-preview");

      if (t) t.value = entry?.title || "";
      if (s) s.value = entry?.subtitle || "";
      if (l) l.value = entry?.link || "";
      if (img) img.value = entry?.image || "";
      if (theme) theme.value = entry?.theme || "";

      if (preview && entry?.image) {
        preview.innerHTML = "";
        const imgEl = document.createElement("img");
        imgEl.src = entry.image;
        imgEl.alt = "";
        imgEl.onerror = function () {
          preview.innerHTML = "";
          const msg = document.createElement("span");
          msg.textContent = "預覽失敗";
          msg.className = "muted small";
          preview.appendChild(msg);
        };
        preview.appendChild(imgEl);
      } else if (preview && !preview.querySelector("img")) {
        preview.textContent = "尚未設定圖片";
      }

      listEl.appendChild(row);
    });
  }

  // 首頁第二區分類卡片：拖曳排序（原生 drag & drop，交換 DOM 順序）
  if (!window.__dkHomeEntriesDnDBound) {
    window.__dkHomeEntriesDnDBound = true;
    let __draggingHomeEntryRow = null;

    document.addEventListener("dragstart", function (e) {
      const row = e.target && e.target.closest ? e.target.closest(".home-entry-row") : null;
      if (!row) return;
      __draggingHomeEntryRow = row;
      try {
        e.dataTransfer.effectAllowed = "move";
        // 某些瀏覽器需要 setData 才會觸發 drop
        e.dataTransfer.setData("text/plain", "home-entry-row");
      } catch (_) {}
    });

    document.addEventListener("dragover", function (e) {
      const row = e.target && e.target.closest ? e.target.closest(".home-entry-row") : null;
      if (!row) return;
      if (!__draggingHomeEntryRow) return;
      // 允許 drop
      e.preventDefault();
      try {
        e.dataTransfer.dropEffect = "move";
      } catch (_) {}
    });

    document.addEventListener("drop", function (e) {
      const targetRow = e.target && e.target.closest ? e.target.closest(".home-entry-row") : null;
      if (!targetRow) return;
      if (!__draggingHomeEntryRow) return;
      e.preventDefault();

      const from = __draggingHomeEntryRow;
      const to = targetRow;
      if (from === to) return;
      const parent = from.parentElement;
      if (!parent || parent !== to.parentElement) return;

      // 交換 DOM 順序（swap）
      const fromNext = from.nextSibling;
      const toNext = to.nextSibling;

      parent.insertBefore(from, toNext);
      parent.insertBefore(to, fromNext);

      __draggingHomeEntryRow = null;
    });

    document.addEventListener("dragend", function () {
      __draggingHomeEntryRow = null;
    });
  }

  // `.entry-delete-btn` 刪除：事件委派（避免動態 row 沒綁到）
  if (!window.__dkHomeEntriesDeleteDelegated) {
    window.__dkHomeEntriesDeleteDelegated = true;
    document.addEventListener("click", function (e) {
      const btn = e.target && e.target.closest ? e.target.closest(".entry-delete-btn") : null;
      if (!btn) return;
      const row = btn.closest ? btn.closest(".home-entry-row") : null;
      if (row) row.remove();
    });
  }

  // 首頁第二區分類卡片圖片：圖片上傳 → Supabase Storage（site-assets/home/）→ 回寫 image URL
  (function initHomeEntryImageUploads() {
    if (window.__dkHomeEntryImageUploadBound) return;
    window.__dkHomeEntryImageUploadBound = true;
    if (!window.DK?.uploadSiteAssetToSupabaseStorage) return;

    document.addEventListener("change", async function (e) {
      const target = e.target;
      if (!target || !(target instanceof HTMLInputElement)) return;
      if (!target.classList.contains("entry-image-file")) return;
      if (target.type !== "file") return;

      const fileInput = target;
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = "";
      if (!file || !file.type || !file.type.startsWith("image/")) return;

      let row = fileInput.closest(".home-entry-row");
      if (!row) {
        row = fileInput.closest(".home-entry") || fileInput.closest("tr") || fileInput.parentElement;
      }
      if (!row) return;

      const urlInput = row.querySelector(".entry-image-url");
      const preview = row.querySelector(".entry-image-preview");

      const now = new Date();
      const ts = now.toISOString().replace(/[:.]/g, "-");
      const rand = Math.random().toString(16).slice(2);
      const path = `home/${ts}-${rand}.webp`;

      try {
        const result = await window.DK.uploadSiteAssetToSupabaseStorage(file, path, {
          compress: true,
          maxWidth: 1200,
          mimeType: "image/webp",
          quality: 0.82,
        });
        const url = storagePublicUrlFromUpload(result);
        if (!url) {
          alert(inventoryCloudFailMsg(result, "分類圖片上傳失敗，請稍後再試。"));
          return;
        }

        if (urlInput) {
          urlInput.value = url;
          urlInput.dispatchEvent(new Event("input", { bubbles: true }));
          urlInput.dispatchEvent(new Event("change", { bubbles: true }));
          console.log("[homeEntries] image uploaded");
        }

        if (preview) {
          preview.innerHTML = "";
          const img = document.createElement("img");
          img.src = url;
          img.alt = "";
          img.style.cssText =
            "max-width:140px;max-height:80px;object-fit:contain;border-radius:8px;background:#f9fafb;";
          img.onerror = () => {
            preview.innerHTML = "";
            const msg = document.createElement("div");
            msg.textContent = "預覽失敗";
            msg.className = "muted small";
            preview.appendChild(msg);
          };
          preview.appendChild(img);
        }
      } catch (err) {
        console.warn("上傳分類圖片發生錯誤", err);
        alert(inventoryCloudFailMsg(err, "分類圖片上傳失敗，請稍後再試。"));
      }
    });
  })();

  // 首頁第二區分類卡片：刪除按鈕（動態 row 也支援）
  document.addEventListener("click", function (e) {
    const btn = e.target.closest ? e.target.closest(".entry-delete-btn") : null;
    if (!btn) return;
    const row = btn.closest(".home-entry-row");
    if (row) row.remove();
  });

  // 首頁第二區分類卡片：委派綁定新增按鈕（確保晚載入 DOM 也可運作）
  document.addEventListener("click", function (e) {
    const addBtn = e.target.closest ? e.target.closest("#addHomeEntryBtn") : null;
    if (!addBtn) return;

    e.preventDefault();
    e.stopPropagation();

    const listEl = document.getElementById("feHomeEntriesList");
    console.log("[homeEntries] delegated add click", { listEl, addBtn });

    if (!listEl) {
      console.error("[homeEntries] #feHomeEntriesList not found");
      return;
    }

    let current = [];
    try {
      current =
        typeof collectHomeEntriesFromDom === "function"
          ? collectHomeEntriesFromDom(listEl)
          : [];
    } catch (err) {
      console.error("[homeEntries] collectHomeEntriesFromDom failed:", err);
      current = [];
    }

    current.push({
      title: "",
      subtitle: "",
      image: "",
      link: "",
    });

    try {
      renderHomeEntriesAdmin(listEl, current);
      console.log("[homeEntries] row added", current);
    } catch (err) {
      console.error("[homeEntries] renderHomeEntriesAdmin failed:", err);
    }
  });

  // 首頁第二區分類卡片：初始化新增按鈕（DOM ready 後執行）
  document.addEventListener("DOMContentLoaded", function () {
    try {
      initHomeEntriesAdmin();
    } catch (err) {
      console.error("[homeEntries] init failed:", err);
    }
  });

  // 前台管理：可折疊區塊（只動 UI，不影響資料讀寫/上傳/排序）
  // 用事件委派避免 DOM 時機問題
  document.addEventListener("click", function (e) {
    const expandAllBtn = e.target?.closest ? e.target.closest("#frontendExpandAllBtn") : null;
    const collapseAllBtn = e.target?.closest ? e.target.closest("#frontendCollapseAllBtn") : null;
    if (expandAllBtn || collapseAllBtn) {
      e.preventDefault();

      const root = document.getElementById("tab-frontend");
      if (!root) return;
      const items = root.querySelectorAll(".admin-collapsible");
      const nextOpen = !!expandAllBtn;
      items.forEach((wrap) => {
        wrap.classList.toggle("is-open", nextOpen);
        const btn = wrap.querySelector(".admin-collapsible-toggle");
        if (btn) btn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
      });
      return;
    }

    const btn = e.target?.closest ? e.target.closest(".admin-collapsible-toggle") : null;
    if (!btn) return;
    const wrap = btn.closest ? btn.closest(".admin-collapsible") : null;
    if (!wrap) return;
    e.preventDefault();

    const nextOpen = !wrap.classList.contains("is-open");
    if (nextOpen) {
      const root = document.getElementById("tab-frontend");
      if (root) {
        root.querySelectorAll(".admin-collapsible.is-open").forEach((other) => {
          if (other === wrap) return;
          other.classList.remove("is-open");
          const ob = other.querySelector(".admin-collapsible-toggle");
          if (ob) ob.setAttribute("aria-expanded", "false");
        });
      }
    }
    wrap.classList.toggle("is-open", nextOpen);
    btn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
  });

  function initHomeEntriesAdmin() {
    console.log("[homeEntries] init start");

    const listEl = document.getElementById("feHomeEntriesList");
    const addBtn = document.getElementById("addHomeEntryBtn");

    console.log("[homeEntries] listEl =", listEl);
    console.log("[homeEntries] addBtn =", addBtn);

    if (!listEl || !addBtn) {
      console.error("home entries DOM missing");
    }
  }

  // 首頁 Banner 管理：render / add / remove / move
  function renderHomeBanners(listEl, banners) {
    listEl.innerHTML = "";
    const safeList = Array.isArray(banners) ? banners : [];
    safeList.forEach((b, index) => {
      const row = document.createElement("div");
      row.className = "banner-row";
      row.dataset.index = String(index);

      row.innerHTML = `
        <div class="banner-preview-wrap">
          <div class="banner-preview muted small">預覽</div>
          <select class="banner-preview-mode" aria-label="取景預覽比例"><option value="mobile">手機取景</option><option value="desktop">電腦取景</option></select>
          <p class="muted small">拖曳圖片調整顯示範圍，或修改下方 X／Y。手機與電腦共用焦點；預覽比例為示意，實際範圍隨螢幕尺寸改變。調整後請儲存網站設定。</p>
        </div>
        <div class="banner-fields">
          <input type="url" class="banner-image" placeholder="圖片網址（必填）" />
          <input type="url" class="banner-link" placeholder="點擊連結（選填）" />
          <label class="banner-focus-label">圖片焦點 X（左右，0=左，50=中，100=右）</label>
          <input type="number" class="banner-focus-x" placeholder="0–100" min="0" max="100" step="1" />
          <label class="banner-focus-label">圖片焦點 Y（上下，0=上，50=中，100=下）</label>
          <input type="number" class="banner-focus-y" placeholder="0–100" min="0" max="100" step="1" />
          <input type="file" class="banner-file" accept="image/*" />
        </div>
        <div class="banner-actions">
          <button type="button" class="btn btn-ghost btn-sm banner-move-up">↑</button>
          <button type="button" class="btn btn-ghost btn-sm banner-move-down">↓</button>
          <button type="button" class="btn btn-ghost btn-sm banner-remove">刪除</button>
        </div>
      `;

      const imgInput = row.querySelector(".banner-image");
      const linkInput = row.querySelector(".banner-link");
      const fxInput = row.querySelector(".banner-focus-x");
      const fyInput = row.querySelector(".banner-focus-y");
      const fileInput = row.querySelector(".banner-file");
      const previewWrap = row.querySelector(".banner-preview");

      if (imgInput) imgInput.value = (b && b.image) ? b.image : "";
      if (linkInput) linkInput.value = (b && b.link) ? b.link : "";
      if (fxInput) fxInput.value = (b && Number.isFinite(Number(b.focusX))) ? String(Number(b.focusX)) : "50";
      if (fyInput) fyInput.value = (b && Number.isFinite(Number(b.focusY))) ? String(Number(b.focusY)) : "50";

      const previewMode = row.querySelector(".banner-preview-mode");
      let previewImage = null;
      let drag = null;
      const focusValue = (input) => Math.max(0, Math.min(100, Number.isFinite(Number(input?.value)) ? Number(input.value) : 50));
      function applyPreviewFocus() {
        if (previewImage) previewImage.style.objectPosition = focusValue(fxInput) + "% " + focusValue(fyInput) + "%";
        safeList[index] = Object.assign({}, safeList[index], {
          image: (imgInput?.value || "").trim(),
          link: (linkInput?.value || "").trim(),
          focusX: focusValue(fxInput),
          focusY: focusValue(fyInput),
        });
      }
      function updatePreview() {
        if (!previewWrap) return;
        const url = (imgInput?.value || "").trim();
        previewWrap.innerHTML = "";
        previewImage = null;
        previewWrap.style.cssText = "width:100%;max-width:360px;aspect-ratio:" + (previewMode?.value === "desktop" ? "16/7" : "4/5") + ";overflow:hidden;position:relative;touch-action:none;border-radius:8px;background:#222;cursor:grab;";
        if (!url) {
          previewWrap.textContent = "尚未設定圖片";
          applyPreviewFocus();
          return;
        }
        const img = document.createElement("img");
        img.src = url;
        img.alt = "拖曳調整首頁圖片取景";
        img.draggable = false;
        img.style.cssText = "width:100%;height:100%;max-width:none;max-height:none;display:block;object-fit:cover;user-select:none;";
        img.onerror = () => {
          if (previewImage !== img) return;
          previewWrap.textContent = "預覽失敗";
          previewImage = null;
        };
        previewImage = img;
        previewWrap.appendChild(img);
        applyPreviewFocus();
      }
      previewWrap?.addEventListener("pointerdown", (event) => {
        if (!previewImage?.naturalWidth || (event.pointerType === "mouse" && event.button !== 0)) return;
        const rect = previewWrap.getBoundingClientRect();
        const scale = Math.max(rect.width / previewImage.naturalWidth, rect.height / previewImage.naturalHeight);
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
          fx: focusValue(fxInput), fy: focusValue(fyInput),
          overflowX: previewImage.naturalWidth * scale - rect.width,
          overflowY: previewImage.naturalHeight * scale - rect.height };
        previewWrap.setPointerCapture(event.pointerId);
        event.preventDefault();
      });
      previewWrap?.addEventListener("pointermove", (event) => {
        if (!drag || drag.id !== event.pointerId) return;
        if (drag.overflowX > 0.5) fxInput.value = String(Math.round(Math.max(0, Math.min(100, drag.fx - (event.clientX - drag.x) / drag.overflowX * 100))));
        if (drag.overflowY > 0.5) fyInput.value = String(Math.round(Math.max(0, Math.min(100, drag.fy - (event.clientY - drag.y) / drag.overflowY * 100))));
        applyPreviewFocus();
      });
      const endDrag = () => { drag = null; };
      previewWrap?.addEventListener("pointerup", endDrag);
      previewWrap?.addEventListener("pointercancel", endDrag);
      previewWrap?.addEventListener("lostpointercapture", endDrag);
      fxInput?.addEventListener("input", applyPreviewFocus);
      fyInput?.addEventListener("input", applyPreviewFocus);
      linkInput?.addEventListener("input", applyPreviewFocus);
      imgInput?.addEventListener("input", updatePreview);
      previewMode?.addEventListener("change", updatePreview);
      updatePreview();

      // 檔案上傳 → 存到 Supabase Storage（site-assets/banner/…）→ 回寫 image 欄位
      fileInput?.addEventListener("change", async (e) => {
        const input = e.target;
        const file = input?.files?.[0];
        input.value = "";
        if (!file || !file.type.startsWith("image/")) return;
        if (!window.DK?.uploadSiteAssetToSupabaseStorage) {
          alert("環境尚未提供 Banner 圖片上傳功能（uploadSiteAssetToSupabaseStorage）。");
          return;
        }
        // 依檔名或 MIME type 推斷副檔名，避免一律變成 .jpg
        let ext = "";
        const name = typeof file.name === "string" ? file.name : "";
        const m = name.match(/\.([a-zA-Z0-9]+)$/);
        if (m && m[1]) {
          ext = "." + m[1].toLowerCase();
        } else if (file.type && typeof file.type === "string") {
          if (file.type === "image/png") ext = ".png";
          else if (file.type === "image/webp") ext = ".webp";
          else if (file.type === "image/jpeg") ext = ".jpg";
          else ext = ".jpg";
        } else {
          ext = ".jpg";
        }
        const now = new Date();
        const ts = now.toISOString().replace(/[:.]/g, "-");
        const rand = Math.random().toString(16).slice(2);
        const path = `banner/${ts}-${rand}${ext}`;
        const result = await window.DK.uploadSiteAssetToSupabaseStorage(file, path);
        const url = storagePublicUrlFromUpload(result);
        if (!url) {
          alert(inventoryCloudFailMsg(result, "Banner 圖片上傳失敗，請稍後再試。"));
          return;
        }
        if (imgInput) {
          imgInput.value = url;
          imgInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });

      // move / remove 事件會重新讀取 DOM 順序並重建列表
      row.querySelector(".banner-remove")?.addEventListener("click", () => {
        const next = safeList.slice(0, index).concat(safeList.slice(index + 1));
        renderHomeBanners(listEl, next);
      });

      row.querySelector(".banner-move-up")?.addEventListener("click", () => {
        if (index === 0) return;
        const next = safeList.slice();
        const tmp = next[index - 1];
        next[index - 1] = next[index];
        next[index] = tmp;
        renderHomeBanners(listEl, next);
      });

      row.querySelector(".banner-move-down")?.addEventListener("click", () => {
        if (index >= safeList.length - 1) return;
        const next = safeList.slice();
        const tmp = next[index + 1];
        next[index + 1] = next[index];
        next[index] = tmp;
        renderHomeBanners(listEl, next);
      });

      listEl.appendChild(row);
    });

    if (!safeList.length) {
      const empty = document.createElement("p");
      empty.className = "muted small";
      empty.textContent = "目前沒有設定任何 Banner，將使用預設首頁 Banner。";
      listEl.appendChild(empty);
    }
  }

  (function initHomeBannerAddBtn() {
    const addBtn = document.getElementById("feHomeBannerAddBtn");
    const listEl = document.getElementById("feHomeBannersList");
    if (!addBtn || !listEl) return;
    addBtn.addEventListener("click", () => {
      const cfg = window.DK?.getConfig?.() || {};
      const fe = cfg.frontend || {};
      const rows = Array.from(listEl.querySelectorAll(".banner-row"));
      const banners = rows.length ? rows.map((row) => ({
        image: row.querySelector(".banner-image")?.value || "",
        link: row.querySelector(".banner-link")?.value || "",
        focusX: Number(row.querySelector(".banner-focus-x")?.value ?? 50),
        focusY: Number(row.querySelector(".banner-focus-y")?.value ?? 50),
      })) : (Array.isArray(fe.homeBanners) ? fe.homeBanners.slice() : []);
      banners.push({ image: "", link: "", focusX: 50, focusY: 50 });
      renderHomeBanners(listEl, banners);
    });
  })();

  // ---------- 庫存+記帳 v2 子分頁：事件委派在 #panel 上，點擊一定有反應 ----------
  (function () {
    const v2Panels = ["items", "ledger", "orders", "expenses", "reports"];
    function switchV2TabUIOnly(name) {
      document.querySelectorAll(".v2-tab").forEach((t) => t.classList.toggle("active", (t.getAttribute("data-v2") || "") === name));
      v2Panels.forEach((p) => {
        const el = document.getElementById("v2-" + p);
        if (el) el.hidden = p !== name;
      });
    }
    window.__adminV2TabSwitch = function (fn) {
      window.__adminV2Handler = fn || switchV2TabUIOnly;
    };
    window.__adminV2Handler = switchV2TabUIOnly;
    panel.addEventListener("click", function (e) {
      const t = e.target.closest(".v2-tab");
      if (!t) return;
      const name = (t.getAttribute("data-v2") || "items");
      if ((name === "ledger" || name === "expenses" || name === "reports") && !canPerm(name)) {
        requirePerm(name);
        return;
      }
      if (!confirmLeaveForTab("inv")) return;
      applyV2TabActive(name);
      if (tabInv && tabInv.hidden) switchTab("inv");
      (window.__adminV2Handler || switchV2TabUIOnly)(name);
      syncAdminNav("inv");
      scrollAdminNavActiveIntoView();
    });
  })();

  // ---------- 庫存+記帳 v2 (DK)：渲染與表單（延後初始化，確保 GitHub/部署環境下 DK 已載入）----------
  function runV2DKBlock() {
    if (window.__adminV2DKInitialized) return true;
    if (typeof window.DK === "undefined") return false;
    const DK = window.DK;
    if (typeof DK.getOrders !== "function" || typeof DK.reportSummaryByDateRange !== "function") return false;
    const todayStr = () => DK.todayStr();
    const nowISO = () => DK.nowISO();

    function v2Esc(s) {
      if (s == null || s === undefined) return "";
      const t = String(s);
      const div = document.createElement("div");
      div.textContent = t;
      return div.innerHTML;
    }
    function v2FmtNum(n) {
      if (n == null || !Number.isFinite(n)) return "-";
      return Number(n).toLocaleString("zh-TW");
    }
    function v2Show(el, msg) {
      if (!el) return;
      el.textContent = msg || "";
      el.hidden = !msg;
    }
    function v2Hide(el) {
      if (el) el.hidden = true;
    }

    const v2Tabs = document.querySelectorAll(".v2-tab");
    const v2Panels = ["items", "ledger", "orders", "expenses", "reports"];
    function switchV2Tab(name) {
      // Initial restoration and background refresh must wait for the verified profile.
      if (window.__dkAuthBootPending || window.DK?.isAdminAuthed?.() !== true) return;
      if ((name === "ledger" || name === "expenses" || name === "reports") && !canPerm(name)) {
        requirePerm(name);
        return;
      }
      applyV2TabActive(name);
      v2Tabs.forEach((t) => t.classList.toggle("active", (t.getAttribute("data-v2") || "") === name));
      v2Panels.forEach((p) => {
        const el = document.getElementById("v2-" + p);
        if (el) el.hidden = p !== name;
      });
      if (name === "items") {
        renderV2Items();
        refreshReplenishmentUI();
      }
      if (name === "ledger") renderV2Ledger();
      if (name === "orders") renderV2Orders();
      if (name === "expenses") renderV2Expenses();
      if (name === "reports") renderV2Reports();
      if (!document.getElementById("tab-inv")?.hidden) syncAdminNav("inv");
    }
    if (typeof window.__adminV2TabSwitch === "function") window.__adminV2TabSwitch(switchV2Tab);

    const itemsTbody = document.getElementById("itemsTbody");
    const itemsSearch = document.getElementById("itemsSearch");
    const itemsCategory = document.getElementById("itemsCategory");
    const itemsCategoryQuick = document.getElementById("itemsCategoryQuick");
    const itemsStatus = document.getElementById("itemsStatus");
    const itemEditorModal = document.getElementById("itemEditorModal");
    const itemEditor = document.getElementById("itemEditor");
    const itemMsg = getItemEditorField("itemMsg");
    let editingV2ItemId = null;
    let editingV2FundingLoaded = false;
    /** Stage 12：補貨群組快取（不自動建立正式群組） */
    let replenishmentGroupsCache = [];
    let replenishmentAlertsCache = [];
    let ungroupedExpanded = false;
    let adminForceSaveWithoutGroup = false;
    let pendingItemSavePayload = null;
    const REPLENISHMENT_GROUPS_PAGE_SIZE = 10;
    let replenishmentGroupsPage = 1;

    function isRequiredReplenishmentCategory(category) {
      if (DK && typeof DK.isReplenishmentRequiredCategory === "function") {
        return DK.isReplenishmentRequiredCategory(category);
      }
      return ["記憶體", "硬碟", "電源供應器"].indexOf(String(category || "").trim()) >= 0;
    }

    function groupMemberCount(groupId) {
      const gid = String(groupId || "").trim();
      if (!gid) return 0;
      return (DK.getItems() || []).filter(function (it) {
        return it && String(it.replenishment_group_id || "") === gid;
      }).length;
    }

    function groupAvailableFromItems(groupId) {
      const gid = String(groupId || "").trim();
      if (!gid) return 0;
      return (DK.getItems() || []).reduce(function (sum, it) {
        if (!it || String(it.replenishment_group_id || "") !== gid) return sum;
        const q = Number(it.qty_on_hand);
        return sum + (Number.isFinite(q) ? Math.max(0, q) : 0);
      }, 0);
    }

    function listUngroupedRequiredItems() {
      return (DK.getItems() || []).filter(function (it) {
        if (!it) return false;
        if (!isRequiredReplenishmentCategory(it.category)) return false;
        const gid = it.replenishment_group_id;
        if (!(gid == null || String(gid).trim() === "")) return false;
        const qty = Number(it.qty_on_hand);
        return Number.isFinite(qty) && qty > 0;
      });
    }

    function focusItemReplenishmentGroupSelect() {
      const sel = getItemEditorField("itemReplenishmentGroup") || document.getElementById("itemReplenishmentGroup");
      if (!sel) return;
      try { sel.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (_) {}
      try { sel.focus(); } catch (_) {}
    }

    function hideItemReplenishmentWarn() {
      const box = document.getElementById("itemReplenishmentWarn");
      if (box) box.hidden = true;
      const forceBtn = document.getElementById("itemReplenishmentForceSave");
      if (forceBtn) forceBtn.hidden = true;
      adminForceSaveWithoutGroup = false;
      pendingItemSavePayload = null;
    }

    function showItemReplenishmentWarn(isAdmin) {
      const box = document.getElementById("itemReplenishmentWarn");
      const text = document.getElementById("itemReplenishmentWarnText");
      const forceBtn = document.getElementById("itemReplenishmentForceSave");
      if (text) {
        text.textContent = isAdmin
          ? "此品項尚未設定補貨群組。若繼續儲存，此商品不會納入補貨提醒。"
          : "此品項尚未設定補貨群組。若未設定，此商品不會納入補貨提醒。請先選擇補貨規格群組。";
      }
      if (forceBtn) forceBtn.hidden = !isAdmin;
      if (box) box.hidden = false;
      focusItemReplenishmentGroupSelect();
    }

    function fillItemReplenishmentGroupSelect(selectedId) {
      const sel = getItemEditorField("itemReplenishmentGroup") || document.getElementById("itemReplenishmentGroup");
      if (!sel) return;
      const keep = selectedId == null ? "" : String(selectedId);
      const opts = ['<option value="">不納入補貨</option>'];
      (replenishmentGroupsCache || []).forEach(function (g) {
        if (!g || !g.id) return;
        if (g.enabled === false) return;
        opts.push('<option value="' + v2Esc(g.id) + '">' + v2Esc(g.name || g.id) + "</option>");
      });
      sel.innerHTML = opts.join("");
      if (keep && Array.from(sel.options).some(function (o) { return o.value === keep; })) {
        sel.value = keep;
      } else {
        sel.value = "";
      }
    }

    function renderReplenishmentAlerts() {
      const box = document.getElementById("replenishmentAlertsList");
      const countEl = document.getElementById("replenishmentAlertsCount");
      if (!box) return;
      const list = Array.isArray(replenishmentAlertsCache) ? replenishmentAlertsCache : [];
      if (countEl) {
        countEl.textContent = list.length + " 項";
        countEl.className = list.length
          ? "status-badge status-warning"
          : "status-badge status-muted";
      }
      if (!list.length) {
        box.className = "inv-alert-list inv-alert-empty text-muted";
        box.innerHTML = "目前庫存充足";
        return;
      }
      box.className = "inv-alert-list";
      box.innerHTML = list.map(function (a) {
        const name = a && a.name != null ? a.name : "—";
        const avail = a && a.available != null ? a.available : 0;
        const suggest = a && a.suggest_qty != null ? a.suggest_qty : 0;
        const gid = a && a.id != null ? a.id : "";
        return (
          '<div class="inv-alert-row">' +
          "<div>" +
          '<div class="table-primary">' + v2Esc(name) + "</div>" +
          '<div class="inv-alert-meta">' +
          '<span class="status-badge status-warning qty-badge">剩餘 ' + v2Esc(String(avail)) + "</span>" +
          '<span class="status-badge status-orange qty-badge">建議補 ' + v2Esc(String(suggest)) + "</span>" +
          "</div></div>" +
          '<button type="button" class="btn btn-ghost btn-sm secondary-action replenishment-alert-view-btn" data-id="' + v2Esc(String(gid)) + '" data-name="' + v2Esc(name) + '">查看商品</button>' +
          "</div>"
        );
      }).join("");
      box.querySelectorAll(".replenishment-alert-view-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          const gid = btn.getAttribute("data-id");
          const gname = btn.getAttribute("data-name") || "";
          const items = (DK.getItems && DK.getItems()) || [];
          const hit = items.find(function (it) { return String(it.replenishment_group_id || "") === String(gid); });
          if (hit) {
            openV2ItemEditor(hit.id);
            return;
          }
          if (itemsSearch) {
            itemsSearch.value = gname;
            itemsPage = 1;
            renderV2Items();
          }
          try {
            document.getElementById("v2-items")?.scrollIntoView({ behavior: "smooth", block: "start" });
          } catch (_) {}
        });
      });
    }

    function renderUngroupedItems() {
      const countEl = document.getElementById("replenishmentUngroupedCount");
      const listEl = document.getElementById("replenishmentUngroupedList");
      const badge = document.getElementById("replenishmentUngroupedCountBadge");
      const rows = listUngroupedRequiredItems();
      if (countEl) countEl.textContent = String(rows.length);
      if (badge) {
        badge.className = rows.length
          ? "status-badge status-info"
          : "status-badge status-muted";
      }
      if (!listEl) return;
      if (!ungroupedExpanded) {
        listEl.hidden = true;
        return;
      }
      listEl.hidden = false;
      if (!rows.length) {
        listEl.innerHTML = '<p class="form-hint" style="margin:0">目前沒有未設定補貨群組的品項。</p>';
        return;
      }
      listEl.innerHTML = rows.map(function (it) {
        const qty = it.qty_on_hand != null ? it.qty_on_hand : 0;
        return (
          '<div class="inv-ungrouped-row">' +
          "<div><div class=\"table-primary\">" + v2Esc(it.name || "—") + "</div>" +
          '<div class="table-secondary">規格：' + v2Esc(it.spec || "—") +
          "｜現貨 <span class=\"neutral-number\">" + v2Esc(String(qty)) + "</span></div></div>" +
          '<button type="button" class="btn btn-ghost btn-sm secondary-action ungrouped-assign-btn" data-id="' + v2Esc(it.id) + '">指定群組</button>' +
          "</div>"
        );
      }).join("");
      listEl.querySelectorAll(".ungrouped-assign-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          const id = btn.getAttribute("data-id");
          openV2ItemEditor(id);
          setTimeout(focusItemReplenishmentGroupSelect, 50);
        });
      });
    }

    function renderReplenishmentGroupsTable() {
      const tbody = document.getElementById("replenishmentGroupsTbody");
      const pager = document.getElementById("replenishmentGroupsPager");
      const pageLabel = document.getElementById("replenishmentGroupsPageLabel");
      const prevBtn = document.getElementById("replenishmentGroupsPrev");
      const nextBtn = document.getElementById("replenishmentGroupsNext");
      if (!tbody) return;
      const rows = Array.isArray(replenishmentGroupsCache) ? replenishmentGroupsCache : [];
      const isAdmin = !!(window.stage7IsAdminRole && window.stage7IsAdminRole());
      const total = rows.length;
      const totalPages = total === 0 ? 1 : Math.ceil(total / REPLENISHMENT_GROUPS_PAGE_SIZE);
      if (replenishmentGroupsPage > totalPages) replenishmentGroupsPage = totalPages;
      if (replenishmentGroupsPage < 1) replenishmentGroupsPage = 1;
      if (pager) pager.hidden = total <= REPLENISHMENT_GROUPS_PAGE_SIZE;
      if (pageLabel) pageLabel.textContent = "第 " + replenishmentGroupsPage + " / " + totalPages + " 頁";
      if (prevBtn) prevBtn.disabled = replenishmentGroupsPage <= 1;
      if (nextBtn) nextBtn.disabled = replenishmentGroupsPage >= totalPages;
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="muted">尚無補貨群組</td></tr>';
        return;
      }
      const start = (replenishmentGroupsPage - 1) * REPLENISHMENT_GROUPS_PAGE_SIZE;
      const pageRows = rows.slice(start, start + REPLENISHMENT_GROUPS_PAGE_SIZE);
      tbody.innerHTML = pageRows.map(function (g) {
        const avail = groupAvailableFromItems(g.id);
        const enabled = g.enabled !== false;
        let ops =
          '<button type="button" class="btn btn-ghost btn-sm tertiary-action rg-edit-btn" data-id="' + v2Esc(g.id) + '">編輯</button> ' +
          '<button type="button" class="btn btn-ghost btn-sm tertiary-action rg-toggle-btn" data-id="' + v2Esc(g.id) + '">' +
          (enabled ? "停用" : "啟用") + "</button>";
        if (isAdmin) {
          ops +=
            ' <button type="button" class="btn btn-ghost btn-sm danger-action rg-delete-btn" data-id="' + v2Esc(g.id) +
            '">刪除</button>';
        }
        return (
          "<tr>" +
          '<td class="table-primary">' + v2Esc(g.name || "") + "</td>" +
          '<td class="table-number neutral-number">' + v2Esc(String(g.threshold_qty ?? 0)) + "</td>" +
          '<td class="table-number neutral-number">' + v2Esc(String(g.target_qty ?? 0)) + "</td>" +
          '<td class="table-number neutral-number">' + v2Esc(String(avail)) + "</td>" +
          "<td>" + (enabled
            ? '<span class="status-badge status-success">啟用</span>'
            : '<span class="status-badge status-muted">停用</span>') + "</td>" +
          '<td class="table-actions">' + ops + "</td></tr>"
        );
      }).join("");
      tbody.querySelectorAll(".rg-edit-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          openReplenishmentGroupForm(btn.getAttribute("data-id"));
        });
      });
      tbody.querySelectorAll(".rg-toggle-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          toggleReplenishmentGroupEnabled(btn.getAttribute("data-id"));
        });
      });
      tbody.querySelectorAll(".rg-delete-btn").forEach(function (btn) {
        btn.addEventListener("click", function () {
          deleteReplenishmentGroupWithConfirm(btn.getAttribute("data-id"));
        });
      });
    }

    async function refreshReplenishmentUI() {
      const alertsRes = typeof window.stage7ListReplenishmentAlerts === "function"
        ? await window.stage7ListReplenishmentAlerts()
        : { ok: false, data: [] };
      if (alertsRes && alertsRes.ok) {
        replenishmentAlertsCache = Array.isArray(alertsRes.data) ? alertsRes.data : [];
      } else {
        replenishmentAlertsCache = [];
      }
      renderReplenishmentAlerts();

      const groupsRes = typeof window.stage7FetchReplenishmentGroups === "function"
        ? await window.stage7FetchReplenishmentGroups()
        : { ok: false, data: [] };
      if (groupsRes && groupsRes.ok) {
        replenishmentGroupsCache = Array.isArray(groupsRes.data) ? groupsRes.data : [];
      } else {
        replenishmentGroupsCache = [];
      }
      renderReplenishmentGroupsTable();
      renderUngroupedItems();
      const sel = document.getElementById("itemReplenishmentGroup");
      if (sel && itemEditorModal && !itemEditorModal.hidden) {
        fillItemReplenishmentGroupSelect(sel.value);
      }
    }

    async function deleteReplenishmentGroupWithConfirm(id) {
      if (!(window.stage7IsAdminRole && window.stage7IsAdminRole())) return;
      const g = (replenishmentGroupsCache || []).find(function (x) { return x && String(x.id) === String(id); });
      if (!g) return;
      const msgEl = document.getElementById("replenishmentGroupMsg");
      const memberCount = groupMemberCount(g.id);
      const name = g.name || "此群組";
      let firstOk = false;
      if (memberCount <= 0) {
        firstOk = window.confirm("確定刪除「" + name + "」補貨群組？");
        if (!firstOk) return;
        if (!window.confirm("再次確認：刪除後無法復原。確定刪除？")) return;
      } else {
        firstOk = window.confirm(
          "此補貨群組目前綁定 " + memberCount + " 個庫存品項。\n" +
          "刪除後，這些品項將變成「未設定補貨群組」，\n" +
          "並不再納入此群組的補貨計算。\n確定繼續？"
        );
        if (!firstOk) return;
        if (!window.confirm("再次確認刪除「" + name + "」？\n此操作無法復原。")) return;
      }
      if (typeof window.stage7DeleteReplenishmentGroup !== "function") {
        return v2Show(msgEl, "刪除 RPC 未載入");
      }
      const res = await window.stage7DeleteReplenishmentGroup(g.id);
      if (!res || !res.ok) {
        return v2Show(msgEl, (res && res.error) || "刪除失敗");
      }
      v2Show(msgEl, "已刪除補貨群組「" + name + "」" + (memberCount ? "（已解除 " + memberCount + " 個品項綁定）" : ""));
      if (typeof window.DK.fetchV2DataFromSupabase === "function") {
        await window.DK.fetchV2DataFromSupabase();
      }
      renderV2Items();
      await refreshReplenishmentUI();
    }

    function openReplenishmentGroupForm(id) {
      if (!(window.stage7IsAdminRole && window.stage7IsAdminRole())) return;
      const form = document.getElementById("replenishmentGroupForm");
      const msg = document.getElementById("replenishmentGroupMsg");
      const g = id ? (replenishmentGroupsCache || []).find(function (x) { return x && String(x.id) === String(id); }) : null;
      document.getElementById("rgEditId").value = g ? g.id : "";
      document.getElementById("rgEditName").value = g ? (g.name || "") : "";
      document.getElementById("rgEditThreshold").value = g ? (g.threshold_qty ?? 0) : 0;
      document.getElementById("rgEditTarget").value = g ? (g.target_qty ?? 0) : 0;
      document.getElementById("rgEditEnabled").value = !g || g.enabled !== false ? "1" : "0";
      if (form) form.hidden = false;
      v2Hide(msg);
    }

    async function saveReplenishmentGroupFromForm() {
      if (!(window.stage7IsAdminRole && window.stage7IsAdminRole())) {
        return v2Show(document.getElementById("replenishmentGroupMsg"), "只有管理員可以管理補貨群組");
      }
      const name = String(document.getElementById("rgEditName")?.value || "").trim();
      const threshold = Math.max(0, parseFloat(document.getElementById("rgEditThreshold")?.value) || 0);
      const target = Math.max(0, parseFloat(document.getElementById("rgEditTarget")?.value) || 0);
      const enabled = document.getElementById("rgEditEnabled")?.value !== "0";
      const id = String(document.getElementById("rgEditId")?.value || "").trim();
      const msg = document.getElementById("replenishmentGroupMsg");
      if (!name) return v2Show(msg, "請填群組名稱");
      if (target < threshold) return v2Show(msg, "目標庫存必須 ≥ 警戒庫存");
      if (typeof window.stage7UpsertReplenishmentGroup !== "function") {
        return v2Show(msg, "補貨群組寫入未載入");
      }
      const payload = { name, threshold_qty: threshold, target_qty: target, enabled };
      if (id) payload.id = id;
      const res = await window.stage7UpsertReplenishmentGroup(payload);
      if (!res || !res.ok) return v2Show(msg, (res && res.error) || "儲存失敗");
      v2Show(msg, id ? "群組已更新" : "群組已新增");
      const form = document.getElementById("replenishmentGroupForm");
      if (form) form.hidden = true;
      await refreshReplenishmentUI();
    }

    async function toggleReplenishmentGroupEnabled(id) {
      if (!(window.stage7IsAdminRole && window.stage7IsAdminRole())) return;
      const g = (replenishmentGroupsCache || []).find(function (x) { return x && String(x.id) === String(id); });
      if (!g) return;
      const res = await window.stage7UpsertReplenishmentGroup({
        id: g.id,
        name: g.name,
        threshold_qty: g.threshold_qty,
        target_qty: g.target_qty,
        enabled: g.enabled === false,
        notes: g.notes,
      });
      if (!res || !res.ok) {
        return v2Show(document.getElementById("replenishmentGroupMsg"), (res && res.error) || "更新失敗");
      }
      await refreshReplenishmentUI();
    }

    /** 庫存品項表排序：key 為欄位名，dir 為 1 升序、-1 降序 */
    let v2ItemsSortKey = null;
    let v2ItemsSortDir = 1;
    let itemsStatusTouchedByUser = false;
    const HIDE_ZERO_STOCK_KEY = "dk_items_hide_zero_stock";
    const SHOW_ARCHIVED_KEY = "dk_items_show_archived";
    let showArchived = false;
    try {
      const savedShow = localStorage.getItem(SHOW_ARCHIVED_KEY);
      if (savedShow === "1") showArchived = true;
      else if (savedShow === "0") showArchived = false;
      else {
        const savedHideZero = localStorage.getItem(HIDE_ZERO_STOCK_KEY);
        if (savedHideZero === "0") showArchived = true;
      }
    } catch (_) {}
    const V2_PAGE_SIZE = 15;
    let itemsPage = 1;
    let ledgerPage = 1;
    let ordersPage = 1;
    let expensesPage = 1;
    const STATUS_LABEL = { READY: "可售", TESTING: "待測", PREP: "待整理", RESERVED: "保留", CLEARANCE: "待出清", SCRAP: "報廢拆料" };
    const CONDITION_LABEL = { NEW: "全新", USED: "二手", REFURB: "整新" };
    const LEDGER_TYPE_LABEL = { IN: "入庫", OUT: "出庫", ADJUST: "調整" };
    const MOVEMENT_TYPE_LABEL = {
      INITIAL_STOCK: "初始庫存",
      MANUAL_IN: "入庫",
      PURCHASE_RECEIPT: "採購收貨",
      INBOUND_CORRECTION: "入庫更正",
      INBOUND_COST_CORRECTION: "入庫成本更正",
      MANUAL_OUT: "出庫",
      SALE: "銷售扣庫",
      SALE_RETURN: "銷售退回",
      ADJUSTMENT_IN: "庫存調整＋",
      ADJUSTMENT_OUT: "庫存調整−",
      LEGACY: "舊資料",
    };
    const FORMAL_INBOUND_TYPES = { INITIAL_STOCK: true, MANUAL_IN: true, PURCHASE_RECEIPT: true };
    const REF_TYPE_LABEL = { PURCHASE: "進貨", ORDER: "訂單", RMA: "退換", SCRAP: "報廢", MOVE: "移倉", ADJUST: "調整" };
    const ORDER_STATUS_LABEL = { negotiating: "洽談中", lost: "洽談失敗", cancelled: "已取消", confirmed: "已確認", pending: "待處理", paid: "已付款", shipped: "已出貨", completed: "已完成", refunded: "已退貨" };
    const ORDER_PAYMENT_LABEL = { cash: "現金", transfer: "轉帳", card: "刷卡" };
    const EXPENSE_TYPE_LABEL = { COGS: "銷貨成本", OPEX: "營業費用", OTHER: "其他" };

    function paginateV2(list, page, pageSize) {
      const size = pageSize || V2_PAGE_SIZE;
      const total = list.length;
      const totalPages = total === 0 ? 1 : Math.ceil(total / size);
      let p = page || 1;
      if (p < 1) p = 1;
      if (p > totalPages) p = totalPages;
      const start = (p - 1) * size;
      const end = start + size;
      return {
        pageItems: list.slice(start, end),
        page: p,
        totalPages,
        total,
      };
    }

    function fillV2CategoryOptions() {
      const cats = DK.getInventoryCategories ? DK.getInventoryCategories() : ["處理器", "主機板", "記憶體", "硬碟", "顯示卡", "電源供應器", "機殼", "散熱", "水冷", "螢幕", "鍵盤", "滑鼠", "耳機", "周邊", "其他"];
      if (itemsCategory) {
        itemsCategory.innerHTML = "<option value=\"\">全部品類</option>" + cats.map((c) => "<option value=\"" + v2Esc(c) + "\">" + v2Esc(c) + "</option>").join("");
      }
      const itemCategorySelect = getItemEditorField("itemCategory");
      if (itemCategorySelect) itemCategorySelect.innerHTML = cats.map((c) => "<option value=\"" + v2Esc(c) + "\">" + v2Esc(c) + "</option>").join("");
      const manualCategory = document.getElementById("orderManualCategory");
      if (manualCategory) {
        const current = String(manualCategory.value || "");
        const serviceCats = ["作業系統", "維修服務", "升級服務", "安裝工資", "其他"];
        const options = Array.from(new Set(cats.concat(serviceCats).map((c) => String(c || "").trim()).filter(Boolean)));
        manualCategory.innerHTML = '<option value="">請選擇品類</option>' + options.map((c) => '<option value="' + v2Esc(c) + '">' + v2Esc(c) + '</option>').join("");
        if (current && !options.includes(current)) manualCategory.add(new Option(current + "（歷史）", current));
        manualCategory.value = current;
      }
      if (itemsCategoryQuick) {
        itemsCategoryQuick.innerHTML = "<button type=\"button\" class=\"btn btn-ghost btn-sm seg seg-cat active\" data-cat=\"\">全部</button>" + cats.map((c) => "<button type=\"button\" class=\"btn btn-ghost btn-sm seg seg-cat\" data-cat=\"" + v2Esc(c) + "\">" + v2Esc(c) + "</button>").join("");
        itemsCategoryQuick.querySelectorAll(".seg-cat").forEach((btn) => {
          btn.addEventListener("click", () => {
            const cat = btn.getAttribute("data-cat") || "";
            if (itemsCategory) itemsCategory.value = cat;
            itemsCategoryQuick.querySelectorAll(".seg-cat").forEach((b) => b.classList.remove("active"));
            btn.classList.add("active");
            renderV2Items();
          });
        });
      }
    }

    /** 取得目前篩選後的庫存品項列表（與畫面一致） */
    function getV2ItemsFilteredList() {
      let list = DK.getEnrichedItems();
      const q = (itemsSearch?.value || "").trim().toLowerCase();
      const cat = itemsCategory?.value || "";
      const st = itemsStatus?.value || "";
      if (q) list = list.filter((x) => [x.sku, x.name, x.spec].some((f) => String(f || "").toLowerCase().includes(q)));
      if (cat) list = list.filter((x) => x.category === cat);
      if (st) list = list.filter((x) => x.status === st);
      return list;
    }

    /** 依目前排序設定回傳篩選並排序後的列表 */
    function getV2ItemsSortedList() {
      let list = getV2ItemsFilteredList();
      if (!v2ItemsSortKey || !list.length) return list;
      const key = v2ItemsSortKey;
      const dir = v2ItemsSortDir;
      const numKeys = ["qty_on_hand", "cost_unit", "price_list", "price_floor", "age_days", "idle_days", "inventory_value"];
      const isNum = numKeys.includes(key);
      const isDate = key === "inbound_date";
      return list.slice().sort((a, b) => {
        let va = a[key];
        let vb = b[key];
        if (isNum) {
          va = va != null && va !== "" ? Number(va) : -Infinity;
          vb = vb != null && vb !== "" ? Number(vb) : -Infinity;
          return dir * (va - vb);
        }
        if (isDate) {
          va = (va || "").toString().slice(0, 10);
          vb = (vb || "").toString().slice(0, 10);
          return dir * (va.localeCompare(vb));
        }
        va = (va != null ? String(va) : "").toLowerCase();
        vb = (vb != null ? String(vb) : "").toLowerCase();
        return dir * va.localeCompare(vb, "zh-TW");
      });
    }

    function itemIsArchived(it) {
      return typeof DK.isItemArchived === "function" ? DK.isItemArchived(it) : Boolean(it?.isArchived || it?.archivedAt);
    }

    function isCurrentOnHandItem(it) {
      if (typeof DK.isCurrentOnHandItem === "function") return DK.isCurrentOnHandItem(it);
      if (itemIsArchived(it)) return false;
      const qty = Number(it?.qty_on_hand);
      return Number.isFinite(qty) && qty > 0;
    }

    /** 與目前庫存畫面一致（含「顯示已封存」開關），供列表與 Excel 共用 */
    function getV2ItemsVisibleList() {
      let list = getV2ItemsSortedList();
      const statusFilterEl = itemsStatus || document.getElementById("v2StatusFilter");
      const isDefaultAll = !statusFilterEl || statusFilterEl.value === "全部" || statusFilterEl.value === "";
      if (!showArchived) {
        list = list.filter(isCurrentOnHandItem);
      }
      if (!showArchived && !itemsStatusTouchedByUser && isDefaultAll) {
        list = list.filter((it) => {
          const qty = Number(it.qty_on_hand || 0);
          return it.status === "READY" && qty > 0;
        });
      }
      return list;
    }

    function updateV2ItemsSortHeaders() {
      const table = itemsTbody?.closest("table");
      if (!table) return;
      table.querySelectorAll("thead th[data-sort]").forEach((th) => {
        th.classList.remove("sort-asc", "sort-desc");
        if (th.getAttribute("data-sort") === v2ItemsSortKey) th.classList.add(v2ItemsSortDir === 1 ? "sort-asc" : "sort-desc");
      });
    }

    (function bindV2ItemsSortClicks() {
      const table = itemsTbody?.closest("table");
      if (!table) return;
      table.querySelectorAll("thead th[data-sort]").forEach((th) => {
        th.addEventListener("click", () => {
          const key = th.getAttribute("data-sort");
          if (!key) return;
          if (v2ItemsSortKey === key) v2ItemsSortDir *= -1; else { v2ItemsSortKey = key; v2ItemsSortDir = 1; }
          renderV2Items();
        });
      });
    })();

    function invAlertBadgeHtml(alert) {
      if (!alert || !alert.type) return "";
      const msg = alert.message || alert.type;
      if (alert.type === "REORDER") {
        return '<span class="status-badge status-warning">' + v2Esc(msg) + "</span>";
      }
      if (alert.type === "FORCE_CLEAR" || alert.type === "CLEARANCE") {
        return '<span class="status-badge status-danger">' + v2Esc(msg) + "</span>";
      }
      if (alert.type === "PART_OLD") {
        return '<span class="status-badge status-muted">' + v2Esc(msg) + "</span>";
      }
      return '<span class="status-badge status-muted">' + v2Esc(msg) + "</span>";
    }

    function invQtyClass(qty, alert) {
      const n = Number(qty);
      if (!Number.isFinite(n) || n <= 0) return "table-number negative-number";
      if (alert && alert.type === "REORDER") return "table-number warning-number";
      return "table-number neutral-number";
    }
    function invQtyBadgeClass(qty) {
      const n = Number(qty);
      if (!Number.isFinite(n) || n <= 0) return "status-badge status-danger qty-badge";
      if (n <= 2) return "status-badge status-warning qty-badge";
      if (n <= 5) return "status-badge status-orange qty-badge";
      return "status-badge status-success qty-badge";
    }

    function renderV2Items() {
      if (!itemsTbody) return;
      const list = getV2ItemsVisibleList();
      const pageInfo = paginateV2(list, itemsPage, V2_PAGE_SIZE);
      itemsPage = pageInfo.page;
      itemsTbody.innerHTML = pageInfo.pageItems.map((x) => {
        const alert = DK.getItemAlert(x);
        const rowClass = (x.qty_on_hand ?? 0) === 0 ? " qty-zero-row" : "";
        const archived = itemIsArchived(x);
        const name = x.name || "";
        const spec = x.spec || "";
        const sameNameSpec = !String(spec).trim() || name === spec;
        const nameHtml = sameNameSpec
          ? ('<div class="item-name-stack"><div class="table-primary">' + v2Esc(name || spec || "") + "</div></div>")
          : ('<div class="item-name-stack"><div class="table-primary">' + v2Esc(name) + '</div><div class="table-secondary">' + v2Esc(spec) + "</div></div>");
        const archivedBadge = archived ? '<span class="item-archived-badge">已封存</span>' : "";
        const excludeBadge = x.exclude_from_inventory_value ? '<span class="item-exclude-asset-badge">不計資產</span>' : "";
        const brand = x.vendor || x.brand || "";
        const brandBadge = brand ? ('<div style="margin-top:4px"><span class="status-badge status-info">' + v2Esc(brand) + "</span></div>") : "";
        const qtyBadge = '<span class="' + invQtyBadgeClass(x.qty_on_hand) + '">' + v2Esc(String(x.qty_on_hand ?? 0)) + "</span>";
        return `<tr class="${rowClass}">
          <td><input type="checkbox" class="item-row-cb" data-id="${v2Esc(x.id)}" /></td>
          <td>${nameHtml}${brandBadge}${archivedBadge}${excludeBadge}</td>
          <td class="table-secondary">${v2Esc(x.category || "")}</td>
          <td><span class="status-badge status-muted">${v2Esc(STATUS_LABEL[x.status] || x.status)}</span></td>
          <td class="table-number">${qtyBadge}</td>
          <td class="table-number cost-muted-num" data-admin-only>${v2FmtNum(x.cost_unit)}</td>
          <td class="table-secondary" data-admin-only data-funding-item="${v2Esc(x.id)}">讀取中…</td>
          <td class="table-number price-list-num">${v2FmtNum(x.price_list)}</td>
          <td class="table-number neutral-number">${v2FmtNum(x.price_floor)}</td>
          <td class="table-secondary">${v2Esc((x.inbound_date || "").toString().slice(0, 10))}</td>
          <td class="table-number table-secondary">${x.age_days != null ? x.age_days : "-"}</td>
          <td class="table-number table-secondary">${x.idle_days != null ? x.idle_days : "-"}</td>
          <td class="table-number neutral-number" data-admin-only>${v2FmtNum(x.inventory_value)}</td>
          <td>${invAlertBadgeHtml(alert)}</td>
          <td class="table-actions"><button type="button" class="btn btn-ghost btn-sm tertiary-action btn-edit-item" data-id="${v2Esc(x.id)}">編輯</button></td>
        </tr>`;
      }).join("");
      window.DKInventoryFunding?.populate(itemsTbody, DK, () => !!window.stage7IsAdminRole?.());
      itemsTbody.querySelectorAll(".btn-edit-item").forEach((btn) => {
        btn.addEventListener("click", () => openV2ItemEditor(btn.getAttribute("data-id")));
      });
      const selectAllEl = document.getElementById("itemsSelectAll");
      if (selectAllEl) {
        selectAllEl.checked = false;
        selectAllEl.indeterminate = false;
      }
      const catVal = itemsCategory?.value || "";
      itemsCategoryQuick?.querySelectorAll(".seg-cat").forEach((b) => b.classList.toggle("active", (b.getAttribute("data-cat") || "") === catVal));
      updateV2ItemsSortHeaders();

      const pager = document.getElementById("itemsPagination");
      if (pager) {
        const cur = pageInfo.page;
        const totalPages = pageInfo.totalPages;
        const total = pageInfo.total;
        let html = `<span class="pagination-info">共 ${total} 筆，第 ${cur} / ${totalPages} 頁</span>`;
        if (totalPages > 1) {
          html += `<span class="pagination-btns"><button type="button" class="btn btn-ghost btn-sm page-btn prev" data-page="${cur - 1}" ${cur <= 1 ? "disabled" : ""}>上一頁</button>`;
          for (let p = 1; p <= totalPages; p++) {
            const active = p === cur ? " current" : "";
            html += `<button type="button" class="btn btn-ghost btn-sm page-btn${active}" data-page="${p}">${p}</button>`;
          }
          html += `<button type="button" class="btn btn-ghost btn-sm page-btn next" data-page="${cur + 1}" ${cur >= totalPages ? "disabled" : ""}>下一頁</button></span>`;
        }
        pager.innerHTML = html;
      }
    }

    function generateUniqueSKU() {
      let base = "ITEM-" + Date.now().toString(36).toUpperCase();
      let sku = base;
      let n = 0;
      while (DK.findItemBySku(sku)) sku = base + "-" + (++n);
      return sku;
    }

    const systemPartsEditor = window.DKSystemParts?.bind(document);

    function openV2ItemEditor(id, preset) {
      preset = preset && typeof preset === "object" ? preset : {};
      fillV2CategoryOptions();
      editingV2ItemId = id || null;
      const item = id ? DK.findItemById(id) : null;
      const set = (fid, v) => { const e = getItemEditorField(fid); if (e) e.value = v; };
      const preferredCat = item
        ? String(item.category || "").trim()
        : (Object.prototype.hasOwnProperty.call(preset, "category")
          ? String(preset.category || "").trim()
          : ((DK.getInventoryCategories && DK.getInventoryCategories()[0]) || ""));
      if (preferredCat) ensureItemEditorCategoryOption(preferredCat);
      else {
        const catSel = getItemEditorField("itemCategory");
        if (catSel) catSel.selectedIndex = -1;
      }
      const nameSpec = item ? ((item.name === item.spec || !String(item.spec || "").trim()) ? (item.name || item.spec || "") : [item.name, item.spec].filter(Boolean).join(" ").trim()) : (preset.name != null ? String(preset.name) : "");
      const structuredParts = window.DKSystemParts?.read(item?.spec) || [];
      set("itemName", structuredParts.length ? (item.name || "") : nameSpec);
      systemPartsEditor?.open(item);
      renderVendorSelect(item ? (item.vendor ?? "") : (preset.vendor ?? ""));
      set("itemCondition", item ? item.condition : "NEW");
      set("itemStatus", item ? item.status : "READY");
      set("itemQty", item ? item.qty_on_hand : 0);
      set("itemCost", item ? item.cost_unit : (preset.cost != null ? preset.cost : 0));
      for (const field of ["itemCost","itemQty","itemCategory","itemCondition"]) {
        const input=getItemEditorField(field);if(input)input.disabled=!!item?.assembly_id;
      }
      set("itemFundingOwner", "hala");
      const canEditFunding = !!(window.stage7IsAdminRole && window.stage7IsAdminRole());
      editingV2FundingLoaded = canEditFunding && !item;
      const fundingOwnerField = document.getElementById("itemFundingOwnerField");
      const fundingOwnerSelect = getItemEditorField("itemFundingOwner");
      const fundingOwnerHint = document.getElementById("itemFundingOwnerHint");
      if (fundingOwnerField) fundingOwnerField.hidden = !canEditFunding;
      if (fundingOwnerSelect) fundingOwnerSelect.disabled = !canEditFunding || !!item;
      if (fundingOwnerHint) fundingOwnerHint.textContent = item
        ? "正在讀取目前剩餘庫存的出資方…"
        : "新增品項預設 HALA。";
      if (item && canEditFunding && typeof DK.stage7InventoryItemFunding === "function") {
        const loadingItemId = String(item.id || "");
        DK.stage7InventoryItemFunding(loadingItemId, null).then(function (res) {
          if (String(editingV2ItemId || "") !== loadingItemId) return;
          const info = res && res.ok && res.data ? res.data : {};
          const owner = info.owner === "boss" || info.owner === "mixed" ? info.owner : "hala";
          set("itemFundingOwner", owner);
          editingV2FundingLoaded = !!(res && res.ok);
          if (fundingOwnerSelect) fundingOwnerSelect.disabled = !editingV2FundingLoaded || !!item.assembly_id;
          if (fundingOwnerHint) fundingOwnerHint.textContent = item.assembly_id ? "此整機成本與出資由原零件帶入；售價可修改，出資明細請查轉換紀錄。" : owner === "mixed"
            ? "目前剩餘庫存同時包含 HALA 與 BOSS；選擇其中一方並儲存，可統一目前剩餘庫存的出資方。"
            : "目前剩餘庫存出資方：" + owner.toUpperCase() + "。";
        }).catch(function () {
          if (String(editingV2ItemId || "") !== loadingItemId) return;
          if (fundingOwnerHint) fundingOwnerHint.textContent = "目前無法讀取出資方；本次儲存不會變更出資來源。";
        });
      }
      set("itemPriceList", item ? item.price_list ?? "" : "");
      set("itemPriceFloor", item ? item.price_floor ?? "" : "");
      set("itemInboundDate", item && item.inbound_date ? item.inbound_date.slice(0, 10) : todayStr());
      const boundGid = item ? (item.replenishment_group_id || "") : "";
      fillItemReplenishmentGroupSelect(boundGid);
      hideItemReplenishmentWarn();
      if (!(replenishmentGroupsCache || []).length) {
        refreshReplenishmentUI().then(function () {
          fillItemReplenishmentGroupSelect(boundGid);
        });
      }
      set("itemReorderPoint", item ? (item.reorder_point ?? 0) : 0);
      set("itemNotes", item ? item.notes ?? "" : (preset.notes != null ? String(preset.notes) : ""));
      const excludeEl = document.getElementById("itemExcludeFromInventoryValue");
      if (excludeEl) {excludeEl.checked = !!(item && item.exclude_from_inventory_value);excludeEl.disabled=!!item?.assembly_id;}
      const itemDeleteBtn = getItemEditorField("itemDelete") || document.getElementById("itemDelete");
      if (itemDeleteBtn) itemDeleteBtn.hidden = !item || !!item.assembly_id || !canPerm("deleteItem");
      if (itemEditorModal) { itemEditorModal.dataset.itemId = id || ""; itemEditorModal.hidden = false; }
      v2Hide(itemMsg);
      try { updateItemDuplicateHint(); } catch (_) {}
    }
    // 供其他區塊（例如廠商報價）呼叫：建立庫存時開啟品項編輯器
    window.__openV2ItemEditor = openV2ItemEditor;

    function closeV2ItemEditor() {
      if (itemEditorModal) itemEditorModal.hidden = true;
      editingV2ItemId = null;
      window.__dkVqCreatePending = null;
      hideItemReplenishmentWarn();
      v2Hide(itemMsg);
    }

    /** 匯出目前篩選的庫存品項為 CSV（與畫面排序一致，Excel 可開啟，UTF-8 BOM） */
    function exportV2ItemsToExcel() {
      const list = getV2ItemsVisibleList();
      const escapeCsv = (v) => {
        const s = v == null ? "" : String(v);
        if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
        return s;
      };
      const headers = canPerm("viewCost")
        ? ["編號", "名稱／規格", "品類", "狀態", "數量", "成本", "建議價", "最低價", "入庫日", "庫齡(天)", "滯留(天)", "庫存價值", "提醒"]
        : ["編號", "名稱／規格", "品類", "狀態", "數量", "建議價", "最低價", "入庫日", "庫齡(天)", "滯留(天)", "提醒"];
      const rows = list.map((x) => {
        const alert = DK.getItemAlert(x);
        const alertText = alert ? alert.message : "";
        const nameSpec = (x.name === x.spec || !String(x.spec || "").trim()) ? (x.name || x.spec || "") : [x.name, x.spec].filter(Boolean).join(" ").trim();
        const base = [
          x.sku ?? "",
          nameSpec || "",
          x.category ?? "",
          STATUS_LABEL[x.status] || x.status || "",
          x.qty_on_hand ?? "",
        ];
        const prices = [
          x.price_list != null ? x.price_list : "",
          x.price_floor != null ? x.price_floor : "",
          (x.inbound_date || "").toString().slice(0, 10),
          x.age_days != null ? x.age_days : "",
          x.idle_days != null ? x.idle_days : "",
        ];
        const rest = canPerm("viewCost")
          ? [x.cost_unit != null ? x.cost_unit : "", ...prices, x.inventory_value != null ? x.inventory_value : "", alertText]
          : [...prices, alertText];
        return [...base, ...rest].map(escapeCsv);
      });
      const csv = "\uFEFF" + [headers.map(escapeCsv).join(","), ...rows.map((r) => r.join(","))].join("\r\n");
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "庫存品項_" + (DK.todayStr ? DK.todayStr() : new Date().toISOString().slice(0, 10)) + ".csv";
      a.click();
      URL.revokeObjectURL(a.href);
      showCenterToast("已匯出 " + list.length + " 筆，請用 Excel 開啟 CSV 檔");
    }

    document.getElementById("btnNewItem")?.addEventListener("click", () => openV2ItemEditor(null));
    document.getElementById("btnExportItemsExcel")?.addEventListener("click", exportV2ItemsToExcel);
    (function initZeroStockToggle() {
      const actions = document.getElementById("btnNewItem")?.closest(".section-actions");
      if (!actions || document.getElementById("toggleZeroStock")) return;
      const label = document.createElement("label");
      label.style.marginLeft = "12px";
      label.style.fontSize = "14px";
      label.innerHTML = '<input type="checkbox" id="toggleZeroStock"> 顯示已封存';
      actions.appendChild(label);
      const toggleZeroStock = document.getElementById("toggleZeroStock");
      if (toggleZeroStock) {
        toggleZeroStock.checked = showArchived;
        toggleZeroStock.addEventListener("change", function () {
          showArchived = this.checked;
          try {
            localStorage.setItem(SHOW_ARCHIVED_KEY, showArchived ? "1" : "0");
            localStorage.setItem(HIDE_ZERO_STOCK_KEY, showArchived ? "0" : "1");
          } catch (_) {}
          itemsPage = 1;
          renderV2Items();
        });
      }
    })();
    document.getElementById("itemCancel")?.addEventListener("click", closeV2ItemEditor);
    /* 不再點空白關閉：僅能按「取消」或「關閉」按鈕關閉，避免誤觸流失資料 */
    document.getElementById("itemDelete")?.addEventListener("click", async () => {
      if (!requirePerm("deleteItem")) return;
      if (!editingV2ItemId) return;
      if (!confirm("確定要刪除此品項？刪除後無法復原。")) return;
      const deleteBtn = document.getElementById("itemDelete");
      if (deleteBtn?.dataset.saving === "1") return;
      if (deleteBtn) {
        deleteBtn.dataset.saving = "1";
        deleteBtn.disabled = true;
      }
      const deletingId = editingV2ItemId;
      try {
        const items = DK.getItems().filter((x) => x.id !== deletingId);
        const result = await DK.saveItems(items);
        if (!result || !result.ok) {
          if (typeof DK.fetchV2DataFromSupabase === "function") await DK.fetchV2DataFromSupabase();
          renderV2Items();
          const reason = (result && result.error) || "正式資料刪除失敗";
          v2Show(itemMsg, "刪除失敗：" + reason);
          showCenterToast("刪除失敗，正式資料仍保留：" + reason, "error");
          return;
        }
        if (typeof DK.fetchV2DataFromSupabase === "function") await DK.fetchV2DataFromSupabase();
        if (DK.findItemById(deletingId)) {
          renderV2Items();
          v2Show(itemMsg, "刪除未完成：Supabase 仍有這筆品項");
          showCenterToast("刪除未完成，正式資料仍保留", "error");
          return;
        }
        renderV2Items();
        v2Show(itemMsg, "已從正式資料刪除");
        showCenterToast("品項已從正式資料刪除", "success");
        setTimeout(closeV2ItemEditor, 500);
      } finally {
        if (deleteBtn) {
          deleteBtn.dataset.saving = "";
          deleteBtn.disabled = false;
        }
      }
    });

    function setItemScanStatus(text) {
      const el = document.getElementById("itemScanStatus");
      if (el) el.textContent = text;
    }
    // 條碼上網查詢（UPCItemDB 免費 API，約 100 次/日）；經 CORS 代理以支援 file:// 開啟
    function lookupBarcodeOnline(barcode) {
      const upc = String(barcode).replace(/\D/g, "").slice(0, 14);
      if (upc.length < 12) return Promise.resolve(null);
      const apiUrl = "https://api.upcitemdb.com/prod/trial/lookup?upc=" + encodeURIComponent(upc);
      const url = "https://corsproxy.io/?" + encodeURIComponent(apiUrl);
      return fetch(url)
        .then((res) => res.json())
        .then((data) => {
          if (data.code !== "OK" || !data.items || data.items.length === 0) return null;
          const it = data.items[0];
          const brand = (it.brand || "").trim();
          const title = (it.title || it.description || "").trim();
          const capMatch = title.match(/(\d+)\s*GB|\b(\d+)\s*TB\b|(\d+)\s*G\b/i) || title.match(/(\d+)\s*MB\b/i);
          let spec = (it.size || "").trim();
          if (capMatch) {
            if (capMatch[1]) spec = (spec ? spec + " " : "") + capMatch[1] + "GB";
            else if (capMatch[2]) spec = (spec ? spec + " " : "") + capMatch[2] + "TB";
            else if (capMatch[3]) spec = (spec ? spec + " " : "") + capMatch[3] + "GB";
            else if (capMatch[4]) spec = (spec ? spec + " " : "") + capMatch[4] + "MB";
          }
          const brandZh = /TEAMGROUP|TEAM\s*GROUP/i.test(brand) ? "十銓" : /Kingston/i.test(brand) ? "金士頓" : /Samsung/i.test(brand) ? "三星" : /WD|Western/i.test(brand) ? "WD" : /Crucial|Micron/i.test(brand) ? "美光" : /SanDisk/i.test(brand) ? "SanDisk" : /Intel/i.test(brand) ? "Intel" : /ADATA/i.test(brand) ? "ADATA" : /Gigabyte/i.test(brand) ? "技嘉" : /MSI/i.test(brand) ? "微星" : /ASUS/i.test(brand) ? "華碩" : brand;
          let name = title;
          const capStr = (spec || "").match(/\d+\s*[GT]B|\d+\s*[GM]B/i);
          if (capStr && /VULCAN|A400|870\s*EVO|980\s*PRO|SN770|MX500|Barracuda/i.test(title)) {
            const seriesMatch = title.match(/(VULCAN\s*Z|A400|A500|870\s*EVO|980\s*PRO|990\s*PRO|SN770|MX500|Barracuda|T-Force[^0-9]*)/i) || title.match(/([A-Za-z0-9][A-Za-z0-9\s\-]{2,20}?)(?:\s*\d+\s*TB|\s*\d+\s*GB|\s*\d+G\b)/i);
            if (seriesMatch) name = (seriesMatch[1].trim() + " " + capStr[0]).trim();
          }
          if (name.length > 80) name = name.slice(0, 77) + "...";
          return { brand: brandZh || brand, name, spec: spec || ("條碼:" + upc) };
        })
        .catch(() => null);
    }
    // 型號前綴 → 品牌、系列（用於辨識後自動帶入）
    const PRODUCT_MODEL_MAP = [
      { pattern: /SA400|A400/i, brand: "金士頓", series: "A400", type: "SSD" },
      { pattern: /SA500|A500/i, brand: "金士頓", series: "A500", type: "SSD" },
      { pattern: /KC600|UV500/i, brand: "金士頓", series: "KC600", type: "SSD" },
      { pattern: /FURY|Fury/i, brand: "金士頓", series: "FURY", type: "SSD/RAM" },
      { pattern: /870\s*EVO|870EVO/i, brand: "三星", series: "870 EVO", type: "SSD" },
      { pattern: /980\s*PRO|980PRO/i, brand: "三星", series: "980 PRO", type: "SSD" },
      { pattern: /990\s*PRO|990PRO/i, brand: "三星", series: "990 PRO", type: "SSD" },
      { pattern: /WD\s*Blue|WDBlue|WDS/i, brand: "WD", series: "Blue", type: "SSD" },
      { pattern: /WD\s*Black|WDBlack/i, brand: "WD", series: "Black", type: "SSD" },
      { pattern: /SN770|SN850|SN580/i, brand: "WD", series: "SN 系列", type: "SSD" },
      { pattern: /MX500|BX500|P3|P5/i, brand: "美光", series: "Crucial", type: "SSD" },
      { pattern: /SanDisk|sandisk|Ultra|Extreme/i, brand: "SanDisk", series: "", type: "SSD" },
      { pattern: /SEAGATE|Barracuda|IronWolf/i, brand: "Seagate", series: "Barracuda", type: "HDD" },
      { pattern: /ADATA|XPG|SU800|SX8200/i, brand: "ADATA", series: "XPG", type: "SSD" },
      { pattern: /Transcend|TS\d+/i, brand: "Transcend", series: "", type: "SSD" },
      { pattern: /Team\s*Group|TEAMGROUP|T-Force/i, brand: "Team Group", series: "T-Force", type: "SSD/RAM" },
      { pattern: /Intel\s*6\d{2}[pP]|Intel\s*7\d{2}[pP]|6\d{2}[pP]|7\d{2}[pP]/i, brand: "Intel", series: "SSD", type: "SSD" },
      { pattern: /RTX\s*30|3060|3070|3080|3090/i, brand: "NVIDIA", series: "RTX 30", type: "顯卡" },
      { pattern: /RTX\s*40|4060|4070|4080|4090/i, brand: "NVIDIA", series: "RTX 40", type: "顯卡" },
      { pattern: /GTX\s*16|1650|1660/i, brand: "NVIDIA", series: "GTX 16", type: "顯卡" },
    ];
    function parseScannedText(text) {
      if (!text || typeof text !== "string") return {};
      const t = text.trim();
      const out = { spec: "", name: "", brand: "" };
      // 容量：480G、240GB、1T、2TB、512MB 等
      const capG = t.match(/(\d+)\s*[Gg](?:[Bb]?\b|\/)/);
      const capT = t.match(/(\d+)\s*[Tt][Bb]?\b/);
      const capM = t.match(/(\d+)\s*[Mm][Bb]?\b/);
      if (capG) {
        out.spec = (out.spec ? out.spec + " " : "") + capG[1] + "GB";
      } else if (capT) {
        out.spec = (out.spec ? out.spec + " " : "") + capT[1] + "TB";
      } else if (capM) {
        out.spec = (out.spec ? out.spec + " " : "") + capM[1] + "MB";
      }
      let capacityStr = out.spec || "";
      // 型號/容量一起出現：如 SA400S37/480G、XXX/240G
      const modelCap = t.match(/([A-Za-z0-9][A-Za-z0-9\-\.]+)\/(\d+)[Gg]/i);
      if (modelCap) {
        if (!capacityStr) capacityStr = modelCap[2] + "GB";
        if (!out.spec) out.spec = modelCap[2] + "GB";
        // 先比對已知型號，帶入品牌與系列
        for (const row of PRODUCT_MODEL_MAP) {
          if (row.pattern.test(modelCap[1])) {
            if (row.brand && !out.brand) out.brand = row.brand;
            const seriesPart = row.series ? row.series + " " : "";
            out.name = (seriesPart + capacityStr).trim() || modelCap[1] + "/" + modelCap[2] + "G";
            break;
          }
        }
        if (!out.name) out.name = modelCap[1] + "/" + modelCap[2] + "G";
      }
      // 若尚未有 name，再試從整段文字找已知型號
      if (!out.name) {
        for (const row of PRODUCT_MODEL_MAP) {
          if (row.pattern.test(t)) {
            if (row.brand && !out.brand) out.brand = row.brand;
            const seriesPart = row.series ? row.series + " " : "";
            out.name = (seriesPart + (capacityStr || "")).trim();
            if (out.name) break;
          }
        }
      }
      if (!out.name) {
        const modelMatch = t.match(/([A-Za-z0-9][A-Za-z0-9\-\.\/]+)/);
        if (modelMatch) out.name = modelMatch[1].replace(/\s+/g, " ").trim();
      }
      if (out.name && capacityStr && !out.spec) out.spec = capacityStr;
      // 品牌：先依型號表，再關鍵字
      if (!out.brand) {
        const brandMatch = t.match(/(kingston|金士頓|samsung|三星|wd|western digital|seagate|美光|crucial|sandisk|intel|adata|gigabyte|msi|asus|transcend|team group)/i);
        if (brandMatch) {
          const b = brandMatch[1].toLowerCase();
          if (/kingston|金士頓/.test(b)) out.brand = "金士頓";
          else if (/samsung|三星/.test(b)) out.brand = "三星";
          else if (/wd|western digital/.test(b)) out.brand = "WD";
          else if (/seagate/.test(b)) out.brand = "Seagate";
          else if (/crucial|美光/.test(b)) out.brand = "美光";
          else if (/sandisk/.test(b)) out.brand = "SanDisk";
          else if (/intel/.test(b)) out.brand = "Intel";
          else if (/adata/.test(b)) out.brand = "ADATA";
          else if (/gigabyte/.test(b)) out.brand = "技嘉";
          else if (/msi/.test(b)) out.brand = "微星";
          else if (/asus/.test(b)) out.brand = "華碩";
          else if (/transcend/.test(b)) out.brand = "Transcend";
          else if (/team group/.test(b)) out.brand = "Team Group";
          else out.brand = brandMatch[1];
        }
      }
      return out;
    }
    function handleItemScanFile(file) {
      if (!file || !file.type.startsWith("image/")) return;
      setItemScanStatus("辨識中…");
      const reader = new FileReader();
      reader.onload = function (e) {
        const dataUrl = e.target.result;
        const img = new Image();
        img.onload = function () {
          const canvas = document.createElement("canvas");
          const max = 1200;
          let w = img.width, h = img.height;
          if (w > max || h > max) {
            if (w > h) { h = Math.round(h * max / w); w = max; } else { w = Math.round(w * max / h); h = max; }
          }
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          const imageData = ctx.getImageData(0, 0, w, h);
          let barcodeText = "";
          let qrText = "";
          if (typeof window.jsQR === "function") {
            try {
              const qr = window.jsQR(imageData.data, w, h);
              if (qr && qr.data) qrText = qr.data;
            } catch (err) {}
          }
          function applyDecoded() {
          const combined = [qrText, barcodeText].filter(Boolean).join(" ").trim();
          const barcodeOnly = combined.replace(/\s/g, "");
          const isBarcodeOnly = /^\d{12,14}$/.test(barcodeOnly);
          const nameEl = getItemEditorField("itemName");
          function fillForm(parsed) {
            const parsedBrand = (parsed && parsed.brand != null) ? String(parsed.brand).trim() : "";
            const parsedName = (parsed && parsed.name != null) ? String(parsed.name).trim() : "";
            const parsedSpec = (parsed && parsed.spec != null && parsed.spec !== undefined) ? String(parsed.spec).trim() : (barcodeText ? "條碼:" + barcodeText : "");
            const merged = [parsedBrand ? parsedBrand + " " + parsedName : parsedName, parsedSpec].filter(Boolean).join(" ").trim();
            if (nameEl) nameEl.value = merged;
            try { updateItemDuplicateHint(); } catch (_) {}
          }
          if (isBarcodeOnly) {
            setItemScanStatus("正在查詢網路…");
            lookupBarcodeOnline(barcodeOnly).then(function (parsed) {
              if (parsed) {
                fillForm(parsed);
                setItemScanStatus("已從網路帶入，請核對後儲存");
              } else {
              fillForm({ brand: "", name: "", spec: "條碼:" + barcodeOnly });
                setItemScanStatus("僅辨識到條碼，網路查無商品，請手動輸入名稱／規格");
              }
            }).catch(function () {
              fillForm({ brand: "", name: "", spec: "條碼:" + barcodeOnly });
              setItemScanStatus("僅辨識到條碼，網路查詢失敗，請手動輸入名稱／規格");
            });
            return;
          }
          const parsed = parseScannedText(combined);
          fillForm(parsed);
          setItemScanStatus(combined ? "已辨識，請核對後儲存" : "未辨識到條碼／QR，可手動輸入");
        }
          if (typeof window.Quagga !== "undefined" && window.Quagga.decodeSingle) {
            window.Quagga.decodeSingle({
              src: dataUrl,
              numOfWorkers: 0,
              inputStream: { size: Math.max(w, h) },
              decoder: { readers: ["ean_reader", "ean_8_reader", "code_128_reader", "upc_reader", "upc_e_reader"] }
            }, function (result) {
              if (result && result.codeResult && result.codeResult.code) barcodeText = result.codeResult.code;
              applyDecoded();
            });
            setTimeout(applyDecoded, 2500);
          } else {
            applyDecoded();
          }
        };
        img.onerror = function () {
          setItemScanStatus("無法讀取圖片");
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    }
    document.getElementById("itemSave")?.addEventListener("click", async () => {
      if (!requirePerm("editItem")) return;
      const saveBtn = document.getElementById("itemSave");
      if (saveBtn && saveBtn.dataset.saving === "1") return;
      const nameSpec = String(getItemEditorField("itemName")?.value || "").trim();
      if (!nameSpec) return v2Show(itemMsg, "名稱／規格必填");
      const items = DK.getItems();
      const editingItem = editingV2ItemId ? DK.findItemById(editingV2ItemId) : null;
      const sku = editingItem ? editingItem.sku : generateUniqueSKU();
      const costInput = parseFloat(getItemEditorField("itemCost")?.value) || 0;
      const costUnit = canPerm("viewCost") ? costInput : undefined;
      const initialQty = Math.max(0, parseInt(getItemEditorField("itemQty")?.value, 10) || 0);
      const fundingOwner = getItemEditorField("itemFundingOwner")?.value || "hala";
      const groupId = (function () {
        const v = String((getItemEditorField("itemReplenishmentGroup") || document.getElementById("itemReplenishmentGroup"))?.value || "").trim();
        return v || null;
      })();
      const category = getItemEditorField("itemCategory")?.value;
      let systemSpec;
      try {
        systemSpec = systemPartsEditor?.encode();
      } catch (error) {
        return v2Show(itemMsg, error.message);
      }
      const payload = {
        sku,
        category,
        name: nameSpec,
        spec: systemSpec || nameSpec,
        vendor: String(getItemEditorField("itemVendor")?.value || "").trim(),
        condition: getItemEditorField("itemCondition")?.value || "USED",
        status: getItemEditorField("itemStatus")?.value || "READY",
        qty_on_hand: editingItem ? initialQty : 0,
        price_list: parseFloat(getItemEditorField("itemPriceList")?.value) || null,
        price_floor: parseFloat(getItemEditorField("itemPriceFloor")?.value) || null,
        inbound_date: getItemEditorField("itemInboundDate")?.value || null,
        reorder_point: Math.max(0, parseInt(getItemEditorField("itemReorderPoint")?.value, 10) || 0),
        replenishment_group_id: groupId,
        notes: getItemEditorField("itemNotes")?.value || "",
        updated_at: nowISO(),
      };
      if (canPerm("viewCost")) payload.cost_unit = costUnit;
      if (window.stage7IsAdminRole && window.stage7IsAdminRole()) {
        payload.exclude_from_inventory_value = !!document.getElementById("itemExcludeFromInventoryValue")?.checked;
      }

      const needsGroup = isRequiredReplenishmentCategory(category) && !groupId;
      const isAdminUser = !!(window.stage7IsAdminRole && window.stage7IsAdminRole());
      if (needsGroup && !adminForceSaveWithoutGroup) {
        if (!isAdminUser) {
          showItemReplenishmentWarn(false);
          return v2Show(itemMsg, "此品項尚未設定補貨群組。若未設定，此商品不會納入補貨提醒。請先選擇補貨規格群組。");
        }
        pendingItemSavePayload = payload;
        showItemReplenishmentWarn(true);
        return v2Show(itemMsg, "請選擇補貨群組，或明確選擇「仍然儲存」。");
      }
      adminForceSaveWithoutGroup = false;
      pendingItemSavePayload = null;
      hideItemReplenishmentWarn();

      function afterSaveSync(syncP, label) {
        if (syncP) {
          syncP.then((r) => {
            if (r && !r.ok) {
              const mapped = DK.mapReplenishmentWriteError
                ? DK.mapReplenishmentWriteError(r.error || r)
                : (r.error || "儲存失敗");
              showSyncToast(r, label);
              v2Show(itemMsg, mapped);
              return;
            }
            showSyncToast(r, label);
            refreshReplenishmentUI();
          });
        } else {
          refreshReplenishmentUI();
        }
      }

      if (editingV2ItemId) {
        const idx = items.findIndex((x) => x.id === editingV2ItemId);
        if (idx < 0) return v2Show(itemMsg, "找不到品項");
        const prevQty = items[idx].qty_on_hand;
        items[idx] = { ...items[idx], ...payload };
        if (typeof DK.applyQtyArchiveState === "function") DK.applyQtyArchiveState(items[idx], prevQty, payload.qty_on_hand);
        const saved = await DK.saveItems(items);
        if (!saved || !saved.ok) return v2Show(itemMsg, (saved && saved.error) || "品項更新失敗");
        if (window.stage7IsAdminRole && window.stage7IsAdminRole() && typeof DK.stage7InventoryItemFunding === "function") {
          const ownerToSave = !editingItem?.assembly_id && editingV2FundingLoaded && (fundingOwner === "boss" || fundingOwner === "hala")
            ? fundingOwner
            : null;
          const funding = await DK.stage7InventoryItemFunding(editingV2ItemId, ownerToSave);
          if (!funding || !funding.ok) {
            return v2Show(itemMsg, "品項已更新，但出資成本同步失敗：" + ((funding && funding.error) || "請稍後重試"));
          }
        }
        v2Show(itemMsg, "已更新，HALA／BOSS 庫存成本已同步");
        auditAction("編輯庫存", editingV2ItemId);
        afterSaveSync(Promise.resolve(saved), "品項");
      } else {
        if (saveBtn) saveBtn.dataset.saving = "1";
        payload.id = "i-" + Date.now() + "-" + Math.random().toString(36).slice(2, 9);
        payload.last_moved_at = payload.inbound_date ? payload.inbound_date + "T12:00:00Z" : null;
        payload.created_at = nowISO();
        if (typeof DK.applyQtyArchiveState === "function") DK.applyQtyArchiveState(payload, null, payload.qty_on_hand);
        items.unshift(payload);
        const syncP = DK.saveItems(items);
        const saved = await syncP;
        if (!saved || !saved.ok) {
          if (saveBtn) saveBtn.dataset.saving = "";
          return v2Show(itemMsg, (saved && saved.error) || "新增品項失敗");
        }
        if (initialQty > 0) {
          const inbound = await DK.addLedgerEntry({
            item_id: payload.id,
            type: "IN",
            qty: initialQty,
            unit_cost: costUnit,
            ref_type: "PURCHASE",
            ref_id: "",
            note: "新增品項初始入庫",
            inbound_date: payload.inbound_date || undefined,
            movement_type: "INITIAL_STOCK",
          });
          if (!inbound.ok) {
            if (saveBtn) saveBtn.dataset.saving = "";
            return v2Show(itemMsg, "品項已建立，但初始入庫失敗：" + (inbound.error || "請稍後重試"));
          }
          const inboundRow = inbound.row || inbound.data || {};
          const ledgerId = inboundRow.ledger_id || inboundRow.id;
          if (!ledgerId || typeof DK.stage7AssignInboundFunding !== "function") {
            if (saveBtn) saveBtn.dataset.saving = "";
            return v2Show(itemMsg, "品項已入庫，但無法取得出資紀錄編號，請至流水帳確認");
          }
          const funding = await DK.stage7AssignInboundFunding(ledgerId, fundingOwner);
          if (!funding.ok) {
            if (saveBtn) saveBtn.dataset.saving = "";
            return v2Show(itemMsg, "品項已入庫，但出資來源登記失敗：" + (funding.error || "請稍後重試"));
          }
        }
        const pending = window.__dkVqCreatePending;
        window.__dkVqCreatePending = null;
        if (pending) {
          const label = "已建立庫存：" + (payload.name || pending.name || "");
          v2Show(itemMsg, label);
          showCenterToast(label);
          try { if (typeof vqShowMsg === "function") vqShowMsg(label); } catch (_) {}
          setTimeout(() => { try { if (typeof vqShowMsg === "function") vqShowMsg(""); } catch (_) {} }, 3500);
        } else {
          v2Show(itemMsg, initialQty > 0 ? "已新增並完成入庫" : "已新增");
        }
        auditAction("新增庫存", payload.id);
        showSyncToast({ ok: true }, "品項");
        refreshReplenishmentUI();
        if (saveBtn) saveBtn.dataset.saving = "";
      }
      renderV2Items();
      setTimeout(closeV2ItemEditor, 800);
    });

    document.getElementById("itemReplenishmentPickGroup")?.addEventListener("click", () => {
      hideItemReplenishmentWarn();
      focusItemReplenishmentGroupSelect();
      v2Hide(itemMsg);
    });
    document.getElementById("itemReplenishmentForceSave")?.addEventListener("click", () => {
      if (!(window.stage7IsAdminRole && window.stage7IsAdminRole())) return;
      adminForceSaveWithoutGroup = true;
      document.getElementById("itemSave")?.click();
    });
    document.getElementById("btnToggleUngrouped")?.addEventListener("click", () => {
      ungroupedExpanded = !ungroupedExpanded;
      renderUngroupedItems();
    });

    // ===== 重複品項提醒（名稱／規格相似比對）=====
    const itemNameInput = getItemEditorField("itemName");
    const itemDuplicateHint = document.getElementById("itemDuplicateHint");
    const DUP_HINT_MAX = 5;

    function normalizeNameSpecText(s) {
      return String(s ?? "")
        .toLowerCase()
        .replace(/[\u3000\s]+/g, " ")
        .replace(/[()（）【】\[\]{}<>「」『』'"`~!@#$%^&*+=|\\:;,.?，。！？、／/_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    }

    function bigrams(s) {
      const t = normalizeNameSpecText(s).replace(/\s/g, "");
      if (!t) return [];
      if (t.length === 1) return [t];
      const out = [];
      for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2));
      return out;
    }

    function diceCoefficient(a, b) {
      const A = bigrams(a);
      const B = bigrams(b);
      if (A.length === 0 || B.length === 0) return 0;
      const counts = new Map();
      for (const g of A) counts.set(g, (counts.get(g) || 0) + 1);
      let overlap = 0;
      for (const g of B) {
        const c = counts.get(g) || 0;
        if (c > 0) {
          overlap++;
          counts.set(g, c - 1);
        }
      }
      return (2 * overlap) / (A.length + B.length);
    }

    function calcNameSpecSimilarity(query, target) {
      const q = normalizeNameSpecText(query);
      const t = normalizeNameSpecText(target);
      if (!q || !t) return 0;
      if (q === t) return 1;
      // 包含關係給較高分（避免只有差一點點符號）
      if (q.length >= 4 && t.includes(q)) return 0.92;
      if (t.length >= 4 && q.includes(t)) return 0.92;
      return diceCoefficient(q, t);
    }

    function getSimilarItemsByNameSpec(query, excludeId) {
      if (!window.DK || typeof DK.getEnrichedItems !== "function") return [];
      const q = String(query || "").trim();
      if (!q) return [];
      const ex = String(excludeId || "");
      const items = DK.getEnrichedItems();
      const scored = [];
      for (const it of items) {
        if (!it || !it.id) continue;
        if (ex && String(it.id) === ex) continue;
        const nameSpec = (it.name === it.spec || !String(it.spec || "").trim())
          ? (it.name || it.spec || "")
          : [it.name, it.spec].filter(Boolean).join(" ").trim();
        const score = calcNameSpecSimilarity(q, nameSpec);
        if (score >= 0.62) scored.push({ it, nameSpec, score });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, DUP_HINT_MAX);
    }

    function hideItemDuplicateHint() {
      if (!itemDuplicateHint) return;
      itemDuplicateHint.hidden = true;
      itemDuplicateHint.innerHTML = "";
    }

    function renderItemDuplicateHint(rows) {
      if (!itemDuplicateHint) return;
      if (!rows || rows.length === 0) return hideItemDuplicateHint();
      const fmtNum = (n) => (n == null || !Number.isFinite(Number(n))) ? "-" : Number(n).toLocaleString("zh-TW");
      itemDuplicateHint.hidden = false;
      itemDuplicateHint.innerHTML = `
        <div class="card" style="margin:0; padding:10px; border:1px solid rgba(0,0,0,.08); background:rgba(255,210,0,.08)">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:10px">
            <strong>重複品項提醒</strong>
            <span class="muted">最多顯示 ${DUP_HINT_MAX} 筆</span>
          </div>
          <div class="table-wrap" style="margin-top:8px">
            <table class="table">
              <thead><tr><th>名稱</th><th>品類</th><th style="text-align:right">庫存</th><th style="text-align:right" data-admin-only>成本</th><th style="text-align:right">操作</th></tr></thead>
              <tbody>
                ${rows.map(({ it, nameSpec }) => `
                  <tr>
                    <td>${v2Esc(String(nameSpec || ""))}</td>
                    <td>${v2Esc(String(it.category || ""))}</td>
                    <td style="text-align:right">${v2Esc(String(it.qty_on_hand ?? 0))}</td>
                    <td style="text-align:right" data-admin-only>${v2Esc(fmtNum(it.cost_unit))}</td>
                    <td style="text-align:right"><button type="button" class="btn btn-ghost btn-sm btn-edit-dup-item" data-id="${v2Esc(String(it.id))}">改編輯此品項</button></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    function updateItemDuplicateHint() {
      if (!itemDuplicateHint) return;
      const q = String(itemNameInput?.value || "").trim();
      if (!q) return hideItemDuplicateHint();
      const rows = getSimilarItemsByNameSpec(q, editingV2ItemId);
      if (!rows.length) return hideItemDuplicateHint();
      renderItemDuplicateHint(rows);
    }

    // 不阻止新增/編輯，只做提示
    itemNameInput?.addEventListener("input", () => {
      try { updateItemDuplicateHint(); } catch (_) { hideItemDuplicateHint(); }
    });
    itemDuplicateHint?.addEventListener("click", (e) => {
      const btn = e.target && e.target.closest ? e.target.closest(".btn-edit-dup-item") : null;
      if (!btn) return;
      const id = btn.getAttribute("data-id") || "";
      if (!id) return;
      try {
        hideItemDuplicateHint();
        openV2ItemEditor(id); // 直接切換到該品項編輯視窗，不新增新資料
      } catch (_) {}
    });
    itemsSearch?.addEventListener("input", () => { itemsPage = 1; renderV2Items(); });
    itemsCategory?.addEventListener("change", () => { itemsPage = 1; renderV2Items(); });
    itemsStatus?.addEventListener("change", () => { itemsStatusTouchedByUser = true; itemsPage = 1; renderV2Items(); });
    document.getElementById("btnDeleteSelectedItems")?.addEventListener("click", async () => {
      if (!requirePerm("deleteItem")) return;
      const checked = document.querySelectorAll("#itemsTbody .item-row-cb:checked");
      const ids = Array.from(checked).map((cb) => cb.getAttribute("data-id")).filter(Boolean);
      if (ids.length === 0) {
        alert("請先勾選要刪除的品項。");
        return;
      }
      if (!confirm("確定要刪除所選的 " + ids.length + " 筆品項？刪除後無法復原。")) return;
      const deleteBtn = document.getElementById("btnDeleteSelectedItems");
      if (deleteBtn?.dataset.saving === "1") return;
      if (deleteBtn) {
        deleteBtn.dataset.saving = "1";
        deleteBtn.disabled = true;
      }
      try {
        const items = DK.getItems().filter((x) => !ids.includes(x.id));
        const result = await DK.saveItems(items);
        if (typeof DK.fetchV2DataFromSupabase === "function") await DK.fetchV2DataFromSupabase();
        renderV2Items();
        if (!result || !result.ok) {
          const reason = (result && result.error) || "正式資料刪除失敗";
          showCenterToast("部分或全部刪除失敗，已重新載入正式資料：" + reason, "error");
          return;
        }
        const remaining = ids.filter((id) => DK.findItemById(id));
        if (remaining.length) {
          showCenterToast("有 " + remaining.length + " 筆未從正式資料刪除，已重新顯示", "error");
          return;
        }
        showCenterToast("已從正式資料刪除 " + ids.length + " 筆品項", "success");
      } finally {
        if (deleteBtn) {
          deleteBtn.dataset.saving = "";
          deleteBtn.disabled = false;
        }
      }
    });
    document.getElementById("itemsSelectAll")?.addEventListener("change", function () {
      itemsTbody?.querySelectorAll(".item-row-cb").forEach((cb) => { cb.checked = this.checked; });
    });
    itemsTbody?.addEventListener("change", function (e) {
      if (!e.target.classList.contains("item-row-cb")) return;
      const rowCbs = itemsTbody.querySelectorAll(".item-row-cb");
      const checked = itemsTbody.querySelectorAll(".item-row-cb:checked").length;
      const sel = document.getElementById("itemsSelectAll");
      if (sel) {
        sel.checked = checked === rowCbs.length;
        sel.indeterminate = checked > 0 && checked < rowCbs.length;
      }
    });
    const ledgerTbody = document.getElementById("ledgerTbody");
    const ledgerForm = document.getElementById("ledgerForm");
    const ledgerMsg = document.getElementById("ledgerMsg");
    function inboundEffectiveQty(originalId) {
      const list = DK.getLedger() || [];
      const orig = list.find((r) => String(r.id) === String(originalId));
      if (!orig) return null;
      const origQty = Number(orig.qty) || 0;
      const corrSum = list.reduce((s, r) => {
        if (String(r.corrects_ledger_id || "") !== String(originalId)) return s;
        if (String(r.movement_type || "") !== "INBOUND_CORRECTION") return s;
        return s + (Number(r.qty) || 0);
      }, 0);
      return origQty + corrSum;
    }
    function inboundEffectiveUnitCost(originalId) {
      const list = DK.getLedger() || [];
      const orig = list.find((r) => String(r.id) === String(originalId));
      if (!orig) return null;
      const latest = list
        .filter((r) =>
          String(r.corrects_ledger_id || "") === String(originalId)
          && String(r.movement_type || "") === "INBOUND_COST_CORRECTION"
        )
        .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
      if (latest.length) return Number(latest[latest.length - 1].unit_cost) || 0;
      return Number(orig.unit_cost) || 0;
    }
    function renderV2Ledger() {
      if (!ledgerTbody) return;
      const list = DK.getLedger();
      const items = DK.getItems();
      const byId = Object.fromEntries(items.map((i) => [i.id, i]));
      const pageInfo = paginateV2(list, ledgerPage, V2_PAGE_SIZE);
      ledgerPage = pageInfo.page;
      const isAdminUser = !!(window.stage7IsAdminRole && window.stage7IsAdminRole());
      ledgerTbody.innerHTML = pageInfo.pageItems.map((r) => {
        const item = byId[r.item_id];
        const baseName = item ? (item.name || item.sku || "") : String(r.item_id || "");
        const spec = item ? String(item.spec || "").trim() : "";
        const displayName = spec ? `${baseName} ${spec}` : baseName;
        const move = String(r.movement_type || "");
        const typeLabel = MOVEMENT_TYPE_LABEL[move] || LEDGER_TYPE_LABEL[r.type] || r.type;
        const biz = (r.business_date || "").toString().slice(0, 10);
        const costStatus = String(r.cost_status || "");
        const costStatusLabel = costStatus === "pending" ? "待補成本" : (move && move !== "LEGACY" ? "已確認" : "—");
        let actions = "";
        if (isAdminUser && FORMAL_INBOUND_TYPES[move]) {
          if (costStatus === "pending") {
            actions += '<button type="button" class="btn btn-ghost btn-sm inbound-confirm-cost-btn" data-id="' + v2Esc(String(r.id)) + '">補成本</button>';
          } else if (costStatus === "confirmed") {
            actions += '<button type="button" class="btn btn-ghost btn-sm inbound-correct-btn" data-id="' + v2Esc(String(r.id)) + '">更正入庫</button>';
            actions += '<button type="button" class="btn btn-ghost btn-sm inbound-cost-correct-btn" data-id="' + v2Esc(String(r.id)) + '">更正成本</button>';
          }
        }
        return `<tr><td class="nowrap">${v2Esc((r.created_at || "").toString().slice(0, 19).replace("T", " "))}</td><td class="nowrap">${v2Esc(biz)}</td><td>${v2Esc(displayName)}</td><td>${v2Esc(typeLabel)}</td><td>${r.qty}</td><td>${v2FmtNum(r.unit_cost)}</td><td>${v2Esc(costStatusLabel)}</td><td>${v2Esc(r.ref_id)}</td><td class="muted">${v2Esc(r.note)}</td><td class="table-actions">${actions}</td></tr>`;
      }).join("");

      const pager = document.getElementById("ledgerPagination");
      if (pager) {
        const cur = pageInfo.page;
        const totalPages = pageInfo.totalPages;
        const total = pageInfo.total;
        let html = `<span class="pagination-info">共 ${total} 筆，第 ${cur} / ${totalPages} 頁</span>`;
        if (totalPages > 1) {
          html += `<span class="pagination-btns"><button type="button" class="btn btn-ghost btn-sm page-btn prev" data-page="${cur - 1}" ${cur <= 1 ? "disabled" : ""}>上一頁</button>`;
          for (let p = 1; p <= totalPages; p++) {
            const active = p === cur ? " current" : "";
            html += `<button type="button" class="btn btn-ghost btn-sm page-btn${active}" data-page="${p}">${p}</button>`;
          }
          html += `<button type="button" class="btn btn-ghost btn-sm page-btn next" data-page="${cur + 1}" ${cur >= totalPages ? "disabled" : ""}>下一頁</button></span>`;
        }
        pager.innerHTML = html;
      }
    }
    document.getElementById("btnNewLedger")?.addEventListener("click", () => {
      if (!requirePerm("ledger")) return;
      const sel = document.getElementById("ledgerItemId");
      if (sel) sel.innerHTML = '<option value="">— 選擇品項 —</option>' + DK.getItems().map((i) => `<option value="${v2Esc(i.id)}">${v2Esc(i.name)}</option>`).join("");
      sel.value = "";
      const ledgerSearchInp = document.getElementById("ledgerItemIdSearch");
      if (ledgerSearchInp) ledgerSearchInp.value = "";
      document.getElementById("ledgerType").value = "IN";
      document.getElementById("ledgerFundingOwner").value = "hala";
      document.getElementById("ledgerQty").value = "1";
      document.getElementById("ledgerUnitCost").value = "";
      document.getElementById("ledgerRefType").value = "PURCHASE";
      document.getElementById("ledgerRefId").value = "";
      document.getElementById("ledgerNote").value = "";
      if (ledgerForm) ledgerForm.hidden = false;
      v2Hide(ledgerMsg);
    });
    document.getElementById("ledgerCancel")?.addEventListener("click", () => { if (ledgerForm) ledgerForm.hidden = true; v2Hide(ledgerMsg); });
    document.getElementById("ledgerType")?.addEventListener("change", (event) => {
      const ownerField = document.getElementById("ledgerFundingOwnerField");
      if (ownerField) ownerField.hidden = event.target.value !== "IN";
    });
    document.getElementById("ledgerSubmit")?.addEventListener("click", async () => {
      if (!requirePerm("ledger")) return;
      const btn = document.getElementById("ledgerSubmit");
      if (btn && btn.dataset.saving === "1") return;
      const itemId = document.getElementById("ledgerItemId")?.value;
      const type = document.getElementById("ledgerType")?.value;
      const qty = parseInt(document.getElementById("ledgerQty")?.value, 10);
      const unitCost = parseFloat(document.getElementById("ledgerUnitCost")?.value) || 0;
      const refType = document.getElementById("ledgerRefType")?.value || "";
      const refId = document.getElementById("ledgerRefId")?.value || "";
      const note = document.getElementById("ledgerNote")?.value || "";
      const fundingOwner = document.getElementById("ledgerFundingOwner")?.value || "hala";
      if (!itemId) return v2Show(ledgerMsg, "請選擇品項");
      if (!Number.isFinite(qty) || (type === "IN" && qty <= 0) || (type === "OUT" && qty <= 0)) return v2Show(ledgerMsg, "數量需大於 0");
      if (type === "IN" && unitCost < 0) return v2Show(ledgerMsg, "入庫請填單位成本");
      if (btn) btn.dataset.saving = "1";
      try {
        const result = await DK.addLedgerEntry({
          item_id: itemId,
          type,
          qty: type === "ADJUST" ? qty : Math.abs(qty),
          unit_cost: unitCost,
          ref_type: refType,
          ref_id: refId,
          note,
          movement_type: type === "IN" ? "MANUAL_IN" : (type === "OUT" ? "MANUAL_OUT" : undefined),
        });
        if (!result.ok) return v2Show(ledgerMsg, result.error || "失敗");
        const ledgerRow = result.row || result.data || {};
        const ledgerId = ledgerRow.ledger_id || ledgerRow.id;
        if (type === "IN" && ledgerId && typeof DK.stage7AssignInboundFunding === "function") {
          const funding = await DK.stage7AssignInboundFunding(ledgerId, fundingOwner);
          if (!funding.ok) return v2Show(ledgerMsg, "已入庫，但出資來源登記失敗：" + (funding.error || "請稍後重試"));
        }
        v2Show(ledgerMsg, "已寫入流水並更新品項");
        showSyncToast({ ok: true }, "流水帳");
        renderV2Ledger();
        renderV2Items();
        setTimeout(() => { if (ledgerForm) ledgerForm.hidden = true; v2Hide(ledgerMsg); }, 1000);
      } finally {
        if (btn) btn.dataset.saving = "";
      }
    });

    const inboundCorrectModal = document.getElementById("inboundCorrectModal");
    const inboundCorrectMsg = document.getElementById("inboundCorrectMsg");
    function closeInboundCorrectModal() {
      if (inboundCorrectModal) inboundCorrectModal.hidden = true;
      const idEl = document.getElementById("inboundCorrectLedgerId");
      if (idEl) idEl.value = "";
      v2Hide(inboundCorrectMsg);
    }
    function openInboundCorrectModal(ledgerId) {
      const row = (DK.getLedger() || []).find((r) => String(r.id) === String(ledgerId));
      if (!row || !FORMAL_INBOUND_TYPES[String(row.movement_type || "")]) {
        return;
      }
      const item = DK.findItemById(row.item_id);
      const eff = inboundEffectiveQty(row.id);
      const origQty = Number(row.qty) || 0;
      const corr = (Number(eff) || 0) - origQty;
      const summary = document.getElementById("inboundCorrectSummary");
      if (summary) {
        summary.innerHTML =
          "品項：" + v2Esc((item && (item.name || item.sku)) || row.item_id) + "<br>" +
          "原始入庫日期：" + v2Esc(String(row.business_date || "").slice(0, 10)) + "<br>" +
          "原始入庫數量：" + v2Esc(String(origQty)) + "<br>" +
          "原始單位成本：NT$ " + v2Esc(v2FmtNum(row.unit_cost)) + "<br>" +
          "目前累積更正：" + v2Esc(String(corr)) + "<br>" +
          "目前有效入庫數量：" + v2Esc(String(eff));
      }
      const idEl = document.getElementById("inboundCorrectLedgerId");
      if (idEl) idEl.value = String(row.id);
      const qtyEl = document.getElementById("inboundCorrectQty");
      if (qtyEl) qtyEl.value = "";
      const reasonEl = document.getElementById("inboundCorrectReason");
      if (reasonEl) reasonEl.value = "";
      if (inboundCorrectModal) inboundCorrectModal.hidden = false;
      v2Hide(inboundCorrectMsg);
    }
    ledgerTbody?.addEventListener("click", (e) => {
      const correctBtn = e.target && e.target.closest && e.target.closest(".inbound-correct-btn");
      if (correctBtn) {
        if (!requirePerm("ledger")) return;
        openInboundCorrectModal(correctBtn.getAttribute("data-id"));
        return;
      }
      const costBtn = e.target && e.target.closest && e.target.closest(".inbound-confirm-cost-btn");
      if (costBtn) {
        if (!requirePerm("ledger")) return;
        openInboundConfirmCostModal(costBtn.getAttribute("data-id"));
        return;
      }
      const costCorrectBtn = e.target && e.target.closest && e.target.closest(".inbound-cost-correct-btn");
      if (costCorrectBtn) {
        if (!requirePerm("ledger")) return;
        openInboundCostCorrectModal(costCorrectBtn.getAttribute("data-id"));
      }
    });
    document.getElementById("inboundCorrectClose")?.addEventListener("click", closeInboundCorrectModal);
    document.getElementById("inboundCorrectCancel")?.addEventListener("click", closeInboundCorrectModal);
    document.getElementById("inboundCorrectSubmit")?.addEventListener("click", async () => {
      const btn = document.getElementById("inboundCorrectSubmit");
      if (btn && btn.dataset.saving === "1") return;
      const ledgerId = document.getElementById("inboundCorrectLedgerId")?.value;
      const qty = parseFloat(document.getElementById("inboundCorrectQty")?.value);
      const reason = String(document.getElementById("inboundCorrectReason")?.value || "").trim();
      if (!ledgerId) return v2Show(inboundCorrectMsg, "找不到原始入庫");
      if (!Number.isFinite(qty) || qty === 0) return v2Show(inboundCorrectMsg, "請填本次更正數量（不可為 0）");
      if (!reason) return v2Show(inboundCorrectMsg, "請填更正原因");
      if (!window.confirm("此操作會修正庫存數量與原入庫期間的入庫金額，並永久保留更正紀錄。確定執行嗎？")) return;
      if (typeof window.stage7CorrectInbound !== "function") return v2Show(inboundCorrectMsg, "更正功能未載入");
      if (btn) btn.dataset.saving = "1";
      try {
        const res = await window.stage7CorrectInbound(ledgerId, qty, reason);
        if (!res || !res.ok) return v2Show(inboundCorrectMsg, (res && res.error) || "更正失敗");
        if (typeof DK.fetchV2DataFromSupabase === "function") {
          await (window.fetchV2DataFromSupabase ? window.fetchV2DataFromSupabase() : Promise.resolve());
        } else if (typeof window.fetchV2DataFromSupabase === "function") {
          await window.fetchV2DataFromSupabase();
        }
        v2Show(inboundCorrectMsg, "已更正入庫");
        renderV2Ledger();
        renderV2Items();
        renderV2Reports();
        setTimeout(closeInboundCorrectModal, 800);
      } finally {
        if (btn) btn.dataset.saving = "";
      }
    });

    const inboundConfirmCostModal = document.getElementById("inboundConfirmCostModal");
    const inboundConfirmCostMsg = document.getElementById("inboundConfirmCostMsg");
    function closeInboundConfirmCostModal() {
      if (inboundConfirmCostModal) inboundConfirmCostModal.hidden = true;
      const idEl = document.getElementById("inboundConfirmCostLedgerId");
      if (idEl) idEl.value = "";
      v2Hide(inboundConfirmCostMsg);
    }
    function openInboundConfirmCostModal(ledgerId) {
      const row = (DK.getLedger() || []).find((r) => String(r.id) === String(ledgerId));
      if (!row || String(row.cost_status || "") !== "pending") return;
      const item = DK.findItemById(row.item_id);
      const summary = document.getElementById("inboundConfirmCostSummary");
      if (summary) {
        summary.innerHTML =
          "品項：" + v2Esc((item && (item.name || item.sku)) || row.item_id) + "<br>" +
          "入庫日期：" + v2Esc(String(row.business_date || "").slice(0, 10)) + "<br>" +
          "入庫數量：" + v2Esc(String(row.qty));
      }
      const idEl = document.getElementById("inboundConfirmCostLedgerId");
      if (idEl) idEl.value = String(row.id);
      const costEl = document.getElementById("inboundConfirmCostValue");
      if (costEl) costEl.value = "";
      if (inboundConfirmCostModal) inboundConfirmCostModal.hidden = false;
      v2Hide(inboundConfirmCostMsg);
    }
    document.getElementById("inboundConfirmCostClose")?.addEventListener("click", closeInboundConfirmCostModal);
    document.getElementById("inboundConfirmCostCancel")?.addEventListener("click", closeInboundConfirmCostModal);
    document.getElementById("inboundConfirmCostSubmit")?.addEventListener("click", async () => {
      const btn = document.getElementById("inboundConfirmCostSubmit");
      if (btn && btn.dataset.saving === "1") return;
      const ledgerId = document.getElementById("inboundConfirmCostLedgerId")?.value;
      const cost = parseFloat(document.getElementById("inboundConfirmCostValue")?.value);
      if (!ledgerId) return v2Show(inboundConfirmCostMsg, "找不到入庫流水");
      if (!Number.isFinite(cost) || cost < 0) return v2Show(inboundConfirmCostMsg, "請填單位成本");
      if (typeof window.stage7ConfirmInboundCost !== "function") return v2Show(inboundConfirmCostMsg, "補成本功能未載入");
      if (btn) btn.dataset.saving = "1";
      try {
        const res = await window.stage7ConfirmInboundCost(ledgerId, cost);
        if (!res || !res.ok) return v2Show(inboundConfirmCostMsg, (res && res.error) || "補成本失敗");
        if (typeof window.fetchV2DataFromSupabase === "function") {
          await window.fetchV2DataFromSupabase();
        }
        v2Show(inboundConfirmCostMsg, "已補上正式入庫成本");
        renderV2Ledger();
        renderV2Reports();
        setTimeout(closeInboundConfirmCostModal, 800);
      } finally {
        if (btn) btn.dataset.saving = "";
      }
    });

    const inboundCostCorrectModal = document.getElementById("inboundCostCorrectModal");
    const inboundCostCorrectMsg = document.getElementById("inboundCostCorrectMsg");
    function closeInboundCostCorrectModal() {
      if (inboundCostCorrectModal) inboundCostCorrectModal.hidden = true;
      const idEl = document.getElementById("inboundCostCorrectLedgerId");
      if (idEl) idEl.value = "";
      v2Hide(inboundCostCorrectMsg);
    }
    function openInboundCostCorrectModal(ledgerId) {
      const row = (DK.getLedger() || []).find((r) => String(r.id) === String(ledgerId));
      if (!row || !FORMAL_INBOUND_TYPES[String(row.movement_type || "")]) return;
      if (String(row.cost_status || "") !== "confirmed") return;
      const item = DK.findItemById(row.item_id);
      const origCost = Number(row.unit_cost) || 0;
      const effCost = inboundEffectiveUnitCost(row.id);
      const summary = document.getElementById("inboundCostCorrectSummary");
      if (summary) {
        summary.innerHTML =
          "品項：" + v2Esc((item && (item.name || item.sku)) || row.item_id) + "<br>" +
          "原始入庫日期：" + v2Esc(String(row.business_date || "").slice(0, 10)) + "<br>" +
          "有效入庫數量：" + v2Esc(String(inboundEffectiveQty(row.id))) + "<br>" +
          "原始成本：NT$ " + v2Esc(v2FmtNum(origCost)) + "<br>" +
          "目前有效成本：NT$ " + v2Esc(v2FmtNum(effCost));
      }
      const idEl = document.getElementById("inboundCostCorrectLedgerId");
      if (idEl) idEl.value = String(row.id);
      const costEl = document.getElementById("inboundCostCorrectValue");
      if (costEl) costEl.value = "";
      const reasonEl = document.getElementById("inboundCostCorrectReason");
      if (reasonEl) reasonEl.value = "";
      if (inboundCostCorrectModal) inboundCostCorrectModal.hidden = false;
      v2Hide(inboundCostCorrectMsg);
    }
    document.getElementById("inboundCostCorrectClose")?.addEventListener("click", closeInboundCostCorrectModal);
    document.getElementById("inboundCostCorrectCancel")?.addEventListener("click", closeInboundCostCorrectModal);
    document.getElementById("inboundCostCorrectSubmit")?.addEventListener("click", async () => {
      const btn = document.getElementById("inboundCostCorrectSubmit");
      if (btn && btn.dataset.saving === "1") return;
      const ledgerId = document.getElementById("inboundCostCorrectLedgerId")?.value;
      const cost = parseFloat(document.getElementById("inboundCostCorrectValue")?.value);
      const reason = String(document.getElementById("inboundCostCorrectReason")?.value || "").trim();
      if (!ledgerId) return v2Show(inboundCostCorrectMsg, "找不到原始入庫");
      if (!Number.isFinite(cost) || cost < 0) return v2Show(inboundCostCorrectMsg, "請填正確單位成本");
      if (!reason) return v2Show(inboundCostCorrectMsg, "請填更正原因");
      const row = (DK.getLedger() || []).find((r) => String(r.id) === String(ledgerId));
      const origCost = row ? (Number(row.unit_cost) || 0) : 0;
      const effCost = row ? inboundEffectiveUnitCost(row.id) : 0;
      if (!window.confirm(
        "原始成本：NT$ " + v2FmtNum(origCost) +
        "\n目前有效成本：NT$ " + v2FmtNum(effCost) +
        "\n正確成本：NT$ " + v2FmtNum(cost) +
        "\n\n不會修改原始進價快照。確定執行嗎？"
      )) return;
      if (typeof window.stage7CorrectInboundCost !== "function") return v2Show(inboundCostCorrectMsg, "更正成本功能未載入");
      if (btn) btn.dataset.saving = "1";
      try {
        const res = await window.stage7CorrectInboundCost(ledgerId, cost, reason);
        if (!res || !res.ok) return v2Show(inboundCostCorrectMsg, (res && res.error) || "更正成本失敗");
        if (typeof window.fetchV2DataFromSupabase === "function") {
          await window.fetchV2DataFromSupabase();
        }
        v2Show(inboundCostCorrectMsg, "已更正入庫成本");
        renderV2Ledger();
        renderV2Items();
        renderV2Reports();
        setTimeout(closeInboundCostCorrectModal, 800);
      } finally {
        if (btn) btn.dataset.saving = "";
      }
    });

    const ordersTbody = document.getElementById("ordersTbody");
    const orderForm = document.getElementById("orderForm");
    const orderMsg = document.getElementById("orderMsg");
    const orderSearchEl = document.getElementById("orderSearch");
    const orderDateRangeEl = document.getElementById("orderDateRange");
    const orderStatusFilterEl = document.getElementById("orderStatusFilter");
    const orderLineTbody = document.getElementById("orderLineTbody");
    const orderLineItemSelect = document.getElementById("orderLineItem");
    let editingV2OrderId = null;
    let editingV2OrderVersion = null;
    let orderLineItems = [];
    let editingManualOrderLineIndex = -1;
    let orderEditorGeneration = 0;
    let pendingShopOrder = null;
    let pendingBuilderSubmission = null;
    const orderDraftFields = ["orderNo", "orderDate", "orderCustomer", "orderCustomerPhone", "orderCustomerLine", "orderSalesType", "orderCustomerSource", "orderTotalSale", "orderShipping", "orderDiscount", "orderCogs", "orderStatus", "orderPaymentStatus", "orderPayment", "orderReceivedAmount", "orderPaymentDate", "orderPaymentReference", "orderDeliveryStatus", "orderDeliveredAt", "orderDeliveryNote", "orderQuoteNote"];
    orderDraftFields.push("orderDepositAmount");
    function pendingOrderLine() {
      return !document.getElementById("orderManualBox")?.hidden && !!String(document.getElementById("orderManualName")?.value || "").trim();
    }
    function closeOrderEditor() {
      pendingShopOrder = null;
      pendingBuilderSubmission = null;
      const builderNotice = document.getElementById("orderBuilderSource");
      if (builderNotice) builderNotice.hidden = true;
      document.getElementById("shopOrderSourceBanner")?.remove();
      orderEditorGeneration++;
      if (orderForm) orderForm.hidden = true;
      window.DKScanner?.stopAuto?.();
      document.body.classList.remove("order-workspace-open");
      editingV2OrderId = null;
      window.DKOrderEditor?.close();
      orderGuard?.reset();
      clearPendingCustomerOrderLink();
      v2Hide(orderMsg);
    }
    const orderGuard = window.DKUnsaved?.register("order", {
      label: "訂單", root: orderForm,
      read: () => ({ fields: orderDraftFields.map(id => document.getElementById(id)?.value || ""), lines: orderLineItems,
        shopReview: !!document.getElementById("shopOrderReviewed")?.checked,
        manual: pendingOrderLine() ? ["orderManualName", "orderManualCategory", "orderManualVendor", "orderManualQty", "orderManualPrice", "orderManualCost", "orderManualType"].map(id => document.getElementById(id)?.value || "") : null }),
      busy: () => document.getElementById("orderSave")?.dataset.saving === "1",
      save: () => saveV2Order(), discard: closeOrderEditor
    });
    const orderReceivedAmountEl = document.getElementById("orderReceivedAmount");
    orderReceivedAmountEl?.addEventListener("blur", function () {
      const amount = Number(orderReceivedAmountEl.value);
      if (Number.isFinite(amount) && amount >= 0) orderReceivedAmountEl.value = String(amount);
    });

    // 訂單新增/編輯：客戶欄位搜尋建議（讀客戶紀錄，只帶入名稱）
    (function initOrderCustomerSuggest() {
      const inp = document.getElementById("orderCustomer");
      if (!inp) return;

      const wrap = inp.parentElement || inp;
      try { if (wrap && getComputedStyle(wrap).position === "static") wrap.style.position = "relative"; } catch (_) {}

      const dd = document.createElement("div");
      dd.className = "searchable-select-dropdown";
      dd.id = "orderCustomerSuggestDropdown";
      dd.hidden = true;
      dd.style.maxHeight = "220px";
      dd.style.overflow = "auto";
      dd.style.position = "absolute";
      dd.style.left = "0";
      dd.style.right = "0";
      dd.style.top = "100%";
      dd.style.marginTop = "6px";
      dd.style.zIndex = "50";
      (wrap || inp).appendChild(dd);

      function close() { dd.hidden = true; dd.innerHTML = ""; }
      function esc(s) { return typeof v2Esc === "function" ? v2Esc(String(s ?? "")) : String(s ?? ""); }

      function readCustomers() {
        try {
          if (typeof loadCustomerRecords === "function") return loadCustomerRecords();
          const raw = safeParse(localStorage.getItem(CUSTOMER_RECORDS_KEY), null);
          const list = Array.isArray(raw) ? raw : [];
          return list.map(crNormalize);
        } catch (_) {
          return [];
        }
      }

      function render(q) {
        const query = String(q || "").trim().toLowerCase();
        if (!query) return close();
        const list = readCustomers();
        const out = [];
        const seen = new Set();
        for (const r of list) {
          const name = String(r?.name || "").trim();
          if (!name) continue;
          const key = name.toLowerCase();
          if (seen.has(key)) continue;
          if (!key.includes(query)) continue;
          seen.add(key);
          out.push({ name, phone: String(r?.phone || ""), line: String(r?.line || ""), source: String(r?.source || "其他") });
          if (out.length >= 5) break;
        }
        if (out.length === 0) {
          dd.innerHTML = '<div class="searchable-select-empty">無符合的客戶</div>';
          dd.hidden = false;
          return;
        }
        dd.innerHTML = out
          .map((x) => `<div class="searchable-select-option" data-name="${esc(x.name)}" data-phone="${esc(x.phone)}" data-line="${esc(x.line)}">${esc(x.name)}${x.phone ? `｜${esc(x.phone)}` : ""}</div>`)
          .join("");
        dd.hidden = false;
      }

      inp.addEventListener("input", () => render(inp.value));
      inp.addEventListener("focus", () => render(inp.value));
      inp.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); close(); } });
      inp.addEventListener("blur", () => setTimeout(close, 180));
      dd.addEventListener("mousedown", (e) => {
        const opt = e.target && e.target.closest ? e.target.closest(".searchable-select-option") : null;
        if (!opt) return;
        e.preventDefault();
        const name = opt.getAttribute("data-name") || "";
        inp.value = name;
        const phone = document.getElementById("orderCustomerPhone");
        const line = document.getElementById("orderCustomerLine");
        if (phone) phone.value = opt.getAttribute("data-phone") || "";
        if (line) line.value = opt.getAttribute("data-line") || "";
        close();
      });
      document.addEventListener("click", (e) => {
        if (dd.hidden) return;
        const t = e.target;
        if (t === inp || (wrap && wrap.contains(t)) || dd.contains(t)) return;
        close();
      });
    })();

    function clearPendingCustomerOrderLink() {
      try { sessionStorage.removeItem(PENDING_CUSTOMER_ORDER_LINK_KEY); } catch (_) {}
    }

    function consumeCreateOrderFromCustomerIfAny() {
      let raw = null;
      try { raw = sessionStorage.getItem(CREATE_ORDER_FROM_CUSTOMER_KEY); } catch (_) { raw = null; }
      if (!raw) {
        clearPendingCustomerOrderLink();
        return;
      }
      const data = safeParse(raw, null);
      try { sessionStorage.removeItem(CREATE_ORDER_FROM_CUSTOMER_KEY); } catch (_) {}
      if (!data || typeof data !== "object") {
        clearPendingCustomerOrderLink();
        return;
      }
      const customerId = String(data.customerId || "");
      if (customerId) {
        try { sessionStorage.setItem(PENDING_CUSTOMER_ORDER_LINK_KEY, JSON.stringify({ customerId })); } catch (_) {}
      } else {
        clearPendingCustomerOrderLink();
      }
      const name = String(data.name || "");
      const amount = Number(data.amount) || 0;
      const note = String(data.note || "");
      const customerEl = document.getElementById("orderCustomer");
      const saleEl = document.getElementById("orderTotalSale");
      if (customerEl) customerEl.value = name;
      if (saleEl && ((parseFloat(saleEl.value) || 0) === 0)) saleEl.value = String(amount || 0);
      // 訂單表單本身沒有 note 欄位；先把轉單備註顯示在 orderMsg，讓你可直接複製
      if (orderMsg && note) {
        orderMsg.hidden = false;
        orderMsg.textContent = "（轉單帶入）備註：\n" + note;
      }
      try { updateV2OrderGrossDisplay(); } catch (_) {}
    }

    let builderSubmissionRows = [];
    function builderSubmissionEsc(v){ return v2Esc(String(v ?? "")); }
    async function loadBuilderSubmissions(){
      const host=document.getElementById("builderSubmissionsList"),msg=document.getElementById("builderSubmissionsMsg"),count=document.getElementById("builderSubmissionCount");
      if(!host||typeof window.stage7ListBuilderSubmissions!=="function") return;
      if(msg) msg.textContent="載入中…";
      const res=await window.stage7ListBuilderSubmissions(100);
      if(!res?.ok){ if(msg) msg.textContent="無法載入客人配單："+String(res?.error||"未知錯誤"); return; }
      const body=res.data&&typeof res.data==="object"?res.data:{};
      builderSubmissionRows=Array.isArray(body.submissions)?body.submissions:[];
      const active=builderSubmissionRows.filter(x=>["new","reviewing"].includes(String(x.status||"new")));
      if(count) count.textContent=String(active.length);
      if(msg) msg.textContent=active.length?"":"目前沒有待審核配單。";
      host.innerHTML=active.map(row=>{
        const p=row.payload||{},items=Array.isArray(p.items)?p.items:[],total=Number(p.total)||items.reduce((n,x)=>n+(Number(x.unit_price)||0)*(Number(x.qty)||1),0);
        return '<article class="section-card-soft" data-builder-id="'+builderSubmissionEsc(row.id)+'"><div class="section-head"><div><strong>'+builderSubmissionEsc(row.build_no)+'</strong><div class="muted small">'+builderSubmissionEsc(new Date(row.created_at).toLocaleString("zh-TW"))+'｜'+items.length+' 項｜NT$ '+v2FmtNum(total)+'</div></div><div class="actions"><button type="button" class="btn btn-primary btn-sm builder-to-order" data-id="'+builderSubmissionEsc(row.id)+'">轉成訂單</button><button type="button" class="btn btn-ghost btn-sm builder-cancel" data-id="'+builderSubmissionEsc(row.id)+'">取消</button></div></div><div class="muted small">'+items.map(x=>builderSubmissionEsc((x.category||"零件")+'：'+(x.name||"")+' × '+(Number(x.qty)||1))).join("｜")+'</div><p class="muted small">'+builderSubmissionEsc(window.DKBuilderOrderOptions?.describe(p)||'')+'</p></article>';
      }).join("");
    }
    function matchBuilderLineToInventory(line){
      const products=DK.getItems().filter(i=>typeof DK.isSellableOnHand==="function"?DK.isSellableOnHand(i):Number(i.qty_on_hand)>0);
      const productId=String(line.product_id||"");
      const name=String(line.name||"").trim().toLowerCase();
      const exact=products.find(i=>String(i.id)===productId)||products.find(i=>String(i.name||"").trim().toLowerCase()===name);
      return exact||null;
    }
    function convertBuilderSubmissionToOrder(id){
      const row=builderSubmissionRows.find(x=>String(x.id)===String(id)); if(!row || !["new","reviewing"].includes(row.status || "new")) return;
      if (!requirePerm("orders")) return;
      if (orderGuard?.dirty() || document.getElementById("orderSave")?.dataset.saving === "1") {
        orderForm?.scrollIntoView?.({ block: "start" });
        return showCenterToast("請先儲存或關閉目前編輯中的訂單，再轉入其他配單。", "warning");
      }
      const p = row.payload || {};
      const items = Array.isArray(p.items) ? p.items.filter(line => line?.line_key !== "box_shipping" && line?.name) : [];
      if (!items.length) return showCenterToast("這筆配單沒有可帶入的零件。", "warning");
      openV2OrderEditor(null);
      const assignedStock = new Map();
      orderLineItems=items.map((line,idx)=>{
        const stock=matchBuilderLineToInventory(line),qty=Math.max(1,Number(line.qty)||1),price=Number(line.unit_price)||0;
        const assigned = assignedStock.get(stock?.id) || 0;
        if (stock && Number(stock.qty_on_hand) >= assigned + qty) {
          assignedStock.set(stock.id, assigned + qty);
          return {line_key:String(line.line_key||("builder_"+idx)),fulfillment_type:"inventory",item_id:stock.id,sku:stock.sku,name:stock.name,spec:stock.spec||"",category:String(stock.category||line.category||""),qty,unit_price:price,quote_unit_price:price,cost_unit:canPerm("viewCost")?(Number(stock.cost_unit)||0):undefined};
        }
        return {line_key:String(line.line_key||("builder_"+idx)),fulfillment_type:"procurement",item_id:null,sku:"",name:String(line.name||""),spec:"",category:String(line.category||""),qty,unit_price:price,quote_unit_price:price,cost_unit:0,preferred_vendor:"",builder_product_id:String(line.product_id||"")};
      });
      const shipping=document.getElementById("orderShipping");if(shipping)shipping.value=String(window.DKBuilderOrderOptions?.fee(p)||0);
      const sales=document.getElementById("orderSalesType");if(sales)sales.value="整機";
      const note=document.getElementById("orderQuoteNote");if(note)note.value="來源配單："+String(row.build_no||"")+"\n"+(window.DKBuilderOrderOptions?.describe(p)||"");
      pendingBuilderSubmission = { id: row.id };
      renderOrderLineTbody();
      updateOrderTotalsFromLines();
      const notice = document.getElementById("orderBuilderSource");
      const stocked = orderLineItems.filter(line => line.fulfillment_type === "inventory").length;
      if (notice) {
        notice.textContent = "已帶入 " + row.build_no + "｜現有庫存 " + stocked + " 項，需採購 " + (orderLineItems.length - stocked) + " 項。請填客戶姓名和來源、核對品項後，按「儲存訂單」。";
        notice.hidden = false;
      }
      orderForm?.scrollIntoView?.({ block: "start" });
      document.getElementById("orderCustomer")?.focus?.({ preventScroll: true });
      showCenterToast("配單已帶入訂單編輯，請核對後儲存。", "success");
    }
    document.getElementById("builderSubmissionsRefresh")?.addEventListener("click",()=>loadBuilderSubmissions());
    document.getElementById("builderSubmissionsList")?.addEventListener("click",async(e)=>{
      const to=e.target.closest(".builder-to-order");if(to){convertBuilderSubmissionToOrder(to.dataset.id);return;}
      const cancel=e.target.closest(".builder-cancel");if(cancel&&confirm("確定取消這筆客人配單？")){const r=await window.stage7SetBuilderSubmissionStatus(cancel.dataset.id,"cancelled",null);if(!r?.ok)alert("取消失敗："+String(r?.error||"未知錯誤"));else loadBuilderSubmissions();}
    });
    window.addEventListener("dk:v2-tab-changed",(e)=>{if(e?.detail?.tab==="orders")loadBuilderSubmissions();});

    function getOrderDateStr(o) {
      if (typeof DK.orderBusinessDate === "function") return DK.orderBusinessDate(o);
      const dateCol = o && o.date != null ? String(o.date).slice(0, 10) : "";
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateCol)) return dateCol;
      return (o.created_at || "").toString().slice(0, 10);
    }
    function getFilteredOrders() {
      let list = DK.getOrders().map(DK.enrichOrder);
      const q = (orderSearchEl?.value || "").trim().toLowerCase();
      const range = orderDateRangeEl?.value || "";
      const statusFilter = orderStatusFilterEl?.value || "";
      if(window.DKRecordHistory) return window.DKRecordHistory.filter(list,{type:"order",view:document.getElementById("orderHistoryView")?.value||"active",query:q,status:q?"":statusFilter}).filter(o=>{
        // An explicit search covers historical dates as well as active records.
        if(q||!range)return true;
        const now=new Date(),start=new Date(now),end=new Date(now);
        if(range==="month"){start.setDate(1);end.setMonth(end.getMonth()+1,0);}
        else if(range==="week"){start.setDate(start.getDate()-(start.getDay()||7)+1);end.setTime(start.getTime());end.setDate(end.getDate()+6);}
        else return true;
        const ymd=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
        return getOrderDateStr(o)>=ymd(start)&&getOrderDateStr(o)<=ymd(end);
      });
      if (q) {
        list = list.filter((o) =>
          [o.order_no, o.customer_name].some((v) => String(v || "").toLowerCase().includes(q))
        );
      }
      if (range) {
        const now = new Date();
        let fromStr, toStr;
        if (range === "month") {
          const y = now.getFullYear(), m = now.getMonth();
          fromStr = new Date(y, m, 1).toISOString().slice(0, 10);
          toStr = new Date(y, m + 1, 0).toISOString().slice(0, 10);
        } else if (range === "week") {
          const day = now.getDay();
          const start = new Date(now);
          start.setDate(now.getDate() - (day === 0 ? 6 : day - 1));
          start.setHours(0, 0, 0, 0);
          fromStr = start.toISOString().slice(0, 10);
          const end = new Date(start);
          end.setDate(start.getDate() + 6);
          toStr = end.toISOString().slice(0, 10);
        }
        if (fromStr && toStr) {
          list = list.filter((o) => {
            const d = getOrderDateStr(o);
            return d >= fromStr && d <= toStr;
          });
        }
      }
      if (statusFilter) list = list.filter((o) => o.status === statusFilter);
      return list;
    }

    /** 將品項 select 改為可關鍵字搜尋：依名稱／編號／規格過濾，點選後寫回 select 的 value。opts.showQty 時選單顯示庫存剩餘數量；opts.showCost 時顯示單位成本；opts.sellableOnly 只顯示 qty_on_hand > 0 */
    function makeSearchableItemSelect(selectId, searchInputId, dropdownId, opts) {
      opts = opts || {};
      const select = document.getElementById(selectId);
      const input = document.getElementById(searchInputId);
      const dropdown = document.getElementById(dropdownId);
      if (!select || !input || !dropdown) return;
      function isSellable(i) {
        if (typeof DK.isSellableOnHand === "function") return DK.isSellableOnHand(i);
        const qty = Number(i?.qty_on_hand);
        return Number.isFinite(qty) && qty > 0;
      }
      const normalizeSearch = value => String(value || "").trim().normalize("NFKC").toLowerCase();
      function getFiltered() {
        const q = (input.value || "").trim().toLowerCase();
        let items = DK.getItems();
        // 訂單新增明細：只顯示實際可售數量 > 0（0／負數／無效都不出現）
        if (opts.sellableOnly) {
          items = items.filter(isSellable);
        } else if (opts.hideZeroQty) {
          items = items.filter(isSellable);
        }
        if (!q) return items;
        if (opts.orderCatalog) {
          const terms = normalizeSearch(q).split(/\s+/);
          return items.filter(item => {
            const searchable = normalizeSearch([item.name, item.sku, item.spec, item.category].join(" "));
            return terms.every(term => searchable.includes(term));
          });
        }
        return items.filter((i) =>
          String(i.name || "").toLowerCase().includes(q) ||
          String(i.sku || "").toLowerCase().includes(q) ||
          String(i.spec || "").toLowerCase().includes(q)
        );
      }
      let catalog;
      let catalogRequest;
      let catalogResults = [];
      function suggestedPriceLabel(value) {
        const price = Number(value);
        return Number.isFinite(price) && price > 0 ? "建議售價 NT$" + v2FmtNum(price) : "建議售價未設定";
      }
      function categoryBadge(category) {
        return `<span class="order-search-category">${v2Esc(category)}</span>`;
      }
      function showCatalog() {
        const query = input.value.trim().normalize("NFKC").toLowerCase();
        catalogResults = [];
        if (!query || !opts.orderCatalog) return;
        if (!catalog) {
          if (!catalogRequest) {
            catalogRequest = fetch("./data/builder-catalog.json", {cache:"no-cache"})
              .then(response => {
                if (!response.ok) throw new Error("catalog");
                return response.json();
              }).then(data => {
                if (data.schemaVersion !== 1 || !Array.isArray(data.products) || !window.DKCatalogPricePolicy) throw new Error("catalog");
                const categories = new Map((data.categories || []).map(category => [Number(category.id), category.name]));
                catalog = data.products.filter(window.DKCatalogPricePolicy.accepts).map(product => ({
                  ...product, categoryName: categories.get(Number(product.category))
                })).filter(product => product.name && product.categoryName);
                if (!dropdown.hidden && document.activeElement === input) render();
              }).catch(() => {
                if (!dropdown.hidden && document.activeElement === input) {
                  dropdown.insertAdjacentHTML("beforeend", '<div class="searchable-select-empty">線上估價暫時無法載入，可使用手動新增。</div>');
                }
              }).finally(() => { catalogRequest = null; });
          }
          dropdown.insertAdjacentHTML("beforeend", '<div class="searchable-select-empty">正在載入線上估價品項…</div>');
          return;
        }
        const terms = query.split(/\s+/);
        const systemIntent = /套裝主機|品牌主機|整機|電腦主機|桌上型電腦|主機(?!板)|筆電|筆記型電腦|酷\s*!?\s*pc/.test(query);
        const memoryIntent = /記憶體|\bram\b/.test(query)
          || (terms.some(term => /^ddr[345]$/.test(term)) && terms.some(term => /^\d+gb?$/.test(term)));
        const stockNames = new Set(DK.getItems().filter(isSellable).map(item => normalizeSearch(item.name)));
        const matches = [];
        for (const product of catalog) {
          const name = normalizeSearch(product.name);
          const category = normalizeSearch(product.categoryName);
          if (!terms.every(term => name.includes(term) || category.includes(term))) continue;
          const isSystem = /^(品牌主機|套裝主機|筆電與平板)$/.test(category);
          let rank = 1;
          if (name === query || (systemIntent && isSystem) || (!systemIntent && memoryIntent && category === "記憶體")) rank = 0;
          else if (isSystem) rank = 2;
          matches.push({product, rank});
        }
        catalogResults = matches.sort((a, b) => a.rank - b.rank).slice(0, 40).map(match => match.product);
        if (!catalogResults.length) return;
        if (!getFiltered().length) dropdown.replaceChildren();
        dropdown.insertAdjacentHTML("beforeend", catalogResults.map((product, index) => {
          const possibleMatch = stockNames.has(normalizeSearch(product.name));
          const status = possibleMatch ? "請核對上方庫存" : "未配對庫存・需採購";
          return `<button type="button" role="option" class="searchable-select-option order-catalog-option ${possibleMatch ? "order-catalog-check" : "order-catalog-procure"}" data-catalog-index="${index}">${categoryBadge(product.categoryName)} ${v2Esc(product.name)} <strong>${status}</strong> <span class="product-suggested-price">${v2Esc(suggestedPriceLabel(product.price))}</span></button>`;
        }).join(""));
      }
      function render() {
        const list = getFiltered();
        if (list.length === 0) {
          const emptyMsg = opts.sellableOnly
            ? "目前沒有可用庫存"
            : opts.hideZeroQty
            ? "找不到有庫存的品項，可使用『新增品項』建立。"
            : "無符合的品項";
          dropdown.innerHTML = `<div class="searchable-select-empty">${emptyMsg}</div>`;
        } else if (opts.showQty || opts.showCost) {
          dropdown.innerHTML = list.map((i) => {
            const archived = typeof DK.isItemArchived === "function" && DK.isItemArchived(i);
            const name = (i.name || "") + (i.spec ? " (" + (i.spec || "") + ")" : "");
            const qty = Number(i.qty_on_hand);
            const qtyLabel = Number.isFinite(qty) ? qty : "-";
        const hasCost = opts.showCost && canPerm("viewCost") && i.cost_unit != null && i.cost_unit !== "";
            const costNum = hasCost ? (Number(i.cost_unit) || 0) : null;
            const stockFull = "剩餘 " + qtyLabel + (archived ? " · 已封存" : "");
            const costFull = costNum != null ? ("成本 NT$" + v2FmtNum(costNum)) : "";
            const compact = costNum != null
              ? ("剩 " + qtyLabel + "｜NT$" + v2FmtNum(costNum))
              : ("剩 " + qtyLabel);
            const suggestion = opts.orderCatalog ? suggestedPriceLabel(i.price_list) : "";
            const category = opts.orderCatalog ? String(i.category || "").trim() || "未分類" : "";
            const aria = [category, name, stockFull, costFull, suggestion].filter(Boolean).join("，");
            const zeroClass = Number.isFinite(qty) && qty <= 0 ? " qty-zero" : "";
            return `<div class="searchable-select-option searchable-select-option--meta${zeroClass}" role="option" data-id="${v2Esc(i.id)}" data-name="${v2Esc(i.name || "")}" title="${v2Esc(name)}" aria-label="${v2Esc(aria)}"><div class="product-main">${category ? categoryBadge(category) : ""}<span class="product-name">${v2Esc(name)}</span></div><div class="product-meta"><span class="product-meta-full">${opts.showQty ? `<span class="product-stock">${v2Esc(stockFull)}</span>` : ""}${opts.showCost && costFull ? `<span class="product-cost">${v2Esc(costFull)}</span>` : ""}</span><span class="product-meta-compact">${v2Esc(compact)}</span>${suggestion ? `<span class="product-suggested-price">${v2Esc(suggestion)}</span>` : ""}</div></div>`;
          }).join("");
        } else {
          dropdown.innerHTML = list.map((i) => {
            let label = (i.name || "") + (i.spec ? " (" + (i.spec || "") + ")" : "");
            const qty = Number(i.qty_on_hand);
            if (opts.showQty) label += " · 剩餘 " + (Number.isFinite(qty) ? qty : "-");
            if (opts.showCost && canPerm("viewCost") && (i.cost_unit != null && i.cost_unit !== "")) label += " · 成本 " + v2FmtNum(Number(i.cost_unit) || 0);
            const zeroClass = Number.isFinite(qty) && qty === 0 ? " qty-zero" : "";
            return `<div class="searchable-select-option${zeroClass}" data-id="${v2Esc(i.id)}" data-name="${v2Esc(i.name || "")}">${v2Esc(label)}</div>`;
          }).join("");
        }
        dropdown.hidden = false;
        showCatalog();
      }
      function pick(itemId, displayName) {
        if (itemId && ![...select.options].some((o) => o.value === itemId)) {
          const opt = document.createElement("option");
          opt.value = itemId;
          opt.textContent = displayName || itemId;
          select.appendChild(opt);
        }
        select.value = itemId;
        input.value = displayName || "";
        dropdown.hidden = true;
        if (typeof opts.onPick === "function") opts.onPick(itemId);
      }
      input.addEventListener("focus", () => render());
      input.addEventListener("input", () => { select.value = ""; render(); });
      dropdown.addEventListener("click", event => {
        const option = event.target.closest("[data-catalog-index]");
        if (!option || !opts.orderCatalog) return;
        const product = catalogResults[Number(option.dataset.catalogIndex)];
        if (product && opts.orderCatalog(product)) { dropdown.hidden = true; select.value = ""; input.value = ""; }
      });
      input.addEventListener("blur", () => setTimeout(() => { dropdown.hidden = true; }, 180));
      dropdown.addEventListener("mousedown", (e) => {
        const opt = e.target.closest(".searchable-select-option");
        if (opt?.hasAttribute("data-catalog-index")) { e.preventDefault(); return; }
        if (opt) { e.preventDefault(); pick(opt.getAttribute("data-id"), opt.getAttribute("data-name")); }
      });
    }

    function profitNumberClass(n) {
      const v = Number(n);
      if (!Number.isFinite(v) || v === 0) return "neutral-number";
      return v > 0 ? "positive-number" : "negative-number";
    }
    function orderStatusBadgeClass(status) {
      const s = String(status || "").trim();
      if (s === "completed") return "status-badge status-success";
      if (s === "negotiating") return "status-badge status-muted";
      if (s === "confirmed") return "status-badge status-info";
      if (s === "pending") return "status-badge status-warning";
      if (s === "refunded") return "status-badge status-danger";
      if (s === "paid" || s === "shipped") return "status-badge status-info";
      return "status-badge status-muted";
    }
    function orderPaymentStatusMeta(status) {
      const s = String(status || "unpaid").trim();
      if (s === "paid") return { label: "已收款", className: "status-success" };
      if (s === "partial") return { label: "部分收款", className: "status-warning" };
      return { label: "未收款", className: "status-danger" };
    }
    function orderPaymentMethodMeta(method) {
      const m = String(method || "transfer").trim();
      if (m === "cash") return { label: "現金", className: "status-success" };
      if (m === "card") return { label: "刷卡", className: "status-purple" };
      return { label: "轉帳", className: "status-info" };
    }

    function pendingLinkedPurchases(orderId) {
      return window.DKPurchaseBatch?.pendingForOrder(orderId, DK.loadPurchaseOrdersRaw?.(false) || []) || [];
    }
    function pendingPurchaseMessage(rows) {
      return "叫貨單「" + rows.map(row => row.order.orderNo || row.order.id).join("、") + "」仍有 " + rows.reduce((n,row) => n + row.items.length, 0) + " 項未登記到貨，請先核對並登記到貨，再完成訂單。";
    }

    function orderProcurementStatusMeta(order, purchaseOrders) {
      if (["lost","cancelled"].includes(order?.status)) return {label:"已結案",className:"status-muted"};
      if (order?.status === "completed" && window.DKPurchaseBatch?.pendingForOrder(order.id, purchaseOrders).length)
        return { label: "已完成・到貨待核對", className: "status-warning" };
      const lines = (Array.isArray(order?.items) ? order.items : []).filter((line) => line && typeof line === "object");
      const procurementLines = lines.filter((line) => String(line.fulfillment_type || line.fulfillmentType || "") === "procurement");
      const sourceId = String(order?.id || "");
      const linked = (Array.isArray(purchaseOrders) ? purchaseOrders : []).filter(row => row && !row.deletedAt && !row.deleted_at && row.status !== "cancelled" && String(row.sourceSalesOrderId || row.source_sales_order_id || "") === sourceId);
      const receivedKeys = new Set(linked.flatMap(row => row.items || []).filter(it => it.procurementStatus === "received").map(it => String(it.sourceSalesOrderLineKey || it.id)));
      const pendingKeys = new Set(procurementLines.map((line,i) => String(line.line_key || line.lineKey || line.id || "line-"+i)));
      for (const row of window.DKPurchaseBatch?.pendingForOrder(sourceId,purchaseOrders) || []) for (const it of row.items) pendingKeys.add(String(it.sourceSalesOrderLineKey || it.id));
      const pending = pendingKeys.size;
      const received = [...receivedKeys].filter(key => !pendingKeys.has(key)).length;
      if (!pending) return received ? {label:"已到貨 "+received+" 項",className:"status-success"} : {label:"不需叫貨",className:"status-muted"};
      return { label: (received ? "到貨 " + received + "/" + (received + pending) : "待採購 " + pending + " 項") + "・待核對 " + pending + " 項", className: "status-warning" };
    }

    function orderDueSummaryCell(o) {
      const due = window.DKOrderPayment?.summary(o).due ?? Math.max(0, (Number(o.total_sale) || 0) + (Number(o.shipping_income) || 0) - (Number(o.discount) || 0));
      return '<strong>' + v2FmtNum(due) + '</strong><small class="order-due-breakdown">售價 ' + v2FmtNum(o.total_sale) + '｜運費 ' + v2FmtNum(o.shipping_income) + '｜折扣 ' + v2FmtNum(o.discount) + '</small>';
    }
    function renderV2Orders() {
      if (!ordersTbody) return;
      const list = getFilteredOrders();
      const pageInfo = paginateV2(list, ordersPage, V2_PAGE_SIZE);
      ordersPage = pageInfo.page;
      const todayStr = (DK.todayStr && DK.todayStr()) || new Date().toISOString().slice(0, 10);
      const allOrders = (DK.getOrders && DK.getOrders().map(DK.enrichOrder)) || [];
      const purchaseOrders = (DK.loadPurchaseOrdersRaw && DK.loadPurchaseOrdersRaw(false)) || [];
      const todayOrders = allOrders.filter((o) => getOrderDateStr(o) === todayStr && o.status === "completed");
      const todayRevenue = todayOrders.reduce((s, o) => s + (Number(o.total_sale) || 0), 0);
      const todayProfit = todayOrders.reduce((s, o) => s + (Number(o.gross_profit) || 0), 0);
      const pendingShip = allOrders.filter((o) => o.status === "paid" || o.status === "pending").length;
      const kpiEl = document.getElementById("orderTodayKpi");
      if (kpiEl) {
        const pCls = profitNumberClass(todayProfit);
        const pSurf = Number(todayProfit) > 0 ? "surface-success" : (Number(todayProfit) < 0 ? "surface-danger" : "surface-neutral");
        kpiEl.innerHTML =
          '<div class="kpi-card surface-info"><span class="kpi-icon" aria-hidden="true">🧾</span><div class="kpi-label">今日訂單數</div><div class="kpi-value neutral-number">' + todayOrders.length + "</div></div>" +
          '<div class="kpi-card surface-success"><span class="kpi-icon" aria-hidden="true">💰</span><div class="kpi-label">今日營收</div><div class="kpi-value neutral-number">NT$ ' + v2FmtNum(todayRevenue) + "</div></div>" +
          '<div class="kpi-card ' + pSurf + '" data-admin-only><span class="kpi-icon" aria-hidden="true">📈</span><div class="kpi-label">今日毛利</div><div class="kpi-value ' + pCls + '">NT$ ' + v2FmtNum(todayProfit) + "</div></div>" +
          '<div class="kpi-card surface-warning"><span class="kpi-icon" aria-hidden="true">🚚</span><div class="kpi-label">待出貨／待處理</div><div class="kpi-value neutral-number">' + pendingShip + "</div></div>";
      }
      const now = new Date();
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
      const monthOrders = allOrders.filter((o) => {
        if (["refunded","lost","cancelled"].includes(o.status)) return false;
        const d = String(getOrderDateStr(o) || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
        const dt = new Date(d + "T00:00:00");
        return dt >= monthStart && dt < nextMonthStart;
      });
      const typeCounts = { machine: 0, repair: 0, upgrade: 0, other: 0 };
      monthOrders.forEach((o) => {
        const type = String(o.salesType || o.sales_type || "").trim();
        if (type === "整機") typeCounts.machine += 1;
        else if (type === "維修／服務" || type === "維修") typeCounts.repair += 1;
        else if (type === "零件升級") typeCounts.upgrade += 1;
        else typeCounts.other += 1;
      });
      const typeHost = document.getElementById("orderMonthlyTypeStats");
      if (typeHost) {
        const rows = [["總訂單", monthOrders.length, "total"], ["整機", typeCounts.machine, "machine"], ["維修", typeCounts.repair, "repair"], ["零件升級", typeCounts.upgrade, "upgrade"], ["其他", typeCounts.other, "other"]];
        typeHost.innerHTML = rows.map((r) => '<button type="button" class="order-monthly-stat" data-order-series="' + r[2] + '" aria-pressed="false"><span class="order-monthly-stat__label">' + v2Esc(r[0]) + '</span><span class="order-monthly-stat__value">' + r[1] + ' <span class="muted small">筆</span></span></button>').join("");
      }
      window.DKOrderTrend?.render(document.getElementById("orderMonthlyTrend"), allOrders, { today: todayStr, dateOf: getOrderDateStr });
      const sourceCounts = new Map();
      monthOrders.forEach((o) => {
        const source = String(o.customer_source || "未填寫").trim() || "未填寫";
        sourceCounts.set(source, (sourceCounts.get(source) || 0) + 1);
      });
      const sourceRows = Array.from(sourceCounts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant"));
      const sourceHost = document.getElementById("orderMonthlySourceStats");
      if (sourceHost) sourceHost.innerHTML = sourceRows.length
        ? sourceRows.map((r) => '<span class="order-monthly-source-chip">' + v2Esc(r[0]) + ' <strong>' + r[1] + '</strong></span>').join("")
        : '<span class="muted small">本月尚無訂單</span>';
      ordersTbody.innerHTML = pageInfo.pageItems.map((o) => {
        const margin = o.gross_margin != null ? (o.gross_margin * 100).toFixed(1) + "%" : "-";
        const statusKey = (o.status && ORDER_STATUS_LABEL[o.status]) ? o.status : "pending";
        const statusClass = orderStatusBadgeClass(statusKey) + " status-pill";
        const paymentStatus = orderPaymentStatusMeta(o.payment_status);
        const paymentMethod = orderPaymentMethodMeta(o.payment_method);
        const procurementStatus = orderProcurementStatusMeta(o, purchaseOrders);
        const closed=["lost","cancelled"].includes(statusKey);
        const canQuickComplete = !closed && statusKey !== "completed" && statusKey !== "refunded";
        const statusTag = canQuickComplete
          ? `<button type="button" class="${statusClass} order-quick-status-btn" data-order-quick="complete" data-id="${v2Esc(o.id)}" title="點一下改為已完成">${v2Esc(ORDER_STATUS_LABEL[o.status] || o.status)}</button>`
          : `<span class="${statusClass}">${v2Esc(ORDER_STATUS_LABEL[o.status] || o.status)}</span>`;
        const paymentTag = !closed && o.payment_status !== "paid"
          ? `<button type="button" class="status-badge ${paymentStatus.className} order-quick-status-btn" data-order-quick="payment" data-id="${v2Esc(o.id)}" title="點一下改為已收款">${v2Esc(paymentStatus.label)}</button>`
          : `<span class="status-badge ${paymentStatus.className}">${v2Esc(paymentStatus.label)}</span>`;
        const deliveryTag = closed ? '<span class="status-badge status-muted">不需交付</span>' : o.delivery_status !== "delivered"
          ? `<button type="button" class="status-badge status-warning order-quick-status-btn" data-order-quick="delivery" data-id="${v2Esc(o.id)}" title="點一下改為已交付">未交付</button>`
          : `<span class="status-badge status-success">已交付</span>`;
        const profitCls = profitNumberClass(o.gross_profit);
        return `<tr>
          <td class="nowrap table-primary">${v2Esc(o.order_no)}</td>
          <td class="table-primary">${v2Esc(o.customer_name)}</td>
          <td class="table-number neutral-number">${orderDueSummaryCell(o)}</td>
          <td class="table-number neutral-number">${v2FmtNum(o.shipping_income)}</td>
          <td class="table-number neutral-number">${v2FmtNum(o.discount)}</td>
          <td class="table-number cost-muted-num" data-admin-only>${v2FmtNum(o.cogs_total)}</td>
          <td class="table-number ${profitCls}" data-admin-only>
            <div class="order-profit-stack">
              <span>NT$ ${v2FmtNum(o.gross_profit)}</span>
              <span class="order-margin-pct">${v2Esc(margin)}</span>
            </div>
          </td>
          <td class="table-number ${profitCls}" data-admin-only>${v2Esc(margin)}</td>
          <td><div class="order-status-stack">${statusTag}${paymentTag}<span class="status-badge ${paymentMethod.className}">${v2Esc(paymentMethod.label)}</span>${!closed?'<small>'+v2Esc(window.DKOrderPayment?.text(o)||'')+'</small>':''}</div></td>
          <td><span class="status-badge ${procurementStatus.className}">${v2Esc(procurementStatus.label)}</span></td>
          <td>${deliveryTag}</td>
          <td class="nowrap table-secondary">${v2Esc((o.created_at || "").toString().slice(0, 10))}</td>
          <td class="table-actions"><button type="button" class="btn btn-ghost btn-sm tertiary-action btn-edit-order" data-id="${v2Esc(o.id)}">編輯</button></td>
        </tr>`;
      }).join("");
      ordersTbody.querySelectorAll(".btn-edit-order").forEach((btn) => btn.addEventListener("click", () => openV2OrderEditor(btn.getAttribute("data-id"))));

      const pager = document.getElementById("ordersPagination");
      if (pager) {
        const cur = pageInfo.page;
        const totalPages = pageInfo.totalPages;
        const total = pageInfo.total;
        let html = `<span class="pagination-info">共 ${total} 筆，第 ${cur} / ${totalPages} 頁</span>`;
        if (totalPages > 1) {
          html += `<span class="pagination-btns"><button type="button" class="btn btn-ghost btn-sm page-btn prev" data-page="${cur - 1}" ${cur <= 1 ? "disabled" : ""}>上一頁</button>`;
          for (let p = 1; p <= totalPages; p++) {
            const active = p === cur ? " current" : "";
            html += `<button type="button" class="btn btn-ghost btn-sm page-btn${active}" data-page="${p}">${p}</button>`;
          }
          html += `<button type="button" class="btn btn-ghost btn-sm page-btn next" data-page="${cur + 1}" ${cur >= totalPages ? "disabled" : ""}>下一頁</button></span>`;
        }
        pager.innerHTML = html;
      }
    }

    async function refreshOrdersAfterQuickUpdate() {
      if (typeof window.fetchV2DataFromSupabase === "function") await window.fetchV2DataFromSupabase();
      else if (typeof DK.fetchV2DataFromSupabase === "function") await DK.fetchV2DataFromSupabase();
      renderV2Orders();
      renderV2Items();
      renderV2Reports();
    }

    async function quickCompleteOrderState(orderId, action, button) {
      if (!requirePerm("orders")) return;
      const order = (DK.getOrders ? DK.getOrders().map(DK.enrichOrder) : [])
        .find((item) => String(item.id) === String(orderId));
      if (!order) return showCenterToast("找不到訂單，請重新整理後再試", "error");
      if (button?.dataset.saving === "1") return;
      const row = button?.closest("tr");
      const rowButtons = row ? Array.from(row.querySelectorAll(".order-quick-status-btn")) : [];
      rowButtons.forEach((item) => { item.disabled = true; });
      if (button) button.dataset.saving = "1";
      try {
        let res;
        let successMessage = "訂單已更新";
        const today = (DK.todayStr && DK.todayStr()) || new Date().toISOString().slice(0, 10);
        if (action === "payment") {
          if (typeof DK.setOrderOperations !== "function") throw new Error("收款寫入功能尚未載入");
          const amountDue = Math.max(0, (Number(order.total_sale) || 0) + (Number(order.shipping_income) || 0) - (Number(order.discount) || 0));
          res = await DK.setOrderOperations({
            ...order,
            order_id: order.id,
            payment_status: "paid",
            received_amount: amountDue,
            payment_date: today,
          });
          successMessage = "已改為已收款";
        } else if (action === "delivery") {
          const unresolved = (order.items || []).filter(line => (line.fulfillment_type || line.fulfillmentType) === "procurement");
          if (unresolved.length || pendingLinkedPurchases(order.id).length) {
            if (!confirm("尚有採購／到貨紀錄待核對：" + unresolved.map(line => line.name || line.spec).join("、") + "。\n建議先補登；若客戶確實已交付，可如實登記，結案仍需完成採購核對。是否繼續？")) { openV2OrderEditor(order.id); return; }
          }
          if (typeof DK.setOrderOperations !== "function") throw new Error("交貨寫入功能尚未載入");
          res = await DK.setOrderOperations({
            ...order,
            order_id: order.id,
            delivery_status: "delivered",
            delivered_at: today,
          });
          successMessage = "已改為已交付";
        } else if (action === "complete") {
          const pendingPurchases = pendingLinkedPurchases(order.id);
          if (pendingPurchases.length) {
            if (pendingPurchases.some(row => row.order.status === "received" || row.order.status === "draft")) {
              openV2OrderEditor(order.id);
              document.querySelector("#orderEditorProcurement")?.setAttribute("open", "");
              return showCenterToast("請先核對採購進度，補齊廠商及到貨紀錄。", "error");
            }
            const go = window.confirm(pendingPurchaseMessage(pendingPurchases) + "\n\n是否開啟第一張叫貨單的到貨確認？只列出本訂單的未到貨品項，請確認實際收到後再登記。核對完成後請回訂單確認交付並完成。");
            if (go && canPerm("purchase")) { switchTab("purchase"); window.__dkPurchaseOrdersOpen?.(pendingPurchases[0].order.id, order.id); }
            return;
          }
          const pendingLine = (order.items || []).find(line =>
            line && (line.fulfillment_type || line.fulfillmentType) === "procurement"
          );
          if (pendingLine) {
            openV2OrderEditor(order.id);
            document.querySelector("#orderEditorProcurement")?.setAttribute("open", "");
            throw new Error("採購品項「" + (pendingLine.name || pendingLine.spec || "未命名品項") +
              "」尚未連結到貨或出庫紀錄。請開啟此訂單查看採購進度。");
          }
          if (String(order.delivery_status || "pending") !== "delivered") {
            throw new Error("請先點『未交付』改成已交付，再將訂單改為已完成");
          }
          if (typeof DK.updateOrder !== "function") throw new Error("訂單寫入功能尚未載入");
          res = await DK.updateOrder({ ...order, id: order.id, status: "completed" });
          successMessage = "訂單已改為已完成";
        } else {
          throw new Error("不支援的快速操作");
        }
        if (!res || !res.ok) throw new Error((res && res.error) || "更新失敗");
        await refreshOrdersAfterQuickUpdate();
        auditAction("快速更新訂單", order.id);
        showCenterToast(successMessage, "success");
      } catch (error) {
        showCenterToast(String(error?.message || error || "更新失敗"), "error");
      } finally {
        if (button) button.dataset.saving = "";
        rowButtons.forEach((item) => { item.disabled = false; });
      }
    }

    ordersTbody?.addEventListener("click", (event) => {
      const button = event.target?.closest?.(".order-quick-status-btn");
      if (!button) return;
      quickCompleteOrderState(button.getAttribute("data-id"), button.getAttribute("data-order-quick"), button);
    });
    orderSearchEl?.addEventListener("input", () => { ordersPage = 1; renderV2Orders(); });
    document.getElementById("orderHistoryView")?.addEventListener("change",()=>{if(orderSearchEl)orderSearchEl.value="";if(orderStatusFilterEl)orderStatusFilterEl.value="";if(orderDateRangeEl)orderDateRangeEl.value="";ordersPage=1;renderV2Orders();});
    orderSearchEl?.addEventListener("search", () => { ordersPage = 1; renderV2Orders(); });
    orderDateRangeEl?.addEventListener("change", () => { ordersPage = 1; renderV2Orders(); });
    orderStatusFilterEl?.addEventListener("change", () => { applyOrderStatusSelectClass(); ordersPage = 1; renderV2Orders(); });
    window.addEventListener("dk:purchase-orders-updated", () => {
      renderV2Orders();
      window.DKOrderEditor?.refresh();
    });

    function fillOrderLineItemSelect() {
      if (!orderLineItemSelect) return;
      const items = DK.getItems().filter((i) => {
        if (typeof DK.isSellableOnHand === "function") return DK.isSellableOnHand(i);
        const qty = Number(i.qty_on_hand);
        return Number.isFinite(qty) && qty > 0;
      });
      orderLineItemSelect.innerHTML = '<option value="">— 選擇品項 —</option>' + items.map((i) => `<option value="${v2Esc(i.id)}">${v2Esc(i.name || "")}</option>`).join("");
      const searchInp = document.getElementById("orderLineItemSearch");
      if (searchInp) { searchInp.value = ""; orderLineItemSelect.value = ""; }
      const priceInput = document.getElementById("orderLinePrice");
      if (priceInput) priceInput.value = "";
    }
    function renderOrderLineTbody() {
      if (!orderLineTbody) return;
      orderLineItems = (Array.isArray(orderLineItems) ? orderLineItems : []).filter((line) => line && typeof line === "object");
      // Sort the view only: original indices still identify the exact order lines.
      orderLineTbody.innerHTML = sortedOrderDisplayEntries(orderLineItems).map(({ item: line, index: i }) => {
        const costUnit = Number(line.cost_unit) || 0;
        const cogsSub = costUnit * (Number(line.qty) || 0);
        const spec = line.spec != null ? line.spec : (DK.findItemById(line.item_id)?.spec ?? "");
        const historicalBadge = line.historical_missing
          ? ' <span class="badge warn" title="庫存主檔已不存在；保留原數量仍可儲存訂單">歷史品項</span>'
          : "";
        const removeDisabled = line.historical_missing ? ' disabled title="歷史品項不可移除或變更數量"' : "";
        const typeLabel = line.fulfillment_type === "procurement" ? "需要採購" : line.fulfillment_type === "service" ? "服務／其他" : "現有庫存";
        const vendorLabel = line.fulfillment_type === "procurement" ? `｜預計 ${line.preferred_vendor || "未決定廠商"}` : "";
        const pendingCost = line.fulfillment_type === "procurement" && !(costUnit > 0);
        const costText = pendingCost ? '<span class="badge warn">待廠商報價</span>' : v2FmtNum(costUnit);
        const cogsText = pendingCost ? "—" : v2FmtNum(cogsSub);
        const editButton = line.fulfillment_type !== "inventory" ? `<button type="button" class="btn btn-ghost btn-sm order-line-edit-manual" data-i="${i}">編輯</button> ` : "";
        const categoryText = String(line.category || "").trim() || "未分類";
        return `<tr><td class="table-primary">${v2Esc(line.name || "")}${historicalBadge}<div class="muted small">品類：${v2Esc(categoryText)}｜${v2Esc(typeLabel + vendorLabel)}</div></td><td class="table-secondary">${v2Esc(spec)}</td><td class="table-number neutral-number">${line.qty}</td><td class="table-number neutral-number">${v2FmtNum(line.quote_unit_price ?? line.unit_price)}</td><td class="table-number neutral-number" data-admin-only>${costText}</td><td class="table-number neutral-number" data-admin-only>${cogsText}</td><td data-admin-only><span data-order-funding="${i}">讀取中…</span></td><td class="table-actions">${editButton}<button type="button" class="btn btn-ghost btn-sm tertiary-action order-line-remove" data-i="${i}"${removeDisabled}>移除</button></td></tr>`;
      }).join("");
      window.DKOrderFunding?.populate(orderLineTbody, DK, editingV2OrderId, orderLineItems, () => canPerm("items") && window.stage7IsAdminRole?.() === true);
      orderLineTbody.querySelectorAll(".order-line-remove").forEach((btn) => {
        btn.addEventListener("click", () => {
          orderLineItems.splice(parseInt(btn.getAttribute("data-i"), 10), 1);
          renderOrderLineTbody();
          updateOrderTotalsFromLines();
        });
      });
      orderLineTbody.querySelectorAll(".order-line-edit-manual").forEach((btn) => {
        btn.addEventListener("click", () => {
          const i = parseInt(btn.getAttribute("data-i"), 10);
          const line = orderLineItems[i];
          if (!line) return;
          editingManualOrderLineIndex = i;
          const set = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
          set("orderManualType", line.fulfillment_type || "procurement");
          fillV2CategoryOptions();
          set("orderManualCategory", line.category || "");
          set("orderManualName", line.name || line.spec || "");
          set("orderManualQty", line.qty || 1);
          set("orderManualPrice", line.quote_unit_price ?? line.unit_price ?? 0);
          set("orderManualCost", line.cost_unit ?? 0);
          configureManualCost(line);
          const vendor = document.getElementById("orderManualVendor");
          if (vendor) {
            const vendors = (window.DKPurchaseBridge && typeof window.DKPurchaseBridge.getVendors === "function") ? window.DKPurchaseBridge.getVendors() : [];
            vendor.innerHTML = '<option value="">尚未決定</option>' + vendors.map((v) => `<option value="${v2Esc(v)}">${v2Esc(v)}</option>`).join("");
          }
          if (vendor && line.preferred_vendor && !Array.from(vendor.options).some((o) => o.value === line.preferred_vendor)) vendor.add(new Option(line.preferred_vendor, line.preferred_vendor));
          set("orderManualVendor", line.preferred_vendor || "");
          const box = document.getElementById("orderManualBox");
          if (box) box.hidden = false;
          const add = document.getElementById("orderManualAdd");
          if (add) add.textContent = "更新訂單品項";
        });
      });
    }
    function updateOrderTotalsFromLines() {
      const saleSum = orderLineItems.reduce((s, l) => s + (Number(l.unit_price) || 0) * (Number(l.qty) || 0), 0);
      const cogsSum = orderLineItems.reduce((s, l) => s + (Number(l.cost_unit) || 0) * (Number(l.qty) || 0), 0);
      const saleEl = document.getElementById("orderTotalSale");
      const cogsEl = document.getElementById("orderCogs");
      if (saleEl) {
        const current = parseFloat(saleEl.value) || 0;
        if (saleSum !== 0 || current === 0) saleEl.value = saleSum;
      }
      if (cogsEl && canPerm("viewCost")) cogsEl.value = cogsSum;
      updateV2OrderGrossDisplay();
      scheduleLiveQuotePreview();
      window.DKOrderPayment?.refresh();
    }

    function openV2OrderEditor(id) {
      pendingShopOrder = null;
      pendingBuilderSubmission = null;
      const builderNotice = document.getElementById("orderBuilderSource");
      if (builderNotice) builderNotice.hidden = true;
      document.getElementById("shopOrderSourceBanner")?.remove();
      orderEditorGeneration++;
      editingV2OrderId = id || null;
      const o = id ? DK.getOrders().find((x) => x.id === id) : null;
      orderLineItems = (Array.isArray(o?.items) ? o.items : []).filter((l) => l && typeof l === "object").map((l) => {
        const itemId = l.item_id || null;
        const inventoryItem = itemId ? DK.findItemById(itemId) : null;
        let costUnit;
        if (canPerm("viewCost")) {
          const snap = l.cost_unit ?? l.costUnit;
          if (snap != null && snap !== "") {
            costUnit = Number(snap) || 0;
          } else {
            const stock = DK.findItemById(itemId);
            costUnit = (stock && stock.cost_unit != null && stock.cost_unit !== "")
              ? (Number(stock.cost_unit) || 0)
              : 0;
          }
        }
        return {
          ...l,
          item_id: itemId,
          line_key: String(l.line_key || l.lineKey || l.id || ("line_" + Date.now() + "_" + Math.random().toString(16).slice(2))),
          fulfillment_type: String(l.fulfillment_type || l.fulfillmentType || (itemId ? "inventory" : "service")),
          preferred_vendor: String(l.preferred_vendor || l.preferredVendor || ""),
          category: String(l.category || (inventoryItem && inventoryItem.category) || ""),
          unit_price: l.unit_price ?? l.unitPrice ?? 0,
          cost_unit: costUnit,
          historical_missing: !!itemId && !inventoryItem,
        };
      });
      fillOrderLineItemSelect();
      const set = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
      editingV2OrderVersion = o?.updated_at ?? null;
      set("orderNo", o ? o.order_no : DK.nextOrderNo());
      const orderNoEl = document.getElementById("orderNo");
      if (orderNoEl) orderNoEl.readOnly = !!o;
      set("orderDate", o && o.created_at ? (o.created_at || "").toString().slice(0, 10) : todayStr());
      set("orderCustomer", o ? o.customer_name ?? "" : "");
      set("orderCustomerPhone", o ? o.customer_phone ?? "" : "");
      set("orderCustomerLine", o ? o.customer_line ?? "" : "");
      const existingSalesType = (typeof DK.normalizeOrderSalesType === "function")
        ? DK.normalizeOrderSalesType(o || {})
        : String((o && o.salesType) || "").trim();
      set("orderSalesType", existingSalesType);
      set("orderCustomerSource", o ? o.customer_source ?? "" : "");
      set("orderTotalSale", o ? o.total_sale ?? 0 : 0);
      set("orderShipping", o ? o.shipping_income ?? 0 : 0);
      set("orderDiscount", o ? o.discount ?? 0 : 0);
      set("orderCogs", o ? o.cogs_total ?? 0 : 0);
      set("orderPayment", o ? o.payment_method ?? "transfer" : "transfer");
      set("orderPaymentStatus", o ? o.payment_status ?? "unpaid" : "unpaid");
      set("orderReceivedAmount", o ? o.received_amount ?? 0 : 0);
      window.DKOrderPayment?.load(o);
      set("orderPaymentDate", o ? o.payment_date ?? "" : "");
      set("orderPaymentReference", o ? o.payment_reference ?? "" : "");
      set("orderDeliveryStatus", o ? o.delivery_status ?? "pending" : "pending");
      set("orderDeliveredAt", o ? o.delivered_at ?? "" : "");
      set("orderDeliveryNote", o ? o.delivery_note ?? "" : "");
      set("orderStatus", o ? o.status ?? "negotiating" : "negotiating");
      window.DKOrderPayment?.refresh();
      set("orderQuoteNote", o ? o.quote_note ?? "" : "");
      applyOrderWorkflowSelectClasses();
      renderOrderLineTbody();
      updateOrderTotalsFromLines();
      if (orderLineItems.length) updateOrderTotalsFromLines();
      // 編輯既有訂單時，若明細加總為 0 但訂單有 total_sale，保留訂單的售價合計，避免被覆寫成 0
      if (o && (Number(o.total_sale) || 0) !== 0) {
        const saleEl = document.getElementById("orderTotalSale");
        if (saleEl && (parseFloat(saleEl.value) || 0) === 0) set("orderTotalSale", o.total_sale);
      }
      updateV2OrderGrossDisplay();
      if (orderForm) orderForm.hidden = false;
      document.body.classList.add("order-workspace-open");
      scheduleLiveQuotePreview();
      v2Hide(orderMsg);
      orderGuard?.clean();
      window.DKScanner?.open(o, orderLineItems, {canScan:()=>!!editingV2OrderId && !orderForm?.hidden && !orderGuard?.dirty() && document.getElementById("orderSave")?.dataset.saving!=="1" && canPerm("orders")});
      window.DKOrderEditor?.open({
        orderId: () => editingV2OrderId,
        lines: () => orderLineItems,
        purchases: () => DK.loadPurchaseOrdersRaw?.(false) || [],
        canOpenPurchase: () => canPerm("purchase"),
        dirty: () => orderGuard?.dirty() || document.getElementById("orderSave")?.dataset.saving === "1",
        notice: message => v2Show(orderMsg, message),
        savedOrder: () => DK.getOrders().find(row => String(row.id) === String(editingV2OrderId)),
        canRepairPurchase: () => canPerm("purchase") && !!window.stage7IsAdminRole?.(),
        async repairPurchase() {
          if (orderGuard?.dirty() || document.getElementById("orderSave")?.dataset.saving === "1") return v2Show(orderMsg, "請先儲存目前的訂單修改。");
          const saved = DK.getOrders().find(row => String(row.id) === String(editingV2OrderId));
          if (!saved || !window.DKPurchaseOrderSync?.repairMissing) return;
          if (!confirm("核對雲端原叫貨單並補建遺漏品項？不會登記到貨、付款或改寫已到貨紀錄。")) return;
          const result = await window.DKPurchaseOrderSync.repairMissing(saved);
          const message = (result?.ok ? "已補建／核對叫貨單。請填實際廠商與成本，登記到貨，再核對既有廠商付款紀錄。" : "補建未完成，請核對原單。") + " " + (result?.warnings || []).join(" ");
          v2Show(orderMsg,message); showCenterToast(message,result?.ok?"success":"error");
          window.DKOrderEditor?.refresh();
        },
        openPurchase(purchaseId) {
          if (!canPerm("purchase")) return;
          if (orderGuard?.dirty() || document.getElementById("orderSave")?.dataset.saving === "1") {
            v2Show(orderMsg, "請先儲存目前的訂單修改，再開啟叫貨單。");
            return;
          }
          switchTab("purchase");
          window.__dkPurchaseOrdersOpen?.(purchaseId);
        },
      });
    }
    // Store workspace reuses the original editor and scan checks; never opens over a dirty draft.
    window.DKStoreBridge = {
      async openOrder(id, mode) {
        if (!canPerm("orders") || orderGuard?.dirty() || document.getElementById("orderSave")?.dataset.saving === "1") return false;
        if (!DK.getOrders().some(o => String(o.id) === String(id))) return false;
        document.querySelector('[data-v2="orders"]')?.click();
        if (tabInv?.hidden || document.getElementById("v2-orders")?.hidden) return false;
        openV2OrderEditor(id);
        for (const key of ["orderEditorDelivery","orderEditorScan"]) { const details=document.getElementById(key); if(details) details.open=true; }
        if (mode === "delivery") {
          const payment=document.getElementById("orderEditorPayment"); if(payment)payment.open=true;
          const code=document.getElementById("dkScanCode"); if(code)code.value=document.getElementById("orderNo")?.value||"";
        }
        document.getElementById("dkScanPanel")?.scrollIntoView?.({block:"start"});
        return true;
      },
      openPurchase(id) {
        if (!canPerm("purchase") || orderGuard?.dirty() || document.getElementById("orderSave")?.dataset.saving === "1") return false;
        const existingPurchase=document.getElementById("poEditorView");
        if (existingPurchase && !existingPurchase.hidden && id) return false;
        document.querySelector('[data-tab="purchase"]')?.click();
        if (tabPurchase?.hidden) return false;
        if (id) window.__dkPurchaseOrdersOpen?.(id);
        return true;
      }
    };
    window.DKShopOrderEditor = {
      open(row) {
        if (!row || !window.stage7IsAdminRole?.()) return false;
        if (document.getElementById("orderSave")?.dataset.saving === "1") return false;
        if (orderGuard?.dirty()) return false;
        if (row.core_order_id) {
          if (!DK.getOrders().some(o => o.id === row.core_order_id)) {
            alert("後台訂單尚未載入，請更新後台資料後再開啟；請勿重新建立。"); return false;
          }
          openV2OrderEditor(row.core_order_id);
        } else {
          if (row.environment !== "live" || !["awaiting_payment","payment_review","paid"].includes(row.status)) return false;
          openV2OrderEditor(null);
          pendingShopOrder = { id: row.id, version: row.updated_at };
          const set = (id,v) => { const el=document.getElementById(id); if(el)el.value=v; };
          set("orderCustomer",row.customer?.name || ""); set("orderCustomerPhone",row.customer?.phone || "");
          set("orderSalesType","整機"); set("orderCustomerSource","其他"); set("orderStatus","confirmed");
          set("orderTotalSale",row.subtotal); set("orderShipping",row.shipping_fee || 0);
          set("orderPayment",row.payment === "store" ? "cash" : "transfer");
          if (row.status === "paid") {
            set("orderPaymentStatus","paid"); set("orderReceivedAmount",row.subtotal+(row.shipping_fee||0));
            set("orderPaymentDate",todayStr());
          }
          set("orderDeliveryNote",row.customer?.fulfillment === "pickup" ? "到店自取" : row.customer?.address || "");
          set("orderQuoteNote",[row.order_no,...(row.items||[]).map(x=>x.name+" × "+x.qty),"客人備註："+(row.customer?.note||"無")].join("\n"));
          const banner=document.createElement("p"); banner.id="shopOrderSourceBanner"; banner.setAttribute("role","status");
          banner.style.cssText="padding:12px;background:#fff4d1;overflow-wrap:anywhere";
          banner.textContent=row.order_no+"｜商品合計 NT$ "+Number(row.subtotal).toLocaleString("zh-TW")+"、運費 NT$ "+Number(row.shipping_fee||0).toLocaleString("zh-TW")+"。"+(row.items||[]).map(x=>x.name+" × "+x.qty).join("；")+"。請加入實際零件或整機：庫存選現有庫存，缺貨選需要採購；整台售價只計一次。儲存後由本訂單統一管理收款、交貨與記帳。"+(row.status==="paid"?"網站已核實收款，會帶入原收款紀錄，請勿再收一次。":"");
          const review=document.createElement("label"); review.style.cssText="display:block;margin-top:10px";
          const check=document.createElement("input"); check.type="checkbox"; check.id="shopOrderReviewed";
          review.append(check,document.createTextNode(" 我已核對此網站單尚未手動建單，且實際零件與整機沒有重複加入。")); banner.append(review);
          orderForm.prepend(banner); window.DKOrderPayment?.refresh(); updateV2OrderGrossDisplay();
        }
        orderForm?.scrollIntoView?.({behavior:"smooth",block:"start"}); return true;
      }
    };
    function updateV2OrderGrossDisplay() {
      const sale = parseFloat(document.getElementById("orderTotalSale")?.value) || 0;
      const ship = parseFloat(document.getElementById("orderShipping")?.value) || 0;
      const disc = parseFloat(document.getElementById("orderDiscount")?.value) || 0;
      const cogs = parseFloat(document.getElementById("orderCogs")?.value) || 0;
      window.DKOrderEditor?.refresh();
      const profit = sale + ship - disc - cogs;
      const rev = sale + ship - disc;
      const margin = rev > 0 ? ((profit / rev) * 100).toFixed(1) + "%" : "-";
      const el = document.getElementById("orderGrossProfitDisplay");
      if (window.DKCategoryCost?.render?.(orderLineItems, cogs, rev, document.getElementById("orderStatus")?.value)) return;
      if (el) {
        const pClass = profitNumberClass(profit);
        const hasPendingProcurementCost = orderLineItems.some((line) =>
          String(line.fulfillment_type || "") === "procurement" && !(Number(line.cost_unit) > 0)
        );
        el.className = "order-gross-preview";
        el.innerHTML =
          '毛利 <span class="' + pClass + '">' + v2FmtNum(profit) + "</span>" +
          ' / 毛利率 <span class="' + pClass + '">' + margin + "</span>" +
          (hasPendingProcurementCost ? '<div class="muted small" style="margin-top:6px;color:#8a5a00">⚠ 採購成本尚未確認，目前毛利僅為暫估。</div>' : "");
      }
    }
    function applyOrderWorkflowSelectClasses() {
      const statusKeys = ["negotiating", "lost", "cancelled", "confirmed", "pending", "paid", "shipped", "completed", "refunded"];
      [document.getElementById("orderStatus"), document.getElementById("orderStatusFilter")].forEach((el) => {
        if (!el) return;
        statusKeys.forEach((k) => el.classList.remove("order-status-" + k));
        const v = (el.value || "negotiating").trim();
        if (v) el.classList.add("order-status-" + v);
      });
      const paymentStatusEl = document.getElementById("orderPaymentStatus");
      if (paymentStatusEl) {
        ["unpaid", "partial", "paid"].forEach((k) => paymentStatusEl.classList.remove("payment-status-" + k));
        paymentStatusEl.classList.add("payment-status-" + (paymentStatusEl.value || "unpaid"));
      }
      const paymentMethodEl = document.getElementById("orderPayment");
      if (paymentMethodEl) {
        ["cash", "transfer", "card"].forEach((k) => paymentMethodEl.classList.remove("payment-method-" + k));
        paymentMethodEl.classList.add("payment-method-" + (paymentMethodEl.value || "transfer"));
      }
    }
    ["orderTotalSale", "orderShipping", "orderDiscount", "orderCogs"].forEach((id) => document.getElementById(id)?.addEventListener("input", updateV2OrderGrossDisplay));
    document.getElementById("orderStatus")?.addEventListener("change", () => { applyOrderWorkflowSelectClasses(); updateV2OrderGrossDisplay(); });
    document.getElementById("orderPayment")?.addEventListener("change", applyOrderWorkflowSelectClasses);
    document.getElementById("orderPaymentStatus")?.addEventListener("change", (e) => {
      applyOrderWorkflowSelectClasses();
      const dateEl = document.getElementById("orderPaymentDate");
      const amountEl = document.getElementById("orderReceivedAmount");
      if (e.target.value === "unpaid") {
        if (amountEl) amountEl.value = "0";
        if (dateEl) dateEl.value = "";
      } else if (dateEl && !dateEl.value) dateEl.value = (DK.todayStr && DK.todayStr()) || new Date().toISOString().slice(0, 10);
    });
    document.getElementById("orderDeliveryStatus")?.addEventListener("change", (e) => {
      const dateEl = document.getElementById("orderDeliveredAt");
      if (e.target.value === "delivered" && dateEl && !dateEl.value) dateEl.value = (DK.todayStr && DK.todayStr()) || new Date().toISOString().slice(0, 10);
      if (e.target.value === "pending" && dateEl) dateEl.value = "";
    });
    document.getElementById("btnNewOrder")?.addEventListener("click", () => {
      openV2OrderEditor(null);
      setTimeout(consumeCreateOrderFromCustomerIfAny, 0);
    });
    document.getElementById("orderCancel")?.addEventListener("click", () => {
      closeOrderEditor();
    });
    document.getElementById("orderLineAdd")?.addEventListener("click", () => {
      const itemId = orderLineItemSelect?.value;
      const qty = Math.max(1, parseInt(document.getElementById("orderLineQty")?.value, 10) || 1);
      const unitPrice = parseFloat(document.getElementById("orderLinePrice")?.value) || 0;
      if (!itemId) return v2Show(orderMsg, "請選擇品項");
      const item = DK.findItemById(itemId);
      if (!item) return v2Show(orderMsg, "找不到該品項");
      const category = String(item.category || "").trim();
      if (!category) return v2Show(orderMsg, "此庫存品項尚未設定品類，請先到庫存完成分類後再加入訂單");
      const onHand = Number(item.qty_on_hand);
      if (!Number.isFinite(onHand) || onHand <= 0) return v2Show(orderMsg, "該品項目前沒有可用庫存，無法加入訂單");
      const alreadyInOrder = orderLineItems.filter((l) => l.item_id === itemId).reduce((s, l) => s + (Number(l.qty) || 0), 0);
      if (alreadyInOrder + qty > onHand) return v2Show(orderMsg, "庫存不足：" + item.sku + " 現有 " + onHand + "，明細已選 " + alreadyInOrder + "，再加 " + qty + " 會超過");
      const line = { line_key: "line_" + Date.now() + "_" + Math.random().toString(16).slice(2), fulfillment_type: "inventory", item_id: item.id, sku: item.sku, name: item.name, spec: item.spec || "", category, qty: qty, unit_price: unitPrice, quote_unit_price: unitPrice };
      if (canPerm("viewCost") && item.cost_unit != null && item.cost_unit !== "") {
        line.cost_unit = Number(item.cost_unit) || 0;
      }
      orderLineItems.push(line);
      renderOrderLineTbody();
      updateOrderTotalsFromLines();
      v2Hide(orderMsg);
    });
    function configureManualCost(line) {
      const input=document.getElementById("orderManualCost");
      if(!input)return;
      const type=document.getElementById("orderManualType")?.value || line?.fulfillment_type;
      const authoritative=type==="procurement" && !!(line?.procurement_cost_locked || line?.procurement_vendor || line?.procurement_quote_id || line?.procurement_received);
      input.disabled=!window.stage7IsAdminRole?.() || authoritative;
      const hint=document.getElementById("orderManualCostHint");
      if(hint)hint.textContent=authoritative?"成本已由廠商報價／到貨帶入；調整請到叫貨單處理。":type==="service"?"每件服務／其他成本，可手動填寫；成本小計＝數量×單位成本。":"每件成本；不會改動客戶單價。採購報價確認後以廠商報價為準。";
    }
    (function initManualOrderLine() {
      const box = document.getElementById("orderManualBox");
      const vendor = document.getElementById("orderManualVendor");
      const nameInput = document.getElementById("orderManualName");
      const categoryInput = document.getElementById("orderManualCategory");
      const quoteHistory = document.getElementById("orderManualQuoteHistory");
      let quoteHistoryTimer = 0;

      function quoteNorm(value) {
        return String(value || "").toLowerCase()
          .replace(/[‐‑‒–—―−﹣－]/g, "-")
          .replace(/ddr\s*([345])/g, "ddr$1")
          .replace(/(\d+(?:\.\d+)?)\s*(gb|g)\b/g, "$1g")
          .replace(/(\d+(?:\.\d+)?)\s*(tb|t)\b/g, "$1t")
          .replace(/[^a-z0-9\u4e00-\u9fff.\-\s]/g, " ")
          .replace(/\s+/g, " ").trim();
      }

      function quoteDateAge(date) {
        const d = new Date(String(date || "").slice(0, 10) + "T00:00:00");
        if (Number.isNaN(d.getTime())) return null;
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        return Math.floor((now.getTime() - d.getTime()) / 86400000);
      }

      function renderRecentManualQuotes() {
        if (!quoteHistory) return;
        const query = String(nameInput?.value || "").trim();
        const category = String(categoryInput?.value || "").trim();
        if (query.length < 3) {
          quoteHistory.hidden = true;
          quoteHistory.innerHTML = "";
          return;
        }
        const norm = quoteNorm(query);
        const tokens = norm.split(/[\s-]+/).filter((token) => token.length >= 2 || /^\d/.test(token));
        const bridge = window.DKPurchaseBridge;
        const quotes = bridge && typeof bridge.loadVendorQuotes === "function" ? bridge.loadVendorQuotes() : [];
        const rows = (Array.isArray(quotes) ? quotes : []).filter((q) => {
          const age = quoteDateAge(q?.date);
          if (age == null || age < 0 || age > 30) return false;
          if (!(Number(q?.price) > 0)) return false;
          if (category && String(q?.category || "").trim() && String(q.category).trim() !== category) return false;
          const name = bridge && typeof bridge.getVendorQuoteDisplayName === "function"
            ? bridge.getVendorQuoteDisplayName(q)
            : [q?.brand, q?.spec].filter(Boolean).join(" ");
          const hay = quoteNorm(name);
          const hayTokens = hay.split(/[\s-]+/);
          return tokens.length > 0 && tokens.every((token) => /\d/.test(token) ? hayTokens.includes(token) : hay.includes(token));
        }).sort((a, b) => Number(a.price) - Number(b.price) || String(b.date || "").localeCompare(String(a.date || ""))).slice(0, 8);
        if (!rows.length) {
          quoteHistory.hidden = false;
          quoteHistory.innerHTML = '<strong>近 30 天報價：</strong><span class="muted">沒有找到相符紀錄</span>';
          return;
        }
        const lowest = Number(rows[0].price);
        quoteHistory.hidden = false;
        quoteHistory.innerHTML = '<div style="font-weight:700;margin-bottom:8px">近 30 天報價（共 ' + rows.length + ' 筆）</div>' + rows.map((q) => {
          const isLow = Number(q.price) === lowest;
          return '<div style="display:flex;gap:8px;align-items:center;padding:7px 0;border-top:1px solid var(--line)">' +
            '<span style="flex:1"><strong>' + v2Esc(q.vendor || "未填廠商") + '</strong>｜NT$ ' + v2Esc(Number(q.price).toLocaleString("zh-TW")) + '｜' + v2Esc(String(q.date || "").slice(0, 10)) + (isLow ? ' <span class="badge ok">最低</span>' : '') + '</span>' +
            '<button type="button" class="btn btn-ghost btn-sm order-manual-quote-apply" data-vendor="' + v2Esc(q.vendor || "") + '">套用廠商</button></div>';
        }).join("");
      }

      function scheduleRecentManualQuotes() {
        window.clearTimeout(quoteHistoryTimer);
        quoteHistoryTimer = window.setTimeout(renderRecentManualQuotes, 280);
      }
      function close() {
        if (box) box.hidden = true;
        if (quoteHistory) { quoteHistory.hidden = true; quoteHistory.innerHTML = ""; }
        editingManualOrderLineIndex = -1;
        const cost=document.getElementById("orderManualCost");
        if(cost)cost.value="0";
        const add = document.getElementById("orderManualAdd");
        if (add) add.textContent = "加入訂單";
      }
      function refreshVendors() {
        if (!vendor) return;
        const list = (window.DKPurchaseBridge && typeof window.DKPurchaseBridge.getVendors === "function") ? window.DKPurchaseBridge.getVendors() : [];
        vendor.innerHTML = '<option value="">尚未決定</option>' + list.map((v) => `<option value="${v2Esc(v)}">${v2Esc(v)}</option>`).join("");
      }
      document.getElementById("orderManualToggle")?.addEventListener("click", () => {
        refreshVendors();
        fillV2CategoryOptions();
        if (box) box.hidden = !box.hidden;
        configureManualCost(editingManualOrderLineIndex>=0?orderLineItems[editingManualOrderLineIndex]:null);
        scheduleRecentManualQuotes();
      });
      nameInput?.addEventListener("input", scheduleRecentManualQuotes);
      categoryInput?.addEventListener("change", scheduleRecentManualQuotes);
      quoteHistory?.addEventListener("click", (event) => {
        const button = event.target?.closest?.(".order-manual-quote-apply");
        if (!button || !vendor) return;
        const value = String(button.getAttribute("data-vendor") || "");
        if (value && !Array.from(vendor.options).some((option) => option.value === value)) vendor.add(new Option(value, value));
        vendor.value = value;
      });
      document.getElementById("orderManualCancel")?.addEventListener("click", close);
      document.getElementById("orderManualType")?.addEventListener("change", (e) => {
        if (vendor) vendor.disabled = String(e.target.value) !== "procurement";
        configureManualCost(editingManualOrderLineIndex>=0?orderLineItems[editingManualOrderLineIndex]:null);
      });
      document.getElementById("orderManualAdd")?.addEventListener("click", () => {
        const type = String(document.getElementById("orderManualType")?.value || "procurement");
        const name = String(document.getElementById("orderManualName")?.value || "").trim();
        const category = String(document.getElementById("orderManualCategory")?.value || "").trim();
        const qty = Math.max(1, parseInt(document.getElementById("orderManualQty")?.value, 10) || 1);
        const price = Math.max(0, Number(document.getElementById("orderManualPrice")?.value) || 0);
        const costInput=document.getElementById("orderManualCost");
        const manualCost=costInput&&!costInput.disabled&&window.stage7IsAdminRole?.()===true?Number(costInput.value):null;
        if(manualCost!==null&&(!Number.isFinite(manualCost)||manualCost<0))return v2Show(orderMsg,"成本須為大於或等於 0 的數字");
        if (!category) return v2Show(orderMsg, "請選擇品類");
        if (!name) return v2Show(orderMsg, "請填品項／完整規格");
        const previous = editingManualOrderLineIndex >= 0 ? orderLineItems[editingManualOrderLineIndex] : null;
        const nextLine = {
          ...previous,
          line_key: previous?.line_key || ("line_" + Date.now() + "_" + Math.random().toString(16).slice(2)),
          fulfillment_type: type,
          item_id: null,
          sku: "",
          name,
          spec: previous && name===previous.name ? previous.spec||"" : "",
          category,
          preferred_vendor: type === "procurement" ? String(vendor?.value || "") : "",
          qty,
          unit_price: previous && Object.prototype.hasOwnProperty.call(previous, "quote_unit_price") && price === Number(previous.quote_unit_price)
            ? Number(previous.unit_price) || 0 : price,
          quote_unit_price: price,
          cost_unit: manualCost ?? previous?.cost_unit ?? 0,
          ...(manualCost!==null?{manual_cost_unit:manualCost}:{}),
        };
        if (editingManualOrderLineIndex >= 0) orderLineItems[editingManualOrderLineIndex] = nextLine;
        else orderLineItems.push(nextLine);
        ["orderManualName", "orderManualCategory", "orderManualPrice", "orderManualCost"].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ["orderManualPrice","orderManualCost"].includes(id) ? "0" : ""; });
        if (vendor) vendor.value = "";
        renderOrderLineTbody();
        updateOrderTotalsFromLines();
        close();
        v2Hide(orderMsg);
      });
    })();
    async function saveV2Order() {
      if (!requirePerm("orders")) return;
      const saveBtn = document.getElementById("orderSave");
      if (saveBtn && saveBtn.dataset.saving === "1") return;
      let savedOk = false;
      const wasEditing = !!editingV2OrderId;
      const savingGeneration = orderEditorGeneration;
      const builderLink = wasEditing ? null : pendingBuilderSubmission;
      const savingSnapshot = orderGuard?.snapshot();
      try {
        if (saveBtn) {
          saveBtn.dataset.saving = "1";
          saveBtn.disabled = true;
        }
        const orderNo = String(document.getElementById("orderNo")?.value || "").trim();
        if (pendingOrderLine()) { v2Show(orderMsg, "手動規格尚未加入訂單，請先按「加入訂單」或取消該筆輸入，再儲存。"); return false; }
        if (!orderNo) { v2Show(orderMsg, "訂單編號必填"); return; }
        if (!orderLineItems.length) { v2Show(orderMsg, "請至少加入一筆明細"); return; }
        const orders = DK.getOrders();
        const existing = orders.find((x) => x.order_no === orderNo && x.id !== editingV2OrderId);
        if (existing) return v2Show(orderMsg, "訂單編號重複");
        const salesType = String(document.getElementById("orderSalesType")?.value || "").trim();
        const customerSource = String(document.getElementById("orderCustomerSource")?.value || "").trim();
        if (!salesType) return v2Show(orderMsg, "請選擇銷售類型");
        if (!customerSource) {
          if (builderLink) document.getElementById("orderCustomerSource")?.focus?.();
          return v2Show(orderMsg, "請選擇客戶來源");
        }
        orderLineItems = (Array.isArray(orderLineItems) ? orderLineItems : []).filter((line) => line && typeof line === "object");
        const missingCategory = orderLineItems.find((line) => !String(line.category || "").trim() && !line.historical_missing);
        if (missingCategory) return v2Show(orderMsg, "訂單品項「" + String(missingCategory.name || missingCategory.spec || "未命名品項") + "」尚未選擇品類");
        const payload = {
          ...(pendingShopOrder && !editingV2OrderId ? {shop_source:{...pendingShopOrder},shop_reviewed:!!document.getElementById("shopOrderReviewed")?.checked} : {}),
          order_no: orderNo,
          customer_name: document.getElementById("orderCustomer")?.value || "",
          customer_phone: document.getElementById("orderCustomerPhone")?.value || "",
          customer_line: document.getElementById("orderCustomerLine")?.value || "",
          customer_source: customerSource,
          salesType,
          total_sale: parseFloat(document.getElementById("orderTotalSale")?.value) || 0,
          shipping_income: parseFloat(document.getElementById("orderShipping")?.value) || 0,
          discount: parseFloat(document.getElementById("orderDiscount")?.value) || 0,
          payment_method: document.getElementById("orderPayment")?.value || "transfer",
          payment_status: document.getElementById("orderPaymentStatus")?.value || "unpaid",
          received_amount: parseFloat(document.getElementById("orderReceivedAmount")?.value) || 0,
          ...(window.DKOrderPayment?.value()!==undefined?{deposit_amount:window.DKOrderPayment.value()}:{}),
          payment_date: document.getElementById("orderPaymentDate")?.value || null,
          payment_reference: document.getElementById("orderPaymentReference")?.value || "",
          delivery_status: document.getElementById("orderDeliveryStatus")?.value || "pending",
          delivered_at: document.getElementById("orderDeliveredAt")?.value || null,
          delivery_note: document.getElementById("orderDeliveryNote")?.value || "",
          status: document.getElementById("orderStatus")?.value || "negotiating",
          quote_note: document.getElementById("orderQuoteNote")?.value || "",
          items: orderLineItems.map((l) => ({
            line_key: l.line_key || l.id,
            fulfillment_type: l.fulfillment_type || (l.item_id ? "inventory" : "service"),
            item_id: l.item_id || null,
            sku: l.sku || "",
            name: l.name || "",
            spec: l.spec || "",
            category: l.category || "",
            preferred_vendor: l.preferred_vendor || "",
            qty: Number(l.qty) || 0,
            unit_price: Number(l.unit_price != null ? l.unit_price : l.unitPrice) || 0,
            ...(Object.prototype.hasOwnProperty.call(l, "quote_unit_price") ? { quote_unit_price: Number(l.quote_unit_price) || 0 } : {}),
            ...(window.stage7IsAdminRole?.()===true&&Object.prototype.hasOwnProperty.call(l,"manual_cost_unit")?{manual_cost_unit:l.manual_cost_unit}:{}),
          })),
        };
        if (payload.shop_source) {
          if (!payload.shop_reviewed) return v2Show(orderMsg,"請先勾選已核對未重複建單與實際出貨品項。");
          if (payload.status !== "confirmed") return v2Show(orderMsg,"網站轉單請選擇已確認，並核對實際零件或整機後儲存。");
          if (payload.items.some(x=>!["inventory","procurement"].includes(x.fulfillment_type))) return v2Show(orderMsg,"網站轉單請加入現有庫存或需要採購的商品，不能以服務取代。");
        }
        if (orderReceivedAmountEl) orderReceivedAmountEl.value = String(payload.received_amount);
        const previousOrder = editingV2OrderId
          ? orders.find((x) => String(x.id) === String(editingV2OrderId))
          : null;
        const amountDue = Math.max(0, payload.total_sale + payload.shipping_income - payload.discount);
        if(["lost","cancelled"].includes(payload.status)&&previousOrder?.status!==payload.status){
          if(!window.stage7IsAdminRole?.())return v2Show(orderMsg,"僅管理員可結案訂單");
          if(!confirm((payload.status==="lost"?"確認將此筆標示為洽談失敗？":"確認取消此訂單？")+"\n\n紀錄會保留在歷史；未叫貨草稿會同步取消，已預留庫存會依原流程釋放。若有收款、交付或已叫貨，系統會阻擋。結案後需要重新洽談請另建訂單。"))return false;
        }
        if (payload.payment_status === "unpaid" && payload.received_amount !== 0) return v2Show(orderMsg, "未收款時，實收金額必須為 0");
        if (payload.payment_status === "partial" && !(payload.received_amount > 0 && payload.received_amount < amountDue)) return v2Show(orderMsg, "部分收款金額必須大於 0 且小於訂單應收總額");
        if (payload.payment_status === "paid" && payload.received_amount < amountDue) return v2Show(orderMsg, "已收款金額不可低於訂單應收總額");
        if (payload.payment_status !== "unpaid" && !payload.payment_date) return v2Show(orderMsg, "請填寫收款日期");
        if (payload.delivery_status === "delivered" && !payload.delivered_at) return v2Show(orderMsg, "請填寫交付日期");
        if (payload.delivery_status === "delivered" && previousOrder?.delivery_status !== "delivered" && payload.items.some(line => line.fulfillment_type === "procurement") && !confirm("仍有採購品項未登記到貨。建議先核對採購；若確實已交付，可如實登記，但仍須補齊採購才可結案。是否繼續？")) return v2Show(orderMsg,"請先查看採購進度。");
        if (payload.status === "completed") {
          if (previousOrder?.status !== "completed") {
            const pendingPurchases = pendingLinkedPurchases(editingV2OrderId);
            if (pendingPurchases.length) return v2Show(orderMsg, pendingPurchaseMessage(pendingPurchases));
          }
          const pendingReceipt = orderLineItems.find((line) =>
            String(line.fulfillment_type || "") === "procurement"
          );
          if (pendingReceipt) {
            return v2Show(orderMsg, "採購品項「" + String(pendingReceipt.name || pendingReceipt.spec || "未命名品項") + "」尚未登記到貨，不能設為已完成；請先到叫貨單完成到貨入庫");
          }
          if (payload.delivery_status !== "delivered") return v2Show(orderMsg, "訂單尚未交付，不能設為已完成");
        }
        if (payload.status === "refunded" && previousOrder?.status !== "refunded") {
          const confirmed = window.confirm("確認商品已實際退回，並同意將此訂單的庫存品項退回可用庫存？\n\n若尚未收到退貨，請按取消並維持原狀態。");
          if (!confirmed) return v2Show(orderMsg, "已取消退款狀態變更，訂單尚未修改");
        }

        function tryUpdateLinkedCustomerStatus(orderStatus) {
          let raw = null;
          try { raw = sessionStorage.getItem(PENDING_CUSTOMER_ORDER_LINK_KEY); } catch (_) { raw = null; }
          clearPendingCustomerOrderLink();
          if (!raw) return;
          const link = safeParse(raw, null);
          const customerId = String(link?.customerId || "");
          if (!customerId) return;
          try {
            const listRaw = safeParse(localStorage.getItem(CUSTOMER_RECORDS_KEY), null);
            const list = Array.isArray(listRaw) ? listRaw.map(crNormalize) : [];
            const idx = list.findIndex((x) => String(x.id) === customerId);
            if (idx < 0) {
              v2Show(orderMsg, "訂單已儲存，但找不到對應客戶紀錄（未更新狀態）。");
              return;
            }
            list[idx] = { ...list[idx], status: orderStatus === "completed" ? "成交" : "洽談中" };
            localStorage.setItem(CUSTOMER_RECORDS_KEY, JSON.stringify(list));
            saveCustomerRecordToCloud(list[idx]).catch(() => {});
            if (typeof renderCustomerRecordsPage === "function") renderCustomerRecordsPage();
          } catch (e) {
            v2Show(orderMsg, "訂單已儲存，但更新客戶狀態失敗：" + String(e?.message || e || ""));
          }
        }

        let res;
        if (editingV2OrderId) {
          if (typeof DK.updateOrder !== "function") return v2Show(orderMsg, "Stage 7 寫入未載入");
          res = await DK.updateOrder({ ...payload, id: editingV2OrderId, expected_updated_at: editingV2OrderVersion });
        } else {
          for (const line of payload.items.filter((x) => x.fulfillment_type === "inventory")) {
            const item = DK.findItemById(line.item_id);
            const onHand = Number(item?.qty_on_hand) || 0;
            const need = Number(line.qty) || 0;
            if (onHand === 0) return v2Show(orderMsg, "品項「" + (item?.sku || line.item_id) + "」庫存為 0，無法成立訂單");
            if (need > onHand) return v2Show(orderMsg, "品項「" + (item?.sku || line.item_id) + "」庫存不足（現有 " + onHand + "，需要 " + need + "）");
          }
          if (typeof DK.createOrder !== "function") return v2Show(orderMsg, "Stage 7 寫入未載入");
          res = await DK.createOrder(payload);
        }
        if (!res || !res.ok) {
          v2Show(orderMsg, (res && res.error) || "訂單寫入失敗");
          return;
        }
        const savedId = (res.data && (res.data.id || (Array.isArray(res.data) ? res.data[0] && res.data[0].id : ""))) || editingV2OrderId || "";
        if (payload.shop_source && savedId) {
          pendingShopOrder=null;
          window.dispatchEvent(new Event("dk-shop-linked"));
          if (res.data?.shop_already_linked) {
            if (!res.refreshFailed) openV2OrderEditor(savedId);
            v2Show(orderMsg,"此網站單已建立後台訂單，已沿用原單，未重複建立或覆蓋。請核對原單內容及叫貨單；若上次儲存回應中斷，請在原單確認後儲存以補同步叫貨。");
            return false;
          }
        }
        auditAction(editingV2OrderId ? "編輯訂單" : "新增訂單", savedId);
        let builderLinkWarning = "";
        if (builderLink?.id && savedId) {
          const linked = await Promise.resolve()
            .then(() => window.stage7SetBuilderSubmissionStatus(builderLink.id,"converted",savedId))
            .catch(() => null);
          if (pendingBuilderSubmission === builderLink) pendingBuilderSubmission = null;
          if (linked?.ok) loadBuilderSubmissions().catch(() => {});
          else builderLinkWarning = " 訂單已建立，但配單草稿尚未標成已轉單。請先核對已建立的訂單，避免重複轉單。";
        }
        if (res.refreshFailed) {
          if (!editingV2OrderId && savedId) editingV2OrderId = savedId;
          v2Show(orderMsg, (res.error || "訂單已寫入，但畫面重新載入失敗。請重新整理頁面，不要再按一次儲存。") + builderLinkWarning);
          return;
        }
        orderGuard?.clean(savingSnapshot);
        editingV2OrderId = savedId || editingV2OrderId;
        editingV2OrderVersion = DK.getOrders().find(row => row.id === savedId)?.updated_at ?? null;
        if (orderGuard?.dirty()) {
          v2Show(orderMsg, "送出的版本已儲存；儲存期間新填的資料尚未儲存，請核對後再儲存。");
          return false;
        }
        const quoteNoteWarning = res.quoteNoteFailed ? (" " + (res.quoteNoteWarning || "報價備註尚未儲存。")) : "";
        const customerSourceWarning = res.customerSourceFailed ? (" " + (res.customerSourceWarning || "客戶來源尚未儲存。")) : "";
        const operationsWarning = res.operationsFailed ? (" " + (res.operationsWarning || "收款／交貨資料尚未儲存。")) : "";
        const customerName = String(payload.customer_name || "").trim();
        if (customerName) {
          try {
            const records = loadCustomerRecords();
            const phoneKey = String(payload.customer_phone || "").replace(/\D/g, "");
            let idx = phoneKey ? records.findIndex((r) => String(r.phone || "").replace(/\D/g, "") === phoneKey) : records.findIndex((r) => String(r.name || "").trim() === customerName);
            const nextCustomer = crNormalize(idx >= 0 ? records[idx] : {});
            nextCustomer.name = customerName;
            nextCustomer.phone = payload.customer_phone;
            nextCustomer.line = payload.customer_line;
            if(!["lost","cancelled"].includes(payload.status))nextCustomer.status = payload.status === "completed" ? "成交" : "洽談中";
            if (idx >= 0) records[idx] = nextCustomer; else records.unshift(nextCustomer);
            saveCustomerRecords(records);
            saveCustomerRecordToCloud(nextCustomer).catch(() => {});
          } catch (_) {}
        }
        let purchaseWarning = "";
        let purchaseSynced = false;
        if (["confirmed", "pending", "paid", "shipped", "completed"].includes(payload.status) && window.DKPurchaseOrderSync?.syncFromSalesOrder) {
          const purchaseSync = await window.DKPurchaseOrderSync.syncFromSalesOrder({ ...payload, id: savedId });
          purchaseSynced = !!purchaseSync?.ok && !purchaseSync.skipped;
          if (purchaseSync && Array.isArray(purchaseSync.warnings) && purchaseSync.warnings.length) purchaseWarning = " " + purchaseSync.warnings.join(" ");
          else if (!purchaseSync || !purchaseSync.ok) purchaseWarning = " 叫貨單同步失敗，請勿重複新增；請到叫貨單檢查。";
        }
        if (orderGuard?.dirty()) {
          v2Show(orderMsg, "訂單已儲存；後續新填的內容尚未儲存，請核對後再儲存。" + purchaseWarning);
          return false;
        }
        const savedMessage = (wasEditing ? "訂單已更新。" : "訂單已新增。") +
          (purchaseSynced ? " 叫貨單已同步。" : "") + quoteNoteWarning + customerSourceWarning + operationsWarning + purchaseWarning + builderLinkWarning;
        v2Show(orderMsg, savedMessage);
        if (!wasEditing && !["lost","cancelled"].includes(payload.status)) tryUpdateLinkedCustomerStatus(payload.status);
        else clearPendingCustomerOrderLink();
        if (purchaseWarning || quoteNoteWarning || customerSourceWarning || operationsWarning) showCenterToast(savedMessage, "error");
        else if (builderLinkWarning) showCenterToast(savedMessage, "warning");
        else if (purchaseSynced) showCenterToast(savedMessage, "success");
        else showSyncToast({ ok: true }, "訂單");
        renderV2Orders();
        renderV2Items();
        renderV2Reports();
        savedOk = true;
        setTimeout(() => {
          if (savingGeneration === orderEditorGeneration && !orderGuard?.dirty()) closeOrderEditor();
          if (saveBtn) {
            saveBtn.dataset.saving = "";
            saveBtn.disabled = false;
          }
        }, 800);
        return true;
      } catch (e) {
        v2Show(orderMsg, String(e && e.message ? e.message : e || "訂單寫入失敗"));
      } finally {
        if (saveBtn && !savedOk) {
          saveBtn.dataset.saving = "";
          saveBtn.disabled = false;
        }
      }
    }
    document.getElementById("orderSave")?.addEventListener("click", saveV2Order);

    makeSearchableItemSelect("orderLineItem", "orderLineItemSearch", "orderLineItemDropdown", { showQty: true, showCost: true, sellableOnly: true,
      onPick(itemId) {
        const priceInput = document.getElementById("orderLinePrice");
        const price = Number(DK.findItemById(itemId)?.price_list);
        if (priceInput) priceInput.value = Number.isFinite(price) && price > 0 ? String(price) : "";
      },
      orderCatalog(product) {
        const box = document.getElementById("orderManualBox");
        if (!box || !box.hidden) {
          v2Show(orderMsg, "請先完成或取消目前編輯的品項。");
          return false;
        }
        document.getElementById("orderManualToggle").click();
        const category = document.getElementById("orderManualCategory");
        if (![...category.options].some(option => option.value === product.categoryName)) {
          category.add(new Option(product.categoryName, product.categoryName));
        }
        category.value = product.categoryName;
        document.getElementById("orderManualName").value = product.name;
        document.getElementById("orderManualQty").value = document.getElementById("orderLineQty").value || "1";
        document.getElementById("orderManualPrice").value = Number(product.price) > 0 ? String(product.price) : "0";
        document.getElementById("orderManualCost").value = "0";
        document.getElementById("orderManualVendor").value = "";
        const type = document.getElementById("orderManualType");
        type.value = "procurement";
        type.dispatchEvent(new Event("change"));
        return true;
      }
    });
    makeSearchableItemSelect("ledgerItemId", "ledgerItemIdSearch", "ledgerItemIdDropdown");

    const restockForm = document.getElementById("restockForm");
    const restockMsg = document.getElementById("restockMsg");
    makeSearchableItemSelect("restockItemId", "restockItemSearch", "restockItemDropdown", {
      showQty: true,
      showCost: true,
      onPick: (itemId) => {
        const item = DK.findItemById(itemId);
        if (item) {
          const costEl = document.getElementById("restockUnitCost");
          if (costEl && (item.cost_unit != null && item.cost_unit !== "")) costEl.value = item.cost_unit;
          const dateEl = document.getElementById("restockInboundDate");
          if (dateEl) dateEl.value = item.inbound_date ? String(item.inbound_date).slice(0, 10) : todayStr();
        }
      }
    });
    document.getElementById("btnRestock")?.addEventListener("click", () => {
      const sel = document.getElementById("restockItemId");
      if (sel) sel.innerHTML = '<option value="">— 選擇品項 —</option>' + DK.getItems().map((i) => `<option value="${v2Esc(i.id)}">${v2Esc(i.name || "")}</option>`).join("");
      sel.value = "";
      const inp = document.getElementById("restockItemSearch");
      if (inp) inp.value = "";
      document.getElementById("restockQty").value = "1";
      document.getElementById("restockUnitCost").value = "";
      document.getElementById("restockInboundDate").value = todayStr();
      document.getElementById("restockFundingOwner").value = "hala";
      if (restockForm) restockForm.hidden = false;
      v2Hide(restockMsg);
    });
    document.getElementById("restockSubmit")?.addEventListener("click", async () => {
      if (!requirePerm("restock")) return;
      const btn = document.getElementById("restockSubmit");
      if (btn && btn.dataset.saving === "1") return;
      const itemId = document.getElementById("restockItemId")?.value;
      const qty = parseInt(document.getElementById("restockQty")?.value, 10);
      let unitCost = parseFloat(document.getElementById("restockUnitCost")?.value) || 0;
      if (!canPerm("viewCost")) unitCost = undefined;
      const inboundDate = document.getElementById("restockInboundDate")?.value || "";
      const fundingOwner = document.getElementById("restockFundingOwner")?.value || "hala";
      if (!itemId) return v2Show(restockMsg, "請選擇品項");
      if (!Number.isFinite(qty) || qty <= 0) return v2Show(restockMsg, "數量需大於 0");
      if (canPerm("viewCost") && unitCost < 0) return v2Show(restockMsg, "請填單位成本");
      if (btn) btn.dataset.saving = "1";
      try {
        const result = await DK.addLedgerEntry({
          item_id: itemId,
          type: "IN",
          qty,
          unit_cost: unitCost,
          ref_type: "PURCHASE",
          ref_id: "",
          note: "補貨",
          inbound_date: inboundDate || undefined,
          movement_type: "MANUAL_IN",
        });
        if (!result.ok) return v2Show(restockMsg, result.error || "入庫失敗");
        const ledgerRow = result.row || result.data || {};
        const ledgerId = ledgerRow.ledger_id || ledgerRow.id;
        if (ledgerId && typeof DK.stage7AssignInboundFunding === "function") {
          const funding = await DK.stage7AssignInboundFunding(ledgerId, fundingOwner);
          if (!funding.ok) return v2Show(restockMsg, "已入庫，但出資來源登記失敗：" + (funding.error || "請稍後重試"));
        }
        auditAction("補貨", itemId);
        v2Show(restockMsg, "已入庫，入庫日已更新");
        showSyncToast({ ok: true }, "補貨");
        renderV2Items();
        renderV2Ledger();
        refreshReplenishmentUI();
        if (restockForm) restockForm.hidden = true;
        setTimeout(() => { v2Hide(restockMsg); }, 1500);
      } finally {
        if (btn) btn.dataset.saving = "";
      }
    });
    document.getElementById("restockGoNew")?.addEventListener("click", () => {
      if (restockForm) restockForm.hidden = true;
      openV2ItemEditor(null);
    });

    document.getElementById("btnNewReplenishmentGroup")?.addEventListener("click", () => {
      openReplenishmentGroupForm(null);
    });
    document.getElementById("replenishmentGroupsPrev")?.addEventListener("click", () => {
      if (replenishmentGroupsPage <= 1) return;
      replenishmentGroupsPage -= 1;
      renderReplenishmentGroupsTable();
    });
    document.getElementById("replenishmentGroupsNext")?.addEventListener("click", () => {
      const total = (replenishmentGroupsCache || []).length;
      const totalPages = total === 0 ? 1 : Math.ceil(total / REPLENISHMENT_GROUPS_PAGE_SIZE);
      if (replenishmentGroupsPage >= totalPages) return;
      replenishmentGroupsPage += 1;
      renderReplenishmentGroupsTable();
    });
    document.getElementById("rgEditSave")?.addEventListener("click", () => {
      saveReplenishmentGroupFromForm();
    });
    document.getElementById("rgEditCancel")?.addEventListener("click", () => {
      const form = document.getElementById("replenishmentGroupForm");
      if (form) form.hidden = true;
      v2Hide(document.getElementById("replenishmentGroupMsg"));
    });

    // ---------- 報價單圖片（目前訂單／表單內容輸出，不另存資料）----------
    function fmtQuoteMoney(n) {
      const num = Number(n) || 0;
      return "NT$ " + Math.round(num).toLocaleString("zh-TW");
    }
    // Human-readable component order shared by the editor and every quotation output.
    // Sort a copy, not the order array: stock/procurement links and original line keys stay intact.
    function sortedOrderDisplayEntries(items) {
      const groups = [
        ["處理器", "CPU", "中央處理器"],
        ["主機板", "MB", "MOTHERBOARD"],
        ["記憶體", "RAM", "MEMORY"],
        ["SSD", "固態硬碟", "固態硬盤", "M.2 SSD", "NVME SSD"],
        ["硬碟", "HDD", "儲存空間", "儲存裝置"],
        ["顯示卡", "顯卡", "GPU", "VGA"],
        ["散熱", "散熱器", "CPU散熱器", "CPU散熱", "塔散", "風冷", "水冷", "水冷散熱器", "COOLER", "AIO"],
        ["電源供應器", "電源", "PSU"],
        ["機殼", "CASE"],
        ["整機", "套裝主機", "電腦主機", "筆記型電腦", "筆電"],
        ["作業系統", "系統", "OS"],
        ["螢幕", "顯示器", "MONITOR"],
        ["鍵盤", "滑鼠", "耳機", "周邊", "配件"],
        ["服務", "服務／其他", "服務/其他", "組裝", "工資", "其他"],
      ];
      const ranks = new Map();
      const normalize = value => String(value || "").normalize("NFKC").trim().toUpperCase();
      groups.forEach((group, rank) => group.forEach(category => ranks.set(normalize(category), rank)));
      return (Array.isArray(items) ? items : []).map((item, index) => ({
        item, index, rank: ranks.get(normalize(item?.category)) ?? groups.length,
      })).sort((a, b) => a.rank - b.rank || a.index - b.index);
    }
    function collectQuoteDataFromForm() {
      const orderNo = String(document.getElementById("orderNo")?.value || "").trim();
      const date = String(document.getElementById("orderDate")?.value || todayStr()).slice(0, 10);
      const customer = String(document.getElementById("orderCustomer")?.value || "").trim();
      const note = String(document.getElementById("orderQuoteNote")?.value || "").trim();
      const shipping = parseFloat(document.getElementById("orderShipping")?.value) || 0;
      const discount = parseFloat(document.getElementById("orderDiscount")?.value) || 0;
      const saleRaw = parseFloat(document.getElementById("orderTotalSale")?.value);
      const orderItems = (orderLineItems || []).map((l) => {
        const name = String(l.name || l.sku || "品項").trim();
        const spec = String(l.spec || "").trim();
        const parts = window.DKSystemParts?.read(spec) || [];
        const title = parts.length || !spec || spec === name ? name : (name + " " + spec).trim();
        let category = String(l.category || "").trim();
        if (!category) {
          const itemId = l.item_id ?? l.id;
          if (itemId && typeof DK.findItemById === "function") {
            try {
              const stock = DK.findItemById(itemId);
              category = String(stock?.category || "").trim();
            } catch (_) {
              category = "";
            }
          }
        }
        return {
          title,
          parts,
          category,
          qty: Number(l.qty) || 0,
          unit_price: Number(l.quote_unit_price ?? l.unit_price) || 0,
        };
      });
      const linesSum = orderItems.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unit_price) || 0), 0);
      const sale = Number.isFinite(saleRaw) ? saleRaw : linesSum;
      // Sort top-level lines before expanding whole-system details, so each system
      // stays together (its component rows must not be mixed into another system).
      const items = sortedOrderDisplayEntries(orderItems).flatMap(({ item: { parts, ...item } }) => parts.length ? [
        { ...item, unit_price: 0 },
        ...sortedOrderDisplayEntries(parts).map(({ item: part }) => ({ title: part.name, category: part.category, qty: part.qty * item.qty, unit_price: 0 }))
      ] : [item]);
      return {
        orderNo,
        date,
        customer,
        note,
        items,
        linesSum,
        sale,
        shipping,
        discount,
        originalTotal: sale + shipping,
        cashPrice: Math.max(0, sale + shipping - discount),
        grand: Math.max(0, sale + shipping - discount),
      };
    }
    function quoteFilename(data) {
      const datePart = String(data.date || todayStr()).replace(/-/g, "");
      const no = String(data.orderNo || "").replace(/[\\/:*?"<>|]+/g, "").trim();
      if (no) return "DK-報價單-" + no + ".png";
      return "DK-報價單-" + datePart + ".png";
    }
    function wrapCanvasText(ctx, text, maxWidth) {
      const s = String(text || "");
      if (!s) return [""];
      const lines = [];
      let line = "";
      for (const ch of s) {
        const test = line + ch;
        if (ctx.measureText(test).width > maxWidth && line) {
          lines.push(line);
          line = ch;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      return lines.length ? lines : [""];
    }
    function roundRectPath(ctx, x, y, w, h, r) {
      const rr = Math.min(r, w / 2, h / 2);
      ctx.beginPath();
      ctx.moveTo(x + rr, y);
      ctx.arcTo(x + w, y, x + w, y + h, rr);
      ctx.arcTo(x + w, y + h, x, y + h, rr);
      ctx.arcTo(x, y + h, x, y, rr);
      ctx.arcTo(x, y, x + w, y, rr);
      ctx.closePath();
    }
    function drawQuoteCanvas(data, showItemPrices = true) {
      const W = 1080;
      const H = 1528;
      const padX = 54;
      const contentW = W - padX * 2;
      const font = '"Noto Sans TC", "Microsoft JhengHei", "PingFang TC", sans-serif';
      const C = {
        bg: "#ffffff",
        text: "#111827",
        muted: "#6b7280",
        faint: "#f7f7f8",
        line: "#d9dce1",
        pink: "#ff5c7a",
        purple: "#7057e8",
      };
      const items = Array.isArray(data.items) ? data.items : [];
      const anyPrice = showItemPrices && items.some((it) => Number(it.unit_price) > 0);
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      ctx.textBaseline = "top";
      ctx.textAlign = "left";

      let titleSize = items.length >= 13 ? 20 : (items.length >= 9 ? 23 : 27);
      let titleLineH = items.length >= 13 ? 27 : (items.length >= 9 ? 31 : 36);
      let rowPad = items.length >= 13 ? 7 : (items.length >= 9 ? 9 : 13);
      const itemStartY = 260;
      // Reserve space before laying out items; never truncate delivery requirements.
      ctx.font = "600 17px " + font;
      const noteLines = String(data.note || "").trim().split(/\r?\n/)
        .flatMap(line => wrapCanvasText(ctx, line, contentW - 20));
      const hasNote = String(data.note || "").trim().length > 0;
      const noteHeight = hasNote ? 28 + noteLines.length * 24 : 0;
      const totalBoxY = H - 224 - noteHeight;
      const itemBottom = totalBoxY - 24;
      const priceW = anyPrice ? 208 : 0;
      const numberW = 42;
      const categoryW = 156;
      const specX = padX + numberW + categoryW + 14;
      const titleW = W - padX - specX - priceW - (anyPrice ? 20 : 0) - 10;

      // Keep specification tokens such as DDR5 / 6000 / RTX together when they fit.
      function wrapSpec(text, width) {
        const lines = [];
        let line = "";
        const tokens = String(text || "").match(/\([^()\n]*\)|（[^（）\n]*）|[A-Za-z0-9][A-Za-z0-9.*+_\/-]*|\n|\s+|./gu) || [];
        for (const token of tokens) {
          if (token === "\n") { lines.push(line.trimEnd()); line = ""; continue; }
          if (line && ctx.measureText(line + token).width > width) {
            lines.push(line.trimEnd());
            line = "";
          }
          if (!line && !token.trim()) continue;
          if (ctx.measureText(token).width > width) {
            const parts = wrapCanvasText(ctx, token, width);
            lines.push(...parts.slice(0, -1));
            line = parts[parts.length - 1];
          } else {
            line += token;
          }
        }
        if (line.trim() || !lines.length) lines.push(line.trimEnd());
        return lines;
      }

      function buildBlocks() {
        ctx.font = "700 " + titleSize + "px " + font;
        return items.map((it, idx) => {
          const qty = Math.max(0, Number(it.qty) || 0);
          const category = String(it.category || "").trim();
          const categoryLines = wrapSpec(category || "—", categoryW - 12);
          const qtySuffix = qty > 1 ? "  × " + qty : "";
          const lines = wrapSpec(String(it.title || "品項") + qtySuffix, titleW);
          const price = Number(it.unit_price);
          const hasPrice = anyPrice && Number.isFinite(price) && price > 0;
          const rowH = Math.max(lines.length * titleLineH, categoryLines.length * titleLineH, hasPrice ? 29 : 0) + rowPad * 2;
          return { lines, categoryLines, hasPrice, priceText: hasPrice ? fmtQuoteMoney(price) : "", rowH };
        });
      }

      let blocks = buildBlocks();
      let usedH = blocks.reduce((sum, block) => sum + block.rowH, 0);
      const availableH = itemBottom - itemStartY;
      while (usedH > availableH && titleSize > 16) {
        titleSize -= 1;
        titleLineH = Math.max(titleSize + 5, 22);
        rowPad = Math.max(4, rowPad - 1);
        blocks = buildBlocks();
        usedH = blocks.reduce((sum, block) => sum + block.rowH, 0);
      }

      if (usedH > availableH) throw new Error("規格內容超過一張 A4 可讀範圍，請縮短規格文字或分張報價；未產生不完整圖片");

      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, W, H);
      const topGrad = ctx.createLinearGradient(0, 0, W, 0);
      topGrad.addColorStop(0, C.pink);
      topGrad.addColorStop(1, C.purple);
      ctx.fillStyle = topGrad;
      ctx.fillRect(0, 0, W, 8);

      let y = 38;
      roundRectPath(ctx, padX, y, 58, 58, 14);
      ctx.fillStyle = topGrad;
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "800 25px " + font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("DK", padX + 29, y + 30);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = C.text;
      ctx.font = "800 31px " + font;
      ctx.fillText("DK Computer", padX + 76, y + 1);
      ctx.fillStyle = C.muted;
      ctx.font = "600 18px " + font;
      ctx.fillText("電腦整機｜中古電腦｜維修服務", padX + 76, y + 39);
      ctx.textAlign = "right";
      ctx.fillStyle = C.text;
      ctx.font = "800 39px " + font;
      ctx.fillText("報價單", W - padX, y + 1);
      ctx.fillStyle = C.pink;
      ctx.font = "700 15px " + font;
      ctx.fillText("QUOTATION", W - padX, y + 45);
      ctx.textAlign = "left";

      y = 118;
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(W - padX, y);
      ctx.stroke();

      const metaY = 138;
      const meta = [
        ["報價編號", data.orderNo || "（尚未編號）"],
        ["日期", data.date || "—"],
        ["客戶", data.customer || "—"],
      ];
      const metaWidths = [0, 350, 550];
      meta.forEach((row, idx) => {
        const x = padX + metaWidths[idx];
        ctx.fillStyle = C.muted;
        ctx.font = "600 17px " + font;
        ctx.fillText(row[0], x, metaY);
        ctx.fillStyle = C.text;
        ctx.font = "700 19px " + font;
        const valueLines = wrapCanvasText(ctx, row[1], idx === 2 ? 420 : 270).slice(0, 2);
        valueLines.forEach((line, lineIdx) => ctx.fillText(line, x, metaY + 26 + lineIdx * 24));
      });

      y = 222;
      ctx.fillStyle = C.purple;
      ctx.font = "800 20px " + font;
      ctx.fillText("類別", padX + numberW, y);
      ctx.fillText("規格／項目", specX, y);
      if (anyPrice) {
        ctx.textAlign = "right";
        ctx.fillText("單價", W - padX, y);
        ctx.textAlign = "left";
      }
      y = itemStartY - 8;
      ctx.strokeStyle = C.purple;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(W - padX, y);
      ctx.stroke();
      y = itemStartY;

      if (!blocks.length) {
        ctx.fillStyle = C.muted;
        ctx.font = "600 21px " + font;
        ctx.fillText("尚未加入品項", padX, y + 14);
      }
      blocks.forEach((block, idx) => {
        if (idx % 2 === 1) {
          ctx.fillStyle = C.faint;
          ctx.fillRect(padX, y, contentW, block.rowH);
        }
        ctx.fillStyle = C.text;
        ctx.font = "700 " + titleSize + "px " + font;
        ctx.fillText(String(idx + 1) + ".", padX + 4, y + rowPad);
        block.categoryLines.forEach((line, lineIdx) => {
          ctx.fillText(line, padX + numberW, y + rowPad + lineIdx * titleLineH);
        });
        block.lines.forEach((line, lineIdx) => {
          ctx.fillText(line, specX, y + rowPad + lineIdx * titleLineH);
        });
        if (block.hasPrice) {
          ctx.textAlign = "right";
          ctx.fillStyle = C.text;
          ctx.font = "700 20px " + font;
          ctx.fillText(block.priceText, W - padX - 10, y + rowPad + 2);
          ctx.textAlign = "left";
        }
        y += block.rowH;
        ctx.strokeStyle = C.line;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padX, y);
        ctx.lineTo(W - padX, y);
        ctx.stroke();
      });

      roundRectPath(ctx, padX, totalBoxY, contentW, 126, 15);
      ctx.fillStyle = C.faint;
      ctx.fill();
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = C.muted;
      ctx.font = "700 19px " + font;
      ctx.fillText("原價", padX + 28, totalBoxY + 24);
      ctx.textAlign = "right";
      ctx.fillStyle = C.text;
      ctx.font = "700 26px " + font;
      ctx.fillText(fmtQuoteMoney(Number.isFinite(Number(data.originalTotal)) ? data.originalTotal : data.grand), W - padX - 28, totalBoxY + 18);
      ctx.textAlign = "left";
      ctx.fillStyle = C.pink;
      ctx.font = "800 22px " + font;
      ctx.fillText("現金優惠價", padX + 28, totalBoxY + 76);
      ctx.textAlign = "right";
      ctx.fillStyle = C.text;
      ctx.font = "800 36px " + font;
      ctx.fillText(fmtQuoteMoney(Number.isFinite(Number(data.cashPrice)) ? data.cashPrice : data.grand), W - padX - 28, totalBoxY + 68);
      ctx.textAlign = "left";

      const footerY = H - 70;
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, footerY - 16);
      ctx.lineTo(W - padX, footerY - 16);
      ctx.stroke();
      ctx.fillStyle = C.muted;
      ctx.font = "600 17px " + font;
      if (hasNote) {
        ctx.fillText("備註", padX, totalBoxY + 142);
        noteLines.forEach((line, index) => ctx.fillText(line, padX + 10, totalBoxY + 168 + index * 24));
      }
      ctx.fillText("DK Computer", padX, footerY);
      ctx.textAlign = "right";
      ctx.fillStyle = C.pink;
      ctx.font = "700 18px " + font;
      ctx.fillText("官方 LINE  @315PEPPL", W - padX, footerY);
      ctx.textAlign = "left";
      return canvas;
    }
    async function buildQuoteCanvas() {
      const data = collectQuoteDataFromForm();
      const draw = () => drawQuoteCanvas(data);
      try {
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
      } catch (_) {}
      return { canvas: draw(), filename: quoteFilename(data), data };
    }
    let liveQuotePreviewTimer = null;
    function scheduleLiveQuotePreview() {
      const host = document.getElementById("orderLivePreview");
      const img = document.getElementById("orderLivePreviewImg");
      if (!host || !img || !orderForm || orderForm.hidden || window.innerWidth < 1280) return;
      if (liveQuotePreviewTimer) clearTimeout(liveQuotePreviewTimer);
      liveQuotePreviewTimer = setTimeout(() => {
        liveQuotePreviewTimer = null;
        try {
          const data = collectQuoteDataFromForm();
          const canvas = drawQuoteCanvas(data);
          img.src = canvas.toDataURL("image/png");
          img.alt = quoteFilename(data);
        } catch (_) {}
      }, 200);
    }
    orderForm?.addEventListener("input", scheduleLiveQuotePreview);
    orderForm?.addEventListener("change", scheduleLiveQuotePreview);
    window.addEventListener("resize", scheduleLiveQuotePreview);
    function quoteCanvasToBlob(canvas) {
      return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    }
    function directDownloadQuoteBlob(blob, filename) {
      if (!blob) return false;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2500);
      return true;
    }
    function isMobileQuoteDevice() {
      const ua = String(navigator.userAgent || "");
      return /Android|iPhone|iPad|iPod/i.test(ua)
        || !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
    }
    function sharePreparedQuote(file, blob, filename) {
      if (file && navigator.share && navigator.canShare) {
        try {
          if (navigator.canShare({ files: [file] })) {
            navigator.share({ files: [file], title: filename }).catch((e) => {
              if (!e || e.name !== "AbortError") directDownloadQuoteBlob(blob, filename);
            });
            return;
          }
        } catch (_) {}
      }
      directDownloadQuoteBlob(blob, filename);
    }
    const quoteModal = document.getElementById("quotePreviewModal");
    const quoteImg = document.getElementById("quotePreviewImg");
    const quotePriceToggle = document.getElementById("quotePreviewShowPrices");
    const quotePreviewDownload = document.getElementById("quotePreviewDownload");
    const quotePreviewStatus = document.getElementById("quotePreviewStatus");
    let quotePreviewData = null;
    let preparedQuote = null;
    let quotePreviewRevision = 0;

    function closeQuoteModal() {
      quotePreviewRevision++;
      quotePreviewData = null;
      preparedQuote = null;
      if (quoteModal) quoteModal.hidden = true;
    }

    async function renderQuotePreview() {
      const data = quotePreviewData;
      if (!data || !quoteModal || !quoteImg || !quotePreviewDownload || !quotePreviewStatus) return;
      const revision = ++quotePreviewRevision;
      const showItemPrices = quotePriceToggle?.checked !== false;
      preparedQuote = null;
      quotePreviewDownload.disabled = true;
      quoteImg.style.display = "none";
      quotePreviewStatus.hidden = false;
      quotePreviewStatus.textContent = "正在產生報價單…";
      try {
        if (document.fonts?.ready) await document.fonts.ready.catch(() => {});
        if (revision !== quotePreviewRevision) return;
        const canvas = drawQuoteCanvas(data, showItemPrices);
        const blob = await quoteCanvasToBlob(canvas);
        if (revision !== quotePreviewRevision) return;
        if (!blob) throw new Error("圖片產生失敗");
        const filename = quoteFilename(data);
        let file = null;
        try { file = new File([blob], filename, { type: "image/png" }); } catch (_) {}
        quoteImg.src = canvas.toDataURL("image/png");
        quoteImg.alt = filename;
        quoteImg.style.display = "";
        quotePreviewStatus.hidden = true;
        quotePreviewStatus.textContent = "";
        preparedQuote = { blob, filename, file };
        quotePreviewDownload.disabled = false;
      } catch (error) {
        if (revision === quotePreviewRevision) {
          quotePreviewStatus.textContent = "報價單圖片產生失敗：" + String(error?.message || error);
        }
      }
    }

    function openQuotePreviewFromEditor() {
      if (!requirePerm("quoteImage") || !quoteModal) return;
      quotePreviewData = collectQuoteDataFromForm();
      if (quotePriceToggle) quotePriceToggle.checked = true;
      if (quotePreviewDownload) quotePreviewDownload.textContent = isMobileQuoteDevice() ? "分享／儲存圖片" : "下載圖片";
      quoteModal.hidden = false;
      renderQuotePreview();
    }
    quotePriceToggle?.addEventListener("change", renderQuotePreview);
    document.getElementById("orderEditorQuotePreview")?.addEventListener("click", openQuotePreviewFromEditor);
    let quotePrintBusy = false;
    document.getElementById("orderQuotePreview")?.addEventListener("click", async () => {
      if (!requirePerm("quoteImage") || quotePrintBusy) return;
      const button = document.getElementById("orderQuotePreview");
      quotePrintBusy = true;
      if (button) { button.disabled = true; button.textContent = "準備列印…"; }
      try {
        const { canvas, filename } = await buildQuoteCanvas();
        if (typeof window.DKQuotePrint !== "function") throw new Error("列印功能尚未載入，請重新整理後再試");
        await window.DKQuotePrint(canvas, filename);
      } catch (e) {
        v2Show(orderMsg, "報價單列印失敗：" + String(e?.message || e));
      } finally {
        quotePrintBusy = false;
        if (button) { button.disabled = false; button.textContent = "列印報價單"; }
      }
    });
    document.getElementById("orderQuoteDownload")?.addEventListener("click", openQuotePreviewFromEditor);
    quotePreviewDownload?.addEventListener("click", () => {
      if (!preparedQuote || quoteModal?.hidden || !requirePerm("quoteImage")) return;
      const { blob, filename, file } = preparedQuote;
      if (isMobileQuoteDevice()) sharePreparedQuote(file, blob, filename);
      else directDownloadQuoteBlob(blob, filename);
    });
    document.getElementById("quotePreviewClose")?.addEventListener("click", closeQuoteModal);
    document.getElementById("quotePreviewClose2")?.addEventListener("click", closeQuoteModal);
    quoteModal?.addEventListener("click", (e) => {
      if (e.target === quoteModal) closeQuoteModal();
    });

    const expensesTbody = document.getElementById("expensesTbody");
    const expenseForm = document.getElementById("expenseForm");
    const expenseMsg = document.getElementById("expenseMsg");
    function renderV2Expenses() {
      if (!expensesTbody) return;
      const list = DK.getExpenses();
      const pageInfo = paginateV2(list, expensesPage, V2_PAGE_SIZE);
      expensesPage = pageInfo.page;
      expensesTbody.innerHTML = pageInfo.pageItems.map((e) => `<tr><td>${v2Esc(e.date)}</td><td>${v2Esc(EXPENSE_TYPE_LABEL[e.type] || e.type)}</td><td>${v2Esc(e.category)}</td><td>${v2FmtNum(e.amount)}</td><td class="muted">${v2Esc(e.note)}</td><td style="text-align:right"><button type="button" class="btn btn-ghost btn-sm btn-del-expense" data-id="${v2Esc(e.id)}">刪除</button></td></tr>`).join("");
      expensesTbody.querySelectorAll(".btn-del-expense").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (!requirePerm("deleteExpense")) return;
          if (!confirm("確定刪除？")) return;
          const id = btn.getAttribute("data-id");
          const rows = DK.getExpenses().filter((x) => x.id !== id);
          const syncP = DK.saveExpenses(rows);
          if (syncP) syncP.then((r) => showSyncToast(r, "支出刪除"));
          renderV2Expenses();
          renderV2Reports();
        });
      });

      const pager = document.getElementById("expensesPagination");
      if (pager) {
        const cur = pageInfo.page;
        const totalPages = pageInfo.totalPages;
        const total = pageInfo.total;
        let html = `<span class="pagination-info">共 ${total} 筆，第 ${cur} / ${totalPages} 頁</span>`;
        if (totalPages > 1) {
          html += `<span class="pagination-btns"><button type="button" class="btn btn-ghost btn-sm page-btn prev" data-page="${cur - 1}" ${cur <= 1 ? "disabled" : ""}>上一頁</button>`;
          for (let p = 1; p <= totalPages; p++) {
            const active = p === cur ? " current" : "";
            html += `<button type="button" class="btn btn-ghost btn-sm page-btn${active}" data-page="${p}">${p}</button>`;
          }
          html += `<button type="button" class="btn btn-ghost btn-sm page-btn next" data-page="${cur + 1}" ${cur >= totalPages ? "disabled" : ""}>下一頁</button></span>`;
        }
        pager.innerHTML = html;
      }
    }
    document.getElementById("btnNewExpense")?.addEventListener("click", () => {
      if (!requirePerm("expenses")) return;
      document.getElementById("expenseDate").value = todayStr();
      document.getElementById("expenseType").value = "OPEX";
      document.getElementById("expenseCategory").value = "";
      document.getElementById("expenseAmount").value = "";
      document.getElementById("expenseNote").value = "";
      if (expenseForm) expenseForm.hidden = false;
      v2Hide(expenseMsg);
    });
    document.getElementById("expenseCancel")?.addEventListener("click", () => { if (expenseForm) expenseForm.hidden = true; v2Hide(expenseMsg); });
    document.getElementById("expenseSave")?.addEventListener("click", () => {
      if (!requirePerm("expenses")) return;
      const date = document.getElementById("expenseDate")?.value;
      const amount = parseFloat(document.getElementById("expenseAmount")?.value);
      if (!date) return v2Show(expenseMsg, "請選日期");
      if (!Number.isFinite(amount) || amount < 0) return v2Show(expenseMsg, "請填金額");
      const rows = DK.getExpenses();
      rows.unshift({ id: "ex-" + Date.now(), date, type: document.getElementById("expenseType")?.value, category: document.getElementById("expenseCategory")?.value || "", amount, note: document.getElementById("expenseNote")?.value || "", ref_item_id: "", created_at: nowISO() });
      const syncP = DK.saveExpenses(rows);
      v2Show(expenseMsg, "已新增");
      if (syncP) syncP.then((r) => showSyncToast(r, "支出"));
      renderV2Expenses();
      renderV2Reports();
      setTimeout(() => { if (expenseForm) expenseForm.hidden = true; v2Hide(expenseMsg); }, 800);
    });

    const reportPeriodBtns = document.querySelectorAll(".report-period-btn");
    const reportCustomMonth = document.getElementById("reportCustomMonth");
    const reportCustomYear = document.getElementById("reportCustomYear");
    const reportMonthYearEl = document.getElementById("reportMonthYear");
    const reportMonthMonthEl = document.getElementById("reportMonthMonth");
    const reportYearYearEl = document.getElementById("reportYearYear");

    function fillReportPeriodOptions() {
      const currentYear = new Date().getFullYear();
      const years = [];
      for (let y = currentYear; y >= currentYear - 10; y--) years.push(y);
      if (reportMonthYearEl) reportMonthYearEl.innerHTML = years.map((y) => `<option value="${y}"${y === currentYear ? " selected" : ""}>${y} 年</option>`).join("");
      if (reportYearYearEl) reportYearYearEl.innerHTML = years.map((y) => `<option value="${y}"${y === currentYear ? " selected" : ""}>${y} 年</option>`).join("");
      const currentMonth = new Date().getMonth() + 1;
      if (reportMonthMonthEl) reportMonthMonthEl.innerHTML = Array.from({ length: 12 }, (_, i) => i + 1).map((m) => `<option value="${m}"${m === currentMonth ? " selected" : ""}>${m} 月</option>`).join("");
    }
    function getReportQueryParams() {
      const period = document.querySelector(".report-period-btn.active")?.getAttribute("data-period") || "week";
      if (period === "week") {
        const w = DK.reportWeeklySummary();
        return { period: "week", fromStr: w.weekFrom, toStr: w.weekTo, label: "本週", periodMonth: null, year: null };
      }
      if (period === "month") {
        const m = DK.reportMonthlySummary();
        return { period: "month", fromStr: m.monthFrom, toStr: m.monthTo, label: "本月", periodMonth: m.monthFrom, year: null };
      }
      if (period === "customMonth" && reportMonthYearEl && reportMonthMonthEl) {
        const y = parseInt(reportMonthYearEl.value, 10);
        const m = parseInt(reportMonthMonthEl.value, 10);
        const fromStr = `${y}-${String(m).padStart(2, "0")}-01`;
        const toStr = `${y}-${String(m).padStart(2, "0")}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
        return { period: "customMonth", fromStr, toStr, label: `${y}年${m}月`, periodMonth: fromStr, year: null };
      }
      if (period === "customYear" && reportYearYearEl) {
        const y = parseInt(reportYearYearEl.value, 10);
        return { period: "customYear", fromStr: `${y}-01-01`, toStr: `${y}-12-31`, label: `${y}年`, periodMonth: null, year: y };
      }
      const w = DK.reportWeeklySummary();
      return { period: "week", fromStr: w.weekFrom, toStr: w.weekTo, label: "本週", periodMonth: null, year: null };
    }

    let reportsRenderGen = 0;
      let lastReportProfitView = null;
      let lastReportInboundView = null;
    let settleInFlight = false;

    function numProfit(v) {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    }

    function profitFromCalc(calc, fallback) {
      const src = calc && typeof calc === "object" ? calc : {};
      const fb = fallback || {};
      return {
        revenue: numProfit(src.revenue_snapshot != null ? src.revenue_snapshot : (src.revenue != null ? src.revenue : fb.revenueTotal)),
        grossProfit: numProfit(src.gross_profit_snapshot != null ? src.gross_profit_snapshot : (src.gross_profit != null ? src.gross_profit : fb.ordersProfit)),
        operatingExpense: numProfit(src.operating_expense_snapshot != null ? src.operating_expense_snapshot : (src.operating_expense != null ? src.operating_expense : fb.operatingExpenseTotal)),
        cogsExpense: numProfit(src.cogs_expense_snapshot != null ? src.cogs_expense_snapshot : (src.cogs_expense != null ? src.cogs_expense : fb.cogsExpenseTotal)),
        distributable: numProfit(src.distributable_profit_snapshot != null ? src.distributable_profit_snapshot : (src.distributable_profit != null ? src.distributable_profit : fb.distributableProfit)),
        share35: numProfit(src.share_35_amount != null ? src.share_35_amount : (src.share35 != null ? src.share35 : fb.share35)),
        share40: numProfit(src.share_40_amount != null ? src.share_40_amount : (src.share40 != null ? src.share40 : fb.share40)),
        company: numProfit(src.company_retained_amount != null ? src.company_retained_amount : (src.companyRetained != null ? src.companyRetained : fb.companyRetained)),
        inventoryValue: numProfit(src.inventory_value != null ? src.inventory_value : fb.inventoryValue),
        cumulative: numProfit(src.company_retained_cumulative),
        status: src.status || "preview",
        alreadySettled: src.already_settled === true || src.status === "settled",
        canSettle: src.can_settle === true,
        settledAt: src.settled_at || "",
        settledByName: src.settled_by_display_name || "",
        periodMonth: src.period_month || fb.periodMonth || "",
        source: src.status === "settled" ? "snapshot" : "preview",
      };
    }

    async function loadReportProfit(params, live) {
      const fallback = profitFromCalc(null, live);
      fallback.inventoryValue = numProfit(live.inventoryValue);
      if (params.period === "customYear") {
        if (typeof window.stage7PreviewYearProfit === "function") {
          const res = await window.stage7PreviewYearProfit(params.year);
          if (res && res.ok && res.data) {
            const d = res.data;
            return {
              ...fallback,
              share35: numProfit(d.share_35_amount),
              share40: numProfit(d.share_40_amount),
              company: numProfit(d.company_retained_amount),
              inventoryValue: numProfit(d.inventory_value != null ? d.inventory_value : fallback.inventoryValue),
              cumulative: numProfit(d.company_retained_cumulative),
              status: "year",
              alreadySettled: false,
              canSettle: false,
              source: "year-months",
              yearMonths: Array.isArray(d.months) ? d.months : [],
            };
          }
        }
        let s35 = 0;
        let s40 = 0;
        let co = 0;
        const y = params.year;
        for (let m = 1; m <= 12; m++) {
          const fromStr = y + "-" + String(m).padStart(2, "0") + "-01";
          const toStr = y + "-" + String(m).padStart(2, "0") + "-" + String(new Date(y, m, 0).getDate()).padStart(2, "0");
          const monthLive = DK.reportSummaryByDateRange(fromStr, toStr);
          s35 += numProfit(monthLive.share35);
          s40 += numProfit(monthLive.share40);
          co += numProfit(monthLive.companyRetained);
        }
        return {
          ...fallback,
          share35: s35,
          share40: s40,
          company: co,
          canSettle: false,
          status: "year",
          source: "preview-fallback",
        };
      }
      if (params.periodMonth && typeof window.stage7PreviewMonthlyProfit === "function") {
        const res = await window.stage7PreviewMonthlyProfit(params.periodMonth);
        if (res && res.ok && res.data) return profitFromCalc(res.data, live);
      }
      if (typeof window.stage7PreviewProfitRange === "function") {
        const res = await window.stage7PreviewProfitRange(params.fromStr, params.toStr);
        if (res && res.ok && res.data) {
          const mapped = profitFromCalc(res.data, live);
          mapped.canSettle = false;
          return mapped;
        }
      }
      return { ...fallback, canSettle: false, source: "preview-fallback", status: "preview" };
    }

    function kpiCard(surface, icon, label, valueHtml, metaHtml) {
      return '<div class="kpi-card ' + surface + '"><span class="kpi-icon" aria-hidden="true">' + icon + "</span>" +
        '<div class="kpi-label">' + label + "</div>" +
        '<div class="kpi-value">' + valueHtml + "</div>" +
        '<div class="kpi-meta">' + metaHtml + "</div></div>";
    }

    function reportReceivableSummary(params) {
      const api = window.DKFinanceReport;
      if (!api || typeof DK.getOrders !== "function") return null;
      return api.receivables(DK.getOrders(), params.fromStr, params.toStr, getOrderDateStr, window.DKOrderPayment?.summary);
    }
    function renderReportReceivables(params) {
      const kpi = document.getElementById("reportReceivablesKpi");
      const detail = document.getElementById("reportReceivablesDetail");
      if (!kpi && !detail) return;
      const ar = reportReceivableSummary(params);
      if (!ar) {
        if (kpi) kpi.textContent = "應收款資料尚未載入";
        if (detail) detail.textContent = "無法取得應收款資料";
        return;
      }
      if (kpi) kpi.innerHTML =
        kpiCard(ar.total > 0 ? "surface-danger" : "surface-success", "💳", "全部尚未收回款項",
          '<span class="' + (ar.total > 0 ? "negative-number" : "positive-number") + '">NT$ ' + v2FmtNum(ar.total) + "</span>",
          ar.count + " 筆有效訂單｜跨月即時應收餘額") +
        kpiCard("surface-warning", "🧾", v2Esc(params.label) + "訂單尚未收款",
          '<span class="neutral-number">NT$ ' + v2FmtNum(ar.periodTotal) + "</span>",
          ar.periodCount + " 筆｜依訂單營業日期分類") +
        kpiCard(ar.review.length ? "surface-warning" : "surface-neutral", "🔎", "收款資料待核對",
          '<span class="neutral-number">' + ar.review.length + " 筆</span>",
          "標示或金額不一致者不計入確定應收款");
      if (detail) {
        const rows = [...ar.rows.map(r=>({...r,reason:""})), ...ar.review];
        detail.innerHTML = rows.length ? `<table class="table table-compact"><thead><tr><th>訂單編號</th><th>客戶</th><th>營業日期</th><th>收款狀態</th><th class="table-number">應收總額</th><th class="table-number">累計實收</th><th class="table-number">尚欠尾款</th><th>說明</th></tr></thead><tbody>${rows.map(r=>`<tr><td class="table-primary">${v2Esc(r.orderNo)}</td><td>${v2Esc(r.customer)}</td><td>${v2Esc(r.date)}</td><td>${v2Esc(r.paymentStatus)}</td><td class="table-number">${v2FmtNum(r.due)}</td><td class="table-number">${r.receivedKnown ? v2FmtNum(r.received) : "—"}</td><td class="table-number ${r.reason ? "warning-number" : "negative-number"}">${v2FmtNum(r.balance)}</td><td>${v2Esc(r.reason ? r.reason + "（未計入）" : r.inRange ? "查詢期間內" : "跨月份")}</td></tr>`).join("")}</tbody></table>` : '<p class="muted">目前沒有未收款或待核對資料。</p>';
      }
    }
    async function renderV2Reports() {
      const gen = ++reportsRenderGen;
      const params = getReportQueryParams();
      const live = DK.reportSummaryByDateRange(params.fromStr, params.toStr);
      const salesStats = (DK.reportSalesTypeStats && DK.reportSalesTypeStats(params.fromStr, params.toStr)) || { rows: [], pcCount: 0, partsCount: 0, serviceCount: 0 };
      const salesRows = Array.isArray(salesStats.rows) ? salesStats.rows : [];
      const inboundPromise = (typeof window.stage7InboundAmount === "function")
        ? window.stage7InboundAmount(params.fromStr, params.toStr)
        : Promise.resolve(null);
      const fundingPromise = (typeof DK.stage7InventoryFundingSummary === "function")
        ? DK.stage7InventoryFundingSummary()
        : Promise.resolve(null);
      let profit = await loadReportProfit(params, live);
      const inboundRes = await inboundPromise;
      const fundingRes = await fundingPromise;
      if (gen !== reportsRenderGen) return;
      renderReportReceivables(params);

      const isMonth = !!(params.periodMonth);
      const isYear = params.period === "customYear";
      const isSettled = isMonth && profit.alreadySettled;
      const opsRevenue = isMonth ? profit.revenue : numProfit(live.revenueTotal);
      const opsGross = isMonth ? profit.grossProfit : numProfit(live.ordersProfit);
      const opsOpex = isMonth ? profit.operatingExpense : numProfit(live.operatingExpenseTotal);
      const opsDist = isMonth ? profit.distributable : numProfit(live.distributableProfit);
      const opsCogs = isMonth ? profit.cogsExpense : numProfit(live.cogsExpenseTotal);
      lastReportProfitView = {
        params,
        live,
        profit,
        opsRevenue,
        opsGross,
        opsOpex,
        opsDist,
        opsCogs,
        isSettled,
        isMonth,
        isYear,
      };

      const profitCls = profitNumberClass(opsGross);
      const profitSurface = Number(opsGross) > 0 ? "surface-success" : (Number(opsGross) < 0 ? "surface-danger" : "surface-neutral");
      const distCls = profitNumberClass(opsDist);
      const distSurface = Number(opsDist) > 0 ? "surface-success" : (Number(opsDist) < 0 ? "surface-danger" : "surface-neutral");
      const elKpi = document.getElementById("reportKpiGrid");
      if (elKpi) {
        elKpi.innerHTML =
          kpiCard("surface-info", "💵", "營業額",
            '<span class="neutral-number">NT$ ' + v2FmtNum(opsRevenue) + "</span>",
            v2Esc(params.label) + " " + v2Esc(params.fromStr) + " ~ " + v2Esc(params.toStr) + (isSettled ? "｜已結算快照" : "")) +
          kpiCard(profitSurface, "📈", "訂單毛利",
            '<span class="' + profitCls + '">NT$ ' + v2FmtNum(opsGross) + "</span>",
            v2Esc(String(live.ordersCount)) + " 筆訂單（不含退款）") +
          kpiCard("surface-warning", "📤", "營業支出",
            '<span class="neutral-number">NT$ ' + v2FmtNum(opsOpex) + "</span>",
            "OPEX + OTHER｜另有進貨／COGS NT$ " + v2FmtNum(opsCogs) + "，不納入分潤扣除") +
          kpiCard(distSurface, "🧮", "可分配淨利",
            '<span class="' + distCls + '">NT$ ' + v2FmtNum(opsDist) + "</span>",
            Number(opsDist) <= 0 ? "本月無可分配利潤（虧損仍保留此數字）" : "訂單毛利 − 營業支出");
      }

      const settleBar = document.getElementById("reportSettleBar");
      const settleStatus = document.getElementById("reportSettleStatus");
      const settleBtn = document.getElementById("btnSettleMonth");
      if (settleBar) settleBar.hidden = false;
      if (isMonth && isSettled) {
        const when = profit.settledAt ? String(profit.settledAt).replace("T", " ").slice(0, 19) : "";
        const who = profit.settledByName ? ("｜" + profit.settledByName) : "";
        if (settleStatus) settleStatus.textContent = "已結算 " + (when || "") + who + "。後續修改訂單或支出不會改變本次金額。";
        if (settleBtn) {
          settleBtn.hidden = false;
          settleBtn.disabled = true;
          settleBtn.textContent = "已結算";
        }
      } else if (isMonth) {
        if (settleStatus) {
          settleStatus.textContent = profit.canSettle
            ? "此月份尚未結算，目前為即時預估。結算後金額將鎖定。"
            : "此月份為即時預估。結算需管理員權限，且須已執行 Stage 16 SQL；未來月份不可結算。";
        }
        if (settleBtn) {
          settleBtn.hidden = !profit.canSettle;
          settleBtn.disabled = settleInFlight || !profit.canSettle;
          settleBtn.textContent = "結算此月份";
        }
      } else if (isYear) {
        if (settleStatus) settleStatus.textContent = "年度分潤依各月份結算／預估加總，不可一次結算全年。";
        if (settleBtn) settleBtn.hidden = true;
      } else {
        if (settleStatus) settleStatus.textContent = "本週僅提供分潤預估，不能結算。請改用「本月」或「指定月份」。";
        if (settleBtn) settleBtn.hidden = true;
      }

      const invVal = numProfit(profit.inventoryValue != null ? profit.inventoryValue : live.inventoryValue);
      const inboundData = inboundRes && inboundRes.ok && inboundRes.data ? inboundRes.data : null;
      const inboundCoverage = inboundData && inboundData.coverage ? String(inboundData.coverage) : "";
      const inboundMeta = inboundData && inboundData.meta
        ? String(inboundData.meta)
        : (inboundRes && inboundRes.ok === false ? "尚未啟用入庫追蹤（請先執行 Stage 17 SQL）" : "依查詢期間實際入庫成本");
      const inboundAmountNull = !inboundData || inboundCoverage === "none" || inboundData.amount == null;
      const inboundValueHtml = inboundAmountNull
        ? '<span class="muted">—</span>'
        : '<span class="neutral-number">NT$ ' + v2FmtNum(numProfit(inboundData.amount)) + "</span>";
      lastReportInboundView = {
        amount: inboundAmountNull ? null : numProfit(inboundData.amount),
        meta: inboundMeta,
        coverage: inboundCoverage || "unavailable",
        trackingStart: inboundData && inboundData.tracking_start_date ? String(inboundData.tracking_start_date).slice(0, 10) : "",
        from: params.fromStr,
        to: params.toStr,
      };
      const elShare = document.getElementById("reportShareKpiGrid");
      if (elShare) {
        const fs = fundingRes && fundingRes.ok && fundingRes.data ? fundingRes.data : {};
        elShare.innerHTML =
          kpiCard("surface-info", "📥", "入庫金額",
            inboundValueHtml,
            v2Esc(inboundMeta)) +
          kpiCard("surface-neutral", "📦", "目前庫存總成本",
            '<span class="neutral-number">NT$ ' + v2FmtNum(invVal) + "</span>",
            "目前庫存資產成本（非該月月底快照）") +
          kpiCard("surface-warning", "🅱️", "BOSS 庫存成本",
            '<span class="neutral-number">NT$ ' + v2FmtNum(numProfit(fs.boss_inventory_cost)) + "</span>",
            "舊庫存與選擇 BOSS 出資的剩餘本金") +
          kpiCard("surface-info", "🅷", "HALA 庫存成本",
            '<span class="neutral-number">NT$ ' + v2FmtNum(numProfit(fs.hala_inventory_cost)) + "</span>",
            "未來進貨預設歸 HALA");
      }

      const elResult = document.getElementById("reportQueryResult");
      if (elResult) {
        elResult.hidden = true;
        elResult.innerHTML = "";
      }
      const elSalesKpi = document.getElementById("reportSalesTypeKpi");
      if (elSalesKpi) elSalesKpi.innerHTML = "整機 " + (salesStats.pcCount || 0) + "｜零組件 " + (salesStats.partsCount || 0) + "｜維修／服務 " + (salesStats.serviceCount || 0);
      const elSalesTable = document.getElementById("reportSalesTypeTable");
      if (elSalesTable) {
        elSalesTable.innerHTML = `<table class="table table-compact"><thead><tr><th>銷售類型</th><th class="table-number">訂單數</th><th class="table-number">營業額</th><th class="table-number">毛利</th><th class="table-number">平均客單</th></tr></thead><tbody>${salesRows.map((r) => {
          const pCls = profitNumberClass(r.profit);
          return `<tr><td class="table-primary">${v2Esc(r.salesType)}</td><td class="table-number neutral-number">${Number(r.count) || 0}</td><td class="table-number neutral-number">NT$ ${v2FmtNum(Number(r.revenue) || 0)}</td><td class="table-number ${pCls}">NT$ ${v2FmtNum(Number(r.profit) || 0)}</td><td class="table-number neutral-number">NT$ ${v2FmtNum(Number(r.avg) || 0)}</td></tr>`;
        }).join("")}</tbody></table>`;
      }
      const top20 = (DK.getEnrichedItems ? DK.getEnrichedItems() : [])
        .filter(isCurrentOnHandItem)
        .filter((x) => x.idle_days != null)
        .sort((a, b) => (b.idle_days ?? 0) - (a.idle_days ?? 0))
        .slice(0, 20);
      const elTop20 = document.getElementById("reportTop20");
      if (elTop20) elTop20.innerHTML = top20.length ? `<table class="table table-compact"><thead><tr><th>名稱</th><th>品類</th><th class="table-number">滯留天</th><th class="table-number">庫存價值</th></tr></thead><tbody>${top20.map((x) => { const nameSpec = (x.name === x.spec || !String(x.spec || "").trim()) ? (x.name || x.spec || "") : [x.name, x.spec].filter(Boolean).join(" ").trim(); return `<tr><td class="table-primary">${v2Esc(nameSpec)}</td><td class="table-secondary">${v2Esc(x.category)}</td><td class="table-number neutral-number">${x.idle_days}</td><td class="table-number neutral-number">${v2FmtNum(x.inventory_value)}</td></tr>`; }).join("")}</tbody></table>` : "<p class=\"muted\">無資料</p>";
      const testingPrep = DK.reportTestingPrep();
      const elTesting = document.getElementById("reportTestingPrep");
      if (elTesting) elTesting.innerHTML = testingPrep.length ? `<table class="table table-compact"><thead><tr><th>名稱</th><th>狀態</th><th class="table-number">數量</th></tr></thead><tbody>${testingPrep.map((x) => `<tr><td class="table-primary">${v2Esc(x.name)}</td><td class="table-secondary">${v2Esc(STATUS_LABEL[x.status] || x.status)}</td><td class="table-number neutral-number">${x.qty_on_hand}</td></tr>`).join("")}</tbody></table>` : "<p class=\"muted\">無</p>";
      const clearance = DK.reportClearance();
      const elClear = document.getElementById("reportClearance");
      if (elClear) elClear.innerHTML = clearance.length ? `<table class="table table-compact"><thead><tr><th>名稱</th><th>品類</th><th class="table-number">滯留天</th><th class="table-number">庫存價值</th></tr></thead><tbody>${clearance.map((x) => `<tr><td class="table-primary">${v2Esc(x.name)}</td><td class="table-secondary">${v2Esc(x.category)}</td><td class="table-number neutral-number">${x.idle_days}</td><td class="table-number neutral-number">${v2FmtNum(x.inventory_value)}</td></tr>`).join("")}</tbody></table>` : "<p class=\"muted\">無</p>";
    }
    reportPeriodBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        reportPeriodBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        if (reportCustomMonth) reportCustomMonth.style.display = (btn.getAttribute("data-period") === "customMonth") ? "flex" : "none";
        if (reportCustomYear) reportCustomYear.style.display = (btn.getAttribute("data-period") === "customYear") ? "flex" : "none";
        renderV2Reports();
      });
    });
    reportMonthYearEl?.addEventListener("change", renderV2Reports);
    reportMonthMonthEl?.addEventListener("change", renderV2Reports);
    reportYearYearEl?.addEventListener("change", renderV2Reports);

    const bossRepaymentDate = document.getElementById("bossRepaymentDate");
    if (bossRepaymentDate && !bossRepaymentDate.value) bossRepaymentDate.value = todayStr();
    document.getElementById("bossRepaymentSubmit")?.addEventListener("click", async () => {
      if (!requirePerm("reports")) return;
      const btn = document.getElementById("bossRepaymentSubmit");
      const msg = document.getElementById("bossRepaymentMsg");
      if (btn && btn.dataset.saving === "1") return;
      const amount = Number(document.getElementById("bossRepaymentAmount")?.value || 0);
      const paidAt = document.getElementById("bossRepaymentDate")?.value || todayStr();
      const note = document.getElementById("bossRepaymentNote")?.value || "";
      if (!Number.isFinite(amount) || amount <= 0) return v2Show(msg, "請輸入正確的返還金額");
      if (typeof DK.stage7RecordBossRepayment !== "function") return v2Show(msg, "本金返還功能尚未就緒");
      if (btn) btn.dataset.saving = "1";
      try {
        const result = await DK.stage7RecordBossRepayment(amount, paidAt, note);
        if (!result.ok) return v2Show(msg, result.error || "登記失敗");
        document.getElementById("bossRepaymentAmount").value = "";
        document.getElementById("bossRepaymentNote").value = "";
        v2Show(msg, "已登記 BOSS 本金返還");
        await renderV2Reports();
      } finally {
        if (btn) btn.dataset.saving = "";
      }
    });

    document.getElementById("btnSettleMonth")?.addEventListener("click", async () => {
      if (settleInFlight) return;
      if (!requirePerm("reports")) return;
      const view = lastReportProfitView;
      if (!view || !view.isMonth || !view.params.periodMonth) return;
      if (view.isSettled) return;
      const ym = String(view.params.periodMonth).slice(0, 7);
      const ok = window.confirm(
        "結算後，本月份的分潤金額將鎖定。\n後續修改訂單或支出，不會自動變更本次結算結果。\nStage 16 V1 不提供取消或重新結算。\n確定要結算 " + ym + " 嗎？"
      );
      if (!ok) return;
      settleInFlight = true;
      const btn = document.getElementById("btnSettleMonth");
      if (btn) btn.disabled = true;
      try {
        if (typeof window.stage7SettleMonthlyProfit !== "function") {
          window.alert("結算功能尚未就緒（需先執行 Stage 16 SQL）。");
          return;
        }
        const res = await window.stage7SettleMonthlyProfit(view.params.periodMonth);
        if (!res || !res.ok) {
          window.alert((res && res.error && (res.error.message || res.error)) || "結算失敗");
          return;
        }
        await renderV2Reports();
      } finally {
        settleInFlight = false;
      }
    });

    function csvCell(v) {
      const s = v == null ? "" : String(v);
      if (/[,"\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
      return s;
    }
    async function exportReportCSV(format) {
      if (!requirePerm("reports")) return;
      const params = getReportQueryParams();
      const live = DK.reportSummaryByDateRange(params.fromStr, params.toStr);
      const profit = await loadReportProfit(params, live);
      const isMonth = !!(params.periodMonth);
      const opsRevenue = isMonth ? profit.revenue : numProfit(live.revenueTotal);
      const opsGross = isMonth ? profit.grossProfit : numProfit(live.ordersProfit);
      const opsOpex = isMonth ? profit.operatingExpense : numProfit(live.operatingExpenseTotal);
      const opsDist = isMonth ? profit.distributable : numProfit(live.distributableProfit);
      const opsCogs = isMonth ? profit.cogsExpense : numProfit(live.cogsExpenseTotal);
      const settleStatus = profit.alreadySettled ? "已結算" : (params.period === "customYear" ? "年度加總" : "預估");
      const orders = (DK.getOrdersInDateRange && DK.getOrdersInDateRange(params.fromStr, params.toStr)) || [];
      const enrichedOrders = orders.map((o) => DK.enrichOrder(o));
      const inboundRes = (typeof window.stage7InboundAmount === "function")
        ? await window.stage7InboundAmount(params.fromStr, params.toStr)
        : null;
      const inboundData = inboundRes && inboundRes.ok && inboundRes.data ? inboundRes.data : null;
      const inboundCoverage = inboundData && inboundData.coverage ? String(inboundData.coverage) : "unavailable";
      const inboundAmountOut = (!inboundData || inboundCoverage === "none" || inboundData.amount == null)
        ? ""
        : numProfit(inboundData.amount);
      const inboundNote = inboundData && inboundData.meta
        ? String(inboundData.meta)
        : "尚未啟用入庫追蹤";
      const inboundStart = inboundData && inboundData.tracking_start_date
        ? String(inboundData.tracking_start_date).slice(0, 10)
        : "";
      if (format === "xlsx") {
        const ar = reportReceivableSummary(params);
        if (!window.DKFinanceReport || !ar) { alert("Excel 報表模組尚未載入，請重新整理頁面再試。"); return; }
        const salesStats = (DK.reportSalesTypeStats && DK.reportSalesTypeStats(params.fromStr, params.toStr)) || { rows: [] };
        try {
          window.DKFinanceReport.download({
            label: params.label, range: `${params.fromStr} ~ ${params.toStr}`,
            revenue: opsRevenue, gross: opsGross, ordersCount: live.ordersCount, opex: opsOpex, cogs: opsCogs,
            distributable: opsDist, settleStatus, settledAt: profit.settledAt || "",
            inventoryValue: numProfit(profit.inventoryValue != null ? profit.inventoryValue : live.inventoryValue),
            inboundAmount: inboundAmountOut, inboundStart, inboundNote, receivables: ar,
            salesRows: salesStats.rows || [],
            orders: enrichedOrders.map(o => ({ ...o, reportDate: getOrderDateStr(o), salesType: (DK.orderSalesTypeLabel && DK.orderSalesTypeLabel(o)) || "未分類" })),
          }, "DK_財務報表_" + params.fromStr + "_" + params.toStr + ".xlsx");
        } catch (error) { console.error("Excel 匯出失敗", error); alert("Excel 匯出失敗，原始報表未變動，請重新整理後再試。"); }
        return;
      }
      const headers = [
        "報表類型", "期間", "營業額", "訂單毛利合計", "訂單筆數",
        "營業支出（OPEX+OTHER）", "COGS支出（不納入分潤）", "可分配淨利",
        "結算狀態", "結算時間", "目前庫存總成本",
        "入庫金額", "入庫追蹤起始日", "入庫統計說明",
      ];
      const rows = [[
        params.label,
        `${params.fromStr} ~ ${params.toStr}`,
        opsRevenue,
        opsGross,
        live.ordersCount,
        opsOpex,
        opsCogs,
        opsDist,
        settleStatus,
        profit.settledAt || "",
        numProfit(profit.inventoryValue != null ? profit.inventoryValue : live.inventoryValue),
        inboundAmountOut,
        inboundStart,
        inboundNote,
      ]];
      let csv = "\uFEFF" + headers.join(",") + "\n";
      rows.forEach((r) => { csv += r.map(csvCell).join(",") + "\n"; });
      const salesStats = (DK.reportSalesTypeStats && DK.reportSalesTypeStats(params.fromStr, params.toStr)) || { rows: [] };
      csv += "\n銷售類型統計（僅已完成訂單）\n";
      csv += "銷售類型,訂單數,營業額,毛利,平均客單\n";
      (salesStats.rows || []).forEach((r) => {
        csv += [r.salesType, Number(r.count) || 0, Number(r.revenue) || 0, Number(r.profit) || 0, Number(r.avg) || 0].map(csvCell).join(",") + "\n";
      });
      csv += "\n訂單明細（查詢區間內，僅已完成訂單）\n";
      csv += "訂單編號,客戶,售價,運費,折扣,成本,毛利,毛利率,狀態,日期,銷售類型\n";
      enrichedOrders.forEach((o) => {
        const margin = o.gross_margin != null ? (o.gross_margin * 100).toFixed(1) + "%" : "";
        const salesType = (DK.orderSalesTypeLabel && DK.orderSalesTypeLabel(o)) || "未分類";
        csv += [o.order_no, o.customer_name, o.total_sale ?? "", o.shipping_income ?? "", o.discount ?? "", o.cogs_total ?? "", o.gross_profit ?? "", margin, o.status ?? "", getOrderDateStr(o), salesType].map(csvCell).join(",") + "\n";
      });
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "報表_" + new Date().toISOString().slice(0, 10) + ".csv";
      a.click();
      URL.revokeObjectURL(a.href);
    }
    document.getElementById("btnExportReport")?.addEventListener("click", exportReportCSV);
    document.getElementById("btnExportReportExcel")?.addEventListener("click", () => exportReportCSV("xlsx"));

    document.getElementById("itemsPagination")?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button[data-page]");
      if (!btn || btn.disabled) return;
      const page = parseInt(btn.getAttribute("data-page"), 10);
      if (!Number.isFinite(page)) return;
      itemsPage = page;
      renderV2Items();
    });
    document.getElementById("ledgerPagination")?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button[data-page]");
      if (!btn || btn.disabled) return;
      const page = parseInt(btn.getAttribute("data-page"), 10);
      if (!Number.isFinite(page)) return;
      ledgerPage = page;
      renderV2Ledger();
    });
    document.getElementById("ordersPagination")?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button[data-page]");
      if (!btn || btn.disabled) return;
      const page = parseInt(btn.getAttribute("data-page"), 10);
      if (!Number.isFinite(page)) return;
      ordersPage = page;
      renderV2Orders();
    });
    document.getElementById("expensesPagination")?.addEventListener("click", (e) => {
      const btn = e.target?.closest?.("button[data-page]");
      if (!btn || btn.disabled) return;
      const page = parseInt(btn.getAttribute("data-page"), 10);
      if (!Number.isFinite(page)) return;
      expensesPage = page;
      renderV2Expenses();
    });

    window.__adminV2Refresh = function () {
      // A delayed cloud response must not restore navigation from an inactive module.
      if (tabInv?.hidden || window.__dkAuthBootPending || window.DK?.isAdminAuthed?.() !== true) return;
      const active = document.querySelector(".v2-tab.active");
      const name = (active && active.getAttribute("data-v2")) || "items";
      if (!canPerm(name)) return;
      // Refresh content only: never rewrite the route, active menu or saved tab here.
      ["items", "ledger", "orders", "expenses", "reports"].forEach(panelName => {
        const panel = document.getElementById("v2-" + panelName);
        if (panel) panel.hidden = panelName !== name;
      });
      if (name === "items") { renderV2Items(); refreshReplenishmentUI(); }
      if (name === "ledger") renderV2Ledger();
      if (name === "orders") renderV2Orders();
      if (name === "expenses") renderV2Expenses();
      if (name === "reports") renderV2Reports();
    };
    if (!window.__dkCloudAutoSyncInitialized) {
      window.__dkCloudAutoSyncInitialized = true;
      let cloudSyncRunning = false;
      let lastCloudSyncAt = 0;
      const AUTO_SYNC_MIN_GAP_MS = 5000;
      const AUTO_SYNC_INTERVAL_MS = 30000;
      const syncCloudData = async function (reason) {
        if (cloudSyncRunning || document.hidden) return;
        if (!window.DK?.isAdminAuthed?.()) return;
        if (document.querySelector('[data-saving="1"]')) return;
        const now = Date.now();
        if (reason !== "interval" && now - lastCloudSyncAt < AUTO_SYNC_MIN_GAP_MS) return;
        const fetcher = window.DK?.fetchV2DataFromSupabase || window.fetchV2DataFromSupabase;
        if (typeof fetcher !== "function") return;
        cloudSyncRunning = true;
        try {
          const result = await fetcher();
          if (result && typeof result === "object") {
            lastCloudSyncAt = Date.now();
            if (typeof window.__adminV2Refresh === "function") window.__adminV2Refresh();
            try { window.dispatchEvent(new CustomEvent("dk:v2-cloud-refreshed", { detail: { reason } })); } catch (_) {}
          }
        } finally {
          cloudSyncRunning = false;
        }
      };
      window.addEventListener("focus", () => syncCloudData("focus"));
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden) syncCloudData("visible");
      });
      window.addEventListener("online", () => syncCloudData("online"));
      window.addEventListener("dk:v2-sync-failed", () => {
        if (typeof window.__adminV2Refresh === "function") window.__adminV2Refresh();
      });
      window.setInterval(() => syncCloudData("interval"), AUTO_SYNC_INTERVAL_MS);
    }
    fillV2CategoryOptions();
    fillReportPeriodOptions();
    var currentName = readSavedV2();
    switchV2Tab(currentName);
    window.__adminV2DKInitialized = true;
    return true;
  }

  function tryInitV2DK(retriesLeft) {
    if (retriesLeft == null) retriesLeft = 40;
    if (runV2DKBlock()) return;
    if (retriesLeft <= 0) {
      console.warn("admin3: DK 未就緒，庫存+記帳（報表/訂單查詢）可能無法使用，請重新整理頁面。");
      return;
    }
    if (document.readyState !== "complete") {
      document.addEventListener("DOMContentLoaded", function onReady() {
        document.removeEventListener("DOMContentLoaded", onReady);
        if (runV2DKBlock()) return;
        setTimeout(function () { tryInitV2DK(retriesLeft - 1); }, 150);
      });
      return;
    }
    setTimeout(function () { tryInitV2DK(retriesLeft - 1); }, 150);
  }
  tryInitV2DK();

  // ---------- init ----------
  async function bootAuthUI() {
    function restoreTabIfAuthed() {
      if (!window.DK?.isAdminAuthed?.()) return;
      const saved = (function () { try { return localStorage.getItem("dk_admin_active_tab"); } catch (_) { return null; } })();
      if (saved && VALID_TABS.includes(saved) && canPerm(saved)) switchTab(saved);
      else switchTab("inv");
    }
    if (!window.DK?.isAuthLoginModeSupabase?.()) {
      applyAuthUI();
      restoreTabIfAuthed();
      return;
    }
    if (loginCard) loginCard.hidden = true;
    if (panel) panel.hidden = true;
    if (logoutBtn) logoutBtn.hidden = true;
    if (authBootCard) authBootCard.hidden = false;
    window.__dkAuthBootPending = true;
    let result = { ok: false, reason: "unauthed" };
    try {
      const fn = window.DK.validateSupabaseAdminSession;
      result = typeof fn === "function" ? await fn() : result;
    } catch (_) {
      result = { ok: false, reason: "network" };
    }
    window.__dkAuthBootPending = false;
    if (authBootCard) authBootCard.hidden = true;
    applyAuthUI();
    if (result && result.ok) {
      restoreTabIfAuthed();
      try {
        if (typeof window.DK.pullVendorQuotesFromCloud === "function") {
          window.DK.pullVendorQuotesFromCloud().catch(function () {});
        }
        if (typeof window.DK.pullPurchaseOrdersFromCloud === "function") {
          window.DK.pullPurchaseOrdersFromCloud().catch(function () {});
        }
        if (typeof window.DK.fetchV2DataFromSupabase === "function") {
          window.DK.fetchV2DataFromSupabase().then(function () {
            try { if (typeof window.__adminV2Refresh === "function") window.__adminV2Refresh(); } catch (_) {}
          }).catch(function () {});
        }
      } catch (_) {}
      return;
    }
    if (result && result.reason === "profile_disabled") show(loginError, "此帳號已停用");
    else if (result && result.reason === "network") show(loginError, "登入服務暫時無法連線，請稍後再試。");
  }

  // ===== Stage 14-3 廠商對帳（不呼叫付款 RPC、不改採購／支出公式）=====
  (function bindVendorApWorkspace() {
    const root = document.getElementById("apWorkspace");
    if (!root || root.dataset.apBound === "1") return;
    root.dataset.apBound = "1";

    const AP_PO_STATUS = { ordered: "已叫貨", partial: "部分到貨", received: "已到貨" };
    const AP_RECON_STATUS = {
      DRAFT: "待核對",
      MISMATCH: "金額不符",
      CONFIRMED: "已確認",
      PAID: "已付款",
      VOID: "已作廢",
    };
    const AP_REVIEW_STATUS = {
      UNCHECKED: "未核對",
      MATCHED: "相符",
      MISMATCH: "金額不符",
    };
    const AP_WEEKDAYS = [
      { v: 1, t: "週一" },
      { v: 2, t: "週二" },
      { v: 3, t: "週三" },
      { v: 4, t: "週四" },
      { v: 5, t: "週五" },
      { v: 6, t: "週六" },
      { v: 7, t: "週日" },
    ];

    let apRows = [];
    let apSettingsByVendor = {};
    let apCandidates = [];
    let apReconciledPoVendorKeys = new Set();
    let apLoading = false;
    let apCreateBusy = false;
    let apDetailBusy = false;
    const AP_GO_LIVE_DEFAULT = "2026-08-27";
    let apActiveDetailId = null;
    let apDetailHeader = null;
    let apDetailItems = [];

    function apEl(id) { return document.getElementById(id); }
    function apToNum(v) {
      if (v === "" || v == null) return null;
      const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
      return Number.isFinite(n) ? n : null;
    }
    function apFmtNT(n) {
      const x = apToNum(n);
      if (x == null) return "—";
      return "NT$" + Math.round(x).toLocaleString("zh-TW");
    }
    function apPadYmd(y, m, d) {
      return String(y) + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
    }
    function apDateYmd(d) {
      const x = d instanceof Date ? d : new Date(d);
      if (Number.isNaN(x.getTime())) return "";
      return apPadYmd(x.getFullYear(), x.getMonth() + 1, x.getDate());
    }
    function apFmtDate(s) {
      const t = String(s || "").trim();
      if (!t) return "—";
      return t.slice(0, 10).replace(/-/g, "/");
    }
    function apShow(el, text) {
      if (!el) return;
      const t = String(text || "").trim();
      if (!t) { el.hidden = true; el.textContent = ""; return; }
      el.hidden = false;
      el.textContent = t;
    }
    function apItemVendor(it) {
      return String((it && (it.selectedVendor || it.manualVendor)) || "").trim();
    }
    function apItemPrice(it) {
      const a = apToNum(it && it.selectedUnitPrice);
      if (a != null) return a;
      return apToNum(it && it.manualUnitPrice);
    }
    function apItemQty(it) {
      const q = Math.max(1, Math.floor(Number(it && it.quantity) || 1));
      return q;
    }
    function apItemSpec(it) {
      return String((it && (it.selectedSpec || it.requestText)) || "").trim() || "品項";
    }
    function apVendorLines(order, vendorName) {
      const v = String(vendorName || "").trim();
      return ((order && order.items) || []).filter(function (it) { return apItemVendor(it) === v; });
    }
    function apVendorPreview(order, vendorName) {
      const lines = apVendorLines(order, vendorName);
      let amount = 0;
      let hasAmount = false;
      let missing = 0;
      const specs = [];
      lines.forEach(function (it) {
        specs.push(apItemSpec(it));
        const p = apItemPrice(it);
        const q = apItemQty(it);
        if (p == null) missing += 1;
        else { amount += p * q; hasAmount = true; }
      });
      return {
        lines: lines,
        amount: hasAmount ? amount : null,
        missing: missing,
        summary: specs.slice(0, 3).join("、") + (specs.length > 3 ? "…" : ""),
      };
    }
    function apYmdSafe(v) {
      const t = String(v == null ? "" : v).trim();
      if (!t) return "";
      const m = t.match(/^(\d{4}-\d{2}-\d{2})/);
      return m ? m[1] : "";
    }
    function apPoRecognitionDate(order) {
      const supplier = apYmdSafe(order && (order.supplierOrderDate || order.supplier_order_date));
      if (supplier) return supplier;
      return apYmdSafe(order && (order.createdAt || order.created_at));
    }
    function apPoDate(order) {
      return apPoRecognitionDate(order);
    }
    function apReadGoLiveDate() {
      try {
        const getCfg = (window.DK && window.DK.getConfig) || window.getConfig;
        const cfg = typeof getCfg === "function" ? getCfg() : null;
        const admin = cfg && cfg.admin && typeof cfg.admin === "object" ? cfg.admin : {};
        const nested = admin.ap && typeof admin.ap === "object" ? (admin.ap.ap_go_live_date || admin.ap.go_live_date) : "";
        const ymd = apYmdSafe(admin.ap_go_live_date || nested);
        if (ymd) return ymd;
      } catch (_) {}
      return AP_GO_LIVE_DEFAULT;
    }
    function apFillGoLiveInput() {
      const input = apEl("apGoLiveDate");
      if (input) input.value = apReadGoLiveDate();
    }
    function apSuggestedPeriod(type, weekday) {
      const today = new Date();
      const t = String(type || "").toUpperCase();
      if (t === "MONTHLY") {
        const y = today.getFullYear();
        const m = today.getMonth() + 1;
        const last = new Date(y, m, 0).getDate();
        return { start: apPadYmd(y, m, 1), end: apPadYmd(y, m, last) };
      }
      if (t === "WEEKLY") {
        const ws = Number(weekday) >= 1 && Number(weekday) <= 7 ? Number(weekday) : 1;
        const iso = today.getDay() === 0 ? 7 : today.getDay();
        const diff = (iso - ws + 7) % 7;
        const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - diff);
        const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
        return { start: apDateYmd(start), end: apDateYmd(end) };
      }
      return { start: "", end: "" };
    }
    function apReminderText(setting, period) {
      const t = String((setting && setting.settlement_type) || "").toUpperCase();
      if (t === "CUSTOM") return "手動期間";
      if (t === "MONTHLY") {
        const day = Number(setting && setting.monthly_anchor_day) || 1;
        const parts = String((period && period.start) || apDateYmd(new Date())).split("-");
        const y = Number(parts[0]);
        const m = Number(parts[1]);
        const last = new Date(y, m, 0).getDate();
        const d = Math.min(Math.max(day, 1), last);
        return apPadYmd(y, m, d);
      }
      if (t === "WEEKLY") return (period && period.end) || "—";
      return "—";
    }
    function apTypeLabel(type, setting) {
      const t = String(type || "").toUpperCase();
      if (t === "WEEKLY") {
        const w = AP_WEEKDAYS.find(function (x) { return x.v === Number(setting && setting.week_start_weekday); });
        return "週結" + (w ? "（" + w.t + "起）" : "");
      }
      if (t === "MONTHLY") return "月結";
      if (t === "CUSTOM") return "自訂期間";
      return "尚未設定結帳方式";
    }
    function apStatusBadge(st) {
      const s = String(st || "");
      let cls = "status-badge status-muted";
      if (s === "DRAFT") cls = "status-badge status-info";
      else if (s === "MISMATCH") cls = "status-badge status-danger";
      else if (s === "CONFIRMED" || s === "PAID") cls = "status-badge status-success";
      else if (s === "VOID") cls = "status-badge status-muted";
      return '<span class="' + cls + '">' + v2Esc(AP_RECON_STATUS[s] || s || "—") + "</span>";
    }
    function apDiffClass(d) {
      if (d == null || d === "") return "neutral-number";
      const n = Number(d);
      if (!Number.isFinite(n)) return "neutral-number";
      if (n === 0) return "positive-number";
      if (n > 0) return "negative-number";
      return "warning-number";
    }
    function apPaidLabel(st, row) {
      if (String(st || "") !== "PAID") return "未付款";
      const amt = apToNum(row && row.paid_amount);
      return amt != null ? "已付款 " + apFmtNT(amt) : "已付款";
    }
    function apMapCreateError(raw) {
      const m = String(raw || "");
      if (/admin only|42501|permission/i.test(m)) return "僅管理員可以建立對帳";
      if (/already exists for vendor\/period|active reconciliation already exists/i.test(m)) return "此廠商在此期間已有未作廢對帳";
      if (/already on active reconciliation/i.test(m)) return "此叫貨單／廠商已在其他對帳中";
      if (/status not eligible/i.test(m)) return "叫貨單狀態不符合（草稿／已取消不可建立）";
      if (/not on purchase order/i.test(m)) return "此叫貨單沒有該廠商明細";
      if (/deleted/i.test(m)) return "叫貨單已刪除，無法建立";
      if (/not found/i.test(m)) return "找不到叫貨單";
      if (/system_amount is server-computed/i.test(m)) return "系統金額由伺服器計算，請勿送出";
      if (/purchase_order_ids required/i.test(m)) return "請至少勾選一張叫貨單";
      if (/period_end must be/i.test(m)) return "期間迄日不可早於起日";
      if (/settlement_type_snapshot required/i.test(m)) return "請先設定該廠商結帳方式";
      return "建立對帳失敗";
    }
    function apMapUpdateError(raw) {
      const m = String(raw || "");
      if (/admin only|42501|permission/i.test(m)) return "僅管理員可以核對對帳";
      if (/cannot update PAID/i.test(m)) return "已付款對帳不可修改";
      if (/cannot update VOID/i.test(m)) return "已作廢對帳不可修改";
      if (/system_amount is immutable/i.test(m)) return "系統金額由伺服器鎖定，請勿送出";
      if (/vendor_claimed_amount must be/i.test(m)) return "請款金額不可為負數";
      if (/invalid review_status/i.test(m)) return "核對狀態不正確";
      if (/item not found/i.test(m)) return "找不到對帳品項";
      if (/reconciliation not found/i.test(m)) return "找不到對帳";
      if (/status must be CONFIRMED or MISMATCH/i.test(m)) return "狀態只能確認或標示金額不符";
      if (/item id required/i.test(m)) return "品項資料不完整";
      if (/id required/i.test(m)) return "對帳編號缺失";
      return "儲存核對失敗";
    }
    function apMapVoidError(raw) {
      const m = String(raw || "");
      if (/admin only|42501|permission/i.test(m)) return "僅管理員可以作廢對帳";
      if (/PAID cannot VOID/i.test(m)) return "已付款對帳不可作廢，請先取消付款";
      if (/cannot VOID/i.test(m)) return "目前狀態不可作廢";
      if (/reconciliation not found/i.test(m)) return "找不到對帳";
      return "作廢對帳失敗";
    }
    function apIsNetworkish(raw) {
      return /failed to fetch|network|timeout|abort|連線|網路/i.test(String(raw || ""));
    }
    function apMapPayError(raw, res) {
      if (res && (res.notAuthenticated || res.forbidden || res.permissionDenied)) return "僅管理員可執行付款";
      const m = String(raw || "");
      if (/admin only|42501|permission/i.test(m)) return "僅管理員可執行付款";
      if (/only CONFIRMED can be paid/i.test(m)) return "此對帳尚未確認，不能付款";
      if (/expense id collision/i.test(m)) return "付款記帳發生衝突，請重新整理確認狀態";
      if (/invalid paid amount/i.test(m)) return "付款金額無效";
      if (/reconciliation not found/i.test(m)) return "找不到對帳";
      if (apIsNetworkish(m)) return "連線失敗，請先重新整理確認是否已付款，避免重複操作。";
      return "付款失敗";
    }
    function apMapCancelPayError(raw, res) {
      if (res && (res.notAuthenticated || res.forbidden || res.permissionDenied)) return "僅管理員可取消付款";
      const m = String(raw || "");
      if (/admin only|42501|permission/i.test(m)) return "僅管理員可取消付款";
      if (/only PAID can cancel/i.test(m)) return "此對帳不是已付款狀態";
      if (/expense_id is not the deterministic|refusing to delete/i.test(m)) return "找不到此對帳對應的自動支出，已停止取消付款";
      if (/reconciliation not found/i.test(m)) return "找不到對帳";
      if (apIsNetworkish(m)) return "連線失敗，請先重新整理確認付款狀態後再操作。";
      return "取消付款失敗";
    }
    function apPayPreviewAmount(header) {
      const claimed = apToNum(header && header.vendor_claimed_amount);
      if (claimed != null) return claimed;
      return apToNum(header && header.system_amount);
    }
    function apFmtDateTime(s) {
      const t = String(s || "").trim();
      if (!t) return "—";
      const d = new Date(t);
      if (Number.isNaN(d.getTime())) return apFmtDate(t);
      const pad = function (n) { return String(n).padStart(2, "0"); };
      return d.getFullYear() + "/" + pad(d.getMonth() + 1) + "/" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
    }
    async function apRefreshExpenses() {
      try {
        const fn = (window.DK && window.DK.fetchV2DataFromSupabase) || window.fetchV2DataFromSupabase;
        if (typeof fn === "function") await fn();
      } catch (_) {}
      try {
        if (typeof window.__adminV2Refresh === "function") window.__adminV2Refresh();
      } catch (_) {}
    }
    function apReviewFromClaimed(claimed, system) {
      if (claimed == null) return "UNCHECKED";
      const sys = apToNum(system) || 0;
      return claimed - sys === 0 ? "MATCHED" : "MISMATCH";
    }
    function apDiffExplain(claimed, system) {
      if (claimed == null) return { n: null, label: "尚未核對", cls: "neutral-number" };
      const sys = apToNum(system) || 0;
      const n = claimed - sys;
      if (n === 0) return { n: 0, label: "金額相符", cls: "positive-number" };
      if (n > 0) return { n: n, label: "廠商多請 " + apFmtNT(n), cls: "negative-number" };
      return { n: n, label: "廠商少請 " + apFmtNT(-n), cls: "warning-number" };
    }
    function apReviewBadge(st) {
      const s = String(st || "UNCHECKED");
      let cls = "status-badge status-info";
      if (s === "MATCHED") cls = "status-badge status-success";
      else if (s === "MISMATCH") cls = "status-badge status-danger";
      return '<span class="' + cls + '">' + v2Esc(AP_REVIEW_STATUS[s] || s) + "</span>";
    }
    function apParseClaimedInput(el) {
      if (!el) return { ok: true, value: null };
      const raw = String(el.value || "").trim();
      if (!raw) return { ok: true, value: null };
      const n = Number(raw.replace(/,/g, ""));
      if (!Number.isFinite(n) || n < 0) return { ok: false, value: null };
      return { ok: true, value: n };
    }
    function apReadDetailForm() {
      const headerEl = apEl("apHeaderClaimed");
      const notesEl = apEl("apDetailNotes");
      const header = headerEl
        ? apParseClaimedInput(headerEl)
        : { ok: true, value: apToNum(apDetailHeader && apDetailHeader.vendor_claimed_amount) };
      const items = (apDetailItems || []).map(function (it) {
        const inp = apEl("apItemClaimed_" + apSafeItemDomId(it.id));
        const parsed = inp ? apParseClaimedInput(inp) : { ok: true, value: apToNum(it.vendor_claimed_amount) };
        return {
          id: String(it.id || ""),
          system_amount: apToNum(it.system_amount) || 0,
          vendor_claimed_amount: parsed.value,
          parseOk: parsed.ok,
          review_status: apReviewFromClaimed(parsed.ok ? parsed.value : null, it.system_amount),
        };
      });
      return {
        headerOk: header.ok,
        vendor_claimed_amount: header.value,
        notes: notesEl ? notesEl.value : String((apDetailHeader && apDetailHeader.notes) || ""),
        items: items,
      };
    }
    function apItemClaimedSum(form) {
      let sum = 0;
      let allFilled = true;
      (form.items || []).forEach(function (it) {
        if (it.vendor_claimed_amount == null) allFilled = false;
        else sum += it.vendor_claimed_amount;
      });
      return { sum: sum, allFilled: allFilled && (form.items || []).length > 0 };
    }
    function apConfirmGate(form) {
      const st = String((apDetailHeader && apDetailHeader.status) || "");
      if (st !== "DRAFT" && st !== "MISMATCH") return { ok: false, reason: "僅待核對或金額不符可確認" };
      if (apDetailBusy) return { ok: false, reason: "處理中" };
      if (!form.headerOk) return { ok: false, reason: "廠商請款金額格式不正確" };
      if (form.vendor_claimed_amount == null) return { ok: false, reason: "請先輸入廠商請款總額" };
      if (!(form.items || []).length) return { ok: false, reason: "沒有可核對的叫貨單" };
      for (let i = 0; i < form.items.length; i++) {
        const it = form.items[i];
        if (!it.parseOk) return { ok: false, reason: "有品項請款金額格式不正確" };
        if (it.vendor_claimed_amount == null) return { ok: false, reason: "所有叫貨單都需輸入請款" };
        if (it.review_status === "UNCHECKED") return { ok: false, reason: "所有叫貨單都需完成核對" };
      }
      const tot = apItemClaimedSum(form);
      if (!tot.allFilled) return { ok: false, reason: "所有叫貨單都需輸入請款" };
      if (Math.round(tot.sum) !== Math.round(form.vendor_claimed_amount)) {
        return { ok: false, reason: "逐單請款合計與廠商請款總額不一致" };
      }
      return { ok: true, reason: "" };
    }
    function apSyncDetailPreview() {
      if (!apDetailHeader) return;
      const form = apReadDetailForm();
      const sys = apToNum(apDetailHeader.system_amount) || 0;
      const claimedEl = apEl("apSumClaimed");
      const claimedHint = apEl("apSumClaimedHint");
      if (claimedEl) claimedEl.textContent = form.vendor_claimed_amount == null ? "尚未輸入" : apFmtNT(form.vendor_claimed_amount);
      if (claimedHint) claimedHint.textContent = form.vendor_claimed_amount == null ? "尚未輸入" : "";
      const expl = apDiffExplain(form.vendor_claimed_amount, sys);
      const diffEl = apEl("apSumDiff");
      const diffHint = apEl("apSumDiffHint");
      if (diffEl) {
        diffEl.className = "kpi-value " + expl.cls;
        diffEl.textContent = expl.n == null ? "尚未核對" : apFmtNT(expl.n);
      }
      if (diffHint) diffHint.textContent = expl.label;
      (form.items || []).forEach(function (it) {
        const sid = String(it.id || "").replace(/[^a-zA-Z0-9_-]/g, "_");
        const dEl = apEl("apItemDiff_" + sid);
        const rEl = apEl("apItemReview_" + sid);
        const ie = apDiffExplain(it.parseOk ? it.vendor_claimed_amount : null, it.system_amount);
        if (dEl) {
          dEl.className = "ap-item-diff " + ie.cls;
          dEl.textContent = ie.n == null ? "尚未核對" : ie.label;
        }
        if (rEl) rEl.innerHTML = apReviewBadge(it.review_status);
      });
      const tot = apItemClaimedSum(form);
      const sumEl = apEl("apItemSumValue");
      const warnEl = apEl("apItemSumWarn");
      if (sumEl) sumEl.textContent = tot.allFilled ? ("逐單請款合計：" + apFmtNT(tot.sum)) : "";
      if (warnEl) {
        const mismatch = tot.allFilled && form.vendor_claimed_amount != null && Math.round(tot.sum) !== Math.round(form.vendor_claimed_amount);
        warnEl.hidden = !mismatch;
      }
      const sumText = apEl("apDiffSummaryText");
      if (sumText) {
        sumText.className = expl.cls;
        sumText.textContent = expl.label;
      }
      const gate = apConfirmGate(form);
      const confirmBtn = apEl("apDetailConfirmBtn");
      if (confirmBtn) {
        confirmBtn.disabled = !gate.ok || apDetailBusy;
        confirmBtn.title = gate.ok ? "" : gate.reason;
      }
      const saveBtn = apEl("apDetailSaveBtn");
      if (saveBtn) saveBtn.disabled = apDetailBusy;
      const voidBtn = apEl("apDetailVoidBtn");
      if (voidBtn) voidBtn.disabled = apDetailBusy;
      const payBtn = apEl("apDetailPayBtn");
      if (payBtn) payBtn.disabled = apDetailBusy;
      const cancelPayBtn = apEl("apDetailCancelPayBtn");
      if (cancelPayBtn) cancelPayBtn.disabled = apDetailBusy;
    }

    function apSetListVisible(showList) {
      const list = apEl("apListView");
      const detail = apEl("apDetailView");
      if (list) list.hidden = !showList;
      if (detail) detail.hidden = showList;
    }

    function apVendors() {
      try {
        if (typeof getVendorOptionsFromConfig === "function") return getVendorOptionsFromConfig() || [];
      } catch (_) {}
      return [];
    }

    function apLoadOrders() {
      let list = [];
      try {
        if (window.DK && typeof window.DK.loadPurchaseOrdersRaw === "function") {
          list = window.DK.loadPurchaseOrdersRaw(false) || [];
        }
      } catch (_) { list = []; }
      return (Array.isArray(list) ? list : []).filter(function (o) {
        if (!o) return false;
        const del = o.deletedAt != null ? o.deletedAt : o.deleted_at;
        if (del != null && String(del).trim() !== "") return false;
        return true;
      });
    }

    function apEligibleCandidates(vendorName) {
      const v = String(vendorName || "").trim();
      if (!v) return [];
      const goLive = apReadGoLiveDate();
      return apLoadOrders().filter(function (o) {
        const st = String(o.status || "");
        if (st !== "ordered" && st !== "partial" && st !== "received") return false;
        if (!apVendorLines(o, v).length) return false;
        if (apReconciledPoVendorKeys.has(String(o.id) + "\u001f" + v)) return false;
        const rec = apPoRecognitionDate(o);
        if (!rec || rec < goLive) return false;
        return true;
      }).sort(function (a, b) {
        return String(apPoDate(b)).localeCompare(String(apPoDate(a)));
      });
    }

    function apComputeKpi(rows) {
      const list = Array.isArray(rows) ? rows : [];
      const now = new Date();
      const m0 = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      const m1 = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();
      let pendingPay = 0;
      let pendingReview = 0;
      let mismatch = 0;
      let paidMonth = 0;
      list.forEach(function (r) {
        const st = String(r.status || "");
        if (st === "CONFIRMED") {
          const claimed = apToNum(r.vendor_claimed_amount);
          const sys = apToNum(r.system_amount) || 0;
          pendingPay += claimed != null ? claimed : sys;
        }
        if (st === "DRAFT" || st === "MISMATCH") pendingReview += 1;
        if (st === "MISMATCH") mismatch += 1;
        if (st === "PAID") {
          const ts = Date.parse(r.paid_at || "");
          if (Number.isFinite(ts) && ts >= m0 && ts < m1) {
            paidMonth += apToNum(r.paid_amount) || 0;
          }
        }
      });
      return { pendingPay: pendingPay, pendingReview: pendingReview, mismatch: mismatch, paidMonth: paidMonth };
    }

    function apRenderKpi(rows) {
      const host = apEl("apKpiGrid");
      if (!host) return;
      const k = apComputeKpi(rows);
      host.innerHTML =
        '<div class="kpi-card surface-warning"><span class="kpi-icon" aria-hidden="true">💸</span>' +
          '<div class="kpi-label">待付款</div><div class="kpi-value warning-number">' + v2Esc(apFmtNT(k.pendingPay)) + "</div>" +
          '<div class="kpi-meta">已確認、尚未付款</div></div>' +
        '<div class="kpi-card surface-info"><span class="kpi-icon" aria-hidden="true">📝</span>' +
          '<div class="kpi-label">待核對</div><div class="kpi-value neutral-number">' + v2Esc(String(k.pendingReview)) + "</div>" +
          '<div class="kpi-meta">待核對或金額不符</div></div>' +
        '<div class="kpi-card surface-orange"><span class="kpi-icon" aria-hidden="true">⚠️</span>' +
          '<div class="kpi-label">金額不符</div><div class="kpi-value negative-number">' + v2Esc(String(k.mismatch)) + "</div>" +
          '<div class="kpi-meta">請款與系統應付不同</div></div>' +
        '<div class="kpi-card surface-success"><span class="kpi-icon" aria-hidden="true">✅</span>' +
          '<div class="kpi-label">本月已付款</div><div class="kpi-value positive-number">' + v2Esc(apFmtNT(k.paidMonth)) + "</div>" +
          '<div class="kpi-meta">依付款日（本地月份）</div></div>';
    }

    function apRenderRecent() {
      const host = apEl("apRecentHost");
      if (!host) return;
      const vendors = apVendors();
      const cards = [];
      vendors.forEach(function (name) {
        const s = apSettingsByVendor[name];
        if (!s) return;
        const period = apSuggestedPeriod(s.settlement_type, s.week_start_weekday);
        const reminder = apReminderText(s, period);
        const periodText = String(s.settlement_type).toUpperCase() === "CUSTOM"
          ? "手動期間"
          : (period.start && period.end ? apFmtDate(period.start) + " ～ " + apFmtDate(period.end) : "—");
        cards.push(
          '<div class="ap-recent-card">' +
            '<div class="ap-recent-card-head"><div class="vendor-card-title">' + v2Esc(name) + "</div>" +
            '<span class="status-badge status-info">' + v2Esc(apTypeLabel(s.settlement_type, s)) + "</span></div>" +
            '<div class="vendor-card-meta"><div>建議期間：' + v2Esc(periodText) + "</div>" +
            "<div>提醒日：" + v2Esc(reminder) + "</div></div>" +
            '<div class="table-actions"><button type="button" class="btn btn-ghost btn-sm secondary-action ap-recent-create" data-vendor="' + v2Esc(name) + '">建立對帳</button></div>' +
          "</div>"
        );
      });
      if (!cards.length) {
        host.innerHTML = '<p class="muted">尚未設定結帳方式。請先在下方展開「廠商結帳設定」。</p>';
        return;
      }
      host.innerHTML = cards.join("");
      host.querySelectorAll(".ap-recent-create").forEach(function (btn) {
        btn.addEventListener("click", function () { apOpenCreate(btn.getAttribute("data-vendor")); });
      });
    }

    function apRenderList(rows) {
      const tbody = apEl("apListTbody");
      const cards = apEl("apListCards");
      const state = apEl("apListState");
      const view = apEl("apHistoryView")?.value || "active";
      const list = (Array.isArray(rows) ? rows : []).filter(function (row) {
        const historical = row.status === "PAID" || row.status === "VOID";
        return view === "all" || historical === (view === "history");
      });
      const emptyText = view === "history" ? "尚無已付款或已作廢紀錄" : view === "all" ? "尚無廠商對帳紀錄" : "目前沒有待處理對帳；已付款與已作廢紀錄可至歷史紀錄查看。";
      if (state) {
        if (apLoading) apShow(state, "載入中…");
        else if (!list.length) apShow(state, emptyText);
        else apShow(state, "");
      }
      function rowHtml(r) {
        const id = String(r.id || "");
        const diff = r.difference;
        return {
          cells:
            "<td class=\"nowrap\">" + v2Esc(id) + "</td>" +
            "<td>" + v2Esc(r.vendor_name || "") + "</td>" +
            "<td class=\"nowrap\">" + v2Esc(apFmtDate(r.period_start) + " ～ " + apFmtDate(r.period_end)) + "</td>" +
            '<td class="table-number">' + v2Esc(apFmtNT(r.system_amount)) + "</td>" +
            '<td class="table-number">' + v2Esc(apFmtNT(r.vendor_claimed_amount)) + "</td>" +
            '<td class="table-number ' + apDiffClass(diff) + '">' + v2Esc(apFmtNT(diff)) + "</td>" +
            "<td>" + apStatusBadge(r.status) + "</td>" +
            "<td>" + v2Esc(apPaidLabel(r.status, r)) + "</td>" +
            '<td class="table-actions"><button type="button" class="btn btn-ghost btn-sm tertiary-action ap-view-btn" data-id="' + v2Esc(id) + '">查看</button></td>',
          card:
            '<div class="ap-recon-card">' +
              '<div class="ap-recon-card-head"><strong>' + v2Esc(id) + "</strong>" + apStatusBadge(r.status) + "</div>" +
              "<div>" + v2Esc(r.vendor_name || "") + "</div>" +
              '<div class="muted small">' + v2Esc(apFmtDate(r.period_start) + " ～ " + apFmtDate(r.period_end)) + "</div>" +
              '<div class="vendor-card-meta">系統 ' + v2Esc(apFmtNT(r.system_amount)) +
                "｜請款 " + v2Esc(apFmtNT(r.vendor_claimed_amount)) +
                '｜差異 <span class="' + apDiffClass(diff) + '">' + v2Esc(apFmtNT(diff)) + "</span></div>" +
              "<div>" + v2Esc(apPaidLabel(r.status, r)) + "</div>" +
              '<div class="table-actions"><button type="button" class="btn btn-ghost btn-sm tertiary-action ap-view-btn" data-id="' + v2Esc(id) + '">查看</button></div>' +
            "</div>",
        };
      }
      if (tbody) {
        if (!list.length) tbody.innerHTML = '<tr><td class="muted" colspan="9">' + v2Esc(emptyText) + '</td></tr>';
        else tbody.innerHTML = list.map(function (r) { return "<tr>" + rowHtml(r).cells + "</tr>"; }).join("");
      }
      if (cards) cards.innerHTML = list.map(function (r) { return rowHtml(r).card; }).join("");
      root.querySelectorAll(".ap-view-btn").forEach(function (btn) {
        btn.addEventListener("click", function () { apOpenDetail(btn.getAttribute("data-id")); });
      });
    }

    function apRenderSettings() {
      const host = apEl("apSettingsHost");
      if (!host) return;
      const vendors = apVendors();
      if (!vendors.length) {
        host.innerHTML = '<p class="muted">尚無廠商。請先在「廠商管理」新增廠商名稱。</p>';
        return;
      }
      host.innerHTML = '<div class="ap-settings-cards">' + vendors.map(function (name) {
        const s = apSettingsByVendor[name] || {};
        const type = String(s.settlement_type || "");
        const wd = Number(s.week_start_weekday) || 1;
        const day = Number(s.monthly_anchor_day) || 1;
        const weekOpts = AP_WEEKDAYS.map(function (w) {
          return '<option value="' + w.v + '"' + (w.v === wd ? " selected" : "") + ">" + w.t + "</option>";
        }).join("");
        return '<div class="ap-setting-card" data-vendor="' + v2Esc(name) + '">' +
          '<div class="vendor-card-title">' + v2Esc(name) + "</div>" +
          '<div class="field"><label>結帳方式</label>' +
          '<select class="ap-set-type">' +
            '<option value="">尚未設定結帳方式</option>' +
            '<option value="WEEKLY"' + (type === "WEEKLY" ? " selected" : "") + ">週結</option>" +
            '<option value="MONTHLY"' + (type === "MONTHLY" ? " selected" : "") + ">月結</option>" +
            '<option value="CUSTOM"' + (type === "CUSTOM" ? " selected" : "") + ">自訂期間</option>" +
          "</select></div>" +
          '<div class="ap-setting-row-extra">' +
            '<div class="field ap-set-week-wrap"' + (type === "WEEKLY" ? "" : " hidden") + "><label>每週起始</label><select class=\"ap-set-week\">" + weekOpts + "</select></div>" +
            '<div class="field ap-set-day-wrap"' + (type === "MONTHLY" ? "" : " hidden") + '><label>提醒日（1–31）</label><input class="ap-set-day" type="number" min="1" max="31" value="' + v2Esc(String(day)) + '" /></div>' +
          "</div>" +
          '<div class="field"><label>備註</label><input class="ap-set-notes" type="text" value="' + v2Esc(s.notes || "") + '" /></div>' +
          '<div class="table-actions"><button type="button" class="btn btn-ghost btn-sm secondary-action ap-set-save">儲存設定</button></div>' +
        "</div>";
      }).join("") + "</div>";

      host.querySelectorAll(".ap-setting-card").forEach(function (card) {
        const typeSel = card.querySelector(".ap-set-type");
        const weekWrap = card.querySelector(".ap-set-week-wrap");
        const dayWrap = card.querySelector(".ap-set-day-wrap");
        function syncVis() {
          const t = String(typeSel && typeSel.value || "");
          if (weekWrap) weekWrap.hidden = t !== "WEEKLY";
          if (dayWrap) dayWrap.hidden = t !== "MONTHLY";
        }
        if (typeSel) typeSel.addEventListener("change", syncVis);
        const saveBtn = card.querySelector(".ap-set-save");
        if (saveBtn) saveBtn.addEventListener("click", function () { apSaveSetting(card); });
      });
    }

    async function apSaveSetting(card) {
      if (!requirePerm("ap")) return;
      const name = card.getAttribute("data-vendor");
      const type = String((card.querySelector(".ap-set-type") && card.querySelector(".ap-set-type").value) || "").trim();
      const msg = apEl("apSettingsMsg");
      if (!type) { apShow(msg, "請選擇結帳方式"); return; }
      const week = card.querySelector(".ap-set-week");
      const day = card.querySelector(".ap-set-day");
      const notes = card.querySelector(".ap-set-notes");
      let uid = null;
      try {
        if (window.DK && typeof window.DK.getSupabaseAuthUser === "function") {
          const u = await window.DK.getSupabaseAuthUser();
          if (u && u.id) uid = u.id;
        }
      } catch (_) {}
      const saveFn = window.stage7SaveVendorSettlementSetting || (window.DK && window.DK.stage7SaveVendorSettlementSetting);
      if (!saveFn) { apShow(msg, "儲存功能未載入"); return; }
      apShow(msg, "儲存中…");
      const res = await saveFn({
        vendor_name: name,
        settlement_type: type,
        week_start_weekday: type === "WEEKLY" ? Number(week && week.value) || 1 : null,
        monthly_anchor_day: type === "MONTHLY" ? Number(day && day.value) || 1 : null,
        notes: notes ? notes.value : "",
        updated_by: uid,
      });
      if (!res || !res.ok) {
        apShow(msg, "儲存失敗：" + ((res && res.error) || "未知錯誤"));
        return;
      }
      apShow(msg, "已儲存「" + name + "」結帳設定");
      await apRefresh(false);
    }

    function apRenderCreatePos(vendorName) {
      const state = apEl("apCreatePoState");
      const host = apEl("apCreatePoCards");
      if (!host) return;
      apCandidates = apEligibleCandidates(vendorName);
      if (!vendorName) {
        host.innerHTML = "";
        apShow(state, "請先選廠商");
        return;
      }
      if (!apCandidates.length) {
        host.innerHTML = "";
        apShow(state, "沒有可建立對帳的叫貨單（已對帳／草稿／已取消／已刪除／啟用日期前已排除）");
        return;
      }
      apShow(state, "共 " + apCandidates.length + " 張候選叫貨單（已對帳／草稿／已取消／已刪除／啟用日期前已排除）");
      host.innerHTML = apCandidates.map(function (o) {
        const prev = apVendorPreview(o, vendorName);
        const miss = prev.missing > 0
          ? '<span class="status-badge status-warning">缺少單價 ×' + prev.missing + "</span>"
          : "";
        const amt = prev.missing && prev.amount == null
          ? '<span class="warning-number">【缺少單價】</span>'
          : v2Esc(apFmtNT(prev.amount)) + (prev.missing ? ' <span class="warning-number">（部分缺單價）</span>' : "");
        return '<div class="ap-po-card">' +
          '<label class="ap-po-check"><input type="checkbox" class="ap-po-cb" value="' + v2Esc(String(o.id)) + '" />' +
          "<span><strong>" + v2Esc(o.orderNo || o.order_no || o.id) + "</strong></span></label>" +
          '<div class="ap-po-card-head"><span class="status-badge status-info">' + v2Esc(AP_PO_STATUS[o.status] || o.status) + "</span>" + miss + "</div>" +
          '<div class="muted small">日期：' + v2Esc(apFmtDate(apPoDate(o))) + "</div>" +
          "<div>" + v2Esc(prev.summary || "—") + "</div>" +
          "<div>系統參考金額：" + amt + "</div>" +
        "</div>";
      }).join("");
    }

    function apFillCreateType(vendorName) {
      const label = apEl("apCreateTypeLabel");
      const s = apSettingsByVendor[vendorName];
      const startEl = apEl("apCreatePeriodStart");
      const endEl = apEl("apCreatePeriodEnd");
      if (!s || !s.settlement_type) {
        if (label) label.textContent = "尚未設定結帳方式";
        if (startEl) startEl.value = "";
        if (endEl) endEl.value = "";
        return;
      }
      if (label) label.textContent = apTypeLabel(s.settlement_type, s);
      const period = apSuggestedPeriod(s.settlement_type, s.week_start_weekday);
      const custom = String(s.settlement_type).toUpperCase() === "CUSTOM";
      if (custom) {
        if (startEl && !startEl.dataset.userEdited) startEl.value = "";
        if (endEl && !endEl.dataset.userEdited) endEl.value = "";
      } else {
        if (startEl) startEl.value = period.start;
        if (endEl) endEl.value = period.end;
      }
    }

    function apOpenCreate(preVendor, voidedHeader, originalItems) {
      if (!requirePerm("ap")) return;
      const modal = apEl("apCreateModal");
      const sel = apEl("apCreateVendor");
      const vendors = apVendors();
      if (sel) {
        sel.innerHTML = '<option value="">請選擇廠商</option>' + vendors.map(function (v) {
          return '<option value="' + v2Esc(v) + '">' + v2Esc(v) + "</option>";
        }).join("");
        if (preVendor) sel.value = preVendor;
      }
      const startEl = apEl("apCreatePeriodStart");
      const endEl = apEl("apCreatePeriodEnd");
      if (startEl) { startEl.value = ""; startEl.dataset.userEdited = ""; }
      if (endEl) { endEl.value = ""; endEl.dataset.userEdited = ""; }
      if (apEl("apCreateNotes")) apEl("apCreateNotes").value = "";
      apShow(apEl("apCreateMsg"), "");
      apShow(apEl("apCreateErrRaw"), "");
      apEl("apOpenConflict").hidden = true;
      apFillCreateType(sel && sel.value);
      apRenderCreatePos(sel && sel.value);
      if (voidedHeader && sel && sel.value === preVendor) {
        startEl.value = voidedHeader.period_start;
        endEl.value = voidedHeader.period_end;
        const originalIds = new Set(originalItems.map(function (item) { return String(item.purchase_order_id); }));
        let selected = 0;
        modal.querySelectorAll(".ap-po-cb").forEach(function (box) {
          box.checked = originalIds.has(box.value);
          if (box.checked) selected++;
        });
        apShow(apEl("apCreateMsg"), selected === originalIds.size && selected > 0
          ? "已帶入原對帳期間及叫貨單，可調整後建立新對帳。"
          : "原單有叫貨單目前無法帶入，請確認可選項目後再建立。");
      }
      if (modal) modal.hidden = false;
    }

    function apCloseCreate() {
      const modal = apEl("apCreateModal");
      if (modal) modal.hidden = true;
    }

    async function apSaveGoLiveDate() {
      if (!requirePerm("ap")) return;
      const input = apEl("apGoLiveDate");
      const msg = apEl("apGoLiveMsg");
      const ymd = apYmdSafe(input && input.value);
      if (!ymd) { apShow(msg, "請選擇有效日期"); return; }
      if (!window.confirm("修改對帳啟用日期只會影響尚未建立對帳的叫貨單，不會修改既有對帳。確定儲存？")) return;
      const getCfg = window.DK && window.DK.getConfig;
      const saveCfg = window.DK && window.DK.saveConfig;
      if (typeof getCfg !== "function" || typeof saveCfg !== "function") {
        apShow(msg, "設定功能未載入");
        return;
      }
      const cfg = getCfg() || {};
      const prevAdmin = cfg.admin && typeof cfg.admin === "object" ? cfg.admin : {};
      const admin = {};
      Object.keys(prevAdmin).forEach(function (k) { admin[k] = prevAdmin[k]; });
      admin.ap_go_live_date = ymd;
      const next = {};
      Object.keys(cfg).forEach(function (k) { next[k] = cfg[k]; });
      next.admin = admin;
      const btn = apEl("apGoLiveSave");
      if (btn) btn.disabled = true;
      apShow(msg, "儲存中…");
      try {
        saveCfg(next, { skipSupabase: true });
        if (window.DK && typeof window.DK.saveSiteConfigToSupabase === "function") {
          const result = await window.DK.saveSiteConfigToSupabase(next);
          if (!result || result.ok !== true) {
            apShow(msg, "本機已儲存。" + ((result && result.error) || "雲端同步失敗"));
            return;
          }
        }
        apShow(msg, "已儲存對帳啟用日期");
        apFillGoLiveInput();
        const modal = apEl("apCreateModal");
        const sel = apEl("apCreateVendor");
        if (modal && !modal.hidden && sel) apRenderCreatePos(sel.value);
      } catch (e) {
        apShow(msg, "本機已儲存。雲端同步失敗");
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function apSubmitCreate() {
      if (!requirePerm("ap")) return;
      if (apCreateBusy) return;
      const vendor = String((apEl("apCreateVendor") && apEl("apCreateVendor").value) || "").trim();
      const start = String((apEl("apCreatePeriodStart") && apEl("apCreatePeriodStart").value) || "").trim();
      const end = String((apEl("apCreatePeriodEnd") && apEl("apCreatePeriodEnd").value) || "").trim();
      const notes = String((apEl("apCreateNotes") && apEl("apCreateNotes").value) || "").trim();
      const msg = apEl("apCreateMsg");
      const rawEl = apEl("apCreateErrRaw");
      apShow(rawEl, "");
      const conflictBtn = apEl("apOpenConflict");
      conflictBtn.hidden = true;
      if (!vendor) { apShow(msg, "請選擇廠商"); return; }
      const setting = apSettingsByVendor[vendor];
      if (!setting || !setting.settlement_type) { apShow(msg, "尚未設定結帳方式"); return; }
      if (!start || !end) { apShow(msg, "請指定對帳期間"); return; }
      if (end < start) { apShow(msg, "期間迄日不可早於起日"); return; }
      const ids = Array.from(document.querySelectorAll("#apCreatePoCards .ap-po-cb:checked")).map(function (cb) { return cb.value; });
      if (!ids.length) { apShow(msg, "請至少勾選一張叫貨單"); return; }
      const missingWarned = apCandidates.some(function (o) {
        if (ids.indexOf(String(o.id)) === -1) return false;
        return apVendorPreview(o, vendor).missing > 0;
      });
      if (missingWarned && !window.confirm("部分品項【缺少單價】，系統金額可能偏低。仍要建立對帳？")) return;
      const fn = window.stage7CreateVendorReconciliation || (window.DK && window.DK.stage7CreateVendorReconciliation);
      if (!fn) { apShow(msg, "建立功能未載入"); return; }
      apCreateBusy = true;
      const submitBtn = apEl("apCreateSubmit");
      if (submitBtn) submitBtn.disabled = true;
      apShow(msg, "建立中…");
      try {
        const res = await fn({
          vendor_name: vendor,
          settlement_type_snapshot: setting.settlement_type,
          period_start: start,
          period_end: end,
          purchase_order_ids: ids,
          notes: notes,
        });
        if (!res || !res.ok) {
          const raw = (res && (res.error || (res.data && (res.data.message || res.data.details)))) || "";
          const periodConflict = /active reconciliation already exists for vendor\/period/i.test(raw)
            || /vendor_reconciliations_active_period_uidx/i.test(raw);
          if (periodConflict) {
            await apRefresh(false);
            const existing = apRows.find(function (row) {
              return row.vendor_name === vendor && row.period_start === start && row.period_end === end && row.status !== "VOID";
            });
            if (existing) {
              apShow(msg, "此期間已有對帳單 " + existing.id + "（" + (AP_RECON_STATUS[existing.status] || existing.status) + "）。");
              conflictBtn.hidden = false;
              conflictBtn.onclick = function () {
                apCloseCreate();
                apOpenDetail(existing.id);
              };
              return;
            }
          }
          apShow(msg, periodConflict ? "此廠商在此期間已有未作廢對帳，請至全部紀錄查看。" : apMapCreateError(raw));
          apShow(rawEl, raw ? ("診斷：" + String(raw).slice(0, 240)) : "");
          return;
        }
        apCloseCreate();
        if (apEl("apHistoryView")) apEl("apHistoryView").value = "active";
        apShow(apEl("apPageMsg"), "已建立對帳");
        await apRefresh(true);
        setTimeout(function () { apShow(apEl("apPageMsg"), ""); }, 2500);
      } finally {
        apCreateBusy = false;
        if (submitBtn) submitBtn.disabled = false;
      }
    }

    function apSnapshotRowsHtml(it) {
      let lines = it && it.line_snapshot_json;
      if (typeof lines === "string") {
        try { lines = JSON.parse(lines); } catch (_) { lines = []; }
      }
      if (!Array.isArray(lines)) lines = [];
      const snapRows = lines.map(function (ln) {
        return "<tr><td>" + v2Esc(ln.selectedSpec || ln.requestText || ln.id || "品項") +
          "</td><td class=\"table-number\">" + v2Esc(String(ln.quantity != null ? ln.quantity : "—")) +
          "</td><td class=\"table-number\">" + v2Esc(apFmtNT(ln.unit_price)) +
          "</td><td class=\"table-number\">" + v2Esc(apFmtNT(ln.line_total)) + "</td></tr>";
      }).join("");
      return snapRows
        ? '<div class="table-wrap ap-snap-wrap" style="margin-top:8px"><table class="table table-compact ap-snap-table"><thead><tr><th>品名／規格</th><th class="table-number">數量</th><th class="table-number">單價</th><th class="table-number">小計</th></tr></thead><tbody>' +
          snapRows + "</tbody></table></div>"
        : '<p class="muted">無凍結品項</p>';
    }

    function apSafeItemDomId(id) {
      return String(id || "").replace(/[^a-zA-Z0-9_-]/g, "_");
    }

    function apRenderDetailWorkspace() {
      const body = apEl("apDetailBody");
      if (!body || !apDetailHeader) return;
      const header = apDetailHeader;
      const st = String(header.status || "");
      const locked = st === "CONFIRMED" || st === "PAID" || st === "VOID";
      const editable = st === "DRAFT" || st === "MISMATCH";
      const canVoid = st === "DRAFT" || st === "MISMATCH" || st === "CONFIRMED";
      const sys = apToNum(header.system_amount) || 0;
      const claimed = apToNum(header.vendor_claimed_amount);
      const expl = apDiffExplain(claimed, sys);
      const claimedText = claimed == null ? "尚未輸入" : apFmtNT(claimed);
      const items = apDetailItems || [];
      const itemCards = items.map(function (it) {
        const sid = apSafeItemDomId(it.id);
        const ic = apToNum(it.vendor_claimed_amount);
        const ie = apDiffExplain(ic, it.system_amount);
        const review = it.review_status || apReviewFromClaimed(ic, it.system_amount);
        return '<div class="ap-item-card section-card-soft" data-item-id="' + v2Esc(String(it.id || "")) + '">' +
          '<div class="ap-item-head"><strong>' + v2Esc(it.order_no || it.purchase_order_id || "—") + "</strong>" +
          '<span id="apItemReview_' + sid + '">' + apReviewBadge(review) + "</span></div>" +
          '<div class="ap-item-amounts">' +
            '<div><div class="muted small">系統金額</div><div class="ap-item-sys">' + v2Esc(apFmtNT(it.system_amount)) + "</div></div>" +
            '<div class="field ap-item-claimed-field"><label for="apItemClaimed_' + sid + '">廠商請款</label>' +
            (editable
              ? '<input id="apItemClaimed_' + sid + '" class="ap-item-claimed" type="number" min="0" step="1" inputmode="decimal" value="' + (ic == null ? "" : v2Esc(String(ic))) + '" />'
              : '<div>' + v2Esc(ic == null ? "尚未輸入" : apFmtNT(ic)) + "</div>") +
            "</div>" +
            '<div><div class="muted small">差異</div><div id="apItemDiff_' + sid + '" class="ap-item-diff ' + ie.cls + '">' +
              v2Esc(ie.n == null ? "尚未核對" : ie.label) + "</div></div>" +
          "</div>" +
          "<details class=\"ap-item-snap\"><summary>查看品項</summary>" + apSnapshotRowsHtml(it) + "</details>" +
        "</div>";
      }).join("");

      let lockBanner = "";
      const payAmt = apPayPreviewAmount(header);
      if (st === "CONFIRMED") {
        lockBanner = '<div class="section-card surface-success ui-enter-soft ap-pay-card">' +
          '<div class="inv-section-head"><h3 class="h3 section-title">付款確認</h3><span class="status-badge status-success">已確認</span></div>' +
          '<div class="ap-pay-meta">' +
            "<div>廠商：" + v2Esc(header.vendor_name || "") + "</div>" +
            "<div>對帳期間：" + v2Esc(apFmtDate(header.period_start) + " ～ " + apFmtDate(header.period_end)) + "</div>" +
            "<div>系統應付：" + v2Esc(apFmtNT(sys)) + "</div>" +
            "<div>廠商請款：" + v2Esc(claimedText) + "</div>" +
            '<div>最終差異：<span class="' + expl.cls + '">' + v2Esc(expl.label) + "</span></div>" +
          "</div>" +
          '<div class="ap-pay-amount"><div class="muted small">本次付款金額</div>' +
            '<div class="ap-pay-amount-value positive-number">' + v2Esc(apFmtNT(payAmt)) + "</div>" +
            '<p class="muted small">全額付款，金額由系統依請款（若無則系統應付）決定，不可自行修改。</p>' +
          "</div></div>";
      } else if (st === "PAID") {
        const expId = String(header.expense_id || ("ex-ap-" + (header.id || ""))).trim();
        lockBanner = '<div class="section-card surface-success ap-pay-card">' +
          '<div class="inv-section-head"><h3 class="h3 section-title">已付款</h3><span class="status-badge status-success">已付款</span></div>' +
          '<div class="ap-pay-meta">' +
            '<div>付款金額 <strong class="positive-number">' + v2Esc(apFmtNT(header.paid_amount != null ? header.paid_amount : payAmt)) + "</strong></div>" +
            "<div>付款時間：" + v2Esc(apFmtDateTime(header.paid_at)) + "</div>" +
            "<div>支出編號：" + v2Esc(expId) + "</div>" +
          "</div>" +
          '<p class="muted small">已自動記入支出：進貨款</p></div>';
      } else if (st === "VOID") {
        lockBanner = '<div class="section-card-soft surface-neutral"><span class="status-badge status-muted">已作廢</span>' +
          '<p class="muted small">此對帳已作廢。可按「重新對帳」帶入原期間及可用的叫貨單。</p>' +
          '<button type="button" class="btn btn-primary" data-ap-act="recreate">重新對帳</button></div>';
      }

      let actions = "";
      if (editable) {
        actions = '<div class="ap-detail-actions">' +
            '<button type="button" class="btn btn-ghost secondary-action" id="apDetailSaveBtn" data-ap-act="save">儲存核對</button>' +
            '<button type="button" class="btn btn-primary primary-action" id="apDetailConfirmBtn" data-ap-act="confirm">確認對帳</button>' +
            (canVoid ? '<button type="button" class="btn danger-action" id="apDetailVoidBtn" data-ap-act="void">作廢對帳</button>' : "") +
          "</div>";
      } else if (st === "CONFIRMED") {
        actions = '<div class="ap-detail-actions">' +
            '<button type="button" class="btn btn-primary primary-action" id="apDetailPayBtn" data-ap-act="pay">確認付款</button>' +
            '<button type="button" class="btn danger-action" id="apDetailVoidBtn" data-ap-act="void">作廢對帳</button>' +
          "</div>";
      } else if (st === "PAID") {
        actions = '<div class="ap-detail-actions ap-detail-actions-cancel-pay">' +
            '<button type="button" class="btn btn-ghost tertiary-action ap-cancel-pay-btn" id="apDetailCancelPayBtn" data-ap-act="cancel-pay">取消付款</button>' +
          "</div>";
      } else if (canVoid) {
        actions = '<div class="ap-detail-actions ap-detail-actions-void-only">' +
              '<button type="button" class="btn danger-action" id="apDetailVoidBtn" data-ap-act="void">作廢對帳</button>' +
            "</div>";
      }

      body.innerHTML =
        (lockBanner || "") +
        '<div class="section-card ui-enter">' +
          '<div class="inv-section-head"><h3 class="h3 section-title">對帳基本資料</h3>' + apStatusBadge(st) + "</div>" +
          '<div class="ap-detail-meta">' +
            "<div>對帳編號：" + v2Esc(header.id || "") + "</div>" +
            "<div>廠商：" + v2Esc(header.vendor_name || "") + "</div>" +
            "<div>結帳方式：" + v2Esc(apTypeLabel(header.settlement_type_snapshot, { settlement_type: header.settlement_type_snapshot })) + "</div>" +
            "<div>對帳期間：" + v2Esc(apFmtDate(header.period_start) + " ～ " + apFmtDate(header.period_end)) + "</div>" +
            "<div>目前狀態：" + v2Esc(AP_RECON_STATUS[st] || st) + "</div>" +
          "</div>" +
        "</div>" +
        '<div class="kpi-grid ap-detail-summary ui-enter">' +
          '<div class="kpi-card surface-neutral"><div class="kpi-label">系統應付</div><div class="kpi-value" id="apSumSystem">' + v2Esc(apFmtNT(sys)) + "</div></div>" +
          '<div class="kpi-card surface-info"><div class="kpi-label">廠商請款</div><div class="kpi-value" id="apSumClaimed">' + v2Esc(claimedText) + "</div>" +
            '<div class="kpi-meta" id="apSumClaimedHint">' + (claimed == null ? "尚未輸入" : "") + "</div></div>" +
          '<div class="kpi-card"><div class="kpi-label">差異</div><div class="kpi-value ' + expl.cls + '" id="apSumDiff">' +
            v2Esc(expl.n == null ? "尚未核對" : apFmtNT(expl.n)) + "</div>" +
            '<div class="kpi-meta" id="apSumDiffHint">' + v2Esc(expl.label) + "</div></div>" +
        "</div>" +
        '<div class="section-card">' +
          '<h3 class="h3 section-title">廠商請款輸入</h3>' +
          '<div class="field ap-header-claimed-field"><label for="apHeaderClaimed">廠商請款總額</label>' +
          (editable
            ? '<input id="apHeaderClaimed" type="number" min="0" step="1" inputmode="decimal" value="' + (claimed == null ? "" : v2Esc(String(claimed))) + '" />'
            : '<div class="ap-readonly-amount">' + v2Esc(claimedText) + "</div>") +
          "</div>" +
          '<div class="field"><label for="apDetailNotes">備註</label>' +
          (editable
            ? '<input id="apDetailNotes" type="text" value="' + v2Esc(header.notes || "") + '" />'
            : '<div class="muted">' + v2Esc(header.notes || "—") + "</div>") +
          "</div>" +
        "</div>" +
        '<div class="section-card">' +
          '<div class="inv-section-head"><h3 class="h3 section-title">逐張叫貨單核對</h3></div>' +
          (itemCards || '<p class="muted">無明細</p>') +
          '<div id="apItemSumValue" class="muted small admin-msg-gap"></div>' +
          '<div id="apItemSumWarn" class="ap-item-sum-warn surface-warning" hidden>逐單請款合計與廠商請款總額不一致</div>' +
        "</div>" +
        '<div class="section-card-soft">' +
          '<h3 class="h3 section-title">差異摘要</h3>' +
          '<p id="apDiffSummaryText" class="' + expl.cls + '">' + v2Esc(expl.label) + "</p>" +
        "</div>" +
        actions;
      const editor = apEl("apDetailView");
      if (editor) {
        if (actions) editor.classList.add("ap-detail-has-actions");
        else editor.classList.remove("ap-detail-has-actions");
      }
      apSyncDetailPreview();
    }

    async function apOpenDetail(id) {
      if (!requirePerm("ap")) return;
      const body = apEl("apDetailBody");
      if (!body) return;
      apActiveDetailId = String(id || "");
      apSetListVisible(false);
      body.innerHTML = '<p class="muted">載入中…</p>';
      apShow(apEl("apDetailMsg"), "");
      apShow(apEl("apDetailDiag"), "");
      const header = apRows.find(function (r) { return String(r.id) === String(id); });
      const fetchItems = window.stage7FetchVendorReconciliationItems || (window.DK && window.DK.stage7FetchVendorReconciliationItems);
      let items = [];
      if (fetchItems) {
        const res = await fetchItems(id);
        if (res && res.ok && Array.isArray(res.data)) items = res.data;
        else if (!res || !res.ok) {
          body.innerHTML = '<p class="muted">載入明細失敗：' + v2Esc((res && res.error) || "未知錯誤") + "</p>";
          return;
        }
      }
      if (!header) {
        body.innerHTML = '<p class="muted">找不到對帳</p>';
        return;
      }
      apDetailHeader = header;
      apDetailItems = items;
      apRenderDetailWorkspace();
    }

    function apRpcRaw(res) {
      return (res && (res.error || (res.data && (res.data.message || res.data.details || res.data.hint)))) || "";
    }

    async function apSaveDetail(opts) {
      opts = opts || {};
      if (!apDetailHeader || apDetailBusy) return;
      const st = String(apDetailHeader.status || "");
      if (opts.confirm) {
        if (st !== "DRAFT" && st !== "MISMATCH") return;
      } else if (st !== "DRAFT" && st !== "MISMATCH") {
        apShow(apEl("apDetailMsg"), "目前狀態不可修改");
        return;
      }
      const form = apReadDetailForm();
      if (!form.headerOk || form.items.some(function (it) { return !it.parseOk; })) {
        apShow(apEl("apDetailMsg"), "請款金額格式不正確");
        return;
      }
      if (opts.confirm) {
        const gate = apConfirmGate(form);
        if (!gate.ok) {
          apShow(apEl("apDetailMsg"), gate.reason);
          return;
        }
        const expl = apDiffExplain(form.vendor_claimed_amount, apDetailHeader.system_amount);
        if (expl.n != null && expl.n !== 0) {
          const ok = window.confirm(
            "系統應付 " + apFmtNT(apDetailHeader.system_amount) + "\n" +
            "廠商請款 " + apFmtNT(form.vendor_claimed_amount) + "\n" +
            "差異 " + apFmtNT(expl.n) + "\n\n" +
            "目前金額不相符，確定仍要確認此對帳？"
          );
          if (!ok) return;
        }
      }
      const fn = window.stage7UpdateVendorReconciliation || (window.DK && window.DK.stage7UpdateVendorReconciliation);
      if (!fn) {
        apShow(apEl("apDetailMsg"), "核對功能未載入");
        return;
      }
      const payload = {
        id: apDetailHeader.id,
        vendor_claimed_amount: form.vendor_claimed_amount,
        notes: form.notes,
        items: form.items.map(function (it) {
          return {
            id: it.id,
            vendor_claimed_amount: it.vendor_claimed_amount,
            review_status: it.review_status,
          };
        }),
      };
      if (opts.confirm) payload.status = "CONFIRMED";
      apDetailBusy = true;
      apSyncDetailPreview();
      apShow(apEl("apDetailMsg"), opts.confirm ? "確認中…" : "儲存中…");
      apShow(apEl("apDetailDiag"), "");
      const res = await fn(payload);
      apDetailBusy = false;
      if (!res || !res.ok) {
        const raw = apRpcRaw(res);
        apShow(apEl("apDetailMsg"), apMapUpdateError(raw));
        apShow(apEl("apDetailDiag"), raw ? ("診斷：" + String(raw).slice(0, 240)) : "");
        apSyncDetailPreview();
        return;
      }
      apShow(apEl("apDetailMsg"), opts.confirm ? "已確認對帳" : "已儲存核對");
      const keepId = apActiveDetailId;
      await apRefresh(false);
      if (keepId) await apOpenDetail(keepId);
      setTimeout(function () { apShow(apEl("apDetailMsg"), ""); }, 2500);
    }

    async function apConfirmPayment() {
      if (!apDetailHeader || apDetailBusy) return;
      const st = String(apDetailHeader.status || "");
      if (st === "PAID") {
        apShow(apEl("apDetailMsg"), "此對帳已是已付款狀態");
        const keepId = apActiveDetailId;
        await apRefresh(false);
        await apRefreshExpenses();
        if (keepId) await apOpenDetail(keepId);
        return;
      }
      if (st !== "CONFIRMED") {
        apShow(apEl("apDetailMsg"), "此對帳尚未確認，不能付款");
        return;
      }
      const amt = apPayPreviewAmount(apDetailHeader);
      const ok = window.confirm(
        "確認已支付【" + String(apDetailHeader.vendor_name || "") + "】" + apFmtNT(amt) + "？\n\n" +
        "確認後：\n" +
        "・此對帳會標記為已付款\n" +
        "・系統會自動新增一筆『進貨款』支出\n" +
        "・請勿重複手動記帳"
      );
      if (!ok) return;
      const fn = window.stage7ConfirmVendorPayment || (window.DK && window.DK.stage7ConfirmVendorPayment);
      if (!fn) {
        apShow(apEl("apDetailMsg"), "付款功能未載入");
        return;
      }
      apDetailBusy = true;
      apSyncDetailPreview();
      apShow(apEl("apDetailMsg"), "付款處理中…");
      apShow(apEl("apDetailDiag"), "");
      let res;
      try {
        res = await fn(apDetailHeader.id);
      } catch (e) {
        apDetailBusy = false;
        apSyncDetailPreview();
        apShow(apEl("apDetailMsg"), "連線失敗，請先重新整理確認是否已付款，避免重複操作。");
        apShow(apEl("apDetailDiag"), String(e && e.message ? e.message : e).slice(0, 240));
        return;
      }
      const raw = apRpcRaw(res);
      const data = res && res.data && typeof res.data === "object" ? res.data : {};
      const paidOk = !!(res && res.ok && (data.status === "PAID" || data.idempotent === true));
      if (!paidOk) {
        apDetailBusy = false;
        apSyncDetailPreview();
        if (apIsNetworkish(raw) || (res && !res.ok && !raw)) {
          apShow(apEl("apDetailMsg"), "連線失敗，請先重新整理確認是否已付款，避免重複操作。");
        } else {
          apShow(apEl("apDetailMsg"), apMapPayError(raw, res));
        }
        apShow(apEl("apDetailDiag"), raw ? ("診斷：" + String(raw).slice(0, 240)) : "");
        return;
      }
      const idem = data.idempotent === true;
      apShow(apEl("apDetailMsg"), idem ? "此對帳已是已付款狀態" : "已確認付款");
      const keepId = apActiveDetailId;
      await apRefresh(false);
      await apRefreshExpenses();
      apDetailBusy = false;
      if (keepId) await apOpenDetail(keepId);
      setTimeout(function () { apShow(apEl("apDetailMsg"), ""); }, 2500);
    }

    async function apCancelPayment() {
      if (!apDetailHeader || apDetailBusy) return;
      const st = String(apDetailHeader.status || "");
      if (st !== "PAID") {
        apShow(apEl("apDetailMsg"), "此對帳不是已付款狀態");
        return;
      }
      const ok = window.confirm(
        "確定取消這筆付款？\n\n" +
        "系統會：\n" +
        "・將對帳恢復為『已確認』\n" +
        "・刪除這張對帳自動產生的『進貨款』支出\n\n" +
        "此操作不會刪除叫貨單或對帳內容。"
      );
      if (!ok) return;
      const fn = window.stage7CancelVendorPayment || (window.DK && window.DK.stage7CancelVendorPayment);
      if (!fn) {
        apShow(apEl("apDetailMsg"), "取消付款功能未載入");
        return;
      }
      apDetailBusy = true;
      apSyncDetailPreview();
      apShow(apEl("apDetailMsg"), "取消付款中…");
      apShow(apEl("apDetailDiag"), "");
      let res;
      try {
        res = await fn(apDetailHeader.id);
      } catch (e) {
        apDetailBusy = false;
        apSyncDetailPreview();
        apShow(apEl("apDetailMsg"), "連線失敗，請先重新整理確認付款狀態後再操作。");
        apShow(apEl("apDetailDiag"), String(e && e.message ? e.message : e).slice(0, 240));
        return;
      }
      const raw = apRpcRaw(res);
      const data = res && res.data && typeof res.data === "object" ? res.data : {};
      if (!res || !res.ok || (data.status && data.status !== "CONFIRMED")) {
        apDetailBusy = false;
        apSyncDetailPreview();
        if (apIsNetworkish(raw)) {
          apShow(apEl("apDetailMsg"), "連線失敗，請先重新整理確認付款狀態後再操作。");
        } else {
          apShow(apEl("apDetailMsg"), apMapCancelPayError(raw, res));
        }
        apShow(apEl("apDetailDiag"), raw ? ("診斷：" + String(raw).slice(0, 240)) : "");
        return;
      }
      apShow(apEl("apDetailMsg"), "已取消付款");
      const keepId = apActiveDetailId;
      await apRefresh(false);
      await apRefreshExpenses();
      apDetailBusy = false;
      if (keepId) await apOpenDetail(keepId);
      setTimeout(function () { apShow(apEl("apDetailMsg"), ""); }, 2500);
    }

    async function apVoidDetail() {
      if (!apDetailHeader || apDetailBusy) return;
      const st = String(apDetailHeader.status || "");
      if (st === "PAID") {
        apShow(apEl("apDetailMsg"), "已付款對帳不可作廢");
        return;
      }
      if (st === "VOID") return;
      if (st !== "DRAFT" && st !== "MISMATCH" && st !== "CONFIRMED") {
        apShow(apEl("apDetailMsg"), "目前狀態不可作廢");
        return;
      }
      const ok = window.confirm("作廢後，此對帳不會刪除，但此期間與相關叫貨單可重新建立新的對帳。確定作廢？");
      if (!ok) return;
      const fn = window.stage7VoidVendorReconciliation || (window.DK && window.DK.stage7VoidVendorReconciliation);
      if (!fn) {
        apShow(apEl("apDetailMsg"), "作廢功能未載入");
        return;
      }
      apDetailBusy = true;
      apSyncDetailPreview();
      apShow(apEl("apDetailMsg"), "作廢中…");
      apShow(apEl("apDetailDiag"), "");
      const res = await fn(apDetailHeader.id);
      apDetailBusy = false;
      if (!res || !res.ok) {
        const raw = apRpcRaw(res);
        apShow(apEl("apDetailMsg"), apMapVoidError(raw));
        apShow(apEl("apDetailDiag"), raw ? ("診斷：" + String(raw).slice(0, 240)) : "");
        apSyncDetailPreview();
        return;
      }
      apShow(apEl("apDetailMsg"), "已作廢對帳");
      const keepId = apActiveDetailId;
      await apRefresh(false);
      if (keepId) await apOpenDetail(keepId);
      setTimeout(function () { apShow(apEl("apDetailMsg"), ""); }, 2500);
    }

    async function apRefresh(showList) {
      if (!canPerm("ap")) return;
      apLoading = true;
      apRenderList(apRows);
      const fetchSet = window.stage7FetchVendorSettlementSettings || (window.DK && window.DK.stage7FetchVendorSettlementSettings);
      const fetchRec = window.stage7FetchVendorReconciliations || (window.DK && window.DK.stage7FetchVendorReconciliations);
      const fetchAllItems = window.stage7FetchAllVendorReconciliationItems || (window.DK && window.DK.stage7FetchAllVendorReconciliationItems);
      const pageMsg = apEl("apPageMsg");
      if (!fetchSet || !fetchRec || !fetchAllItems) {
        apLoading = false;
        apShow(pageMsg, "對帳 API 未載入");
        apRenderKpi([]);
        apRenderList([]);
        return;
      }
      const [setRes, recRes, itemRes] = await Promise.all([fetchSet(), fetchRec(), fetchAllItems()]);
      apLoading = false;
      apSettingsByVendor = {};
      if (setRes && setRes.ok && Array.isArray(setRes.data)) {
        setRes.data.forEach(function (r) {
          if (r && r.vendor_name) apSettingsByVendor[r.vendor_name] = r;
        });
      } else if (setRes && !setRes.ok) {
        apShow(pageMsg, "結帳設定載入失敗：" + (setRes.error || "未知錯誤"));
      }
      if (recRes && recRes.ok && Array.isArray(recRes.data)) {
        apRows = recRes.data;
      } else {
        apRows = [];
        if (recRes && !recRes.ok) apShow(pageMsg, "對帳列表載入失敗：" + (recRes.error || "未知錯誤"));
      }
      apReconciledPoVendorKeys = new Set();
      if (itemRes && itemRes.ok && Array.isArray(itemRes.data)) {
        const activeReconIds = new Set(apRows.filter(function (r) {
          return r && String(r.status || "") !== "VOID";
        }).map(function (r) { return String(r.id || ""); }));
        itemRes.data.forEach(function (item) {
          if (!item || !activeReconIds.has(String(item.reconciliation_id || ""))) return;
          const poId = String(item.purchase_order_id || "");
          const vendor = String(item.vendor_name || "").trim();
          if (poId && vendor) apReconciledPoVendorKeys.add(poId + "\u001f" + vendor);
        });
      } else if (itemRes && !itemRes.ok) {
        apShow(pageMsg, "對帳明細載入失敗：" + (itemRes.error || "未知錯誤"));
      }
      apRenderKpi(apRows);
      apRenderRecent();
      apRenderList(apRows);
      apRenderSettings();
      apFillGoLiveInput();
      if (showList) apSetListVisible(true);
    }

    apEl("apHistoryView")?.addEventListener("change", function () { apRenderList(apRows); });
    apEl("apCreateBtn") && apEl("apCreateBtn").addEventListener("click", function () { apOpenCreate(""); });
    apEl("apCreateCloseBtn") && apEl("apCreateCloseBtn").addEventListener("click", apCloseCreate);
    apEl("apCreateCancel") && apEl("apCreateCancel").addEventListener("click", apCloseCreate);
    apEl("apCreateSubmit") && apEl("apCreateSubmit").addEventListener("click", function () { apSubmitCreate(); });
    apEl("apDetailBackBtn") && apEl("apDetailBackBtn").addEventListener("click", function () {
      apActiveDetailId = null;
      apDetailHeader = null;
      apDetailItems = [];
      const dv = apEl("apDetailView");
      if (dv) dv.classList.remove("ap-detail-has-actions");
      apSetListVisible(true);
    });
    const apDetailView = apEl("apDetailView");
    if (apDetailView && !apDetailView.dataset.apDetailBound) {
      apDetailView.dataset.apDetailBound = "1";
      apDetailView.addEventListener("click", function (e) {
        const t = e.target;
        if (!t || !t.closest) return;
        const actBtn = t.closest("[data-ap-act]");
        if (!actBtn) return;
        const act = actBtn.getAttribute("data-ap-act");
        if (act === "save") apSaveDetail({});
        else if (act === "confirm") apSaveDetail({ confirm: true });
        else if (act === "recreate" && apDetailHeader?.status === "VOID") {
          apOpenCreate(apDetailHeader.vendor_name, apDetailHeader, apDetailItems);
        }
        else if (act === "void") apVoidDetail();
        else if (act === "pay") apConfirmPayment();
        else if (act === "cancel-pay") apCancelPayment();
      });
      apDetailView.addEventListener("input", function (e) {
        const t = e.target;
        if (!t) return;
        if (t.id === "apHeaderClaimed" || t.id === "apDetailNotes" || (t.classList && t.classList.contains("ap-item-claimed"))) {
          apSyncDetailPreview();
        }
      });
    }
    apEl("apSettingsToggle") && apEl("apSettingsToggle").addEventListener("click", function () {
      const body = apEl("apSettingsBody");
      const btn = apEl("apSettingsToggle");
      if (!body || !btn) return;
      const open = !!body.hidden;
      body.hidden = !open;
      btn.textContent = open ? "收合" : "展開";
      btn.setAttribute("aria-expanded", open ? "true" : "false");
      if (open) apFillGoLiveInput();
    });
    apEl("apGoLiveSave") && apEl("apGoLiveSave").addEventListener("click", function () { apSaveGoLiveDate(); });
    apEl("apCreateVendor") && apEl("apCreateVendor").addEventListener("change", function () {
      const v = apEl("apCreateVendor").value;
      const startEl = apEl("apCreatePeriodStart");
      const endEl = apEl("apCreatePeriodEnd");
      if (startEl) startEl.dataset.userEdited = "";
      if (endEl) endEl.dataset.userEdited = "";
      apFillCreateType(v);
      apRenderCreatePos(v);
    });
    apEl("apCreatePeriodStart") && apEl("apCreatePeriodStart").addEventListener("change", function () {
      this.dataset.userEdited = "1";
    });
    apEl("apCreatePeriodEnd") && apEl("apCreatePeriodEnd").addEventListener("change", function () {
      this.dataset.userEdited = "1";
    });
    apEl("apCreateSelectAll") && apEl("apCreateSelectAll").addEventListener("click", function () {
      const boxes = Array.from(document.querySelectorAll("#apCreatePoCards .ap-po-cb"));
      const allOn = boxes.length && boxes.every(function (b) { return b.checked; });
      boxes.forEach(function (b) { b.checked = !allOn; });
    });
    const createModal = apEl("apCreateModal");
    if (createModal) {
      createModal.addEventListener("click", function (e) {
        if (e.target === createModal) apCloseCreate();
      });
    }

    window.__dkApOnShow = function () {
      if (!canPerm("ap")) return;
      apSetListVisible(true);
      apRefresh(true);
    };
  })();

  bootAuthUI();
})();
