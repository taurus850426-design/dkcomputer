/* shared.js - 單頁靜態站：設定/資料存取/共用工具 */

const STORAGE_KEYS = {
  config: "dk_site_config_v1",
  inventory: "dk_inventory_v1",
  inventoryBackup: "dk_inventory_backup_v1",
  adminAuthed: "dk_admin_authed_v1",
  adminSession: "dk_admin_session_v1",
  computers: "dk_computers_v1",
  gpus: "dk_gpus_v1",
  misc: "dk_misc_v1",
  stockKinds: "dk_stock_kinds_v1",
  stockSchema: "dk_stock_schema_v1",
  stock: "dk_stock_v1",
  configSyncMeta: "dk_site_config_sync_meta_v1",
};

// ===== Supabase（遠端前台商品）設定 =====
// ⚠️ 請把下面兩個常數改成你在 Supabase 後台看到的值：
// - SUPABASE_URL：Project Settings → Data API 裡的 Project URL
// - SUPABASE_ANON_KEY：Project Settings → API Keys 裡的 Publishable key
//
// 例：
// const SUPABASE_URL = "https://xxxxx.supabase.co";
// const SUPABASE_ANON_KEY = "sb_publishable_xxx...";
//
// 若留空會退回使用 localStorage。
const SUPABASE_URL = "https://npynqrsmduukulwgylkz.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_K0fyhespfyQIP-56bTZEFg_Gq1PJG4F";
// ===== Stage 4 正式登入模式 =====
// "supabase" = Supabase Auth + public.profiles（正式）
// "legacy"  = 舊 site_config.admin 帳密（已淘汰；Stage 6-2 起不再保存明文密碼）
// 若人工改回 "legacy"：舊 password login 不再保證可用。這是刻意淘汰 insecure rollback，不是 bug。
const AUTH_LOGIN_MODE = "supabase";
const SUPABASE_INVENTORY_TABLE = "inventory";
const SUPABASE_SITE_CONFIG_TABLE = "site_config";
const SITE_CONFIG_ROW_ID = "default";
const SUPABASE_STOCK_DATA_TABLE = "stock_data";
const STOCK_DATA_ROW_ID = "default";
const SUPABASE_ORDERS_DATA_TABLE = "orders_data";
const ORDERS_DATA_ROW_ID = "default";
const SUPABASE_V2_DATA_TABLE = "v2_data";
const V2_DATA_ROW_ID = "default";
/** 若設定為 bucket 名稱（例如 "product-photos"），上傳商品照片時會改存 Supabase Storage，只在本機存網址，可避免 5MB 上限。請先在 Supabase 後台建立該 bucket 並設為 Public。 */
const SUPABASE_STORAGE_BUCKET = "product-photos";
// 專供站內資產（例如首頁 Banner）使用的 Storage bucket，請在 Supabase 建立並設為 Public
const SUPABASE_SITE_ASSET_BUCKET = "site-assets";
const V2_STORAGE_KEYS = { items: "dk_v2_items", ledger: "dk_v2_ledger", orders: "dk_v2_orders", expenses: "dk_v2_expenses", auditLogs: "dk_v2_audit_logs" };

const DEFAULT_CONFIG = {
  siteTitle: "DK電競電腦｜員林電腦維修、彰化二手電腦與電競主機",
  brand: {
    mark: "DK",
    title: "DK電競電腦",
    subtitle: "員林在地電腦維修・二手電腦・電競主機",
  },
  frontend: {
    heroTagline: "DK電競電腦・彰化員林",
    heroSub: "依用途配機，不亂賣、不踩雷",
    heroBtn1: "🔥 我要買整機",
    heroBtn2: "🧠 不知道怎麼選（需求表單）",
    heroBtn3: "🔧 電腦有問題要維修",
    trustTitle: "所有整機皆",
    trustItems: ["實測", "清潔", "交付前檢查", "不賣不適合用途的配法", "有問題可回來處理"],
    trustNote: "官網會寫清楚：不適合誰、不能幹嘛、不賣的情況。奧客會自己離開。",
    contactTitle: "聯絡我們",
    contactSub: "只留 LINE 官方帳，入口越少你越不亂。",
    machinePageTitle: "整機販售",
    machinePageSub: "依用途分類，不寫一堆規格。價格是「約」，詳細配備請加 LINE 詢問。",
    // 分享連結（LINE / Facebook）預設標題與說明、圖片（可在後台覆寫）
    ogTitle: "DK電競電腦｜員林電腦維修與彰化二手電腦",
    ogDescription: "彰化員林在地電腦維修、二手電腦、電競主機、零件升級與客製化配單服務。",
    ogImageUrl: "",
    /** 整機頁五張分類卡片：背景圖與標題 */
    catImages: {},
    catTitles: {
      office: "文書／上網／學生",
      "game-entry": "遊戲入門",
      "game-mid": "遊戲中階（主力）",
      work: "工作／效能取向",
      peripherals: "電腦周邊",
    },
    catPrices: {
      office: "NT$ 3,000–6,000",
      "game-entry": "NT$ 7,000–12,000",
      "game-mid": "NT$ 13,000–20,000",
      work: "NT$ 18,000+",
      peripherals: "價格依品項",
    },
    /** 篩選用價格區間（商品會依價格歸類到各區塊）。留空則用預設值 */
    catPriceRanges: {
      office: { min: 0, max: 6000 },
      "game-entry": { min: 7000, max: 12000 },
      "game-mid": { min: 13000, max: 20000 },
      work: { min: 18000, max: 999999 },
      peripherals: { min: 0, max: 999999 },
    },
    /** 首頁 header Logo 圖片網址（Supabase site-assets 等）；空字串表示不顯示圖片 */
    brandLogo: "",
    /** 首頁 Banner 設定（後台管理）；可為空陣列 */
    homeBanners: [],
    /** 首頁三大分類入口（第二區）；可於後台或日後配置擴充 */
    homeEntries: [
      {
        title: "網咖淘汰",
        subtitle: "精選高 CP 值現貨主機，適合想直接入手、快速開玩的客人。",
        image: "./assets/entry-cafe.png",
        link: "./machine.html",
      },
      {
        title: "不知道怎麼下單",
        subtitle: "不確定規格怎麼選沒關係，先填需求，我幫你配到適合的電腦。",
        image: "./assets/entry-select.png",
        link: "./form.html",
      },
      {
        title: "電腦壞了 / 維修",
        subtitle: "電腦故障、異常、升級需求，都可以先聯絡我協助判斷。",
        image: "./assets/entry-repair.png",
        link: "./form.html",
      },
    ],
    /** 首頁視覺效果（可選；缺欄位時用安全預設，不覆蓋其他 frontend 欄位） */
    homeStyle: {
      heroContentPosition: "left",
      heroOverlayStrength: 70,
      heroAccentGlow: true,
      sectionReveal: true,
      mouseGlow: true,
      cardTilt: false,
    },
  },
  shop: {
    name: "DK電競電腦",
    address: "510 彰化縣員林市和平里中山路二段277巷12弄73號B1",
    phone: "04-8384298",
    // 你提供的 Google 商家分享連結
    mapUrl: "https://share.google/qVuJjq5QQMiY9Z9B8",
    // Google 商家照片（建議放在本專案 assets 資料夾）
    photoUrl:
      "file:///C:/Users/Hi/.cursor/projects/c-Users-Hi-Desktop-2/assets/c__Users_Hi_AppData_Roaming_Cursor_User_workspaceStorage_fd07e6f51d41fe8bccbee3cc5dca28d0_images_S__5128195-53ab6056-6438-4d95-8ea3-209ff94139ed.png",
  },
  line: {
    url: "https://lin.ee/p58Bkqp",
    lineId: "@315PEPPL",
    lineCtaText: "加 LINE 快速配單／看現貨",
    footerLineSentence: "不確定怎麼選？直接加 LINE：@315PEPPL，我用你的用途/預算給你最划算的配置或現貨選項。",
    orderMessageTemplate: "你好，我想詢問：{name}",
  },
  admin: {
    username: "",
    /** Stage 14-6：對帳啟用日期；只影響尚未建立對帳的候選叫貨單 */
    ap_go_live_date: "2026-08-27",
  },
  // 庫存品項品類（可於後台新增/移除；讀取時會確保正式品類齊全）
  inventoryCategories: [
    "處理器",
    "主機板",
    "記憶體",
    "硬碟",
    "顯示卡",
    "電源供應器",
    "機殼",
    "散熱",
    "水冷",
    "螢幕",
    "鍵盤",
    "滑鼠",
    "耳機",
    "周邊",
    "其他",
  ],
};

const DEFAULT_INVENTORY = [
  {
    id: "demo-1",
    name: "R5 7500F / RTX 4060 遊戲主機",
    category: "遊戲",
    stockStatus: "現貨",
    cpu: "Ryzen 5 7500F",
    gpu: "RTX 4060",
    ram: "32GB",
    ssd: "1TB",
    price: 28900,
    tags: ["2K", "高CP"],
    note: "",
    photos: [],
  },
  {
    id: "demo-2",
    name: "i5 / RTX 3060 剪輯入門機",
    category: "剪輯",
    stockStatus: "低庫存",
    cpu: "Intel Core i5",
    gpu: "RTX 3060",
    ram: "32GB",
    ssd: "1TB",
    price: 25900,
    tags: ["剪輯", "入門"],
    note: "",
    photos: [],
  },
  {
    id: "demo-3",
    name: "文書辦公小主機",
    category: "辦公",
    stockStatus: "缺貨",
    cpu: "Intel / AMD",
    gpu: "內顯",
    ram: "16GB",
    ssd: "512GB",
    price: 12900,
    tags: ["辦公", "安靜"],
    note: "",
    photos: [],
  },
];

// 新後台：電腦庫存（每台一列）
const DEFAULT_COMPUTERS = [
  {
    id: "pc-demo-1",
    machineNo: "DK-001",
    type: "電競機", // 文書機 / 電競機 / 整新機
    cpu: "Ryzen 5 7500F",
    motherboard: "B650",
    ram: "32GB",
    storage: "1TB SSD",
    gpu: "RTX 4060",
    psu: "650W",
    case: "ATX",
    costBase: 24000,
    costAddon: 1200,
    costRefurb: 0,
    suggestedPrice: 28900,
    minPrice: 27500,
    status: "在庫", // 在庫 / 已預訂 / 已售出
    listedAt: "2026-02-01",
    soldAt: "",
    soldPrice: null,
    source: "LINE", // LINE / 社群 / 短影音 / 老客戶回購 / 朋友介紹 ...
    customer: "",
    note: "",
  },
];

// 新後台：顯卡庫存
const DEFAULT_GPUS = [
  {
    id: "gpu-demo-1",
    gpuNo: "GPU-001",
    model: "RTX 3060 Ti",
    brand: "MSI",
    fans: 2,
    origin: "網咖",
    cost: 6500,
    testStatus: "OK", // OK / 待測
    warranty: false,
    suggestedPrice: 7900,
    minPrice: 7400,
    status: "在庫", // 在庫 / 已售出
    listedAt: "2026-02-01",
    soldAt: "",
    soldPrice: null,
    source: "社群",
    customer: "",
    note: "",
  },
];

// 新後台：其他收入（維修/升級/配件等）
const DEFAULT_MISC = [
  {
    id: "misc-demo-1",
    date: "2026-02-01",
    category: "維修收入", // 維修收入 / 其他
    revenue: 1200,
    cost: 0,
    source: "LINE",
    customer: "",
    note: "更換風扇",
  },
];

// ✅ 你要的「庫存類別可自訂」：每個類別對應一個編號前綴（例如 DK-001 / GPU-001）
const DEFAULT_STOCK_KINDS = [
  { label: "電腦", prefix: "DK" },
  { label: "顯卡", prefix: "GPU" },
  { label: "周邊", prefix: "ACC" },
  { label: "其他", prefix: "OT" },
];

// ✅ 你要的「一個庫存」＋「可自訂項目（欄位）」
const DEFAULT_STOCK_SCHEMA = [
  { key: "cpu", label: "CPU" },
  { key: "ram", label: "記憶體" },
  { key: "gpu", label: "顯示卡" },
  { key: "motherboard", label: "主機板" },
  { key: "storage", label: "硬碟" },
  { key: "psu", label: "電源供應器" },
  { key: "case", label: "機殼" },
  { key: "peripherals", label: "周邊" },
];

const DEFAULT_STOCK = [
  {
    id: "stk-demo-1",
    stockNo: "DK-001",
    kind: "電腦",
    brand: "DK",
    modelSpec: "R5 7500F / RTX 4060 / 32GB / 1TB SSD",
    type: "電競機", // 文書機 / 電競機 / 整新機 / 自訂
    status: "在庫", // 在庫 / 已預訂 / 已售出
    listedAt: "2026-02-01",
    soldAt: "",
    soldPrice: null,
    costBase: 24000,
    costAddon: 1200,
    costRefurb: 0,
    suggestedPrice: 28900,
    minPrice: 27500,
    source: "LINE",
    customer: "",
    note: "",
    web: {
      publish: true,
      name: "R5 7500F / RTX 4060 遊戲主機",
      category: "遊戲", // 遊戲 / 剪輯 / 辦公
      stockStatus: "現貨", // 現貨 / 低庫存 / 缺貨
      price: 28900,
      tags: ["熱銷"],
      note: "",
      photos: [],
    },
    spec: {
      cpu: "Ryzen 5 7500F",
      ram: "32GB",
      gpu: "RTX 4060",
      motherboard: "B650",
      storage: "1TB SSD",
      psu: "650W",
      case: "ATX",
      peripherals: "",
    },
  },
];

function safeJsonParse(value, fallback) {
  try {
    if (!value) return fallback;
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function deepMerge(base, patch) {
  if (typeof base !== "object" || base === null) return patch;
  if (typeof patch !== "object" || patch === null) return patch;

  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      out[k] = deepMerge(base[k] ?? {}, v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Stage 6-2：寫入 localStorage / site_config 前移除明文密碼。
 * 真正 delete password property，不用空字串。不 log 原密碼。
 */
function sanitizeSiteConfigForStorage(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) return config;
  const next = { ...config };
  if (next.admin && typeof next.admin === "object" && !Array.isArray(next.admin)) {
    const admin = { ...next.admin };
    if (Object.prototype.hasOwnProperty.call(admin, "password")) delete admin.password;
    if (Array.isArray(admin.users)) {
      admin.users = admin.users.map(function (u) {
        if (!u || typeof u !== "object" || Array.isArray(u)) return u;
        if (!Object.prototype.hasOwnProperty.call(u, "password")) return u;
        const nu = { ...u };
        delete nu.password;
        return nu;
      });
    }
    next.admin = admin;
  }
  return next;
}

function siteConfigHasLegacyPassword(config) {
  const admin = config && config.admin;
  if (!admin || typeof admin !== "object" || Array.isArray(admin)) return false;
  if (Object.prototype.hasOwnProperty.call(admin, "password")) return true;
  const users = admin.users;
  if (!Array.isArray(users)) return false;
  return users.some(function (u) {
    return !!(u && typeof u === "object" && !Array.isArray(u) && Object.prototype.hasOwnProperty.call(u, "password"));
  });
}

function persistSiteConfigLocal(config) {
  const clean = sanitizeSiteConfigForStorage(config);
  localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(clean));
  return clean;
}

function getConfig() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.config), null);
  if (!saved) return sanitizeSiteConfigForStorage({ ...DEFAULT_CONFIG });

  // 緊急修復：若曾經把整份 config 覆蓋成只剩 frontend.vendorOptions，這裡要自動補回缺失的 admin（只補缺失欄位，不覆蓋既有資料）
  try {
    const s = saved && typeof saved === "object" ? saved : null;
    const hasAdmin = !!(s && s.admin && typeof s.admin === "object");
    if (!hasAdmin) {
      const patched = { ...s, admin: { ...(s.admin && typeof s.admin === "object" ? s.admin : {}), users: Array.isArray(s.admin && s.admin.users) ? s.admin.users : [] } };
      persistSiteConfigLocal(patched);
      return sanitizeSiteConfigForStorage(deepMerge(DEFAULT_CONFIG, patched));
    }
    const admin = s.admin || {};
    const needsUser = admin.username == null;
    if (needsUser) {
      const patched = {
        ...s,
        admin: {
          ...admin,
          username: String(admin.username || ""),
        },
      };
      persistSiteConfigLocal(patched);
      return sanitizeSiteConfigForStorage(deepMerge(DEFAULT_CONFIG, patched));
    }
  } catch {
    // 補 admin 失敗不應阻止後台使用（仍回傳 merge 結果）
  }

  const merged = sanitizeSiteConfigForStorage(deepMerge(DEFAULT_CONFIG, saved));
  try {
    if (siteConfigHasLegacyPassword(saved)) persistSiteConfigLocal(merged);
  } catch (_) {}
  return merged;
}

function saveConfig(nextConfig) {
  const clean = persistSiteConfigLocal(nextConfig);
  const opts = arguments[1] || {};
  const skipSupabase = opts && opts.skipSupabase;
  // 預設仍會 fire-and-forget 寫入 Supabase；後台若需要精準同步結果，可傳 skipSupabase: true 並自行呼叫 saveSiteConfigToSupabase
  if (!skipSupabase && window.DK?.saveSiteConfigToSupabase) {
    window.DK.saveSiteConfigToSupabase(clean).catch(() => {});
  }
}

function getConfigSyncMeta() {
  const raw = safeJsonParse(localStorage.getItem(STORAGE_KEYS.configSyncMeta), null);
  if (!raw || typeof raw !== "object") {
    return {
      currentSource: "local",
      lastCloudReadAt: null,
      lastCloudWriteAt: null,
      lastCloudSyncStatus: "never", // "never" | "success-read" | "success-write" | "failed"
      lastCloudError: null,
    };
  }
  return {
    currentSource: raw.currentSource || "local",
    lastCloudReadAt: raw.lastCloudReadAt || null,
    lastCloudWriteAt: raw.lastCloudWriteAt || null,
    lastCloudSyncStatus: raw.lastCloudSyncStatus || "never",
    lastCloudError: raw.lastCloudError || null,
  };
}

function saveConfigSyncMeta(patch) {
  const base = getConfigSyncMeta();
  const next = { ...base, ...(patch || {}) };
  try {
    localStorage.setItem(STORAGE_KEYS.configSyncMeta, JSON.stringify(next));
  } catch (_) {
    // meta 寫入失敗不應影響主要功能
  }
}

/** 正式庫存品類順序（顯示合併用；不批次改寫舊庫存資料） */
const PREFERRED_INVENTORY_CATEGORIES = [
  "處理器",
  "主機板",
  "記憶體",
  "硬碟",
  "顯示卡",
  "電源供應器",
  "機殼",
  "散熱",
  "水冷",
  "螢幕",
  "鍵盤",
  "滑鼠",
  "耳機",
  "周邊",
  "整機",
  "其他",
];

/** Stage 12-2C：必須納入補貨群組管理的品類（與 server upsert guard 一致） */
const REPLENISHMENT_REQUIRED_CATEGORIES = ["記憶體", "硬碟", "電源供應器"];

function isReplenishmentRequiredCategory(category) {
  const c = String(category || "").trim();
  return REPLENISHMENT_REQUIRED_CATEGORIES.indexOf(c) >= 0;
}

function mapReplenishmentWriteError(err) {
  const raw = String(
    (err && (err.message || err.error || err.details || err.hint)) || err || ""
  );
  if (/replenishment group required/i.test(raw)) {
    return "此品項需要先設定補貨群組，請至庫存品項編輯完成設定。";
  }
  if (/replenishment group not found/i.test(raw)) {
    return "補貨群組不存在或已刪除，請重新選擇。";
  }
  if (/admin only/i.test(raw)) {
    return "只有管理員可以管理補貨群組。";
  }
  return raw;
}

function getInventoryCategories() {
  const cfg = getConfig();
  let list = cfg.inventoryCategories;
  if (!Array.isArray(list) || list.length === 0) list = DEFAULT_CONFIG.inventoryCategories.slice();
  else list = list.slice().map((c) => String(c || "").trim()).filter(Boolean);

  // 確保正式品類存在（僅影響回傳清單，不覆寫 localStorage／不改舊品項）
  for (const c of PREFERRED_INVENTORY_CATEGORIES) {
    if (!list.includes(c)) list.push(c);
  }

  const seen = new Set();
  const ordered = [];
  for (const c of PREFERRED_INVENTORY_CATEGORIES) {
    if (list.includes(c) && !seen.has(c)) {
      ordered.push(c);
      seen.add(c);
    }
  }
  for (const c of list) {
    if (!seen.has(c)) {
      ordered.push(c);
      seen.add(c);
    }
  }
  return ordered;
}

function getInventory() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.inventory), null);
  if (!saved || !Array.isArray(saved)) return [...DEFAULT_INVENTORY];
  return saved;
}

/** 供前台顯示用：回傳上架商品列表，且「剩餘數量」優先從庫存連動（同 id 的庫存品項現有數量），不用手動輸入。 */
function getInventoryForDisplay() {
  const list = getInventory();
  const out = list.map((it) => ({ ...it }));
  const ids = new Set(out.map((i) => String(i?.id || "")));
  if (ids.size === 0) return out;
  if (typeof window !== "undefined" && window.DK) {
    const DK = window.DK;
    if (typeof DK.getItems === "function") {
      const v2Items = DK.getItems();
      for (const it of out) {
        const v = v2Items.find((x) => String(x?.id || "") === String(it?.id || ""));
        if (v != null && Number.isFinite(Number(v.qty_on_hand)) && Number(v.qty_on_hand) >= 0) {
          it.qty = Number(v.qty_on_hand);
        }
      }
    }
    if (typeof DK.getStock === "function") {
      const stockList = DK.getStock();
      for (const it of out) {
        if (it.qty != null) continue;
        const s = stockList.find((x) => String(x?.id || "") === String(it?.id || ""));
        if (s != null) {
          const q = s.web?.qty ?? s.qty;
          const n = Number(q);
          if (Number.isFinite(n) && n >= 0) it.qty = n;
        }
      }
    }
  }
  return out;
}

function saveInventory(items) {
  localStorage.setItem(STORAGE_KEYS.inventory, JSON.stringify(items));
}

// ===== Supabase：前台商品讀寫 =====
async function fetchInventoryFromSupabase() {
  // 若尚未設定 Supabase，退回用 localStorage / 預設 demo
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return getInventory();

  const url = `${SUPABASE_URL}/rest/v1/${SUPABASE_INVENTORY_TABLE}?select=*`;
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
  });
  if (!res.ok) {
    throw new Error("fetch inventory from Supabase failed");
  }
  const rows = await res.json();
  return rows.map((r) => ({
    id: String(r.id || ""),
    name: String(r.name || ""),
    category: String(r.category || ""),
    stockStatus: String(r.stock_status || "現貨"),
    price: typeof r.price === "number" ? r.price : toNumber(r.price) ?? null,
    cpu: String(r.cpu || ""),
    gpu: String(r.gpu || ""),
    ram: String(r.ram || ""),
    ssd: String(r.ssd || ""),
    highlight: String(r.highlight || ""),
    suitableUse: String(r.suitable_use || ""),
    warrantyInfo: String(r.warranty_info || ""),
    deliveryInfo: String(r.delivery_info || ""),
    note: String(r.note || ""),
    photos: Array.isArray(r.photos) ? r.photos : [],
    qty: (() => { const n = typeof r.qty === "number" ? r.qty : Number(r.qty); return Number.isFinite(n) && n >= 0 ? n : null; })(),
    featuredHome: r.featured_home === true || String(r.featured_home).toLowerCase() === "true",
    featuredOrder: (() => {
      const n = typeof r.featured_order === "number" ? r.featured_order : Number(r.featured_order);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
    })(),
  }));
}

/**
 * Stage 6-3-2：inventory WRITE 通用 admin gate。
 * 只讀 Stage 4 runtime profile（__dkCurrentAuthProfile）。
 * 不讀 dk_admin_session_v1。真正安全邊界仍是 RLS。
 */
function requireVerifiedAdminCloudAccess() {
  if (!isAuthLoginModeSupabase()) {
    return {
      ok: false,
      notAuthenticated: true,
      forbidden: false,
      permissionDenied: false,
      code: "not_authenticated",
      error: "請先登入後台",
    };
  }
  const p = __dkCurrentAuthProfile;
  if (!p || typeof p !== "object") {
    return {
      ok: false,
      notAuthenticated: true,
      forbidden: false,
      permissionDenied: false,
      code: "not_authenticated",
      error: "請先登入後台",
    };
  }
  if (p.enabled === true && p.role === "admin") {
    return { ok: true };
  }
  return {
    ok: false,
    notAuthenticated: false,
    forbidden: true,
    permissionDenied: true,
    code: "permission_denied",
    error: "你沒有此資料權限",
  };
}

function inventoryWriteGateResult() {
  const gate = requireVerifiedAdminCloudAccess();
  if (gate.ok) return null;
  return {
    ok: false,
    notAuthenticated: !!gate.notAuthenticated,
    forbidden: !!gate.forbidden,
    permissionDenied: !!gate.permissionDenied,
    code: gate.code || (gate.notAuthenticated ? "not_authenticated" : "permission_denied"),
    error: gate.error || (gate.notAuthenticated ? "請先登入後台" : "你沒有此資料權限"),
  };
}

async function inventoryWriteFailFromResponse(res) {
  let errText = "";
  try {
    errText = await res.text();
  } catch (_) {}
  const t = String(errText || "").toLowerCase();
  const status = res && res.status;
  if (
    status === 401 &&
    /jwt expired|invalid jwt|not authenticated|no authorization|unauthoriz/.test(t) &&
    !/row-level security/.test(t)
  ) {
    return { ok: false, notAuthenticated: true, code: "not_authenticated", error: "請先登入後台" };
  }
  if (
    status === 401 ||
    status === 403 ||
    /row-level security|violates row-level|42501|permission denied|pgrst301/.test(t)
  ) {
    return {
      ok: false,
      forbidden: true,
      permissionDenied: true,
      code: "permission_denied",
      error: "你沒有此資料權限",
    };
  }
  console.warn("同步商品到 Supabase 失敗", status || "");
  return { ok: false, error: "雲端同步失敗" };
}

async function upsertInventoryItemToSupabase(item) {
  if (!item || !item.id) return { ok: true };
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    const msg = "未設定 SUPABASE_URL 或 SUPABASE_ANON_KEY，上架僅存於本機。請在 shared.js 填寫並重新部署。";
    console.warn("[Supabase]", msg);
    return { ok: false, error: msg };
  }
  const denied = inventoryWriteGateResult();
  if (denied) return denied;
  const auth = await getSupabaseRestAuthHeaders({ requireUser: true });
  if (!auth.ok || !auth.headers) {
    return { ok: false, notAuthenticated: true, code: "not_authenticated", error: "請先登入後台" };
  }
  const payload = {
    id: String(item.id),
    name: String(item.name || ""),
    category: String(item.category || ""),
    stock_status: String(item.stockStatus || "現貨"),
    price: typeof item.price === "number" ? item.price : toNumber(item.price),
    cpu: String(item.cpu || item.spec_cpu || ""),
    gpu: String(item.gpu || item.spec_gpu || ""),
    ram: String(item.ram || item.spec_ram || ""),
    ssd: String(item.ssd || item.spec_ssd || ""),
    highlight: String(item.highlight || ""),
    suitable_use: String(item.suitableUse || ""),
    warranty_info: String(item.warrantyInfo || ""),
    delivery_info: String(item.deliveryInfo || ""),
    note: String(item.note || ""),
    photos: Array.isArray(item.photos) ? item.photos : [],
    qty: typeof item.qty === "number" && item.qty >= 0 ? item.qty : null,
    featured_home: item.featuredHome === true || String(item.featuredHome).toLowerCase() === "true",
    featured_order: (() => {
      const n = typeof item.featuredOrder === "number" ? item.featuredOrder : Number(item.featuredOrder);
      return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
    })(),
  };

  const url = `${SUPABASE_URL}/rest/v1/${SUPABASE_INVENTORY_TABLE}?on_conflict=id`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: auth.headers.apikey,
        Authorization: auth.headers.Authorization,
        "Content-Type": "application/json",
        Prefer: "return=representation,resolution=merge-duplicates",
      },
      body: JSON.stringify([payload]),
    });
    if (!res.ok) return await inventoryWriteFailFromResponse(res);
    return { ok: true };
  } catch (_) {
    return { ok: false, error: "雲端同步失敗" };
  }
}

async function deleteInventoryItemFromSupabase(id) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !id) return { ok: true };
  const denied = inventoryWriteGateResult();
  if (denied) return denied;
  const auth = await getSupabaseRestAuthHeaders({ requireUser: true });
  if (!auth.ok || !auth.headers) {
    return { ok: false, notAuthenticated: true, code: "not_authenticated", error: "請先登入後台" };
  }
  const url = `${SUPABASE_URL}/rest/v1/${SUPABASE_INVENTORY_TABLE}?id=eq.${encodeURIComponent(
    String(id),
  )}`;
  try {
    const res = await fetch(url, {
      method: "DELETE",
      headers: {
        apikey: auth.headers.apikey,
        Authorization: auth.headers.Authorization,
      },
    });
    if (!res.ok) return await inventoryWriteFailFromResponse(res);
    return { ok: true };
  } catch (_) {
    return { ok: false, error: "雲端同步失敗" };
  }
}

// ===== Supabase Storage：商品照片／站內資產上傳 =====
// Stage 6-4-2 S1：前端改 user JWT。bucket / path / public URL / x-upsert 不改。
// 真正 WRITE 邊界仍是 Storage RLS；本 gate 只擋未登入與 staff。不 fallback anon。

function storageWriteGateResult() {
  const gate = requireVerifiedAdminCloudAccess();
  if (gate.ok) return null;
  return {
    ok: false,
    url: null,
    notAuthenticated: !!gate.notAuthenticated,
    forbidden: !!gate.forbidden,
    permissionDenied: !!gate.permissionDenied,
    code: gate.code || (gate.notAuthenticated ? "not_authenticated" : "permission_denied"),
    error: gate.error || (gate.notAuthenticated ? "請先登入後台" : "你沒有此資料權限"),
  };
}

async function storageWriteFailFromResponse(res) {
  let errText = "";
  try {
    errText = await res.text();
  } catch (_) {}
  const t = String(errText || "").toLowerCase();
  const status = res && res.status;
  if (
    status === 401 &&
    /jwt expired|invalid jwt|not authenticated|no authorization|unauthoriz/.test(t) &&
    !/row-level security/.test(t)
  ) {
    return { ok: false, url: null, notAuthenticated: true, code: "not_authenticated", error: "請先登入後台" };
  }
  if (
    status === 401 ||
    status === 403 ||
    /row-level security|violates row-level|42501|permission denied|not allowed|unauthorized/.test(t)
  ) {
    return {
      ok: false,
      url: null,
      forbidden: true,
      permissionDenied: true,
      code: "permission_denied",
      error: "你沒有此資料權限",
    };
  }
  console.warn("[Supabase Storage] 上傳失敗", status || "");
  return { ok: false, url: null, error: "雲端同步失敗" };
}

async function uploadToSupabaseStorageBucket(bucket, blob, pathOrFilename, defaultFilename) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !bucket) {
    return { ok: false, url: null, error: "雲端同步失敗" };
  }
  const denied = storageWriteGateResult();
  if (denied) return denied;
  const auth = await getSupabaseRestAuthHeaders({ requireUser: true });
  if (!auth.ok || !auth.headers) {
    return { ok: false, url: null, notAuthenticated: true, code: "not_authenticated", error: "請先登入後台" };
  }
  const path = String(pathOrFilename || defaultFilename || "file.jpg").replace(/^\/+/, "");
  const url = `${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: auth.headers.apikey,
        Authorization: auth.headers.Authorization,
        "Content-Type": (blob && blob.type) || "image/jpeg",
        "x-upsert": "true",
      },
      body: blob,
    });
    if (!res.ok) return await storageWriteFailFromResponse(res);
    return { ok: true, url: `${SUPABASE_URL}/storage/v1/object/public/${bucket}/${path}` };
  } catch (_) {
    return { ok: false, url: null, error: "雲端同步失敗" };
  }
}

/** 上傳商品圖到 product-photos。成功回 { ok, url }；未登入／staff 不發 request。 */
async function uploadImageToSupabaseStorage(blob, pathOrFilename) {
  return uploadToSupabaseStorageBucket(SUPABASE_STORAGE_BUCKET, blob, pathOrFilename, "img.jpg");
}

/** 上傳站內資產到 site-assets。成功回 { ok, url }；未登入／staff 不發 request。 */
async function uploadSiteAssetToSupabaseStorage(blob, pathOrFilename) {
  return uploadToSupabaseStorageBucket(SUPABASE_SITE_ASSET_BUCKET, blob, pathOrFilename, "asset.jpg");
}

// ===== Supabase：官網設定（site_config）讀寫 =====
async function fetchSiteConfigFromSupabase() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  const url = `${SUPABASE_URL}/rest/v1/${SUPABASE_SITE_CONFIG_TABLE}?id=eq.${encodeURIComponent(
    SITE_CONFIG_ROW_ID,
  )}&select=data`;
  const res = await fetch(url, {
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    saveConfigSyncMeta({
      lastCloudSyncStatus: "failed",
      lastCloudError: errText.slice(0, 200) || ("HTTP " + res.status),
    });
    return null;
  }
  const rows = await res.json();
  const raw = rows?.[0]?.data;
  if (!raw || typeof raw !== "object") return null;
  const merged = deepMerge(DEFAULT_CONFIG, raw);
  // 雲端舊資料若尚未有 homeStyle：保留本機已存的 homeStyle，避免被 DEFAULT 覆寫
  try {
    const cloudHasHomeStyle =
      raw.frontend &&
      Object.prototype.hasOwnProperty.call(raw.frontend, "homeStyle") &&
      raw.frontend.homeStyle &&
      typeof raw.frontend.homeStyle === "object";
    if (!cloudHasHomeStyle) {
      const local = safeJsonParse(localStorage.getItem(STORAGE_KEYS.config), null);
      const localHs = local && local.frontend && local.frontend.homeStyle;
      if (localHs && typeof localHs === "object") {
        merged.frontend = { ...(merged.frontend || {}), homeStyle: { ...localHs } };
      }
    }
  } catch (_) {}
  saveConfigSyncMeta({
    currentSource: "cloud",
    lastCloudSyncStatus: "success-read",
    lastCloudReadAt: new Date().toISOString(),
    lastCloudError: null,
  });
  return sanitizeSiteConfigForStorage(merged);
}

async function saveSiteConfigToSupabase(config) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !config || typeof config !== "object") {
    const msg = !SUPABASE_URL || !SUPABASE_ANON_KEY ? "Supabase 未設定" : "設定物件不合法";
    saveConfigSyncMeta({
      lastCloudSyncStatus: "failed",
      lastCloudError: msg,
    });
    return { ok: false, error: msg };
  }
  const denied = inventoryWriteGateResult();
  if (denied) {
    saveConfigSyncMeta({
      lastCloudSyncStatus: "failed",
      lastCloudError: denied.error,
    });
    return denied;
  }
  const auth = await getSupabaseRestAuthHeaders({ requireUser: true });
  if (!auth.ok || !auth.headers) {
    const fail = { ok: false, notAuthenticated: true, code: "not_authenticated", error: "請先登入後台" };
    saveConfigSyncMeta({
      lastCloudSyncStatus: "failed",
      lastCloudError: fail.error,
    });
    return fail;
  }
  const clean = sanitizeSiteConfigForStorage(config);
  const url = `${SUPABASE_URL}/rest/v1/${SUPABASE_SITE_CONFIG_TABLE}?on_conflict=id`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: auth.headers.apikey,
        Authorization: auth.headers.Authorization,
        "Content-Type": "application/json",
        Prefer: "return=representation,resolution=merge-duplicates",
      },
      body: JSON.stringify([{ id: SITE_CONFIG_ROW_ID, data: clean }]),
    });
    if (!res.ok) {
      const fail = await inventoryWriteFailFromResponse(res);
      saveConfigSyncMeta({
        lastCloudSyncStatus: "failed",
        lastCloudError: fail.error || "雲端同步失敗",
      });
      return fail;
    }
  } catch (_) {
    saveConfigSyncMeta({
      lastCloudSyncStatus: "failed",
      lastCloudError: "雲端同步失敗",
    });
    return { ok: false, error: "雲端同步失敗" };
  }
  saveConfigSyncMeta({
    lastCloudSyncStatus: "success-write",
    lastCloudWriteAt: new Date().toISOString(),
    lastCloudError: null,
  });
  return { ok: true };
}

// ===== Stage 6-6-2：stock_data cloud 已退役 =====
// 正式前台用 inventory；庫存＋記帳用 Stage 7 正規表 + RPC。不再 anon GET/POST stock_data。
// 保留函式名稱，避免 legacy admin2.js / DK.* 呼叫炸掉。不發 REST、不 fallback anon。
async function fetchStockDataFromSupabase() {
  return null;
}

async function saveAllStockDataToSupabase() {
  return;
}

// ===== Stage 6-6-3：orders_data cloud 已退役 =====
// 正式訂單在 Stage 7 orders / order_items。本表無正式呼叫端。
// 保留���式名稱，避免 DK.* 炸掉。不發 REST、不 fallback anon、不建 JWT WRITE。
async function fetchOrdersFromSupabase() {
  return null;
}

async function saveOrdersToSupabase(orders) {
  return;
}

// ===== Stage 7：庫存＋記帳改走 normalized tables + RPC =====
// v2_data 保留作 archive，不再作為 Stage 7 runtime SoT。禁止 blob POST。
const STAGE7_REST_LIMIT = 10000;
const STAGE7_COST_KEYS = ["manual_cost_unit", "cost_unit", "costUnit", "unit_cost", "unitCost", "cogs", "cogs_total", "cogsTotal", "inventory_value", "gross_profit", "gross_margin"];

function bumpV2LocalWriteGen() {
  if (typeof window === "undefined") return;
  window.__dkV2LocalWriteGen = (Number(window.__dkV2LocalWriteGen) || 0) + 1;
}
if (typeof window !== "undefined") window.__dkBumpV2LocalWriteGen = bumpV2LocalWriteGen;

function stage7IsAdminRole() {
  return getCurrentRole() === "admin";
}

function stage7OmitCostKeys(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  const next = { ...obj };
  for (let i = 0; i < STAGE7_COST_KEYS.length; i++) delete next[STAGE7_COST_KEYS[i]];
  return next;
}

function stage7StripCostArray(list) {
  return (Array.isArray(list) ? list : []).map(stage7OmitCostKeys);
}

function stage7WriteLocalCache(payload, admin) {
  const items = admin ? (payload.items || []) : stage7StripCostArray(payload.items);
  const ledger = admin ? (payload.ledger || []) : stage7StripCostArray(payload.ledger);
  const orders = admin ? (payload.orders || []) : stage7StripCostArray(payload.orders);
  const expenses = admin ? (payload.expenses || []) : [];
  const auditLogs = admin ? (payload.auditLogs || []) : [];
  localStorage.setItem(V2_STORAGE_KEYS.items, JSON.stringify(items));
  localStorage.setItem(V2_STORAGE_KEYS.ledger, JSON.stringify(ledger));
  localStorage.setItem(V2_STORAGE_KEYS.orders, JSON.stringify(orders));
  localStorage.setItem(V2_STORAGE_KEYS.expenses, JSON.stringify(expenses));
  localStorage.setItem(V2_STORAGE_KEYS.auditLogs, JSON.stringify(auditLogs));
  bumpV2LocalWriteGen();
  return { items, ledger, orders, expenses, auditLogs };
}

async function stage7RestJson(path, opts) {
  const gate = requireVerifiedBackofficeCloudAccess();
  if (!gate.ok) {
    return {
      ok: false,
      notAuthenticated: !!gate.notAuthenticated,
      forbidden: !!gate.forbidden,
      permissionDenied: !!gate.permissionDenied,
      error: gate.error || (gate.notAuthenticated ? "請先登入後台" : "你沒有此資料權限"),
      data: null,
    };
  }
  const auth = await getSupabaseRestAuthHeaders({ requireUser: true });
  if (!auth.ok || !auth.headers) {
    return { ok: false, notAuthenticated: true, error: "請先登入後台", data: null };
  }
  const method = (opts && opts.method) || "GET";
  const headers = {
    apikey: auth.headers.apikey,
    Authorization: auth.headers.Authorization,
    Accept: "application/json",
  };
  if (opts && opts.body != null) headers["Content-Type"] = "application/json";
  if (opts && opts.prefer) headers.Prefer = opts.prefer;
  const url = `${SUPABASE_URL}/rest/v1/${path}`;
  const controller = new AbortController();
  let timer;
  try {
    return await Promise.race([(async () => {
    const res = await fetch(url, {
      method,
      headers,
      signal: controller.signal,
      body: opts && opts.body != null ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    let data = null;
    if (text) {
      try { data = JSON.parse(text); } catch (_) { data = text; }
    }
    if (!res.ok) {
      const kind = vpRestClassifyHttp(res.status, text);
      const errMsg = typeof data === "object" && data && data.message ? data.message : String(text || "").slice(0, 160);
      if (data && data.code === "PGRST202" && /backoffice_(purchase_operation|(?:create|update)_order_checked|set_order_operations_checked)/.test(path)) {
        return { ok: false, migrationRequired: true, error: "安全更新尚未安裝（Stage 36）；未寫入雲端，請先完成資料庫更新", data: null };
      }
      if (kind === "not_authenticated") {
        return { ok: false, notAuthenticated: true, error: "請先登入後台", data: null };
      }
      if (kind === "forbidden") {
        return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限", data: null };
      }
      return { ok: false, error: errMsg || ("HTTP " + res.status), data: null, status: res.status };
    }
    return { ok: true, data: data };
    })(), new Promise((resolve) => {
      timer = setTimeout(() => {
        resolve({ ok: false, timedOut: true, resultUnknown: method !== "GET", data: null,
          error: method === "GET" ? "讀取逾時，請稍後重試" : "連線逾時，寫入結果待確認；請重新載入原單核對，勿直接重複建立或入庫" });
        controller.abort();
      }, 30000);
    })]);
  } catch (e) {
    return { ok: false, resultUnknown: method !== "GET", error: (method !== "GET" ? "連線中斷，寫入結果待確認；請重新載入原單核對，勿直接重送。" : "") + String(e && e.message ? e.message : e || "網路連線失敗"), data: null };
  } finally { clearTimeout(timer); }
}

async function stage7Rpc(fnName, args) {
  return stage7RestJson("rpc/" + fnName, {
    method: "POST",
    body: args || {},
    prefer: "return=representation",
  });
}

async function stage7GetTable(table, select) {
  const q = encodeURIComponent(select || "*");
  return stage7RestJson(`${table}?select=${q}&limit=${STAGE7_REST_LIMIT}`);
}

function stage7MapItemRow(row, costMap, admin) {
  const extra = row && row.extra && typeof row.extra === "object" && !Array.isArray(row.extra) ? row.extra : {};
  const item = {
    ...extra,
    id: row.id,
    sku: row.sku,
    category: row.category,
    sub_type: row.sub_type,
    brand: row.brand,
    model: row.model,
    name: row.name,
    spec: row.spec,
    vendor: row.vendor,
    condition: row.condition,
    status: row.status,
    qty_on_hand: row.qty_on_hand,
    price_list: row.price_list,
    price_floor: row.price_floor,
    inbound_date: row.inbound_date,
    last_moved_at: row.last_moved_at,
    reorder_point: row.reorder_point,
    replenishment_group_id: row.replenishment_group_id == null || row.replenishment_group_id === ""
      ? null
      : String(row.replenishment_group_id),
    location: row.location,
    notes: row.notes,
    is_archived: row.is_archived,
    archived_at: row.archived_at,
    isArchived: !!row.is_archived,
    archivedAt: row.archived_at || null,
    exclude_from_inventory_value: !!row.exclude_from_inventory_value,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (admin && costMap && Object.prototype.hasOwnProperty.call(costMap, row.id)) {
    item.cost_unit = costMap[row.id];
  }
  return admin ? item : stage7OmitCostKeys(item);
}

function stage7MapLedgerRow(row, costMap, admin) {
  const extra = row && row.extra && typeof row.extra === "object" && !Array.isArray(row.extra) ? row.extra : {};
  const rec = {
    ...extra,
    id: row.id,
    item_id: row.item_id,
    type: row.type,
    qty: row.qty,
    ref_type: row.ref_type,
    ref_id: row.ref_id,
    note: row.note,
    created_at: row.created_at,
    movement_type: row.movement_type || extra.movement_type || "",
    business_date: row.business_date ? String(row.business_date).slice(0, 10) : "",
    source_type: row.source_type || "",
    source_id: row.source_id || "",
    corrects_ledger_id: row.corrects_ledger_id || "",
    created_by: row.created_by || "",
    cost_status: row.cost_status || extra.cost_status || "",
  };
  if (admin && costMap && Object.prototype.hasOwnProperty.call(costMap, row.id)) {
    rec.unit_cost = costMap[row.id];
  }
  return admin ? rec : stage7OmitCostKeys(rec);
}

function stage7MapOrderRow(row, lines, cogsMap, admin) {
  const extra = row && row.extra && typeof row.extra === "object" && !Array.isArray(row.extra) ? row.extra : {};
  const items = (lines || []).map((line) => {
    const lineExtra = line && line.extra && typeof line.extra === "object" && !Array.isArray(line.extra) ? line.extra : {};
    const mapped = {
      ...lineExtra,
      id: line.id,
      item_id: line.item_id,
      sku: line.sku,
      name: line.name,
      spec: line.spec,
      qty: line.qty,
      unit_price: line.unit_price,
    };
    if (admin && line.cost_unit != null) mapped.cost_unit = line.cost_unit;
    return admin ? mapped : stage7OmitCostKeys(mapped);
  });
  const rec = {
    ...extra,
    id: row.id,
    order_no: row.order_no,
    customer_name: row.customer_name,
    sales_type: row.sales_type,
    salesType: row.sales_type,
    total_sale: row.total_sale,
    shipping_income: row.shipping_income,
    discount: row.discount,
    payment_method: row.payment_method,
    status: row.status,
    shipped_at: row.shipped_at,
    completed_at: row.completed_at,
    date: row.date,
    created_at: row.created_at,
    updated_at: row.updated_at,
    items,
  };
  if (admin && cogsMap && Object.prototype.hasOwnProperty.call(cogsMap, row.id)) {
    rec.cogs_total = cogsMap[row.id];
  }
  return admin ? rec : stage7OmitCostKeys(rec);
}

async function fetchV2DataFromSupabase() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  const gate = requireVerifiedBackofficeCloudAccess();
  if (!gate.ok) return null;
  const admin = stage7IsAdminRole();
  const [itemsRes, ledgerRes, ordersRes, orderItemsRes] = await Promise.all([
    stage7GetTable("inventory_items", "*"),
    stage7GetTable("inventory_ledger", "*"),
    stage7GetTable("orders", "*"),
    stage7GetTable("order_items", "*"),
  ]);
  if (!itemsRes.ok || !ledgerRes.ok || !ordersRes.ok || !orderItemsRes.ok) return null;
  const itemRows = Array.isArray(itemsRes.data) ? itemsRes.data : [];
  const ledgerRows = Array.isArray(ledgerRes.data) ? ledgerRes.data : [];
  const orderRows = Array.isArray(ordersRes.data) ? ordersRes.data : [];
  const orderItemRows = Array.isArray(orderItemsRes.data) ? orderItemsRes.data : [];

  let costMap = {};
  let ledgerCostMap = {};
  let cogsMap = {};
  let lineCostMap = {};
  let expenses = [];
  let auditLogs = [];
  if (admin) {
    const [ic, lc, oc, oic, ex, au] = await Promise.all([
      stage7GetTable("inventory_costs", "item_id,cost_unit"),
      stage7GetTable("inventory_ledger_costs", "ledger_id,unit_cost"),
      stage7GetTable("order_costs", "order_id,cogs_total"),
      stage7GetTable("order_item_costs", "order_item_id,cost_unit"),
      stage7GetTable("expenses", "*"),
      stage7GetTable("audit_logs", "*"),
    ]);
    if (ic.ok && Array.isArray(ic.data)) {
      ic.data.forEach((r) => { costMap[r.item_id] = r.cost_unit; });
    }
    if (lc.ok && Array.isArray(lc.data)) {
      lc.data.forEach((r) => { ledgerCostMap[r.ledger_id] = r.unit_cost; });
    }
    if (oc.ok && Array.isArray(oc.data)) {
      oc.data.forEach((r) => { cogsMap[r.order_id] = r.cogs_total; });
    }
    if (oic.ok && Array.isArray(oic.data)) {
      oic.data.forEach((r) => { lineCostMap[r.order_item_id] = r.cost_unit; });
    }
    if (ex.ok && Array.isArray(ex.data)) {
      expenses = ex.data.map((r) => ({
        id: r.id,
        date: r.date,
        type: r.type,
        category: r.category,
        amount: r.amount,
        note: r.note,
        ref_item_id: r.ref_item_id,
        created_at: r.created_at,
        updated_at: r.updated_at,
      }));
    }
    if (au.ok && Array.isArray(au.data)) {
      auditLogs = au.data.map((r) => ({
        id: r.id,
        userId: r.user_id,
        displayName: r.display_name,
        action: r.action,
        targetId: r.target_id,
        timestamp: r.created_at,
      }));
    }
  }

  const items = itemRows.map((r) => stage7MapItemRow(r, costMap, admin));
  const ledger = ledgerRows
    .map((r) => stage7MapLedgerRow(r, ledgerCostMap, admin))
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  const linesByOrder = {};
  orderItemRows.forEach((line) => {
    const oid = line.order_id;
    if (!linesByOrder[oid]) linesByOrder[oid] = [];
    linesByOrder[oid].push({
      ...line,
      cost_unit: admin ? lineCostMap[line.id] : undefined,
    });
  });
  Object.keys(linesByOrder).forEach((oid) => {
    linesByOrder[oid].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  });
  const orders = orderRows
    .map((r) => stage7MapOrderRow(r, linesByOrder[r.id] || [], cogsMap, admin))
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));

  try {
    return stage7WriteLocalCache({ items, ledger, orders, expenses, auditLogs }, admin);
  } catch (_) {
    return null;
  }
}

async function saveV2DataToSupabase() {
  const gate = requireVerifiedBackofficeCloudAccess();
  if (!gate.ok) {
    return {
      ok: false,
      notAuthenticated: !!gate.notAuthenticated,
      forbidden: !!gate.forbidden,
      permissionDenied: !!gate.permissionDenied,
      error: gate.error || (gate.notAuthenticated ? "請先登入後台" : "你沒有此資料權限"),
    };
  }
  return { ok: true, skipped: true, cutover: true };
}

function dkNewInboundRequestId() {
  try {
    if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
  } catch (_) {}
  return "req-" + Date.now() + "-" + Math.random().toString(16).slice(2);
}

async function stage7RpcAdjustStock(entry) {
  const admin = stage7IsAdminRole();
  const type = String((entry && entry.type) || "");
  const qty = Number(entry && entry.qty) || 0;
  const inbound = entry && entry.inbound_date ? String(entry.inbound_date).slice(0, 10) : null;
  const note = entry && entry.note != null ? String(entry.note) : null;
  const movementType = entry && entry.movement_type ? String(entry.movement_type) : null;
  const sourceType = entry && entry.source_type ? String(entry.source_type) : "client_request";
  const sourceId = entry && entry.source_id ? String(entry.source_id) : dkNewInboundRequestId();
  const extra = {
    p_movement_type: movementType,
    p_source_type: sourceType,
    p_source_id: sourceId,
  };
  if (admin && (type === "IN" || type === "ADJUST") && entry && entry.unit_cost != null && entry.unit_cost !== "") {
    return stage7Rpc("backoffice_admin_adjust_stock", {
      p_item_id: String(entry.item_id || ""),
      p_qty_delta: qty,
      p_operation_type: type,
      p_unit_cost: Number(entry.unit_cost) || 0,
      p_note: note,
      p_inbound_date: inbound,
      ...extra,
    });
  }
  return stage7Rpc("backoffice_adjust_stock", {
    p_item_id: String(entry.item_id || ""),
    p_qty_delta: qty,
    p_operation_type: type,
    p_note: note,
    p_inbound_date: inbound,
    ...extra,
  });
}

function stage7ItemPayload(item) {
  const src = item || {};
  const payload = {
    id: src.id || undefined,
    sku: src.sku || "",
    category: src.category || "",
    sub_type: src.sub_type || "",
    brand: src.brand || "",
    model: src.model || "",
    name: src.name || "",
    spec: src.spec || "",
    vendor: src.vendor || "",
    condition: src.condition || "",
    status: src.status || "",
    price_list: src.price_list == null || src.price_list === "" ? null : src.price_list,
    price_floor: src.price_floor == null || src.price_floor === "" ? null : src.price_floor,
    inbound_date: src.inbound_date ? String(src.inbound_date).slice(0, 10) : null,
    reorder_point: src.reorder_point == null ? 0 : src.reorder_point,
    replenishment_group_id:
      src.replenishment_group_id == null || String(src.replenishment_group_id).trim() === ""
        ? null
        : String(src.replenishment_group_id).trim(),
    location: src.location || "",
    notes: src.notes || "",
  };
  if (stage7IsAdminRole() && Object.prototype.hasOwnProperty.call(src, "exclude_from_inventory_value")) {
    payload.exclude_from_inventory_value = !!src.exclude_from_inventory_value;
  }
  return payload;
}

function stage7OrderLinesPayload(lines, headerTotal) {
  const mapped = (Array.isArray(lines) ? lines : []).filter((l) => l && typeof l === "object").map((l) => ({
    line_key: String(l.line_key || l.lineKey || l.id || ""),
    fulfillment_type: String(l.fulfillment_type || l.fulfillmentType || (l.item_id || l.id ? "inventory" : "service")),
    item_id: l.item_id || (l.fulfillment_type === "inventory" ? l.id : null) || null,
    sku: String(l.sku || ""),
    name: String(l.name || ""),
    spec: String(l.spec || ""),
    category: String(l.category || ""),
    preferred_vendor: String(l.preferred_vendor || l.preferredVendor || ""),
    ...(stage7IsAdminRole()&&Object.prototype.hasOwnProperty.call(l,"manual_cost_unit")?{manual_cost_unit:l.manual_cost_unit}:{}),
    qty: Number(l.qty) || 0,
    unit_price: Number(l.unit_price != null ? l.unit_price : l.unitPrice) || 0,
    ...(Object.prototype.hasOwnProperty.call(l, "quote_unit_price") ? { quote_unit_price: Number(l.quote_unit_price) || 0 } : {}),
  }));
  if (!mapped.length) return mapped;
  const lineSum = mapped.reduce((s, l) => s + (Number(l.unit_price) || 0) * (Number(l.qty) || 0), 0);
  if (headerTotal == null || headerTotal === "") return mapped;
  const total = Number(headerTotal);
  if (!Number.isFinite(total)) return mapped;
  if (Math.abs(lineSum - total) < 0.005) return mapped;
  // 現有 RPC 沒有 p_total_sale，售價合計以 line unit_price 加總為準。
  // 明細單價為 0、使用者只填整單售價時，把差額寫入第一筆以免 total_sale 被存成 0。
  const rest = mapped.slice(1).reduce((s, l) => s + (Number(l.unit_price) || 0) * (Number(l.qty) || 0), 0);
  const q0 = Number(mapped[0].qty) || 0;
  if (q0 > 0) mapped[0].unit_price = (total - rest) / q0;
  return mapped;
}

async function stage7UpsertItem(item) {
  const admin = stage7IsAdminRole();
  const args = { p_item: stage7ItemPayload(item) };
  if (admin && item && item.cost_unit != null && item.cost_unit !== "") {
    args.p_unit_cost = Number(item.cost_unit) || 0;
  }
  return stage7Rpc("backoffice_upsert_item", args);
}

async function stage7FetchReplenishmentGroups() {
  const res = await stage7GetTable(
    "replenishment_groups",
    "id,name,threshold_qty,target_qty,enabled,notes,created_at,updated_at"
  );
  if (!res || !res.ok) return res || { ok: false, error: "讀取補貨群組失敗", data: [] };
  const rows = Array.isArray(res.data) ? res.data : [];
  rows.sort(function (a, b) {
    return String((a && a.name) || "").localeCompare(String((b && b.name) || ""), "zh-Hant");
  });
  return { ok: true, data: rows };
}

async function stage7UpsertReplenishmentGroup(group) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以管理補貨群組" };
  }
  const src = group || {};
  const payload = {
    name: String(src.name || "").trim(),
    threshold_qty: Number(src.threshold_qty) || 0,
    target_qty: Number(src.target_qty) || 0,
    enabled: src.enabled !== false,
  };
  if (src.id) payload.id = String(src.id);
  if (Object.prototype.hasOwnProperty.call(src, "notes")) {
    payload.notes = src.notes == null ? "" : String(src.notes);
  }
  return stage7Rpc("backoffice_upsert_replenishment_group", { p_group: payload });
}

async function stage7DeleteReplenishmentGroup(groupId) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以刪除補貨群組" };
  }
  const id = String(groupId || "").trim();
  if (!id) return { ok: false, error: "缺少群組 id" };
  const res = await stage7Rpc("backoffice_delete_replenishment_group", { p_group_id: id });
  if (!res || !res.ok) {
    const mapped = mapReplenishmentWriteError(res && (res.error || res.data) || "刪除失敗");
    return { ok: false, error: mapped, data: res && res.data, forbidden: !!(res && res.forbidden) };
  }
  return res;
}

async function stage7ListReplenishmentAlerts() {
  const res = await stage7Rpc("backoffice_list_replenishment_alerts", {});
  if (!res || !res.ok) return res || { ok: false, error: "讀取待補貨失敗", data: null };
  const body = res.data && typeof res.data === "object" && !Array.isArray(res.data) ? res.data : {};
  const alerts = Array.isArray(body.alerts) ? body.alerts : [];
  return { ok: true, data: alerts, raw: body };
}

async function stage7DeleteItem(id) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const res = await stage7RestJson(`inventory_items?id=eq.${encodeURIComponent(id)}`, {
    method: "DELETE",
    prefer: "return=representation",
  });
  if (!res || !res.ok) {
    const raw = String((res && res.error) || "刪除失敗");
    if (/foreign key|still referenced|violates.*constraint|23503/i.test(raw)) {
      return {
        ...(res || {}),
        ok: false,
        error: "此品項已有入庫、訂單或出資紀錄，不能永久刪除；請將數量調整為 0 並保留封存紀錄",
      };
    }
    return res || { ok: false, error: raw };
  }
  const deleted = Array.isArray(res.data) ? res.data : [];
  if (!deleted.some((row) => String(row && row.id) === String(id))) {
    return { ok: false, error: "Supabase 未刪除這筆品項，請重新整理後再試", data: res.data };
  }
  return { ok: true, data: deleted };
}

async function stage7CreateOrder(payload) {
  if (payload.shop_source) {
    return stage7MapOrderWriteError(await stage7Rpc("backoffice_convert_shop_order", {
      p_shop_id: payload.shop_source.id, p_version: payload.shop_source.version,
      p_payload: { ...payload, sales_type: payload.salesType || payload.sales_type || "",
        items: stage7OrderLinesPayload(payload.items || [], payload.total_sale) },
    }));
  }
  return stage7MapOrderWriteError(await stage7Rpc("backoffice_create_order_checked", {
    p_payload: { ...payload, sales_type: payload.salesType || payload.sales_type || "",
      items: stage7OrderLinesPayload(payload.items || payload.lines || [], payload.total_sale) },
  }));
}

async function stage7UpdateOrder(payload) {
  const result = await stage7Rpc("backoffice_update_order_checked", {
    p_expected_updated_at: payload.expected_updated_at ?? payload.updated_at ?? null,
    p_payload: { ...payload, sales_type: payload.salesType || payload.sales_type || "",
      items: stage7OrderLinesPayload(payload.items || payload.lines || [], payload.total_sale) },
  });
  return stage7MapOrderWriteError(result);
}

async function stage7AssignInboundFunding(ledgerId, owner) {
  return stage7Rpc("backoffice_assign_inbound_funding", {
    p_ledger_id: String(ledgerId || ""),
    p_owner: String(owner || "hala").toLowerCase(),
  });
}

async function stage7InventoryFundingSummary() {
  return stage7Rpc("backoffice_inventory_funding_summary", {});
}

async function stage7OrderFunding(orderId, lines) {
  return stage7Rpc("backoffice_order_funding", { p_order_id: orderId || null, p_lines: lines });
}

async function stage7InventoryItemFunding(itemId, owner) {
  return stage7Rpc("backoffice_inventory_item_funding", {
    p_item_id: String(itemId || ""),
    p_owner: owner === "boss" || owner === "hala" ? owner : null,
  });
}

async function stage7RecordBossRepayment(amount, paidAt, note) {
  return stage7Rpc("backoffice_record_boss_repayment", {
    p_amount: Number(amount) || 0,
    p_paid_at: paidAt ? String(paidAt).slice(0, 10) : null,
    p_note: note == null ? null : String(note),
  });
}

async function stage7SyncProcurementCost(payload) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以回寫訂單採購成本" };
  }
  const src = payload && typeof payload === "object" ? payload : {};
  const orderId = String(src.order_id || src.orderId || "").trim();
  const lineKey = String(src.line_key || src.lineKey || "").trim();
  const unitCost = Number(src.unit_cost != null ? src.unit_cost : src.unitCost);
  if (!orderId || !lineKey) return { ok: false, error: "缺少關聯訂單或訂單品項識別碼" };
  if (!Number.isFinite(unitCost) || unitCost <= 0) return { ok: false, error: "採購成本必須大於 0" };
  return stage7Rpc("backoffice_sync_procurement_cost", {
    p_order_id: orderId,
    p_line_key: lineKey,
    p_unit_cost: unitCost,
    p_vendor: String(src.vendor || ""),
    p_quote_id: String(src.quote_id || src.quoteId || ""),
    p_quoted_at: src.quoted_at || src.quotedAt || null,
  });
}

async function stage7ClearProcurementCost(payload) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以清除訂單採購成本" };
  }
  const src = payload && typeof payload === "object" ? payload : {};
  const orderId = String(src.order_id || src.orderId || "").trim();
  const lineKey = String(src.line_key || src.lineKey || "").trim();
  if (!orderId || !lineKey) return { ok: false, error: "缺少關聯訂單或訂單品項識別碼" };
  return stage7Rpc("backoffice_clear_procurement_cost", { p_order_id: orderId, p_line_key: lineKey });
}

async function stage7ReceivePurchaseItem(payload) {
  if (!stage7IsAdminRole()) return { ok: false, forbidden: true, error: "只有管理員可以登記採購到貨" };
  if (!payload?.purchase_order) return { ok: false, error: "缺少原叫貨單版本，請重新載入" };
  return upsertPurchaseOrderToSupabase(payload.purchase_order, {
    type: "receive", purchase_item_id: payload.purchase_item_id,
    received_quantity: payload.received_quantity, reviewed_closed_source: !!payload.reviewed_closed_source,
    destination: payload.destination, inventory_item_id: payload.inventory_item_id || "",
    received_at: payload.received_at, note: payload.note || "", serial_numbers: payload.serial_numbers || [],
  });
}

async function stage7RegisterReceiptSerials(payload) {
  const src=payload||{};
  const serials=Array.isArray(src.serial_numbers)?src.serial_numbers.map(String).map(v=>v.trim()).filter(Boolean):[];
  if(!serials.length) return {ok:true,data:{ok:true,count:0}};
  return stage7Rpc("backoffice_register_receipt_serials", {
    p_item_id:String(src.item_id||""),
    p_purchase_order_id:String(src.purchase_order_id||""),
    p_purchase_item_id:String(src.purchase_item_id||""),
    p_order_id:String(src.order_id||""),
    p_order_line_key:String(src.line_key||""),
    p_received_at:src.received_at||null,
    p_serials:serials,
    p_note:String(src.note||""),
  });
}

async function stage7SetPurchaseReceiptDestination(payload) {
  if (!stage7IsAdminRole()) return { ok: false, forbidden: true, error: "只有管理員可以修改到貨用途" };
  if (!payload?.purchase_order) return { ok: false, error: "缺少原叫貨單版本，請重新載入" };
  return upsertPurchaseOrderToSupabase(payload.purchase_order, {
    type: "destination", purchase_item_id: payload.purchase_item_id,
    destination: payload.destination, note: payload.note || "",
  });
}

async function stage7SetOrderOperations(payload) {
  const src = payload || {};
  return stage7Rpc("backoffice_set_order_operations_checked", {
    p_expected_updated_at: src.expected_updated_at ?? src.updated_at ?? null,
    p_payload: { ...src, id: String(src.order_id || src.id || "") },
  });
}

async function stage7ListBuilderSubmissions(limit) {
  return stage7Rpc("backoffice_list_builder_submissions", { p_limit: Math.min(Math.max(Number(limit) || 100, 1), 500) });
}

async function stage7SetBuilderSubmissionStatus(id, status, convertedOrderId) {
  return stage7Rpc("backoffice_set_builder_submission_status", {
    p_id: String(id || ""),
    p_status: String(status || ""),
    p_converted_order_id: convertedOrderId ? String(convertedOrderId) : null,
  });
}

async function stage7ListCustomerRecords() {
  return stage7Rpc("backoffice_list_customer_records", {});
}

async function stage7UpsertCustomerRecord(record) {
  return stage7Rpc("backoffice_upsert_customer_record", { p_record: record || {} });
}

async function stage7DeleteCustomerRecord(id) {
  return stage7Rpc("backoffice_delete_customer_record", { p_customer_id: String(id || "") });
}

function stage7MapOrderWriteError(res) {
  if (!res || res.ok) return res;
  const message = String(res.error || (res.data && res.data.message) || "");
  if (/item not found/i.test(message)) {
    res.error = "訂單內有已不存在的庫存品項，請先套用訂單完整性修正";
  } else if (/歷史品項已不存在庫存/.test(message)) {
    res.error = "此訂單包含已不存在的歷史品項；可以修改資料，但不能變更該品項數量";
  } else if (/insufficient stock/i.test(message)) {
    res.error = "庫存不足，請重新確認訂單品項與數量";
  } else if (/procurement (cost|receipt) required/i.test(message)) {
    res.error = "此訂單仍有採購品項尚未登記到貨，不能設為已完成；請先到叫貨單完成到貨入庫";
  } else if (/delivery confirmation required/i.test(message)) {
    res.error = "訂單尚未確認交付，不能設為已完成；請先儲存「已交付」狀態";
  }
  return res;
}

function stage7OrderResultId(res, fallbackId) {
  const data = res && res.data;
  if (data && typeof data === "object" && !Array.isArray(data) && data.id) return String(data.id);
  if (Array.isArray(data) && data[0] && data[0].id) return String(data[0].id);
  return String(fallbackId || "");
}

async function stage7FinishOrderWrite(res, payload, fallbackId) {
  if (!res || !res.ok) return stage7MapOrderWriteError(res);
  const orderId = stage7OrderResultId(res, fallbackId);
  if (!orderId) {
    return {
      ...res,
      quoteNoteFailed: true,
      quoteNoteWarning: "訂單已儲存，但無法取得訂單 ID，報價備註尚未儲存",
    };
  }
  const outcome = { ...res };
  const noteRes = await stage7Rpc("backoffice_set_order_quote_note", {
    p_order_id: orderId,
    p_quote_note: payload && payload.quote_note != null ? String(payload.quote_note) : "",
  });
  if (!noteRes || !noteRes.ok) {
    outcome.quoteNoteFailed = true;
    outcome.quoteNoteWarning = "訂單已儲存，但報價備註儲存失敗；請勿重複建立訂單";
  }
  const sourceRes = await stage7Rpc("backoffice_set_order_customer_source", {
    p_order_id: orderId,
    p_customer_source: payload && payload.customer_source != null ? String(payload.customer_source) : "",
  });
  if (!sourceRes || !sourceRes.ok) {
    outcome.customerSourceFailed = true;
    outcome.customerSourceWarning = "訂單已儲存，但客戶來源儲存失敗；請勿重複建立訂單";
  }
  const operationsRes = await stage7SetOrderOperations({
    ...(payload || {}),
    order_id: orderId,
  });
  if (!operationsRes || !operationsRes.ok) {
    outcome.operationsFailed = true;
    outcome.operationsWarning = "訂單已儲存，但收款／交貨資料儲存失敗；請重新開啟訂單確認";
  }
  return outcome;
}

async function stage7SaveExpense(row) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const body = {
    id: row.id,
    date: row.date || null,
    type: row.type || null,
    category: row.category || null,
    amount: Number(row.amount) || 0,
    note: row.note || null,
    ref_item_id: row.ref_item_id || null,
  };
  return stage7RestJson("expenses?on_conflict=id", {
    method: "POST",
    body: [body],
    prefer: "resolution=merge-duplicates,return=minimal",
  });
}

async function stage7DeleteExpense(id) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  return stage7RestJson(`expenses?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
}

async function stage7InsertAudit(row) {
  if (!stage7IsAdminRole()) return { ok: true, skipped: true };
  const body = {
    id: row.id,
    user_id: row.userId || "",
    display_name: row.displayName || "",
    action: row.action || "",
    target_id: row.targetId || "",
    created_at: row.timestamp || new Date().toISOString(),
  };
  return stage7RestJson("audit_logs", {
    method: "POST",
    body: [body],
    prefer: "return=minimal",
  });
}

async function stage7FetchVendorSettlementSettings() {
  return stage7GetTable("vendor_settlement_settings", "*");
}

async function stage7SaveVendorSettlementSetting(row) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const r = row && typeof row === "object" ? row : {};
  const body = {
    vendor_name: String(r.vendor_name || "").trim(),
    settlement_type: String(r.settlement_type || "").trim(),
    week_start_weekday: r.week_start_weekday == null || r.week_start_weekday === "" ? null : Number(r.week_start_weekday),
    monthly_anchor_day: r.monthly_anchor_day == null || r.monthly_anchor_day === "" ? null : Number(r.monthly_anchor_day),
    notes: r.notes == null || String(r.notes).trim() === "" ? null : String(r.notes),
    updated_by: r.updated_by || null,
  };
  if (!body.vendor_name) return { ok: false, error: "vendor_name required", data: null };
  return stage7RestJson("vendor_settlement_settings?on_conflict=vendor_name", {
    method: "POST",
    body: [body],
    prefer: "resolution=merge-duplicates,return=minimal",
  });
}

async function stage7FetchVendorReconciliations() {
  return stage7RestJson(`vendor_reconciliations?select=*&order=updated_at.desc&limit=${STAGE7_REST_LIMIT}`);
}

async function stage7FetchVendorReconciliationItems(reconciliationId) {
  const id = encodeURIComponent(String(reconciliationId || ""));
  if (!id) return { ok: false, error: "reconciliation id required", data: null };
  return stage7RestJson(`vendor_reconciliation_items?reconciliation_id=eq.${id}&select=*&order=order_no.asc&limit=${STAGE7_REST_LIMIT}`);
}

async function stage7FetchAllVendorReconciliationItems() {
  return stage7RestJson(
    `vendor_reconciliation_items?select=purchase_order_id,vendor_name,reconciliation_id&limit=${STAGE7_REST_LIMIT}`,
  );
}

async function stage7CreateVendorReconciliation(payload) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const p = payload && typeof payload === "object" ? payload : {};
  const safe = {
    vendor_name: String(p.vendor_name || "").trim(),
    settlement_type_snapshot: String(p.settlement_type_snapshot || "").trim(),
    period_start: p.period_start,
    period_end: p.period_end,
    purchase_order_ids: Array.isArray(p.purchase_order_ids) ? p.purchase_order_ids.map(String) : [],
  };
  if (p.notes != null && String(p.notes).trim() !== "") safe.notes = String(p.notes).trim();
  return stage7Rpc("backoffice_create_vendor_reconciliation", { p_payload: safe });
}

function stage7ApClaimedOrNull(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

async function stage7UpdateVendorReconciliation(payload) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const p = payload && typeof payload === "object" ? payload : {};
  const safe = { id: String(p.id || "").trim() };
  if (!safe.id) return { ok: false, error: "id required", data: null };
  if (Object.prototype.hasOwnProperty.call(p, "vendor_claimed_amount")) {
    safe.vendor_claimed_amount = stage7ApClaimedOrNull(p.vendor_claimed_amount);
  }
  if (Object.prototype.hasOwnProperty.call(p, "notes")) {
    safe.notes = p.notes == null ? "" : String(p.notes);
  }
  if (Array.isArray(p.items)) {
    safe.items = p.items.map(function (it) {
      const row = { id: String((it && it.id) || "").trim() };
      if (it && Object.prototype.hasOwnProperty.call(it, "vendor_claimed_amount")) {
        row.vendor_claimed_amount = stage7ApClaimedOrNull(it.vendor_claimed_amount);
      }
      if (it && it.review_status) row.review_status = String(it.review_status);
      return row;
    });
  }
  if (p.status === "CONFIRMED" || p.status === "MISMATCH") safe.status = p.status;
  return stage7Rpc("backoffice_update_vendor_reconciliation", { p_payload: safe });
}

async function stage7VoidVendorReconciliation(reconciliationId) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const id = String(reconciliationId || "").trim();
  if (!id) return { ok: false, error: "reconciliation id required", data: null };
  return stage7Rpc("backoffice_void_vendor_reconciliation", { p_reconciliation_id: id });
}

async function stage7ConfirmVendorPayment(reconciliationId) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const id = String(reconciliationId || "").trim();
  if (!id) return { ok: false, error: "reconciliation id required", data: null };
  return stage7Rpc("backoffice_confirm_vendor_payment", { p_reconciliation_id: id });
}

async function stage7ParseProfitRpc(res) {
  if (!res || !res.ok) {
    return { ok: false, error: (res && (res.error || res.data)) || "分潤讀取失敗", data: res && res.data, forbidden: !!(res && res.forbidden) };
  }
  const body = res.data && typeof res.data === "object" && !Array.isArray(res.data) ? res.data : {};
  if (body.ok === false) {
    return { ok: false, error: body.error || "分潤讀取失敗", data: body };
  }
  return { ok: true, data: body };
}

function stage7PreviewMonthlyProfit(periodMonth) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以查看分潤" });
  }
  const d = String(periodMonth || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    return Promise.resolve({ ok: false, error: "period_month required" });
  }
  return stage7Rpc("backoffice_preview_monthly_profit", { p_period_month: d }).then(stage7ParseProfitRpc);
}

function stage7PreviewProfitRange(fromStr, toStr) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以查看分潤" });
  }
  const from = String(fromStr || "").slice(0, 10);
  const to = String(toStr || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return Promise.resolve({ ok: false, error: "date range required" });
  }
  return stage7Rpc("backoffice_preview_profit_range", { p_from: from, p_to: to }).then(stage7ParseProfitRpc);
}

function stage7PreviewYearProfit(year) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以查看分潤" });
  }
  const y = parseInt(year, 10);
  if (!Number.isFinite(y)) {
    return Promise.resolve({ ok: false, error: "year required" });
  }
  return stage7Rpc("backoffice_preview_year_profit", { p_year: y }).then(stage7ParseProfitRpc);
}

function stage7InboundAmount(fromStr, toStr) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以查看入庫金額" });
  }
  const from = String(fromStr || "").slice(0, 10);
  const to = String(toStr || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return Promise.resolve({ ok: false, error: "date range required" });
  }
  return stage7Rpc("backoffice_inventory_inbound_amount", { p_from: from, p_to: to }).then(stage7ParseProfitRpc);
}

function stage7MapInboundError(raw) {
  const s = String(raw || "");
  if (s.indexOf("INBOUND_CORRECTION_STOCK_CONFLICT") >= 0) {
    return "此更正會使目前庫存低於 0，代表更正內容與後續庫存異動存在衝突。請先確認是否有漏登入庫或其他庫存異動。";
  }
  return s;
}

function stage7CorrectInbound(originalLedgerId, qtyDelta, reason, idempotencyKey) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以更正入庫" });
  }
  const id = String(originalLedgerId || "").trim();
  const reasonText = String(reason || "").trim();
  const key = String(idempotencyKey || "").trim() || dkNewInboundRequestId();
  const qty = Number(qtyDelta);
  if (!id) return Promise.resolve({ ok: false, error: "original ledger id required" });
  if (!Number.isFinite(qty) || qty === 0) return Promise.resolve({ ok: false, error: "更正數量不可為 0" });
  if (!reasonText) return Promise.resolve({ ok: false, error: "請填更正原因" });
  return stage7Rpc("backoffice_correct_inventory_inbound", {
    p_original_ledger_id: id,
    p_qty_delta: qty,
    p_reason: reasonText,
    p_idempotency_key: key,
  }).then(stage7ParseProfitRpc).then(function (res) {
    if (res && !res.ok) res.error = stage7MapInboundError(res.error);
    return res;
  });
}

function stage7CorrectInboundCost(originalLedgerId, unitCost, reason, idempotencyKey) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以更正入庫成本" });
  }
  const id = String(originalLedgerId || "").trim();
  const reasonText = String(reason || "").trim();
  const key = String(idempotencyKey || "").trim() || dkNewInboundRequestId();
  const cost = Number(unitCost);
  if (!id) return Promise.resolve({ ok: false, error: "original ledger id required" });
  if (!Number.isFinite(cost) || cost < 0) return Promise.resolve({ ok: false, error: "請填正確單位成本" });
  if (!reasonText) return Promise.resolve({ ok: false, error: "請填更正原因" });
  return stage7Rpc("backoffice_correct_inbound_cost", {
    p_original_ledger_id: id,
    p_unit_cost: cost,
    p_reason: reasonText,
    p_idempotency_key: key,
  }).then(stage7ParseProfitRpc).then(function (res) {
    if (res && !res.ok) res.error = stage7MapInboundError(res.error);
    return res;
  });
}

function stage7ConfirmInboundCost(ledgerId, unitCost) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以補入庫成本" });
  }
  const id = String(ledgerId || "").trim();
  const cost = Number(unitCost);
  if (!id) return Promise.resolve({ ok: false, error: "ledger id required" });
  if (!Number.isFinite(cost) || cost < 0) return Promise.resolve({ ok: false, error: "請填單位成本" });
  return stage7Rpc("backoffice_confirm_inbound_cost", {
    p_ledger_id: id,
    p_unit_cost: cost,
  }).then(stage7ParseProfitRpc);
}

function stage7SettleMonthlyProfit(periodMonth) {
  if (!stage7IsAdminRole()) {
    return Promise.resolve({ ok: false, forbidden: true, permissionDenied: true, error: "只有管理員可以結算分潤" });
  }
  const d = String(periodMonth || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
    return Promise.resolve({ ok: false, error: "period_month required" });
  }
  return stage7Rpc("backoffice_settle_monthly_profit", { p_period_month: d }).then(stage7ParseProfitRpc);
}

function stage7CancelVendorPayment(reconciliationId) {
  if (!stage7IsAdminRole()) {
    return { ok: false, forbidden: true, permissionDenied: true, error: "你沒有此資料權限" };
  }
  const id = String(reconciliationId || "").trim();
  if (!id) return { ok: false, error: "reconciliation id required", data: null };
  return stage7Rpc("backoffice_cancel_vendor_payment", { p_reconciliation_id: id });
}

if (typeof window !== "undefined") {
  window.stage7RpcAdjustStock = stage7RpcAdjustStock;
  window.stage7UpsertItem = stage7UpsertItem;
  window.stage7DeleteItem = stage7DeleteItem;
  window.stage7CreateOrder = stage7CreateOrder;
  window.stage7UpdateOrder = stage7UpdateOrder;
  window.stage7SyncProcurementCost = stage7SyncProcurementCost;
  window.stage7ClearProcurementCost = stage7ClearProcurementCost;
  window.stage7ReceivePurchaseItem = stage7ReceivePurchaseItem;
  window.stage7RegisterReceiptSerials = stage7RegisterReceiptSerials;
  window.stage7SetPurchaseReceiptDestination = stage7SetPurchaseReceiptDestination;
  window.stage7SetOrderOperations = stage7SetOrderOperations;
  window.stage7ListBuilderSubmissions = stage7ListBuilderSubmissions;
  window.stage7SetBuilderSubmissionStatus = stage7SetBuilderSubmissionStatus;
  window.stage7ListCustomerRecords = stage7ListCustomerRecords;
  window.stage7UpsertCustomerRecord = stage7UpsertCustomerRecord;
  window.stage7DeleteCustomerRecord = stage7DeleteCustomerRecord;
  window.stage7SaveExpense = stage7SaveExpense;
  window.stage7DeleteExpense = stage7DeleteExpense;
  window.stage7InsertAudit = stage7InsertAudit;
  window.stage7IsAdminRole = stage7IsAdminRole;
  window.stage7FetchReplenishmentGroups = stage7FetchReplenishmentGroups;
  window.stage7UpsertReplenishmentGroup = stage7UpsertReplenishmentGroup;
  window.stage7DeleteReplenishmentGroup = stage7DeleteReplenishmentGroup;
  window.stage7ListReplenishmentAlerts = stage7ListReplenishmentAlerts;
  window.stage7FetchVendorSettlementSettings = stage7FetchVendorSettlementSettings;
  window.stage7SaveVendorSettlementSetting = stage7SaveVendorSettlementSetting;
  window.stage7FetchVendorReconciliations = stage7FetchVendorReconciliations;
  window.stage7FetchVendorReconciliationItems = stage7FetchVendorReconciliationItems;
  window.stage7FetchAllVendorReconciliationItems = stage7FetchAllVendorReconciliationItems;
  window.stage7CreateVendorReconciliation = stage7CreateVendorReconciliation;
  window.stage7UpdateVendorReconciliation = stage7UpdateVendorReconciliation;
  window.stage7VoidVendorReconciliation = stage7VoidVendorReconciliation;
  window.stage7ConfirmVendorPayment = stage7ConfirmVendorPayment;
  window.stage7CancelVendorPayment = stage7CancelVendorPayment;
  window.stage7PreviewMonthlyProfit = stage7PreviewMonthlyProfit;
  window.stage7PreviewProfitRange = stage7PreviewProfitRange;
  window.stage7PreviewYearProfit = stage7PreviewYearProfit;
  window.stage7SettleMonthlyProfit = stage7SettleMonthlyProfit;
  window.stage7InboundAmount = stage7InboundAmount;
  window.stage7CorrectInbound = stage7CorrectInbound;
  window.stage7CorrectInboundCost = stage7CorrectInboundCost;
  window.stage7ConfirmInboundCost = stage7ConfirmInboundCost;
  window.stage7InventoryItemFunding = stage7InventoryItemFunding;
  window.dkNewInboundRequestId = dkNewInboundRequestId;
}

function isSupabaseConfigured() {
  return !!(SUPABASE_URL && SUPABASE_ANON_KEY);
}

function getSupabaseProjectUrl() {
  return SUPABASE_URL || "";
}

function getSupabaseAnonKey() {
  return SUPABASE_ANON_KEY || "";
}

if (typeof window !== "undefined") {
  window.__syncV2ToSupabase = function () {
    return saveV2DataToSupabase().catch(function (e) {
      return { ok: false, error: String(e?.message || e || "同步失敗") };
    });
  };
  window.fetchV2DataFromSupabase = fetchV2DataFromSupabase;
  window.saveV2DataToSupabase = saveV2DataToSupabase;
}

function getComputers() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.computers), null);
  if (!saved || !Array.isArray(saved)) return [...DEFAULT_COMPUTERS];
  return saved;
}

function saveComputers(items) {
  localStorage.setItem(STORAGE_KEYS.computers, JSON.stringify(items));
}

function getGpus() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.gpus), null);
  if (!saved || !Array.isArray(saved)) return [...DEFAULT_GPUS];
  return saved;
}

function saveGpus(items) {
  localStorage.setItem(STORAGE_KEYS.gpus, JSON.stringify(items));
}

function getMisc() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.misc), null);
  if (!saved || !Array.isArray(saved)) return [...DEFAULT_MISC];
  return saved;
}

function saveMisc(items) {
  localStorage.setItem(STORAGE_KEYS.misc, JSON.stringify(items));
}

function getStockKinds() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.stockKinds), null);
  if (!saved || !Array.isArray(saved) || saved.length === 0) return [...DEFAULT_STOCK_KINDS];
  return saved
    .map((x) => ({
      label: String(x?.label || "").trim(),
      prefix: String(x?.prefix || "").trim().toUpperCase(),
    }))
    .filter((x) => x.label && x.prefix);
}

function saveStockKinds(kinds, skipSupabaseSync) {
  localStorage.setItem(STORAGE_KEYS.stockKinds, JSON.stringify(kinds));
}

function getStockSchema() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.stockSchema), null);
  if (!saved || !Array.isArray(saved) || saved.length === 0) return [...DEFAULT_STOCK_SCHEMA];
  // 清掉不合法的 key/label
  return saved
    .map((x) => ({ key: String(x?.key || "").trim(), label: String(x?.label || "").trim() }))
    .filter((x) => x.key && x.label);
}

function saveStockSchema(schema, skipSupabaseSync) {
  localStorage.setItem(STORAGE_KEYS.stockSchema, JSON.stringify(schema));
}

function getStock() {
  const saved = safeJsonParse(localStorage.getItem(STORAGE_KEYS.stock), null);
  if (!saved || !Array.isArray(saved)) return [...DEFAULT_STOCK];
  return saved;
}

function saveStock(items, skipSupabaseSync) {
  localStorage.setItem(STORAGE_KEYS.stock, JSON.stringify(items));
}

function formatPrice(n) {
  if (typeof n !== "number" || Number.isNaN(n)) return "";
  return n.toLocaleString("zh-Hant-TW");
}

function toNumber(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function todayISO() {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function calcTotalCostPC(pc) {
  const a = Number(pc?.costBase || 0);
  const b = Number(pc?.costAddon || 0);
  const c = Number(pc?.costRefurb || 0);
  return (Number.isFinite(a) ? a : 0) + (Number.isFinite(b) ? b : 0) + (Number.isFinite(c) ? c : 0);
}

function backupInventoryOnce() {
  const hasBackup = localStorage.getItem(STORAGE_KEYS.inventoryBackup);
  if (hasBackup) return;
  const current = localStorage.getItem(STORAGE_KEYS.inventory);
  if (current) localStorage.setItem(STORAGE_KEYS.inventoryBackup, current);
}

function guessWebCategory(item) {
  const t = String(item?.type || "").trim();
  const hay = normalizeText(t);
  if (hay.includes("文書") || hay.includes("辦公")) return "辦公";
  if (hay.includes("剪輯") || hay.includes("影片")) return "剪輯";
  if (hay.includes("電競") || hay.includes("遊戲")) return "遊戲";
  return "遊戲";
}

function statusToWebStockStatus(status) {
  if (status === "在庫") return "現貨";
  if (status === "已預訂") return "低庫存";
  if (status === "已售出") return "缺貨";
  return "現貨";
}

function buildDefaultWebNameFromStock(it) {
  const kind = String(it?.kind || "").trim();
  const type = String(it?.type || "").trim();
  const cpu = String(it?.spec?.cpu || "").trim();
  const gpu = String(it?.spec?.gpu || "").trim();
  if (kind === "電腦") {
    const parts = [];
    if (cpu) parts.push(cpu);
    if (gpu) parts.push(gpu);
    const modelSpec = String(it?.modelSpec || "").trim();
    const core = parts.length ? parts.join(" / ") : modelSpec || String(it?.stockNo || "電腦");
    return `${core}${type ? ` ${type}` : " 主機"}`.trim();
  }
  if (kind === "顯卡") {
    return `${gpu || it?.stockNo || "顯卡"}`.trim();
  }
  return String(it?.stockNo || "庫存").trim();
}

function stockToInventoryItem(it) {
  const web = it?.web || {};
  // 已售出就不要出現在前台
  if (it?.status === "已售出") return null;
  if (!web.publish) return null;
  const name = String(web.name || "").trim();
  const category = String(web.category || "").trim();
  const stockStatus = String(web.stockStatus || "").trim();
  if (!name || !category || !stockStatus) return null;

  const tags = Array.isArray(web.tags)
    ? web.tags.map((x) => String(x || "").trim()).filter(Boolean)
    : String(web.tags || "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
  const photos = Array.isArray(web.photos) ? web.photos.filter(Boolean) : [];

  return {
    id: String(it?.id || makeId("item")),
    name,
    category,
    stockStatus,
    cpu: String(it?.spec?.cpu || "").trim(),
    gpu: String(it?.spec?.gpu || "").trim(),
    ram: String(it?.spec?.ram || "").trim(),
    ssd: String(it?.spec?.storage || "").trim(),
    price: typeof web.price === "number" ? web.price : toNumber(web.price) ?? undefined,
    tags,
    highlight: String(web.highlight || "").trim(),
    suitableUse: String(web.suitableUse || "").trim(),
    warrantyInfo: String(web.warrantyInfo || "").trim(),
    deliveryInfo: String(web.deliveryInfo || "").trim(),
    note: String(web.note || it?.note || it?.modelSpec || "").trim(),
    photos,
  };
}

function syncWebInventoryFromStock() {
  backupInventoryOnce();
  const stockList = getStock();
  const stockIds = new Set(stockList.map((s) => String(s?.id || "").trim()).filter(Boolean));
  const fromStock = stockList.map(stockToInventoryItem).filter(Boolean);
  const currentInv = getInventory();
  // 保留「僅在 inventory、不在庫存」的項目（例如上架管理新增的 WEB-xxx），避免被同步洗掉
  const inventoryOnly = currentInv.filter((it) => it?.id && !stockIds.has(String(it.id)));
  const merged = [...fromStock, ...inventoryOnly];
  saveInventory(merged);
}

function ensureUnifiedStockInitialized() {
  // 若已存在就不動
  const existing = safeJsonParse(localStorage.getItem(STORAGE_KEYS.stock), null);
  if (Array.isArray(existing)) return;

  // 先以「電腦/顯卡」舊資料做一次整併（同一個庫存）
  const out = [];
  try {
    const pcs = getComputers();
    for (const pc of pcs) {
      const it = {
        id: pc.id || makeId("stk"),
        stockNo: pc.machineNo || makeId("DK"),
        kind: "電腦",
        brand: "",
        modelSpec: [pc.cpu, pc.gpu, pc.ram, pc.storage].filter(Boolean).join(" / "),
        type: pc.type || "",
        status: pc.status || "在庫",
        listedAt: pc.listedAt || "",
        soldAt: pc.soldAt || "",
        soldPrice: typeof pc.soldPrice === "number" ? pc.soldPrice : null,
        costBase: Number(pc.costBase || 0),
        costAddon: Number(pc.costAddon || 0),
        costRefurb: Number(pc.costRefurb || 0),
        suggestedPrice: typeof pc.suggestedPrice === "number" ? pc.suggestedPrice : null,
        minPrice: typeof pc.minPrice === "number" ? pc.minPrice : null,
        source: pc.source || "",
        customer: pc.customer || "",
        note: pc.note || "",
        web: {
          publish: (pc.status || "在庫") !== "已售出",
          name: "", // 下面補預設
          category: guessWebCategory(pc),
          stockStatus: statusToWebStockStatus(pc.status || "在庫"),
          price: typeof pc.suggestedPrice === "number" ? pc.suggestedPrice : null,
          tags: [],
          note: "",
          photos: [],
        },
        spec: {
          cpu: pc.cpu || "",
          ram: pc.ram || "",
          gpu: pc.gpu || "",
          motherboard: pc.motherboard || "",
          storage: pc.storage || "",
          psu: pc.psu || "",
          case: pc.case || "",
          peripherals: "",
        },
      };
      it.web.name = buildDefaultWebNameFromStock(it);
      out.push(it);
    }
  } catch {}

  try {
    const gs = getGpus();
    for (const g of gs) {
      const it = {
        id: g.id || makeId("stk"),
        stockNo: g.gpuNo || makeId("GPU"),
        kind: "顯卡",
        brand: g.brand || "",
        modelSpec: g.model || "",
        type: "",
        status: g.status === "已售出" ? "已售出" : "在庫",
        listedAt: g.listedAt || "",
        soldAt: g.soldAt || "",
        soldPrice: typeof g.soldPrice === "number" ? g.soldPrice : null,
        costBase: Number(g.cost || 0),
        costAddon: 0,
        costRefurb: 0,
        suggestedPrice: typeof g.suggestedPrice === "number" ? g.suggestedPrice : null,
        minPrice: typeof g.minPrice === "number" ? g.minPrice : null,
        source: g.source || "",
        customer: g.customer || "",
        note: g.note || "",
        web: {
          publish: g.status !== "已售出",
          name: "", // 下面補預設
          category: "遊戲",
          stockStatus: statusToWebStockStatus(g.status === "已售出" ? "已售出" : "在庫"),
          price: typeof g.suggestedPrice === "number" ? g.suggestedPrice : null,
          tags: [],
          note: "",
          photos: [],
        },
        spec: {
          cpu: "",
          ram: "",
          gpu: g.model || "",
          motherboard: "",
          storage: "",
          psu: "",
          case: "",
          peripherals: g.brand ? `廠牌：${g.brand}` : "",
        },
      };
      it.web.name = buildDefaultWebNameFromStock(it);
      out.push(it);
    }
  } catch {}

  // 若舊資料都沒有，就放預設示範
  if (out.length === 0) {
    saveStock([...DEFAULT_STOCK]);
    saveStockKinds([...DEFAULT_STOCK_KINDS]);
    saveStockSchema([...DEFAULT_STOCK_SCHEMA]);
    return;
  }

  saveStock(out);
  const kindsExisting = safeJsonParse(localStorage.getItem(STORAGE_KEYS.stockKinds), null);
  if (!Array.isArray(kindsExisting)) saveStockKinds([...DEFAULT_STOCK_KINDS]);
  // 如果使用者之前沒有 schema，就存一份預設（可自行改）
  const schemaExisting = safeJsonParse(localStorage.getItem(STORAGE_KEYS.stockSchema), null);
  if (!Array.isArray(schemaExisting)) saveStockSchema([...DEFAULT_STOCK_SCHEMA]);
}

function nextNumber(prefix, existingCodes) {
  // existingCodes: ["DK-001", ...] or ["GPU-001", ...]
  let max = 0;
  for (const code of existingCodes || []) {
    const m = String(code || "").match(/(\d+)\s*$/);
    if (!m) continue;
    const n = Number(m[1]);
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  const next = max + 1;
  const num = String(next).padStart(3, "0");
  return `${prefix}-${num}`;
}

function exportAllData() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    config: getConfig(),
    inventory: getInventory(),
    computers: getComputers(),
    gpus: getGpus(),
    misc: getMisc(),
    stockKinds: getStockKinds(),
    stockSchema: getStockSchema(),
    stock: getStock(),
  };
  return JSON.stringify(payload, null, 2);
}

function importAllData(jsonText) {
  const data = safeJsonParse(jsonText, null);
  if (!data || typeof data !== "object") throw new Error("invalid json");
  if (data.config) saveConfig(deepMerge(DEFAULT_CONFIG, data.config));
  if (Array.isArray(data.inventory)) saveInventory(data.inventory);
  if (Array.isArray(data.computers)) saveComputers(data.computers);
  if (Array.isArray(data.gpus)) saveGpus(data.gpus);
  if (Array.isArray(data.misc)) saveMisc(data.misc);
  if (Array.isArray(data.stockKinds)) saveStockKinds(data.stockKinds);
  if (Array.isArray(data.stockSchema)) saveStockSchema(data.stockSchema);
  if (Array.isArray(data.stock)) saveStock(data.stock);
}

function makeId(prefix = "item") {
  return `${prefix}-${Math.random().toString(16).slice(2)}-${Date.now().toString(16)}`;
}

function normalizeText(s) {
  return String(s ?? "").trim().toLowerCase();
}

function stockBadgeClass(stockStatus) {
  if (stockStatus === "現貨") return "ok";
  if (stockStatus === "低庫存") return "warn";
  if (stockStatus === "缺貨") return "danger";
  return "";
}

function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function applyConfigToHomePage() {
  const cfg = getConfig();

  const yearEl = document.getElementById("copyrightYear");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  const heroTitle = document.getElementById("heroTitle");
  if (heroTitle) heroTitle.textContent = cfg.siteTitle;
  const isHomePage = document.body.classList.contains("home-page");
  if (isHomePage && !document.title.trim()) document.title = DEFAULT_CONFIG.siteTitle;

  // 更新分享用 meta（LINE / FB 預覽用）：og:title / og:description / og:image
  try {
    const fe = cfg.frontend || {};
    const ogTitle = fe.ogTitle || cfg.siteTitle || DEFAULT_CONFIG.siteTitle;
    const ogDescription = fe.ogDescription || fe.heroSub || cfg.brand.subtitle || "";
    const ogImage =
      fe.ogImageUrl && fe.ogImageUrl.trim()
        ? fe.ogImageUrl.trim()
        : (cfg.shop && cfg.shop.photoUrl && cfg.shop.photoUrl.trim()) || "";
    const ogTitleMeta = document.querySelector('meta[property="og:title"]');
    if (ogTitleMeta && isHomePage && !ogTitleMeta.content.trim()) ogTitleMeta.setAttribute("content", DEFAULT_CONFIG.frontend.ogTitle);
    const ogDescMeta = document.querySelector('meta[property="og:description"]');
    if (ogDescMeta && isHomePage && !ogDescMeta.content.trim()) ogDescMeta.setAttribute("content", DEFAULT_CONFIG.frontend.ogDescription);
    const ogImgMeta = document.querySelector('meta[property="og:image"]');
    if (ogImgMeta && ogImage && (!isHomePage || !ogImgMeta.content.trim())) ogImgMeta.setAttribute("content", ogImage);
  } catch (e) {
    // 安全失敗：若 meta 標籤不存在就略過，不中斷其他設定
  }

  const fe = cfg.frontend || {};
  const brandLogoUrl = (fe.brandLogo || "").trim();
  const brandLogoImg = document.getElementById("brandLogoImg");
  if (brandLogoImg) {
    if (brandLogoUrl) {
      brandLogoImg.src = brandLogoUrl;
      brandLogoImg.alt = cfg.brand.title || "";
      brandLogoImg.hidden = false;
    } else {
      brandLogoImg.removeAttribute("src");
      brandLogoImg.alt = "";
      brandLogoImg.hidden = true;
    }
  }
  const brandMark = document.getElementById("brandMark");
  if (brandMark) {
    brandMark.textContent = cfg.brand.mark;
    brandMark.hidden = !!brandLogoUrl;
  }
  const brandTitle = document.getElementById("brandTitle");
  if (brandTitle) brandTitle.textContent = "DK電競電腦";
  const brandSubtitle = document.getElementById("brandSubtitle");
  if (brandSubtitle) brandSubtitle.textContent = cfg.brand.subtitle;

  const heroTagline = document.getElementById("heroTagline");
  if (heroTagline) heroTagline.textContent = fe.heroTagline ?? cfg.brand.title;
  const heroSub = document.getElementById("heroSub");
  if (heroSub) heroSub.textContent = fe.heroSub ?? cfg.brand.subtitle;
  const heroBtn1 = document.getElementById("heroBtn1");
  if (heroBtn1) heroBtn1.textContent = fe.heroBtn1 ?? "🔥 我要買整機";
  const heroBtn2 = document.getElementById("heroBtn2");
  if (heroBtn2) heroBtn2.textContent = fe.heroBtn2 ?? "🧠 不知道怎麼選（需求表單）";
  const heroBtn3 = document.getElementById("heroBtn3");
  if (heroBtn3) heroBtn3.textContent = fe.heroBtn3 ?? "🔧 電腦有問題要維修";
  const trustTitle = document.getElementById("trustTitle");
  if (trustTitle) trustTitle.textContent = fe.trustTitle ?? "所有整機皆";
  const trustList = document.getElementById("trustList");
  if (trustList && Array.isArray(fe.trustItems) && fe.trustItems.length > 0) {
    trustList.innerHTML = fe.trustItems.map((t) => `<li>${escapeHtml(t)}</li>`).join("");
  }
  const trustNote = document.getElementById("trustNote");
  if (trustNote) trustNote.textContent = fe.trustNote ?? "";
  const contactTitle = document.getElementById("contactTitle");
  if (contactTitle) contactTitle.textContent = fe.contactTitle ?? "聯絡我們";
  const contactSub = document.getElementById("contactSub");
  if (contactSub) contactSub.textContent = fe.contactSub ?? "";
  const machinePageTitle = document.getElementById("machinePageTitle");
  if (machinePageTitle) machinePageTitle.textContent = fe.machinePageTitle ?? "整機販售";
  const machinePageSub = document.getElementById("machinePageSub");
  if (machinePageSub) machinePageSub.textContent = fe.machinePageSub ?? "";
  const catPrices = fe.catPrices || (typeof DK !== "undefined" && DK.DEFAULT_CONFIG?.frontend?.catPrices) || {};
  const catTitles = fe.catTitles || (typeof DK !== "undefined" && DK.DEFAULT_CONFIG?.frontend?.catTitles) || {};
  const catTitleDefaults = {
    office: "文書／上網／學生",
    "game-entry": "遊戲入門",
    "game-mid": "遊戲中階（主力）",
    work: "工作／效能取向",
    peripherals: "電腦周邊",
  };
  const catPriceDefaults = { office: "NT$ 3,000–6,000", "game-entry": "NT$ 7,000–12,000", "game-mid": "NT$ 13,000–20,000", work: "NT$ 18,000+", peripherals: "價格依品項" };
  document.querySelectorAll(".cat-card[data-cat]").forEach((card) => {
    const cat = card.dataset.cat;
    if (cat === "all") return;
    const titleEl = card.querySelector(".cat-card-title");
    if (titleEl) titleEl.textContent = (catTitles[cat] || catTitleDefaults[cat] || "").trim() || catTitleDefaults[cat];
    const priceEl = card.querySelector(".cat-card-price");
    if (priceEl) priceEl.textContent = (catPrices[cat] || catPriceDefaults[cat] || "").trim() || catPriceDefaults[cat];
  });

  const shopName = document.getElementById("shopName");
  if (shopName) shopName.textContent = cfg.shop.name;

  const shopAddressLink = document.getElementById("shopAddressLink");
  if (shopAddressLink) {
    shopAddressLink.textContent = cfg.shop.address;
    shopAddressLink.href = cfg.shop.mapUrl || "#";
  }

  const shopPhoneLink = document.getElementById("shopPhoneLink");
  const shopCallBtn = document.getElementById("shopCallBtn");
  const shopCallBtn2 = document.getElementById("shopCallBtn2");
  const phoneHref = cfg.shop.phone ? `tel:+886${cfg.shop.phone.replaceAll(" ", "").replace(/^0/, "")}` : "#";
  if (shopPhoneLink) {
    shopPhoneLink.textContent = cfg.shop.phone;
    shopPhoneLink.href = phoneHref;
  }
  if (shopCallBtn) shopCallBtn.href = phoneHref;
  if (shopCallBtn2) shopCallBtn2.href = phoneHref;

  const shopMapBtn = document.getElementById("shopMapBtn");
  if (shopMapBtn) shopMapBtn.href = cfg.shop.mapUrl || "#";

  const shopMapBtn2 = document.getElementById("shopMapBtn2");
  if (shopMapBtn2) shopMapBtn2.href = cfg.shop.mapUrl || "#";

  const shopPhoto = document.getElementById("shopPhoto");
  if (shopPhoto) {
    const url = String(cfg.shop.photoUrl || "").trim();
    if (url) {
      shopPhoto.src = url;
      shopPhoto.hidden = false;
      shopPhoto.addEventListener(
        "error",
        () => {
          shopPhoto.hidden = true;
        },
        { once: true },
      );
    } else {
      shopPhoto.hidden = true;
    }
  }

  const lineCtaText = cfg.line.lineCtaText || "加 LINE 快速配單／看現貨";
  const lineButtons = [
    document.getElementById("lineMainBtn"),
    document.getElementById("lineStickyBtn"),
    document.getElementById("navLineBtn"),
    document.getElementById("lineCtaBlockBtn"),
  ].filter(Boolean);

  for (const btn of lineButtons) {
    btn.href = cfg.line.url || "#";
    btn.target = "_blank";
    btn.rel = "noreferrer";
    if (btn.id !== "heroBtn3" && btn.textContent) btn.textContent = lineCtaText;
    if (!cfg.line.url) {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        alert("尚未設定 LINE 連結。請到管理員後台填入 LINE URL。");
      });
    }
  }

  const footerLineSentence = document.getElementById("footerLineSentence");
  if (footerLineSentence) footerLineSentence.textContent = cfg.line.footerLineSentence || "";
  const footerLineSentenceFooter = document.getElementById("footerLineSentenceFooter");
  if (footerLineSentenceFooter) footerLineSentenceFooter.textContent = cfg.line.footerLineSentence || "";

  // 首頁視覺效果（僅外觀；缺欄位用預設，不影響其他設定）
  try {
    applyHomeStyleToPage(cfg.frontend && cfg.frontend.homeStyle);
  } catch (_) {}
}

/** 正規化 frontend.homeStyle；缺欄位時安全預設，不寫回 storage */
function getDefaultHomeStyle() {
  const def = (DEFAULT_CONFIG.frontend && DEFAULT_CONFIG.frontend.homeStyle) || {};
  return {
    heroContentPosition: def.heroContentPosition || "left",
    heroOverlayStrength: Number.isFinite(Number(def.heroOverlayStrength)) ? Number(def.heroOverlayStrength) : 70,
    heroAccentGlow: def.heroAccentGlow !== false,
    sectionReveal: def.sectionReveal !== false,
    mouseGlow: def.mouseGlow !== false,
    cardTilt: def.cardTilt === true,
  };
}

function normalizeHomeStyle(raw) {
  const base = getDefaultHomeStyle();
  const src = raw && typeof raw === "object" ? raw : {};
  const pos = String(src.heroContentPosition || base.heroContentPosition || "left").toLowerCase();
  const position = pos === "center" || pos === "right" || pos === "left" ? pos : "left";
  let strength = Number(src.heroOverlayStrength);
  if (!Number.isFinite(strength)) strength = base.heroOverlayStrength;
  if (strength < 40) strength = 40;
  if (strength > 90) strength = 90;
  return {
    heroContentPosition: position,
    heroOverlayStrength: Math.round(strength),
    heroAccentGlow: src.heroAccentGlow == null ? base.heroAccentGlow : !!src.heroAccentGlow,
    sectionReveal: src.sectionReveal == null ? base.sectionReveal : !!src.sectionReveal,
    mouseGlow: src.mouseGlow == null ? base.mouseGlow : !!src.mouseGlow,
    cardTilt: src.cardTilt == null ? base.cardTilt : !!src.cardTilt,
  };
}

function applyHomeStyleToPage(rawStyle) {
  if (typeof document === "undefined" || !document.body) return normalizeHomeStyle(rawStyle);
  if (!document.body.classList.contains("home-page")) return normalizeHomeStyle(rawStyle);
  const hs = normalizeHomeStyle(rawStyle);
  document.body.dataset.dkHeroPos = hs.heroContentPosition;
  document.body.dataset.dkHeroOverlay = String(hs.heroOverlayStrength);
  document.body.dataset.dkHeroGlow = hs.heroAccentGlow ? "1" : "0";
  document.body.dataset.dkSectionReveal = hs.sectionReveal ? "1" : "0";
  document.body.dataset.dkMouseGlow = hs.mouseGlow ? "1" : "0";
  document.body.dataset.dkCardTilt = hs.cardTilt ? "1" : "0";
  document.body.style.setProperty("--dk-hero-overlay-strength", String(hs.heroOverlayStrength));
  document.body.classList.toggle("dk-reveal-off", !hs.sectionReveal);
  document.body.classList.toggle("dk-mouse-glow-off", !hs.mouseGlow);
  document.body.classList.toggle("dk-card-tilt-on", !!hs.cardTilt);
  document.body.classList.toggle("dk-hero-glow-off", !hs.heroAccentGlow);
  return hs;
}

async function tryCopy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

const LINE_MODAL_QR_SRC = "./assets/line-qr.png";

function isMobileLineDevice() {
  const ua = String(navigator.userAgent || "");
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function isLineContactUrl(value) {
  const raw = String(value || "").trim();
  if (!raw || raw === "#") return false;
  if (/^line:/i.test(raw)) return true;
  try {
    const host = new URL(raw, window.location.href).hostname.toLowerCase();
    return host === "lin.ee" || host === "line.me" || host === "page.line.me" || host.endsWith(".line.me");
  } catch (_) {
    return false;
  }
}

function ensureLineContactModal() {
  let modal = document.getElementById("dkLineContactModal");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.id = "dkLineContactModal";
  modal.className = "dk-line-modal";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="dk-line-modal__backdrop" data-line-modal-close></div>
    <section class="dk-line-modal__panel" role="dialog" aria-modal="true" aria-labelledby="dkLineModalTitle" aria-describedby="dkLineModalDesc">
      <button class="dk-line-modal__close" type="button" aria-label="關閉 LINE 聯絡視窗" data-line-modal-close>×</button>
      <div class="dk-line-modal__brand" aria-hidden="true">LINE</div>
      <h2 id="dkLineModalTitle">加入 DK 官方 LINE</h2>
      <p id="dkLineModalDesc">請用手機 LINE 掃描 QR Code，或複製官方帳號搜尋加入。</p>
      <img class="dk-line-modal__qr" src="${LINE_MODAL_QR_SRC}" alt="DK 官方 LINE QR Code" width="224" height="224" />
      <div class="dk-line-modal__id-row">
        <span>官方帳號</span>
        <strong id="dkLineModalId">@315PEPPL</strong>
      </div>
      <div class="dk-line-modal__actions">
        <button class="btn btn-primary" type="button" id="dkLineCopyIdBtn">複製 LINE ID</button>
        <a class="btn btn-ghost" href="line://ti/p/%40315PEPPL" id="dkLineDesktopBtn">嘗試開啟電腦版 LINE</a>
      </div>
      <p class="dk-line-modal__hint" id="dkLineModalStatus" aria-live="polite">若電腦沒有安裝 LINE，請直接用手機掃描上方 QR Code。</p>
    </section>`;
  document.body.appendChild(modal);

  const close = () => {
    modal.hidden = true;
    document.body.classList.remove("dk-line-modal-open");
  };
  modal.querySelectorAll("[data-line-modal-close]").forEach((el) => el.addEventListener("click", close));
  modal.querySelector("#dkLineCopyIdBtn")?.addEventListener("click", async () => {
    const lineId = modal.querySelector("#dkLineModalId")?.textContent || "@315PEPPL";
    const ok = await tryCopy(lineId);
    const status = modal.querySelector("#dkLineModalStatus");
    if (status) status.textContent = ok ? `已複製 ${lineId}` : `請手動複製 ${lineId}`;
  });
  modal.querySelector("#dkLineDesktopBtn")?.addEventListener("click", () => {
    const status = modal.querySelector("#dkLineModalStatus");
    if (status) status.textContent = "已嘗試開啟電腦版 LINE；若沒有反應，請使用 QR Code。";
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !modal.hidden) close();
  });
  return modal;
}

function showLineContactModal() {
  const cfg = getConfig();
  const modal = ensureLineContactModal();
  const lineId = String(cfg?.line?.lineId || "@315PEPPL").trim() || "@315PEPPL";
  const idEl = modal.querySelector("#dkLineModalId");
  const desktopBtn = modal.querySelector("#dkLineDesktopBtn");
  const status = modal.querySelector("#dkLineModalStatus");
  if (idEl) idEl.textContent = lineId;
  if (desktopBtn) desktopBtn.setAttribute("href", `line://ti/p/${encodeURIComponent(lineId)}`);
  if (status) status.textContent = "若電腦沒有安裝 LINE，請直接用手機掃描上方 QR Code。";
  modal.hidden = false;
  document.body.classList.add("dk-line-modal-open");
  modal.querySelector(".dk-line-modal__close")?.focus();
}

function openLineContact(url) {
  const targetUrl = String(url || getConfig()?.line?.url || DEFAULT_CONFIG.line.url || "").trim();
  if (!targetUrl) {
    alert("尚未設定 LINE 連結。請到管理員後台填入 LINE URL。");
    return false;
  }
  if (isMobileLineDevice()) {
    window.open(targetUrl, "_blank", "noreferrer");
    return true;
  }
  showLineContactModal();
  return true;
}

document.addEventListener("click", (e) => {
  if (e.defaultPrevented || isMobileLineDevice()) return;
  const target = e.target && e.target.closest ? e.target.closest("a[href]") : null;
  if (target?.id === "dkLineDesktopBtn") return;
  if (target?.classList?.contains("featured-line-btn")) return;
  if (!target || !isLineContactUrl(target.getAttribute("href") || target.href)) return;
  e.preventDefault();
  showLineContactModal();
});

function buildOrderMessage(item) {
  const cfg = getConfig();
  const tpl = cfg.line.orderMessageTemplate || "你好，我想詢問：{name}";
  return tpl.replaceAll("{name}", String(item?.name ?? ""));
}

async function openLineOrder(item) {
  const cfg = getConfig();
  const msg = buildOrderMessage(item);

  if (cfg.line.url) {
    // 先嘗試複製訊息，使用者貼到 LINE 更快
    tryCopy(msg);
    openLineContact(cfg.line.url);
    return;
  }

  const ok = await tryCopy(msg);
  alert(ok ? "已複製詢問訊息（可貼到 LINE）。\n\n請到管理員後台設定 LINE 連結。" : "請到管理員後台設定 LINE 連結。");
}

const ADMIN_ROLE_LABEL = { admin: "管理員", staff: "員工" };
const STAFF_ALLOWED_PERMS = {
  inv: true,
  items: true,
  restock: true,
  editItem: true,
  orders: true,
  customers: true,
  quoteImage: true,
  attendance: true,
};
const ADMIN_ONLY_PERMS = {
  accounts: true,
  frontend: true,
  publish: true,
  vendors: true,
  purchase: true,
  ap: true,
  settings: true,
  sync: true,
  deleteItem: true,
  deleteOrder: true,
  deleteCustomer: true,
  deleteExpense: true,
  ledger: true,
  expenses: true,
  reports: true,
  viewCost: true,
};

function omitLegacyPassword(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
  if (!Object.prototype.hasOwnProperty.call(obj, "password")) return obj;
  const next = { ...obj };
  delete next.password;
  return next;
}

function mergeAdminUsers(cloudUsers, localUsers) {
  const a = Array.isArray(cloudUsers) ? cloudUsers : [];
  const b = Array.isArray(localUsers) ? localUsers : [];
  if (!a.length) return b.map(omitLegacyPassword);
  if (!b.length) return a.map(omitLegacyPassword);
  const byId = new Map();
  function ingest(list) {
    list.forEach((u) => {
      if (!u || typeof u !== "object") return;
      const id = String(u.id || "").trim();
      if (!id) return;
      const next = omitLegacyPassword(u);
      const prev = byId.get(id);
      if (!prev) {
        byId.set(id, next);
        return;
      }
      const ta = Date.parse(prev.updatedAt || prev.createdAt || 0) || 0;
      const tb = Date.parse(next.updatedAt || next.createdAt || 0) || 0;
      byId.set(id, tb >= ta ? next : prev);
    });
  }
  ingest(a);
  ingest(b);
  return Array.from(byId.values());
}

function mergeAdminConfig(cloudAdmin, localAdmin) {
  const cloud = cloudAdmin && typeof cloudAdmin === "object" ? cloudAdmin : {};
  const local = localAdmin && typeof localAdmin === "object" ? localAdmin : {};
  const merged = omitLegacyPassword({ ...cloud, ...local });
  const cloudUsers = Array.isArray(cloud.users) ? cloud.users : [];
  const localUsers = Array.isArray(local.users) ? local.users : [];
  if (cloudUsers.length || localUsers.length) {
    merged.users = mergeAdminUsers(cloudUsers, localUsers);
  }
  const lu = local.username;
  if (lu != null && String(lu).trim() !== "") merged.username = lu;
  return merged;
}

function normalizeAdminUser(u) {
  if (!u || typeof u !== "object") return null;
  const id = String(u.id || "").trim();
  const username = String(u.username || "").trim();
  if (!id || !username) return null;
  return {
    id,
    username,
    displayName: String(u.displayName || username).trim() || username,
    role: u.role === "staff" ? "staff" : "admin",
    enabled: u.enabled !== false,
    createdAt: u.createdAt || null,
    updatedAt: u.updatedAt || null,
  };
}

function legacyAdminUserFromConfig(admin) {
  const username = String((admin && admin.username) || "").trim();
  if (!username) return null;
  return {
    id: "user-legacy-admin",
    username,
    displayName: "管理員",
    role: "admin",
    enabled: true,
    createdAt: null,
    updatedAt: null,
  };
}

function getAdminUsers() {
  const cfg = getConfig();
  const admin = (cfg && cfg.admin) || {};
  const raw = Array.isArray(admin.users) ? admin.users : [];
  const users = raw.map(normalizeAdminUser).filter(Boolean);
  if (users.length) return users;
  const legacy = legacyAdminUserFromConfig(admin);
  return legacy ? [legacy] : [];
}

function findAdminUserByCredentials(username, password) {
  // Stage 6-2：保留函式供 rollback 編譯，但 config 不再保存明文密碼；legacy password login 不再保證可用。
  const u = String(username || "").trim();
  const p = String(password ?? "");
  if (!u || p === "") return null;
  const users = getAdminUsers();
  const found = users.find((x) => x.username === u && String(x.password ?? "") === p);
  if (found) return found;
  const cfg = getConfig();
  const admin = (cfg && cfg.admin) || {};
  const lu = String(admin.username || "").trim();
  const lp = String(admin.password ?? "");
  if (lu && lp && u === lu && p === lp) return legacyAdminUserFromConfig(admin);
  return null;
}

function hasEnabledAdminAccount() {
  return getAdminUsers().some((u) => u.role === "admin" && u.enabled !== false && String(u.password ?? "") !== "");
}

function ensureAdminUsersPersisted() {
  const cfg = getConfig();
  const admin = (cfg && cfg.admin) || {};
  if (Array.isArray(admin.users) && admin.users.length) return cfg;
  const users = getAdminUsers();
  if (!users.length) return cfg;
  const next = { ...cfg, admin: omitLegacyPassword({ ...admin, users }) };
  saveConfig(next);
  return next;
}

function saveAdminUsers(nextUsers, opts) {
  const cfg = getConfig();
  const admin = (cfg && cfg.admin) || {};
  const list = (Array.isArray(nextUsers) ? nextUsers : []).map(normalizeAdminUser).filter(Boolean);
  const nextAdmin = omitLegacyPassword({ ...admin, users: list });
  const primary =
    list.find((u) => u.id === "user-legacy-admin") ||
    list.find((u) => u.role === "admin" && u.enabled);
  if (primary) {
    nextAdmin.username = primary.username;
  }
  const next = { ...cfg, admin: nextAdmin };
  saveConfig(next, opts);
  return next;
}

function getAdminSession() {
  const raw = safeJsonParse(localStorage.getItem(STORAGE_KEYS.adminSession), null);
  if (!raw || typeof raw !== "object") return null;
  const userId = String(raw.userId || "").trim();
  const username = String(raw.username || "").trim();
  const role = raw.role === "staff" ? "staff" : raw.role === "admin" ? "admin" : "";
  const loginAt = String(raw.loginAt || "").trim();
  if (!userId || !username || !role || !loginAt) return null;
  return {
    userId,
    username,
    displayName: String(raw.displayName || raw.username || ""),
    role,
    loginAt,
  };
}

function setAdminSession(session) {
  if (!session || typeof session !== "object") {
    localStorage.removeItem(STORAGE_KEYS.adminSession);
    localStorage.removeItem(STORAGE_KEYS.adminAuthed);
    return;
  }
  const payload = {
    userId: String(session.userId || "").trim(),
    username: String(session.username || "").trim(),
    displayName: String(session.displayName || session.username || "").trim(),
    role: session.role === "staff" ? "staff" : session.role === "admin" ? "admin" : "",
    loginAt: String(session.loginAt || "").trim() || new Date().toISOString(),
  };
  if (!payload.userId || !payload.username || !payload.role || !payload.loginAt) {
    localStorage.removeItem(STORAGE_KEYS.adminSession);
    localStorage.removeItem(STORAGE_KEYS.adminAuthed);
    return;
  }
  localStorage.setItem(STORAGE_KEYS.adminSession, JSON.stringify(payload));
  localStorage.setItem(STORAGE_KEYS.adminAuthed, "1");
}

function resolveLiveAdminUser(session) {
  if (!session || !session.userId || !session.username || !session.role || !session.loginAt) return null;
  const users = getAdminUsers();
  let live = users.find((u) => u.id === session.userId);
  if (!live) live = users.find((u) => u.username === session.username);
  if (!live || live.enabled === false) return null;
  if (String(live.password ?? "") === "") return null;
  return live;
}

let __dkCurrentAuthProfile = null;

function isAuthLoginModeSupabase() {
  return AUTH_LOGIN_MODE === "supabase";
}

function getAuthLoginMode() {
  return AUTH_LOGIN_MODE === "legacy" ? "legacy" : "supabase";
}

function isAdminAuthed() {
  if (isAuthLoginModeSupabase()) {
    const p = __dkCurrentAuthProfile;
    return !!(p && p.enabled === true && (p.role === "admin" || p.role === "staff") && p.username);
  }
  return !!resolveLiveAdminUser(getAdminSession());
}

function setAdminAuthed(v) {
  if (isAuthLoginModeSupabase()) {
    if (!v) {
      __dkCurrentAuthProfile = null;
      localStorage.removeItem(STORAGE_KEYS.adminAuthed);
      localStorage.removeItem(STORAGE_KEYS.adminSession);
    }
    return;
  }
  if (v) {
    if (resolveLiveAdminUser(getAdminSession())) {
      localStorage.setItem(STORAGE_KEYS.adminAuthed, "1");
    }
    return;
  }
  localStorage.removeItem(STORAGE_KEYS.adminAuthed);
  localStorage.removeItem(STORAGE_KEYS.adminSession);
}

function getCurrentAdminUser() {
  if (isAuthLoginModeSupabase()) {
    const p = __dkCurrentAuthProfile;
    if (!p || p.enabled !== true || (p.role !== "admin" && p.role !== "staff")) return null;
    const session = getAdminSession();
    return {
      userId: String(p.id || (session && session.userId) || ""),
      username: p.username,
      displayName: p.displayName || p.username,
      role: p.role,
      enabled: true,
      loginAt: (session && session.loginAt) || "",
    };
  }
  const session = getAdminSession();
  const live = resolveLiveAdminUser(session);
  if (!live) return null;
  return {
    userId: live.id,
    username: live.username,
    displayName: live.displayName,
    role: live.role,
    enabled: true,
    loginAt: session.loginAt,
  };
}

function getCurrentRole() {
  const u = getCurrentAdminUser();
  return (u && u.role) || "";
}

function roleLabel(role) {
  return ADMIN_ROLE_LABEL[role] || "未登入";
}

function canPermission(perm) {
  const role = getCurrentRole();
  if (role === "admin") return true;
  if (role !== "staff") return false;
  const key = String(perm || "");
  if (ADMIN_ONLY_PERMS[key]) return false;
  return !!STAFF_ALLOWED_PERMS[key];
}

function requirePermission(perm) {
  if (canPermission(perm)) return true;
  try {
    alert("你沒有此操作權限");
  } catch (_) {}
  return false;
}

function validateAdminSession() {
  if (isAuthLoginModeSupabase()) {
    if (!isAdminAuthed()) return { ok: false, reason: "unauthed" };
    return { ok: true, user: getCurrentAdminUser() };
  }
  const session = getAdminSession();
  const live = resolveLiveAdminUser(session);
  if (!live) {
    if (session || localStorage.getItem(STORAGE_KEYS.adminAuthed) === "1") {
      setAdminAuthed(false);
    }
    return { ok: false, reason: session ? "invalid" : "unauthed" };
  }
  setAdminSession({
    userId: live.id,
    username: live.username,
    displayName: live.displayName,
    role: live.role,
    loginAt: session.loginAt,
  });
  return {
    ok: true,
    user: {
      userId: live.id,
      username: live.username,
      displayName: live.displayName,
      role: live.role,
      enabled: true,
      loginAt: session.loginAt,
    },
  };
}

function clearAdminUiSessionCache() {
  __dkCurrentAuthProfile = null;
  try {
    localStorage.removeItem(STORAGE_KEYS.adminAuthed);
    localStorage.removeItem(STORAGE_KEYS.adminSession);
  } catch (_) {}
}

function clearProjectSupabaseAuthStorage() {
  try {
    localStorage.removeItem(SUPABASE_AUTH_STORAGE_KEY);
  } catch (_) {}
  try {
    if (typeof __dkSupabaseAuthClient !== "undefined") __dkSupabaseAuthClient = null;
    if (typeof __dkSupabaseAuthClientPromise !== "undefined") __dkSupabaseAuthClientPromise = null;
  } catch (_) {}
}

async function signOutSupabaseAuthKeepGoing(client) {
  let apiOk = false;
  try {
    if (client && client.auth && typeof client.auth.signOut === "function") {
      const result = await client.auth.signOut({ scope: "local" });
      apiOk = !(result && result.error);
    }
  } catch (_) {
    apiOk = false;
  }
  if (!apiOk) {
    try {
      if (client && client.auth && typeof client.auth.stopAutoRefresh === "function") {
        client.auth.stopAutoRefresh();
      }
    } catch (_) {}
    clearProjectSupabaseAuthStorage();
  }
  return apiOk;
}

function applyVerifiedAuthProfile(userId, profile, loginAt) {
  __dkCurrentAuthProfile = {
    id: String(userId || ""),
    username: profile.username,
    displayName: profile.displayName || profile.username,
    role: profile.role,
    enabled: true,
  };
  setAdminSession({
    userId: String(userId || ""),
    username: profile.username,
    displayName: profile.displayName || profile.username,
    role: profile.role,
    loginAt: loginAt || new Date().toISOString(),
  });
}

async function validateSupabaseAdminSession() {
  if (!isAuthLoginModeSupabase()) return validateAdminSession();
  try {
    const client = await getSupabaseAuthClient();
    if (!client || !client.auth) {
      __dkCurrentAuthProfile = null;
      return { ok: false, reason: "network" };
    }
    const sessionResult = await client.auth.getSession();
    if (sessionResult && sessionResult.error) {
      __dkCurrentAuthProfile = null;
      return { ok: false, reason: "network" };
    }
    const session = sessionResult && sessionResult.data && sessionResult.data.session;
    const sessionUser = session && session.user;
    if (!sessionUser || !sessionUser.id) {
      clearAdminUiSessionCache();
      return { ok: false, reason: "unauthed" };
    }
    let user = sessionUser;
    if (typeof client.auth.getUser === "function") {
      const userResult = await client.auth.getUser();
      if (userResult && userResult.error) {
        const status = Number((userResult.error && userResult.error.status) || 0);
        const msg = String((userResult.error && userResult.error.message) || "").toLowerCase();
        const invalid = status === 401 || status === 403 || /invalid|expired|not authenticated|user from sub claim/.test(msg);
        if (invalid) {
          await signOutSupabaseAuthKeepGoing(client);
          clearAdminUiSessionCache();
          return { ok: false, reason: "unauthed" };
        }
        __dkCurrentAuthProfile = null;
        return { ok: false, reason: "network" };
      }
      user = (userResult && userResult.data && userResult.data.user) || null;
      if (!user || !user.id) {
        await signOutSupabaseAuthKeepGoing(client);
        clearAdminUiSessionCache();
        return { ok: false, reason: "unauthed" };
      }
    }
    const fetched = await fetchOwnAuthProfile(client, user.id);
    if (fetched.errorCode === "network") {
      __dkCurrentAuthProfile = null;
      return { ok: false, reason: "network" };
    }
    const row = fetched.row;
    if (!row) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, reason: "profile_missing" };
    }
    if (String(row.id || "") !== String(user.id)) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, reason: "username_mismatch" };
    }
    const profile = sanitizeAuthProfileRow(row);
    if (!profile || (profile.role !== "admin" && profile.role !== "staff")) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, reason: "role_invalid" };
    }
    if (profile.enabled !== true) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, reason: "profile_disabled" };
    }
    const mapped = adminUsernameToAuthEmail(profile.username);
    const email = String(user.email || "").trim().toLowerCase();
    if (!mapped || mapped !== email) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, reason: "username_mismatch" };
    }
    const prev = getAdminSession();
    const loginAt = prev && prev.userId === String(user.id) && prev.loginAt ? prev.loginAt : new Date().toISOString();
    applyVerifiedAuthProfile(user.id, profile, loginAt);
    return { ok: true, reason: "ok", user: getCurrentAdminUser() };
  } catch (_) {
    __dkCurrentAuthProfile = null;
    return { ok: false, reason: "network" };
  }
}

async function signInSupabaseAdmin(username, password) {
  try {
    const email = adminUsernameToAuthEmail(username);
    if (!email || String(password ?? "") === "") return { ok: false, code: "auth_failed" };
    const client = await getSupabaseAuthClient();
    if (!client || !client.auth || typeof client.auth.signInWithPassword !== "function") {
      return { ok: false, code: "network" };
    }
    const signed = await client.auth.signInWithPassword({ email: email, password: String(password) });
    if (signed && signed.error) {
      return { ok: false, code: classifySupabaseAuthSignInError(signed.error) };
    }
    const user = signed && signed.data && signed.data.user;
    if (!user || !user.id) return { ok: false, code: "auth_failed" };
    const fetched = await fetchOwnAuthProfile(client, user.id);
    if (fetched.errorCode === "network") {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, code: "network" };
    }
    const row = fetched.row;
    if (!row) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, code: "profile_missing" };
    }
    if (String(row.id || "") !== String(user.id)) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, code: "username_mismatch" };
    }
    const profile = sanitizeAuthProfileRow(row);
    if (!profile || (profile.role !== "admin" && profile.role !== "staff")) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, code: "role_invalid" };
    }
    if (String(profile.username || "").trim().toLowerCase() !== String(username || "").trim().toLowerCase()) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, code: "username_mismatch" };
    }
    if (profile.enabled !== true) {
      await signOutSupabaseAuthKeepGoing(client);
      clearAdminUiSessionCache();
      return { ok: false, code: "profile_disabled" };
    }
    applyVerifiedAuthProfile(user.id, profile, new Date().toISOString());
    return { ok: true, code: "ok", profile: profile };
  } catch (_) {
    return { ok: false, code: "network" };
  }
}

async function signOutSupabaseAdmin() {
  const client = await getSupabaseAuthClient().catch(function () { return null; });
  const apiOk = await signOutSupabaseAuthKeepGoing(client);
  clearAdminUiSessionCache();
  return { ok: true, apiOk: apiOk };
}

function loadAuditLogs() {
  const raw = safeJsonParse(localStorage.getItem(V2_STORAGE_KEYS.auditLogs), []);
  return Array.isArray(raw) ? raw : [];
}

function saveAuditLogs(list) {
  const next = Array.isArray(list) ? list.slice(0, 400) : [];
  localStorage.setItem(V2_STORAGE_KEYS.auditLogs, JSON.stringify(next));
  bumpV2LocalWriteGen();
}

function appendAuditLog(entry) {
  try {
    const user = getCurrentAdminUser() || {};
    const row = {
      id: "aud-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      userId: String(user.userId || ""),
      displayName: String(user.displayName || ""),
      action: String((entry && entry.action) || ""),
      targetId: String((entry && entry.targetId) || ""),
      timestamp: new Date().toISOString(),
    };
    const list = loadAuditLogs();
    list.unshift(row);
    saveAuditLogs(list);
    if (typeof stage7InsertAudit === "function" && !window._suppressV2Sync) {
      stage7InsertAudit(row).catch(function () {});
    }
    return row;
  } catch (_) {
    return null;
  }
}

// ===== 廠商報價＋採購叫貨單雲端同步 1.0（Stage 5A：user JWT；不再用 anon 讀寫這兩張表）=====
const SUPABASE_VENDOR_QUOTES_TABLE = "vendor_quotes";
const SUPABASE_PURCHASE_ORDERS_TABLE = "purchase_orders";
const VP_STORAGE_KEYS = {
  vendorQuotes: "dk_vendor_quotes_v1",
  purchaseOrders: "dk_purchase_orders_v1",
  vendorQuotesMeta: "dk_vendor_quotes_sync_meta_v1",
  purchaseOrdersMeta: "dk_purchase_orders_sync_meta_v1",
};

/** @type {{ applyingCloud: boolean, vendorPull: boolean, purchasePull: boolean }} */
const __dkVpSyncGuard = { applyingCloud: false, vendorPull: false, purchasePull: false };

function vpNowISO() {
  return new Date().toISOString();
}

function vpParseTs(v) {
  if (v == null || v === "") return 0;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : 0;
}

function vpIsDeleted(rec) {
  const d = rec && (rec.deletedAt != null ? rec.deletedAt : rec.deleted_at);
  return d != null && String(d).trim() !== "";
}

function vpDefaultMeta() {
  return {
    status: "never", // never | not_enabled | syncing | synced | pending_local | failed
    lastSyncAt: null,
    lastError: null,
    localCount: 0,
    cloudCount: 0,
    source: "local",
    conflictWarnings: [],
    cloudEnabled: false,
  };
}

function vpGetMeta(metaKey) {
  const raw = safeJsonParse(localStorage.getItem(metaKey), null);
  return raw && typeof raw === "object" ? { ...vpDefaultMeta(), ...raw } : vpDefaultMeta();
}

function vpSaveMeta(metaKey, patch) {
  const next = { ...vpGetMeta(metaKey), ...(patch || {}) };
  try {
    localStorage.setItem(metaKey, JSON.stringify(next));
  } catch (_) {}
  return next;
}

function vpIsNotEnabledError(status, errText) {
  const t = String(errText || "");
  if (status === 404 || status === 406) return true;
  return /does not exist|Could not find the table|PGRST205|PGRST116|42P01|relation .* does not exist/i.test(t);
}

function vpRestClassifyHttp(status, errText) {
  if (vpIsNotEnabledError(status, errText)) return "not_enabled";
  const t = String(errText || "").toLowerCase();
  if (status === 401) {
    if (/jwt expired|invalid jwt|not authenticated|no authorization|unauthoriz/.test(t) && !/row-level security/.test(t)) {
      return "not_authenticated";
    }
    return "forbidden";
  }
  if (status === 403) return "forbidden";
  if (/row-level security|violates row-level|42501|permission denied|pgrst301/.test(t)) {
    return "forbidden";
  }
  return "error";
}

function vpCloudUserMessage(res) {
  if (!res) return null;
  if (res.notAuthenticated) return "請先登入後台";
  if (res.forbidden || res.permissionDenied) return "你沒有此資料權限";
  return null;
}

/**
 * vendor / purchase 發 REST 前的 UI 防呆。
 * 只讀 Stage 4 已驗證的 runtime profile（__dkCurrentAuthProfile），
 * 不讀 dk_admin_session_v1。真正安全邊界仍是 RLS。
 */
function vpRequireVerifiedAdminCloudAccess() {
  if (!isAuthLoginModeSupabase()) {
    return vpRestDeniedResult({ notAuthenticated: true, error: "請先登入後台" });
  }
  const p = __dkCurrentAuthProfile;
  if (!p || typeof p !== "object") {
    return vpRestDeniedResult({ notAuthenticated: true, error: "請先登入後台" });
  }
  if (p.role === "admin" && p.enabled === true) {
    return { ok: true };
  }
  const denied = vpRestDeniedResult({
    forbidden: true,
    permissionDenied: true,
    error: "你沒有此資料權限",
  });
  denied.code = "permission_denied";
  return denied;
}

/**
 * Stage 7：admin 或 staff（enabled）都可發 REST / RPC。
 * 只讀 __dkCurrentAuthProfile，不讀 dk_admin_session_v1。
 * 真正安全邊界仍是 RLS + SECURITY DEFINER RPC。staff 不得讀成本表。
 */
function requireVerifiedBackofficeCloudAccess() {
  if (!isAuthLoginModeSupabase()) {
    return vpRestDeniedResult({ notAuthenticated: true, error: "請先登入後台" });
  }
  const p = __dkCurrentAuthProfile;
  if (!p || typeof p !== "object") {
    return vpRestDeniedResult({ notAuthenticated: true, error: "請先登入後台" });
  }
  if (p.enabled === true && (p.role === "admin" || p.role === "staff")) {
    return { ok: true };
  }
  const denied = vpRestDeniedResult({
    forbidden: true,
    permissionDenied: true,
    error: "你沒有此資料權限",
  });
  denied.code = "permission_denied";
  return denied;
}

function redirectToAdminLogin() {
  try {
    location.replace("./admin.html");
  } catch (_) {
    location.href = "./admin.html";
  }
}

function revealBackofficeToolRoot(rootId) {
  const root = rootId ? document.getElementById(rootId) : null;
  if (root) root.hidden = false;
  if (document.body) document.body.removeAttribute("data-auth-pending");
}

/**
 * Stage 6-7-1：工具頁 Auth Gate。
 * 先 validateSupabaseAdminSession（Auth session + profiles），再檢查 enabled 與允許 roles。
 * 失敗一律 replace admin.html；不做 open redirect。
 * 不把 dk_admin_session_v1 / site_config.admin.users 當真權限來源。
 */
async function gateBackofficeToolPage(opts) {
  const rawRoles = opts && Array.isArray(opts.roles) ? opts.roles : ["admin", "staff"];
  const roles = rawRoles.filter(function (r) {
    return r === "admin" || r === "staff";
  });
  if (!roles.length || !isAuthLoginModeSupabase()) {
    redirectToAdminLogin();
    return false;
  }
  const validated = await validateSupabaseAdminSession();
  if (!validated || validated.ok !== true) {
    redirectToAdminLogin();
    return false;
  }
  const p = __dkCurrentAuthProfile;
  if (!p || typeof p !== "object" || p.enabled !== true || roles.indexOf(p.role) === -1) {
    redirectToAdminLogin();
    return false;
  }
  return true;
}

function vpNumOrNull(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

function vpReadLocalArray(storageKey) {
  const raw = safeJsonParse(localStorage.getItem(storageKey), null);
  return Array.isArray(raw) ? raw.filter((x) => x && typeof x === "object") : [];
}

function vpWriteLocalArray(storageKey, list) {
  localStorage.setItem(storageKey, JSON.stringify(Array.isArray(list) ? list : []));
}

function vpActiveCount(list) {
  return (list || []).filter((x) => !vpIsDeleted(x)).length;
}

function vpEnsureTimestamps(rec, { forceUpdated } = {}) {
  const out = { ...(rec && typeof rec === "object" ? rec : {}) };
  const now = vpNowISO();
  if (!out.createdAt && !out.created_at) out.createdAt = now;
  else if (!out.createdAt && out.created_at) out.createdAt = String(out.created_at);
  if (forceUpdated || (!out.updatedAt && !out.updated_at)) out.updatedAt = now;
  else if (!out.updatedAt && out.updated_at) out.updatedAt = String(out.updated_at);
  return out;
}

/** 依 id 合併；較新 updatedAt 優先；時間相同取雲端（正常同步，不視為衝突）；tombstone 視為一版 */
function vpMergeByUpdatedAt(localList, cloudList) {
  const map = new Map();
  const warnings = [];
  for (const item of localList || []) {
    const id = String(item?.id || "").trim();
    if (!id) continue;
    map.set(id, item);
  }
  for (const cloud of cloudList || []) {
    const id = String(cloud?.id || "").trim();
    if (!id) continue;
    const local = map.get(id);
    if (!local) {
      map.set(id, cloud);
      continue;
    }
    const lt = vpParseTs(local.updatedAt || local.updated_at);
    const ct = vpParseTs(cloud.updatedAt || cloud.updated_at);
    if (ct > lt) {
      map.set(id, cloud);
    } else if (ct === lt) {
      map.set(id, cloud);
    }
    // ct < lt：保留本機（含較新的 tombstone）
  }
  return { list: Array.from(map.values()), warnings };
}

function vendorQuoteToCloudRow(q) {
  const stamped = vpEnsureTimestamps(q);
  const deletedAt = stamped.deletedAt || stamped.deleted_at || null;
  const dataJson = { ...stamped };
  return {
    id: String(stamped.id),
    date: stamped.date != null ? String(stamped.date) : null,
    vendor: stamped.vendor != null ? String(stamped.vendor) : null,
    category: stamped.category != null ? String(stamped.category) : null,
    brand: stamped.brand != null ? String(stamped.brand) : null,
    spec: stamped.spec != null ? String(stamped.spec) : null,
    price: vpNumOrNull(stamped.price),
    market_price: vpNumOrNull(stamped.marketPrice != null ? stamped.marketPrice : stamped.market_price),
    note: stamped.note != null ? String(stamped.note) : null,
    created_at: stamped.createdAt || stamped.created_at || null,
    updated_at: stamped.updatedAt || stamped.updated_at || vpNowISO(),
    deleted_at: deletedAt ? String(deletedAt) : null,
    data_json: dataJson,
  };
}

function cloudRowToVendorQuote(row) {
  const j = row?.data_json && typeof row.data_json === "object" && !Array.isArray(row.data_json) ? { ...row.data_json } : {};
  const price = row.price != null ? vpNumOrNull(row.price) : vpNumOrNull(j.price);
  const marketPrice =
    row.market_price != null ? vpNumOrNull(row.market_price) : vpNumOrNull(j.marketPrice != null ? j.marketPrice : j.market_price);
  return {
    ...j,
    id: String(row.id || j.id || ""),
    date: row.date != null ? String(row.date) : String(j.date || ""),
    vendor: row.vendor != null ? String(row.vendor) : String(j.vendor || ""),
    category: row.category != null ? String(row.category) : String(j.category || ""),
    brand: row.brand != null ? String(row.brand) : String(j.brand || ""),
    spec: row.spec != null ? String(row.spec) : String(j.spec || ""),
    price,
    marketPrice,
    note: row.note != null ? String(row.note) : String(j.note || ""),
    taxIncluded: !!(j.taxIncluded),
    shippingIncluded: !!(j.shippingIncluded),
    warranty: String(j.warranty || ""),
    inStock: !!(j.inStock),
    createdAt: row.created_at || j.createdAt || j.created_at || null,
    updatedAt: row.updated_at || j.updatedAt || j.updated_at || null,
    deletedAt: row.deleted_at || j.deletedAt || j.deleted_at || null,
  };
}

function purchaseOrderToCloudRow(o) {
  const stamped = vpEnsureTimestamps(o);
  const deletedAt = stamped.deletedAt || stamped.deleted_at || null;
  const items = Array.isArray(stamped.items) ? stamped.items : [];
  const dataJson = { ...stamped, items };
  return {
    id: String(stamped.id),
    order_no: stamped.orderNo != null ? String(stamped.orderNo) : String(stamped.order_no || ""),
    status: stamped.status != null ? String(stamped.status) : "draft",
    created_at: stamped.createdAt || stamped.created_at || null,
    updated_at: stamped.updatedAt || stamped.updated_at || vpNowISO(),
    supplier_order_date:
      stamped.supplierOrderDate != null
        ? String(stamped.supplierOrderDate)
        : String(stamped.supplier_order_date || ""),
    expected_date:
      stamped.expectedDate != null ? String(stamped.expectedDate) : String(stamped.expected_date || ""),
    note: stamped.note != null ? String(stamped.note) : null,
    items_json: items,
    deleted_at: deletedAt ? String(deletedAt) : null,
    data_json: dataJson,
  };
}

function cloudRowToPurchaseOrder(row) {
  const j = row?.data_json && typeof row.data_json === "object" && !Array.isArray(row.data_json) ? { ...row.data_json } : {};
  const itemsFromCol = Array.isArray(row.items_json) ? row.items_json : null;
  const itemsFromJson = Array.isArray(j.items) ? j.items : [];
  return {
    ...j,
    id: String(row.id || j.id || ""),
    cloudUpdatedAt: row.updated_at == null ? "legacy:null" : String(row.updated_at),
    orderNo: row.order_no != null ? String(row.order_no) : String(j.orderNo || j.order_no || ""),
    status: row.status != null ? String(row.status) : String(j.status || "draft"),
    createdAt: row.created_at || j.createdAt || j.created_at || null,
    updatedAt: row.updated_at || j.updatedAt || j.updated_at || null,
    supplierOrderDate:
      row.supplier_order_date != null
        ? String(row.supplier_order_date)
        : String(j.supplierOrderDate || j.supplier_order_date || ""),
    expectedDate:
      row.expected_date != null ? String(row.expected_date) : String(j.expectedDate || j.expected_date || ""),
    note: row.note != null ? String(row.note) : String(j.note || ""),
    items: itemsFromCol || itemsFromJson,
    deletedAt: row.deleted_at || j.deletedAt || j.deleted_at || null,
  };
}

function vpRestDeniedResult(authOrKind, extra) {
  const extraObj = extra || {};
  const notAuthenticated = !!(authOrKind && (authOrKind.notAuthenticated || authOrKind === "not_authenticated"));
  const forbidden = !!(authOrKind && (authOrKind.forbidden || authOrKind === "forbidden" || authOrKind.permissionDenied));
  const permissionDenied = !!(authOrKind && (authOrKind.permissionDenied || forbidden));
  const error =
    (authOrKind && authOrKind.error) ||
    (notAuthenticated ? "請先登入後台" : forbidden ? "你沒有此資料權限" : "同步失敗");
  return {
    ok: false,
    notEnabled: false,
    notAuthenticated,
    forbidden,
    permissionDenied,
    error,
    rows: extraObj.rows || [],
    success: extraObj.success || 0,
    failed: extraObj.failed != null ? extraObj.failed : 0,
  };
}

async function vpRestFetchAll(tableName) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return { ok: false, notEnabled: true, error: "Supabase 未設定", rows: [] };
  const gate = vpRequireVerifiedAdminCloudAccess();
  if (!gate.ok) return { ...gate, rows: [] };
  const rows = [];
  // Continue until empty rather than assuming the server's configured row limit.
  while (rows.length < 100000) {
    const result = await stage7RestJson(tableName + "?select=*&order=id.asc&limit=500&offset=" + rows.length);
    if (!result?.ok) return { ...result, notEnabled: result?.status === 404, rows: [] };
    if (!Array.isArray(result.data)) return { ok: false, error: "雲端回傳格式不正確，未合併部分資料", rows: [] };
    if (!result.data.length) return { ok: true, rows };
    rows.push(...result.data);
  }
  return { ok: false, error: "資料量超過單次同步上限，未合併部分資料", rows: [] };
}

async function vpRestUpsertRows(tableName, rows) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return { ok: false, notEnabled: true, notAuthenticated: false, forbidden: false, error: "Supabase 未設定", success: 0, failed: (rows || []).length };
  }
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return { ok: true, notEnabled: false, notAuthenticated: false, forbidden: false, error: null, success: 0, failed: 0 };
  if (tableName === SUPABASE_PURCHASE_ORDERS_TABLE) {
    let success = 0;
    for (const row of list) {
      const order = { ...cloudRowToPurchaseOrder(row), cloudUpdatedAt: row.data_json?.cloudUpdatedAt ?? null };
      const result = await upsertPurchaseOrderToSupabase(order);
      if (!result?.ok) return { ...result, success, failed: list.length - success };
      success++;
    }
    return { ok: true, success, failed: 0 };
  }
  const gate = vpRequireVerifiedAdminCloudAccess();
  if (!gate.ok) {
    return vpRestDeniedResult(gate, { failed: list.length });
  }
  let success = 0;
  for (let i = 0; i < list.length; i += 40) {
    const chunk = list.slice(i, i + 40);
    const result = await stage7RestJson(tableName + "?on_conflict=id", {
      method: "POST", body: chunk, prefer: "return=representation,resolution=merge-duplicates",
    });
    if (!result?.ok) return { ...result, notEnabled: result?.status === 404, success, failed: list.length - success };
    success += chunk.length;
  }
  return { ok: true, success, failed: 0 };
}

function vpDispatch(name, detail) {
  try {
    window.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
  } catch (_) {}
}

function getVendorQuotesSyncMeta() {
  return vpGetMeta(VP_STORAGE_KEYS.vendorQuotesMeta);
}
function getPurchaseOrdersSyncMeta() {
  return vpGetMeta(VP_STORAGE_KEYS.purchaseOrdersMeta);
}

function loadVendorQuotesRaw(includeDeleted) {
  const list = vpReadLocalArray(VP_STORAGE_KEYS.vendorQuotes);
  if (includeDeleted) return list;
  return list.filter((x) => !vpIsDeleted(x));
}

function saveVendorQuotesRaw(list, { skipEvent, source } = {}) {
  vpWriteLocalArray(VP_STORAGE_KEYS.vendorQuotes, Array.isArray(list) ? list : []);
  if (!skipEvent) {
    vpDispatch("dk:vendor-quotes-updated", {
      source: source || "local",
      count: vpActiveCount(list),
    });
  }
}

function loadPurchaseOrdersRaw(includeDeleted) {
  const list = vpReadLocalArray(VP_STORAGE_KEYS.purchaseOrders);
  if (includeDeleted) return list;
  return list.filter((x) => !vpIsDeleted(x));
}

function savePurchaseOrdersRaw(list, { skipEvent, source } = {}) {
  vpWriteLocalArray(VP_STORAGE_KEYS.purchaseOrders, Array.isArray(list) ? list : []);
  if (!skipEvent) {
    vpDispatch("dk:purchase-orders-updated", {
      source: source || "local",
      count: vpActiveCount(list),
    });
  }
}

function vpStatusLabel(status) {
  switch (String(status || "")) {
    case "not_enabled":
      return "雲端尚未啟用";
    case "syncing":
      return "同步中";
    case "synced":
      return "已同步";
    case "pending_local":
      return "本機待同步";
    case "failed":
      return "同步失敗";
    case "never":
    default:
      return "尚未同步";
  }
}

async function pullVendorQuotesFromCloud(opts) {
  const options = opts || {};
  if (__dkVpSyncGuard.vendorPull) return { ok: false, skipped: true, reason: "busy" };
  __dkVpSyncGuard.vendorPull = true;
  const localAll = loadVendorQuotesRaw(true);
  vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
    status: "syncing",
    localCount: vpActiveCount(localAll),
    lastError: null,
  });
  try {
    const fetched = await vpRestFetchAll(SUPABASE_VENDOR_QUOTES_TABLE);
    if (fetched.notEnabled) {
      const meta = vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
        status: "not_enabled",
        cloudEnabled: false,
        cloudCount: 0,
        localCount: vpActiveCount(localAll),
        lastError: fetched.error || "請先在 Supabase 執行 supabase-vendor-purchase-sync.sql",
        source: "local",
      });
      return { ok: false, notEnabled: true, meta };
    }
    if (fetched.notAuthenticated || fetched.forbidden) {
      const msg = vpCloudUserMessage(fetched) || fetched.error;
      const meta = vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
        status: "failed",
        cloudEnabled: false,
        localCount: vpActiveCount(localAll),
        lastError: msg,
        source: "local",
      });
      return {
        ok: false,
        notAuthenticated: !!fetched.notAuthenticated,
        forbidden: !!fetched.forbidden,
        permissionDenied: !!fetched.permissionDenied,
        code: fetched.code || (fetched.permissionDenied ? "permission_denied" : null),
        meta,
      };
    }
    if (!fetched.ok) {
      const meta = vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
        status: "failed",
        cloudEnabled: true,
        localCount: vpActiveCount(localAll),
        lastError: fetched.error || "讀取失敗",
        source: "local",
      });
      return { ok: false, meta };
    }
    const cloudList = fetched.rows.map(cloudRowToVendorQuote);
    const cloudCount = vpActiveCount(cloudList);
    // 空雲端保護：不得覆蓋本機，不得自動上傳
    if (cloudList.length === 0) {
      const hasLocal = localAll.length > 0;
      const meta = vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
        status: hasLocal ? "pending_local" : "synced",
        cloudEnabled: true,
        cloudCount: 0,
        localCount: vpActiveCount(localAll),
        lastSyncAt: vpNowISO(),
        lastError: null,
        source: "local",
        conflictWarnings: [],
      });
      return { ok: true, emptyCloud: true, meta, changed: false };
    }
    const merged = vpMergeByUpdatedAt(localAll, cloudList);
    __dkVpSyncGuard.applyingCloud = true;
    try {
      saveVendorQuotesRaw(merged.list, { source: "cloud" });
    } finally {
      __dkVpSyncGuard.applyingCloud = false;
    }
    const meta = vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
      status: "synced",
      cloudEnabled: true,
      cloudCount,
      localCount: vpActiveCount(merged.list),
      lastSyncAt: vpNowISO(),
      lastError: null,
      source: "cloud",
      conflictWarnings: merged.warnings || [],
    });
    return { ok: true, meta, warnings: merged.warnings, changed: true };
  } finally {
    __dkVpSyncGuard.vendorPull = false;
  }
}

async function pullPurchaseOrdersFromCloud(opts) {
  const options = opts || {};
  if (__dkVpSyncGuard.purchasePull) return { ok: false, skipped: true, reason: "busy" };
  __dkVpSyncGuard.purchasePull = true;
  const localAll = loadPurchaseOrdersRaw(true);
  vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
    status: "syncing",
    localCount: vpActiveCount(localAll),
    lastError: null,
  });
  try {
    const fetched = await vpRestFetchAll(SUPABASE_PURCHASE_ORDERS_TABLE);
    if (fetched.notEnabled) {
      const meta = vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
        status: "not_enabled",
        cloudEnabled: false,
        cloudCount: 0,
        localCount: vpActiveCount(localAll),
        lastError: fetched.error || "請先在 Supabase 執行 supabase-vendor-purchase-sync.sql",
        source: "local",
      });
      return { ok: false, notEnabled: true, meta };
    }
    if (fetched.notAuthenticated || fetched.forbidden) {
      const msg = vpCloudUserMessage(fetched) || fetched.error;
      const meta = vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
        status: "failed",
        cloudEnabled: false,
        localCount: vpActiveCount(localAll),
        lastError: msg,
        source: "local",
      });
      return {
        ok: false,
        notAuthenticated: !!fetched.notAuthenticated,
        forbidden: !!fetched.forbidden,
        permissionDenied: !!fetched.permissionDenied,
        code: fetched.code || (fetched.permissionDenied ? "permission_denied" : null),
        meta,
      };
    }
    if (!fetched.ok) {
      const meta = vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
        status: "failed",
        cloudEnabled: true,
        localCount: vpActiveCount(localAll),
        lastError: fetched.error || "讀取失敗",
        source: "local",
      });
      return { ok: false, meta };
    }
    const cloudList = fetched.rows.map(cloudRowToPurchaseOrder);
    const cloudCount = vpActiveCount(cloudList);
    if (cloudList.length === 0) {
      const hasLocal = localAll.length > 0;
      const meta = vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
        status: hasLocal ? "pending_local" : "synced",
        cloudEnabled: true,
        cloudCount: 0,
        localCount: vpActiveCount(localAll),
        lastSyncAt: vpNowISO(),
        lastError: null,
        source: "local",
        conflictWarnings: [],
      });
      return { ok: true, emptyCloud: true, meta, changed: false };
    }
    const merged = vpMergeByUpdatedAt(localAll, cloudList);
    if (options.preferCloudId) {
      const id = String(options.preferCloudId);
      const remote = cloudList.find((o) => String(o.id) === id);
      if (!remote) return { ok: false, error: "雲端找不到原單，未清除本機資料" };
      // Backup first; quota/error must stop replacement, never discard an unsynced draft.
      try {
        const key = "dk_po_conflict_drafts_v1";
        const backups = JSON.parse(localStorage.getItem(key) || "[]");
        if (!Array.isArray(backups)) throw new Error("草稿備份格式不正確");
        backups.push({ savedAt: vpNowISO(), order: options.localDraft || localAll.find((o) => String(o.id) === id) });
        localStorage.setItem(key, JSON.stringify(backups));
      } catch (e) { return { ok: false, error: "無法備份本機草稿，未替換單據：" + String(e?.message || e) }; }
      merged.list = merged.list.filter((o) => String(o.id) !== id).concat([remote]);
    }

    __dkVpSyncGuard.applyingCloud = true;
    try {
      savePurchaseOrdersRaw(merged.list, { source: "cloud" });
    } finally {
      __dkVpSyncGuard.applyingCloud = false;
    }
    const meta = vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
      status: "synced",
      cloudEnabled: true,
      cloudCount,
      localCount: vpActiveCount(merged.list),
      lastSyncAt: vpNowISO(),
      lastError: null,
      source: "cloud",
      conflictWarnings: merged.warnings || [],
    });
    return { ok: true, meta, warnings: merged.warnings, changed: true };
  } finally {
    __dkVpSyncGuard.purchasePull = false;
  }
}

function previewVendorQuotesUpload() {
  const localAll = loadVendorQuotesRaw(true).map((q) => vpEnsureTimestamps(q));
  return vpRestFetchAll(SUPABASE_VENDOR_QUOTES_TABLE).then((fetched) => {
    if (fetched.notEnabled) {
      return {
        ok: false,
        notEnabled: true,
        notAuthenticated: false,
        forbidden: false,
        error: fetched.error || "雲端尚未啟用",
        localCount: vpActiveCount(localAll),
        cloudCount: 0,
        toInsert: 0,
        toUpdate: 0,
      };
    }
    if (fetched.notAuthenticated || fetched.forbidden) {
      return {
        ok: false,
        notEnabled: false,
        notAuthenticated: !!fetched.notAuthenticated,
        forbidden: !!fetched.forbidden,
        error: vpCloudUserMessage(fetched) || fetched.error,
        localCount: vpActiveCount(localAll),
        cloudCount: 0,
        toInsert: 0,
        toUpdate: 0,
      };
    }
    if (!fetched.ok) {
      return {
        ok: false,
        notEnabled: false,
        notAuthenticated: false,
        forbidden: false,
        error: fetched.error || "無法讀取雲端",
        localCount: vpActiveCount(localAll),
        cloudCount: 0,
        toInsert: 0,
        toUpdate: 0,
      };
    }
    const cloudMap = new Map(fetched.rows.map((r) => [String(r.id), r]));
    let toInsert = 0;
    let toUpdate = 0;
    for (const q of localAll) {
      const id = String(q.id || "");
      if (!id) continue;
      if (cloudMap.has(id)) toUpdate += 1;
      else toInsert += 1;
    }
    return {
      ok: true,
      notEnabled: false,
      error: null,
      localCount: vpActiveCount(localAll),
      localTotalIncludingDeleted: localAll.length,
      cloudCount: vpActiveCount(fetched.rows.map(cloudRowToVendorQuote)),
      cloudTotalIncludingDeleted: fetched.rows.length,
      toInsert,
      toUpdate,
    };
  });
}

function previewPurchaseOrdersUpload() {
  const localAll = loadPurchaseOrdersRaw(true).map((o) => vpEnsureTimestamps(o));
  return vpRestFetchAll(SUPABASE_PURCHASE_ORDERS_TABLE).then((fetched) => {
    if (fetched.notEnabled) {
      return {
        ok: false,
        notEnabled: true,
        notAuthenticated: false,
        forbidden: false,
        error: fetched.error || "雲端尚未啟用",
        localCount: vpActiveCount(localAll),
        cloudCount: 0,
        toInsert: 0,
        toUpdate: 0,
      };
    }
    if (fetched.notAuthenticated || fetched.forbidden) {
      return {
        ok: false,
        notEnabled: false,
        notAuthenticated: !!fetched.notAuthenticated,
        forbidden: !!fetched.forbidden,
        error: vpCloudUserMessage(fetched) || fetched.error,
        localCount: vpActiveCount(localAll),
        cloudCount: 0,
        toInsert: 0,
        toUpdate: 0,
      };
    }
    if (!fetched.ok) {
      return {
        ok: false,
        notEnabled: false,
        notAuthenticated: false,
        forbidden: false,
        error: fetched.error || "無法讀取雲端",
        localCount: vpActiveCount(localAll),
        cloudCount: 0,
        toInsert: 0,
        toUpdate: 0,
      };
    }
    const cloudMap = new Map(fetched.rows.map((r) => [String(r.id), r]));
    let toInsert = 0;
    let toUpdate = 0;
    for (const o of localAll) {
      const id = String(o.id || "");
      if (!id) continue;
      if (cloudMap.has(id)) toUpdate += 1;
      else toInsert += 1;
    }
    return {
      ok: true,
      notEnabled: false,
      error: null,
      localCount: vpActiveCount(localAll),
      localTotalIncludingDeleted: localAll.length,
      cloudCount: vpActiveCount(fetched.rows.map(cloudRowToPurchaseOrder)),
      cloudTotalIncludingDeleted: fetched.rows.length,
      toInsert,
      toUpdate,
    };
  });
}

async function uploadLocalVendorQuotesToCloud() {
  const localAll = loadVendorQuotesRaw(true);
  if (!localAll.length) {
    return { ok: false, error: "本機沒有可上傳的廠商報價", success: 0, failed: 0 };
  }
  // 僅補同步時間戳，不改 date/price/spec/vendor
  const stamped = localAll.map((q) => vpEnsureTimestamps(q));
  vpWriteLocalArray(VP_STORAGE_KEYS.vendorQuotes, stamped);
  const rows = stamped.map(vendorQuoteToCloudRow);
  vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, { status: "syncing", lastError: null });
  const result = await vpRestUpsertRows(SUPABASE_VENDOR_QUOTES_TABLE, rows);
  if (result.notEnabled) {
    vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
      status: "not_enabled",
      cloudEnabled: false,
      lastError: result.error || "雲端尚未啟用",
    });
    return { ok: false, notEnabled: true, error: result.error, success: result.success, failed: result.failed };
  }
  if (result.notAuthenticated || result.forbidden) {
    const msg = vpCloudUserMessage(result) || result.error;
    vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
      status: "failed",
      cloudEnabled: false,
      lastError: msg,
      localCount: vpActiveCount(stamped),
    });
    return {
      ok: false,
      notAuthenticated: !!result.notAuthenticated,
      forbidden: !!result.forbidden,
      error: msg,
      success: result.success,
      failed: result.failed,
    };
  }
  if (!result.ok) {
    vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
      status: "failed",
      lastError: result.error || "上傳失敗",
      localCount: vpActiveCount(stamped),
    });
    return { ok: false, error: result.error, success: result.success, failed: result.failed };
  }
  const pulled = await pullVendorQuotesFromCloud();
  return {
    ok: true,
    success: result.success,
    failed: 0,
    meta: pulled.meta || getVendorQuotesSyncMeta(),
  };
}

async function uploadLocalPurchaseOrdersToCloud() {
  const localAll = loadPurchaseOrdersRaw(true);
  if (!localAll.length) {
    return { ok: false, error: "本機沒有可上傳的叫貨單", success: 0, failed: 0 };
  }
  const stamped = localAll.map((o) => vpEnsureTimestamps(o));
  vpWriteLocalArray(VP_STORAGE_KEYS.purchaseOrders, stamped);
  const rows = stamped.map(purchaseOrderToCloudRow);
  vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, { status: "syncing", lastError: null });
  const result = await vpRestUpsertRows(SUPABASE_PURCHASE_ORDERS_TABLE, rows);
  if (result.notEnabled) {
    vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
      status: "not_enabled",
      cloudEnabled: false,
      lastError: result.error || "雲端尚未啟用",
    });
    return { ok: false, notEnabled: true, error: result.error, success: result.success, failed: result.failed };
  }
  if (result.notAuthenticated || result.forbidden) {
    const msg = vpCloudUserMessage(result) || result.error;
    vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
      status: "failed",
      cloudEnabled: false,
      lastError: msg,
      localCount: vpActiveCount(stamped),
    });
    return {
      ok: false,
      notAuthenticated: !!result.notAuthenticated,
      forbidden: !!result.forbidden,
      error: msg,
      success: result.success,
      failed: result.failed,
    };
  }
  if (!result.ok) {
    vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
      status: "failed",
      lastError: result.error || "上傳失敗",
      localCount: vpActiveCount(stamped),
    });
    return { ok: false, error: result.error, success: result.success, failed: result.failed };
  }
  const pulled = await pullPurchaseOrdersFromCloud();
  return {
    ok: true,
    success: result.success,
    failed: 0,
    meta: pulled.meta || getPurchaseOrdersSyncMeta(),
  };
}

async function upsertVendorQuoteToSupabase(quote) {
  if (__dkVpSyncGuard.applyingCloud) return { ok: true, skipped: true };
  if (!quote || !quote.id) return { ok: false, error: "缺少 id" };
  const stamped = vpEnsureTimestamps(quote, { forceUpdated: false });
  const result = await vpRestUpsertRows(SUPABASE_VENDOR_QUOTES_TABLE, [vendorQuoteToCloudRow(stamped)]);
  if (result.notEnabled) {
    vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
      status: "not_enabled",
      cloudEnabled: false,
      lastError: result.error || "雲端尚未啟用",
    });
    return { ok: false, notEnabled: true, error: result.error || "雲端尚未啟用" };
  }
  if (result.notAuthenticated || result.forbidden) {
    const msg = vpCloudUserMessage(result) || result.error;
    vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
      status: "failed",
      cloudEnabled: false,
      lastError: msg,
    });
    return {
      ok: false,
      notAuthenticated: !!result.notAuthenticated,
      forbidden: !!result.forbidden,
      error: msg,
    };
  }
  if (!result.ok) {
    vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
      status: "failed",
      lastError: result.error || "寫入失敗",
    });
    return { ok: false, error: result.error || "寫入失敗" };
  }
  vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
    status: "synced",
    cloudEnabled: true,
    lastSyncAt: vpNowISO(),
    lastError: null,
    source: "local",
  });
  return { ok: true };
}

const purchaseWritesInFlight = new Set();
async function upsertPurchaseOrderToSupabase(order, action) {
  if (__dkVpSyncGuard.applyingCloud) return { ok: false, error: "正在載入雲端資料，請稍後重試" };
  if (!order?.id) return { ok: false, error: "缺少 id" };
  const id = String(order.id);
  if (purchaseWritesInFlight.has(id)) return { ok: false, error: "此叫貨單前一筆同步尚未完成；請稍後重新核對" };
  purchaseWritesInFlight.add(id);
  const snapshot = vpEnsureTimestamps(JSON.parse(JSON.stringify(order)), { forceUpdated: false });
  try {
    const rpcName = action?.type === "replace_product"
      ? "backoffice_replace_purchase_product"
      : action?.type === "receive" && action.received_quantity != null
      ? "backoffice_receive_guided_purchase"
      : action?.type === "receive" && action?.serial_numbers?.length
        ? "backoffice_receive_scanned_purchase"
        : "backoffice_purchase_operation";
    const result = await stage7Rpc(rpcName, {
      p_row: purchaseOrderToCloudRow(snapshot),
      p_expected_updated_at: snapshot.cloudUpdatedAt ?? null,
      p_action: action || { type: "save" },
    });
    if (!result?.ok || !result.data?.purchase_order) {
      vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, { status: "failed", lastError: result?.error || "同步結果待確認" });
      return result?.ok ? { ok: false, error: "同步結果待確認，請重新載入原單" } : result;
    }
    const saved = cloudRowToPurchaseOrder(result.data.purchase_order);
    const all = loadPurchaseOrdersRaw(true);
    const index = all.findIndex((x) => String(x.id) === id);
    if (index < 0) all.push(saved);
    else if (all[index].updatedAt === snapshot.updatedAt) all[index] = saved;
    else return { ok: false, cloudSaved: true, error: "雲端已儲存，但本機有更新的草稿；請核對後重新載入，未覆蓋草稿" };
    savePurchaseOrdersRaw(all, { skipEvent: true, source: "cloud" });
    Object.assign(order, saved);
    vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, { status: "synced", cloudEnabled: true,
      lastSyncAt: vpNowISO(), lastError: null, source: "local" });
    return { ok: true, data: result.data.operation || {}, order: saved };
  } finally { purchaseWritesInFlight.delete(id); }
}

/** soft delete：寫入 deletedAt 並 upsert（不硬刪雲端列） */
async function softDeleteVendorQuoteToSupabase(id, deletedAt) {
  const list = loadVendorQuotesRaw(true);
  const idx = list.findIndex((x) => String(x.id) === String(id));
  if (idx < 0) return { ok: false, error: "本機找不到此報價" };
  const now = deletedAt || vpNowISO();
  const next = {
    ...list[idx],
    deletedAt: now,
    updatedAt: now,
  };
  list[idx] = next;
  saveVendorQuotesRaw(list, { source: "local" });
  const cloud = await upsertVendorQuoteToSupabase(next);
  return { ok: true, localSaved: true, cloud };
}

async function softDeletePurchaseOrderToSupabase(id, deletedAt) {
  const list = loadPurchaseOrdersRaw(true);
  const idx = list.findIndex((x) => String(x.id) === String(id));
  if (idx < 0) return { ok: false, error: "本機找不到此叫貨單" };
  const now = deletedAt || vpNowISO();
  const next = {
    ...list[idx],
    deletedAt: now,
    updatedAt: now,
  };
  list[idx] = next;
  savePurchaseOrdersRaw(list, { source: "local" });
  const cloud = await upsertPurchaseOrderToSupabase(next);
  return { ok: true, localSaved: true, cloud };
}

function isVpApplyingCloud() {
  return !!__dkVpSyncGuard.applyingCloud;
}

// ===== Stage 2：Supabase Auth client（已接線、尚未啟用正式登入）=====
// 失敗必須隔離：不得影響舊登入、本機 session、site_config、前台。
// 本 Stage 不建立 Auth 帳號、不使用管理金鑰、不改舊登入流程。
const SUPABASE_JS_CDN_ESM = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
const SUPABASE_AUTH_STORAGE_KEY = "dk_supabase_auth_stage2";
let __dkSupabaseAuthClient = null;
let __dkSupabaseAuthClientPromise = null;

function adminUsernameToAuthEmail(username) {
  const u = String(username == null ? "" : username).trim().toLowerCase();
  if (!u) return null;
  if (u.indexOf("@") !== -1) return null;
  if (/\s/.test(u)) return null;
  // RFC 5321/5322 local-part（dot-atom）：atext，點不能開頭/結尾/連續
  if (/[^a-z0-9.!#$%&'*+\/=?^_`{|}~-]/.test(u)) return null;
  if (u.charAt(0) === "." || u.charAt(u.length - 1) === "." || u.indexOf("..") !== -1) return null;
  return u + "@login.dkcomputer.internal";
}

function mapCreateBackofficeUserError(status, data) {
  const code = String((data && data.code) || "");
  const userId = data && data.user_id ? String(data.user_id) : "";
  if (status === 401 || code === "unauthenticated") {
    return { ok: false, code: "unauthenticated", status: status, error: "請先登入後台" };
  }
  if (status === 403 || code === "forbidden") {
    return { ok: false, code: "forbidden", status: status, error: "只有管理員可以建立登入帳號" };
  }
  if (status === 409 || code === "conflict") {
    return { ok: false, code: "conflict", status: status, error: "此登入帳號已存在，未覆蓋既有帳號" };
  }
  if (status === 404) {
    return { ok: false, code: "not_deployed", status: 404, error: "建立服務尚未部署（create-backoffice-user）" };
  }
  if (code === "validation") {
    const raw = String((data && data.error) || "");
    let msg = "建立資料不正確";
    if (raw.indexOf("display_name") !== -1) msg = "請填顯示名稱";
    else if (raw.indexOf("username") !== -1) msg = "登入帳號格式不正確";
    else if (raw.indexOf("role") !== -1) msg = "角色只能是管理員或員工";
    else if (raw.indexOf("password") !== -1) msg = "請填初始密碼（至少 6 碼）";
    return { ok: false, code: "validation", status: status, error: msg };
  }
  if (code === "rollback_failed") {
    return {
      ok: false,
      code: "rollback_failed",
      status: status,
      error: "建立失敗且無法回滾 Auth User" + (userId ? "（user " + userId + "）" : ""),
      user_id: userId || undefined,
    };
  }
  if (code === "profile_failed") {
    return { ok: false, code: "profile_failed", status: status, error: "Profile 建立失敗，已嘗試回滾 Auth User" };
  }
  if (code === "edge_misconfigured") {
    return { ok: false, code: "edge_misconfigured", status: status, error: "建立服務設定不完整" };
  }
  return { ok: false, code: code || "network", status: status, error: "無法建立登入帳號" };
}

/**
 * Stage 15-4B：以目前登入者 JWT 呼叫 Edge Function 建立 Auth User + profile。
 * 不得使用 service_role。password 只送 request body，不寫 localStorage / site_config / profiles。
 */
async function createBackofficeAuthUser(input) {
  const displayName = String((input && input.displayName) || "").trim();
  const username = String((input && input.username) || "").trim();
  const password = input && typeof input.password === "string" ? input.password : "";
  const role = input && input.role === "admin" ? "admin" : (input && input.role === "staff" ? "staff" : "");
  try {
    if (!displayName) return { ok: false, code: "validation", error: "請填顯示名稱" };
    const email = adminUsernameToAuthEmail(username);
    if (!email) return { ok: false, code: "validation", error: "登入帳號格式不正確" };
    if (!role) return { ok: false, code: "validation", error: "角色只能是管理員或員工" };
    if (!password) return { ok: false, code: "validation", error: "請填初始密碼" };
    if (password.length < 6) return { ok: false, code: "validation", error: "請填初始密碼（至少 6 碼）" };
    if (!isSupabaseConfigured()) return { ok: false, code: "network", error: "Supabase 未設定" };
    const hdr = await getSupabaseRestAuthHeaders({ requireUser: true });
    if (!hdr || !hdr.ok || !hdr.headers) {
      return {
        ok: false,
        code: (hdr && hdr.notAuthenticated) ? "unauthenticated" : "network",
        status: (hdr && hdr.notAuthenticated) ? 401 : 0,
        error: (hdr && hdr.error) || "請先登入後台",
      };
    }
    const url = String(SUPABASE_URL || "").replace(/\/$/, "") + "/functions/v1/create-backoffice-user";
    let res = null;
    let data = null;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: hdr.headers.Authorization,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          display_name: displayName,
          username: username,
          password: password,
          role: role,
        }),
      });
      try {
        data = await res.json();
      } catch (_) {
        data = null;
      }
    } catch (_) {
      return { ok: false, code: "network", error: "網路錯誤，無法建立帳號" };
    }
    if (data && data.ok === true && data.user && data.user.id) {
      return {
        ok: true,
        user: {
          id: String(data.user.id),
          username: String(data.user.username || username).trim(),
          displayName: String(data.user.display_name || data.user.displayName || displayName).trim(),
          role: data.user.role === "admin" ? "admin" : "staff",
          enabled: data.user.enabled === true,
        },
      };
    }
    return mapCreateBackofficeUserError(res ? res.status : 0, data);
  } finally {
    try { if (input && typeof input === "object") input.password = ""; } catch (_) {}
  }
}

async function callBackofficeEdgeFunction(fnName, body) {
  if (!isSupabaseConfigured()) return { ok: false, code: "network", status: 0, data: null, error: "Supabase 未設定" };
  const hdr = await getSupabaseRestAuthHeaders({ requireUser: true });
  if (!hdr || !hdr.ok || !hdr.headers) {
    return {
      ok: false,
      code: (hdr && hdr.notAuthenticated) ? "unauthenticated" : "network",
      status: (hdr && hdr.notAuthenticated) ? 401 : 0,
      data: null,
      error: (hdr && hdr.error) || "請先登入後台",
    };
  }
  const url = String(SUPABASE_URL || "").replace(/\/$/, "") + "/functions/v1/" + String(fnName || "");
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: hdr.headers.Authorization,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body || {}),
    });
    let data = null;
    try { data = await res.json(); } catch (_) { data = null; }
    return { ok: !!(data && data.ok === true), status: res.status, data: data, error: null };
  } catch (_) {
    return { ok: false, code: "network", status: 0, data: null, error: "網路錯誤" };
  }
}

async function lookupCoolpcPrices(input) {
  const query = String((input && input.query) || "").trim();
  const category = String((input && input.category) || "").trim();
  if (!query) return { ok: false, code: "validation", error: "請先填品牌／型號／規格", candidates: [] };
  if (!category) return { ok: false, code: "validation", error: "請先選擇品類", candidates: [] };
  const called = await callBackofficeEdgeFunction("coolpc-price-lookup", {
    query: query,
    category: category,
  });
  if (called.ok && called.data) {
    return {
      ok: true,
      query: String(called.data.query || query),
      category: String(called.data.category || category),
      sourceUrl: String(called.data.source_url || ""),
      checkedAt: String(called.data.checked_at || ""),
      cached: called.data.cached === true,
      candidates: Array.isArray(called.data.candidates) ? called.data.candidates : [],
    };
  }
  const data = called.data || {};
  let error = String(data.error || called.error || "原價屋查價失敗");
  if (called.status === 404) error = "原價屋查價功能尚未發布到 Supabase";
  else if (called.status === 401) error = "登入狀態已失效，請重新登入後台";
  else if (called.status === 403) error = "只有管理員可以查詢原價屋行情";
  return {
    ok: false,
    code: String(data.code || called.code || "lookup_failed"),
    status: Number(called.status || 0),
    error: error,
    candidates: [],
  };
}

function mapBackofficeAdminError(status, data, fallback) {
  const code = String((data && data.code) || "");
  if (status === 401 || code === "unauthenticated") {
    return { ok: false, code: "unauthenticated", status: status, error: "請先登入後台" };
  }
  if (status === 403 && code === "self_lock") {
    return { ok: false, code: "self_lock", status: status, error: "目前登入中的管理員不能停用或降權自己。" };
  }
  if (status === 403 && code === "last_admin") {
    return { ok: false, code: "last_admin", status: status, error: "不能停用或降權最後一位管理員。" };
  }
  if (status === 403 || code === "forbidden") {
    return { ok: false, code: "forbidden", status: status, error: "只有管理員可以執行此操作" };
  }
  if (status === 404 && code === "not_found") {
    return { ok: false, code: "not_found", status: status, error: "找不到此帳號" };
  }
  if (status === 404) {
    return { ok: false, code: "not_deployed", status: 404, error: "服務尚未部署" };
  }
  if (code === "validation") {
    const raw = String((data && data.error) || "");
    let msg = "資料不正確";
    if (raw.indexOf("display_name") !== -1) msg = "請填顯示名稱";
    else if (raw.indexOf("role") !== -1) msg = "角色只能是管理員或員工";
    else if (raw.indexOf("password") !== -1) msg = "請填新密碼（至少 6 碼）";
    else if (raw.indexOf("user_id") !== -1) msg = "帳號編號不正確";
    return { ok: false, code: "validation", status: status, error: msg };
  }
  if (code === "edge_misconfigured") {
    return { ok: false, code: "edge_misconfigured", status: status, error: "建立服務設定不完整" };
  }
  return { ok: false, code: code || "network", status: status, error: fallback || "操作失敗" };
}

async function stage7FetchProfiles() {
  try {
    const client = await getSupabaseAuthClient();
    if (!client) return { ok: false, error: "Supabase 未設定", rows: [] };
    const result = await client
      .from("profiles")
      .select("id,username,display_name,role,enabled,created_at,updated_at")
      .order("created_at", { ascending: true });
    if (result && result.error) {
      return { ok: false, error: "無法讀取帳號列表", rows: [] };
    }
    const rows = result && Array.isArray(result.data) ? result.data : [];
    return { ok: true, rows: rows };
  } catch (_) {
    return { ok: false, error: "無法讀取帳號列表", rows: [] };
  }
}

async function updateBackofficeUser(input) {
  const userId = String((input && input.userId) || "").trim();
  const displayName = String((input && input.displayName) || "").trim();
  const role = input && input.role === "admin" ? "admin" : (input && input.role === "staff" ? "staff" : "");
  const enabled = !!(input && input.enabled);
  if (!userId) return { ok: false, code: "validation", error: "帳號編號不正確" };
  if (!displayName) return { ok: false, code: "validation", error: "請填顯示名稱" };
  if (!role) return { ok: false, code: "validation", error: "角色只能是管理員或員工" };
  const called = await callBackofficeEdgeFunction("update-backoffice-user", {
    user_id: userId,
    display_name: displayName,
    role: role,
    enabled: enabled === true,
  });
  if (called.ok && called.data && called.data.user) {
    const u = called.data.user;
    return {
      ok: true,
      user: {
        id: String(u.id || userId),
        username: String(u.username || ""),
        displayName: String(u.display_name || u.displayName || displayName),
        role: u.role === "admin" ? "admin" : "staff",
        enabled: u.enabled === true,
      },
    };
  }
  if (called.error && !called.data) return { ok: false, code: called.code || "network", error: called.error };
  return mapBackofficeAdminError(called.status || 0, called.data, "無法更新帳號");
}

async function resetBackofficeUserPassword(input) {
  const userId = String((input && input.userId) || "").trim();
  const newPassword = input && typeof input.newPassword === "string" ? input.newPassword : "";
  try {
    if (!userId) return { ok: false, code: "validation", error: "帳號編號不正確" };
    if (!newPassword) return { ok: false, code: "validation", error: "請填新密碼" };
    if (newPassword.length < 6) return { ok: false, code: "validation", error: "請填新密碼（至少 6 碼）" };
    const called = await callBackofficeEdgeFunction("reset-backoffice-user-password", {
      user_id: userId,
      new_password: newPassword,
    });
    if (called.ok && called.data && called.data.user_id) {
      return { ok: true, userId: String(called.data.user_id) };
    }
    if (called.error && !called.data) return { ok: false, code: called.code || "network", error: called.error };
    return mapBackofficeAdminError(called.status || 0, called.data, "無法更新密碼");
  } finally {
    try { if (input && typeof input === "object") input.newPassword = ""; } catch (_) {}
  }
}

function getSupabaseJsCreateClientSync() {
  try {
    if (typeof window !== "undefined" && window.supabase && typeof window.supabase.createClient === "function") {
      return window.supabase.createClient;
    }
  } catch (_) {}
  return null;
}

async function getSupabaseAuthClient() {
  if (__dkSupabaseAuthClient) return __dkSupabaseAuthClient;
  if (__dkSupabaseAuthClientPromise) return __dkSupabaseAuthClientPromise;
  __dkSupabaseAuthClientPromise = (async function () {
    try {
      if (!isSupabaseConfigured()) return null;
      let createClient = getSupabaseJsCreateClientSync();
      if (typeof createClient !== "function") {
        const mod = await import(SUPABASE_JS_CDN_ESM);
        createClient = mod && mod.createClient;
      }
      if (typeof createClient !== "function") return null;
      const client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
          storageKey: SUPABASE_AUTH_STORAGE_KEY,
        },
      });
      if (client) __dkSupabaseAuthClient = client;
      return client || null;
    } catch (_) {
      return null;
    } finally {
      __dkSupabaseAuthClientPromise = null;
    }
  })();
  return __dkSupabaseAuthClientPromise;
}

async function getSupabaseAuthSession() {
  try {
    const client = await getSupabaseAuthClient();
    if (!client || !client.auth || typeof client.auth.getSession !== "function") return null;
    const result = await client.auth.getSession();
    if (result && result.error) return null;
    return (result && result.data && result.data.session) || null;
  } catch (_) {
    return null;
  }
}

async function getSupabaseAuthUser() {
  try {
    const session = await getSupabaseAuthSession();
    return (session && session.user) || null;
  } catch (_) {
    return null;
  }
}

/**
 * Stage 5A REST headers。
 * requireUser=true：必須帶目前 Auth session 的 access_token；沒有 session 不 fallback anon。
 * 不得把 access_token 印 console、寫 UI、寫 localStorage、寫 site_config。
 */
async function getSupabaseRestAuthHeaders(opts) {
  const requireUser = !!(opts && opts.requireUser);
  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      return { ok: false, notAuthenticated: false, forbidden: false, error: "Supabase 未設定", headers: null };
    }
    if (!requireUser) {
      return {
        ok: true,
        notAuthenticated: false,
        forbidden: false,
        usingUserToken: false,
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: "Bearer " + SUPABASE_ANON_KEY,
        },
      };
    }
    const session = await getSupabaseAuthSession();
    const token = session && session.access_token;
    if (!token || typeof token !== "string") {
      return { ok: false, notAuthenticated: true, forbidden: false, error: "請先登入後台", headers: null };
    }
    return {
      ok: true,
      notAuthenticated: false,
      forbidden: false,
      usingUserToken: true,
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: "Bearer " + token,
      },
    };
  } catch (_) {
    return {
      ok: false,
      notAuthenticated: requireUser,
      forbidden: false,
      error: requireUser ? "請先登入後台" : "網路錯誤",
      headers: null,
    };
  }
}

function profilesProbeLooksMissing(status, bodyText) {
  const t = String(bodyText || "").toLowerCase();
  if (status === 404 || status === 406) return true;
  return /does not exist|could not find the table|pgrst205|42p01|schema cache/.test(t);
}

async function probeProfilesAccess() {
  try {
    if (!isSupabaseConfigured()) return "missing";
    const url = `${SUPABASE_URL}/rest/v1/profiles?select=id&limit=1`;
    const res = await fetch(url, {
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        Accept: "application/json",
      },
    });
    const text = await res.text();
    if (profilesProbeLooksMissing(res.status, text)) return "missing";
    return "ok";
  } catch (_) {
    return "missing";
  }
}

async function getAuthMigrationStatus() {
  const out = {
    authWired: false,
    authSession: false,
    profiles: "missing",
    loginMode: "legacy",
  };
  try {
    const client = await getSupabaseAuthClient();
    out.authWired = !!client;
    if (client) {
      const session = await getSupabaseAuthSession();
      out.authSession = !!(session && session.user);
    }
  } catch (_) {}
  try {
    out.profiles = await probeProfilesAccess();
  } catch (_) {
    out.profiles = "missing";
  }
  return out;
}

function sanitizeAuthProfileRow(row) {
  if (!row || typeof row !== "object") return null;
  const role = row.role === "admin" || row.role === "staff" ? row.role : "";
  return {
    id: String(row.id || ""),
    username: String(row.username || ""),
    displayName: String(row.display_name || row.displayName || ""),
    role,
    enabled: row.enabled === true,
  };
}

function classifySupabaseAuthSignInError(err) {
  try {
    const code = String((err && err.code) || "").toLowerCase();
    const msg = String((err && err.message) || "").toLowerCase();
    if (code === "invalid_credentials" || msg.indexOf("invalid login credentials") !== -1) return "auth_failed";
    if (code === "email_not_confirmed" || msg.indexOf("email not confirmed") !== -1) return "email_not_confirmed";
  } catch (_) {}
  return "network";
}

function authMigrationFail(code, extra) {
  const out = { ok: false, code: code, profile: null };
  if (extra && extra.authOk) out.authOk = true;
  return out;
}

async function fetchOwnAuthProfile(client, userId) {
  const result = await client
    .from("profiles")
    .select("id,username,display_name,role,enabled")
    .eq("id", userId)
    .maybeSingle();
  if (result && result.error) {
    const msg = String((result.error && result.error.message) || "").toLowerCase();
    if (/does not exist|could not find the table|pgrst205|42p01/.test(msg)) {
      return { errorCode: "profile_missing", row: null };
    }
    return { errorCode: "network", row: null };
  }
  return { errorCode: null, row: (result && result.data) || null };
}

function validateAuthProfileForMigration(row, username) {
  if (!row) return authMigrationFail("profile_missing", { authOk: true });
  const profile = sanitizeAuthProfileRow(row);
  if (!profile || (profile.role !== "admin" && profile.role !== "staff")) {
    return authMigrationFail("role_invalid", { authOk: true });
  }
  const expected = String(username || "").trim().toLowerCase();
  const actual = String(profile.username || "").trim().toLowerCase();
  if (!expected || actual !== expected) {
    return authMigrationFail("username_mismatch", { authOk: true });
  }
  if (profile.enabled !== true) {
    return { ok: false, code: "profile_disabled", authOk: true, profile: profile };
  }
  return { ok: true, code: "ok", authOk: true, profile: profile };
}

async function signInSupabaseAuthForMigration(username, password) {
  try {
    const email = adminUsernameToAuthEmail(username);
    if (!email) return authMigrationFail("invalid_username");
    if (String(password ?? "") === "") return authMigrationFail("auth_failed");
    const client = await getSupabaseAuthClient();
    if (!client || !client.auth || typeof client.auth.signInWithPassword !== "function") {
      return authMigrationFail("network");
    }
    const signed = await client.auth.signInWithPassword({ email: email, password: String(password) });
    if (signed && signed.error) {
      return authMigrationFail(classifySupabaseAuthSignInError(signed.error));
    }
    const user = signed && signed.data && signed.data.user;
    const userId = user && user.id;
    if (!userId) return authMigrationFail("auth_failed");
    const fetched = await fetchOwnAuthProfile(client, userId);
    if (fetched.errorCode === "network") return authMigrationFail("network", { authOk: true });
    return validateAuthProfileForMigration(fetched.row, username);
  } catch (_) {
    return authMigrationFail("network");
  }
}

async function signOutSupabaseAuthForMigration() {
  try {
    const client = await getSupabaseAuthClient();
    await signOutSupabaseAuthKeepGoing(client);
    return { ok: true };
  } catch (_) {
    try { clearProjectSupabaseAuthStorage(); } catch (__) {}
    return { ok: false, code: "network" };
  }
}

async function getSupabaseAuthProfile() {
  try {
    const client = await getSupabaseAuthClient();
    const user = await getSupabaseAuthUser();
    if (!client || !user || !user.id) {
      return { ok: false, code: "no_session", profile: null };
    }
    const fetched = await fetchOwnAuthProfile(client, user.id);
    if (fetched.errorCode === "network") return { ok: false, code: "network", profile: null };
    if (!fetched.row) return { ok: false, code: "profile_missing", profile: null };
    return { ok: true, code: "ok", profile: sanitizeAuthProfileRow(fetched.row) };
  } catch (_) {
    return { ok: false, code: "network", profile: null };
  }
}

const DK_SHIFT_TEMPLATE_SELECT =
  "id,name,start_time,end_time,break_minutes,cross_midnight,late_grace_minutes,early_leave_grace_minutes,enabled,updated_at";
const DK_EMPLOYEE_SCHEDULE_SELECT =
  "id,user_id,work_date,shift_template_id,schedule_type,leave_type,day_type,note,shift_name_snapshot,scheduled_start_time,scheduled_end_time,scheduled_break_minutes,scheduled_cross_midnight";
const DK_EMPLOYEE_DEFAULT_SHIFT_SELECT =
  "id,user_id,shift_template_id,effective_from,effective_to,shift_name_snapshot,scheduled_start_time,scheduled_end_time,scheduled_break_minutes,scheduled_cross_midnight,scheduled_late_grace_minutes,scheduled_early_leave_grace_minutes,updated_at";
const DK_LEAVE_REQUEST_SELECT =
  "id,user_id,leave_date,leave_type,status,reason,created_at,updated_at,approved_by,approved_at,rejected_by,rejected_at,cancelled_by,cancelled_at,entry_source,historical_entry_reason,created_by";

function dkScheduleGateBackoffice() {
  if (typeof requireVerifiedBackofficeCloudAccess === "function") {
    const gate = requireVerifiedBackofficeCloudAccess();
    if (!gate || gate.ok !== true) {
      throw new Error((gate && gate.error) || "請先登入後台");
    }
  }
}

async function dkScheduleAuthClient() {
  dkScheduleGateBackoffice();
  const client = await getSupabaseAuthClient();
  if (!client) throw new Error("Supabase 未設定");
  return client;
}

function dkScheduleRpcData(res) {
  if (res && res.error) throw res.error;
  return res ? res.data : null;
}

async function fetchAttendanceShiftTemplates() {
  const client = await dkScheduleAuthClient();
  const res = await client
    .from("attendance_shift_templates")
    .select(DK_SHIFT_TEMPLATE_SELECT)
    .order("name", { ascending: true });
  if (res && res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

async function fetchEmployeeSchedules(userId, fromYmd, toYmd) {
  const uid = String(userId || "").trim();
  const from = String(fromYmd || "").trim();
  const to = String(toYmd || "").trim();
  if (!uid || !from || !to) return [];
  const client = await dkScheduleAuthClient();
  const res = await client
    .from("employee_schedules")
    .select(DK_EMPLOYEE_SCHEDULE_SELECT)
    .eq("user_id", uid)
    .gte("work_date", from)
    .lte("work_date", to)
    .order("work_date", { ascending: true });
  if (res && res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

async function fetchEmployeeDefaultShiftPeriods(userId) {
  const uid = String(userId || "").trim();
  if (!uid) return [];
  const client = await dkScheduleAuthClient();
  const res = await client
    .from("employee_default_shift_periods")
    .select(DK_EMPLOYEE_DEFAULT_SHIFT_SELECT)
    .eq("user_id", uid)
    .order("effective_from", { ascending: false });
  if (res && res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

async function setEmployeeDefaultShift(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_set_employee_default_shift", { p_payload: payload || {} })
  );
}

async function createAttendanceShiftTemplate(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_create_attendance_shift_template", { p_payload: payload || {} })
  );
}

async function updateAttendanceShiftTemplate(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_update_attendance_shift_template", { p_payload: payload || {} })
  );
}

async function upsertEmployeeSchedule(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_upsert_employee_schedule", { p_payload: payload || {} })
  );
}

async function deleteEmployeeSchedule(id) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_delete_employee_schedule", { p_id: id })
  );
}

async function fetchAttendanceLeaveRequests(opts) {
  const client = await dkScheduleAuthClient();
  let q = client
    .from("attendance_leave_requests")
    .select(DK_LEAVE_REQUEST_SELECT)
    .order("leave_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(200);
  const uid = opts && opts.userId ? String(opts.userId).trim() : "";
  if (uid) q = q.eq("user_id", uid);
  const status = opts && opts.status ? String(opts.status).trim() : "";
  if (status) q = q.eq("status", status);
  const res = await q;
  if (res && res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

async function requestAttendanceLeave(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_request_leave", { p_payload: payload || {} })
  );
}

async function requestAttendanceLeaveBatch(payload) {
  const client = await dkScheduleAuthClient();
  const body = payload && typeof payload === "object" ? payload : {};
  return dkScheduleRpcData(
    await client.rpc("backoffice_request_leave_batch", {
      p_payload: {
        dates: Array.isArray(body.dates) ? body.dates : [],
        leave_type: body.leave_type,
        reason: body.reason,
      },
    })
  );
}

async function cancelAttendanceLeaveRequest(id) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_cancel_leave_request", { p_id: id })
  );
}

async function approveAttendanceLeaveRequest(id, dayType) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_approve_leave_request", {
      p_id: id,
      p_day_type: String(dayType || "").trim(),
    })
  );
}

async function rejectAttendanceLeaveRequest(id) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_reject_leave_request", { p_id: id })
  );
}

async function revokeAttendanceLeaveRequest(id) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_revoke_leave_request", { p_id: id })
  );
}

async function setEmployeeRestDay(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_set_employee_rest_day", { p_payload: payload || {} })
  );
}

async function createHistoricalLeave(payload) {
  const client = await dkScheduleAuthClient();
  const body = payload && typeof payload === "object" ? payload : {};
  return dkScheduleRpcData(
    await client.rpc("backoffice_create_historical_leave", {
      p_payload: {
        user_id: body.user_id,
        leave_date: body.leave_date,
        leave_type: body.leave_type,
        reason: body.reason,
        historical_reason: body.historical_reason,
      },
    })
  );
}

async function createHistoricalSchedules(payload) {
  const client = await dkScheduleAuthClient();
  const body = payload && typeof payload === "object" ? payload : {};
  const dates = Array.isArray(body.dates) ? body.dates : [];
  const out = {
    user_id: body.user_id,
    dates: dates,
    mode: body.mode,
    historical_reason: body.historical_reason,
  };
  if (body.mode === "WORK") out.shift_template_id = body.shift_template_id;
  if (body.mode === "OFF") out.day_type = body.day_type;
  return dkScheduleRpcData(
    await client.rpc("backoffice_create_historical_schedules", {
      p_payload: out,
    })
  );
}

async function evaluateAttendanceMonth(userId, monthYmd) {
  const uid = String(userId || "").trim();
  const month = String(monthYmd || "").trim();
  if (!uid || !month) throw new Error("請選擇員工與月份。");
  const client = await dkScheduleAuthClient();
  let data = dkScheduleRpcData(
    await client.rpc("backoffice_attendance_evaluate_month", {
      p_user_id: uid,
      p_month: month,
    })
  );
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (_) {}
  }
  return data;
}

async function previewPayrollMonth(userId, monthYmd) {
  const uid = String(userId || "").trim();
  const month = String(monthYmd || "").trim();
  if (!uid || !month) throw new Error("請選擇員工與月份。");
  const client = await dkScheduleAuthClient();
  let data = dkScheduleRpcData(
    await client.rpc("backoffice_payroll_preview_month", {
      p_user_id: uid,
      p_month: month,
    })
  );
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (_) {}
  }
  return data;
}

async function fetchOvertimeCandidates(userId, monthYmd) {
  const uid = String(userId || "").trim();
  const month = String(monthYmd || "").trim();
  if (!uid || !month) throw new Error("請選擇員工與月份。");
  const client = await dkScheduleAuthClient();
  let data = dkScheduleRpcData(
    await client.rpc("backoffice_get_overtime_candidates", {
      p_user_id: uid,
      p_month: month,
    })
  );
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (_) {}
  }
  return data;
}

async function setOvertimeApproval(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_set_overtime_approval", { p_payload: payload || {} })
  );
}

async function getPayrollSettlement(userId, monthYmd) {
  const uid = String(userId || "").trim();
  const month = String(monthYmd || "").trim();
  if (!uid || !month) throw new Error("請選擇員工與月份。");
  const client = await dkScheduleAuthClient();
  let data = dkScheduleRpcData(
    await client.rpc("backoffice_get_payroll_settlement", {
      p_user_id: uid,
      p_month: month,
    })
  );
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (_) {}
  }
  return data;
}

async function settlePayrollMonth(userId, monthYmd) {
  const uid = String(userId || "").trim();
  const month = String(monthYmd || "").trim();
  if (!uid || !month) throw new Error("請選擇員工與月份。");
  const client = await dkScheduleAuthClient();
  let data = dkScheduleRpcData(
    await client.rpc("backoffice_settle_payroll_month", {
      p_user_id: uid,
      p_month: month,
    })
  );
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (_) {}
  }
  return data;
}

async function fetchAttendanceScheduleCompliance(userId, monthYmd) {
  const uid = String(userId || "").trim();
  const month = String(monthYmd || "").trim();
  if (!uid || !month) return null;
  const client = await dkScheduleAuthClient();
  let data = dkScheduleRpcData(
    await client.rpc("backoffice_attendance_schedule_compliance", {
      p_user_id: uid,
      p_month: month,
    })
  );
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch (_) {}
  }
  return data;
}

const DK_COMPENSATION_SELECT =
  "id,user_id,employment_stage,pay_type,monthly_salary,hourly_rate,effective_from,effective_to,note,updated_at";

async function fetchEmployeeCompensationPeriods(userId) {
  const uid = String(userId || "").trim();
  if (!uid) return [];
  const client = await dkScheduleAuthClient();
  const res = await client
    .from("employee_compensation_periods")
    .select(DK_COMPENSATION_SELECT)
    .eq("user_id", uid)
    .order("effective_from", { ascending: false });
  if (res && res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

async function setEmployeeCompensationPlan(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_set_employee_compensation_plan", { p_payload: payload || {} })
  );
}

async function setEmployeeCompensationRaise(payload) {
  const client = await dkScheduleAuthClient();
  return dkScheduleRpcData(
    await client.rpc("backoffice_set_employee_compensation_raise", { p_payload: payload || {} })
  );
}

window.DK = {
  STORAGE_KEYS,
  DEFAULT_CONFIG,
  DEFAULT_INVENTORY,
  getConfig,
  saveConfig,
  sanitizeSiteConfigForStorage,
  getConfigSyncMeta,
  saveConfigSyncMeta,
  getInventoryCategories,
  REPLENISHMENT_REQUIRED_CATEGORIES,
  isReplenishmentRequiredCategory,
  mapReplenishmentWriteError,
  getInventory,
  getInventoryForDisplay,
  saveInventory,
  fetchInventoryFromSupabase,
  upsertInventoryItemToSupabase,
  deleteInventoryItemFromSupabase,
  uploadImageToSupabaseStorage,
  uploadSiteAssetToSupabaseStorage,
  fetchSiteConfigFromSupabase,
  saveSiteConfigToSupabase,
  fetchStockDataFromSupabase,
  saveAllStockDataToSupabase,
  fetchOrdersFromSupabase,
  saveOrdersToSupabase,
  fetchV2DataFromSupabase,
  saveV2DataToSupabase,
  DEFAULT_COMPUTERS,
  DEFAULT_GPUS,
  DEFAULT_MISC,
  getComputers,
  saveComputers,
  getGpus,
  saveGpus,
  getMisc,
  saveMisc,
  DEFAULT_STOCK_KINDS,
  getStockKinds,
  saveStockKinds,
  DEFAULT_STOCK_SCHEMA,
  DEFAULT_STOCK,
  getStockSchema,
  saveStockSchema,
  getStock,
  saveStock,
  formatPrice,
  toNumber,
  todayISO,
  calcTotalCostPC,
  ensureUnifiedStockInitialized,
  syncWebInventoryFromStock,
  nextNumber,
  exportAllData,
  importAllData,
  makeId,
  normalizeText,
  stockBadgeClass,
  escapeHtml,
  applyConfigToHomePage,
  normalizeHomeStyle,
  applyHomeStyleToPage,
  getDefaultHomeStyle,
  openLineOrder,
  openLineContact,
  showLineContactModal,
  tryCopy,
  isAdminAuthed,
  setAdminAuthed,
  getAdminUsers,
  findAdminUserByCredentials,
  hasEnabledAdminAccount,
  ensureAdminUsersPersisted,
  saveAdminUsers,
  getAdminSession,
  setAdminSession,
  getCurrentAdminUser,
  getCurrentRole,
  roleLabel,
  canPermission,
  requirePermission,
  validateAdminSession,
  AUTH_LOGIN_MODE,
  getAuthLoginMode,
  isAuthLoginModeSupabase,
  validateSupabaseAdminSession,
  signInSupabaseAdmin,
  signOutSupabaseAdmin,
  appendAuditLog,
  loadAuditLogs,
  ADMIN_ROLE_LABEL,
  isSupabaseConfigured,
  getSupabaseProjectUrl,
  getSupabaseAnonKey,
  getSupabaseAuthClient,
  getSupabaseAuthSession,
  getSupabaseAuthUser,
  adminUsernameToAuthEmail,
  createBackofficeAuthUser,
  stage7FetchProfiles,
  updateBackofficeUser,
  resetBackofficeUserPassword,
  lookupCoolpcPrices,
  getAuthMigrationStatus,
  signInSupabaseAuthForMigration,
  signOutSupabaseAuthForMigration,
  getSupabaseAuthProfile,
  getSupabaseRestAuthHeaders,
  requireVerifiedAdminCloudAccess,
  requireVerifiedBackofficeCloudAccess,
  fetchAttendanceShiftTemplates,
  fetchEmployeeSchedules,
  fetchEmployeeDefaultShiftPeriods,
  setEmployeeDefaultShift,
  createAttendanceShiftTemplate,
  updateAttendanceShiftTemplate,
  upsertEmployeeSchedule,
  deleteEmployeeSchedule,
  fetchAttendanceLeaveRequests,
  requestAttendanceLeave,
  requestAttendanceLeaveBatch,
  cancelAttendanceLeaveRequest,
  approveAttendanceLeaveRequest,
  rejectAttendanceLeaveRequest,
  revokeAttendanceLeaveRequest,
  setEmployeeRestDay,
  createHistoricalLeave,
  createHistoricalSchedules,
  evaluateAttendanceMonth,
  previewPayrollMonth,
  fetchOvertimeCandidates,
  setOvertimeApproval,
  getPayrollSettlement,
  settlePayrollMonth,
  fetchAttendanceScheduleCompliance,
  fetchEmployeeCompensationPeriods,
  setEmployeeCompensationPlan,
  setEmployeeCompensationRaise,
  gateBackofficeToolPage,
  revealBackofficeToolRoot,
  // 廠商報價＋叫貨單同步 1.0
  VP_STORAGE_KEYS,
  getVendorQuotesSyncMeta,
  getPurchaseOrdersSyncMeta,
  vpStatusLabel,
  vpCloudUserMessage,
  loadVendorQuotesRaw,
  saveVendorQuotesRaw,
  loadPurchaseOrdersRaw,
  savePurchaseOrdersRaw,
  stage7FetchVendorSettlementSettings,
  stage7SaveVendorSettlementSetting,
  stage7FetchVendorReconciliations,
  stage7FetchVendorReconciliationItems,
  stage7FetchAllVendorReconciliationItems,
  stage7CreateVendorReconciliation,
  stage7UpdateVendorReconciliation,
  stage7VoidVendorReconciliation,
  stage7ConfirmVendorPayment,
  stage7CancelVendorPayment,
  stage7PreviewMonthlyProfit,
  stage7PreviewProfitRange,
  stage7PreviewYearProfit,
  stage7SettleMonthlyProfit,
  stage7InboundAmount,
  stage7AssignInboundFunding,
  stage7InventoryFundingSummary,
  stage7OrderFunding,
  stage7InventoryItemFunding,
  stage7RecordBossRepayment,
  stage7CorrectInbound,
  stage7CorrectInboundCost,
  stage7ConfirmInboundCost,
  dkNewInboundRequestId,
  pullVendorQuotesFromCloud,
  pullPurchaseOrdersFromCloud,
  previewVendorQuotesUpload,
  previewPurchaseOrdersUpload,
  uploadLocalVendorQuotesToCloud,
  uploadLocalPurchaseOrdersToCloud,
  upsertVendorQuoteToSupabase,
  upsertPurchaseOrderToSupabase,
  softDeleteVendorQuoteToSupabase,
  softDeletePurchaseOrderToSupabase,
  isVpApplyingCloud,
  vpEnsureTimestamps,
  vpActiveCount,
  vpIsDeleted,
};

// 頁面載入時從 Supabase 拉官網設定，覆蓋本機（大家看到同一份設定）
if (window.DK.fetchSiteConfigFromSupabase && window.DK.saveConfig) {
  window.DK
    .fetchSiteConfigFromSupabase()
    .then(function (c) {
      if (c != null) {
        // 保護：合併本機 admin 非敏感 metadata（username/users/role）。Stage 6-2 起絕不把本機舊 password merge 回 config。
        try {
          const local = safeJsonParse(localStorage.getItem(STORAGE_KEYS.config), null);
          const localAdmin = local && local.admin && typeof local.admin === "object" ? local.admin : null;
          if (localAdmin) {
            c = { ...c, admin: mergeAdminConfig(c.admin, localAdmin) };
          }
        } catch (_) {}
        window.DK.saveConfig(c, { skipSupabase: true });
        try { window.dispatchEvent(new CustomEvent("dk:config-updated")); } catch (_) {}
      }
      if (typeof window.DK.applyConfigToHomePage === "function") window.DK.applyConfigToHomePage();
    })
    .catch(function () {});
}
// 頁面載入時從 Supabase 拉前台商品（上架清單），後台／前台看到同一份
if (window.DK && window.DK.fetchInventoryFromSupabase && window.DK.saveInventory) {
  window.DK
    .fetchInventoryFromSupabase()
    .then(function (items) {
      if (!Array.isArray(items) || items.length === 0) return;
      window.DK.saveInventory(items);
      try {
        window.dispatchEvent(
          new CustomEvent("dk:inventory-updated", {
            detail: { source: "supabase", count: items.length },
          }),
        );
      } catch (_) {}
    })
    .catch(function () {});
}
// Stage 7：正規表為 SoT。有後台 session 就拉雲端；不再用 v2_data blob，也不用本機舊快取擋住刷新。
(function tryFetchV2Once() {
  if (typeof window.fetchV2DataFromSupabase !== "function") return;
  const gate = requireVerifiedBackofficeCloudAccess();
  if (!gate.ok) return;
  window.fetchV2DataFromSupabase().catch(function () {});
})();

// 廠商報價／叫貨單：啟動時先本機、再非同步拉雲（空雲端不覆蓋、不自動上傳）
(function tryPullVendorPurchaseOnce() {
  if (!isSupabaseConfigured()) {
    try {
      vpSaveMeta(VP_STORAGE_KEYS.vendorQuotesMeta, {
        status: "not_enabled",
        cloudEnabled: false,
        lastError: "Supabase 未設定",
        localCount: vpActiveCount(loadVendorQuotesRaw(true)),
      });
      vpSaveMeta(VP_STORAGE_KEYS.purchaseOrdersMeta, {
        status: "not_enabled",
        cloudEnabled: false,
        lastError: "Supabase 未設定",
        localCount: vpActiveCount(loadPurchaseOrdersRaw(true)),
      });
    } catch (_) {}
    return;
  }
  pullVendorQuotesFromCloud().catch(function () {});
  pullPurchaseOrdersFromCloud().catch(function () {});
})();

// 手機選單（小螢幕可展開主選單/進後台）
(function initMobileMenu() {
  const btn = document.getElementById("mobileMenuBtn");
  const nav = document.getElementById("siteNav") || document.querySelector(".nav");
  if (!btn || !nav) return;

  function setOpen(open) {
    nav.classList.toggle("open", open);
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.textContent = open ? "關閉" : "選單";
  }

  function toggle(e) {
    e.preventDefault();
    e.stopPropagation?.();
    const open = !nav.classList.contains("open");
    setOpen(open);
  }

  // iOS/Safari：同時綁 click + touchend 更穩
  btn.addEventListener("click", toggle);
  btn.addEventListener("touchend", toggle, { passive: false });

  // 點選連結後自動關閉
  nav.addEventListener("click", (e) => {
    const a = e.target && e.target.closest ? e.target.closest("a") : null;
    if (!a) return;
    setOpen(false);
  });

  // 點外面關閉
  document.addEventListener("click", (e) => {
    if (!nav.classList.contains("open")) return;
    const target = e.target;
    if (target === btn || btn.contains(target)) return;
    if (target === nav || nav.contains(target)) return;
    setOpen(false);
  });

  // ESC 關閉
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setOpen(false);
  });
})();

// 各頁面自動套用設定（品牌、LINE 連結等）
if (document.getElementById("copyrightYear") || document.getElementById("lineMainBtn") || document.getElementById("navLineBtn")) {
  applyConfigToHomePage();
}

window.dkScanOperation = function(action, orderId, code, lineKey, note) { return stage7Rpc("backoffice_scan_operation", {p_action:action,p_order_id:orderId||"",p_code:code||"",p_line_key:lineKey||"",p_note:note||""}); };

window.dkAssemblyOperation = function(action, key, payload) { return stage7Rpc("backoffice_assembly_operation", {p_action:action,p_key:key||null,p_payload:payload||{}}); };
