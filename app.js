
"use strict";
/* ============ 基础工具 ============ */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
/* 表单里手输的数字：全角数字、中文逗号、千分位、不间断空格都当正常数字看待。
   旧版用 type="number"，浏览器遇到 "10,000" / "１００００" 会直接把 value 清成空，
   于是 num() 拿到 "" 当成 0 —— 这是「静默改值」的根源。 */
function normalizeNumText(v) {
  return String(v == null ? "" : v)
    .replace(/[\uFF10-\uFF19]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
    .replace(/[\uFF0E\u3002]/g, ".")
    .replace(/[\uFF0D\u2212]/g, "-")
    .replace(/[\uFF0B]/g, "+")
    .replace(/[,\uFF0C\s\u00A0\u2009\u202F]/g, "");
}
/* 绝大多数调用传进来本来就是 number（算出来的市值、合计、利率），
   先走一条直路，别为了一个数字又 String() 又跑四条正则。 */
const num = v => {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  const n = parseFloat(normalizeNumText(v));
  return isFinite(n) ? n : 0;
};
/* 需要区分「空着」和「填了但不是数字」的字段用这个：空 → 0，乱填 → ok:false */
function numText(v) {
  const t = normalizeNumText(v);
  if (t === "") return { empty: true, ok: true, value: 0 };
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return { empty: false, ok: false, value: 0 };
  const n = Number(t);
  return { empty: false, ok: isFinite(n), value: isFinite(n) ? n : 0 };
}
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* 数字格式化缓存：toLocaleString 在 iOS 上一次要十几微秒，一屏几百个金额就是几毫秒。
   同样的数字反复出现（合计、百分比、同一笔金额出现在卡片和明细里），键值缓存命中率很高。
   键里带上精度，值不变；超过 5000 条直接清空，不会无限涨。 */
/* 分桶缓存：每种格式（金额/精确/百分比/普通数字）× 精度一个 Map，键就是数字本身。
   这样命中时不拼字符串、不做数字转字符串，命中判断就是一次 Map.get。 */
const FMT_CACHE = new Map();
let FMT_COUNT = 0;
function fmtCached(bucket, n, make) {
  let bucketMap = FMT_CACHE.get(bucket);
  if (!bucketMap) { bucketMap = new Map(); FMT_CACHE.set(bucket, bucketMap); }
  let v = bucketMap.get(n);
  if (v === undefined) {
    if (FMT_COUNT > 6000) { FMT_CACHE.clear(); FMT_COUNT = 0; bucketMap = new Map(); FMT_CACHE.set(bucket, bucketMap); }
    v = make();
    bucketMap.set(n, v);
    FMT_COUNT++;
  }
  return v;
}
function fmtNum(n, dec) {
  if (!isFinite(n)) return "—";
  const d = dec == null ? 2 : dec;
  return fmtCached("n" + d, n, function () {
    return n.toLocaleString("zh-CN", { minimumFractionDigits: 0, maximumFractionDigits: d });
  });
}
const WAN = 10000;
/* 满一万改用「万」，保留两位：16800 → ¥1.68万。金额大了也一眼能读；
   只有总资产那一格用 moneyFull() 精确到分（用户明确要求总资产不折万） */
function money(n, dec) {
  if (!isFinite(n)) return "—";
  const d = dec == null ? 2 : dec;
  return fmtCached("m" + d, n, function () {
    if (Math.abs(n) >= WAN) {
      const w = Number((n / WAN).toFixed(2));
      const ws = Math.abs(w).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return (w < 0 ? "-" : "") + "¥" + ws + "万";
    }
    /* 先按显示精度取整再判符号：-0.001 显示成「¥0.00」而不是「-¥0.00」 */
    const v = Number(n.toFixed(d));
    const t = Math.abs(v).toLocaleString("zh-CN", { minimumFractionDigits: d, maximumFractionDigits: d });
    return (v < 0 ? "-" : "") + "¥" + t;
  });
}
/* 精确到分（只有总资产用它） */
function moneyFull(n, dec) {
  if (!isFinite(n)) return "—";
  const d = dec == null ? 2 : dec;
  return fmtCached("f" + d, n, function () {
    const v = Number(n.toFixed(d));
    const t = Math.abs(v).toLocaleString("zh-CN", { minimumFractionDigits: d, maximumFractionDigits: d });
    return (v < 0 ? "-" : "") + "¥" + t;
  });
}
function signedMoney(n, dec) {
  if (!isFinite(n)) return "—";
  return (n > 0 ? "+" : "") + money(n, dec);
}
function pct(n, dec) {
  if (!isFinite(n)) return "—";
  const d = dec == null ? 2 : dec;
  return fmtCached("p" + d, n, function () {
    const v = Number(n.toFixed(d));
    return (v > 0 ? "+" : "") + v.toFixed(d) + "%";
  });
}
function plClass(n) { return n > 0 ? "up" : (n < 0 ? "down" : ""); }

/* 日期（统一用本地中午，避免时区/夏令时误差）。
   同一个日期字符串在一次渲染里会被反复解析（定存起息、到期、借款还款日、日历…），
   这里把「字符串 → 时间戳」的结果记住，每次只 new 一个 Date 出去，调用方照样能改它。 */
const DATE_TS = new Map();
function dateTS(s) {
  const k = String(s || "");
  let ts = DATE_TS.get(k);
  if (ts === undefined) {
    const p = k.split("-").map(Number);
    ts = new Date(p[0] || 1970, (p[1] || 1) - 1, p[2] || 1, 12, 0, 0, 0).getTime();
    if (DATE_TS.size > 3000) DATE_TS.clear();
    DATE_TS.set(k, ts);
  }
  return ts;
}
function parseDate(s) { return new Date(dateTS(s)); }
function fmtDate(d) {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, "0"), dd = String(d.getDate()).padStart(2, "0");
  return y + "-" + m + "-" + dd;
}
/* 「今天」在几十处被调用（每笔定存的应计利息都要），10 秒内复用同一个结果；
   跨零点最多迟 10 秒，下一次重绘就对了。 */
let TODAY_CACHE = "", TODAY_AT = 0;
function todayISO() {
  const now = Date.now();
  if (TODAY_CACHE && now - TODAY_AT < 10000) return TODAY_CACHE;
  TODAY_CACHE = fmtDate(new Date());
  TODAY_AT = now;
  return TODAY_CACHE;
}
function daysBetween(a, b) { return Math.round((dateTS(b) - dateTS(a)) / 86400000); }
function addDays(s, n) { const d = parseDate(s); d.setDate(d.getDate() + n); return fmtDate(d); }
function addMonths(s, n) {
  const d = parseDate(s), day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return fmtDate(d);
}
function addTerm(start, value, unit) {
  const v = Math.round(num(value));
  if (unit === "day") return addDays(start, v);
  if (unit === "year") return addMonths(start, v * 12);
  return addMonths(start, v);
}
function termLabel(value, unit) {
  const v = Math.round(num(value));
  if (unit === "day") return v + " 天";
  if (unit === "year") return v + " 年";
  return v + " 个月";
}
function toast(msg) {
  const el = document.createElement("div");
  el.className = "toast"; el.textContent = msg;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 260); }, 2600);
}

/* ============ 状态 ============ */
const LS_KEY = "licai_jizhang_v1";
const BANKS = ["工商银行", "建设银行", "农业银行", "中国银行", "交通银行", "邮储银行", "招商银行",
  "中信银行", "浦发银行", "兴业银行", "民生银行", "光大银行", "平安银行", "华夏银行", "广发银行",
  "北京银行", "上海银行", "宁波银行", "江苏银行", "微众银行", "网商银行", "其他"];

/* 借款：年化利率上限（民间借贷司法保护上限按 4 倍 LPR 算约 14%~15%，这里留到 36% 只拦明显填错的） */
const LOAN_MAX_RATE = 36;
/* 借入款项：结构和借出完全一样（同一套利息算法），只是方向相反 */
function normDebts(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(function (raw) {
    const l = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
    let id = asStr(l.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
    if (!id || seen.has(id)) id = uid();
    seen.add(id);
    return {
      id: id, hidden: !!l.hidden,
      name: asStr(l.name || l.lender || l.borrower),
      amount: Math.max(0, num(l.amount)),
      rate: Math.max(0, num(l.rate)),
      rateUnit: l.rateUnit === "month" ? "month" : "year",
      startDate: isDateStr(l.startDate) ? l.startDate : todayISO(),
      termValue: Math.max(1, num(l.termValue) || 12),
      termUnit: ["day", "month", "year"].indexOf(l.termUnit) >= 0 ? l.termUnit : "month",
      note: asStr(l.note), cashBooked: l.cashBooked !== false, cashAccount: asStr(l.cashAccount),
      phone: asStr(l.phone), overdueRate: Math.max(0, num(l.overdueRate)),
      photos: (Array.isArray(l.photos) ? l.photos : []).filter(p => p && p.data).slice(0, 12)
        .map(function (p) { return { id: asStr(p.id) || uid(), data: asStr(p.data), name: asStr(p.name), at: num(p.at) }; }),
      repayments: (Array.isArray(l.repayments) ? l.repayments : [])
        .filter(function (r) { return r && isDateStr(r.date) && (r.kind === "interest" ? num(r.amount) >= 0 : num(r.amount) > 0); })
        .map(function (r) {
          return { id: asStr(r.id) || uid(), kind: r.kind === "interest" ? "interest" : "principal",
            amount: Math.max(0, num(r.amount)), date: r.date, note: asStr(r.note) };
        }),
      updatedAt: Math.max(0, num(l.updatedAt))
    };
  });
}
/* 项目款项：一个项目 = 应收总额 + 若干笔入账（首笔 + 二次入账） */
function normCollects(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(function (raw) {
    const c = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
    let id = asStr(c.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
    if (!id || seen.has(id)) id = uid();
    seen.add(id);
    const eSeen = new Set();
    const xSeen = new Set();
    return {
      id: id, hidden: !!c.hidden,
      project: asStr(c.project), amount: Math.max(0, num(c.amount)),
      date: isDateStr(c.date) ? c.date : todayISO(),
      account: asStr(c.account), note: asStr(c.note), actual: Math.max(0, num(c.actual)),
      /* .115 新字段：合同/结算总额手工填写，老备份没有就当 0；支出是独立台账，不进现金 */
      contract: Math.max(0, num(c.contract)),
      contact: asStr(c.contact), phone: asStr(c.phone),
      photos: (Array.isArray(c.photos) ? c.photos : []).filter(p => p && p.data).slice(0, 12)
        .map(function (p) { return { id: asStr(p.id) || uid(), data: asStr(p.data), name: asStr(p.name), at: num(p.at) }; }),
      entries: (Array.isArray(c.entries) ? c.entries : [])
        .filter(function (e) { return e && isDateStr(e.date) && num(e.amount) > 0; })
        .map(function (e) {
          let eid = asStr(e.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
          if (!eid || eSeen.has(eid)) eid = uid();
          eSeen.add(eid);
          return { id: eid, amount: Math.max(0, num(e.amount)), date: e.date, account: asStr(e.account), note: asStr(e.note) };
        }),
      expenses: (Array.isArray(c.expenses) ? c.expenses : [])
        .filter(function (e) { return e && isDateStr(e.date) && num(e.amount) > 0; })
        .map(function (e) {
          let xid = asStr(e.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
          if (!xid || xSeen.has(xid)) xid = uid();
          xSeen.add(xid);
          return { id: xid, name: asStr(e.name), amount: Math.max(0, num(e.amount)), date: e.date, note: asStr(e.note) };
        }),
      updatedAt: Math.max(0, num(c.updatedAt))
    };
  });
}
/* .117 报销记录规范化：旧备份没有这个字段就补空数组，字段逐个校验，脏数据不炸。
   垫付账户 / 到账账户只允许四个现金账户；状态只有 pending / done；
   projectId 只指向 .119 独立报销项目 reimbProjects 的标签，绝不写进 collections.expenses。 */
function normReimbs(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(function (raw) {
    const r = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
    let id = asStr(r.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
    if (!id || seen.has(id)) id = uid();
    seen.add(id);
    const status = r.status === "done" ? "done" : "pending";
    return {
      id: id, title: asStr(r.title).slice(0, 120),
      amount: Math.max(0, num(r.amount)),
      paidFrom: CASH_KEYS.indexOf(r.paidFrom) >= 0 ? r.paidFrom : "bank",
      date: isDateStr(r.date) ? r.date : todayISO(),
      status: status,
      doneDate: isDateStr(r.doneDate) ? r.doneDate : "",
      doneTo: CASH_KEYS.indexOf(r.doneTo) >= 0 ? r.doneTo : "",
      projectId: asStr(r.projectId).trim(),
      updatedAt: Math.max(0, num(r.updatedAt))
    };
  });
}
/* .119 报销项目：独立台账，和「借款 → 项目款项」的 collections 完全无关。
   id 只做标签键，不写进 collections.expenses，不动 .115 三口径 */
function normReimbProjects(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(function (raw) {
    const p = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
    let id = asStr(p.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
    if (!id || seen.has(id)) id = uid();
    seen.add(id);
    return {
      id: id,
      name: asStr(p.name).trim().slice(0, 60) || "未命名项目",
      note: asStr(p.note).trim().slice(0, 120),
      createdAt: Math.max(0, num(p.createdAt)),
      updatedAt: Math.max(0, num(p.updatedAt))
    };
  });
}
/* .119 一次性迁移：把报销记录里指向 collections 项目的 projectId，
   换成 reimbProjects 里同名独立项目的 id。用 reimbProjectsMigrated 标记只跑一次，
   用户把报销项目删光后重载也不会再次迁移。返回迁移的报销条数。 */
function migrateReimbProjects(st) {
  if (!st || typeof st !== "object") return 0;
  if (st.reimbProjectsMigrated === true) return 0;
  if (!Array.isArray(st.reimbProjects)) st.reimbProjects = [];
  const cols = Array.isArray(st.collections) ? st.collections : [];
  const reims = Array.isArray(st.reimbursements) ? st.reimbursements : [];
  const colById = {};
  cols.forEach(function (c) { if (c && c.id) colById[c.id] = c; });
  const byName = {};
  st.reimbProjects.forEach(function (p) { if (p && p.name) byName[p.name] = p; });
  let moved = 0;
  reims.forEach(function (r) {
    if (!r || typeof r !== "object") return;
    const old = asStr(r.projectId).trim();
    if (!old) return;                                   // 未指定项目，无需迁移
    /* 防误清：这个 id 已经是 v119 独立项目的 id，跳过，绝不能当悬空 collections 引用清掉 */
    if (st.reimbProjects.some(function (p) { return p && p.id === old; })) return;
    const col = colById[old];
    if (!col) { r.projectId = ""; return; }             // 指向已删项目：归未指定，记录不丢
    const nm = asStr(col.project).trim() || "未命名项目";
    let p = byName[nm];
    if (!p) {
      p = { id: uid(), name: nm, note: "", createdAt: Date.now(), updatedAt: Date.now() };
      st.reimbProjects.push(p);
      byName[nm] = p;
    }
    r.projectId = p.id;
    moved++;
  });
  st.reimbProjectsMigrated = true;                      // 一次性标记，防重复迁移
  return moved;
}
/* 待报销合计：现金页那行和报销页统计格共用这一个函数，口径只有一处。
   这个数只做提醒，不进累计收益、不进资产四项、不进总资产、不算利息。 */
/* .118：金额口径抽成单一函数。status 固定传 "pending" 或 "done"，
   现金页待报销行、报销页统计格、项目汇总「未回金额合计」都走它，绝不多算一套。 */
function reimStatusSum(list, status) {
  return cash2((Array.isArray(list) ? list : []).reduce(function (a, r) {
    return a + ((r && r.status === status) ? num(r.amount) : 0);
  }, 0));
}
function pendingReimbTotal() {
  return reimStatusSum(state.reimbursements, "pending");
}
function defaultState() {

  return {
    v: 5, cash: 0, cashParts: { bank: 0, cash: 0, wechat: 0, alipay: 0 },
    bankCards: [], fx: { at: 0, base: "CNY", rates: {} },
    holdings: [], deposits: [], loans: [], borrowings: [], collections: [], reimbursements: [], reimbProjects: [], reimbProjectsMigrated: false, investments: [], cashLog: [],
    settings: { basis: 365, autoRefresh: true, refreshMinutes: 5, backup: { enabled: true, max: 10 },
      autoSaveDaily: true, autoSaveAt: 0, autoSavePath: "",
      link: { name: "", hash: "", at: 0, dirty: false } },
    trace: [],
    security: { enabled: false, asked: false, salt: "", hash: "", iter: 150000, fails: 0, lockUntil: 0, idleMs: 30000 }
  };
}
function asStr(v) { return v == null ? "" : String(v); }
function isDateStr(v) {
  const t = String(v == null ? "" : v);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return false;
  return fmtDate(parseDate(t)) === t;     // 2026-13-45 这类会被 Date 归一化，对不上就判无效
}
const pad2 = n => (n < 10 ? "0" : "") + n;
/* 本地时区的 ISO 时间戳：不用 toISOString()，否则导出时间在非 UTC 时区会差 8 小时 */
function localISO(d) {
  const t = d || new Date();
  return t.getFullYear() + "-" + pad2(t.getMonth() + 1) + "-" + pad2(t.getDate()) + "T" +
    pad2(t.getHours()) + ":" + pad2(t.getMinutes()) + ":" + pad2(t.getSeconds()) + "." +
    String(t.getMilliseconds()).padStart(3, "0");
}
/* 把各种来源的时间戳统一成本地「YYYY-MM-DD HH:mm」；带 Z 的旧文件也能正确换算 */
function fmtStampText(v) {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v).slice(0, 16).replace("T", " ");
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
    pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}
/* .109：纯性能版本（懒渲染 / 格式化缓存 / 落盘只序列化一次 / 长列表分批 / CSS 去模糊），
   业务口径与 .108 完全一致 */
const APP_VERSION = "2026-12-13.126";
/* normalize 丢弃掉的无效还款记录数（金额 ≤ 0），load() 里提示一次 */
let droppedReps = 0;
/* 老结构 {amount, interest} 迁移成 {principal, interest} 的条数（启动时提示一次） */
let migratedReps = 0;
/* 旧版借款没从现金里扣过：一次性补扣的金额（启动时提示一次） */
let cashMigrated = 0;
/* .119 一次性迁移：v117/v118 报销 projectId 指向 collections 项目，迁成独立报销项目的条数 */
let reimbMigratedCount = 0;

/* 现金拆成四个账户。state.cash 仍是「合计」那一个数（所有算式都读它），
   state.cashParts 是明细；normalize 保证两者永远对得上，对不上就把差额记到「现金存款」。 */
const CASH_KEYS = ["bank", "cash", "wechat", "alipay"];
const CASH_LABEL = { bank: "银行卡存款", cash: "现金存款", wechat: "微信存款", alipay: "支付宝存款" };
/* 扣款顺序：先动最灵活的现金，再依次动银行卡、微信、支付宝 */
const CASH_ORDER = ["cash", "bank", "wechat", "alipay"];
/* 投资可选币种：人民币按 1，其他按「1 单位外币 = ? 元」存汇率 */
const FX_CODES = ["CNY", "USD", "HKD", "EUR", "JPY", "GBP", "AUD", "CAD", "SGD", "CHF",
  "NZD", "KRW", "THB", "MYR", "INR", "TWD", "MOP", "AED", "RUB", "ZAR"];
const FX_LABEL = { CNY: "人民币", USD: "美元", HKD: "港币", EUR: "欧元", JPY: "日元", GBP: "英镑",
  AUD: "澳元", CAD: "加元", SGD: "新加坡元", CHF: "瑞士法郎", NZD: "新西兰元", KRW: "韩元", THB: "泰铢",
  MYR: "马来西亚林吉特", INR: "印度卢比", TWD: "新台币", MOP: "澳门元", AED: "阿联酋迪拉姆", RUB: "卢布", ZAR: "南非兰特" };
/* 欧洲央行只挂牌其中一部分，剩下的靠备用源补：两个都请求，合并后优先用欧洲央行 */
const FX_ECB = ["USD", "HKD", "EUR", "JPY", "GBP", "AUD", "CAD", "SGD", "CHF", "NZD", "KRW", "THB", "MYR", "INR", "ZAR"];
const PHOTO_MAX = 12;              /* 一笔投资最多 12 张，压缩后每张 ~60KB */
const CASH_COLOR = { bank: "var(--brand)", cash: "var(--down)", wechat: "var(--warn)", alipay: "var(--loan)" };
/* 主题：auto 跟随系统，light / dark 手动锁定。CSS 只认 html[data-theme]，这里负责算出来写上去 */
const THEMES = ["auto", "light", "dark"];
const THEME_LABEL = { auto: "跟随系统", light: "浅色", dark: "深色" };
const THEME_BG = { light: "#eef3fb", dark: "#081431" };
function systemDark() {
  return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
}
function resolvedTheme() {
  const t = (state.settings && state.settings.theme) || "dark";
  return t === "light" || t === "dark" ? t : (systemDark() ? "dark" : "light");
}
function applyTheme() {
  const real = resolvedTheme();
  const root = document.documentElement;
  if (root.getAttribute("data-theme") !== real) root.setAttribute("data-theme", real);
  const meta = document.getElementById("metaTheme");
  if (meta) meta.setAttribute("content", THEME_BG[real]);
  const pick = (state.settings && state.settings.theme) || "dark";
  Array.prototype.forEach.call(document.querySelectorAll('#themeSeg input[name="theme"]'), function (r) {
    r.checked = r.value === pick;
  });
  const badge = document.getElementById("themeBadge");
  if (badge) badge.textContent = THEME_LABEL[pick] + (pick === "auto" ? "（现在 " + THEME_LABEL[real] + "）" : "");
}
function setTheme(t) {
  state.settings.theme = THEMES.indexOf(t) >= 0 ? t : "dark";
  applyTheme();
  commit();
}
/* 金额统一两位小数，避免 0.1+0.2 那类浮点尾巴 */
function cash2(n) { return Math.round(num(n) * 100) / 100; }
/* 账户可以是四个内置池之一，也可以是 "bank:<卡片 id>"（钱走某一张具体的银行卡） */
function cashAccountKey(v) {
  const t = String(v == null ? "" : v).trim();
  if (CASH_KEYS.indexOf(t) >= 0) return t;
  return /^bank:[A-Za-z0-9_-]+$/.test(t) ? t : "cash";
}
function cashAccountLabel(k) {
  const t = String(k || "");
  if (t.indexOf("bank:") === 0) {
    const c = bankCardById(t.slice(5));
    return c ? "银行卡 · " + c.name : "银行卡";
  }
  return CASH_LABEL[CASH_KEYS.indexOf(t) >= 0 ? t : "cash"];
}
function bankCardsSum() {
  return cash2((Array.isArray(state.bankCards) ? state.bankCards : []).reduce(function (a, c) { return a + num(c.amount); }, 0));
}
function bankCardById(id) {
  return (Array.isArray(state.bankCards) ? state.bankCards : []).filter(function (c) { return c.id === id; })[0] || null;
}
/* 卡片的合计对齐「银行卡存款」那一格（差额进第一张卡） */
function alignBankCards() {
  const cards = Array.isArray(state.bankCards) ? state.bankCards : [];
  if (!cards.length) return;
  const diff = cash2(num(state.cashParts && state.cashParts.bank) - bankCardsSum());
  if (Math.abs(diff) >= 0.005) cards[0].amount = cash2(num(cards[0].amount) + diff);
}
/* 还没有卡片时补一张「主银行卡」，把当前的银行卡存款装进去 */
function ensureBankCard() {
  if (!Array.isArray(state.bankCards)) state.bankCards = [];
  if (!state.bankCards.length) {
    state.bankCards.push({ id: uid(), name: "主银行卡", amount: cash2(num(state.cashParts && state.cashParts.bank)), note: "" });
  }
  return state.bankCards[0];
}
function cashSum(p) {
  return cash2(CASH_KEYS.reduce(function (a, k) { return a + num(p && p[k]); }, 0));
}
function normCashParts(raw, total) {
  const o = { bank: 0, cash: 0, wechat: 0, alipay: 0 };
  const hasRaw = raw && typeof raw === "object" && !Array.isArray(raw);
  const t = cash2(total);
  CASH_KEYS.forEach(function (k) { o[k] = hasRaw ? cash2(raw[k]) : 0; });
  if (!hasRaw) o.cash = t;                       /* 老数据：整笔都算「现金存款」 */
  o.cash = cash2(o.cash + t - cashSum(o));       /* 差额记到现金：迁移补扣、手改文件、四舍五入都在这里对齐 */
  return o;
}

function normalize(raw) {
  droppedReps = 0;
  migratedReps = 0;
  cashMigrated = 0;
  const s = (raw && typeof raw === "object" && !Array.isArray(raw)) ? raw : {};
  const out = defaultState();
  out.cash = num(s.cash);
  const stRaw = (s.settings && typeof s.settings === "object" && !Array.isArray(s.settings)) ? s.settings : {};
  out.settings = Object.assign({ basis: 365, autoRefresh: true, refreshMinutes: 5 }, stRaw);
  out.settings.refreshMinutes = [1, 5, 15, 30].indexOf(Number(out.settings.refreshMinutes)) >= 0
    ? Number(out.settings.refreshMinutes) : 5;
  out.settings.autoRefresh = out.settings.autoRefresh !== false;
  out.settings.basis = Number(out.settings.basis) === 360 ? 360 : 365;
  out.settings.theme = THEMES.indexOf(stRaw.theme) >= 0 ? stRaw.theme : "dark";
  const bkc = (out.settings.backup && typeof out.settings.backup === "object" && !Array.isArray(out.settings.backup))
    ? out.settings.backup : {};
  out.settings.backup = {
    enabled: bkc.enabled !== false,
    max: [5, 10, 20, 50].indexOf(Number(bkc.max)) >= 0 ? Number(bkc.max) : 10
  };
  const sc = (s.security && typeof s.security === "object" && !Array.isArray(s.security)) ? s.security : {};
  out.security = {
    enabled: !!sc.enabled && typeof sc.hash === "string" && sc.hash.length === 64 && !!sc.salt,
    asked: !!sc.asked,
    salt: String(sc.salt || ""),
    hash: String(sc.hash || ""),
    iter: Math.max(1000, Math.min(1000000, Math.round(num(sc.iter)) || 150000)),
    fails: Math.max(0, Math.round(num(sc.fails))),
    lockUntil: Math.max(0, num(sc.lockUntil)),
    idleMs: [0, 30000, 300000, 3600000].indexOf(Number(sc.idleMs)) >= 0 ? Number(sc.idleMs) : 30000
  };
  /* id 去重：同一条 id 出现两次会让「按 id 编辑」只命中第一条，第二条永远改不到 */
  const seenIds = new Set();
  function takeId(v) {
    /* id 会被拼进 data-id / data-hid 等属性：只留 token 字符，否则一个引号就能把属性截断，
       导致「编辑」变成「新增」、「删除 / 买入 / 卖出」静默失效，甚至注入任意属性 */
    let id = asStr(v).trim().replace(/[^A-Za-z0-9_-]/g, "");
    if (!id || seenIds.has(id)) id = uid();
    seenIds.add(id);
    return id;
  }
  out.holdings = (Array.isArray(s.holdings) ? s.holdings : []).map(function (rawH) {
    const h = (rawH && typeof rawH === "object" && !Array.isArray(rawH)) ? rawH : {};
    const divSeen = new Set();
    const list = (Array.isArray(h.dividends) ? h.dividends : []).map(function (rawD) {
      const d = (rawD && typeof rawD === "object" && !Array.isArray(rawD)) ? rawD : {};
      let did = asStr(d.id).trim();
      if (!did || divSeen.has(did)) did = uid();
      divSeen.add(did);
      return {
        id: did,
        type: ["cash", "reinvest", "bonus"].indexOf(d.type) >= 0 ? d.type : "cash",
        basis: d.basis === "amount" ? "amount" : "perShare",
        perShare: Math.max(0, num(d.perShare)),
        sharesRef: Math.max(0, num(d.sharesRef)),
        amount: Math.max(0, num(d.amount)),
        exDate: isDateStr(d.exDate) ? d.exDate : todayISO(),
        price: Math.max(0, num(d.price)),
        priceSrc: ["api", "current", "cost", "manual", "legacy"].indexOf(d.priceSrc) >= 0 ? d.priceSrc : "manual",
        shares: Math.max(0, num(d.shares)),
        cashBooked: d.cashBooked !== false,
        note: asStr(d.note),
        at: Math.max(0, num(d.at))
      };
    });
    // 旧版只有 tx 里的 div / bonus 流水，首次加载时搬进新结构（金额早已计入，不再重复应用）
    if (!Array.isArray(h.dividends)) {
      (Array.isArray(h.tx) ? h.tx : []).forEach(function (t) {
        if (!t || typeof t !== "object") return;
        if (t.t === "div" && num(t.amount) > 0) {
          list.push({ id: uid(), type: "cash", basis: "amount", perShare: 0, sharesRef: 0,
            amount: num(t.amount), exDate: isDateStr(t.date) ? t.date : todayISO(), price: 0, priceSrc: "legacy",
            shares: 0, cashBooked: false, note: "旧版记录", at: 0 });
        } else if (t.t === "bonus" && num(t.qty) > 0) {
          list.push({ id: uid(), type: "bonus", basis: "amount", perShare: 0, sharesRef: 0,
            amount: 0, exDate: isDateStr(t.date) ? t.date : todayISO(), price: 0, priceSrc: "legacy",
            shares: num(t.qty), cashBooked: false, note: "旧版记录", at: 0 });
        }
      });
    }
    return {
      id: takeId(h.id),
      hidden: !!h.hidden,          /* 只影响显示与合计，记录本身照样导出 */
      kind: ["fund", "stock", "gold"].indexOf(h.kind) >= 0 ? h.kind : "fund",
      code: asStr(h.code),
      name: asStr(h.name),
      shares: Math.max(0, num(h.shares)),
      cost: Math.max(0, num(h.cost)),
      price: Math.max(0, num(h.price)),
      realized: num(h.realized),
      priceDate: isDateStr(h.priceDate) ? h.priceDate : "",
      priceAt: Math.max(0, num(h.priceAt)),
      pct: h.pct == null || h.pct === "" || !isFinite(Number(h.pct)) ? null : Number(h.pct),
      /* 昨净值（前一交易日）：日涨跌靠它算，必须跟着存，否则刷新一次页面就没了 */
      prevPrice: Math.max(0, num(h.prevPrice)),
      prevDate: isDateStr(h.prevDate) ? h.prevDate : "",
      failMsg: asStr(h.failMsg),
      quoteSrc: asStr(h.quoteSrc),
      quoteNote: asStr(h.quoteNote),
      source: ["auto", "manual", "fail"].indexOf(h.source) >= 0 ? h.source : "manual",
      mmf: h.mmf === true || h.mmf === 1 || h.mmf === "1" || h.mmf === "true",
      moneyPer10k: h.moneyPer10k == null || h.moneyPer10k === "" ? null : num(h.moneyPer10k),
      /* 货币基金：累计已赚但还没结转进已实现盈亏的万份收益（元），以及「已经计到哪一天」 */
      mmfAccrued: Math.max(0, num(h.mmfAccrued)),
      mmfLastDate: isDateStr(h.mmfLastDate) ? h.mmfLastDate : "",
      note: asStr(h.note),
      updatedAt: Math.max(0, num(h.updatedAt)),
      divMode: h.divMode === "reinvest" ? "reinvest" : "cash",
      dividends: list,
      /* 买卖流水：t/qty/price/fee/date 是账目本身，account/cashId 记住这笔钱走的哪张卡、
         对应哪条收支记录（改流水时靠它把收支记录一起改掉） */
      tx: (Array.isArray(h.tx) ? h.tx : [])
        .filter(function (t) { return t && typeof t === "object" && !Array.isArray(t); })
        .map(function (t) {
          return Object.assign({}, t, {
            id: asStr(t.id) || uid(),
            t: t.t === "sell" ? "sell" : "buy",
            qty: Math.max(0, num(t.qty)), price: Math.max(0, num(t.price)), fee: Math.max(0, num(t.fee)),
            date: isDateStr(t.date) ? t.date : "",
            note: asStr(t.note), account: asStr(t.account), cashId: asStr(t.cashId)
          });
        })
        .filter(function (t) { return t.qty > 0 && t.price > 0; })
    };
  });
  const lk = (stRaw.link && typeof stRaw.link === "object" && !Array.isArray(stRaw.link)) ? stRaw.link : {};
  out.settings.link = {
    name: asStr(lk.name),
    hash: asStr(lk.hash),
    at: Math.max(0, num(lk.at)),
    dirty: lk.dirty === true
  };
  out.trace = (Array.isArray(s.trace) ? s.trace : []).filter(function (t) {
    return t && typeof t === "object" && !Array.isArray(t) && typeof t.json === "string";
  }).slice(-30).map(function (t) {
    return {
      id: asStr(t.id) || uid(), at: Math.max(0, num(t.at)),
      kind: (t.kind === "deposit" || t.kind === "loan") ? t.kind : "holding",
      recordId: asStr(t.recordId),
      side: asStr(t.side) || "旧版",
      label: asStr(t.label),
      json: t.json
    };
  });
  out.deposits = (Array.isArray(s.deposits) ? s.deposits : []).map(function (rawD) {
    const d = (rawD && typeof rawD === "object" && !Array.isArray(rawD)) ? rawD : {};
    return {
      id: takeId(d.id),
      hidden: !!d.hidden,
      bank: asStr(d.bank) || "其他",
      product: asStr(d.product),
      principal: Math.max(0, num(d.principal)),
      rate: Math.max(0, num(d.rate)),
      startDate: isDateStr(d.startDate) ? d.startDate : todayISO(),
      termValue: Math.max(1, Math.round(num(d.termValue) || 12)),
      termUnit: ["month", "year", "day"].indexOf(d.termUnit) >= 0 ? d.termUnit : "month",
      compound: !!d.compound,
      earlyDate: isDateStr(d.earlyDate) ? d.earlyDate : "",
      earlyRate: d.earlyRate == null || d.earlyRate === "" ? 0.35 : Math.max(0, num(d.earlyRate)),
      /* 扣款 / 到期入账账户与入账时间必须存下来：丢了就会「入账算到现金存款」、
         而且重开 App 后 maturedAt 消失，同一笔定存会被再算一次本金、还能再入账一次 */
      cashAccount: asStr(d.cashAccount),
      matureAccount: asStr(d.matureAccount),
      maturedAt: isDateStr(d.maturedAt) ? d.maturedAt : "",
      note: asStr(d.note),
      updatedAt: Math.max(0, num(d.updatedAt))
    };
  });
  /* 借出款：每条下面挂 repayments[]（一笔借款可以分多次还） */
  out.borrowings = normDebts(s.borrowings);
  out.collections = normCollects(s.collections);
  out.reimbursements = normReimbs(s.reimbursements);   /* .117 缺字段自动补空，老备份照常导入 */
  out.reimbProjects = normReimbProjects(s.reimbProjects);   /* .119 报销项目独立台账 */
  out.reimbProjectsMigrated = s.reimbProjectsMigrated === true;   /* 迁移只做一次 */
  /* 旧版本的借款借出去时没扣现金：标记一下，等 out.loans 建好后一次性补扣 */
  const unbooked = new Set();
  (Array.isArray(s.loans) ? s.loans : []).forEach(function (rl, i) {
    if (rl && typeof rl === "object" && !Array.isArray(rl) && rl.cashBooked === undefined) unbooked.add(i);
  });
  out.loans = (Array.isArray(s.loans) ? s.loans : []).map(function (rawL) {
    const l = (rawL && typeof rawL === "object" && !Array.isArray(rawL)) ? rawL : {};
    const repSeen = new Set();
    /* 一条还款记录只记一种钱：kind = "principal"（还款金额，只记本金）| "interest"（已付利息）。
       两个入口各自新增、各自编辑删除，所以每条从结构上就不可能同时带两个金额。 */
    const reps = [];
    (Array.isArray(l.repayments) ? l.repayments : []).forEach(function (rawR) {
      const r = (rawR && typeof rawR === "object" && !Array.isArray(rawR)) ? rawR : {};
      function takeRid() {
        let rid = asStr(r.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
        if (!rid || repSeen.has(rid)) rid = uid();
        repSeen.add(rid);
        return rid;
      }
      const rdate = isDateStr(r.date) ? r.date : todayISO();
      const rnote = asStr(r.note);
      /* 新结构：kind + amount */
      if (r.kind === "principal" || r.kind === "interest") {
        const amt = Math.max(0, num(r.amount));
        /* 本金记录必须 > 0；利息记录允许 0（校验就是这么放的），不能在这里丢掉，
           否则存进去的 0 元利息刷新后消失、列表里看不见、更删不掉 */
        if (!isFinite(amt) || (r.kind === "principal" && amt <= 0)) { droppedReps++; return; }
        reps.push({ id: takeRid(), kind: r.kind, amount: amt, date: rdate, note: rnote });
        return;
      }
      /* 老结构 {amount, interest}：amount 是「本金 + 利息」的合计 → 拆成本金 = amount − interest；
         中间结构 {principal, interest}：两栏平级 → 各拆一条。两条合起来金额与未还本金分毫不变。 */
      let rp, ri;
      if (r.principal === undefined && r.amount !== undefined) {
        const amt = Math.max(0, num(r.amount));
        ri = Math.min(Math.max(0, num(r.interest)), amt);
        rp = Math.max(0, amt - ri);
      } else {
        rp = Math.max(0, num(r.principal));
        ri = Math.max(0, num(r.interest));
      }
      if (!isFinite(rp) || !isFinite(ri)) { droppedReps++; return; }
      if (rp <= 0 && ri <= 0) { droppedReps++; return; }
      if (rp > 0) reps.push({ id: takeRid(), kind: "principal", amount: rp, date: rdate, note: rnote });
      if (ri > 0) reps.push({ id: takeRid(), kind: "interest", amount: ri, date: rdate, note: rnote });
      migratedReps++;
    });
    return {
      id: takeId(l.id),
      hidden: !!l.hidden,
      borrower: asStr(l.borrower),
      amount: Math.max(0, num(l.amount)),
      startDate: isDateStr(l.startDate) ? l.startDate : todayISO(),
      termValue: Math.max(1, Math.round(num(l.termValue) || 12)),
      termUnit: ["month", "year", "day"].indexOf(l.termUnit) >= 0 ? l.termUnit : "month",
      rate: Math.max(0, Math.min(LOAN_MAX_RATE, num(l.rate))),
      rateUnit: l.rateUnit === "month" ? "month" : (l.rateUnit === "day" ? "day" : "year"),
      phone: asStr(l.phone),
      overdueRate: Math.max(0, Math.min(LOAN_MAX_RATE, num(l.overdueRate))),
      photos: (Array.isArray(l.photos) ? l.photos : []).filter(function (x) { return x && x.data; }).slice(0, 12)
        .map(function (x) { return { id: asStr(x.id) || uid(), data: asStr(x.data), name: asStr(x.name), at: num(x.at) }; }),
      repayments: reps,
      note: asStr(l.note),
      updatedAt: Math.max(0, num(l.updatedAt)),
      cashBooked: l.cashBooked !== false,
      cashAccount: (function (v) { v = asStr(v); return (CASH_KEYS.indexOf(v) >= 0 || /^bank:.+/.test(v)) ? v : ""; })(l.cashAccount)
    };
  });
  /* 投资：项目 + 逐笔分红。分红必须 > 0，日期必须合法 */
  out.investments = (Array.isArray(s.investments) ? s.investments : []).map(function (rawI) {
    const it = (rawI && typeof rawI === "object" && !Array.isArray(rawI)) ? rawI : {};
    const seen = new Set();
    const divs = [];
    (Array.isArray(it.dividends) ? it.dividends : []).forEach(function (rawD) {
      const dv = (rawD && typeof rawD === "object" && !Array.isArray(rawD)) ? rawD : {};
      const amt = num(dv.amount);
      if (!isFinite(amt) || amt <= 0) return;
      let did = asStr(dv.id).trim().replace(/[^A-Za-z0-9_-]/g, "");
      if (!did || seen.has(did)) did = uid();
      seen.add(did);
      const dcur = FX_CODES.indexOf(asStr(dv.currency)) >= 0 ? asStr(dv.currency) : "";
      divs.push({ id: did, amount: amt, date: isDateStr(dv.date) ? dv.date : todayISO(),
        currency: dcur, fxRate: dcur && dcur !== "CNY" ? Math.max(0, num(dv.fxRate)) : 1, note: asStr(dv.note),
        cashAccount: asStr(dv.cashAccount) });
    });
    divs.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    /* 追投：和分红一样逐笔记，本金 = 首笔 + 所有追投 */
    const addons = [];
    (Array.isArray(it.addons) ? it.addons : []).forEach(function (rawA) {
      const av = (rawA && typeof rawA === "object" && !Array.isArray(rawA)) ? rawA : {};
      const amt = num(av.amount);
      if (!isFinite(amt) || amt <= 0) return;
      const acur = FX_CODES.indexOf(asStr(av.currency)) >= 0 ? asStr(av.currency) : "";
      addons.push({ id: asStr(av.id) || uid(), amount: amt, date: isDateStr(av.date) ? av.date : todayISO(),
        currency: acur, fxRate: acur && acur !== "CNY" ? Math.max(0, num(av.fxRate)) : 1, note: asStr(av.note) });
    });
    /* 照片：只存压缩后的 dataURL，超过 12 张或多到超额的直接丢掉，避免撑爆 localStorage */
    const photos = [];
    (Array.isArray(it.photos) ? it.photos : []).forEach(function (rawP) {
      const ph = (rawP && typeof rawP === "object" && !Array.isArray(rawP)) ? rawP : {};
      const data = typeof ph.data === "string" ? ph.data : "";
      if (!/^data:image\//.test(data) || photos.length >= PHOTO_MAX) return;
      photos.push({ id: asStr(ph.id) || uid(), data: data, name: asStr(ph.name), at: Math.max(0, num(ph.at)) });
    });
    const cur = FX_CODES.indexOf(asStr(it.currency)) >= 0 ? asStr(it.currency) : "CNY";
    return {
      id: takeId(it.id),
      hidden: !!it.hidden,
      project: asStr(it.project),
      date: isDateStr(it.date) ? it.date : todayISO(),
      amount: Math.max(0, num(it.amount)),
      currency: cur,
      fxRate: cur === "CNY" ? 1 : (num(it.fxRate) > 0 ? num(it.fxRate) : 0),
      contact: asStr(it.contact),
      phone: asStr(it.phone),
      dividends: divs,
      addons: addons,
      /* 回款本金：每笔都是「拿回来的本金」，不参与分红口径 */
      repays: (Array.isArray(it.repays) ? it.repays : []).map(function (x) {
        return { id: asStr(x && x.id) || uid(), amount: Math.max(0, num(x && x.amount)),
          date: isDateStr(x && x.date) ? x.date : todayISO(), note: asStr(x && x.note),
          cashAccount: asStr(x && x.cashAccount) };
      }),
      photos: photos,
      note: asStr(it.note),
      updatedAt: Math.max(0, num(it.updatedAt))
    };
  });
  /* 现金收支流水：只有「记一笔」能改四个账户，每笔都留在这里可查可删 */
  out.cashLog = (Array.isArray(s.cashLog) ? s.cashLog : []).map(function (rawC) {
    const c = (rawC && typeof rawC === "object" && !Array.isArray(rawC)) ? rawC : {};
    return {
      id: asStr(c.id) || uid(),
      kind: c.kind === "out" ? "out" : "in",
      amount: Math.max(0, num(c.amount)),
      account: cashAccountKey(asStr(c.account)),
      date: isDateStr(c.date) ? c.date : todayISO(),
      note: asStr(c.note),
      /* 由买卖/追投自动生成的记录：不能单独删，只能在源头改 */
      locked: c.locked === true,
      ref: (c.ref && typeof c.ref === "object" && !Array.isArray(c.ref) && asStr(c.ref.id))
        ? { kind: asStr(c.ref.kind), id: asStr(c.ref.id), txId: asStr(c.ref.txId) } : null,
      updatedAt: Math.max(0, num(c.updatedAt))
    };
  }).filter(function (x) { return x.amount > 0; });
  /* 补扣一次：旧借款的未还本金本来就在现金里，不扣就等于同一笔钱算两次 */
  if (unbooked.size) {
    let cashOut = 0;
    /* 这里不能调 loanCalc：它读 state.settings，而 normalize 正跑在 let state = load() 里面 */
    out.loans.forEach(function (l, i) {
      if (!unbooked.has(i)) return;
      const repaid = (l.repayments || []).reduce(function (a, x) { return a + (x.kind === "principal" ? num(x.amount) : 0); }, 0);
      cashOut += Math.max(0, Math.max(0, num(l.amount)) - repaid);
    });
    if (cashOut > 0.004) {
      out.cash = Math.round((num(out.cash) - cashOut) * 100) / 100;
      cashMigrated = cashOut;
    }
  }
  /* v2：万份收益从「挂在 mmfAccrued 上等卖出再结转」改成「当日就折成份额」。
     旧版数据里那份收益还没折进份额，这里一次性补进去，只补一次（v 已经是 2 就不再动） */
  if (num(s.v) < 2) {
    out.holdings.forEach(function (h) {
      if (h.mmf && num(h.mmfAccrued) > 0) {
        h.shares = Math.max(0, num(h.shares) + num(h.mmfAccrued));
        h.mmfAccrued = 0;
      }
    });
  }
  /* v6：货币基金万份收益折成份额时，旧版只加份额不加成本，成本价被越摊越低（如 1.0000 → 0.9991）。
     净值恒为 1，折进来的收益本应像红利再投资一样同步进成本和已实现，成本价才会保持在买入价。
     这里一次性把「已折进份额却没进成本」的收益（= 市值 − 成本）补回成本与已实现，累计收益不变。只补一次。 */
  if (num(s.v) < 6) {
    out.holdings.forEach(function (h) {
      if (!h.mmf) return;
      const sh = Math.max(0, num(h.shares)), cost = Math.max(0, num(h.cost));
      const gap = sh - cost;   // 货币基金净值恒为 1：市值 = 份额，差额就是折进来却没进成本的收益
      if (gap > 0.005) {
        h.cost = Math.max(0, cost + gap);
        h.realized = num(h.realized) + gap;
      }
    });
  }
  /* 现金合计与四格明细对齐（放在补扣之后，差额自然落到「现金存款」） */
  out.cash = cash2(out.cash);
  out.cashParts = normCashParts(s.cashParts, out.cash);
  /* 银行卡明细：Σ 卡片 = 银行卡存款。老数据只有一格总数，就补一张「主银行卡」，
     以后加卡、改金额都只动卡片，总数在 save() 里自动对齐 */
  out.bankCards = (Array.isArray(s.bankCards) ? s.bankCards : []).map(function (rawB) {
    const b = (rawB && typeof rawB === "object" && !Array.isArray(rawB)) ? rawB : {};
    return { id: asStr(b.id) || uid(), name: asStr(b.name) || "未命名卡", amount: cash2(num(b.amount)), note: asStr(b.note) };
  });
  if (!out.bankCards.length && Math.abs(num(out.cashParts.bank)) >= 0.005) {
    out.bankCards = [{ id: uid(), name: "主银行卡", amount: cash2(out.cashParts.bank), note: "" }];
  }
  if (out.bankCards.length) {
    /* 卡片是明细、银行卡存款是总数：以总数为准，差额记到第一张卡上 */
    const diff = cash2(num(out.cashParts.bank) - out.bankCards.reduce(function (a, b) { return a + num(b.amount); }, 0));
    if (Math.abs(diff) >= 0.005) out.bankCards[0].amount = cash2(num(out.bankCards[0].amount) + diff);
  }
  /* 人民币汇率：1 单位外币 = ? 元，只存最近一次拉到的 */
  const fxRaw = (s.fx && typeof s.fx === "object" && !Array.isArray(s.fx)) ? s.fx : {};
  const fxRates = {};
  FX_CODES.forEach(function (c) {
    if (c === "CNY") return;
    const v = num(fxRaw.rates && fxRaw.rates[c]);
    if (v > 0) fxRates[c] = v;
  });
  out.fx = { at: Math.max(0, num(fxRaw.at)), base: "CNY", rates: fxRates };
  out.v = 6;
  return out;
}

/* ============ 计算缓存层（v2026-11-20.110）============
   一句话：同一个数只算一次。
   整份数据在一处改（save 落盘那一刻）就把 DATA_REV 加一，下面几张表整体作废；
   「今天」跨天、或者改了计息基准（360/365），也自动作废（这两个都在 calcRev 的键里）。
   卡片、列表、总览统计格、明细弹窗、收益日历读的都是同一份结果，所以不可能出现
   「列表一个数、总览另一个数」。 */
let DATA_REV = 0, CALC_REV = "", CALC_MEMO = null;
function bumpCalc() { DATA_REV++; CALC_REV = ""; CALC_MEMO = null; }
function calcRev() {
  /* 依赖只有三样：数据版本、今天、计息基准。别的都不影响任何派生值 */
  return DATA_REV + "|" + todayISO() + "|" + (state && state.settings && state.settings.basis === 360 ? 360 : 365);
}
function calcMemo() {
  const r = calcRev();
  if (!CALC_MEMO || CALC_REV !== r) {
    CALC_REV = r;
    CALC_MEMO = { hold: new Map(), dep: new Map(), loan: new Map(), div: new Map(), agg: new Map() };
  }
  return CALC_MEMO;
}
function memoOf(bucket, key, make) {
  const m = calcMemo()[bucket];
  let v = m.get(key);
  if (v === undefined) { v = make(); m.set(key, v); }
  return v;
}
/* 只给「有 id 的真实记录」记缓存：表单里临时拼的对象没有 id，直接现算，绝不缓存 */
function recKey(x) { return (x && typeof x.id === "string" && x.id) ? x.id : ""; }

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    const st = raw ? normalize(JSON.parse(raw)) : defaultState();
  reimbMigratedCount = migrateReimbProjects(st);   /* .119 老报销项目一次性迁移，首屏提示 */
  if (reimbMigratedCount > 0) { try { localStorage.setItem(LS_KEY, JSON.stringify(st)); } catch (e) {} }   /* 立即落盘，保证只迁移一次 */
    if (reimbMigratedCount > 0) {
    const rm = reimbMigratedCount;
    setTimeout(function () { toast(rm + " 笔报销垫付的项目已迁成独立报销项目，与项目款项不再关联"); }, 5600);
  }
  if (droppedReps > 0) {
      const n = droppedReps;
      setTimeout(function () { toast(n + " 条还款记录的金额无效（本金必须大于 0），已忽略"); }, 1500);
    }
    if (migratedReps > 0) {
      const m = migratedReps;
      setTimeout(function () { toast(m + " 条老还款记录已拆成「还款（本金）」「已付利息」两条，总金额与未还本金不变"); }, 3200);
    }
    if (cashMigrated > 0) {
      const cm = cashMigrated;
      setTimeout(function () {
        toast("借款改为从现金里扣：已把旧借款未还的本金 " + money(cm) + " 从现金余额里扣掉，总资产不变");
      }, 4800);
    }
    return st;
  } catch (e) {
    console.warn("读取本地数据失败", e);
    return defaultState();
  }
}
let state = load();
/* 最近一次落盘的完整 JSON：快照/广播/远程写回共用，避免重复序列化整份数据 */
let LAST_JSON = "";
function save() {
  /* 现金合计与四格明细对齐：不管是谁（导入、同步、控制台、以后新增的功能）直接改了 state.cash，
     落盘前一定让两者相等，界面上永远不会出现「四格加起来不等于合计」 */
  state.cash = cash2(state.cash);
  state.cashParts = normCashParts(state.cashParts, state.cash);
  /* 卡片的合计必须等于「银行卡存款」：以总数为准，差额记到第一张卡。
     卡片自己改金额时走的是 cashDelta（总数跟着变），所以这里不会悄悄改总资产 */
  alignBankCards();
  /* 数据在这里定型：所有派生数（合计、卡片、明细、日历）一次作废，下次读取重算一遍 */
  bumpCalc();
  try { state.settings.savedAt = new Date().toISOString(); } catch (e) {}
  if (!skipDirtyMark && state.settings.link && state.settings.link.name) state.settings.link.dirty = true;   // 有改动待写回
  /* 整份 state 只序列化一次：快照、跨标签广播、NAS 写回都复用这一个字符串。
     以前一次 save() 要 stringify 三四遍，带照片时（几百 KB 到几 MB）光这一步就是十几毫秒。 */
  let json = "";
  try { json = JSON.stringify(state); } catch (e) { json = ""; }
  LAST_JSON = json;
  try { if (json) localStorage.setItem(LS_KEY, json); }
  catch (e) { console.warn(e); toast("保存失败：浏览器存储不可用"); }
  scheduleSnapshot();   // 每次写入后尝试存快照（内部去重，锁屏时跳过）
  broadcastChange();    // 通知同一网址的其他窗口/标签页
  queueRemoteSave();    // 有同源的 NAS 接口就顺手写回容器数据目录（没有就只存本机）
}

/* ============ 存储适配：同源接口优先，没有接口就退回 localStorage ============
   同一个 html 有两种跑法：
   - 单文件版（双击打开 / 静态托管）：没有 /api，读写全在浏览器 localStorage，行为与以前完全一致；
   - NAS Docker 版：容器在同一个域名下提供 /api/state，打开页面先读接口，改动 400ms 防抖写回，
     数据落在挂载出去的数据目录里，换浏览器、清缓存都不丢。
   接口挂了不锁死：继续用本机缓存，并在设置页写明「写入 NAS 失败」。 */
const REMOTE = { mode: "local", timer: null, lastOk: 0, lastErr: "", loaded: false };
function queueRemoteSave() {
  if (REMOTE.mode !== "server") return;
  clearTimeout(REMOTE.timer);
  REMOTE.timer = setTimeout(function () { pushRemoteState(); }, 400);
}
async function pushRemoteState() {
  try {
    const r = await fetch("/api/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      /* 用 save() 里已经序列化好的那份，不再重算一遍 */
      body: '{"v":5,"state":' + (LAST_JSON || JSON.stringify(state)) + "}"
    });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json();
    if (!j || !j.ok) throw new Error((j && j.error) || "接口返回失败");
    REMOTE.lastOk = Date.now(); REMOTE.lastErr = "";
  } catch (e) {
    REMOTE.lastErr = String((e && e.message) || e);
    toast("写入 NAS 失败，数据仍保存在本机");
  }
  paintStoreBadge();
}
function paintStoreBadge() {
  const box = $("#storeBadge");
  if (!box) return;
  if (REMOTE.mode === "server") {
    box.innerHTML = REMOTE.lastErr
      ? '<b class="down">NAS 接口写入失败</b><span class="hint">' + esc(REMOTE.lastErr) + "；数据仍在本机缓存里，恢复后会自动重写</span>"
      : '<b class="up">数据存在 NAS 上</b><span class="hint">' +
        (REMOTE.lastOk ? "上次保存 " + new Date(REMOTE.lastOk).toLocaleTimeString("zh-CN", { hour12: false }) : "已连接，等待写入") +
        " · 容器数据目录挂载在宿主机，换浏览器/清缓存都不丢</span>";
  } else {
    box.innerHTML = '<b>数据存在本机浏览器</b><span class="hint">当前没有同源的 NAS 接口（单文件版就是这样），清理浏览器数据会丢；重要节点记得「导出 JSON」</span>';
  }
}
async function initRemoteStore() {
  /* 健康检查与读 state 并行发出：NAS 上每趟往返都要几十到几百毫秒，
     串行等 health 完再读 state 是白等一个 RTT。锁屏时读回的 state 先放进内存，
     解锁原地还原 DOM 后由 finishBoot()->render() 画出来。 */
  const healthP = fetch("/api/health", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  const stateP = fetch("/api/state", { cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
  let ok = false;
  try { const j = await healthP; ok = !!(j && j.ok); } catch (e) { ok = false; }
  if (!ok) { REMOTE.mode = "local"; paintStoreBadge(); return; }
  REMOTE.mode = "server";
  try {
    const j = await stateP;
    if (!j) throw new Error("读取 state 失败");
    if (!j || !j.ok) throw new Error((j && j.error) || "接口返回失败");
    if (j.state && typeof j.state === "object") {
      state = normalize(j.state);
      migrateReimbProjects(state);   /* .119 远程 NAS 老数据也一次性迁移 */
      REMOTE.loaded = true;
      REMOTE.lastOk = Date.now();
      try { render(); } catch (e) { /* 锁屏时渲染失败无所谓 */ }
    } else {
      /* 容器里还没有数据：把本机现有内容作为初始值写上去，避免一进来是空的 */
      await pushRemoteState();
    }
  } catch (e) {
    REMOTE.lastErr = String((e && e.message) || e);
  }
  paintStoreBadge();
}
function commit() {
  /* 每次成功落盘就清掉「失败回滚」快照：否则下一次被拒的操作会把这份旧快照盖回去，
     把中间几次成功的改动一起回滚掉（先记一笔再记一笔超额支出，前一笔就白记了） */
  CASH_TX = null;
  /* 成功落盘说明余额已经够了，之前那次「余额不足」的待办提示一并作废，
     否则它会在这笔之后弹出来，看着像这笔也没保存成功 */
  CASH_SHORT.v = null;
  save();
  render();
}

/* ============ 计算 ============ */
/* 单利 / 复利的唯一表达式：定存卡片、累计收益、收益日历逐日差分全部调它，
   同一个 P、r、天数必然得出同一个数（以前日历里是自己另抄一遍） */
function depInterest(P, r, basis, compound, days) {
  if (days <= 0 || P <= 0 || r <= 0) return 0;
  if (!compound) return P * r * days / basis;
  const n = Math.floor(days / basis);
  const frac = (days - n * basis) / basis;
  return P * (Math.pow(1 + r, n) * (1 + r * frac) - 1);
}
/* 同一笔存款、同一天，不管被问几遍都只算一次 */
function depositCalc(dep, todayStr) {
  const today = todayStr || todayISO();
  const key = recKey(dep);
  if (!key) return depositCalcRaw(dep, today);
  return memoOf("dep", key + "@" + today, function () { return depositCalcRaw(dep, today); });
}
function depositCalcRaw(dep, todayStr) {
  const basis = state.settings.basis === 360 ? 360 : 365;
  const today = todayStr || todayISO();
  const maturity = addTerm(dep.startDate, dep.termValue, dep.termUnit);
  const totalDays = Math.max(0, daysBetween(dep.startDate, maturity));
  const passed = daysBetween(dep.startDate, today);
  const elapsed = Math.min(Math.max(passed, 0), totalDays);
  const r = num(dep.rate) / 100;
  const P = num(dep.principal);
  const interest = function (days) { return depInterest(P, r, basis, !!dep.compound, days); };
  // 提前支取：利息改按支取日 + 活期利率重算，并在支取日封顶，不再增长
  const earlyStr = /^\d{4}-\d{2}-\d{2}$/.test(dep.earlyDate || "") ? dep.earlyDate : "";
  if (earlyStr && daysBetween(dep.startDate, earlyStr) >= 0 && daysBetween(earlyStr, maturity) > 0) {
    const earlyDays = Math.max(0, daysBetween(dep.startDate, earlyStr));
    const er = Math.max(0, num(dep.earlyRate)) / 100;
    const earlyInterest = (P > 0 && er > 0) ? P * er * earlyDays / basis : 0;
    return {
      maturity, totalDays, elapsed: earlyDays,
      remaining: 0,
      accrued: earlyInterest, interest: earlyInterest,
      matured: true, early: true, earlyDate: earlyStr, earlyDays, earlyRate: num(dep.earlyRate),
      progress: totalDays > 0 ? Math.min(1, Math.max(0, earlyDays / totalDays)) : 1,
      basis
    };
  }
  return {
    maturity, totalDays, elapsed,
    remaining: Math.max(0, totalDays - Math.max(passed, 0)),
    accrued: interest(elapsed),
    interest: interest(totalDays),
    matured: passed >= totalDays,
    early: false,
    progress: totalDays > 0 ? Math.min(1, Math.max(0, passed / totalDays)) : 1,
    basis
  };
}
/* 借出款计算：未还本金 + 按「未还本金分段」算到今天的单利利息 */
/* 利率单位：只存用户填的那个数 + 单位，年化在算的时候乘 12，展示时写清是年还是月 */
function annualRateOf(x) {
  const u = x && x.rateUnit;
  return Math.max(0, num(x && x.rate)) * (u === "month" ? 12 : (u === "day" ? 365 : 1));
}
function rateText(x) {
  const u = (x && x.rateUnit) === "month" ? "月利率" : ((x && x.rateUnit) === "day" ? "日利率" : "年利率");
  const a = num(x && x.rate).toFixed(2) + "%";
  return u + " " + a + ((x && x.rateUnit) && x.rateUnit !== "year" ? "（年化 " + annualRateOf(x).toFixed(2) + "%）" : "");
}
/* 同一笔借款、同一天只算一次：分段计息要遍历全部还款记录，是这一层里最贵的单笔计算 */
function loanCalc(l, todayStr) {
  const today = todayStr || todayISO();
  const key = recKey(l);
  if (!key) return loanCalcRaw(l, today);
  return memoOf("loan", key + "@" + today, function () { return loanCalcRaw(l, today); });
}
function loanCalcRaw(l, todayStr) {
  const basis = state.settings.basis === 360 ? 360 : 365;
  const today = todayStr || todayISO();
  const maturity = addTerm(l.startDate, l.termValue, l.termUnit);
  const totalDays = Math.max(0, daysBetween(l.startDate, maturity));
  const r = annualRateOf(l) / 100;
  const P = Math.max(0, num(l.amount));
  /* 一条记录一种钱：kind=principal 只冲本金，kind=interest 只累计利息，两条互不影响 */
  const isP = function (x) { return x.kind !== "interest"; };
  const reps = (Array.isArray(l.repayments) ? l.repayments : [])
    .filter(function (x) {
      if (!x || !isDateStr(x.date)) return false;
      /* 利息允许 0（要可见、可删），本金必须 > 0 */
      return x.kind === "interest" ? num(x.amount) >= 0 : num(x.amount) > 0;
    })
    .map(function (x) {
      return { id: x.id, kind: isP(x) ? "principal" : "interest", amount: Math.max(0, num(x.amount)), date: x.date, note: asStr(x.note) };
    })
    .sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  const repaidPrincipal = reps.reduce(function (a, x) { return a + (isP(x) ? x.amount : 0); }, 0);   // 已还本金
  const interestPaid = reps.reduce(function (a, x) { return a + (isP(x) ? 0 : x.amount); }, 0);       // 已收利息
  const repaid = repaidPrincipal;
  const receivedCash = repaidPrincipal + interestPaid;                                                // 实际收款 = 本金 + 利息
  const balance = Math.max(0, P - repaidPrincipal);
  let interest = 0, bal = P, from = l.startDate;
  reps.concat([{ kind: "principal", amount: 0, date: maturity }]).forEach(function (x) {
    let to = x.date < maturity ? x.date : maturity;   // 未来日期的记录不计息，最多算到到期日
    if (to < from) to = from;                       // 早于借款日的记录也不倒算
    if (bal > 0 && r > 0 && to > from) interest += bal * r * daysBetween(from, to) / basis;
    if (isP(x)) bal = Math.max(0, bal - x.amount);
    from = to;
  });
  /* 到期不还继续计息：上面那段按原利率一直算到今天，所以「本金没还清」利息就不断涨；
     填了逾期利率时，把逾期这段的差额补成逾期利率（不是另加一笔，避免同一段重复计息） */
  const odRate = Math.max(0, num(l.overdueRate)) / 100;
  const odDays = (today > maturity && balance > 0.004) ? Math.max(0, daysBetween(maturity, today)) : 0;
  const effOdRate = odRate > 0 ? odRate : r;      /* 没填逾期利率就沿用原利率，继续计息 */
  const penalty = odDays > 0 ? balance * effOdRate * odDays / basis : 0;   /* 到期后按逾期利率继续计息 */
  /* 应收利息 = 按未还本金分段计息后相加（还一次本金就重新分段），再减掉已经付掉的利息。
     例：10000 元 12 个月 1.75%，2 个月后还 2000 → 10000×1.75%×2/12 + 8000×1.75%×10/12 */
  const wholeInterest = interest;
  const interestDue = Math.max(0, interest + penalty - interestPaid);
  const overdueDays = (today > maturity && balance > 0.004) ? Math.max(0, daysBetween(maturity, today)) : 0;
  return {
    maturity, totalDays, repaid, repaidPrincipal, interestPaid, receivedCash, balance, interest, interestDue, wholeInterest, basis,
    total: balance + interestDue,
    overpaid: Math.max(0, repaidPrincipal - P), penalty: penalty, overdueRate: num(l.overdueRate),
    overdueDays, matured: today >= maturity,
    progress: totalDays > 0 ? Math.min(1, Math.max(0, daysBetween(l.startDate, today) / totalDays)) : (balance > 0 ? 1 : 0),
    repayCount: reps.length,
    principalCount: reps.filter(isP).length,
    interestCount: reps.filter(function (x) { return !isP(x); }).length,
    reps: reps
  };
}
/* 持仓的市值/盈亏：一次算好给所有地方用（总览、持仓卡片、资产分布、收益日历） */
function holdingStats(h) {
  const key = recKey(h);
  if (!key) return holdingStatsRaw(h);
  return memoOf("hold", key, function () { return holdingStatsRaw(h); });
}
function holdingStatsRaw(h) {
  const shares = num(h.shares), cost = num(h.cost);
  const price = num(h.price);
  const cur = h.cur || curOfCode(h.code);
  /* 美股 / 港股：现价是美元 / 港币，市值要按汇率折成人民币；人民币资产 rate = 1 */
  const rate = curRate(cur);
  const mv = shares * price * rate;
  /* 货币基金净值恒为 1：每天赚到的钱在 applyQuote 里就折成份额了（份额 × 1 就是它的钱），
     这里不能再额外加一笔，否则同一份收益算两次 */
  const mmfAccrued = Math.max(0, num(h.mmfAccrued));
  const pl = mv - cost;
  const cps = shares > 0 ? cost / shares : 0;
  const plPct = cost > 0 ? pl / cost * 100 : 0;
  /* 日涨跌 = (今净值 − 昨净值) ÷ 昨净值。昨净值由行情接口一起带回来（fund 取倒数第二行、股票取昨收），
     接口没给就退回它自带的日增长率；两者都没有才是 null（显示「—」），绝不拿旧百分比配新价格 */
  const prev = num(h.prevPrice);
  let dayPct = null;
  /* 已经清仓（0 份）就没有「日涨跌」可言：留着旧百分比等于给一条空记录报涨跌 */
  if (shares > 0) {
    if (prev > 0 && isFinite(price) && price > 0) dayPct = (price - prev) / prev * 100;
    else if (h.pct != null && isFinite(Number(h.pct))) dayPct = Number(h.pct);
  }
  const dayChg = (prev > 0 && isFinite(price) && price > 0) ? (price - prev) : null;
  return { shares, cost, price, mv, pl, cps, plPct, mmfAccrued: mmfAccrued, realized: num(h.realized), cur: cur, rate: rate, dayChg: dayChg,
    /* 没有价格（刚建仓 / 一直没取到行情）不能按 0 算：否则市值 0、盈亏 −成本，等于凭空报一个 −100% */
    hasPrice: isFinite(price) && price > 0,
    prevPrice: prev > 0 ? prev : null, dayPct: dayPct };
}
/* ============ 分红：统计与记账 ============ */
function dividendList(h) {
  if (!Array.isArray(h.dividends)) h.dividends = [];
  return h.dividends;
}
function divStats(h) {
  const key = recKey(h);
  if (!key) return divStatsRaw(h);
  return memoOf("div", key, function () { return divStatsRaw(h); });
}
function divStatsRaw(h) {
  const list = Array.isArray(h.dividends) ? h.dividends : [];
  const price = num(h.price);
  const cut = addMonths(todayISO(), -24);
  let cash = 0, reinvest = 0, bonusShares = 0, gain = 0, recent = 0;
  list.forEach(function (d) {
    if (d.type === "reinvest") {
      reinvest += num(d.amount);
      const g = num(d.shares) * (price - num(d.price));
      gain += g;
      if (String(d.exDate || "") >= cut) recent += g;
    } else if (d.type === "bonus") {
      bonusShares += num(d.shares);
    } else {
      cash += num(d.amount);
    }
  });
  return {
    count: list.length, cash: cash, reinvest: reinvest, total: cash + reinvest,
    bonusShares: bonusShares, gain: gain, recent: recent,
    newShares: list.reduce((a, d) => a + (d.type === "reinvest" ? num(d.shares) : 0), 0)
  };
}
function dividendTotals() { return memoOf("agg", "divtot", dividendTotalsRaw); }
function dividendTotalsRaw() {
  const out = { count: 0, cash: 0, reinvest: 0, total: 0, newShares: 0, gain: 0, recent: 0 };
  live(state.holdings).forEach(function (h) {
    const s = divStats(h);
    out.count += s.count; out.cash += s.cash; out.reinvest += s.reinvest;
    out.total += s.total; out.newShares += s.newShares; out.gain += s.gain; out.recent += s.recent;
  });
  /* 投资的分红只做记录、不进总资产，但「累计分红」这一格要算上它，否则记了分红还显示 0 */
  (Array.isArray(state.investments) ? state.investments : []).forEach(function (it) {
    if (!it || it.hidden) return;
    const v = typeof investDivCNY === "function" ? investDivCNY(it) : 0;
    if (v > 0) { out.total += v; out.count += (it.dividends || []).length; }
  });
  return out;
}
/* 记入 / 冲销一笔分红：sign = 1 记入，-1 冲销。旧版记录 cashBooked=false，不动现金 */
function applyDividend(h, d, sign) {
  const amt = num(d.amount) * sign;
  if (d.type === "reinvest") {
    h.shares = Math.max(0, num(h.shares) + num(d.shares) * sign);
    h.cost = Math.max(0, num(h.cost) + amt);
    h.realized = num(h.realized) + amt;
  } else if (d.type === "bonus") {
    h.shares = Math.max(0, num(h.shares) + num(d.shares) * sign);
  } else {
    h.realized = num(h.realized) + amt;
    /* 不夹到 0：现金可能已经花掉，冲销一笔分红就该变成负数，否则「撤销」会少扣一笔 */
    if (d.cashBooked !== false) state.cash = num(state.cash) + amt;
  }
}
function stockSecidOf(code) {
  const c = String(code).replace(/\D/g, "");
  return (/^[56]/.test(c) ? "1." : "0.") + c;
}
/* 取某个交易日的净值 / 收盘价；当天休市就退到之前最近的一个交易日 */
async function fetchExPrice(kind, code, date) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date : todayISO();
  if (kind !== "stock") {
    const c = String(code).replace(/\D/g, "");
    if (c.length !== 6) throw new Error("基金代码需 6 位");
    let isMoney = false;
    try {
      const info = await jsonp(FUND_API.detail(c), 7000, "callback");
      if (info && info.Datas) isMoney = /货币/.test(String(info.Datas.FTYPE || ""));
    } catch (e) { /* 详情失败按普通基金处理 */ }
    const res = await jsonp(FUND_API.nav(c), 10000, "callback");
    const rows = ((res && res.Datas) || []).map(function (r) {
      return { date: String(r.FSRQ || ""), price: parseFloat(r.DWJZ) };
    }).filter(function (r) {
      return /^\d{4}-\d{2}-\d{2}$/.test(r.date) && isFinite(r.price) && r.price > 0;
    }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    const hit = rows.filter(function (r) { return r.date <= day; }).pop();
    if (!hit) throw new Error("接口没有 " + day + " 之前的数据");
    // 货币基金 DWJZ 是万份收益，净值恒为 1
    return { price: isMoney ? 1 : hit.price, date: hit.date, exact: hit.date === day, moneyFund: isMoney };
  }
  const res = await jsonp("https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=" + stockSecidOf(code) +
    "&klt=101&fqt=0&end=" + day.replace(/-/g, "") +
    "&lmt=6&fields1=f1,f2,f3&fields2=f51,f53", 10000, "cb");
  const lines = (res && res.data && res.data.klines) || [];
  const rows = lines.map(function (x) {
    const a = String(x).split(",");
    return { date: a[0], price: parseFloat(a[1]) };
  }).filter(function (r) {
    return /^\d{4}-\d{2}-\d{2}$/.test(r.date) && isFinite(r.price) && r.price > 0;
  }).sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  const hit = rows.filter(function (r) { return r.date <= day; }).pop();
  if (!hit) throw new Error("接口没有 " + day + " 之前的行情");
  return { price: hit.price, date: hit.date, exact: hit.date === day };
}
/* 隐藏的记录：还在库里（导出、备份、同步都带着），只是不显示、不参与任何合计 */
function live(arr) { return (arr || []).filter(function (x) { return x && !x.hidden; }); }
/* 四个可隐藏的集合只在这里写一遍：统计条数、设置页徽标、「隐藏的记录」弹窗都读它 */
const HIDDEN_GROUPS = [
  { k: "holdings", label: "基金 / 股票", name: function (x) {
      return (x.kind === "stock" ? "股票" : "基金") + " · " + (x.code || "—") + " " + (x.name || "未命名") +
        " · " + money(holdingStats(x).mv);
    } },
  { k: "deposits", label: "定期存款", name: function (x) {
      return (x.bank || "—") + (x.product ? " " + x.product : "") + " · " + money(x.principal) + " · " + (x.startDate || "");
    } },
  { k: "investments", label: "投资", name: function (x) {
      return (x.project || "未命名") + " · " + money(x.amount) + " · " + (x.date || "");
    } },
  { k: "loans", label: "借款", name: function (x) {
      return (x.borrower || "未命名") + " · " + money(x.amount) + " · " + (x.startDate || "");
    } }
];
function hiddenCount() {
  return HIDDEN_GROUPS.reduce(function (a, g) {
    return a + (state[g.k] || []).filter(function (x) { return x && x.hidden; }).length;
  }, 0);
}
/* 这一栏被藏空了：得说清楚记录还在，否则会以为数据丢了 */
function hiddenEmptyHTML(what) {
  return '<div class="empty"><b>' + what + '都被隐藏了</b>去「设置 → 隐藏的记录」勾回来，' +
    "金额会重新计入合计</div>";
}
/* 累计收益的八项来源：总览那一格、点开的弹窗、收益日历的合计都用这一个函数，
   口径只有一处，不会再出现「卡片一个数、明细另一个数」 */
function profitBreakdown() { return memoOf("agg", "profit", profitBreakdownRaw); }
function profitBreakdownRaw() {
  const items = [];
  const push = function (key, label, amount, basis) {
    items.push({ key: key, label: label, amount: cash2(amount || 0), basis: basis });
  };
  /* 一次遍历同时累加三个桶：以前按 kind 把持仓扫了三遍（12 条持仓 = 36 次），
     同一个 kind 内部的累加顺序没变，所以数值与上一版逐位相同 */
  const byKindV = { fund: 0, stock: 0, gold: 0 };
  live(state.holdings).forEach(function (h) {
    if (!(h.kind in byKindV)) return;
    const st = holdingStats(h);
    let v = byKindV[h.kind];
    /* 没价格的持仓不算：否则凭空一笔 −成本 */
    if (st.hasPrice) v += st.pl;
    v += st.realized;
    byKindV[h.kind] = v;
  });
  push("fund", "基金收益", byKindV.fund, "浮动盈亏 + 已实现（卖出价差、现金分红、红利再投资）");
  push("stock", "股票收益", byKindV.stock, "浮动盈亏 + 已实现（卖出价差、现金分红）");
  push("gold", "黄金收益", byKindV.gold, "浮动盈亏 + 已实现（卖出价差）");
  let dep = 0;
  live(state.deposits).forEach(function (d) { dep += depositCalc(d).accrued; });
  push("dep", "定期存款利息", dep, "按天应计（含未到账，权责发生制）");
  push("div", "投资分红", (typeof investmentTotals === "function" ? investmentTotals().div : 0), "已到账记录（按人民币折算）");
  let income = 0;
  (Array.isArray(state.cashLog) ? state.cashLog : []).forEach(function (x) {
    /* 只算手工记的收入；借款 / 定存 / 投资自动生成的流水已各自计入别的项，算进来就重复了 */
    if (x.kind !== "in" || x.locked) return;
    income += num(x.amount);
  });
  push("cashin", "现金记一笔收入", income, "已到账（手工记账，不含自动流水）");
  let paid = 0;
  live(state.loans).forEach(function (l) { paid += loanCalc(l).interestPaid; });
  push("loan", "借出款已付利息", paid, "已收（应收利息不计）");
  let collected = 0;
  live(state.collections).forEach(function (c) { collected += collectGot(c); });
  push("collect", "项目款项实际入账", collected, "已入账（按实收金额）");
  const total = items.reduce(function (a, x) { return a + x.amount; }, 0);
  return { items: items, total: cash2(total) };
}
function openProfitDetail() {
  const b = profitBreakdown();
  const rows = b.items.map(function (x) {
    return '<div class="cal-row"><span class="cal-tag ' + (x.amount < 0 ? "neg" : "pos") + '">' + esc(x.label) +
      '</span><span class="hint" style="font-size:11px">' + esc(x.basis) + "</span>" +
      '<b class="' + plClass(x.amount) + '">' + signedMoney(x.amount) + "</b></div>";
  }).join("");
  Sheet.open("累计收益 · v" + APP_VERSION,
    '<div class="cal-sum" style="margin-bottom:10px"><div class="cal-kv"><span>累计收益合计</span><b class="' +
      plClass(b.total) + '">' + signedMoney(b.total) + "</b></div></div>" + rows +
    '<p class="hint" style="margin-top:10px">八项相加就是总览「累计收益」那一格。基金 / 股票 / 黄金按「市值 − 成本 + 已实现」算，含还没卖出的浮动盈亏；定存按天应计，未到账也算；投资分红、现金记一笔收入、借出已付利息、项目款项入账都按已到账金额。应收利息、定存未产生利息、投资本金、借入利息不计入。</p>',
    function () { return true; }, "关闭");
}
/* 总资产 / 八项汇总：每次绘制被问十几次，算一次缓存起来 */
function totals() { return memoOf("agg", "totals", totalsRaw); }
function totalsRaw() {
  let mv = 0, cost = 0, realized = 0, principal = 0, accrued = 0, matInterest = 0, plSum = 0;
  live(state.holdings).forEach(h => {
    const s = holdingStats(h);
    mv += s.mv; cost += s.cost; realized += s.realized;
    /* 没价格的持仓（刚建仓/一直取不到行情）不参与盈亏，否则会凭空出现一笔 −成本 的亏损 */
    if (s.hasPrice) plSum += s.pl;
  });
  live(state.deposits).forEach(d => {
    /* 已「到期入账」的定存：本金和利息早在入账那天进了现金，
       这里再算一遍就是同一笔钱算两次，所以整笔跳过 */
    const c = depositCalc(d);
    /* 已入账的定存：本金已经进了现金（不再算本金），但那笔利息是真赚到的，仍留在累计收益里 */
    if (d.maturedAt) { accrued += c.accrued; matInterest += c.interest; return; }
    principal += num(d.principal); accrued += c.accrued; matInterest += c.interest;
  });
  /* 借款借出 = 现金 → 借出（未还本金）：一头减一头加，总资产不变，不会凭空多出一笔钱；
     收到本金 = 借出 → 现金，同样不变；已收利息没进现金，单独作为「利息」计入总资产；
     应收利息只是应收，不进任何合计 */
  let loanBalance = 0, loanDue = 0, loanAccrued = 0, loanReceived = 0, loanRepaid = 0;
  live(state.loans).forEach(function (l) {
    const c = loanCalc(l);
    loanBalance += c.balance;
    loanDue += c.interestDue;
    loanAccrued += c.interest;
    loanReceived += c.interestPaid;
    loanRepaid += c.repaidPrincipal;
  });
  /* 对外投资：本金和分红都只做记录，不再进总资产（投出去的钱单独记） */
  let investPrincipal = 0;
  live(state.investments).forEach(function (it) { investPrincipal += investPrincipalCNY(it); });
  const cash = num(state.cash);
  /* 已收利息不再单列进总资产：它在收款那一刻已经 cashDelta 进了现金账户，
     再加一次就是双算（2026-11-23 核对）。未收（应收）利息本来就不进。 */
  const total = mv + principal + cash + loanBalance;
  const floatPL = plSum;
  /* 累计收益 = 持仓浮动盈亏（未实现）+ 已实现盈亏（卖出差价 / 现金分红 / 红利再投资）
     + 定存已产生利息（权责发生制，含未到账）+ 借出已收利息（已进现金）
     不计入：应收利息（只是应收）、定存未产生利息、对外投资分红与本金（只做记录）、借入利息（负债成本） */
  const profit = profitBreakdown().total;
  /* 收益率分母 = 持仓成本 + 定存本金 + 借出未还本金（都是「投出去的钱」） */
  const invested = cost + principal + loanBalance;
  return { mv, cost, realized, principal, accrued, matInterest, cash, loanBalance, loanDue, loanAccrued, loanReceived, investPrincipal,
    loanRepaid, loanCash: loanRepaid + loanReceived,
    total, floatPL, profit, invested,
    rate: invested > 0 ? profit / invested * 100 : 0 };
}

/* ============ 渲染内核：增量 DOM（不引入任何框架，纯手工 200 行） ============
   为什么要有这一层：.110 之前每次重绘都是 `box.innerHTML = 一大段 HTML`，
   浏览器要把 15 KB 字符串重新解析成 500 多个节点、扔掉旧的、再整页重新布局。
   iPhone 上这一步要 5–15 ms，就是「点一下要等一下」的来源。

   这一层只做一件事：把「新的 HTML 字符串」合并到「已有的节点」上。
   - 整块字符串一字未变 → 直接返回（缓存命中，0 解析、0 布局）
   - 变了 → 解析一次，逐个节点比对：
       · 子树 isEqualNode 相同 → 整棵跳过（原生 C++ 比较，不产生任何写操作）
       · 只改真的变了的文本节点 / 属性（setText、setAttribute 是原子操作，不重建父节点）
       · 列表按 data-id / data-key / data-date… 复用节点，只做 insert / remove / move / update
   结果：节点身份保持 → 滚动位置、焦点、CSS 动画、折叠状态都不会被重建打断。 */
const KEY_ATTRS = ["data-id", "data-key", "data-date", "data-ym", "data-year", "data-cashview", "data-fold"];
function nodeKey(el) {
  for (let i = 0; i < KEY_ATTRS.length; i++) {
    const v = el.getAttribute(KEY_ATTRS[i]);
    if (v) return KEY_ATTRS[i] + "=" + v;
  }
  return "";
}
/* 内核的计数器：只在调试面板里看，不参与逻辑，也不影响任何金额 */
const PATCH_STATS = { blocks: 0, skip: 0, nodes: 0, removed: 0, attrs: 0, texts: 0, replaced: 0 };

function patchHTML(host, html) {
  if (!host) return;
  html = html == null ? "" : String(html);
  /* 缓存命中：整块没变，连解析都不做（还要对一下子节点个数，防止别处把容器清空过） */
  if (host.__h === html && host.__hn === host.childNodes.length) { PATCH_STATS.skip++; return; }
  host.__h = html;
  const tmp = document.createElement("template");
  tmp.innerHTML = html;
  patchChildren(host, tmp.content);
  host.__hn = host.childNodes.length;
  PATCH_STATS.blocks++;
}

/* 把 src（DocumentFragment 或多个新节点）合并进 host */
function patchChildren(host, src) {
  const oldKids = [];
  for (let n = host.firstChild; n; n = n.nextSibling) oldKids.push(n);
  /* 新节点先摘出来，后面直接插进 host（省一次 clone） */
  const newKids = [];
  for (let n = src.firstChild; n; n = src.firstChild) { src.removeChild(n); newKids.push(n); }

  /* 旧节点按 key 进表：同一个 id 的卡片换位置也能复用，不会被重建 */
  const keyMap = new Map();
  for (let i = 0; i < oldKids.length; i++) {
    const n = oldKids[i];
    if (n.nodeType === 1) { const k = nodeKey(n); if (k && !keyMap.has(k)) keyMap.set(k, n); }
  }

  const used = new Set();
  const resolved = [];
  for (let i = 0; i < newKids.length; i++) {
    const nb = newKids[i];
    let pick = null;
    if (nb.nodeType === 1) {
      const k = nodeKey(nb);
      if (k && keyMap.has(k)) {
        const cand = keyMap.get(k);
        keyMap.delete(k);
        if (cand.parentNode === host) pick = cand;
      }
    }
    if (!pick) {
      /* 没 key（或 key 找不到）：按顺序找第一个「同类、没被用、也没 key」的旧节点 */
      for (let j = 0; j < oldKids.length; j++) {
        const n = oldKids[j];
        if (used.has(n) || n.nodeType !== nb.nodeType) continue;
        if (n.nodeType === 1) {
          if (n.tagName !== nb.tagName) continue;
          if (nodeKey(n)) continue;               /* 有 key 的只按 key 复用，防止错位抢节点 */
        }
        pick = n; break;
      }
    }
    if (pick) {
      used.add(pick);
      const merged = patchNode(pick, nb);
      if (merged !== pick) { host.replaceChild(merged, pick); PATCH_STATS.replaced++; }
      resolved.push(merged);
    } else {
      resolved.push(nb);
    }
  }

  /* 按新顺序摆好：已经是这个位置的节点不动，需要移动的才 insertBefore */
  let ref = host.firstChild;
  for (let i = 0; i < resolved.length; i++) {
    const n = resolved[i];
    if (n === ref) { ref = ref.nextSibling; continue; }
    host.insertBefore(n, ref);
    ref = n.nextSibling;
  }
  /* 剩下的旧节点 = 新列表里没有的，删掉 */
  for (let i = 0; i < oldKids.length; i++) {
    const n = oldKids[i];
    if (!used.has(n) && n.parentNode === host) { host.removeChild(n); PATCH_STATS.removed++; }
  }
}

/* 合并单个节点：类型不同就整体换，相同则就地改文本 / 属性 / 子节点 */
function patchNode(a, b) {
  if (a.nodeType !== b.nodeType) return b;
  if (a.nodeType === 3 || a.nodeType === 8) {
    /* 文本节点：只改 nodeValue，父节点和兄弟节点都不动 */
    if (a.nodeValue !== b.nodeValue) { a.nodeValue = b.nodeValue; PATCH_STATS.texts++; }
    return a;
  }
  if (a.nodeType !== 1) return a;
  if (a.tagName !== b.tagName) return b;
  /* 整棵子树一模一样（原生深比较，比自己走一遍快得多）→ 什么都不做 */
  if (a.isEqualNode(b)) return a;
  patchAttrs(a, b);
  patchChildren(a, b);
  PATCH_STATS.nodes++;
  return a;
}

/* 属性：只写真的变了的；旧节点多出来的属性删掉（class 从 "item" 变 "item is-open" 只改这一处） */
function patchAttrs(a, b) {
  const ba = b.attributes, aa = a.attributes;
  for (let i = 0; i < ba.length; i++) {
    const at = ba[i];
    if (a.getAttribute(at.name) !== at.value) { a.setAttribute(at.name, at.value); PATCH_STATS.attrs++; }
  }
  for (let i = aa.length - 1; i >= 0; i--) {
    const name = aa[i].name;
    if (!b.hasAttribute(name)) a.removeAttribute(name);
  }
}

/* ============ 局部失效：数据变了只重画受影响的区块 ============
   每个区块登记一次「容器选择器 + 画法」，改了数据就 invalidate(区块名)。
   同一帧里重复调用只画一次；被标脏的区块在下一个微任务里统一 flush。
   没被标脏的区块连字符串都不拼——这是 render() 在 .111 里变快的主要原因之一。 */
const BLK = Object.create(null);
let BLK_DIRTY = null, BLK_TICK = 0;
function defBlock(name, paint, els) {
  BLK[name] = { paint: paint, els: els || null, dirty: true };
}
function invalidate() {
  for (let i = 0; i < arguments.length; i++) {
    const b = BLK[arguments[i]];
    if (!b) continue;
    b.dirty = true;
    if (!BLK_DIRTY) BLK_DIRTY = [];
    if (BLK_DIRTY.indexOf(arguments[i]) < 0) BLK_DIRTY.push(arguments[i]);
  }
  if (!BLK_TICK && BLK_DIRTY) BLK_TICK = setTimeout(flushBlocks, 0);
}
function flushBlocks() {
  BLK_TICK = 0;
  const q = BLK_DIRTY;
  BLK_DIRTY = null;
  if (!q) return;
  for (let i = 0; i < q.length; i++) {
    const b = BLK[q[i]];
    if (!b || !b.dirty) continue;
    /* 容器已经不在页面上（弹窗关了 / 页签换了）就只留脏标记，等它回来再画 */
    if (b.els && typeof b.els === "function" && !b.els()) continue;
    b.dirty = false;
    try { b.paint(); } catch (e) { b.dirty = true; }
  }
}
/* 现在就把标脏的区块画出来（切页签、落盘后要立刻看到结果时用） */
function flushBlocksNow() {
  if (BLK_TICK) { clearTimeout(BLK_TICK); BLK_TICK = 0; }
  flushBlocks();
}

/* ============ 渲染：总览 ============ */
/* 统计格的唯一渲染口：总览 / 分红 / 定存 / 借款四处共用，别再各抄一份 map */
/* 第 5 个参数是跳转目标页签：给了就变成可点的格子（键盘 Enter / 空格同样有效） */
function statRow(label, value, cls, title, goto, extra) {
  /* goto 跳页签、extra 是原样拼上的 data-*（弹窗明细用），两者都能点 */
  const link = !!(goto || extra);
  return "<div class=\"stat" + (link ? " linkable" : "") + "\"" +
    (goto ? ' data-goto="' + esc(goto) + '"' : "") + (extra || "") +
    (link ? ' role="button" tabindex="0" aria-label="查看' + esc(label) + '明细"' : "") +
    (title ? ' title="' + esc(title) + '"' : "") + "><span>" + esc(label) +
    '</span><b class="num' + (cls ? " " + cls : "") + '">' + value + "</b></div>";
}
function paintStats(el, rows) {
  const box = typeof el === "string" ? $(el) : el;
  if (box) patchHTML(box, rows.map(function (r) { return statRow(r[0], r[1], r[2], r[3], r[4], r[5]); }).join(""));
}

function renderOverview() {
  const t = totals();
  const dv = dividendTotals();
  $("#ovTotal").textContent = moneyFull(t.total);
  $("#ovProfit").textContent = signedMoney(t.profit);
  $("#ovProfit").className = "num " + plClass(t.profit);
  $("#ovRate").textContent = t.invested > 0 ? pct(t.rate) : "—";
  $("#ovRate").className = "num " + plClass(t.profit);
  $("#ovAccrued").textContent = money(t.accrued);
  $("#ovAccrued").title = "定存应计利息（借款利息不计入总资产，也不在这里显示）";
  $("#ovAsOf").textContent = dataAsOfText();
  $("#ovAsOf").title = live(state.holdings).some(h => h.priceDate)
    ? "持仓最新的净值 / 行情日期，不是抓取时间"
    : "还没有行情数据";

  // 资产分布
  /* 资产分布里的三类持仓：一次遍历把市值分好，别对同一个数组 filter + reduce 三遍 */
  const mvByKind = { fund: 0, stock: 0, gold: 0 };
  live(state.holdings).forEach(function (h) {
    if (mvByKind[h.kind] === undefined) return;
    mvByKind[h.kind] += num(holdingStats(h).mv);
  });
  const parts = [
    { k: "基金", v: mvByKind.fund, c: "var(--brand)", go: "holdings", sub: "fund" },
    { k: "股票", v: mvByKind.stock, c: "var(--up)", go: "holdings", sub: "stock" },
    { k: "黄金", v: mvByKind.gold, c: "#c08a00", go: "holdings", sub: "gold" },
    { k: "定存", v: t.principal, c: "var(--down)", go: "deposits", sub: "dep" },
    { k: "借出", v: t.loanBalance, c: "#7c4dff", go: "loans", sub: "" },

    /* 对外投资：只算「还没收回来的本金」，已回款的部分已经变成现金，不重复计算 */
    /* 对外投资：只算「还没收回来的本金」，已回款的部分已经变成现金，不重复计算；
       点这一行跳到总览里那张投资卡片（不是投资页签） */
    { k: "投资", v: live(state.investments).reduce((a, it) => a + Math.max(0, investPrincipalCNY(it) - investBackCNY(it)), 0), c: "#ff8a3d", go: "deposits", sub: "invest" },
    { k: "现金", v: t.cash, c: "var(--warn)", go: "deposits", sub: "cash" }
  ].filter(p => p.v > 0.004);
  const sum = parts.reduce((a, p) => a + p.v, 0);
  const allocEl = $("#ovAlloc"), legendEl = $("#ovLegend");
  if (!parts.length) {
    patchHTML(allocEl, "");
    patchHTML(legendEl, '<span class="hint">还没有资产记录，去「持仓」或「存款」添加一条。</span>');
  } else {
    patchHTML(allocEl, parts.map(p =>
      '<i style="width:' + (p.v / sum * 100).toFixed(2) + '%;background:' + p.c + '"></i>').join(""));
    patchHTML(legendEl, parts.map(p =>
      (function () { const r0 = routeOf(p.k); const r = { page: p.go || r0.page, sub: p.sub !== undefined ? p.sub : r0.sub }; return '<span data-goto="' + r.page + '" data-goto-sub="' + esc(r.sub || "") + '" role="button" tabindex="0" aria-label="查看' + esc(p.k) + '明细">'; })() +
      '<i class="dot" style="background:' + p.c + '"></i>' + p.k +
      '<em>' + money(p.v, 0) + ' · ' + (p.v / sum * 100).toFixed(1) + '%</em></span>').join(""));
  }
  /* 合计：灰色小字，单行靠右（和标题同一行），金额用万位缩写；对外投资只算未收回本金 */
  const noteEl = $("#ovAllocNote");
  if (noteEl) {
    noteEl.textContent = parts.length
      ? "合计 " + money(sum + (t.cash < 0 ? t.cash : 0), 0) +
        (t.cash < 0 ? "（现金 " + money(t.cash, 0) + " 为负，未计入占比）" : "")
      : "";
  }
  /* 第 5 项 = 点这个格子去哪个页签；没写就不给点（将来加了不对应任何页签的指标，不会被误点） */
  const stats = [
    ["持仓市值", money(t.mv), "", "", null, ' data-ovstat="mv"'],
    ["持仓浮动盈亏", signedMoney(t.floatPL), plClass(t.floatPL), "", null, ' data-ovstat="floatpl"'],
    ["已实现盈亏", signedMoney(t.realized), plClass(t.realized), "", null, ' data-ovstat="realized"'],
    ["定存本金", money(t.principal), "", "", null, ' data-ovstat="principal"'],
    ["定存应计利息", money(t.accrued), "up", "", null, ' data-ovstat="accrued"'],
    /* 借款里「已付利息」记录的合计：和资产分布里的「利息」是同一个数，同源同口径，不另存一份 */
    ["已付利息", money(t.loanReceived), t.loanReceived > 0 ? "down" : "", "借款里记的已付利息合计，已计入总资产的「利息」；应收利息不算", null, ' data-ovstat="loanReceived"'],
    ["现金 / 备用金", money(t.cash), "", "", null, ' data-ovstat="cash"'],
    ["累计分红", money(dv.total), dv.total > 0 ? "up" : "", "", null, ' data-ovstat="dividend"']
  ];
  paintStats("#ovStats", stats);
  const ovEmpty = $("#ovEmpty");
  if (ovEmpty) {
    ovEmpty.hidden = !(live(state.holdings).length === 0 && live(state.deposits).length === 0 && live(state.loans).length === 0);
  }

  // 投资：只做记录，本金和分红都不进总资产；每一格都能点开看每个项目
  const iv = investmentTotals();
  const staleCount = investStaleList(staleMonths() * 30).length;   // 算一次，格子和提示共用
  const ivNote = $("#ovInvNote");
  if (ivNote) ivNote.textContent = iv.count ? "共 " + iv.count + " 笔 · 仅记录" : "";
  paintStats("#ovInvStats", [
    ["项目", iv.count + " 个", "", "", "", 'data-invsum="projects"'],
    ["投资本金", money(iv.amount), "", "", "", 'data-invsum="amount"'],
    ["累计分红", money(iv.div), iv.div > 0 ? "up" : "", "", "", 'data-invsum="div"'],
    ["投资回报率", iv.roi.toFixed(2) + "%", iv.roi > 0 ? "up" : "", "", "", 'data-invsum="roi"'],
    ["未分红项目", staleCount + " 个", staleCount > 0 ? "warn" : "", "", "", 'data-invsum="stale"'],
    /* 已分红项目：分过至少一次红的项目数，点开看每笔的金额与次数 */
    ["已分红项目", live(state.investments).filter(function (it) { return (it.dividends || []).length > 0; }).length + " 个",
      "up", "点开看已分红项目", "", 'data-invsum="divd"']
  ]);
  const ivHint = $("#ovInvHint");
  if (ivHint) ivHint.textContent = "点任意一格看每个项目的明细。投资只做记录，本金和分红都不计入总资产；" +
    "「未分红项目」= 最近一次分红（一次没分过按投资日期）超过 " + staleMonthText() + "。";

  // 到期提醒：定存 + 未结清的借出款
  const today = todayISO();
  const DUE = dueDays();
  const dueHintEl = $("#ovDueHint");
  if (dueHintEl) dueHintEl.textContent = "未来 " + DUE + " 天 · 改";
  const depItems = live(state.deposits).map(d => ({ d, c: depositCalc(d) }))
    .filter(x => x.d.principal > 0 && x.c.remaining <= DUE)
    .map(function (x) {
      const tag = x.c.early ? "已提前支取" : (x.c.matured ? "已到期" : "还有 " + x.c.remaining + " 天");
      return {
        days: x.c.remaining,
        html: '<div class="item" data-goto="deposits" data-goto-sub="dep" data-goto-id="' + esc(x.d.id) + '"' +
          ' role="button" tabindex="0" aria-label="查看这笔定存的明细"><div class="item-top"><div class="item-title"><span class="tag dep">定存</span>' +
          '<b>' + esc(x.d.bank) + (x.d.product ? " · " + esc(x.d.product) : "") + '</b></div>' +
          '<div class="item-value"><div class="num strong">' + moneyFull(x.d.principal) + '</div>' +
          '<div class="small ' + (x.c.matured ? "warn" : "") + '">' + tag + '</div></div></div>' +
          '<div class="kv"><div><span>到期日</span><b class="num">' + x.c.maturity + '</b></div>' +
          '<div><span>到期利息</span><b class="num up">' + money(x.c.interest) + '</b></div>' +
          '<div><span>年利率</span><b class="num">' + num(x.d.rate).toFixed(2) + '%</b></div></div></div>'
      };
    });
  const loanItems = live(state.loans).map(l => ({ l, c: loanCalc(l) }))
    .filter(x => x.c.balance > 0.004 && (x.c.overdueDays > 0 || daysBetween(today, x.c.maturity) <= DUE))
    .map(function (x) {
      const left = Math.max(0, daysBetween(today, x.c.maturity));
      const tag = x.c.overdueDays > 0 ? "逾期 " + x.c.overdueDays + " 天" : "还有 " + left + " 天到期";
      return {
        days: x.c.overdueDays > 0 ? -x.c.overdueDays : left,
        html: '<div class="item" data-goto="loans" data-goto-sub="loan" data-goto-id="' + esc(x.l.id) + '"' +
          ' role="button" tabindex="0" aria-label="查看这笔借款的明细"><div class="item-top"><div class="item-title"><span class="tag loan">借款</span>' +
          '<b>' + esc(x.l.borrower || "未填借款人") + '</b></div>' +
          '<div class="item-value"><div class="num strong">' + moneyFull(x.c.balance + x.c.interestDue) + '</div>' +
          '<div class="small ' + (x.c.overdueDays > 0 ? "warn" : "up") + '">' + tag + '</div></div></div>' +
          '<div class="kv"><div><span>应还金额</span><b class="num">' + money(x.c.balance + x.c.interestDue) + '</b></div>' +
          '<div><span>未还本金</span><b class="num">' + money(x.c.balance) + '</b></div>' +
          '<div><span>到期日</span><b class="num">' + x.c.maturity + '</b></div>' +
          '<div><span>年利率</span><b class="num">' + num(x.l.rate).toFixed(2) + '%</b></div></div></div>'
      };
    });
  /* 借入款：我们欠别人的，同样按到期日提醒（未还本金或未付利息还有就提醒） */
  const borrowItems = live(state.borrowings).map(b => ({ b, c: loanCalc(b) }))
    .filter(x => (x.c.balance > 0.004 || x.c.interestDue > 0.004) &&
      (x.c.overdueDays > 0 || daysBetween(today, x.c.maturity) <= DUE))
    .map(function (x) {
      const left = Math.max(0, daysBetween(today, x.c.maturity));
      const tag = x.c.overdueDays > 0 ? "逾期 " + x.c.overdueDays + " 天" : "还有 " + left + " 天到期";
      return {
        days: x.c.overdueDays > 0 ? -x.c.overdueDays : left,
        html: '<div class="item" data-goto="loans" data-goto-sub="borrow" data-goto-id="' + esc(x.b.id) + '"' +
          ' role="button" tabindex="0" aria-label="查看这笔借入款的明细"><div class="item-top"><div class="item-title"><span class="tag inv">借入</span>' +
          '<b>' + esc(x.b.name || "未填出借人") + '</b></div>' +
          '<div class="item-value"><div class="num strong">' + moneyFull(x.c.balance + x.c.interestDue) + '</div>' +
          '<div class="small ' + (x.c.overdueDays > 0 ? "warn" : "up") + '">' + tag + '</div></div></div>' +
          '<div class="kv"><div><span>应还金额</span><b class="num">' + money(x.c.balance + x.c.interestDue) + '</b></div>' +
          '<div><span>未还本金</span><b class="num">' + money(x.c.balance) + '</b></div>' +
          '<div><span>到期日</span><b class="num">' + x.c.maturity + '</b></div></div></div>'
      };
    });
  /* 项目款项：还没入账的（应收 − 已入账）按应入账日提醒 */
  const collectItems = live(state.collections).map(function (c) {
    const left = Math.max(0, num(c.amount) - num(c.actual));
    return { c: c, left: left, days: daysBetween(today, c.date || todayISO()) };
  })
    .filter(x => x.left > 0.004 && x.days <= DUE)
    .map(function (x) {
      const late = x.days < 0;
      const tag = late ? "逾期 " + (-x.days) + " 天未入账" : (x.days === 0 ? "今天应入账" : "还有 " + x.days + " 天到账");
      return {
        days: x.days,
        html: '<div class="item" data-goto="loans" data-goto-sub="collect" data-goto-id="' + esc(x.c.id) + '"' +
          ' role="button" tabindex="0" aria-label="查看这个项目款项的明细"><div class="item-top"><div class="item-title"><span class="tag dep">项目款项</span>' +
          '<b>' + esc(x.c.project || "未命名项目") + '</b></div>' +
          '<div class="item-value"><div class="num strong">' + moneyFull(x.left) + '</div>' +
          '<div class="small ' + (late ? "warn" : "up") + '">' + tag + '</div></div></div>' +
          '<div class="kv"><div><span>应收</span><b class="num">' + money(x.c.amount) + '</b></div>' +
          '<div><span>未入账</span><b class="num up">' + money(x.left) + '</b></div>' +
          '<div><span>应入账日</span><b class="num">' + esc(x.c.date || "") + '</b></div></div></div>'
      };
    });
  const upcoming = depItems.concat(loanItems, borrowItems, collectItems).sort((a, b) => a.days - b.days);
  patchHTML($("#ovMaturity"), upcoming.length
    ? '<div class="list">' + upcoming.map(x => x.html).join("") + "</div>"
    : '<div class="empty"><b>没有临近到期或已到期的记录</b>' + DUE + ' 天内的定存、借出、借入、未入账的项目款项会在这里提示</div>');
}

/* ============ 收益日历：把三类收益按「发生日」摊到每一天 ============ */
/* 口径（权责发生制）：
   - 持仓：卖出价差（按平均成本复算）+ 分红（除息日；现金分红与红利再投资都算收益，送转股只加份额不算收益）
   - 定存：每日应计利息（拿 depositCalc 做日差分，复利 / 360 基准 / 提前支取都沿用原公式）
   - 借款：每日应计利息（拿 loanCalc 做日差分，分段与「未来日期不计息」沿用原公式）
   浮动盈亏按各自净值日 / 行情日归属：基金 T 日净值 T+1 公布，收益记在净值日那天，不堆到今天。 */
const CAL_TAG = { h: "持仓", div: "分红", d: "定存", l: "借款" };
let calData = null, calCursor = "", calPick = "";

const calMoney = v => (!isFinite(v) || Math.abs(v) < 0.005) ? "0.00" : (v > 0 ? "+" : "−") + Math.abs(v).toFixed(2);
/* 月历格子只有 38px 宽，「+12,500.00」这种会撑破；格子里用「万」和整数，完整精度留在 aria-label 和明细里 */
function calCell(v) {
  const a = Math.abs(v), sign = v > 0 ? "+" : "−";
  if (!isFinite(v) || a < 0.005) return "0.00";
  if (a >= 10000) return sign + (a / 10000).toFixed(1) + "万";
  if (a >= 1000) return sign + Math.round(a);
  return sign + a.toFixed(2);
}
function calPut(map, date, kind, amt, label) {
  if (!isDateStr(date) || !isFinite(amt) || Math.abs(amt) < 0.005) return;
  const cur = map.get(date) || { h: 0, div: 0, d: 0, l: 0, total: 0, items: [] };
  cur[kind] += amt;
  cur.total += amt;
  cur.items.push({ k: kind, label: label, amt: amt });
  map.set(date, cur);
}
/* 持仓：把流水与分红按发生日重放，算出每笔卖出的价差（与 openTrade 的平均成本法一致） */
function calHoldingEvents(h) {
  const evs = [];
  (Array.isArray(h.tx) ? h.tx : []).forEach(function (t, i) {
    if (t && isDateStr(t.date)) evs.push({ date: t.date, i: i, tx: t });
  });
  (Array.isArray(h.dividends) ? h.dividends : []).forEach(function (d, i) {
    if (d && isDateStr(d.exDate)) evs.push({ date: d.exDate, i: 1000000 + i, div: d });
  });
  evs.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : a.i - b.i); });
  const name = h.name || h.code || "持仓";
  let sh = 0, cost = 0;
  const out = [];
  evs.forEach(function (ev) {
    if (ev.tx) {
      const t = ev.tx, qty = num(t.qty), price = num(t.price), fee = Math.max(0, num(t.fee));
      if (t.t === "sell") {
        const cps = sh > 0 ? cost / sh : 0;
        const pl = (qty * price - fee) - cps * qty;
        cost = Math.max(0, cost - cps * qty);
        sh = Math.max(0, sh - qty);
        out.push({ kind: "h", date: ev.date, amt: pl, label: "卖出 · " + name + " " + fmtNum(qty, 2) + " 份" });
      } else {
        cost += qty * price + fee;
        sh += qty;
      }
    } else {
      const d = ev.div;
      if (d.type === "reinvest") {
        sh += num(d.shares);
        cost += num(d.amount);
        out.push({ kind: "div", date: ev.date, amt: num(d.amount), label: "红利再投资 · " + name });
      } else if (d.type === "bonus") {
        sh += num(d.shares);
      } else {
        out.push({ kind: "div", date: ev.date, amt: num(d.amount), label: "现金分红 · " + name });
      }
    }
  });
  return out;
}
/* 收益日历：整张表按「数据版本 + 今天」缓存。以前点一次 ‹ › 换月就把
   3667 天定存逐日重算一遍（实测 5.75 ms），现在只有数据真变了才算一次。 */
function incomeCalendar() { return memoOf("agg", "cal", incomeCalendarRaw); }
function incomeCalendarRaw() {
  const days = new Map();
  const today = todayISO();
  /* 持仓 */
  live(state.holdings).forEach(function (h) {
    const evs = calHoldingEvents(h);
    let sum = 0;
    evs.forEach(function (x) { sum += x.amt; calPut(days, x.date, x.kind, x.amt, x.label); });
    /* 重放结果要能和账本里的「已实现盈亏」对上；对不上（比如导入了没有流水的旧数据）就把差额记到最后一笔发生的日期 */
    const diff = num(h.realized) - sum;
    if (Math.abs(diff) > 0.005) {
      calPut(days, evs.length ? evs[evs.length - 1].date : today, "h", diff,
        "已实现盈亏差额调整 · " + (h.name || h.code || "持仓"));
    }
  });
  /* 定存：逐日差分；提前支取的按支取日一次性结息 */
  live(state.deposits).forEach(function (dep) {
    if (!isDateStr(dep.startDate) || num(dep.principal) <= 0) return;
    const c = depositCalc(dep);
    const name = (dep.bank || "定存") + (dep.product ? " " + dep.product : "");
    if (c.early && c.earlyDate) {
      calPut(days, c.earlyDate, "d", c.accrued, name + "（提前支取结息）");
      return;
    }
    const end = c.maturity < today ? c.maturity : today;
    /* 逐日差分改成「只算利息本身」：以前每一天都走一遍完整的 depositCalc（重算到期日、
       重算总天数、建一个结果对象），一天 3 微秒，三年就是 5 毫秒以上。
       现在只按同一个 depInterest 求当天的应计，再和后一天相减，数值与逐日 depositCalc 完全一致。 */
    const P = num(dep.principal), rr = num(dep.rate) / 100, basis = c.basis, comp = !!dep.compound;
    /* 日期也不来回折字符串了：一个 Date 对象逐日 +1，避免每天两次 dateTS 查表 */
    let prev = 0, idx = 0;
    const dd = new Date(dateTS(dep.startDate));
    for (;;) {
      const day = fmtDate(dd);
      if (day > end) break;
      const cur = depInterest(P, rr, basis, comp, Math.min(idx, c.totalDays));
      calPut(days, day, "d", cur - prev, name);
      prev = cur;
      idx += 1;
      dd.setDate(dd.getDate() + 1);
    }
  });
  /* 借款：逐日差分（未还本金 × 利率 ÷ 基准，分段由 loanCalc 负责） */
  /* 借出：只算已收到的利息（和累计收益同一口径），按收到那天记 */
  live(state.loans).forEach(function (l) {
    const name = l.borrower || "借款";
    (Array.isArray(l.repayments) ? l.repayments : []).forEach(function (r) {
      if (r.kind === "interest" && isDateStr(r.date)) calPut(days, r.date, "l", num(r.amount), name + "（已付利息）");
    });
  });
  /* 投资分红：按发放日记 */
  live(state.investments).forEach(function (it) {
    (Array.isArray(it.dividends) ? it.dividends : []).forEach(function (dv) {
      if (!isDateStr(dv.date)) return;
      const v = num(dv.amount) * (num(dv.fxRate) || 1);
      calPut(days, dv.date, "v", v, (it.project || "投资") + " 分红");
    });
  });
  /* 现金记一笔收入：只算手工记的，自动流水已各自计入别的项 */
  (Array.isArray(state.cashLog) ? state.cashLog : []).forEach(function (x) {
    if (x.kind !== "in" || x.locked || !isDateStr(x.date)) return;
    calPut(days, x.date, "c", num(x.amount), x.note || "现金收入");
  });
  /* 项目款项实际入账：按入账日记 */
  live(state.collections).forEach(function (c) {
    const nm = (c.project || "项目款项") + " 入账";
    const es = (Array.isArray(c.entries) ? c.entries : []).filter(function (e) { return isDateStr(e.date); });
    if (es.length) { es.forEach(function (e) { calPut(days, e.date, "k", num(e.amount), nm); }); return; }
    if (num(c.actual) > 0) calPut(days, isDateStr(c.date) ? c.date : today, "k", num(c.actual), nm);
  });
  /* 浮动盈亏按各自的净值日 / 行情日归属：基金 T 日净值往往 T+1 才公布，看到的是昨天的收益，
     就该记在昨天，而不是全部堆到今天。没有净值日、或净值日写到未来时才退回今天。 */
  live(state.holdings).forEach(function (h) {
    const st = holdingStats(h);
    if (!st.hasPrice || Math.abs(st.pl) < 0.005) return;
    const day = (isDateStr(h.priceDate) && h.priceDate <= today) ? h.priceDate : today;
    calPut(days, day, "h", st.pl, (h.name || h.code || "持仓") + " 浮动盈亏");
  });
  const months = new Map(), years = new Map();
  let total = 0;
  days.forEach(function (v, iso) {
    total += v.total;
    const ym = iso.slice(0, 7), y = iso.slice(0, 4);
    months.set(ym, (months.get(ym) || 0) + v.total);
    years.set(y, (years.get(y) || 0) + v.total);
  });
  return { days: days, months: months, years: years, total: total };
}
function calGridHTML() {
  const y = Number(calCursor.slice(0, 4)), m = Number(calCursor.slice(5, 7));
  const startDow = (new Date(y, m - 1, 1).getDay() + 6) % 7;   /* 周一开头 */
  const total = new Date(y, m, 0).getDate();
  const today = todayISO();
  let cells = "";
  for (let i = 0; i < startDow; i++) cells += '<i class="cal-blank"></i>';
  for (let d = 1; d <= total; d++) {
    const iso = calCursor + "-" + pad2(d);
    const rec = calData.days.get(iso);
    const amt = rec ? rec.total : 0;
    cells += '<button type="button" class="cal-day' + (calPick === iso ? " on" : "") + (iso === today ? " today" : "") +
      (rec ? (amt > 0 ? " pos" : " neg") : " no") + '" data-cal="day" data-date="' + iso +
      '" aria-label="' + iso + ' 收益 ' + calMoney(amt) + '">' +
      "<span>" + d + "</span><em class=\"" + plClass(amt) + '">' + (rec ? calCell(amt) : "—") + "</em></button>";
  }
  return '<div class="cal-week"><i>一</i><i>二</i><i>三</i><i>四</i><i>五</i><i>六</i><i>日</i></div>' +
    '<div class="cal-grid">' + cells + "</div>";
}
function calBodyHTML() {
  const y = calCursor.slice(0, 4);
  const mv = calData.months.get(calCursor) || 0;
  const yv = calData.years.get(y) || 0;
  const pick = calPick ? calData.days.get(calPick) : null;
  const detail = calPick
    ? '<div class="cal-detail"><div class="cal-detail-head"><span>' + calPick + "</span><b class=\"" + plClass(pick ? pick.total : 0) +
      '">' + calMoney(pick ? pick.total : 0) + "</b></div>" +
      (pick ? pick.items.map(function (x) {
        return '<div class="cal-row"><span class="cal-tag ' + x.k + '">' + CAL_TAG[x.k] + "</span><span>" + esc(x.label) +
          '</span><b class="' + plClass(x.amt) + '">' + calMoney(x.amt) + "</b></div>";
      }).join("") : '<p class="hint">这一天没有收益记录</p>') + "</div>"
    : "";
  /* 月行和年行只有属性名和标签不同，合成一个模板；中间那条横条按 |金额| 占全年的比例画 */
  let maxAbs = 0;
  for (let i = 1; i <= 12; i++) maxAbs = Math.max(maxAbs, Math.abs(calData.months.get(y + "-" + pad2(i)) || 0));
  calData.years.forEach(function (v) { maxAbs = Math.max(maxAbs, Math.abs(v)); });
  if (!maxAbs) maxAbs = 1;
  const calRow = function (label, v, attr, key) {
    const w = Math.max(2, Math.round(Math.abs(v) / maxAbs * 100));
    return '<button type="button" class="cal-trow' + (calCursor === key ? " on" : "") + '" data-cal="' + attr +
      '" data-' + attr + '="' + key + '"><span>' + label + "</span>" +
      '<i class="cal-track"><i class="' + (v < 0 ? "neg" : "pos") + '" style="width:' + w + '%"></i></i>' +
      '<b class="' + plClass(v) + '">' + calMoney(v) + "</b></button>";
  };
  const mRows = [];
  for (let i = 1; i <= 12; i++) {
    const v = calData.months.get(y + "-" + pad2(i)) || 0;
    if (v) mRows.push(calRow(i + " 月", v, "ym", y + "-" + pad2(i)));
  }
  const yRows = Array.from(calData.years.keys()).sort().map(function (k) {
    return calRow(k + " 年", calData.years.get(k) || 0, "year", k);
  });
  return '<div class="cal-top"><button type="button" class="icon-btn" data-cal="prev" aria-label="上个月">‹</button>' +
    "<b>" + y + " 年 " + Number(calCursor.slice(5, 7)) + " 月</b>" +
    '<button type="button" class="icon-btn" data-cal="next" aria-label="下个月">›</button></div>' +
    '<div class="cal-sum">' +
      '<div class="cal-kv"><span>本月收益</span><b class="' + plClass(mv) + '">' + calMoney(mv) + "</b></div>" +
      '<div class="cal-kv"><span>本年收益</span><b class="' + plClass(yv) + '">' + calMoney(yv) + "</b></div>" +
      '<div class="cal-kv"><span>累计收益</span><b class="' + plClass(calData.total) + '">' + calMoney(calData.total) + "</b></div>" +
    "</div>" + calGridHTML() +
    (calData.months.has(calCursor) ? "" : '<p class="cal-empty">这个月没有收益记录，点上面的 ‹ › 换个月看看</p>') + detail +
    (mRows.length ? '<div class="cal-table"><div class="cal-table-head">按月汇总 · ' + y + " 年</div>" + mRows.join("") + "</div>" : "") +
    (yRows.length ? '<div class="cal-table"><div class="cal-table-head">按年汇总</div>' + yRows.join("") + "</div>" : "") +
    '<p class="hint" style="margin-top:10px">八项口径与总览「累计收益」一致：持仓的已实现与分红、定存应计利息按发生日逐日归类；' +
    "投资分红、现金收入、借出已付利息、项目款项入账按到账日；浮动盈亏按各自净值日 / 行情日归属（基金 T 日净值 T+1 公布，就记在净值日那天），所以逐日合计等于累计收益。</p>";
}
function paintCal() {
  const box = $("#calBody");
  if (box) patchHTML(box, calBodyHTML());
}
/* 收益日历开着的时候：回到前台、以及每分钟都重算一次，跨过零点不会停在旧的一天 */
let calTickTimer = 0;
function refreshCalIfOpen() {
  if (!$("#calBody")) { if (calTickTimer) { clearInterval(calTickTimer); calTickTimer = 0; } return; }
  const keep = calCursor;
  calData = incomeCalendar();
  if (keep) calCursor = keep;
  paintCal();
}
function startCalTick() {
  if (calTickTimer) return;
  calTickTimer = setInterval(function () {
    if (document.hidden) return;
    refreshCalIfOpen();
  }, 60000);
}
function openIncomeCal() {
  calData = incomeCalendar();
  /* 默认落在最后一条有收益的那天所在的月：全部已结清时也不至于打开是一片空白 */
  const lastDay = Array.from(calData.days.keys()).sort().pop();
  calCursor = lastDay ? lastDay.slice(0, 7) : todayISO().slice(0, 7);
  calPick = "";
  if (!calData.days.size) { toast("还没有任何收益记录，先录一笔持仓或定存"); return; }
  Sheet.open("收益日历 · v" + APP_VERSION, '<div id="calBody"></div>', function () { return true; }, "关闭");
  paintCal();
  startCalTick();
}
function calShiftMonth(n) {
  const y = Number(calCursor.slice(0, 4)), m = Number(calCursor.slice(5, 7)) + n;
  const d = new Date(y, m - 1, 1);
  calCursor = d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  calPick = "";
  paintCal();
}

/* ============ 列表折叠（只存 UI 状态，不碰账本） ============ */
/* 单独一个 localStorage 键：不参与导出、备份、同步，也不会把账本标记成「有改动」 */
const UI_KEY = "licai_jizhang_ui_v1";
function loadFold() {
  /* c 是「项目款项」自己的折叠桶：以前和 h（持仓）混用，pruneFold 一清就把展开状态丢掉 */
  const out = { v: 1, h: [], d: [], l: [], i: [], c: [], rp: [], col: {}, staleM: 12 };
  try {
    const o = JSON.parse(localStorage.getItem(UI_KEY) || "null");
    if (o && typeof o === "object" && !Array.isArray(o)) {
      if (o.col && typeof o.col === "object" && !Array.isArray(o.col)) out.col = o.col;
      if (o.staleM > 0) out.staleM = o.staleM;
      ["h", "d", "l", "i", "c", "rp"].forEach(function (k) {
        if (Array.isArray(o[k])) out[k] = o[k].filter(function (x) { return typeof x === "string" && x; }).slice(0, 5000);
      });
    }
  } catch (e) { /* 坏值按全收起处理 */ }
  return out;
}
let uiFold = loadFold();
function foldKey(kind) {
  if (kind === "deposit") return "d";
  if (kind === "loan") return "l";
  if (kind === "investment") return "i";
  if (kind === "collect") return "c";   /* 项目款项各记各的，不和持仓抢同一个桶 */
  if (kind === "reimproj") return "rp";  /* .118 报销项目汇总卡独立折叠桶 */
  return "h";
}
function isOpen(kind, id) { return uiFold[foldKey(kind)].indexOf(id) >= 0; }
/* 点当前窗口的按钮 = 把这一窗内容收起来（只存 UI 键，不进账本/导出/同步） */
function isCollapsed(key) { return !!(uiFold.col && uiFold.col[key]); }
function toggleCollapse(key) {
  if (!uiFold.col || typeof uiFold.col !== "object") uiFold.col = {};
  uiFold.col[key] = !uiFold.col[key];
  saveFold();
  /* 收起/展开只是给当前窗口加一个 class（CSS 负责藏起来），箭头状态由 applyCollapse 负责；
     以前这里整页重渲染一遍，点一下要等十几毫秒才有反应。 */
  applyCollapse();
}
function applyCollapse() {
  const vh = document.getElementById("view-holdings"), vd = document.getElementById("view-deposits");
  if (vh) vh.classList.toggle("col-hold", isCollapsed("hold"));
  /* 只给当前窗口挂收起类：否则「投资」收起后切到「定期存款」，那条提示会留在眼前 */
  if (vd) ["dep", "cash", "invest"].forEach(function (k) {
    vd.classList.toggle("col-" + k, k === depTabNow() && isCollapsed(k));
  });
  /* 箭头按钮的展开状态：读屏和视觉都从这里取，不另存一份 */
  const fh = $("#foldHold"), fd = $("#foldDep");
  if (fh) {
    const c = isCollapsed("hold");
    fh.setAttribute("aria-expanded", c ? "false" : "true");
    fh.setAttribute("aria-label", (c ? "展开" : "收起") + (holdTabNow() === "stock" ? "股票" : "基金") + "列表");
  }
  if (fd) {
    const c = isCollapsed(depTabNow());
    const name = { dep: "定期存款", cash: "现金", invest: "投资" }[depTabNow()];
    fd.setAttribute("aria-expanded", c ? "false" : "true");
    fd.setAttribute("aria-label", (c ? "展开" : "收起") + name + "列表");
  }
}
function saveFold() {
  try { localStorage.setItem(UI_KEY, JSON.stringify(uiFold)); } catch (e) { /* 配额满 / 隐私模式：只影响记忆 */ }
}
function paintFold(host, open) {
  if (!host) return;
  host.classList.toggle("is-open", !!open);
  const head = host.querySelector("[data-fold]");
  if (head) head.setAttribute("aria-expanded", open ? "true" : "false");
}
function toggleFold(kind, id, host) {
  const arr = uiFold[foldKey(kind)];
  const i = arr.indexOf(id);
  if (i >= 0) arr.splice(i, 1); else arr.push(id);
  saveFold();
  /* 就地改 class，不重渲染：开关不跳滚动位置，也不触发 save()/广播/备份 */
  if (host) paintFold(host, i < 0); else render();
}
/* 记录被删掉后清掉残留 id，避免 UI 键无限长大 */
function pruneFold() {
  let changed = false;
  [["h", state.holdings], ["d", state.deposits], ["l", state.loans], ["i", state.investments], ["c", state.collections]].forEach(function (p) {
    const alive = {};
    (p[1] || []).forEach(function (x) {
      alive[x.id] = 1;
      if (p[0] === "c") alive["p:" + asStr(x.project)] = 1;   /* .115 项目卡按项目名分组，仍存 c 桶 */
    });
    const next = uiFold[p[0]].filter(function (id) { return alive[id]; });
    if (next.length !== uiFold[p[0]].length) { uiFold[p[0]] = next; changed = true; }
  });
  if (changed) saveFold();
}

/** 卡片底部：来源标签 + 状态徽标 + 操作按钮。三个页签的渲染共用，按钮由调用方拼 */
const BTN_EDIT_DEL = '<button type="button" class="mini" data-act="edit">编辑</button>' +
  '<button type="button" class="mini danger" data-act="del">删除</button>';
function itemFoot(srcHtml, pillHtml, actions) {
  return '<div class="item-foot">' + srcHtml + (pillHtml || "") +
    '<div class="row-actions">' + actions + '</div></div>';
}

/* ============ 渲染：持仓 ============ */
function srcLabel(h) {
  let base;
  if (h.source === "auto") {
    base = "自动" + (h.quoteSrc ? "（" + h.quoteSrc + "）" : "") + (h.priceAt ? " · " + relTime(h.priceAt) : "");
    if (h.priceDate) base += " · " + (h.kind === "fund" ? "净值 " : "行情 ") + h.priceDate + dateTag(h);
  } else if (h.source === "fail") {
    base = "自动失败" + (h.failMsg ? "（" + h.failMsg + "）" : "") +
      (h.priceAt ? " · 保留 " + relTime(h.priceAt) + "的值" : " · 尚未取到");
  } else {
    base = h.priceDate ? "手动 · " + h.priceDate + dateTag(h) : "手动录入";
  }
  if (h.mmf && h.moneyPer10k != null) base += " · 万份收益 " + Number(h.moneyPer10k).toFixed(4);
  return base;
}
/* 持仓分三个窗口：基金 / 股票 / 黄金。选择只存 UI 键，不进账本、不进导出、不进同步 */
const HOLD_KINDS = ["fund", "stock", "gold"];
const HOLD_LABEL = { fund: "基金", stock: "股票", gold: "黄金" };
const HOLD_UNIT = { fund: "份", stock: "股", gold: "克" };
/* 代码 → 市场：字母=美股（AAPL / BRK.B），5 位数字=港股（00700），6 位数字=沪深 */
function marketOf(code) {
  const c = String(code || "").trim().toUpperCase();
  if (/^[A-Z][A-Z.]{0,5}$/.test(c)) return "us";
  if (/^\d{5}$/.test(c)) return "hk";
  return "cn";
}
function curOfCode(code) { const m = marketOf(code); return m === "us" ? "USD" : (m === "hk" ? "HKD" : "CNY"); }
const CUR_SYMBOL = { CNY: "¥", USD: "US$", HKD: "HK$" };
function curSymbol(c) { return CUR_SYMBOL[String(c || "CNY")] || "¥"; }
/* 外币折算人民币：优先用手填/自动取的汇率，取不到给一个保守默认值并标注 */
function curRate(c) {
  const k = String(c || "CNY");
  if (k === "CNY") return 1;
  const r = num((state.fx && state.fx.rates || {})[k]);
  return r > 0 ? r : (k === "USD" ? 7.2 : 0.92);
}
function priceText(s) {
  const d = String(s.cur || "CNY") === "CNY" ? 4 : 2;
  return curSymbol(s.cur) + num(s.price).toFixed(d);
}
function holdKindOf(v) { return HOLD_KINDS.indexOf(v) >= 0 ? v : "fund"; }
function holdTabNow() { return holdKindOf(uiFold.tab); }
function setHoldTab(t) { uiFold.tab = holdKindOf(t); saveFold(); renderHoldings(); }
function renderHoldings() {
  applyCollapse();
  const box = $("#holdList");
  const tab = holdTabNow();
  const all = live(state.holdings);
  /* 每条的统计（市值、浮动盈亏…）在这一次渲染里只算一遍，汇总、排序、渲染卡片共用。
     以前排序的比较函数里现算 holdingStats，比较 n log n 次就重算 2n log n 遍。 */
  const statCache = new Map();
  const statOf = function (h) {
    let st = statCache.get(h.id);
    if (!st) { st = holdingStats(h); statCache.set(h.id, st); }
    return st;
  };
  const groups = {};
  HOLD_KINDS.forEach(function (k) { groups[k] = all.filter(function (h) { return holdKindOf(h.kind) === k; }); });
  const agg = function (arr) {
    return arr.reduce(function (a, h) {
      const st = statOf(h);
      a.mv += num(st.mv);
      a.pl += num(st.pl) + num(st.realized);      /* 收益 = 浮动 + 已实现 */
      return a;
    }, { mv: 0, pl: 0 });
  };
  /* 三个窗口 × 两个数字，顺序和分段按钮一致 */
  const cells = [];
  HOLD_KINDS.forEach(function (k) {
    const a = agg(groups[k]);
    cells.push([HOLD_LABEL[k] + "市值", money(a.mv), "", "点这里只看" + HOLD_LABEL[k], null, ' data-holdtab="' + k + '"']);
    cells.push([HOLD_LABEL[k] + "收益", signedMoney(a.pl), plClass(a.pl), "浮动盈亏 + 已实现", null, ' data-holdtab="' + k + '"']);
  });
  paintStats("#holdStats", cells);
  const seg = $("#holdSeg");
  if (seg) {
    Array.prototype.forEach.call(seg.querySelectorAll('input[name="holdTab"]'), function (r) { r.checked = r.value === tab; });
    HOLD_KINDS.forEach(function (k) { const n = $("#" + k + "Count"); if (n) n.textContent = groups[k].length; });
  }
  const list = groups[tab];
  if (!list.length) {
    /* 这一类其实有记录、只是全被藏起来了 → 别显示「还没有」，会以为数据丢了 */
    const allHidden = state.holdings.some(function (h) { return holdKindOf(h.kind) === tab; });
    patchHTML(box, allHidden
      ? hiddenEmptyHTML(HOLD_LABEL[tab])
      : '<div class="empty"><b>还没有' + HOLD_LABEL[tab] + '持仓</b>点右上「＋ 新增」开始记账</div>');
    return;
  }
  const sorted = list.slice().sort((a, b) => statOf(b).mv - statOf(a).mv);
  patchHTML(box, sorted.map(h => {
    const s = statOf(h);
    const open = isOpen("holding", h.id);
    return '<article class="item sm' + (open ? " is-open" : "") + '" data-id="' + esc(h.id) + '">' +
      '<div class="item-head" data-fold="holding" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
      '<div class="item-top">' +
        '<div class="item-title"><span class="tag ' + holdKindOf(h.kind) + '">' + HOLD_LABEL[holdKindOf(h.kind)] + '</span>' +
          '<b>' + esc(h.name || "未命名") + '</b><span class="code">' + esc(h.code || "—") + '</span></div>' +
        '<div class="item-value"><div class="num strong">' + (s.hasPrice ? moneyFull(s.mv) : "—") + '</div>' +
          '<div class="num small ' + (s.hasPrice ? plClass(s.pl) : "") + '">' +
          (s.hasPrice ? signedMoney(s.pl) + ' · ' + pct(s.plPct) : "暂无行情 · 未计算盈亏") + '</div></div>' +
      '</div>' +
      '<div class="item-sum">' +
        '<span>成本价 <i>' + s.cps.toFixed(4) + '</i></span>' +
        '<span>现价 <i>' + (s.hasPrice ? priceText(s) : "—") + '</i></span>' +
        (s.dayChg == null ? "" : '<span>涨跌额 <i class="' + (s.dayChg > 0 ? "up" : (s.dayChg < 0 ? "down" : "")) + '">' +
          (s.dayChg > 0 ? "+" : "") + curSymbol(s.cur) + Math.abs(s.dayChg).toFixed(2) + '</i></span>') +
        (h.priceDate ? '<span>' + (h.kind === "fund" ? "净值日 " : (h.kind === "gold" ? "金价日 " : "行情日 ")) +
          '<i>' + esc(h.priceDate) + '</i></span>' : "") +
        '<span>持有 <i>' + fmtNum(s.shares, 2) + HOLD_UNIT[holdKindOf(h.kind)] + '</i></span>' +
      '</div>' +
      (h.quoteNote ? '<p class="quote-note">' + esc(h.quoteNote) + '</p>' : "") +
      '<span class="chev" aria-hidden="true"></span>' +
      '</div>' +
      '<div class="fold">' +
      '<div class="kv">' +
        '<div><span>持有' + HOLD_UNIT[holdKindOf(h.kind)] + '数</span><b class="num">' + fmtNum(s.shares, 4) + '</b></div>' +
        '<div><span>成本价</span><b class="num">' + s.cps.toFixed(4) + '</b></div>' +
        '<div><span>现价</span><b class="num">' + (s.hasPrice ? priceText(s) : "—") + '</b></div>' +
        (h.kind === "stock" ? '<div><span>最后更新</span><b class="num">' +
          (h.quoteAt ? new Date(num(h.quoteAt)).toLocaleTimeString("zh-CN", { hour12: false }) : "—") + '</b></div>' : "") +
        (h.kind === "stock" && marketOf(h.code) !== "cn" ? '<div><span>涨跌额</span><b class="num ' +
          (s.dayChg == null ? "" : plClass(s.dayChg)) + '">' +
          (s.dayChg == null ? "—" : (s.dayChg > 0 ? "+" : "") + curSymbol(s.cur) + Math.abs(s.dayChg).toFixed(2)) + '</b></div>' +
          '<div><span>市值（人民币）</span><b class="num">' + money(s.mv) + '</b></div>' : "") +
        '<div><span>持仓成本</span><b class="num">' + money(s.cost) + '</b></div>' +
        (h.mmf ? '<div><span>万份收益折份额</span><b class="num">' + fmtNum(s.mmfAccrued, 4) +
          '<em class="hint" style="font-style:normal"> 份 · 已并入上方份额</em></b></div>' : "") +
        '<div><span>已实现盈亏</span><b class="num ' + plClass(s.realized) + '">' + signedMoney(s.realized) + '</b></div>' +
        '<div><span>日涨跌</span><b class="num ' + (s.dayPct == null ? "" : plClass(s.dayPct)) + '">' +
          (s.dayPct == null ? "—" : (s.dayPct > 0 ? "+" : "") + Number(s.dayPct).toFixed(2) + "%") + '</b></div>' +
        '<div><span>昨净值</span><b class="num">' + (s.prevPrice > 0 ? s.prevPrice.toFixed(4) : "—") + '</b></div>' +
        (h.kind === "gold" ? "" :
          '<div><span>分红方式</span><b class="num">' + (h.divMode === "reinvest" ? "红利再投资" : "现金分红") + '</b></div>' +
          '<div><span>分红</span><b class="num">' + ((h.dividends || []).length
            ? (h.dividends.length + " 笔 · 再投 " + fmtNum(divStats(h).newShares, 2) + " 份") : "未记录") + '</b></div>') +
        '<div><span>流水</span><b class="num"><button type="button" class="mini" data-act="tx" data-id="' +
          esc(h.id) + '">' + h.tx.length + ' 笔 ›</button></b></div>' +
      '</div>' +
      itemFoot('<span class="src ' + h.source + '">' + esc(srcLabel(h)) + '</span>',
        (function () { const st = staleInfo(h); return st ? '<span class="pill ' + st.tone + '">' + esc(st.text) + '</span>' : ''; })(),
        '<button type="button" class="mini" data-act="refresh">更新</button>' +
        '<button type="button" class="mini" data-act="buy">买入</button>' +
        '<button type="button" class="mini" data-act="sell">卖出</button>' +
        (h.kind === "gold" ? "" : '<button type="button" class="mini" data-act="div">分红</button>') +
        '<button type="button" class="mini" data-act="price">改价</button>' +
        BTN_EDIT_DEL) + '</div></article>';
  }).join(""));
}

/* ============ 到期提醒：提前天数可选（记住设置） ============ */
const DUE_OPTS = [7, 15, 30, 60, 90];
function dueDays() {
  const n = Math.round(num(uiFold.dueDays));
  return n >= 1 && n <= 365 ? n : 60;
}
function openDueDays() {
  const body =
    field("提前多少天提醒", '<div class="seg">' + DUE_OPTS.map(function (n) {
      return '<label><input type="radio" name="dd" value="' + n + '"' + (dueDays() === n ? " checked" : "") + '><span>' + n + " 天</span></label>";
    }).join("") + "</div>") +
    field("或者自己填（1–365）", '<input name="custom" type="text" inputmode="numeric" placeholder="留空就用上面选的">') +
    '<p class="hint">定存、借出、借入、还没入账的项目款项都按各自的到期日（项目款项按应入账日）算进这个提醒。</p>';
  Sheet.open("到期提醒 · 提前天数 · v" + APP_VERSION, body, function (v) {
    const c = numText(v.custom);
    let n;
    if (c.ok && !c.empty) n = Math.round(c.value);
    else n = Math.round(num(v.dd)) || dueDays();
    if (!(n >= 1 && n <= 365)) { toast("请填 1–365 天之间"); return false; }
    uiFold.dueDays = n;
    saveFold();
    renderOverview();
    toast("到期提醒改成提前 " + n + " 天");
    return true;
  }, "保存");
}

/* ============ 渲染：存款 ============ */
/* 10 天内到期的定存（提前支取过的不算：已经按支取日结息了） */
function depositsDueSoon() {
  return live(state.deposits)
    .map(function (d) { return { d: d, c: depositCalc(d) }; })
    .filter(function (x) { return !x.c.early && !x.c.matured && x.c.remaining > 0 && x.c.remaining <= 10; })
    .sort(function (a, b) { return a.c.remaining - b.c.remaining; });
}
function renderDepDue() {
  const bar = $("#depDue");
  if (!bar) return;
  const rows = depositsDueSoon();
  bar.hidden = !rows.length;
  if (!rows.length) { patchHTML(bar, ""); return; }
  const sum = rows.reduce(function (a, x) { return a + num(x.d.principal); }, 0);
  patchHTML(bar, "<b>" + rows.length + " 笔存款 10 天内到期</b><span>本金合计 " + money(sum) + " ›</span>");
  bar.setAttribute("aria-label", rows.length + " 笔存款 10 天内到期，点击查看");
}
function openDepDue() {
  const rows = depositsDueSoon();
  if (!rows.length) { toast("10 天内没有要到期的存款"); return; }
  const sum = rows.reduce(function (a, x) { return a + num(x.d.principal); }, 0);
  const body =
    '<div class="stats" style="margin-bottom:12px">' +
      statRow("笔数", rows.length + " 笔") +
      statRow("本金合计", money(sum)) +
    "</div>" +
    '<div class="dl-list">' + rows.map(function (x) {
      const d = x.d, c = x.c;
      return '<div class="dl-row" data-goto="deposits" data-goto-id="' + esc(d.id) + '" role="button" tabindex="0">' +
        '<div class="dl-main"><b>' + esc(d.bank || "未填银行") +
        (d.product ? " · " + esc(d.product) : "") + "</b><small>到期 " + esc(c.maturity) +
        " · " + (c.remaining <= 1 ? "明天到期" : "还有 " + c.remaining + " 天") +
        " · 到期利息 " + money(c.interest) + "</small></div>" +
        '<b class="num">' + money(d.principal) + "</b></div>";
    }).join("") + "</div>" +
    '<p class="hint" style="margin-top:10px">点某一行跳到那笔定存（会展开并闪一下）；到期后记得去银行取出来或转存，提前支取会按活期利率重算利息。</p>';
  Sheet.open("10 天内到期 · v" + APP_VERSION, body, function () { return true; }, "关闭");
}

function depTabNow() { return ["dep", "cash", "invest"].indexOf(uiFold.dtab) >= 0 ? uiFold.dtab : "dep"; }
function setDepTab(t) {
  uiFold.dtab = ["dep", "cash", "invest"].indexOf(t) >= 0 ? t : "dep";
  saveFold();
  renderDeposits();
}
function investCard(it) {
  const open = isOpen("investment", it.id);
  const roi = investROI(it), n = (it.dividends || []).length, div = investDivCNY(it);
  const cur = it.currency && it.currency !== "CNY" ? it.currency : "";
  const addons = (it.addons || []).length, photos = (it.photos || []).length;
  return '<article class="item sm' + (open ? " is-open" : "") + '" data-id="' + esc(it.id) + '">' +
    '<div class="item-head" data-fold="investment" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
      '<div class="item-top">' +
        '<div class="item-title"><span class="tag inv">投资</span><b>' + esc(it.project || "未命名项目") + '</b>' +
          '<span class="tag ' + investRisk(it).cls + '">' + investRisk(it).text + '</span>' +
          (cur ? '<span class="code">' + esc(cur) + '</span>' : '') +
          (photos ? '<span class="code">📷' + photos + '</span>' : '') + '</div>' +
        '<div class="item-value"><div class="num strong">' + moneyFull(investPrincipalCNY(it)) + '</div>' +
          '<div class="num small up">' + (div > 0 ? "分红 " + money(div) : "还没分红") + '</div></div>' +
      '</div>' +
      '<div class="item-sum">' +
        '<span>投资日 <i>' + esc(it.date) + '</i></span>' +
        '<span>回报率 <i>' + roi.toFixed(2) + '%</i></span>' +
        (cur ? '<span>本金 <i>' + esc(cur) + " " + money(investPrincipal(it), 0) + '</i></span>' : "") +
        '<span>' + (it.contact ? esc(it.contact) : "未填联系人") + '</span>' +
      '</div>' +
      '<span class="chev" aria-hidden="true"></span>' +
    '</div>' +
    '<div class="fold">' +
      '<div class="kv">' +
        '<div><span>投资金额</span><b class="num">' + (cur ? esc(cur) + " " : "") + money(it.amount) + '</b></div>' +
        (cur ? '<div><span>折合人民币</span><b class="num">' + money(investPrincipalCNY(it)) + ' · ' + fxRateOf(it).toFixed(4) + '</b></div>' : "") +
        '<div><span>追投</span><b class="num">' + (addons ? addons + " 笔 · " + money(investAddonCNYSum(it)) : "没有") + '</b></div>' +
        '<div><span>投资日期</span><b class="num">' + esc(it.date) + '</b></div>' +
        '<div><span>联系人</span><b class="num">' + (it.contact ? esc(it.contact) : "—") + '</b></div>' +
        '<div><span>联系电话</span><b class="num">' + (it.phone ? esc(it.phone) : "—") + '</b></div>' +
        '<div><span>回款本金</span><b class="num' + (investBackSum(it) > 0 ? " up" : "") + '">' + money(Math.max(0, investPrincipal(it) - investBackSum(it))) + '</b></div>' +
        '<div><span>已回款</span><b class="num">' + money(investBackSum(it)) + ' · ' + (it.repays || []).length + ' 笔</b></div>' +
        '<div><span>项目状态</span><b class="num ' + investRisk(it).cls + '">' + investRisk(it).text + '</b></div>' +
        '<div><span>累计分红</span><b class="num up">' + money(div) + ' · ' + n + ' 笔</b></div>' +
        '<div><span>投资回报率</span><b class="num' + (roi > 0 ? " up" : "") + '">' + roi.toFixed(2) + '%</b></div>' +
        (it.note ? '<div><span>备注</span><b class="num">' + esc(it.note) + '</b></div>' : '') +
      '</div>' +
      itemFoot('<span class="src">仅记录 · 不计入总资产</span>', "",
        '<button type="button" class="mini" data-invest="addon" data-id="' + esc(it.id) + '">追投</button>' +
        '<button type="button" class="mini" data-invest="divs" data-id="' + esc(it.id) + '">分红</button>' +
        '<button type="button" class="mini" data-invest="repay" data-id="' + esc(it.id) + '">回款</button>' +
        '<button type="button" class="mini" data-invest="photos" data-id="' + esc(it.id) + '">照片' + (photos ? " " + photos : "") + '</button>' +
        '<button type="button" class="mini" data-invest="edit" data-id="' + esc(it.id) + '">改</button>' +
        '<button type="button" class="mini danger" data-invest="del" data-id="' + esc(it.id) + '">删</button>') +
    '</div></article>';
}
function renderInvestments() {
  const box = $("#investList");
  if (!box) return;
  const t = investmentTotals();
  const ic = $("#invCount");
  if (ic) ic.textContent = t.count;
  paintStats("#invStats", [
    ["项目数", t.count + " 个", "", "", "", 'data-invsum="projects"'],
    ["投资本金", money(t.amount), "", "", "", 'data-invsum="amount"'],
    ["累计分红", money(t.div), t.div > 0 ? "up" : "", "", "", 'data-invsum="div"'],
    ["投资回报率", t.roi.toFixed(2) + "%", t.div > 0 ? "up" : "", "", "", 'data-invsum="roi"'],
    /* 两张回款卡片：只显示项目个数，和上面「项目数 2 个」同款同宽；点开看明细 */
    ["已回本金", live(state.investments).filter(function (it) { return investBackSum(it) > 0.004; }).length + " 个",
      "up", "点开看每个项目的回款", null, 'data-investlist="backed"'],
    ["未回本金", live(state.investments).filter(function (it) { return investBackSum(it) <= 0.004; }).length + " 个",
      "", "只列一笔本金都没回过的项目", null, 'data-investlist="unbacked"'],
    ["已分红", live(state.investments).filter(function (it) { return (it.dividends || []).length > 0; }).length + " 个",
      "up", "点开看已分红的项目", null, 'data-investlist="divd"']
  ]);
  if (!t.count) {
    patchHTML(box, state.investments.length
      ? hiddenEmptyHTML("投资")
      : '<div class="empty"><b>还没有投资</b>点上面的「＋ 新增投资」记一笔投出去的钱</div>');
    return;
  }
  patchHTML(box, live(state.investments).slice().sort(function (a, b) {
    return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0);
  }).map(investCard).join(""));
}
/* ============ 报销页：垫付/到账两笔只走现金账户 + 收支流水，不进任何收益/资产口径 ============ */
function reimTabNow() {
  const el = document.querySelector('input[name="reimtab"]:checked');
  return el && el.value === "done" ? "done" : "pending";
}
function setReimTab(v) {
  const t = v === "done" ? "done" : "pending";
  ["pending", "done"].forEach(function (k) {
    const r = document.querySelector('input[name="reimtab"][value="' + k + '"]');
    if (r) r.checked = k === t;
  });
  renderReimburse();
}
function reimProjectName(pid) {
  if (!pid) return "";
  const p = (Array.isArray(state.reimbProjects) ? state.reimbProjects : []).filter(function (x) { return x && x.id === pid; })[0];
  return p ? (asStr(p.name).trim() || "未命名项目") : "";
}
/* ============ .118 报销项目汇总：一个项目一张卡，点开看垫付/回款/未回 ============
   口径只有 reimProjectStats() 一处：
     垫付笔数 = 该项目关联报销记录条数（pending + done 全算）；垫付金额 = 这些记录金额之和
     回款 = status=done：回款笔数=done 条数，回款金额=done 金额之和
     未回 = status=pending：未回笔数=pending 条数，未回金额=pending 金额之和
   恒等式：垫付金额 = 回款金额 + 未回金额；垫付笔数 = 回款笔数 + 未回笔数
   专门指报销款到账（done），与 collections 里的项目实际收入无关。 */
const REIM_NONE_KEY = "__none__";
function reimProjectStats() {
  const all = Array.isArray(state.reimbursements) ? state.reimbursements : [];
  const bucket = {};
  all.forEach(function (r) {
    if (!r || typeof r !== "object") return;
    const nm = r.projectId ? reimProjectName(r.projectId) : "";
    const key = nm ? ("p:" + r.projectId) : REIM_NONE_KEY;
    const g = bucket[key] || (bucket[key] = {
      key: key, name: nm || "未指定项目", rows: [],
      advanceCount: 0, advanceAmount: 0,
      doneCount: 0, doneAmount: 0,
      pendingCount: 0, pendingAmount: 0
    });
    g.rows.push(r);
    g.advanceCount += 1;
    g.advanceAmount += num(r.amount);
    if (r.status === "done") { g.doneCount += 1; g.doneAmount += num(r.amount); }
    else { g.pendingCount += 1; g.pendingAmount += num(r.amount); }
  });
  return Object.keys(bucket).map(function (k) {
    const g = bucket[k];
    g.doneAmount = cash2(g.doneAmount);
    g.pendingAmount = cash2(g.pendingAmount);
    /* 两处金额恒等式恒成立，显示值也严格相等 */
    g.advanceAmount = cash2(g.doneAmount + g.pendingAmount);
    return g;
  }).sort(function (a, b) {
    if (a.key === REIM_NONE_KEY) return 1;      /* 未指定项目永远排最后 */
    if (b.key === REIM_NONE_KEY) return -1;
    if (b.advanceAmount !== a.advanceAmount) return b.advanceAmount - a.advanceAmount;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });
}
function reimProjectOpen(g) { return isOpen("reimproj", g.key); }
/* .120 合并卡：一张卡同时承担「项目管理」和「按项目看明细」。
   组来源 = 全部 reimbProjects（含 0 笔垫付的）+ 未指定项目分组（仅当有未关联垫付）。
   笔数/金额仍只走 reimProjectStats() 一根口径，这里只负责把没记录的项目补成空组。 */
function reimDisplayGroups() {
  const byKey = {};
  reimProjectStats().forEach(function (g) { byKey[g.key] = g; });
  const projects = Array.isArray(state.reimbProjects) ? state.reimbProjects : [];
  const out = projects.map(function (p) {
    const key = "p:" + p.id;
    const g = byKey[key];
    if (g) { g.name = asStr(p.name).trim() || g.name; g.pid = p.id; g.note = asStr(p.note || ""); return g; }
    return {
      key: key, pid: p.id, name: asStr(p.name).trim() || "未命名项目", note: asStr(p.note || ""), rows: [],
      advanceCount: 0, advanceAmount: 0, doneCount: 0, doneAmount: 0, pendingCount: 0, pendingAmount: 0
    };
  });
  const none = byKey[REIM_NONE_KEY];
  if (none) { none.pid = ""; out.push(none); }
  out.sort(function (a, b) {
    if (a.key === REIM_NONE_KEY) return 1;
    if (b.key === REIM_NONE_KEY) return -1;
    if (b.advanceAmount !== a.advanceAmount) return b.advanceAmount - a.advanceAmount;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });
  return out;
}
function renderReimProjects() {
  const box = $("#reimProjList");
  if (!box) return;
  const all = Array.isArray(state.reimbursements) ? state.reimbursements : [];
  const groups = reimDisplayGroups();
  const totalEl = $("#reimProjTotal");
  /* 未回金额合计与现金页「待报销」共用 pendingReimbTotal()，两处永远相等 */
  if (totalEl) totalEl.textContent = money(pendingReimbTotal());
  const hint = $("#reimProjHint");
  if (hint) hint.textContent = groups.length
    ? "点项目展开看逐笔明细：垫付 / 已回 / 未回，每笔右侧「修改」可改错账。改名/删除只动报销项目，不影响「借款 → 项目款项」。"
    : "还没有报销项目。点右上「＋ 新建项目」建一个，登记垫付时就能选它。";
  patchHTML(box, groups.length ? groups.map(function (g) {
    const open = reimProjectOpen(g);
    const pendTone = g.pendingCount ? "up" : "";
    const isNone = g.key === REIM_NONE_KEY;
    const rows = g.rows.slice().sort(function (a, b) {
      return a.date < b.date ? 1 : (a.date > b.date ? -1 : num(b.updatedAt) - num(a.updatedAt));
    });
    return '<article class="item' + (open ? " is-open" : "") + '" data-id="' + esc(g.key) + '">' +
      '<div class="item-head" data-fold="reimproj" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
        '<div class="item-top"><div class="item-title"><span class="tag inv">' + (isNone ? "分组" : "项目") + '</span><b>' + esc(g.name) + '</b></div>' +
        '<div class="item-value"><div class="num strong">' + money(g.advanceAmount) + '</div>' +
        '<div class="num small">' + g.advanceCount + ' 笔垫付</div></div></div>' +
        '<div class="item-sum"><span>垫付 <i>' + g.advanceCount + ' 笔 / ' + money(g.advanceAmount) + '</i></span>' +
        '<span>已回 <i>' + g.doneCount + ' 笔 / ' + money(g.doneAmount) + '</i></span>' +
        '<span>未回 <i class="' + pendTone + '">' + g.pendingCount + ' 笔 / ' + money(g.pendingAmount) + '</i></span>' +
        '<span class="row-actions">' + (isNone
          ? '<span class="hint" style="font-size:11px">系统分组 · 无需管理</span>'
          : '<button type="button" class="mini" data-reim="projedit" data-id="' + esc(g.pid) + '">改名</button>' +
            '<button type="button" class="mini" data-reim="projdel" data-id="' + esc(g.pid) + '">删除</button>') +
        '</span></div><span class="chev" aria-hidden="true"></span></div>' +
        '<div class="fold">' +
          '<div class="kv">' +
            '<div><span>垫付笔数</span><b class="num">' + g.advanceCount + ' 笔</b></div>' +
            '<div><span>垫付金额</span><b class="num">' + money(g.advanceAmount) + '</b></div>' +
            '<div><span>已回笔数</span><b class="num down">' + g.doneCount + ' 笔</b></div>' +
            '<div><span>已回金额</span><b class="num down">' + money(g.doneAmount) + '</b></div>' +
            '<div><span>未回笔数</span><b class="num ' + pendTone + '">' + g.pendingCount + ' 笔</b></div>' +
            '<div><span>未回金额</span><b class="num ' + pendTone + '">' + money(g.pendingAmount) + '</b></div>' +
          '</div>' +
          '<p class="hint" style="margin-top:8px">核对：' + money(g.advanceAmount) + ' = ' + money(g.doneAmount) + ' + ' + money(g.pendingAmount) +
          '；' + g.advanceCount + ' 笔 = ' + g.doneCount + ' 笔 + ' + g.pendingCount + ' 笔。「已回」只指报销款到账，与项目款项的实际收入无关。</p>' +
          (g.note ? '<p class="hint">项目备注：' + esc(g.note) + '</p>' : '') +
          (rows.length
            ? '<div class="rep-box" style="margin-top:9px"><div class="rep-head"><span>逐笔明细 · ' + rows.length + ' 笔</span></div>' +
              '<div class="rep-list">' + rows.map(function (r) {
                const dn = r.status === "done";
                return '<div class="rep-row" data-id="' + esc(r.id) + '">' +
                  '<span class="rep-d">' + esc(r.date) + '</span>' +
                  '<em>' + esc(r.title || "未填事项") + '</em>' +
                  '<b class="num ' + (dn ? "down" : pendTone) + '">' + money(r.amount) + '</b>' +
                  '<span class="mini">' + (dn ? "已回 " + esc(r.doneDate || "—") : "未回") + '</span>' +
                  '<span class="row-actions">' +
                  (dn
                    ? '<button type="button" class="mini" data-reim="undone" data-id="' + esc(r.id) + '">退回未报销</button>' +
                      '<button type="button" class="mini danger" data-reim="delreim" data-id="' + esc(r.id) + '">删除</button>'
                    : '') +
                  '<button type="button" class="mini" data-reim="edit" data-id="' + esc(r.id) + '">修改</button>' +
                  '</span>' +
                  '</div>';
              }).join("") + '</div></div>'
            : '<p class="hint" style="margin-top:8px">这个项目还没有关联垫付。登记垫付时选它，逐笔明细就会出现在这里。</p>') +
        '</div></article>';
  }).join("") : '<div class="empty" style="padding:14px"><b>还没有报销项目</b>点右上「＋ 新建项目」建一个</div>');
}
/* 新建 / 改名共用一个弹窗。name 必填，note 选填；只写 reimbProjects */
function openReimProjectForm(id) {
  const cur = id ? (Array.isArray(state.reimbProjects) ? state.reimbProjects : [])
    .filter(function (p) { return p && p.id === id; })[0] : null;
  const body =
    field("项目名称（必填）", '<input name="name" type="text" maxlength="60" placeholder="例如：南昌大学电表项目" value="' + esc(cur ? cur.name : "") + '">') +
    field("备注（选填）", '<input name="note" type="text" maxlength="120" placeholder="给这个项目写点说明，可留空" value="' + esc(cur ? (cur.note || "") : "") + '">') +
    '<p class="hint">报销项目是独立的，只用于给报销垫付分类，和「借款 → 项目款项」里的项目无关。</p>';
  Sheet.open((cur ? "改名报销项目" : "新建报销项目") + " · v" + APP_VERSION, body, function (v) {
    const nm = asStr(v.name).trim().slice(0, 60);
    if (!nm) { toast("请填项目名称"); return false; }
    if (!Array.isArray(state.reimbProjects)) state.reimbProjects = [];
    if (state.reimbProjects.some(function (p) { return p && p.id !== id && asStr(p.name).trim() === nm; })) {
      toast("已经有同名项目了，换个名字吧"); return false;
    }
    const note = asStr(v.note).trim().slice(0, 120);
    if (cur) { cur.name = nm; cur.note = note; cur.updatedAt = Date.now(); }
    else state.reimbProjects.push({ id: uid(), name: nm, note: note, createdAt: Date.now(), updatedAt: Date.now() });
    toast(cur ? "报销项目已改名" : "报销项目已建好");
    commit();
    return true;
  }, cur ? "保存" : "新建项目");
}
/* 删除项目：有垫付关联时明确提示这些垫付会归到「未指定项目」，记录本身不丢 */
function deleteReimProject(id) {
  const list = Array.isArray(state.reimbProjects) ? state.reimbProjects : [];
  const cur = list.filter(function (p) { return p && p.id === id; })[0];
  if (!cur) { toast("没找到这个项目"); return; }
  const reims = Array.isArray(state.reimbursements) ? state.reimbursements : [];
  const linked = reims.filter(function (r) { return r && r.projectId === id; }).length;
  const nm = asStr(cur.name).trim() || "未命名项目";
  const tip = linked
    ? "删除「" + nm + "」后，关联的 " + linked + " 笔报销垫付会归到「未指定项目」，记录本身不会丢，金额和回款状态都不变。确定删除吗？"
    : "确定删除报销项目「" + nm + "」吗？这个项目目前没有关联的垫付。";
  Sheet.open("删除报销项目 · v" + APP_VERSION,
    '<p class="hint">' + esc(tip) + '</p>', function () {
      if (Array.isArray(state.reimbProjects)) {
        state.reimbProjects = state.reimbProjects.filter(function (p) { return p && p.id !== id; });
      }
      if (linked && Array.isArray(state.reimbursements)) {
        state.reimbursements.forEach(function (r) { if (r && r.projectId === id) r.projectId = ""; });
      }
      toast(linked ? ("项目已删除，" + linked + " 笔垫付归到「未指定项目」") : "报销项目已删除");
      commit();
      return true;
    }, "删除项目");
}
function renderReimburse() {
  renderReimProjects();

  const box = $("#reimList");
  if (!box) return;
  const all = Array.isArray(state.reimbursements) ? state.reimbursements : [];
  const pend = all.filter(function (r) { return r && r.status !== "done"; });
  const done = all.filter(function (r) { return r && r.status === "done"; });
  const bd = $("#reimBuild");
  if (bd) bd.textContent = "v" + APP_VERSION;
  const st = $("#reimStats");
  if (st) paintStats(st, [
    ["待报销合计", money(pendingReimbTotal()), "up", "所有未收回垫付之和，只做提醒，不进资产口径"],
    ["待报销 / 已报销", num(pend.length) + " / " + num(done.length)]
  ]);
  const tab = reimTabNow();
  const seg = $("#reimSeg");
  if (seg) Array.prototype.forEach.call(seg.querySelectorAll('input[name="reimtab"]'), function (r) { r.checked = r.value === tab; });
  const rows = (tab === "done" ? done : pend).slice().sort(function (a, b) {
    return a.date < b.date ? 1 : (a.date > b.date ? -1 : num(b.updatedAt) - num(a.updatedAt));
  });
  patchHTML(box, rows.length ? rows.map(function (r) {
    const isDone = r.status === "done";
    const pj = reimProjectName(r.projectId);
    return '<article class="item sm" data-id="' + esc(r.id) + '">' +
      '<div class="item-top"><div class="item-title"><span class="tag ' + (isDone ? "dep" : "gold") + '">' +
        (isDone ? "已报销" : "待报销") + '</span><b>' + esc(r.title || "未填事项") + '</b></div>' +
      '<div class="item-value"><div class="num strong">' + money(r.amount) + '</div></div></div>' +
      '<div class="item-sum">' +
        '<span>垫付日 <i>' + esc(r.date) + '</i></span>' +
        '<span>垫付账户 <i>' + esc(CASH_LABEL[r.paidFrom] || r.paidFrom) + '</i></span>' +
        (pj ? '<span>所属项目 <i>' + esc(pj) + '</i></span>' : '') +
        (isDone ? '<span>到账 <i>' + esc(r.doneDate || "—") + ' · ' + esc(CASH_LABEL[r.doneTo] || r.doneTo) + '</i></span>' : '') +
      '</div>' +
      itemFoot('<span class="src">' + (isDone ? "已报销 · 不进收益/资产" : "已垫付 · 待收回") + '</span>', '',
        (isDone
          ? '<button type="button" class="mini" data-reim="undone" data-id="' + esc(r.id) + '">退回未报销</button>' +
            '<button type="button" class="mini danger" data-reim="delreim" data-id="' + esc(r.id) + '">删除</button>'
          : '<button type="button" class="mini" data-reim="done" data-id="' + esc(r.id) + '">已到账</button>') +
        '<button type="button" class="mini" data-reim="edit" data-id="' + esc(r.id) + '">修改</button>') +
      '</article>';
  }).join("") : '<div class="empty" style="padding:14px"><b>' + (tab === "done" ? "还没有已报销的记录" : "还没有待报销的垫付") + '</b>' +
    (tab === "done" ? "收回垫付款后点「已到账」记到这里" : "点上面「＋ 登记垫付」记一笔") + '</div>');
}
function reimAccountOptions(sel) {
  const p = state.cashParts || {};
  return CASH_KEYS.map(function (k) {
    return '<option value="' + k + '"' + (k === sel ? " selected" : "") + '>' + CASH_LABEL[k] + " · " + money(num(p[k])) + '</option>';
  }).join("");
}
function reimProjectOptions(sel) {
  const list = Array.isArray(state.reimbProjects) ? state.reimbProjects : [];
  return '<option value="">不关联项目</option>' + list.map(function (p) {
    const nm = asStr(p.name).trim() || "项目";
    return '<option value="' + esc(p.id) + '"' + (p.id === sel ? " selected" : "") + '>' + esc(nm) + '</option>';
  }).join("");
}
function openReimForm() {
  const body =
    field("事项", '<input name="title" type="text" maxlength="120" required placeholder="如：代付南昌大学电表款">') +
    field("垫付金额（元）", '<input name="amount" type="text" inputmode="decimal" required placeholder="0">') +
    field("垫付账户", '<select name="paidFrom">' + reimAccountOptions("bank") + '</select>') +
    field("垫付日期", '<input name="date" type="date" required value="' + todayISO() + '">') +
    field("所属项目（可选）", '<select name="projectId">' + reimProjectOptions("") + '</select>') +
    '<p class="hint">保存后从垫付账户扣掉这笔钱，并记一笔「报销垫付」支出流水；到账时再点「已到账」加回账户。两笔都不进累计收益、不计资产、不算利息。项目是报销里独立管理的，可在页面上方「报销项目」里新建。</p>';
  Sheet.open("登记垫付 · v" + APP_VERSION, body, function (v) {
    const title = asStr(v.title).trim();
    if (!title) { toast("请填事项"); return false; }
    const t = numText(v.amount);
    if (!t.ok) { toast("金额填的不是数字"); return false; }
    if (t.empty || t.value <= 0) { toast("金额需大于 0"); return false; }
    const date = asStr(v.date).trim();
    if (!isDateStr(date)) { toast("日期格式不对"); return false; }
    if (CASH_KEYS.indexOf(v.paidFrom) < 0) { toast("请选择垫付账户"); return false; }
    if (!Array.isArray(state.reimbursements)) state.reimbursements = [];
    const rec = {
      id: uid(), title: title, amount: t.value, paidFrom: v.paidFrom, date: date,
      status: "pending", doneDate: "", doneTo: "", projectId: asStr(v.projectId).trim(), updatedAt: Date.now()
    };
    /* 先扣钱：余额不足时 cashDelta 会标记 CASH_SHORT 并整笔回滚，这里就别把报销记录和流水留下 */
    cashDelta(-t.value, v.paidFrom);
    if (CASH_SHORT.v != null) return false;
    state.reimbursements.push(rec);
    logCashFlow("reimburse-out", -t.value, v.paidFrom, date, "报销垫付 · " + title, rec.id);
    commit();
    toast("已登记垫付 " + money(t.value));
    return true;
  }, "登记垫付");
}
/* .120 每笔报销可修改：复用新增表单的字段，预填当前值；保存时更新这一笔并同步现金流水。
   口径：报销垫付/到账是「现金 ↔ 待报销」的搬运，不进收益/资产/利息。修改时把旧的两笔现金
   反向冲回、再按新值记两笔，净额按账户合并后一次过账；待报销合计由 pendingReimbTotal() 现算，
   所以改金额后现金余额、待报销、项目汇总三处自动一致。 */
function reimCashLogRow(kind, id, notePrefix) {
  const list = Array.isArray(state.cashLog) ? state.cashLog : [];
  let row = list.filter(function (x) { return x && x.locked && x.ref && x.ref.kind === kind && x.ref.id === id; })[0];
  if (!row) row = list.filter(function (x) { return x && x.locked && !x.ref && String(x.note || "").indexOf(notePrefix) === 0; })[0];
  return row || null;
}
function openReimEditForm(id) {
  const cur = (Array.isArray(state.reimbursements) ? state.reimbursements : [])
    .filter(function (r) { return r && r.id === id; })[0];
  if (!cur) { toast("没找到这笔报销"); return; }
  const isDone = cur.status === "done";
  const body =
    field("事项", '<input name="title" type="text" maxlength="120" required value="' + esc(cur.title || "") + '">') +
    field("垫付金额（元）", '<input name="amount" type="text" inputmode="decimal" required value="' + esc(fmtNum(num(cur.amount), 2)) + '">') +
    field("垫付账户", '<select name="paidFrom">' + reimAccountOptions(cur.paidFrom) + '</select>') +
    field("垫付日期", '<input name="date" type="date" required value="' + esc(cur.date) + '">') +
    field("所属报销项目", '<select name="projectId">' + reimProjectOptions(cur.projectId || "") + '</select>') +
    (isDone
      ? field("到账账户（已报销）", '<select name="doneTo">' + reimAccountOptions(cur.doneTo || "bank") + '</select>') +
        field("到账日期（已报销）", '<input name="doneDate" type="date" required value="' + esc(cur.doneDate || cur.date) + '">')
      : "") +
    '<p class="hint">' + (isDone ? "这笔已报销。" : "这笔还没到账。") +
    '修改只更新这一笔，不会新增记录；「已报销 / 待报销」状态请继续用列表里的「已到账」操作。' +
    '改金额会同步冲回旧流水再按新值记账，现金余额、待报销合计、项目汇总三处始终对齐；都不进累计收益、不计资产、不算利息。</p>';
  Sheet.open("修改报销 · v" + APP_VERSION, body, function (v) {
    const title = asStr(v.title).trim();
    if (!title) { toast("请填事项"); return false; }
    const t = numText(v.amount);
    if (!t.ok) { toast("金额填的不是数字"); return false; }
    if (t.empty || t.value <= 0) { toast("金额需大于 0"); return false; }
    const date = asStr(v.date).trim();
    if (!isDateStr(date)) { toast("日期格式不对"); return false; }
    if (CASH_KEYS.indexOf(v.paidFrom) < 0) { toast("请选择垫付账户"); return false; }
    let doneTo = asStr(cur.doneTo).trim() || "bank", doneDate = asStr(cur.doneDate).trim() || date;
    if (isDone) {
      if (CASH_KEYS.indexOf(v.doneTo) < 0) { toast("请选择到账账户"); return false; }
      doneTo = v.doneTo;
      doneDate = asStr(v.doneDate).trim();
      if (!isDateStr(doneDate)) { toast("到账日期格式不对"); return false; }
    }
    const oldAmt = num(cur.amount);
    const net = {};
    function adj(acct, amt) { if (!acct || !amt) return; net[acct] = cash2((net[acct] || 0) + amt); }
    adj(cur.paidFrom, oldAmt);                 // 冲回旧垫付扣款
    if (isDone) adj(cur.doneTo, -oldAmt);      // 冲回旧到账加回
    adj(v.paidFrom, -t.value);                  // 按新值重新扣垫付
    if (isDone) adj(v.doneTo, t.value);         // 按新值重新加到账
    const keys = Object.keys(net).filter(function (k) { return Math.abs(net[k]) >= 0.005; })
      .sort(function (a, b) { return net[b] - net[a]; });   // 先加后扣，减少中间态余额不足
    keys.forEach(function (k) { cashDelta(net[k], k); });
    if (CASH_SHORT.v != null) return false;    // 余额不足：整笔回滚，原记录不动
    /* 现金已按净额过账，这里只把两条流水就地改成新值，不重复动余额 */
    const outRow = reimCashLogRow("reimburse-out", id, "报销垫付 · ");
    if (outRow) {
      outRow.amount = t.value; outRow.kind = "out"; outRow.account = v.paidFrom;
      outRow.date = date; outRow.note = "报销垫付 · " + title; outRow.updatedAt = Date.now();
    } else logCashFlow("reimburse-out", -t.value, v.paidFrom, date, "报销垫付 · " + title, id);
    if (isDone) {
      const inRow = reimCashLogRow("reimburse-in", id, "报销到账 · ");
      if (inRow) {
        inRow.amount = t.value; inRow.kind = "in"; inRow.account = doneTo;
        inRow.date = doneDate; inRow.note = "报销到账 · " + title; inRow.updatedAt = Date.now();
      } else logCashFlow("reimburse-in", t.value, doneTo, doneDate, "报销到账 · " + title, id);
    }
    cur.title = title; cur.amount = t.value; cur.paidFrom = v.paidFrom;
    cur.date = date; cur.projectId = asStr(v.projectId).trim();
    if (isDone) { cur.doneTo = doneTo; cur.doneDate = doneDate; }
    cur.updatedAt = Date.now();
    commit();
    toast("报销记录已修改 " + money(t.value));
    return true;
  }, "保存修改");
}
function openReimDoneForm(id) {
  const rec = (Array.isArray(state.reimbursements) ? state.reimbursements : []).filter(function (r) { return r && r.id === id && r.status !== "done"; })[0];
  if (!rec) { toast("这条不在待报销里了"); return; }
  const body =
    '<p class="hint">' + esc(rec.title) + " · 垫付 " + money(rec.amount) + "（" + esc(CASH_LABEL[rec.paidFrom] || rec.paidFrom) + "，" + esc(rec.date) + "）</p>" +
    field("到账账户", '<select name="doneTo">' + reimAccountOptions("bank") + '</select>') +
    field("到账日期", '<input name="doneDate" type="date" required value="' + todayISO() + '">') +
    '<p class="hint">单笔一次性销账：保存后把 ' + money(num(rec.amount)) + ' 加回到账账户，记一笔「报销到账」收入流水，这条转为已报销。不进累计收益、不算利息。</p>';
  Sheet.open("报销到账 · v" + APP_VERSION, body, function (v) {
    const date = asStr(v.doneDate).trim();
    if (!isDateStr(date)) { toast("日期格式不对"); return false; }
    if (CASH_KEYS.indexOf(v.doneTo) < 0) { toast("请选择到账账户"); return false; }
    const cur = (Array.isArray(state.reimbursements) ? state.reimbursements : []).filter(function (r) { return r && r.id === id; })[0];
    if (!cur || cur.status === "done") { toast("这条已经到账过了"); return false; }
    cur.status = "done"; cur.doneDate = date; cur.doneTo = v.doneTo; cur.updatedAt = Date.now();
    cashDelta(num(cur.amount), v.doneTo);
    logCashFlow("reimburse-in", num(cur.amount), v.doneTo, date, "报销到账 · " + cur.title, cur.id);
    commit();
    toast("已记到账 " + money(num(cur.amount)));
    return true;
  }, "确认到账");
}
/* ===== v123：已报销逐笔「退回未报销」与「删除」 =====
   退回：只撤销那一笔到账过账（reimburse-in），状态打回未回，保留垫付（reimburse-out）不动。
         现金 -金额、待报销 +金额、项目汇总 已回-1/未回+1、垫付笔数与金额不变。
         到账本就不进累计收益/应计利息/收益日历，所以这些口径逐值不变；总资产里的现金项
         随回款冲回同步 -金额（total = 基金市值 + 定存本金 + 现金 + 借出余额，口径未改）。
         到账账户余额不足则整笔拒绝、状态不变。 */
function undoReimDone(id) {
  const cur = (Array.isArray(state.reimbursements) ? state.reimbursements : [])
    .filter(function (r) { return r && r.id === id && r.status === "done"; })[0];
  if (!cur) { toast("这条不在已报销里了"); return; }
  const amt = num(cur.amount);
  const body =
    '<p class="hint">' + esc(cur.title || "未填事项") + " · " + money(amt) +
    "（到账账户 " + esc(CASH_LABEL[cur.doneTo] || cur.doneTo) + "，" + esc(cur.doneDate || "—") + "）</p>" +
    '<p class="hint">退回后：这条转为「待报销」，从到账账户冲回 ' + money(amt) +
    '，现金页「待报销」+' + money(amt) + '，项目汇总「已回 -1 笔 / 未回 +1 笔」，垫付笔数和金额不变。' +
    '退回后可再点「已到账」重新报销。若到账账户余额不足会整笔拒绝，状态不变。</p>';
  Sheet.open("退回未报销 · v" + APP_VERSION, body, function () {
    const c = (Array.isArray(state.reimbursements) ? state.reimbursements : [])
      .filter(function (r) { return r && r.id === id && r.status === "done"; })[0];
    if (!c) { toast("这条已经不在已报销里了"); return false; }
    const a = num(c.amount);
    const inRow = reimCashLogRow("reimburse-in", id, "报销到账 · ");
    const acct = (inRow && inRow.account) ? inRow.account : (c.doneTo || "bank");
    cashDelta(-a, acct);                    // 把当初那笔到账现金冲回
    if (CASH_SHORT.v != null) return false; // 余额不足：整笔回滚，记录状态不动
    if (Array.isArray(state.cashLog) && inRow) state.cashLog = state.cashLog.filter(function (x) { return x !== inRow; });
    c.status = "pending"; c.doneDate = ""; c.doneTo = ""; c.updatedAt = Date.now();
    commit();
    toast("已退回未报销 " + money(a));
    return true;
  }, "确认退回");
}
/* 删除已报销：两笔过账都撤销（垫付 +金额回原账户、到账 -金额冲回），净额 0、现金余额不变；
   两条自动流水一起删掉不留孤儿，记录整条移除。累计收益/资产分布/应计利息/收益日历不变。 */
function deleteReimDone(id) {
  const cur = (Array.isArray(state.reimbursements) ? state.reimbursements : [])
    .filter(function (r) { return r && r.id === id && r.status === "done"; })[0];
  if (!cur) { toast("这条不在已报销里了"); return; }
  const amt = num(cur.amount);
  const body =
    '<p class="hint">' + esc(cur.title || "未填事项") + " · " + money(amt) +
    "（垫付 " + esc(CASH_LABEL[cur.paidFrom] || cur.paidFrom) + "，" + esc(cur.date) +
    "；到账 " + esc(CASH_LABEL[cur.doneTo] || cur.doneTo) + "，" + esc(cur.doneDate || "—") + "）</p>" +
    '<p class="hint">删除后：整笔报销记录移除，垫付和到账两笔现金过账一起冲回，净额 0、现金余额不变，' +
    '两条自动收支流水一并删掉不留孤儿。项目汇总少一笔垫付与一笔已回；现金页「待报销」不变（这笔本来已回，不计入待报销）。' +
    '累计收益、资产分布、应计利息、收益日历都不变。若到账账户余额不足会整笔拒绝，记录不动。</p>';
  Sheet.open("删除已报销 · v" + APP_VERSION, body, function () {
    const c = (Array.isArray(state.reimbursements) ? state.reimbursements : [])
      .filter(function (r) { return r && r.id === id && r.status === "done"; })[0];
    if (!c) { toast("这条已经不在已报销里了"); return false; }
    const a = num(c.amount);
    const outRow = reimCashLogRow("reimburse-out", id, "报销垫付 · ");
    const inRow  = reimCashLogRow("reimburse-in",  id, "报销到账 · ");
    const net = {};
    function adj(acct, v) { if (!acct || !v) return; net[acct] = cash2((net[acct] || 0) + v); }
    adj(outRow ? outRow.account : (c.paidFrom || "bank"),  a);   // 撤销垫付扣款（加回）
    adj(inRow  ? inRow.account  : (c.doneTo || "bank"),  -a);    // 撤销到账加回（冲回）
    const keys = Object.keys(net).filter(function (k) { return Math.abs(net[k]) >= 0.005; })
      .sort(function (x, y) { return net[y] - net[x]; });        // 先加后扣，减少中间态余额不足
    keys.forEach(function (k) { cashDelta(net[k], k); });
    if (CASH_SHORT.v != null) return false;                      // 余额不足：整笔回滚，记录不动
    if (Array.isArray(state.cashLog) && (outRow || inRow)) {
      state.cashLog = state.cashLog.filter(function (x) { return x !== outRow && x !== inRow; });
    }
    state.reimbursements = state.reimbursements.filter(function (r) { return r && r.id !== id; });
    commit();
    toast("已删除报销 " + money(a));
    return true;
  }, "确认删除");
}
function renderCashPane() {

  const p = normCashParts(state.cashParts, state.cash);
  const sumEl = $("#cashPageSum");
  if (sumEl) sumEl.textContent = money(cashSum(p));
  const reimEl = $("#cashReimbSum");
  if (reimEl) reimEl.textContent = money(pendingReimbTotal());
  const grid = $("#cashPageParts");
  if (grid) {
    patchHTML(grid, CASH_KEYS.map(function (k) {
      const isBank = k === "bank";
      return '<div class="cash-acct' + (num(p[k]) < 0 ? " neg" : "") + '">' +
        '<div class="cash-acct-head"><span>' + CASH_LABEL[k] + "</span>" +
          (isBank ? '<button type="button" class="mini" data-bank="manage">管理</button>' : "") + "</div>" +
        '<b class="num">' + money(p[k]) + "</b></div>";
    }).join(""));
  }
  const bar = $("#cashPageBar");
  if (bar) {
    const html = cashBarHTML(p);          /* 页面和弹窗共用一份比例条 */
    bar.hidden = !html;
    patchHTML(bar, html);
  }
  const dv = $("#cashPageDiv");
  if (dv) dv.textContent = money(investmentTotals().div);
  renderCashLogPage();
}
function renderDeposits() {
  const box = $("#depList");
  const tab = depTabNow();
  applyCollapse();
  const pane = $("#depPane"), cashPane = $("#cashPane"), invPane = $("#investPane");
  if (pane) pane.hidden = tab !== "dep";
  if (cashPane) cashPane.hidden = tab !== "cash";
  if (invPane) invPane.hidden = tab !== "invest";
  const addBtn = $("#btnDepAdd");
  if (addBtn) addBtn.hidden = tab !== "dep";
  const seg = $("#depSeg");
  if (seg) {
    Array.prototype.forEach.call(seg.querySelectorAll('input[name="depTab"]'), function (r) { r.checked = r.value === tab; });
    const dc = $("#depCount");
    if (dc) dc.textContent = live(state.deposits).length;
  }
  /* 只画当前子页签：以前切到「定期存款」也会顺手把「现金」那 500 条流水和
     「投资」那一片卡片全重建一遍（实测多花 1.0 ms 左右，还会让隐藏节点参与布局）。
     另外两个子页签保持隐藏，等点过去时（setDepTab → renderDeposits）再画，内容照样最新。 */
  renderDepDue();
  if (tab === "cash") renderCashPane();
  else if (tab === "invest") renderInvestments();
  else renderDepList();
}
function renderDepList() {
  const box = $("#depList");
  if (!box) return;
  if (!live(state.deposits).length) {
    patchHTML(box, state.deposits.length
      ? hiddenEmptyHTML("定期存款")
      : '<div class="empty"><b>还没有定期存款</b>点右上「＋ 新增」录入一笔</div>');
    patchHTML($("#depStats"), "");
    return;
  }
  let principal = 0, accrued = 0, matInterest = 0;
  const rows = live(state.deposits).map(d => {
    const c = depositCalc(d);
    principal += num(d.principal); accrued += c.accrued; matInterest += c.interest;
    return { d, c };
  }).sort((a, b) => a.c.remaining - b.c.remaining);

  paintStats("#depStats", [
    ["本金合计", money(principal), ""],
    ["到期利息合计", money(matInterest), "up"],
    ["已计利息合计", money(accrued), "up"],
    ["加权年利率", principal > 0 ? (rows.reduce((a, x) => a + num(x.d.principal) * num(x.d.rate), 0) / principal).toFixed(2) + "%" : "—", ""]
  ]);

  patchHTML(box, rows.map(function (x) {
    const d = x.d, c = x.c;
    const open = isOpen("deposit", d.id);
    return '<article class="item sm' + (open ? " is-open" : "") + '" data-id="' + esc(d.id) + '">' +
      '<div class="item-head" data-fold="deposit" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
      '<div class="item-top">' +
        '<div class="item-title"><span class="tag dep">定存</span><b>' + esc(d.bank) + '</b>' +
          (d.product ? '<span class="code">' + esc(d.product) + '</span>' : '') + '</div>' +
        '<div class="item-value"><div class="num strong">' + moneyFull(d.principal) + '</div>' +
          '<div class="num small ' + (c.matured ? "warn" : "up") + '">' +
          (c.early ? "提前支取 · 利息 " + money(c.accrued) : (c.matured ? "已到期可支取" : "已计 " + money(c.accrued))) +
          '</div></div>' +
      '</div>' +
      '<div class="item-sum">' +
        '<span>年利率 <i>' + num(d.rate).toFixed(2) + '%</i></span>' +
        '<span>到期 <i>' + esc(c.maturity) + '</i></span>' +
        '<span>' + (c.early ? "已提前支取" : (c.matured ? "已到期" : "剩余 <i>" + c.remaining + " 天</i>")) + '</span>' +
        (c.early ? '<span>支取 <i>' + esc(c.earlyDate) + '</i></span>' : '') +
      '</div>' +
      '<span class="chev" aria-hidden="true"></span>' +
      '</div>' +
      '<div class="fold">' +
      '<div class="kv">' +
        '<div><span>年利率</span><b class="num">' + num(d.rate).toFixed(2) + '%</b></div>' +
        '<div><span>起存日</span><b class="num">' + d.startDate + '</b></div>' +
        '<div><span>到期日</span><b class="num">' + c.maturity + '</b></div>' +
        (c.early ? '<div><span>支取日</span><b class="num">' + c.earlyDate + ' · 活期 ' + num(c.earlyRate).toFixed(2) + '%</b></div>' : '') +
        '<div><span>期限</span><b class="num">' + termLabel(d.termValue, d.termUnit) + '</b></div>' +
        '<div><span>到期利息</span><b class="num up">' + money(c.interest) + '</b></div>' +
        '<div><span>' + (c.matured ? "已过天数" : "剩余天数") + '</span><b class="num">' +
          (c.matured ? c.totalDays : c.remaining) + ' 天</b></div>' +
      '</div>' +
      '<div class="bar"><i style="width:' + (c.progress * 100).toFixed(1) + '%"></i></div>' +
      itemFoot('<span class="src manual">' + (d.compound ? "年复利" : "单利") + ' · ' + c.basis + ' 天' +
        (c.early ? " · 已提前支取" : "") + '</span>', "",
        (c.matured && !d.maturedAt && !c.early ? '<button type="button" class="mini up" data-depmature="' + esc(d.id) + '">到期入账</button>' : '') +
        '<button type="button" class="mini" data-act="edit" data-kind="deposit">编辑</button>' +
        '<button type="button" class="mini danger" data-del="' + esc(d.id) + '" data-kind="deposit">删除</button>') + '</div></article>';
  }).join(""));
}

/* ============ 渲染：借款 ============ */
function renderLoans() {
  const lv = $("#loanBuild");
  if (lv) lv.textContent = "v" + APP_VERSION;
  const box = $("#loanList");
  if (!box) return;
  const rows = live(state.loans).map(function (l) { return { l: l, c: loanCalc(l) }; })
    .sort(function (a, b) {
      const sa = a.c.balance <= 0.004 ? 1 : 0, sb = b.c.balance <= 0.004 ? 1 : 0;
      if (sa !== sb) return sa - sb;                       // 未结清的排前面
      return a.c.maturity < b.c.maturity ? -1 : (a.c.maturity > b.c.maturity ? 1 : 0);
    });
  const P = rows.reduce((a, x) => a + num(x.l.amount), 0);
  const repaidP = rows.reduce((a, x) => a + x.c.repaidPrincipal, 0);
  const paidInt = rows.reduce((a, x) => a + x.c.interestPaid, 0);
  const balance = rows.reduce((a, x) => a + x.c.balance, 0);
  const due = rows.reduce((a, x) => a + x.c.interestDue, 0);
  const overdue = rows.filter(x => x.c.overdueDays > 0).length;
  /* 完成 = 本金还清 且 利息付清（利率 0 的借款，利息天然为 0，还清本金就算完成） */
  const done = rows.filter(x => x.c.balance <= 0.004 && x.c.interestDue <= 0.004).length;
  paintStats("#loanStats", [
    ["借出本金", money(P), "", "每一笔借出去多少", null, ' data-loan="principal"'],
    ["已还本金", money(repaidP), repaidP > 0 ? "down" : "", "收回本金的每一笔", null, ' data-loan="repaid"'],
    ["已付利息", money(paidInt), paidInt > 0 ? "down" : "", "收到的每一笔利息", null, ' data-loan="interest"'],
    ["实际收款", money(repaidP + paidInt), "", "本金 + 利息", null, ' data-loan="received"'],
    ["未还本金", money(balance), "", "还欠着的本金", null, ' data-loan="balance"'],
    ["应收利息", money(due), due > 0 ? "up" : "", "本金 × 年利率 × 年限 − 已付利息，只是应收，不计入总资产", null, ' data-loan="due"'],
    ["逾期", overdue + " 笔", overdue > 0 ? "warn" : "", "过了到期日还欠着的", null, ' data-loan="overdue"'],
    ["已完成", done + " 笔", done > 0 ? "down" : "", "本金和利息都收齐了", null, ' data-loan="done"']
  ]);

  if (!rows.length) {
    patchHTML(box, state.loans.length
      ? hiddenEmptyHTML("借款记录")
      : '<div class="empty"><b>还没有借出记录</b>点右上角「＋ 新增」记一笔借出去的钱</div>');
    return;
  }
  const today = todayISO();
  patchHTML(box, rows.map(function (x) {
    const l = x.l, c = x.c;
    const open = isOpen("loan", l.id);
    /* 本金、利息各自算清：只有两样都清才叫已结清 */
    const pClear = c.balance <= 0.004, iClear = c.interestDue <= 0.004;
    const settled = pClear && iClear;
    const tag = settled ? "已结清"
      : (pClear ? "本金已结清，利息未结清"
      : (iClear ? "利息已结清，本金未结清"
      : (c.overdueDays > 0 ? "逾期 " + c.overdueDays + " 天" : "剩余 " + Math.max(0, daysBetween(today, c.maturity)) + " 天")));
    const tone = settled ? "down" : (c.overdueDays > 0 ? "warn" : "up");
    const rowOf = function (r) {
      return '<div class="rep-row" data-id="' + esc(l.id) + '" data-kind="loan"><span class="rep-d">' + esc(r.date) + '</span>' +
        '<b class="num">' + money(r.amount) + '</b>' +
        '<em>' + esc(r.note || (r.kind === "principal" ? "本金" : "利息")) + '</em>' +
        '<button type="button" class="mini" data-repedit="' + esc(r.id) + '">改</button>' +
        '<button type="button" class="mini danger" data-repdel="' + esc(r.id) + '">撤销</button></div>';
    };
    const pRows = c.reps.filter(x => x.kind === "principal").map(rowOf).join("");
    const iRows = c.reps.filter(x => x.kind === "interest").map(rowOf).join("");
    const reps =
      '<div class="rep-box"><div class="rep-head"><span>还款（本金）· ' + c.principalCount + ' 笔</span>' +
        '<button type="button" class="mini" data-act="addrep">＋ 记一笔还款（本金）</button></div>' +
        (pRows ? '<div class="rep-list">' + pRows + '</div>' : '<p class="hint">还没有还款记录</p>') + '</div>' +
      '<div class="rep-box"><div class="rep-head"><span>已付利息 · ' + c.interestCount + ' 笔</span>' +
        '<button type="button" class="mini" data-act="addint">＋ 记一笔已付利息</button></div>' +
        (iRows ? '<div class="rep-list">' + iRows + '</div>' : '<p class="hint">还没有收息记录</p>') + '</div>';
    return '<article class="item' + (open ? " is-open" : "") + '" data-id="' + esc(l.id) + '">' +
      '<div class="item-head" data-fold="loan" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
      '<div class="item-top">' +
        '<div class="item-title"><span class="tag loan">借款</span><b>' + esc(l.borrower || "未填借款人") + '</b>' +
          '<span class="code">' + moneyFull(l.amount) + '</span></div>' +
        '<div class="item-value"><div class="num strong">' + moneyFull(c.balance) + '</div>' +
          '<div class="num small ' + tone + '">' + tag + '</div></div>' +
      '</div>' +
      '<div class="item-sum">' +
        '<span>未还本金 <i>' + moneyFull(c.balance) + '</i></span>' +
        '<span>' + rateText(l) + '</span>' +
        '<span>到期 <i>' + esc(c.maturity) + '</i></span>' +
        (c.overpaid > 0.004 ? '<span class="warn">多收 <i>' + money(c.overpaid) + '</i></span>' : '') +
      '</div>' +
      '<span class="chev" aria-hidden="true"></span>' +
      '</div>' +
      '<div class="fold">' +
      '<div class="kv">' +
        '<div><span>借款金额</span><b class="num">' + money(l.amount) + '</b></div>' +
        '<div><span>借款时间</span><b class="num">' + esc(l.startDate) + '</b></div>' +
        '<div><span>借款期限</span><b class="num">' + termLabel(l.termValue, l.termUnit) + '</b></div>' +
        '<div><span>利率</span><b class="num">' + rateText(l) + '</b></div>' +
        '<div><span>已还本金</span><b class="num down">' + money(c.repaidPrincipal) + '</b></div>' +
        '<div><span>已付利息</span><b class="num down">' + money(c.interestPaid) + '</b></div>' +
        '<div><span>实际收款</span><b class="num">' + money(c.receivedCash) + '</b></div>' +
        '<div><span>未还本金</span><b class="num">' + money(c.balance) + '</b></div>' +
        '<div title="本金 × 年利率 × 年限 − 已付利息"><span>应收利息</span><b class="num up">' + money(c.interestDue) + '</b></div>' +
        '<div><span>本息合计</span><b class="num">' + money(c.total) + '</b></div>' +
        '<div><span>到期日</span><b class="num">' + esc(c.maturity) + '</b></div>' +
        (num(l.overdueRate) > 0 ? '<div><span>逾期利率</span><b class="num">' + num(l.overdueRate).toFixed(2) + '%／年 · 罚息 ' + money(c.penalty) + '</b></div>' : '') +
        (l.phone ? '<div><span>联系电话</span><b class="num">' + esc(l.phone) + '</b></div>' : '') +
      '</div>' +
      reps +
      '<div style="margin-top:8px"><button type="button" class="mini" data-photo="open" data-id="' + esc(l.id) + '" data-kind="loan">照片 ' +
        ((l.photos || []).length ? "（" + l.photos.length + " 张）" : "· 上传 / 下载") + '</button></div>' +
      (l.note ? '<p class="hint note expandable" data-note="' + esc(l.id) + '" data-notekind="loan" role="button" tabindex="0">' + esc(l.note) + '</p>' : '') +
      itemFoot('<span class="src manual">' + (c.repayCount
        ? "还款 " + c.principalCount + " 笔 · 收息 " + c.interestCount + " 笔" : "未还过款") + '</span>', "",
        '<div class="row-actions"><button type="button" class="mini" data-edit="' + esc(l.id) + '" data-kind="loan">编辑</button>' +
        '<button type="button" class="mini danger" data-del="' + esc(l.id) + '" data-kind="loan">删除</button></div>') +
      '</div></article>';
  }).join(""));
}

/* ============ 借款页：借出 / 借入 / 项目款项（三个平级窗口） ============ */
function loanTabNow() {
  const el = document.querySelector('input[name="loantab"]:checked');
  return el ? el.value : "loan";
}
function setLoanTab(v) {
  const t = ["loan", "borrow", "collect"].indexOf(v) >= 0 ? v : "loan";
  ["loan", "borrow", "collect"].forEach(function (k) {
    const p = $("#loanPanel-" + k);
    if (p) p.hidden = k !== t;
    const r = document.querySelector('input[name="loantab"][value="' + k + '"]');
    if (r) r.checked = k === t;
  });
  if (t === "borrow") renderBorrowings();
  else if (t === "collect") renderCollections();
}
/* 借款卡片（借出、借入共用一套渲染，只换文案方向） */
function debtCardHTML(l, c, open, kind) {
  const today = todayISO();
  const pClear = c.balance <= 0.004, iClear = c.interestDue <= 0.004;
  const settled = pClear && iClear;
  const tag = settled ? "已结清"
    : (pClear ? "本金已结清，利息未结清"
    : (iClear ? "利息已结清，本金未结清"
    : (c.overdueDays > 0 ? "逾期 " + c.overdueDays + " 天" : "剩余 " + Math.max(0, daysBetween(today, c.maturity)) + " 天")));
  const tone = settled ? "down" : (c.overdueDays > 0 ? "warn" : "up");
  const out = kind === "borrow";
  const who = l.name || (out ? "未填出借人" : "未填借款人");
  const rowOf = function (r) {
    return '<div class="rep-row"><span class="rep-d">' + esc(r.date) + '</span>' +
      '<b class="num">' + money(r.amount) + '</b>' +
      '<em>' + esc(r.note || (r.kind === "principal" ? "本金" : "利息")) + '</em>' +
      '<button type="button" class="mini" data-repedit="' + esc(r.id) + '" data-id="' + esc(l.id) + '" data-kind="' + kind + '">改</button>' +
      '<button type="button" class="mini danger" data-repdel="' + esc(r.id) + '" data-id="' + esc(l.id) + '" data-kind="' + kind + '">撤销</button></div>';
  };
  const pRows = c.reps.filter(x => x.kind === "principal").map(rowOf).join("");
  const iRows = c.reps.filter(x => x.kind === "interest").map(rowOf).join("");
  const photoN = (l.photos || []).length;
  return '<article class="item' + (open ? " is-open" : "") + '" data-id="' + esc(l.id) + '">' +
    '<div class="item-head" data-fold="' + (out ? "borrow" : "loan") + '" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
    '<div class="item-top">' +
      '<div class="item-title"><span class="tag ' + (out ? "inv" : "loan") + '">' + (out ? "借入" : "借出") + '</span><b>' + esc(who) + '</b>' +
        '<span class="code">' + moneyFull(l.amount) + '</span></div>' +
      '<div class="item-value"><div class="num strong">' + moneyFull(c.balance) + '</div>' +
        '<div class="num small ' + tone + '">' + tag + '</div></div>' +
    '</div>' +
    '<div class="item-sum">' +
      '<span>' + (out ? "未还本金" : "未还本金") + ' <i>' + moneyFull(c.balance) + '</i></span>' +
      '<span>' + rateText(l) + '</span>' +
      '<span>到期 <i>' + esc(c.maturity) + '</i></span>' +
      (photoN ? '<span>照片 <i>' + photoN + '</i></span>' : '') +
      (l.phone ? '<span>电话 <i>' + esc(l.phone) + '</i></span>' : '') +
    '</div><span class="chev" aria-hidden="true"></span></div>' +
    '<div class="fold">' +
    '<div class="kv">' +
      '<div><span>' + (out ? "借入金额" : "借款金额") + '</span><b class="num">' + money(l.amount) + '</b></div>' +
      '<div><span>起算日</span><b class="num">' + esc(l.startDate) + '</b></div>' +
      '<div><span>期限</span><b class="num">' + termLabel(l.termValue, l.termUnit) + '</b></div>' +
      '<div><span>利率</span><b class="num">' + rateText(l) + '</b></div>' +
      '<div><span>已还本金</span><b class="num down">' + money(c.repaidPrincipal) + '</b></div>' +
      '<div><span>' + (out ? "已付利息" : "已付利息") + '</span><b class="num down">' + money(c.interestPaid) + '</b></div>' +
      '<div><span>未还本金</span><b class="num">' + money(c.balance) + '</b></div>' +
      '<div><span>' + (out ? "应付利息" : "应收利息") + '</span><b class="num up">' + money(c.interestDue) + '</b></div>' +
      '<div><span>到期日</span><b class="num">' + esc(c.maturity) + '</b></div>' +
    '</div>' +
    '<div class="rep-box"><div class="rep-head"><span>还款（本金）· ' + c.principalCount + ' 笔</span>' +
      '<button type="button" class="mini" data-act="addrep" data-id="' + esc(l.id) + '" data-kind="' + kind + '">＋ 记一笔</button></div>' +
      (pRows ? '<div class="rep-list">' + pRows + '</div>' : '<p class="hint">还没有还款记录</p>') + '</div>' +
    '<div class="rep-box"><div class="rep-head"><span>已付利息 · ' + c.interestCount + ' 笔</span>' +
      '<button type="button" class="mini" data-act="addint" data-id="' + esc(l.id) + '" data-kind="' + kind + '">＋ 记一笔</button></div>' +
      (iRows ? '<div class="rep-list">' + iRows + '</div>' : '<p class="hint">还没有付息记录</p>') + '</div>' +
    '<div style="margin-top:8px"><button type="button" class="mini" data-photo="open" data-id="' + esc(l.id) + '" data-kind="' + kind + '">照片 ' +
      (photoN ? "（" + photoN + " 张）" : "· 上传 / 下载") + '</button></div>' +
    (l.note ? '<p class="hint note expandable" data-note="' + esc(l.id) + '" data-notekind="' + kind + '" role="button" tabindex="0">' + esc(l.note) + '</p>' : '') +
    '<div class="row-actions"><button type="button" class="mini" data-edit="' + esc(l.id) + '" data-kind="' + kind + '">编辑</button>' +
      '<button type="button" class="mini danger" data-del="' + esc(l.id) + '" data-kind="' + kind + '">删除</button></div>' +
    '</div></article>';
}
function renderBorrowings() {
  const box = $("#borrowList");
  const bb = $("#borrowBuild");
  if (bb) bb.textContent = "v" + APP_VERSION;
  if (!box) return;
  const rows = live(state.borrowings).map(function (l) { return { l: l, c: loanCalc(l) }; })
    .sort(function (a, b) { return (a.c.balance <= 0.004 ? 1 : 0) - (b.c.balance <= 0.004 ? 1 : 0); });
  const P = rows.reduce((a, x) => a + num(x.l.amount), 0);
  const bal = rows.reduce((a, x) => a + x.c.balance, 0);
  const paid = rows.reduce((a, x) => a + x.c.interestPaid, 0);
  const due = rows.reduce((a, x) => a + x.c.interestDue, 0);
  const done = rows.filter(x => x.c.balance <= 0.004 && x.c.interestDue <= 0.004).length;
  paintStats("#borrowStats", [
    ["借入本金", money(P), "", "每一笔借进来多少", null, ' data-bsum="principal"'],
    ["未还本金", money(bal), "", "还欠着的本金", null, ' data-bsum="balance"'],
    ["已付利息", money(paid), paid > 0 ? "down" : "", "付出去的利息", null, ' data-bsum="interest"'],
    ["未付利息", money(due), due > 0 ? "up" : "", "应付未付，不计入总资产", null, ' data-bsum="due"'],
    ["已完成", done + " 笔", done > 0 ? "down" : "", "本金利息都付清了", null, ' data-bsum="done"']
  ]);
  if (!rows.length) {
    patchHTML(box, state.borrowings.length ? hiddenEmptyHTML("借入记录")
      : '<div class="empty"><b>还没有借入记录</b>点右上角「＋ 新增」记一笔借进来的钱</div>');
    return;
  }
  patchHTML(box, rows.map(function (x) { return debtCardHTML(x.l, x.c, isOpen("borrow", x.l.id), "borrow"); }).join(""));
}
/* 实际入账：填了就以它为准（现金真的到账多少），没填才用入账明细汇总 */
function collectGot(c) {
  const a = num(c && c.actual);
  if (a > 0) return a;
  return (c && c.entries || []).reduce(function (x, e) { return x + num(e.amount); }, 0);
}
/* v124：「实际收入」统一口径 = 到账合计 − 项目支出合计（净额）。
   全 App 凡是标注「实际收入」的汇总显示都只走这两个函数，绝不出现两处数字不一致。
   g.income（到账毛额）保持原义：待收差额、回款进度、已收齐状态仍按「到账 vs 合同」判断，
   逐条到账流水明细也仍显示各自真实到账金额（毛额），互不影响。 */
function collectNetIncome(g) { return cash2(num(g && g.income) - num(g && g.expenseSum)); }
function collectNetSum(groups) {
  return cash2((groups || []).reduce(function (a, g) { return a + collectNetIncome(g); }, 0));
}
/* .115 项目款项：同名项目合并成一张卡。所有派生值只展示，不写回任何账本口径。 */
function collectGroupKey(name) {
  const n = asStr(name).trim() || "未命名项目";
  return "p:" + n;
}
function collectGroups() {
  const map = new Map();
  live(state.collections).forEach(function (c) {
    const name = asStr(c.project).trim() || "未命名项目";
    const key = collectGroupKey(name);
    let g = map.get(key);
    if (!g) { g = { key: key, name: name, items: [], contract: 0, income: 0, expenses: [], expenseSum: 0 }; map.set(key, g); }
    g.items.push(c);
    g.contract += num(c.contract);
    g.income += collectGot(c);
    (c.expenses || []).forEach(function (e) { g.expenses.push({ e: e, cid: c.id }); g.expenseSum += num(e.amount); });
  });
  const arr = Array.from(map.values());
  arr.forEach(function (g) {
    g.left = g.contract - g.income;
    g.done = g.contract > 0.004 && g.income >= g.contract - 0.004;
    g.pct = g.contract > 0.004 ? Math.max(0, Math.min(100, g.income / g.contract * 100)) : 0;
  });
  arr.sort(function (a, b) { return (a.done ? 1 : 0) - (b.done ? 1 : 0) || a.name.localeCompare(b.name, "zh-CN"); });
  return arr;
}
function findCollectGroup(key) {
  return collectGroups().filter(function (g) { return g.key === key; })[0] || null;
}
function collectGroupOpen(g) {
  return isOpen("collect", g.key) || g.items.some(function (c) { return isOpen("collect", c.id); });
}
/* 实际收入只认真正写进现金账户的流水：ref.kind=collect。二次补差按差额记，冲正为负，天然不会重复。 */
function collectActualRows(g) {
  const ids = {};
  (g ? g.items : live(state.collections)).forEach(function (c) { ids[c.id] = 1; });
  const rows = (state.cashLog || []).filter(function (x) {
    return x && x.ref && x.ref.kind === "collect" && ids[x.ref.id] && (x.kind === "in" || x.kind === "out");
  }).map(function (x) {
    return {
      t: x.note || "项目款项入账",
      s: (isDateStr(x.date) ? x.date : "") + " · " + (cashAccountLabel(x.account) || "未选账户") + (x.kind === "out" ? " · 冲正" : " · 到账"),
      v: x.kind === "in" ? num(x.amount) : -num(x.amount)
    };
  });
  if (rows.length) return rows;
  /* 极老备份没有 ref 流水：用现有入账字段兜底，金额仍与 collectGot 同源 */
  (g ? g.items : live(state.collections)).forEach(function (c) {
    if (num(c.actual) > 0) {
      rows.push({ t: "实际入账（老数据）", s: c.date + " · " + (cashAccountLabel(c.account) || "未选账户"), v: num(c.actual) });
    } else {
      (c.entries || []).forEach(function (e) {
        rows.push({ t: "二次入账（老数据）", s: e.date + " · " + (cashAccountLabel(e.account) || "未选账户"), v: num(e.amount) });
      });
    }
  });
  return rows;
}
/* v124：把每条到账流水和它的现金流水行、来源入账对齐，供「改 / 删」按差额过账。
   新流水在 ref.eid 记下来源入账 id；老数据靠 金额+账户+日期 匹配，匹配不到就只当现金流水。 */
function collectFlowRows(g) {
  const items = g ? g.items : live(state.collections);
  const ids = {}; items.forEach(function (c) { ids[c.id] = 1; });
  const pool = {};
  items.forEach(function (c) {
    pool[c.id] = (Array.isArray(c.entries) ? c.entries : []).map(function (e) {
      return { id: e.id, amount: num(e.amount), account: asStr(e.account), date: asStr(e.date), used: false };
    });
  });
  const logs = (state.cashLog || []).filter(function (x) {
    return x && x.ref && x.ref.kind === "collect" && ids[x.ref.id] && (x.kind === "in" || x.kind === "out");
  });
  const out = [];
  if (logs.length) {
    logs.forEach(function (x) {
      const cid = x.ref.id, c = items.filter(function (it) { return it.id === cid; })[0] || null;
      let eid = asStr(x.ref.eid || ""), source = "cash";
      if (eid && pool[cid]) {
        const m = pool[cid].filter(function (p) { return p.id === eid; })[0];
        if (m) { m.used = true; source = "entry"; }
      } else if (pool[cid]) {
        const m = pool[cid].filter(function (p) {
          return !p.used && Math.abs(p.amount - num(x.amount)) < 0.005 && p.account === x.account && p.date === x.date;
        })[0];
        if (m) { eid = m.id; m.used = true; source = "entry"; }
      }
      if (source === "cash" && c && num(c.actual) > 0 && Math.abs(num(c.actual) - num(x.amount)) < 0.005) source = "actual";
      out.push({ flowId: x.id, cid: cid, eid: eid, source: source,
                 amount: num(x.amount), account: asStr(x.account), date: asStr(x.date),
                 note: asStr(x.note), kind: x.kind });
    });
    return out;
  }
  /* 极老备份没有 ref 流水：用 actual / entries 兜底（这些没有现金流水行，不可改删） */
  items.forEach(function (c) {
    if (num(c.actual) > 0) out.push({ flowId: "", cid: c.id, eid: "", source: "actual",
      amount: num(c.actual), account: asStr(c.account), date: asStr(c.date), note: "实际入账（老数据）", kind: "in" });
    else (c.entries || []).forEach(function (e) {
      out.push({ flowId: "", cid: c.id, eid: e.id, source: "entry", amount: num(e.amount),
        account: asStr(e.account), date: asStr(e.date), note: asStr(e.note) || "二次入账（老数据）", kind: "in" });
    });
  });
  return out;
}
function collectFlowById(fid) {
  return ((state.cashLog || []).filter(function (x) { return x && x.id === fid; })[0]) || null;
}
function collectEntryById(cid, eid) {
  const c = (state.collections || []).filter(function (x) { return x && x.id === cid; })[0];
  if (!c || !eid) return null;
  return (c.entries || []).filter(function (x) { return x && x.id === eid; })[0] || null;
}
function renderCollections() {
  const box = $("#collectList");
  const cb = $("#collectBuild");
  if (cb) cb.textContent = "v" + APP_VERSION;
  if (!box) return;
  const groups = collectGroups();
  const contractSum = groups.reduce((a, g) => a + g.contract, 0);
  const incomeSum = groups.reduce((a, g) => a + g.income, 0);
  const netSum = collectNetSum(groups);   /* v124：实际收入净额，汇总层唯一口径 */
  const expenseSum = groups.reduce((a, g) => a + g.expenseSum, 0);
  const dueSum = groups.reduce((a, g) => a + Math.max(0, g.left), 0);
  const doneCount = groups.filter(g => g.done).length;
  paintStats("#collectStats", [
    ["项目数", groups.length + " 个", "", "同名项目合并成一张卡", null, ' data-csum="count"'],
    ["合同总额", money(contractSum), "", "手工填写，不是收入", null, ' data-csum="contract"'],
    ["实际收入", money(netSum), "down", "到账减项目支出（净额）", null, ' data-csum="income"'],
    ["项目支出", money(expenseSum), "up", "独立台账，不碰现金", null, ' data-csum="expense"'],
    ["待收差额", money(dueSum), "", "合同总额减到账合计", null, ' data-csum="due"'],
    ["已收齐", doneCount + " 个", "down", "收入达到合同总额", null, ' data-csum="done"']
  ]);
  if (!groups.length) {
    patchHTML(box, state.collections.length ? hiddenEmptyHTML("项目款项")
      : '<div class="empty"><b>还没有项目款项</b>点右上角「＋ 新增」建一个项目，填合同总额和联系人</div>');
    return;
  }
  patchHTML(box, groups.map(function (g) {
    const open = collectGroupOpen(g), first = g.items[0];
    const contact = g.items.filter(x => x.contact || x.phone).map(x => (x.contact || "") + (x.phone ? " · " + x.phone : ""))[0] || "";
    const status = g.contract <= 0.004 ? "未填合同总额"
      : (g.done ? (g.left < -0.004 ? "超收 " + money(-g.left) : "已收齐") : "待收 " + money(Math.max(0, g.left)));
    const tone = g.contract <= 0.004 ? "" : (g.done ? "down" : "up");
    const eRows = g.expenses.map(function (x) {
      return '<div class="rep-row"><span class="rep-d">' + esc(x.e.date) + '</span><b class="num">' + money(x.e.amount) + '</b>' +
        '<em>' + esc(x.e.name || "项目支出") + (x.e.note ? " · " + esc(x.e.note) : "") + '</em>' +
        '<button type="button" class="mini" data-cact="expedit" data-group="' + esc(g.key) + '" data-eid="' + esc(x.e.id) + '">改</button>' +
        '<button type="button" class="mini danger" data-cact="expdel" data-group="' + esc(g.key) + '" data-eid="' + esc(x.e.id) + '">删</button></div>';
    }).join("");
    const incomeRows = collectActualRows(g);
    return '<article class="item collect-card' + (open ? " is-open" : "") + '" data-id="' + esc(g.key) + '">' +
      '<div class="item-head" data-fold="collect" role="button" tabindex="0" aria-expanded="' + (open ? "true" : "false") + '">' +
      '<div class="item-top"><div class="item-title"><span class="tag inv">项目</span><b>' + esc(g.name) + '</b>' +
        (g.items.length > 1 ? '<span class="code">' + g.items.length + ' 条合并</span>' : '') + '</div>' +
      '<div class="item-value"><div class="num strong">' + moneyFull(collectNetIncome(g)) + '</div>' +
        '<div class="num small ' + tone + '">' + status + '</div></div></div>' +
      '<div class="item-sum"><span>合同总额 <i>' + (g.contract > 0.004 ? moneyFull(g.contract) : "未填") + '</i></span>' +
        '<span>项目支出 <i>' + money(g.expenseSum) + '</i></span>' +
        '<span>联系人 <i>' + esc(contact || "—") + '</i></span></div><span class="chev" aria-hidden="true"></span></div>' +
      '<div class="fold">' +
      '<div class="kv">' +
        '<div><span>项目名称</span><b>' + esc(g.name) + '</b></div>' +
        '<div><span>合同 / 结算总额</span><b class="num">' + (g.contract > 0.004 ? money(g.contract) : "未填") + '</b></div>' +
        '<div><span>实际收入（净额）</span><b class="num down">' + money(collectNetIncome(g)) + '</b></div>' +
        '<div><span>各项支出合计</span><b class="num up">' + money(g.expenseSum) + '</b></div>' +
        '<div><span>待收差额</span><b class="num">' + (g.contract > 0.004 ? money(g.left) : "—") + '</b></div>' +
        '<div><span>回款进度</span><b class="num">' + (g.contract > 0.004 ? Math.round(g.pct) + "%" : "—") + '</b></div>' +
        '<div><span>联系人</span><b>' + esc(contact || "—") + '</b></div>' +
        '<div><span>项目备注</span><b>' + esc(first.note || "—") + '</b></div>' +
      '</div>' +
      '<div class="collect-prog"><i style="transform:scaleX(' + (g.pct / 100).toFixed(4) + ')"></i></div>' +
      '<div class="rep-box"><div class="rep-head"><span>实际收入 · ' + money(collectNetIncome(g)) + '（净额 = 到账 ' + money(g.income) + ' − 支出 ' + money(g.expenseSum) + '）</span>' +
        '<button type="button" class="mini" data-cact="income" data-group="' + esc(g.key) + '">构成明细（' + incomeRows.length + ' 条）</button></div>' +
        '<p class="hint">实际收入 = 到账合计 − 项目支出合计，是净额；到账合计只算真正写进现金账户的入账。点「构成明细」可修改或删除每一条到账流水。</p>' +
        '<div class="row-actions"><button type="button" class="mini" data-centry="add" data-id="' + esc(first.id) + '">＋ 记一笔入账（进现金）</button></div></div>' +
      '<div class="rep-box"><div class="rep-head"><span>项目支出 · ' + g.expenses.length + ' 条 / ' + money(g.expenseSum) + '</span>' +
        '<button type="button" class="mini" data-cact="expadd" data-group="' + esc(g.key) + '">＋ 记一笔支出</button></div>' +
        (eRows ? '<div class="rep-list">' + eRows + '</div>' : '<p class="hint">还没有项目支出，这里只是台账，不会扣现金</p>') + '</div>' +
      '<div style="margin-top:8px"><button type="button" class="mini" data-photo="open" data-id="' + esc(first.id) + '" data-kind="collect">照片 ' +
        ((first.photos || []).length ? "（" + first.photos.length + " 张）" : "· 上传 / 下载") + '</button></div>' +
      (first.note ? '<p class="hint note expandable" data-note="' + esc(first.id) + '" data-notekind="collect" role="button" tabindex="0">' + esc(first.note) + '</p>' : '') +
      '<div class="row-actions"><button type="button" class="mini" data-cact="contract" data-group="' + esc(g.key) + '">改合同总额</button>' +
        '<button type="button" class="mini" data-edit="' + esc(first.id) + '" data-kind="collect">编辑项目</button>' +
        '<button type="button" class="mini danger" data-del="' + esc(first.id) + '" data-kind="collect">删除此条</button></div>' +
      '</div></article>';
  }).join(""));
}


/* ============ 借入 / 项目款项：表单与弹窗 ============ */
function detailListHTML(rows, sum, extra) {
  if (!rows.length) return '<div class="empty" style="padding:14px">这一项还没有记录</div>';
  return '<div class="dl-list">' + rows.map(function (r) {
    const neg = r.v < 0;
    return '<div class="dl-row"><div class="dl-main"><b>' + esc(r.t || "") + '</b><small>' + esc(r.s || "") + "</small></div>" +
      '<div class="num strong' + (neg ? " down" : "") + '">' + (neg ? "-" : "") + money(Math.abs(r.v)) + "</div></div>";
  }).join("") + '</div><p class="hint" style="margin-top:8px">合计 <b class="num">' + money(sum) + "</b></p>" +
    (extra ? '<p class="hint" style="margin-top:2px">' + extra + "</p>" : "");
}
function termField(l) {
  return field("期限", '<div class="row2"><input type="text" inputmode="numeric" name="termValue" value="' + esc(l ? l.termValue : 12) +
    '"><select name="termUnit">' + [["day", "天"], ["month", "个月"], ["year", "年"]].map(function (x) {
      return '<option value="' + x[0] + '"' + (l && l.termUnit === x[0] ? " selected" : (!l && x[0] === "month" ? " selected" : "")) + ">" + x[1] + "</option>";
    }).join("") + "</select></div>");
}
function rateField(l) {
  const u0 = l && l.rateUnit === "month" ? "month" : (l && l.rateUnit === "day" ? "day" : "year");
  return field("利率", '<div class="row2"><input type="text" inputmode="decimal" name="rate" value="' + esc(l ? num(l.rate) : "") + '">' +
    '<select name="rateUnit">' +
    '<option value="year"' + (u0 === "year" ? " selected" : "") + ">% / 年</option>" +
    '<option value="month"' + (u0 === "month" ? " selected" : "") + ">% / 月</option>" +
    '<option value="day"' + (u0 === "day" ? " selected" : "") + ">% / 天</option></select></div>");
}
function openBorrowForm(id) {
  const l = id ? (state.borrowings || []).filter(function (x) { return x.id === id; })[0] : null;
  const body =
    field("出借人", '<input type="text" name="name" value="' + esc(l ? l.name : "") + '" placeholder="向谁借的">') +
    field("借入金额", '<input type="text" inputmode="decimal" name="amount" value="' + esc(l ? num(l.amount) : "") + '">') +
    field("起算日", '<input type="date" name="startDate" value="' + esc(l ? l.startDate : todayISO()) + '">') +
    termField(l) + rateField(l) +
    field("联系电话", '<input type="tel" inputmode="tel" maxlength="20" name="phone" placeholder="选填" value="' + esc(l ? (l.phone || "") : "") + '">') +
    field("入款账户", '<select name="cashAccount">' + cashAccountOptions(l ? l.cashAccount : "", true) + "</select>") +
    field("备注", '<textarea name="note" rows="2">' + esc(l ? l.note : "") + "</textarea>") +
    '<p class="err" id="borrowErr" hidden></p>';
  const ov = Sheet.open((l ? "编辑" : "新增") + "借入 · v" + APP_VERSION, body, function (v) {
    const amt = num(v.amount);
    if (!(amt > 0)) { toast("借入金额要大于 0"); return false; }
    if (!isDateStr(v.startDate)) { toast("起算日不对"); return false; }
    const rec = l || { id: uid(), repayments: [], photos: [], updatedAt: 0 };
    rec.name = asStr(v.name); rec.amount = amt; rec.startDate = v.startDate;
    rec.termValue = Math.max(1, num(v.termValue) || 1);
    rec.termUnit = ["day", "month", "year"].indexOf(v.termUnit) >= 0 ? v.termUnit : "month";
    rec.rate = Math.max(0, num(v.rate));
    rec.rateUnit = v.rateUnit === "month" ? "month" : (v.rateUnit === "day" ? "day" : "year");
    rec.cashAccount = asStr(v.cashAccount); rec.note = asStr(v.note);
    rec.phone = asStr(v.phone);
    /* 借进来的钱进现金：第一次保存时入账，之后改金额只补差额 */
    const before = l ? num(l.amount) : 0;
    if (!l) state.borrowings.push(rec);
    const delta = amt - before;
    if (delta) {
      cashDelta(delta, rec.cashAccount);
      logCashFlow("borrow", delta, rec.cashAccount, rec.startDate, "借入 · " + (rec.name || "未填"), rec.id);
    }
    rec.updatedAt = Date.now();
    commit(); toast(l ? "已更新" : "已记一笔借入"); setTimeout(renderBorrowings, 60);
    return true;
  }, l ? "保存" : "记一笔");
  ov.querySelector("form").addEventListener("submit", function () { /* 交给 Sheet */ });
}
function openCollectForm(id) {
  const c = id ? (state.collections || []).filter(function (x) { return x.id === id; })[0] : null;
  const body =
    field("项目名称", '<input type="text" name="project" value="' + esc(c ? c.project : "") + '">') +
    field("联系人姓名", '<input type="text" name="contact" maxlength="30" value="' + esc(c ? (c.contact || "") : "") + '">') +
    field("联系电话", '<input type="tel" inputmode="tel" maxlength="20" name="phone" value="' + esc(c ? (c.phone || "") : "") + '">') +
    field("合同 / 结算总额（元）", '<input type="text" inputmode="decimal" name="contract" placeholder="手工填写，留空算 0" value="' + esc(c && num(c.contract) > 0 ? num(c.contract) : "") + '">') +
    field("应收金额（选填，用于到期提醒）", '<input type="text" inputmode="decimal" name="amount" placeholder="留空则新建时同合同总额" value="' + esc(c && num(c.amount) > 0 ? num(c.amount) : "") + '">') +
    field("首笔实际入账（选填，会进现金账户）", '<input type="text" inputmode="decimal" name="actual" placeholder="留空 = 还没有到账" value="' + esc(c && num(c.actual) ? num(c.actual) : "") + '">') +
    field("入账时间", '<input type="date" name="date" value="' + esc(c ? c.date : todayISO()) + '">') +
    field("入账账户", '<select name="account">' + cashAccountOptions(c ? c.account : "", false) + "</select>") +
    field("备注", '<textarea name="note" rows="2">' + esc(c ? c.note : "") + "</textarea>");
  Sheet.open((c ? "编辑" : "新增") + "项目 · v" + APP_VERSION, body, function (v) {
    if (!asStr(v.project)) { toast("项目名称不能为空"); return false; }
    if (num(v.contract) < 0 || num(v.amount) < 0 || num(v.actual) < 0) { toast("金额不能是负数"); return false; }
    if (!isDateStr(v.date)) { toast("入账时间不对"); return false; }
    const actual = Math.max(0, num(v.actual));
    if (actual > 0 && !isCashAccountValue(v.account)) { toast("请选择入账账户"); return false; }
    const rec = c || { id: uid(), entries: [], expenses: [], photos: [], updatedAt: 0 };
    const prevGot = c ? collectGot(c) : 0;
    rec.project = asStr(v.project); rec.contract = Math.max(0, num(v.contract));
    rec.amount = num(v.amount) > 0 ? num(v.amount) : (c ? num(c.amount) : rec.contract);
    rec.date = v.date; rec.account = asStr(v.account); rec.note = asStr(v.note);
    rec.actual = actual; rec.contact = asStr(v.contact); rec.phone = asStr(v.phone);
    if (!Array.isArray(rec.expenses)) rec.expenses = [];
    if (!c) state.collections.push(rec);
    /* 同名项目只保留一个合同总额：编辑其中一条时把其他旧记录的合同额归零，避免重复相加 */
    if (rec.contract > 0) state.collections.forEach(function (x) {
      if (x !== rec && asStr(x.project) === rec.project) x.contract = 0;
    });
    /* 实际入账是「真到账」的数：差额进银行账户，并在收支记录里留一条锁定记录（原有口径不变） */
    const gotDiff = collectGot(rec) - prevGot;
    if (Math.abs(gotDiff) > 0.004) {
      cashDelta(gotDiff, rec.account);
      logCashFlow("collect", gotDiff, rec.account, rec.date, "项目款项 · " + (rec.project || "未命名"), rec.id);
    }
    rec.updatedAt = Date.now();
    commit(); toast(c ? "已更新" : "已新增项目"); setTimeout(renderCollections, 60);
    return true;
  }, c ? "保存" : "新增");
}
function openCollectEntryForm(cid, eid, fid) {
  const c = (state.collections || []).filter(function (x) { return x.id === cid; })[0];
  if (!c) { toast("这个项目不在了"); return; }
  const flow = fid ? collectFlowById(fid) : null;
  if (fid && !flow) { toast("这笔到账流水不在了"); return; }
  const e = eid ? collectEntryById(cid, eid) : null;
  /* 老数据没有 ref.eid：靠金额/账户/日期找到那条来源入账；首笔 actual 则没有独立 entry */
  let source = flow ? (e ? "entry" : "actual") : "new";
  if (flow && !e) {
    const m = (c.entries || []).filter(function (x) {
      return !x._used && Math.abs(num(x.amount) - num(flow.amount)) < 0.005 && asStr(x.account) === asStr(flow.account);
    })[0];
    if (m) { m._used = true; source = "entry"; }
  }
  const oldAmt = flow ? num(flow.amount) : 0;
  const oldAcc = flow ? asStr(flow.account) : asStr(c.account);
  const oldDate = flow ? asStr(flow.date) : todayISO();
  const oldNote = e ? asStr(e.note) : (flow ? asStr(flow.note) : "");
  const got = (c.entries || []).reduce(function (a, x) { return a + (x === e ? 0 : num(x.amount)); }, 0);
  const body =
    '<p class="hint">' + esc(c.project || "未命名项目") + ' · 已入账（不含本笔）' + money(got) + '</p>' +
    field("到账金额", '<input type="text" inputmode="decimal" name="amount" value="' + esc(flow ? oldAmt : "") + '">') +
    field("到账时间", '<input type="date" name="date" value="' + esc(oldDate) + '">') +
    field("到账账户", '<select name="account">' + cashAccountOptions(oldAcc || "bank", false) + "</select>") +
    field("备注", '<input type="text" name="note" value="' + esc(oldNote) + '">') +
    (flow ? '<p class="hint">保存后按差额调整现金账户（新金额 − 原金额 ' + money(oldAmt) +
      '），并把这条到账流水就地改成新值；到账账户余额不足时整笔拒绝，不出现半改。</p>' :
      '<p class="hint">这一笔记进所选现金账户，计入实际收入（净额）。</p>');
  Sheet.open(flow ? "更正到账流水 · v" + APP_VERSION : "记一笔入账（进现金） · v" + APP_VERSION, body, function (v) {
    const amt = num(v.amount);
    if (!(amt > 0)) { toast("到账金额要大于 0"); return false; }
    if (!isDateStr(v.date)) { toast("到账时间不对"); return false; }
    if (!isCashAccountValue(v.account)) { toast("请选择到账账户"); return false; }
    const acct = asStr(v.account);
    /* 过账：先冲回旧到账、再按新值记入，按账户合并净额后一次过账（v123 报销同款，先加后扣） */
    const net = {};
    function adj(k, val) { if (!k || !val) return; net[k] = cash2((net[k] || 0) + val); }
    if (flow) { adj(oldAcc, -oldAmt); adj(acct, amt); }
    else adj(acct, amt);
    const keys = Object.keys(net).filter(function (k) { return Math.abs(net[k]) >= 0.005; })
      .sort(function (a, b) { return net[b] - net[a]; });
    keys.forEach(function (k) { cashDelta(net[k], k); });
    if (CASH_SHORT.v != null) return false;   /* 余额不足：整笔回滚，来源记录不动 */

    /* 现金已过账，下面只改来源记录与流水本身，不再动余额 */
    let srcId = "";
    if (source === "entry" && e) {
      e.amount = amt; e.date = v.date; e.account = acct; e.note = asStr(v.note); delete e._used; srcId = e.id;
    } else if (source === "actual") {
      c.actual = amt; c.date = v.date; c.account = acct; srcId = "";
    } else {
      srcId = uid();
      if (!Array.isArray(c.entries)) c.entries = [];
      c.entries.push({ id: srcId, amount: amt, date: v.date, account: acct, note: asStr(v.note) });
    }
    (c.entries || []).forEach(function (x) { delete x._used; });
    if (flow) {
      flow.amount = amt; flow.kind = "in"; flow.account = acct; flow.date = v.date;
      flow.note = "项目款项 · " + (c.project || "未命名"); flow.updatedAt = Date.now();
      if (!flow.ref || typeof flow.ref !== "object") flow.ref = { kind: "collect", id: c.id };
      flow.ref.kind = "collect"; flow.ref.id = c.id;
      if (srcId) flow.ref.eid = srcId; else delete flow.ref.eid;
    } else {
      logCashFlow("collect", amt, acct, v.date, "项目款项 · " + (c.project || "未命名"), c.id, srcId ? { eid: srcId } : null);
    }
    c.updatedAt = Date.now();
    commit(); toast(flow ? "已修改到账流水" : "已记一笔入账"); setTimeout(renderCollections, 60);
    return true;
  }, flow ? "保存修改" : "记一笔");
}
function deleteCollectEntry(cid, eid, fid) {
  const c = (state.collections || []).filter(function (x) { return x.id === cid; })[0];
  const flow = fid ? collectFlowById(fid) : null;
  if (!c || !flow) { toast("这笔到账流水不在了"); return; }
  const e = eid ? collectEntryById(cid, eid) : null;
  let source = e ? "entry" : "actual";
  if (!e) {
    const m = (c.entries || []).filter(function (x) {
      return Math.abs(num(x.amount) - num(flow.amount)) < 0.005 && asStr(x.account) === asStr(flow.account);
    })[0];
    if (m) source = "entry";
  }
  const amt = num(flow.amount), acct = asStr(flow.account);
  const body =
    '<p class="hint">' + esc(c.project || "未命名项目") + ' · ' + money(amt) +
    '（' + esc(cashAccountLabel(acct) || acct) + '，' + esc(asStr(flow.date)) + '）</p>' +
    '<p class="hint">删除后把当初写进 ' + esc(cashAccountLabel(acct) || acct) + ' 的这笔入账冲回（现金 −' + money(amt) +
    '），实际收入净额相应减少；合同总额不变，待收差额按到账重算。' +
    '累计收益、资产分布、应计利息、收益日历都不变。若该账户余额不足会整笔拒绝，记录不动。</p>';
  Sheet.open("删除到账流水 · v" + APP_VERSION, body, function () {
    const f = fid ? collectFlowById(fid) : null;
    if (!f) { toast("这笔到账流水已经不在了"); return false; }
    const a = num(f.amount), acc = asStr(f.account);
    cashDelta(-a, acc);                       /* 把当初那笔到账现金冲回 */
    if (CASH_SHORT.v != null) return false;   /* 余额不足：整笔回滚，记录不动 */
    state.cashLog = state.cashLog.filter(function (x) { return x !== f; });  /* 删流水，不留孤儿 */
    const rec = (state.collections || []).filter(function (x) { return x && x.id === cid; })[0];
    if (rec) {
      let en = eid ? (rec.entries || []).filter(function (x) { return x && x.id === eid; })[0] : null;
      if (!en) en = (rec.entries || []).filter(function (x) {
        return Math.abs(num(x.amount) - a) < 0.005 && asStr(x.account) === acc;
      })[0];
      if (en) rec.entries = (rec.entries || []).filter(function (x) { return x !== en; });
      else if (num(rec.actual) > 0 && Math.abs(num(rec.actual) - a) < 0.005) rec.actual = 0;
      rec.updatedAt = Date.now();
    }
    commit(); toast("已删除到账流水 " + money(a)); setTimeout(renderCollections, 60);
    return true;
  }, "确认删除");
}
/* ===== .115 项目卡派生操作：合同总额、项目支出台账、实际收入明细（都不碰现金/收益） ===== */
function openCollectContractForm(key) {
  const g = findCollectGroup(key);
  if (!g) { toast("这个项目不在了"); return; }
  const body = '<p class="hint">合同 / 结算总额是手工填写的「项目总金额」，不会算作收入；实际收入仍只按真正到账的入账记录汇总。</p>' +
    field("合同 / 结算总额（元）", '<input type="text" inputmode="decimal" name="contract" placeholder="留空算 0" value="' + esc(g.contract > 0 ? g.contract : "") + '">');
  Sheet.open("合同总额 · " + g.name + " · v" + APP_VERSION, body, function (v) {
    const amt = Math.max(0, num(v.contract));
    const first = g.items[0];
    first.contract = amt;
    g.items.slice(1).forEach(function (x) { x.contract = 0; });
    if (amt > 0 && num(first.amount) <= 0) first.amount = amt;  /* 只影响到期提醒，不影响任何金额口径 */
    first.updatedAt = Date.now();
    commit(); toast("已保存合同总额"); setTimeout(renderCollections, 60);
    return true;
  }, "保存");
}
function openCollectExpenseForm(key, eid) {
  const g = findCollectGroup(key);
  if (!g) { toast("这个项目不在了"); return; }
  let hit = null, cid = g.items[0].id;
  g.expenses.forEach(function (x) { if (x.e.id === eid) { hit = x.e; cid = x.cid; } });
  const body = '<p class="hint">只记在项目台账里：不扣银行卡 / 现金，不生成收支流水，也不影响总资产、累计收益和收益日历。</p>' +
    field("名称 / 用途", '<input type="text" name="name" maxlength="40" placeholder="如：材料款、人工" value="' + esc(hit ? hit.name : "") + '">') +
    field("金额", '<input type="text" inputmode="decimal" name="amount" value="' + esc(hit ? num(hit.amount) : "") + '">') +
    field("日期", '<input type="date" name="date" value="' + esc(hit ? hit.date : todayISO()) + '">') +
    field("备注", '<input type="text" name="note" value="' + esc(hit ? hit.note : "") + '">');
  Sheet.open((hit ? "修改" : "新增") + "项目支出 · v" + APP_VERSION, body, function (v) {
    const amt = num(v.amount);
    if (!(amt > 0)) { toast("支出金额要大于 0"); return false; }
    if (!isDateStr(v.date)) { toast("日期不对"); return false; }
    const rec = (state.collections || []).filter(function (x) { return x.id === cid; })[0];
    if (!rec) { toast("这笔项目不在了"); return false; }
    if (!Array.isArray(rec.expenses)) rec.expenses = [];
    if (hit) { hit.name = asStr(v.name); hit.amount = amt; hit.date = v.date; hit.note = asStr(v.note); }
    else rec.expenses.push({ id: uid(), name: asStr(v.name), amount: amt, date: v.date, note: asStr(v.note) });
    rec.updatedAt = Date.now();
    commit(); toast(hit ? "已修改支出" : "已记一笔项目支出"); setTimeout(renderCollections, 60);
    return true;
  }, hit ? "保存" : "记一笔");
}
function deleteCollectExpense(key, eid) {
  const g = findCollectGroup(key);
  if (!g) return;
  const hit = g.expenses.filter(function (x) { return x.e.id === eid; })[0];
  if (!hit) { toast("这条支出已经不在了"); return; }
  Sheet.open("删除项目支出", '<p class="hint">只删除这条项目台账支出，<b>不动现金流水、不动入账记录</b>。「' + esc(hit.e.name || "项目支出") + ' ' + money(hit.e.amount) + '」删除后无法撤销。</p>', function () {
    const rec = (state.collections || []).filter(function (x) { return x.id === hit.cid; })[0];
    if (!rec) return false;
    rec.expenses = (rec.expenses || []).filter(function (x) { return x.id !== eid; });
    rec.updatedAt = Date.now();
    commit(); toast("已删除台账支出"); setTimeout(renderCollections, 60);
    return true;
  }, "删除");
}
function openCollectActualDetail(key) {
  const g = key ? findCollectGroup(key) : null;
  const flows = collectFlowRows(g);
  const gross = g ? g.income : flows.reduce((a, f) => a + (f.kind === "out" ? -num(f.amount) : num(f.amount)), 0);
  const expense = g ? g.expenseSum : collectGroups().reduce((a, x) => a + x.expenseSum, 0);
  const net = collectNetIncome({ income: gross, expenseSum: expense });
  const name = g ? g.name : "全部项目";
  const rowsHTML = flows.length ? flows.map(function (f) {
    const neg = f.kind === "out";
    const acts = f.flowId ? '<div class="flow-acts"><button type="button" class="mini" data-cflow="edit" data-cid="' + esc(f.cid) +
      '" data-eid="' + esc(f.eid) + '" data-fid="' + esc(f.flowId) + '">改</button>' +
      '<button type="button" class="mini danger" data-cflow="del" data-cid="' + esc(f.cid) +
      '" data-eid="' + esc(f.eid) + '" data-fid="' + esc(f.flowId) + '">删</button></div>' : '';
    return '<div class="dl-row"><div class="dl-main"><b>' + esc(f.note || (neg ? "到账冲正" : "项目款项入账")) + '</b>' +
      '<small>' + esc(f.date || "") + ' · ' + esc(cashAccountLabel(f.account) || "未选账户") + (neg ? " · 冲正" : "") + '</small></div>' +
      '<div class="num strong' + (neg ? " down" : "") + '">' + (neg ? "-" : "") + money(num(f.amount)) + '</div>' + acts + '</div>';
  }).join("") : '<div class="empty" style="padding:14px">还没有到账流水</div>';
  const body = '<div class="dl-list">' + rowsHTML + '</div>' +
    '<div class="flow-sum">' +
      '<div><span>到账合计（毛额）</span><b class="num">' + money(gross) + '</b></div>' +
      '<div><span>项目支出</span><b class="num up">' + money(expense) + '</b></div>' +
      '<div><span>实际收入（净额 = 到账 − 支出）</span><b class="num down">' + money(net) + '</b></div>' +
    '</div>' +
    '<p class="hint" style="margin-top:8px">逐条按真实到账金额（毛额）显示；实际收入是净额。点右侧「改」「删」调整到账流水：' +
    '删除会把当初写进现金账户的那笔入账冲回，修改按差额调整现金账户；余额不足整笔拒绝，不出现负余额或半改状态。' +
    '合同总额、待收差额、回款进度仍按到账合计对合同计算，不随净额改动。</p>';
  Sheet.open("到账流水明细 · " + name + " · v" + APP_VERSION, body, function () { return true; }, "关闭");
}
/* 借款类现金流水：所有入账出账都必须留一条收支记录，且不可删除（只能回源头改/删） */
function logCashFlow(kind, amount, account, date, note, refId, refExtra) {
  const amt = num(amount);
  if (!isFinite(amt) || Math.abs(amt) < 0.005) return null;
  if (!Array.isArray(state.cashLog)) state.cashLog = [];
  const ref = { kind: kind, id: asStr(refId) };
  if (refExtra) Object.keys(refExtra).forEach(function (k) { ref[k] = refExtra[k]; });
  const rec = {
    id: uid(), kind: amt > 0 ? "in" : "out", amount: Math.abs(amt),
    account: account || "", date: isDateStr(date) ? date : todayISO(),
    note: note, locked: true, ref: ref, updatedAt: Date.now()
  };
  state.cashLog.push(rec);
  return rec;
}
/* 删掉来源记录时，把自动生成的收支流水一起撤掉：每撤一条现金按反方向退回，
   否则流水留着、余额却已经回退过，两边永远对不上 */
function removeCashFlows(kind, refId, name) {
  const id = asStr(refId);
  if (!Array.isArray(state.cashLog) || !id) return 0;
  const hit = state.cashLog.filter(function (x) {
    if (!x || !x.locked || !x.ref || x.ref.kind !== kind) return false;
    /* 老数据没有 ref.id：用备注前缀兜底，避免历史流水留成孤儿 */
    if (x.ref.id) return x.ref.id === id;
    return !!name && String(x.note || "").indexOf(name) === 0;
  });
  hit.forEach(function (x) { cashDelta(x.kind === "in" ? -num(x.amount) : num(x.amount), x.account); });
  if (hit.length) {
    const dead = {};
    hit.forEach(function (x) { dead[x.id] = 1; });
    state.cashLog = state.cashLog.filter(function (x) { return !dead[x.id]; });
  }
  return hit.length;
}
/* 展开 / 收回：捕获阶段先吃掉这次点击，避免同时触发「打开详情」之类的重渲染 */
document.addEventListener("click", function (e) {
  const x = e.target.closest && e.target.closest(".expandable");
  if (!x) return;
  e.stopPropagation();
  e.preventDefault();
  x.classList.toggle("is-open");
}, true);
/* 借入 / 项目款项的统计格明细 */
function openDebtSum(kind, key) {
  const list = kind === "borrow" ? live(state.borrowings) : [];
  const rows = [];
  list.forEach(function (l) {
    const c = loanCalc(l), who = l.name || "未填";
    if (key === "principal") rows.push({ t: who, s: l.startDate + " 起 · " + rateText(l), v: num(l.amount), id: l.id });
    else if (key === "balance" && c.balance > 0.004) rows.push({ t: who, s: "到期 " + c.maturity, v: c.balance, id: l.id });
    else if (key === "interest") rows.push({ t: who, s: "已付利息", v: c.interestPaid, id: l.id });
    else if (key === "due" && c.interestDue > 0.004) rows.push({ t: who, s: "应付未付", v: c.interestDue, id: l.id });
    else if (key === "done" && c.balance <= 0.004 && c.interestDue <= 0.004) rows.push({ t: who, s: "已结清", v: num(l.amount), id: l.id });
  });
  const sum = rows.reduce(function (a, x) { return a + x.v; }, 0);
  Sheet.open("借入 · 明细", detailListHTML(rows, sum), function () { return true; }, "关闭");
}
function openCollectSum(key) {
  if (key === "income") { openCollectActualDetail(null); return; }
  const gs = collectGroups();
  let rows = [], sum = 0, title = "项目款项 · 明细";
  if (key === "count" || key === "contract") {
    title = "合同 / 结算总额";
    rows = gs.map(g => ({ t: g.name, s: "手工填写的项目总额", v: g.contract }));
  } else if (key === "income") {
    title = "实际收入";
    rows = gs.map(g => ({ t: g.name, s: "按真正到账汇总", v: g.income }));
  } else if (key === "expense") {
    title = "项目支出（台账）";
    rows = gs.map(g => ({ t: g.name, s: "不扣现金", v: g.expenseSum }));
  } else if (key === "due") {
    title = "待收差额";
    rows = gs.filter(g => g.contract > 0.004 && g.left > 0.004).map(g => ({ t: g.name, s: "合同总额 − 到账合计", v: g.left }));
  } else if (key === "done") {
    title = "已收齐的项目";
    rows = gs.filter(g => g.done).map(g => ({ t: g.name, s: "到账合计 ≥ 合同总额", v: g.contract }));
  }
  sum = rows.reduce((a, x) => a + num(x.v), 0);
  Sheet.open(title + " · v" + APP_VERSION, detailListHTML(rows, sum), function () { return true; }, "关闭");
}
/* 总览八格：每格一个明细弹窗（样式同投资） */
function openOvStat(key) {
  const t = totals(), dv = dividendTotals(), rows = [];
  const H = live(state.holdings);
  const push = function (title, sub, v, id) { rows.push({ t: title, s: sub, v: v, id: id }); };
  if (key === "mv") H.forEach(function (h) { push(h.name || h.code || "持仓", h.kind + " · " + num(h.shares) + " 份", holdingStats(h).mv, h.id); });
  else if (key === "floatpl") H.forEach(function (h) {
    const st = holdingStats(h);
    const v = (st && typeof st.floatPL === "number") ? st.floatPL
      : ((typeof st.pl === "number") ? st.pl : (num(st.mv) - num(h.cost)));
    push(h.name || h.code || "持仓", "市值 " + money(st.mv) + " − 成本 " + money(h.cost), v, h.id);
  });
  else if (key === "realized") H.forEach(function (h) { const st = holdingStats(h); if (Math.abs(st.realized) > 0.004) push(h.name || h.code, "已实现", st.realized, h.id); });
  else if (key === "principal") live(state.deposits).forEach(function (d) { push(d.bank || "定存", d.startDate + " · " + d.rate + "%", num(d.principal), d.id); });
  else if (key === "profit") { openProfitDetail(); return; }
  else if (key === "accrued") live(state.deposits).forEach(function (d) {
    const c = depositCalc(d);
    /* 一次性把三个数都给出来：今天已产生 / 还没产生 / 到期合计——总览那格取「已产生」 */
    push(d.bank || "定存",
      "已产生 " + money(c.accrued) + " · 未产生 " + money(Math.max(0, c.interest - c.accrued)) + " · 到期 " + money(c.interest),
      c.accrued, d.id);
  });
  else if (key === "loanReceived") live(state.loans).forEach(function (l) { const c = loanCalc(l); push(l.borrower || "借款", "已付利息", c.interestPaid, l.id); });
  else if (key === "cash") CASH_KEYS.forEach(function (k) { push(CASH_LABEL[k], "账户余额", num((state.cashParts || {})[k]), ""); });
  else if (key === "dividend") live(state.investments).forEach(function (it) { const v = investDivCNY(it); if (v > 0.004) push(it.project || "投资", "累计分红", v, it.id); });
  const T = { mv: "持仓市值", floatpl: "持仓浮动盈亏", realized: "已实现盈亏", principal: "定存本金", accrued: "定存应计利息", loanReceived: "已付利息", cash: "现金 / 备用金", dividend: "累计分红" }[key] || "明细";
  const sum = key === "cash" ? num(t.cash) : rows.reduce(function (a, x) { return a + x.v; }, 0);
  let extra = "";
  if (key === "accrued") {
    const tot = live(state.deposits).reduce(function (a, d) { const c = depositCalc(d); return a + Math.max(0, c.interest - c.accrued); }, 0);
    extra = "未产生（到期才拿到的）合计 <b class=\"num\">" + money(tot) + "</b>；两段相加 = 到期总利息 " + money(sum + tot) +
      "。<br>总览那一格 = 上面这个「已产生」合计，口径就是从起存日算到今天。";
  }
  Sheet.open(T + " · 明细", detailListHTML(rows, sum, extra), function () { return true; }, "关闭");
  void dv;
}

/* ============ 借款统计格的明细弹窗 ============ */
const LOAN_DETAIL = {
  principal: { t: "借出本金", d: "每一笔借出去多少，按金额合计就是顶部那一格" },
  repaid: { t: "已还本金", d: "已经收回来的本金，一笔一行" },
  interest: { t: "已付利息", d: "已经收到的利息，一笔一行（0 元记录也会列出来）" },
  received: { t: "实际收款", d: "同一笔的还本金和付利息合成一行：本金多少、利息多少" },
  balance: { t: "未还本金", d: "还欠着的本金" },
  due: { t: "应收利息", d: "本金 × 年利率 × 年限 − 已付利息。只是应收，不计入总资产" },
  overdue: { t: "逾期", d: "过了到期日还欠着本金的借款" },
  done: { t: "已完成", d: "本金和利息都收齐了（利率 0 的借款，利息天然为 0，还清本金即完成）" }
};
function loanDetailRows(kind) {
  const out = [];
  const today = todayISO();
  /* 明细必须和统计格同一个口径：统计格已经排除隐藏记录，明细这里再列出来就会「对不上」 */
  live(state.loans).forEach(function (l) {
    const c = loanCalc(l);
    const who = l.borrower || "未填借款人";
    const base = l.startDate + " 起 · " + termLabel(l.termValue, l.termUnit) + " · " + rateText(l);
    if (kind === "principal") {
      out.push({ t: who, s: base, v: num(l.amount), id: l.id });
    } else if (kind === "received") {
      /* 同一天里还本金和付利息算同一笔：合成一行，写清本金多少、利息多少 */
      const byDate = new Map();
      c.reps.forEach(function (r) {
        const k = r.date;
        const g = byDate.get(k) || { p: 0, i: 0, note: "" };
        if (r.kind === "principal") g.p += r.amount; else g.i += r.amount;
        if (r.note && !g.note) g.note = r.note;
        byDate.set(k, g);
      });
      byDate.forEach(function (g, date) {
        const bits = [];
        if (g.p > 0.004) bits.push("本金 " + money(g.p));
        if (g.i > 0.004) bits.push("利息 " + money(g.i));
        out.push({ t: who, s: date + " · " + (bits.join(" + ") || "0 元") + (g.note ? " · " + g.note : ""), v: g.p + g.i, id: l.id });
      });
    } else if (kind === "repaid" || kind === "interest") {
      c.reps.forEach(function (r) {
        const isP = r.kind === "principal";
        if (kind === "repaid" && !isP) return;
        if (kind === "interest" && isP) return;
        out.push({ t: who, s: r.date + " · " + (isP ? "还本金" : "付利息") + (r.note ? " · " + r.note : ""), v: r.amount, kind: r.kind, id: l.id });
      });
    } else if (kind === "balance") {
      if (c.balance > 0.004) out.push({ t: who, s: "到期 " + c.maturity + " · 剩余 " + Math.max(0, daysBetween(today, c.maturity)) + " 天", v: c.balance, id: l.id });
    } else if (kind === "due") {
      if (c.interestDue > 0.004) out.push({ t: who, s: "应收 " + money(c.wholeInterest) + " − 已付 " + money(c.interestPaid), v: c.interestDue, id: l.id });
    } else if (kind === "overdue") {
      if (c.overdueDays > 0) out.push({ t: who, s: "到期 " + c.maturity + " · 逾期 " + c.overdueDays + " 天", v: c.balance, id: l.id });
    } else if (kind === "done") {
      if (c.balance <= 0.004 && c.interestDue <= 0.004) {
        const last = c.reps.length ? c.reps[c.reps.length - 1].date : l.startDate;
        out.push({ t: who, s: "本息两清 · 最后一笔 " + last, v: num(l.amount), id: l.id });
      }
    }
  });
  return out.sort(function (a, b) { return a.s < b.s ? 1 : (a.s > b.s ? -1 : 0); });
}
function openLoanDetail(kind) {
  const meta = LOAN_DETAIL[kind];
  if (!meta) return;
  const rows = loanDetailRows(kind);
  const sum = rows.reduce(function (a, x) { return a + num(x.v); }, 0);
  const body =
    '<div class="stats" style="margin-bottom:12px">' +
      statRow("笔数", rows.length + " 笔") +
      statRow("合计", money(sum)) +
    "</div>" +
    '<p class="hint" style="margin-bottom:10px">' + meta.d + "</p>" +
    (rows.length
      ? '<div class="dl-list">' + rows.map(function (r) {
          return '<div class="dl-row" data-goto="loans" data-goto-id="' + esc(r.id) + '" role="button" tabindex="0">' +
            '<div class="dl-main"><b>' + esc(r.t) + "</b><small>" + esc(r.s) + "</small></div>" +
            '<b class="num' + (r.kind === "interest" ? " down" : "") + '">' + money(r.v) + "</b></div>";
        }).join("") + "</div>"
      : '<div class="empty"><b>没有记录</b>' + meta.t + "暂时是 0</div>") +
    '<p class="hint" style="margin-top:10px">点某一行直接跳到那笔借款（会展开并闪一下）；金额按当前口径实时算，改过还款记录这里会跟着变。</p>';
  Sheet.open(meta.t + " · v" + APP_VERSION, body, function () { return true; }, "关闭");
}

/* ============ 渲染：设置 ============ */
function renderSettings() {
  const hb = document.getElementById("hideBadge");
  if (hb) hb.textContent = hiddenCount() + " 条已隐藏";
  applyTheme();                       /* 每次渲染都对一遍：手动切、系统切、导入后都走这里 */
  const bytes = (function () {
    try { return new Blob([localStorage.getItem(LS_KEY) || ""]).size; } catch (e) { return 0; }
  })();
  $("#storageInfo").textContent = "本机已存 " + state.holdings.length + " 条持仓、" +
    state.deposits.length + " 笔定存、" + state.loans.length + " 笔借款，占用 " + (bytes > 1024 ? (bytes / 1024).toFixed(1) + " KB" : bytes + " B") +
    "；最后保存 " + (function () {
      try {
        return state.settings.savedAt
          ? new Date(state.settings.savedAt).toLocaleString("zh-CN", { hour12: false })
          : "尚未保存";
      } catch (e) { return "—"; }
    })();
  $$('#basisSeg input').forEach(function (el) {
    el.checked = Number(el.value) === state.settings.basis;
  });
  renderSyncCard();
  renderTrace();
  const s = sec();
  const badge = $("#lockBadge");
  badge.textContent = s.enabled ? "已开启" : "未开启";
  badge.style.background = s.enabled ? "rgba(14,156,109,.14)" : "var(--card2)";
  badge.style.color = s.enabled ? "var(--down)" : "var(--muted)";
  $("#btnSetPwd").hidden = s.enabled;
  $("#btnChangePwd").hidden = !s.enabled;
  $("#btnDisableLock").hidden = !s.enabled;
  $("#btnLockNow").hidden = !s.enabled;
  $("#idleSel").value = String(s.idleMs);
  $("#idleSel").disabled = !s.enabled;
  renderBackups();
  renderRefreshStatus();
  const avEl = $("#appVersion");
  if (avEl) avEl.textContent = "版本 " + APP_VERSION + " · 数据只保存在这台设备";
  $("#lockDesc").textContent = s.enabled
    ? "已开启：打开 App 或切到后台超过设定时间后，需要输入密码才能看到账目。"
    : "打开 App 时用密码保护账目；切到后台超过设定时间也会重新上锁。";
}
/* 五个页签的绘制函数各管一页。以前 render() 一次把五页全画一遍：
   隐藏着的页也在跑 innerHTML 重建、字符串拼接、逐条生成 DOM——切一次页签就是五次重活。
   现在 render() 只画「当前看得见的那一页」，其余标脏，切过去时再画（内容照样是最新的）。 */
const VIEW_NAMES = ["overview", "holdings", "deposits", "loans", "reimburse", "settings"];
const VIEW_PAINTERS = {
  overview: renderOverview,
  holdings: renderHoldings,
  deposits: renderDeposits,
  loans: function () { renderLoans(); bindLoanWiring(); setLoanTab(loanTabNow()); },
  reimburse: renderReimburse,
  settings: function () { renderAutoSaveCard(); renderSettings(); }
};
let dirtyViews = VIEW_NAMES.slice();
/* 页签切换的热路径：五个 view 与五个 tab 按钮在整份文档里是固定的，
   以前每次切换都重新 querySelectorAll 一遍。查询会要求样式树是最新的，
   刚改完 hidden 就查，等于强制同步重算样式（实测这一下就要 3~4ms）。
   这里缓存节点，切页签剩下的就只是改属性，样式在帧末统一算。 */
let VIEW_ELS = [], TAB_BTNS = [];
/* 切页签的回顶是延到下一帧的，这里的令牌用来让「切过去滚到某张卡」的流程作废它 */
let topScrollTok = 0;
function cancelTopScroll() { topScrollTok++; }
function cacheFrameNodes() {
  VIEW_ELS = VIEW_NAMES.map(function (n) { return document.getElementById("view-" + n); }).filter(Boolean);
  TAB_BTNS = Array.prototype.slice.call(document.querySelectorAll(".tabbar button"));
}
function activeViewName() {
  if (!VIEW_ELS.length || !VIEW_ELS[0].isConnected) cacheFrameNodes();
  for (let i = 0; i < VIEW_ELS.length; i++) if (!VIEW_ELS[i].hidden) return VIEW_ELS[i].id.replace(/^view-/, "");
  return "overview";
}
function paintView(name) {
  const fn = VIEW_PAINTERS[name];
  if (!fn) return;
  fn();
  dirtyViews = dirtyViews.filter(function (x) { return x !== name; });
}
function markViewDirty(name) {
  if (dirtyViews.indexOf(name) < 0) dirtyViews.push(name);
}
function render() {
  pruneFold();
  const act = activeViewName();
  paintView(act);                                       // 看得见的这一页立刻更新
  VIEW_NAMES.forEach(function (n) { if (n !== act) markViewDirty(n); });   // 其余四页等切过去再画
  applyCollapse();
}
/* 需要「五页全部刷新」的少数场合（导入、恢复备份、清空、切换主题等）显式调用 */

/* ============ 底部弹层 ============ */
/** 弹窗里的主按钮（提交/确认）：统一一处查，避免各处理函数各写一遍选择器 */
function sheetSubmitBtn() { return document.querySelector(".overlay button[type=submit]"); }
/* 期限单位（年/月/天）与利率单位（%/年、%/月、%/天）各管各的：
   切期限单位只折算期限数值，切利率单位只折算利率数值（保持年化不变），标题跟着利率单位走 */
function bindTermUnit(ov) {
  const form = ov && ov.querySelector("form");
  if (!form) return;
  /* 年化系数：年 1、月 12、天 365；天数系数：年 365、月 365/12、天 1 */
  const rf = function (u) { return u === "year" ? 1 : (u === "month" ? 12 : 365); };
  const df = function (u) { return u === "year" ? 365 : (u === "month" ? 365 / 12 : 1); };
  const word = function (u) { return u === "year" ? "年" : (u === "month" ? "月" : "天"); };
  const rt = form.querySelector('[name="rate"]');
  const ru = form.querySelector('[name="rateUnit"]');
  const tv = form.querySelector('[name="termValue"]');
  const titleEl = (rt && rt.closest(".field")) ? rt.closest(".field").querySelector("label") : null;
  const setTitle = function (u) { if (titleEl) titleEl.textContent = "利率（%/" + word(u) + "）"; };
  if (ru) {
    ru.dataset.prev = ru.value || "year";
    setTitle(ru.dataset.prev);
    ru.addEventListener("change", function () {
      const mo = ru.dataset.prev || "year", nu = ru.value;
      if (mo !== nu && rt) {
        const r = numText(rt.value);
        if (r.ok && !r.empty) rt.value = String(Math.round(r.value * rf(mo) / rf(nu) * 10000) / 10000);
      }
      ru.dataset.prev = nu;
      setTitle(nu);
    });
  }
  if (form.querySelector('[name="termUnit"]') && tv) {
    let prev = (form.querySelector('[name="termUnit"]:checked') || {}).value || "year";
    form.addEventListener("change", function (e) {
      if (!e.target || e.target.name !== "termUnit") return;
      const nu = e.target.value;
      if (nu === prev) return;
      const t = numText(tv.value);
      if (t.ok && !t.empty) tv.value = String(Math.max(1, Math.round(t.value * df(prev) / df(nu))));
      prev = nu;
    });
  }
}
const Sheet = {
  el: null,
  open(title, body, onSubmit, submitText, onCancel) {
    this.close();
    const ov = document.createElement("div");
    ov.className = "overlay";
    ov.innerHTML = '<form class="sheet" autocomplete="off" novalidate>' +
      '<div class="sheet-head"><h3>' + esc(title) + '</h3>' +
      '<button type="button" class="icon-btn" data-close aria-label="关闭">✕</button></div>' +
      '<div class="sheet-body">' + body + '</div>' +
      '<div class="sheet-foot"><button type="button" class="btn" data-close>取消</button>' +
      '<button type="submit" class="btn primary">' + esc(submitText || "保存") + '</button></div></form>';
    document.body.appendChild(ov);
    this.el = ov;
    /* 取消/叉只回上一层：调用方传了 onCancel 就在关掉之后执行（提交成功不触发） */
    this._onCancel = typeof onCancel === "function" ? onCancel : null;
    requestAnimationFrame(() => ov.classList.add("show"));
    ov.addEventListener("click", e => {
      if (e.target === ov || e.target.closest("[data-close]")) Sheet.close(true);
    });
    $("form", ov).addEventListener("submit", e => {
      e.preventDefault();
      /* 统一兜底：数字框里填了东西但解析不成数字（「一万」「abc」「1e3」），
         给一句明确提示，绝不静默当成 0 —— 这是「两栏互相覆盖」的根源。
         代码框有自己的 6 位校验，不在这里管。 */
      const bad = Array.prototype.slice
        .call(e.target.querySelectorAll('input[inputmode="decimal"],input[inputmode="numeric"]'))
        .filter(function (el) {
          if (el.name === "code") return false;
          const t = normalizeNumText(el.value);
          return t !== "" && !/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t);
        })[0];
      if (bad) {
        const box = bad.closest(".field");
        const labEl = box ? box.querySelector("label") : null;
        const msg = (labEl ? labEl.textContent.replace(/（[^）]*）/g, "") : "这一项") + "填的不是数字";
        const errEl = e.target.querySelector(".err");       // 表单里有行内错误位就一起点亮
        if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
        toast(msg);
        bad.focus();
        return;
      }
      const data = {};
      const fd = new FormData(e.target);
      fd.forEach(function (v, k) { data[k] = v; });
      /* 上一次操作留下的「余额不足」标记必须先清掉，否则这笔正常交易会被误判、流水不显示 */
      CASH_SHORT.v = null;
      Sheet._blocked = false;
      /* 快照要在这笔操作动任何数据之前拍：记一笔是「先 push 流水、再扣现金」，
         在 cashDelta 里拍就晚了，回滚会把被拒绝的那条流水留下来 */
      try { CASH_TX = JSON.stringify(state); } catch (e) { CASH_TX = null; }
      let r;
      try { r = onSubmit(data); } catch (err) { console.error(err); r = false; }
      if (CASH_SHORT.v != null) return;   /* 回滚由 cashFinalize 统一做，连收支记录一起退 */
      if (r === false) return;
      Sheet.close();
    });
    try { bindTermUnit(ov); } catch (e) { /* 没有期限单位的表单直接跳过 */ }
    return ov;
  },
  close(cancelled) {
    if (this._blocked) { this._blocked = false; return; }
    if (!this.el) return;
    const el = this.el, back = this._onCancel;
    this.el = null;
    this._onCancel = null;
    el.classList.remove("show");
    setTimeout(() => el.remove(), 220);
    /* 只有「取消 / 叉 / 点遮罩」才回溯；提交成功由调用方自己决定去哪 */
    if (cancelled && back) setTimeout(function () { try { back(); } catch (e) { /* 上一层可能已经不在 */ } }, 240);
  }
};
/* 弹窗里的 <button type="button"> 一律要写 type="button"：<form> 里不写就是 submit，
   点一下会提交表单把弹窗关掉，看起来像「闪退」（2026-11-20 投资就是这么中的枪） */
function field(label, inner) {
  return '<div class="field"><label>' + label + "</label>" + inner + "</div>";
}
function bankOptions(sel) {
  const list = BANKS.slice();
  // 导入或手填的银行名不在内置列表时补进去，避免编辑时被静默改回「工商银行」
  if (sel && list.indexOf(sel) < 0) list.splice(list.length - 1, 0, sel);
  /* 银行名可能是导入或手填的：必须转义，否则含引号时 <option> 断裂、选中项回落到第一项，
     编辑定存会把银行名静默改成「工商银行」 */
  return list.map(b => '<option value="' + esc(b) + '"' + (b === sel ? " selected" : "") + ">" + esc(b) + "</option>").join("");
}

/* ============ 持仓表单 ============ */
function openHoldingForm(id, kind) {
  const h = id ? state.holdings.find(x => x.id === id) : null;
  const k = h ? holdKindOf(h.kind) : holdKindOf(kind);
  const isGold = k === "gold", unit = HOLD_UNIT[k];
  const body =
    field("类型", '<div class="seg">' + HOLD_KINDS.map(function (x) {
      return '<label><input type="radio" name="kind" value="' + x + '"' + (k === x ? " checked" : "") +
        '><span>' + (x === "fund" ? "场外基金" : HOLD_LABEL[x]) + "</span></label>";
    }).join("") + "</div>") +
    field(isGold ? "品种代码" : "代码", '<input name="code" ' +
      (k === "stock" ? 'inputmode="text" autocapitalize="characters" autocomplete="off" autocorrect="off" spellcheck="false"'
        : 'inputmode="numeric"') + ' placeholder="' +
      (isGold ? "如 AU9999 / 积存金" : (k === "stock" ? "如 AAPL / 00700 / 600519" : "如 016778")) +
      '" value="' + esc(h ? h.code : "") + '">') +
    field("名称", '<input name="name" placeholder="' + (isGold ? "如 工行积存金" : "如 长城收益宝货币C") +
      '" value="' + esc(h ? h.name : "") + '">') +
    '<div class="field-row">' +
      field("持有" + unit + "数", '<input name="shares" type="text" inputmode="decimal" placeholder="0" value="' + (h ? h.shares : "") + '">') +
      field("成本价（元/" + unit + "）", '<input name="costPrice" type="text" inputmode="decimal" placeholder="0.0000" value="' +
        (h && h.shares ? (h.cost / h.shares).toFixed(4) : "") + '">') +
    "</div>" +
    field("当前价（元/" + unit + "）", '<input name="price" type="text" inputmode="decimal" placeholder="留空按成本价" value="' +
      (h ? h.price : "") + '">') +
    (isGold
      ? '<p class="hint">黄金按克报价，代码填上海黄金交易所的合约（AU9999 默认，也可填 AU9995 / AU100g，或 118.AU9999 这种带市场的写法）；6 位纯数字按 ETF 走股票行情。自动更新走东方财富，失败时保留上一次的价格。</p>'
      : field("货币基金", '<label class="chk"><input type="checkbox" name="mmf" value="1"' + (h && h.mmf ? " checked" : "") +
        '><span>净值恒为 1 元，按万份收益展示（自动识别失败时可手动勾选）</span></label>')) +
    field("备注", '<input name="note" placeholder="选填，如 招商银行代销" value="' + esc(h ? h.note : "") + '">') +
    '<p class="hint">成本价 = 持仓成本 ÷ ' + unit + '数；后续可用「买入 / 卖出」按平均成本法维护。</p>';
  Sheet.open(h ? "编辑持仓" : "新增持仓", body, function (d) {
    const kk = holdKindOf(d.kind);
    const shares = Math.max(0, num(d.shares));
    const cps = Math.max(0, num(d.costPrice));
    const price = String(d.price).trim() === "" ? cps : Math.max(0, num(d.price));
    /* 只有场外基金能勾「货币基金」：勾上就强制净值 1 元 */
    const mmf = kk === "fund" && d.mmf === "1";
    if (!String(d.code).trim() && !String(d.name).trim()) { toast("请填写代码或名称"); return false; }
    if (h) {
      const prevCps = num(h.shares) > 0 ? (num(h.cost) / num(h.shares)).toFixed(4) : "";
      const sameShares = Math.abs(shares - num(h.shares)) <= 1e-9;
      const sameCps = String(d.costPrice).trim() === prevCps;
      h.kind = kk; h.code = normalizeHoldCode(d.code); h.name = d.name.trim();
      h.shares = shares;
      h.cost = (sameShares && sameCps) ? num(h.cost) : shares * cps;
      h.price = price; h.note = d.note.trim();
      h.mmf = mmf;
      if (h.mmf) h.price = 1;
      if (h.source !== "auto") h.source = "manual";
    } else {
      state.holdings.push({
        id: uid(), kind: kk, code: normalizeHoldCode(d.code), name: d.name.trim(),
        shares, cost: shares * cps, price: mmf ? 1 : price, realized: 0, priceDate: "",
        source: "manual", mmf: mmf, moneyPer10k: null, mmfAccrued: 0, mmfLastDate: "", note: d.note.trim(), tx: []
      });
    }
    touchRec(h || state.holdings[state.holdings.length - 1]);
    commit();
    toast(h ? "持仓已更新" : "持仓已添加");
  });
  bindHoldCode();
}
/* 股票代码允许字母：美股（AAPL、BRK.B）、港股 5 位、A 股 6 位都能输；
   切到「股票」时把键盘从数字换成字母键盘，切回基金/黄金再换回来 */
function normalizeHoldCode(v) {
  const t = String(v == null ? "" : v).trim();
  return /^[A-Za-z]/.test(t) ? t.toUpperCase() : t;
}
function bindHoldCode() {
  const ov = Sheet.el;
  if (!ov) return;
  const codeEl = ov.querySelector('input[name="code"]');
  if (!codeEl) return;
  const ph = { fund: "如 016778", stock: "如 AAPL / 00700 / 600519", gold: "如 AU9999 / 积存金" };
  function apply(kk) {
    const isStock = kk === "stock";
    codeEl.setAttribute("inputmode", isStock ? "text" : "numeric");
    if (isStock) {
      codeEl.setAttribute("autocapitalize", "characters");
      codeEl.setAttribute("autocomplete", "off");
      codeEl.setAttribute("autocorrect", "off");
      codeEl.setAttribute("spellcheck", "false");
    } else {
      ["autocapitalize", "autocomplete", "autocorrect", "spellcheck"].forEach(function (a) { codeEl.removeAttribute(a); });
    }
    codeEl.placeholder = ph[kk] || "";
    /* 已经填了美股代码再切回基金时不清空，只把大小写归一 */
    codeEl.value = normalizeHoldCode(codeEl.value);
  }
  Array.prototype.forEach.call(ov.querySelectorAll('input[name="kind"]'), function (r) {
    r.addEventListener("change", function () { apply(holdKindOf(r.value)); });
  });
  apply(holdKindOf((ov.querySelector('input[name="kind"]:checked') || {}).value));
}

/* ============ /* ============ 买卖 ============ */
function tradeAccountOptions(sel) {
  const cards = Array.isArray(state.bankCards) ? state.bankCards : [];
  const list = CASH_KEYS.map(function (k) { return [k, CASH_LABEL[k]]; })
    .concat(cards.map(function (c) { return ["bank:" + c.id, "银行卡 · " + c.name]; }));
  const cur = sel == null || sel === "" ? (cards.length ? "bank:" + cards[0].id : "bank") : sel;
  return list.map(function (x) {
    return '<option value="' + esc(x[0]) + '"' + (x[0] === cur ? " selected" : "") + ">" + esc(x[1]) + "</option>";
  }).join("");
}
/* 买入 = 成交额 + 手续费（钱流出）；卖出 = 成交额 − 手续费（钱流入） */
function txCashAmount(tx) {
  const gross = num(tx.qty) * num(tx.price);
  return cash2(tx.t === "sell" ? gross - num(tx.fee) : gross + num(tx.fee));
}
function txCashSigned(tx) { return tx.t === "sell" ? txCashAmount(tx) : -txCashAmount(tx); }
/* 买卖都要在银行卡/现金里留痕：生成一条不可删除的收支记录，并记到指定账户 */
function bookTradeCash(rec, tx) {
  const acct = tx.account || tradeAccountOptions("").match(/value="([^"]*)"/)[1];
  const log = {
    id: uid(), kind: tx.t === "sell" ? "in" : "out", amount: txCashAmount(tx),
    account: cashAccountKey(acct), date: tx.date || todayISO(),
    note: (rec.name || rec.code || "持仓") + (tx.t === "sell" ? " 卖出" : " 买入"),
    locked: true, ref: { kind: "holding", id: rec.id, txId: tx.id }, updatedAt: Date.now()
  };
  if (!Array.isArray(state.cashLog)) state.cashLog = [];
  state.cashLog.push(log);
  cashDelta(txCashSigned(tx), acct);
  return log;
}
function openTrade(id, side) {
  const h = state.holdings.find(x => x.id === id);
  if (!h) return;
  const s = holdingStats(h);
  const unit = HOLD_UNIT[holdKindOf(h.kind)];
  const body =
    field("标的", '<div class="static">' + esc(h.name || h.code) + ' <span class="code">' + esc(h.code) + "</span></div>") +
    '<div class="field-row">' +
      field((side === "buy" ? "买入" : "卖出") + unit + "数", '<input name="qty" type="text" inputmode="decimal" placeholder="填金额自动算">') +
      field("成交金额（元）", '<input name="amount" type="text" inputmode="decimal" placeholder="填金额也行">') +
    "</div>" +
    '<div class="field-row">' +
      field("成交价（元/" + unit + "）", '<input name="price" type="text" inputmode="decimal" required value="' + (s.price || "") + '">') +
      field("手续费（元）", '<input name="fee" type="text" inputmode="decimal" value="0">') +
    "</div>" +
    '<p class="hint" id="navHint"></p>' +
    '<div class="field-row">' +
      field("成交日期", (function () {
        /* 基金净值只取最近一年：早于一年前的日期不给选 */
        const back = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
        return '<input name="date" type="date" value="' + todayISO() + '"' +
          (h.kind === "fund" ? ' min="' + back + '"' : "") + ' max="' + todayISO() + '">';
      })()) +
    "</div>" +
    field("结算账户", '<select name="account">' + tradeAccountOptions("") + "</select>") +
    '<p class="hint">当前持仓 ' + fmtNum(s.shares, 4) + " " + unit + "，成本价 " + s.cps.toFixed(4) +
    " 元。份数与金额两边都能填（按成交价自动换算）；卖出按平均成本结转，差额计入已实现盈亏；这笔钱会同时记到上面的账户里，" +
    "并在「现金 → 收支记录」留一条<b>不可删除</b>的记录（回这里改流水，那条记录会跟着变）。</p>";
  const sh = Sheet.open(side === "buy" ? "买入" : "卖出", body, function (d) {
    const price0 = num(d.price);
    /* 只填了金额也能成交：按成交价换算份数（四位小数，四舍五入） */
    const qty = num(d.qty) > 0 ? num(d.qty)
      : (num(d.amount) > 0 && price0 > 0 ? Math.round(num(d.amount) / price0 * 10000) / 10000 : 0);
    const price = price0, fee = Math.max(0, num(d.fee));
    if (qty <= 0) { toast("数量需大于 0"); return false; }
    if (price <= 0) { toast("成交价需大于 0"); return false; }
    const date = isDateStr(d.date) ? d.date : todayISO();
    const tx = { id: uid(), t: side, qty: qty, price: price, fee: fee, date: date,
      account: String(d.account || ""), cashId: "", note: "" };
    tx.amount = side === "buy" ? -txCashAmount(tx) : txCashAmount(tx);
    if (side === "buy") {
      h.cost += qty * price + fee;
      h.shares += qty;
      if (!h.price) h.price = price;
    } else {
      if (qty > h.shares + 1e-9) { toast("卖出" + unit + "数不能超过持仓 " + fmtNum(h.shares, 4)); return false; }
      const cps = h.shares > 0 ? h.cost / h.shares : 0;
      const costOut = cps * qty;
      /* 万份收益折成的份额已经在持有份额里，按平均成本法自然结转 */
      h.realized = num(h.realized) + ((qty * price - fee) - costOut);
      h.cost = Math.max(0, h.cost - costOut);
      h.shares = Math.max(0, h.shares - qty);
      if (h.shares < 1e-9) { h.shares = 0; h.cost = 0; h.mmfAccrued = 0; h.mmfLastDate = ""; }
    }
    const log = bookTradeCash(h, tx);
    tx.cashId = log.id;
    h.tx.push(tx);
    touchRec(h);
    commit();
    toast(side === "buy" ? "已记录买入并扣款" : "已记录卖出并到账");
  }, side === "buy" ? "确认买入" : "确认卖出");
  bindTradeAmount(sh && sh.el ? sh.el : document);
  bindFundNavDate(sh && sh.el ? sh.el : document, h);
  return sh;
}
/* 基金买入 / 卖出：成交日期改到过去某天，自动取那一天的单位净值填进成交价，并注明取的是哪一天；
   取不到只提示「该日期暂无净值」，绝不清空已填价格 */
function bindFundNavDate(ov, h) {
  if (!ov || !h || h.kind !== "fund" || h.mmf) return;
  const dateEl = ov.querySelector('input[name="date"]');
  const priceEl = ov.querySelector('input[name="price"]');
  const hint = ov.querySelector("#navHint");
  if (!dateEl || !priceEl || !hint) return;
  let seq = 0;
  async function load() {
    const d = String(dateEl.value || "");
    if (!isDateStr(d)) return;
    const mine = ++seq;
    hint.className = "hint";
    hint.textContent = "正在取 " + d + " 的单位净值…";
    try {
      const q = await fetchFundNavOn(h.code, d);
      if (mine !== seq) return;
      priceEl.value = q.price.toFixed(4);
      priceEl.dispatchEvent(new Event("input", { bubbles: true }));
      hint.className = "hint ok-text";
      hint.textContent = "已按净值日 " + q.date + " 的单位净值 " + q.price.toFixed(4) + " 元填入" +
        (q.date !== d ? "（" + d + " 没有净值，取最近一个交易日）" : "");
    } catch (e) {
      if (mine !== seq) return;
      hint.className = "hint err-text";
      hint.textContent = "该日期暂无净值（" + d + "），成交价可手动填写";
    }
  }
  dateEl.addEventListener("change", load);
  load();
}
/* 份数 ↔ 金额 双向联动：改金额按成交价算份数，改份数算金额，改价格按最后编辑的那栏重算 */
function bindTradeAmount(root) {
  const box = root && root.querySelector ? root : document;
  const q = box.querySelector('input[name="qty"]'), a = box.querySelector('input[name="amount"]'),
    p = box.querySelector('input[name="price"]');
  if (!q || !a || !p) return;
  let last = "q";
  const round4 = function (x) { return Math.round(x * 10000) / 10000; };
  const round2 = function (x) { return Math.round(x * 100) / 100; };
  function fromAmount() {
    const pr = num(p.value), amt = num(a.value);
    if (pr > 0) q.value = amt > 0 ? String(round4(amt / pr)) : "";
  }
  function fromQty() {
    const pr = num(p.value), qv = num(q.value);
    if (pr > 0 && qv > 0) a.value = String(round2(qv * pr));
  }
  q.addEventListener("input", function () { last = "q"; fromQty(); });
  a.addEventListener("input", function () { last = "a"; fromAmount(); });
  p.addEventListener("input", function () { if (last === "a") fromAmount(); else fromQty(); });
  if (num(q.value) > 0 || num(a.value) > 0) { if (last === "a") fromAmount(); else fromQty(); }
}
/* 流水：列表 → 改 / 删（改金额、日期、账户都会同步那条收支记录） */
function openTxList(hid) {
  const h = state.holdings.find(x => x.id === hid);
  if (!h) { toast("这条持仓已经不在了"); return; }
  const unit = HOLD_UNIT[holdKindOf(h.kind)];
  const rows = (h.tx || []).slice().sort(function (x, y) {
    return x.date < y.date ? 1 : (x.date > y.date ? -1 : 0);
  });
  let buy = 0, sell = 0;
  rows.forEach(function (t) { if (t.t === "sell") sell += txCashAmount(t); else buy += txCashAmount(t); });
  const body =
    '<div class="stats" style="margin-bottom:12px">' +
      statRow("买入合计", money(buy)) + statRow("卖出合计", money(sell)) +
    "</div>" +
    (rows.length ? '<div class="dl-list">' + rows.map(function (t) {
      return '<div class="dl-row"><div class="dl-main"><b>' + (t.t === "sell" ? "卖出 " : "买入 ") +
        fmtNum(t.qty, 4) + unit + " @ " + num(t.price).toFixed(4) + "</b><small>" + esc(t.date || "—") + " · " +
        cashAccountLabel(t.account || "bank") + " · " + (t.t === "sell" ? "到账 " : "支出 ") + money(txCashAmount(t)) +
        (num(t.fee) > 0 ? " · 费 " + money(t.fee) : "") + (t.note ? " · " + esc(t.note) : "") + "</small></div>" +
        '<button type="button" class="mini" data-tx="edit:' + esc(t.id) + '" data-id="' + esc(h.id) + '">改</button>' +
        '<button type="button" class="mini danger" data-tx="del:' + esc(t.id) + '" data-id="' + esc(h.id) + '">删</button></div>';
    }).join("") + "</div>"
      : '<div class="empty" style="padding:14px"><b>还没有买卖流水</b>回列表点「买入」或「卖出」记一笔</div>') +
    '<p class="hint" style="margin-top:10px">点「改」能更正数量、成交价、手续费、日期和结算账户；' +
    "改完持仓的份额、成本、已实现盈亏和那条收支记录会一起重算，不会对不上。</p>";
  Sheet.open("买卖流水 · " + esc(h.name || h.code), body, function () { return true; }, "关闭");
}
/* 流水 id 本身全局唯一：万一拿不到持仓 id，就按流水 id 反查一遍，
   不要因为一个空 id 就报「流水不存在」 */
function findTxRecord(hid, txId) {
  const one = function (h) {
    const t = (h.tx || []).filter(function (x) { return x.id === txId; })[0];
    return t ? { h: h, tx: t } : null;
  };
  const direct = state.holdings.filter(function (x) { return x.id === hid; })[0];
  if (direct && one(direct)) return one(direct);
  for (let i = 0; i < state.holdings.length; i++) {
    const r = one(state.holdings[i]);
    if (r) return r;
  }
  return null;
}
function openTxForm(hid, txId) {
  const hit = findTxRecord(hid, txId);
  if (!hit) { toast("这笔流水已经不在了"); return; }
  const h = hit.h, tx = hit.tx;
  const unit = HOLD_UNIT[holdKindOf(h.kind)];
  const body =
    field("方向", '<div class="static">' + (tx.t === "sell" ? "卖出" : "买入") + " · " + esc(h.name || h.code) + "</div>") +
    '<div class="field-row">' +
      field("数量（" + unit + "）", '<input name="qty" type="text" inputmode="decimal" required value="' + num(tx.qty) + '">') +
      field("成交价（元/" + unit + "）", '<input name="price" type="text" inputmode="decimal" required value="' + num(tx.price) + '">') +
    "</div>" +
    '<div class="field-row">' +
      field("手续费（元）", '<input name="fee" type="text" inputmode="decimal" value="' + num(tx.fee) + '">') +
      field("成交日期", '<input name="date" type="date" value="' + esc(tx.date || todayISO()) + '">') +
    "</div>" +
    field("结算账户", '<select name="account">' + tradeAccountOptions(tx.account || "") + "</select>") +
    field("备注", '<input name="note" maxlength="30" placeholder="选填，如 更正成交价" value="' + esc(tx.note || "") + '">') +
    '<p class="hint">改数量会同时改持仓份额；改价格/手续费会调整持仓成本和已实现盈亏。</p>' +
    '<p class="err" hidden></p>';
  Sheet.open("更正流水", body, function (v) {
    const qty = num(v.qty), price = num(v.price), fee = Math.max(0, num(v.fee));
    if (!(qty > 0)) { toast("数量需大于 0"); return false; }
    if (!(price > 0)) { toast("成交价需大于 0"); return false; }
    const date = isDateStr(v.date) ? v.date : (tx.date || todayISO());
    const oldAcct = tx.account || "", newAcct = String(v.account || oldAcct);
    const oldSigned = txCashSigned(tx);
    const oldAmount = txCashAmount(tx);
    /* 先按新数字算持仓账 */
    if (tx.t === "buy") {
      h.cost = Math.max(0, cash2(num(h.cost) + ((qty * price + fee) - oldAmount)));
      h.shares = Math.max(0, num(h.shares) + (qty - num(tx.qty)));
    } else {
      const cps = num(h.shares) > 0 ? num(h.cost) / num(h.shares) : 0;
      const costOld = cps * num(tx.qty), costNew = cps * qty;
      h.realized = num(h.realized) + ((qty * price - fee) - costNew) - ((num(tx.qty) * num(tx.price) - num(tx.fee)) - costOld);
      h.cost = Math.max(0, num(h.cost) - costNew + costOld);
      h.shares = Math.max(0, num(h.shares) + (num(tx.qty) - qty));
      if (h.shares < 1e-9) { h.shares = 0; h.cost = 0; }
    }
    tx.qty = qty; tx.price = price; tx.fee = fee; tx.date = date; tx.account = newAcct; tx.note = String(v.note || "").trim();
    const newSigned = txCashSigned(tx);
    tx.amount = tx.t === "buy" ? -txCashAmount(tx) : txCashAmount(tx);
    /* 再改钱：账户换了就退旧记新 */
    if (oldAcct !== newAcct) {
      cashDelta(-oldSigned, oldAcct);
      cashDelta(newSigned, newAcct);
    } else {
      cashDelta(newSigned - oldSigned, newAcct);
    }
    const log = (state.cashLog || []).filter(function (x) { return x.id === tx.cashId || (x.ref && x.ref.txId === tx.id); })[0];
    if (log) {
      log.amount = txCashAmount(tx); log.account = cashAccountKey(newAcct); log.date = date;
      log.note = (h.name || h.code || "持仓") + (tx.t === "sell" ? " 卖出" : " 买入");
      log.updatedAt = Date.now();
    }
    touchRec(h);
    commit();
    toast("已更正，收支记录同步更新");
    setTimeout(function () { openTxList(h.id); }, 300);
    return true;
  }, "保存");
}
function deleteTx(hid, txId) {
  const hit = findTxRecord(hid, txId);
  if (!hit) { toast("这笔流水已经不在了"); return; }
  const h = hit.h, tx = hit.tx;
  Sheet.open("删除流水", '<p class="hint">确认删除 ' + esc(tx.date || "") + " 的" + (tx.t === "sell" ? "卖出 " : "买入 ") +
    fmtNum(tx.qty, 4) + "？持仓份额、成本和那条收支记录会一起退回。</p>", function () {
      const signed = txCashSigned(tx);
      cashDelta(-signed, tx.account || "bank");
      state.cashLog = (state.cashLog || []).filter(function (x) {
        return !(x.id === tx.cashId || (x.ref && x.ref.txId === tx.id));
      });
      if (tx.t === "buy") {
        h.cost = Math.max(0, cash2(num(h.cost) - (num(tx.qty) * num(tx.price) + num(tx.fee))));
        h.shares = Math.max(0, num(h.shares) - num(tx.qty));
      } else {
        const cps = num(h.shares) > 0 ? num(h.cost) / num(h.shares) : 0;
        h.cost = Math.max(0, num(h.cost) + cps * num(tx.qty));
        h.shares = Math.max(0, num(h.shares) + num(tx.qty));
        h.realized = num(h.realized) - (num(tx.qty) * num(tx.price) - num(tx.fee) - cps * num(tx.qty));
      }
      h.tx = (h.tx || []).filter(function (t) { return t.id !== txId; });
      touchRec(h);
      commit();
      toast("已删除并退回");
      return true;
    }, "删除");
}

/* ============ 改价 ============ */
/* ============ 批量录入净值 ============ */
/* 全角 → 半角：从微信、Excel、天天基金拷过来常是「００５４５５　１.０７２６」 */
function halfWidth(s) {
  return String(s == null ? "" : s)
    .replace(/[\uFF01-\uFF5E]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0); })
    .replace(/[\u3000\u00a0]/g, " ")
    .replace(/[\uFF0C\u3001]/g, ",");
}

/* 一行 = 代码 + 净值（+ 可选日期）。认不出的一律返回 ok:false，绝不猜、绝不写 0 */
function parseNavLine(line) {
  const raw = halfWidth(line).trim();
  if (!raw) return null;
  /* 代码必须顶格（6 位，前面最多带 sh/sz/bj）；后面紧跟数字说明是别的格式，宁可认不出也不猜 */
  const cm = raw.match(/^(?:sh|sz|bj)?(\d{6})(?![0-9])/i);
  const code = cm ? cm[1] : "";
  let rest = cm ? raw.slice(cm[0].length) : raw;
  /* 先把日期摘走，免得 2026 被当成净值 */
  let date = "";
  const dm = rest.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (dm) {
    date = dm[1] + "-" + ("0" + dm[2]).slice(-2) + "-" + ("0" + dm[3]).slice(-2);
    rest = rest.slice(0, dm.index) + " " + rest.slice(dm.index + dm[0].length);
  }
  /* 千分位（1,450.00）要先认出来，否则会被逗号切成两段 */
  const pm = rest.match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/);
  const price = pm ? Number(pm[0].replace(/,/g, "")) : null;
  return { raw: raw, code: code, price: price, date: date };
}

/* 拆成「能写的 / 不在账本里的 / 认不出的」三堆，写之前先给用户看 */
function planBatchNav(text) {
  const out = { ok: [], miss: [], bad: [] };
  const seen = new Set();
  String(text || "").split(/\r?\n/).forEach(function (line) {
    const r = parseNavLine(line);
    if (!r) return;
    if (!r.code || !(r.price > 0)) { out.bad.push(r.raw); return; }
    if (seen.has(r.code)) { out.bad.push(r.raw + "（重复）"); return; }
    const h = state.holdings.find(function (x) { return x.kind !== "gold" && String(x.code) === r.code; });
    if (!h) { out.miss.push({ raw: r.raw, code: r.code, price: r.price }); return; }
    seen.add(r.code);
    out.ok.push({ h: h, code: r.code, name: h.name || "", from: h.mmf ? h.moneyPer10k : h.price, price: r.price, date: r.date || todayISO(), mmf: !!h.mmf });
  });
  return out;
}

function nvPreviewHTML(res) {
  const row = function (a, b, c, d) {
    return '<div class="nv-row"><span>' + esc(a) + "</span><span>" + esc(b) + "</span><span>" + esc(c) + "</span><span>" + esc(d) + "</span></div>";
  };
  let html = '<div class="nv-table"><div class="nv-row nv-head"><span>代码</span><span>名称</span><span>原价</span><span>新价</span></div>';
  res.ok.forEach(function (x) {
    html += row(x.code, x.name + (x.mmf ? "（万份收益）" : ""), x.from == null || x.from === "" ? "—" : Number(x.from).toFixed(4), Number(x.price).toFixed(4));
  });
  res.miss.forEach(function (x) { html += '<div class="nv-row"><span class="nv-miss">' + esc(x.code) + '</span><span class="nv-miss">账本里没有这只，跳过</span><span></span><span>' + Number(x.price).toFixed(4) + "</span></div>"; });
  res.bad.forEach(function (x) { html += '<div class="nv-row"><span class="nv-bad">认不出：' + esc(x) + "</span></div>"; });
  html += "</div>";
  html += '<p class="nv-note">只写上面「可更新」的 ' + res.ok.length + " 只；跳过 " + res.miss.length + " 只、认不出 " + res.bad.length + " 行。" +
    "写入后来源记为「手动」，净值日期用行内日期，没写就记今天；自动刷新恢复后照常可以覆盖。</p>";
  return html;
}

function openBatchNav() {
  if (!state.holdings.length) { toast("还没有持仓，先加一只基金或股票"); return; }
  let pending = null;
  const ov = Sheet.open("批量录入净值 · v" + APP_VERSION,
    field("每行一条：代码 + 净值",
      '<textarea name="navText" rows="6" placeholder="005455 1.0726&#10;002750 1.0215 2026-11-18&#10;600519,1450.00"></textarea>') +
    '<p class="hint">空格、逗号、制表符都能分隔，可以直接从天天基金或 Excel 里整列粘贴；全角数字、千分位会自动转换。' +
    "只会更新账本里已有的代码，认不出的行单独列出来，不会动你的数据。</p>" +
    '<div id="batchPreview"></div>',
    function (d) {
      if (pending) {
        pending.ok.forEach(function (x) {
          const h = x.h;
          if (x.mmf) { h.moneyPer10k = x.price; h.price = 1; } else { h.price = x.price; }
          h.priceDate = x.date;
          h.source = "manual";
          h.pct = null; h.prevPrice = 0; h.prevDate = "";   // 粘贴的是单点净值，没有昨净值，日涨跌显示「—」而不是旧值
          h.priceAt = Date.now();
          h.failMsg = "";
          touchRec(h);
        });
        commit();
        toast("已更新 " + pending.ok.length + " 只" + (pending.miss.length ? "，跳过 " + pending.miss.length + " 只" : ""));
        return true;
      }
      const res = planBatchNav(d.navText);
      if (!res.ok.length && !res.miss.length && !res.bad.length) { toast("先粘贴「代码 净值」，一行一条"); return false; }
      const box = $("#batchPreview", ov);
      if (box) box.innerHTML = nvPreviewHTML(res);
      if (!res.ok.length) { toast("没有一只能对上账本里的代码，什么都没写"); return false; }
      pending = res;
      const btn = ov.querySelector('button[type="submit"]');
      if (btn) btn.textContent = "确认写入 " + res.ok.length + " 只";
      return false;
    }, "下一步");
}

function openPrice(id) {
  const h = state.holdings.find(x => x.id === id);
  if (!h) return;
  const isMmf = !!h.mmf;
  const body =
    field("标的", '<div class="static">' + esc(h.name || h.code) + ' <span class="code">' + esc(h.code) + "</span></div>") +
    '<div class="field-row">' +
      (isMmf
        ? field("万份收益（元）", '<input name="moneyPer10k" type="text" inputmode="decimal" required value="' + (h.moneyPer10k == null ? "" : h.moneyPer10k) + '">')
        : field("当前价（元）", '<input name="price" type="text" inputmode="decimal" required value="' + (h.price || "") + '">')) +
      field("净值日期", '<input name="priceDate" type="date" value="' + (h.priceDate || todayISO()) + '">') +
    "</div>" +
    '<p class="hint">' + (isMmf
      ? "货币基金净值恒为 1 元，这里录的是每万份收益，市值 = 份额 × 1。"
      : "手动录入会标记为「手动」来源；自动行情恢复后可点「更新」覆盖。") + "</p>";
  Sheet.open(isMmf ? "手动录入万份收益" : "手动录入价格", body, function (d) {
    if (isMmf) {
      const per = num(d.moneyPer10k);
      if (!isFinite(per) || per < 0) { toast("万份收益不能为负数"); return false; }
      h.moneyPer10k = per; h.price = 1;
    } else {
      const p = num(d.price);
      if (p <= 0) { toast("价格需大于 0"); return false; }
      h.price = p;
    }
    h.priceDate = d.priceDate || todayISO(); h.source = "manual";
    h.pct = null; h.prevPrice = 0; h.prevDate = "";   // 昨天之前的价格算不出今天的日涨跌，清空而不是留着旧的
    touchRec(h);
    commit();
    toast(isMmf ? "万份收益已更新" : "价格已更新");
  });
}

/* ============ 分红 / 送转股 / 红利再投资 ============ */
const DIV_LABEL = { cash: "现金分红", reinvest: "红利再投资", bonus: "送转股" };

/* 分红记录列表 + 默认分红方式 */
function openDividend(hid) {
  const h = state.holdings.find(x => x.id === hid);
  if (!h) return;
  const st = divStats(h);
  const list = (h.dividends || []).slice().sort(function (a, b) {
    return String(b.exDate || "").localeCompare(String(a.exDate || ""));
  });
  const rows = list.length ? list.map(function (d) {
    let sub = d.exDate || "";
    if (d.type === "reinvest") {
      sub += " · 折算价 " + num(d.price).toFixed(4) + " · 新增 " + fmtNum(d.shares, 4) + " 份" +
        (d.priceSrc === "current" ? "（按当前价）" : d.priceSrc === "cost" ? "（按成本价）" : "");
    } else if (d.type === "bonus") {
      sub += " · 除权除息日";
    } else {
      sub += d.cashBooked === false ? " · 旧版记录（未入现金）" : " · 已入现金";
    }
    if (d.note) sub += " · " + d.note;
    const right = d.type === "bonus" ? ("+" + fmtNum(d.shares, 4) + " 份") : money(d.amount);
    return '<div class="div-row" data-hid="' + esc(h.id) + '" data-divid="' + esc(d.id) + '">' +
      '<div class="div-main"><div class="t">' + DIV_LABEL[d.type] + '</div><div class="d">' + esc(sub) + '</div></div>' +
      '<div class="div-val"><b class="' + (d.type === "reinvest" ? "up" : "") + '">' + right + '</b>' +
      '<div class="row-actions" style="margin-top:6px">' +
        '<button type="button" class="mini" data-divact="edit">编辑</button>' +
        (d.type === "cash" ? '<button type="button" class="mini" data-divact="convert">转为再投资</button>' : "") +
        '<button type="button" class="mini danger" data-divact="del">删除</button>' +
      '</div></div></div>';
  }).join("") : '<div class="empty"><b>还没有分红记录</b>用下面三个按钮记一笔，之后可以再编辑或删除</div>';

  const body =
    field("标的", '<div class="static">' + esc(h.name || h.code) + ' <span class="code">' + esc(h.code) +
      '</span> · ' + fmtNum(holdingStats(h).shares, 4) + ' 份</div>') +
    field("默认分红方式", '<div class="seg">' +
      '<label><input type="radio" name="divMode" value="cash" data-divmode data-hid="' + esc(h.id) + '"' +
        (h.divMode === "reinvest" ? "" : " checked") + '><span>现金分红</span></label>' +
      '<label><input type="radio" name="divMode" value="reinvest" data-divmode data-hid="' + esc(h.id) + '"' +
        (h.divMode === "reinvest" ? " checked" : "") + '><span>红利再投资</span></label></div>') +
    '<div class="stats" style="margin-bottom:10px">' +
      statRow("累计分红", money(st.total)) +
      statRow("其中再投资", money(st.reinvest), "up") +
    '</div>' +
    '<div class="div-list">' + rows + '</div>' +
    '<div class="btn-grid" style="margin-top:10px">' +
      '<button type="button" class="btn" data-divadd="cash" data-hid="' + esc(h.id) + '">＋ 现金分红</button>' +
      '<button type="button" class="btn" data-divadd="reinvest" data-hid="' + esc(h.id) + '">＋ 红利再投资</button>' +
    '</div>' +
    '<div class="btn-grid" style="margin-top:9px"><button type="button" class="btn" data-divadd="bonus" data-hid="' + esc(h.id) + '">＋ 送转股</button></div>' +
    '<p class="hint" style="margin-top:10px">红利再投资 = 分红金额 ÷ 除息日净值（或收盘价），折算出的份额直接进持仓，成本按再投资金额同步增加，后面的涨跌就变成复利。现金分红计入现金余额与已实现盈亏，份额不变。</p>';
  Sheet.open("分红记录", body, function () { return true; }, "关闭");
}

/* 新增 / 编辑一笔分红 */
function openDividendForm(hid, divId, preset) {
  const h = state.holdings.find(x => x.id === hid);
  if (!h) return;
  const s = holdingStats(h);
  const d = divId ? (h.dividends || []).find(x => x.id === divId) : null;
  const type = d ? d.type : (preset || (h.divMode === "reinvest" ? "reinvest" : "cash"));
  const basis = d ? (d.basis || "perShare") : "perShare";
  const body =
    field("标的", '<div class="static">' + esc(h.name || h.code) + ' <span class="code">' + esc(h.code) +
      '</span> · 当前 ' + fmtNum(s.shares, 4) + ' 份 · 现价 ' + num(s.price).toFixed(4) + '</div>') +
    field("分红方式", '<div class="seg">' +
      '<label><input type="radio" name="divType" value="cash"' + (type === "cash" ? " checked" : "") + '><span>现金分红</span></label>' +
      '<label><input type="radio" name="divType" value="reinvest"' + (type === "reinvest" ? " checked" : "") + '><span>红利再投资</span></label>' +
      '<label><input type="radio" name="divType" value="bonus"' + (type === "bonus" ? " checked" : "") + '><span>送转股</span></label></div>') +
    field("金额录入方式", '<div class="seg">' +
      '<label><input type="radio" name="basis" value="perShare"' + (basis === "perShare" ? " checked" : "") + '><span>按每份派息</span></label>' +
      '<label><input type="radio" name="basis" value="amount"' + (basis === "amount" ? " checked" : "") + '><span>按分红总额</span></label></div>') +
    '<div class="field-row">' +
      field("每份派息（元/份）", '<input name="perShare" type="text" inputmode="decimal" placeholder="0.0000" value="' +
        (d && d.perShare ? d.perShare : "") + '">') +
      field("除息日份额（份）", '<input name="sharesRef" type="text" inputmode="decimal" value="' +
        (d && d.sharesRef ? d.sharesRef : fmtNum(s.shares, 4)) + '">') +
    "</div>" +
    '<div class="field-row">' +
      field("分红总额（元）", '<input name="amount" type="text" inputmode="decimal" placeholder="留空按每份派息算" value="' +
        (d && d.amount ? d.amount : "") + '">') +
      field("送转份额（份）", '<input name="qty" type="text" inputmode="decimal" placeholder="仅送转股" value="' +
        (d && d.type === "bonus" && d.shares ? d.shares : "") + '">') +
    "</div>" +
    '<div class="field-row">' +
      field("除息日", '<input name="date" type="date" value="' + esc(d ? d.exDate : todayISO()) + '">') +
      field("折算价格（元/份）", '<input name="price" type="text" inputmode="decimal" placeholder="留空取当前价" value="' +
        (d && d.price ? d.price : "") + '">') +
    "</div>" +
    '<button type="button" class="btn small" data-fetch-price="' + esc(h.id) + '" data-kind="' + esc(h.kind) +
      '" data-code="' + esc(h.code) + '" style="width:100%;margin-bottom:10px">取除息日净值 / 收盘价</button>' +
    field("备注", '<input name="note" placeholder="如 2025 年度第二次分红" value="' + esc(d ? d.note : "") + '">') +
    '<p class="hint" id="divPreview"></p>';

  Sheet.open(divId ? "编辑分红" : "记一笔分红", body, function (v) {
    const t = ["cash", "reinvest", "bonus"].indexOf(v.divType) >= 0 ? v.divType : "cash";
    const day = /^\d{4}-\d{2}-\d{2}$/.test(v.date || "") ? v.date : todayISO();
    const sharesRef = num(v.sharesRef) > 0 ? num(v.sharesRef) : s.shares;
    let amount = num(v.amount);
    const perShareUsed = !(amount > 0) && num(v.perShare) > 0;
    if (perShareUsed) amount = num(v.perShare) * sharesRef;
    let price = num(v.price), priceSrc = "manual";
    if (t === "reinvest") {
      if (!(price > 0)) {
        if (s.price > 0) { price = s.price; priceSrc = "current"; }
        else if (s.cps > 0) { price = s.cps; priceSrc = "cost"; }
      }
      if (!(price > 0)) { toast("缺少折算价格：填除息日净值，或先更新一次行情"); return false; }
      if (!(amount > 0)) { toast("再投资金额需大于 0"); return false; }
    }
    if (t === "bonus") {
      if (!(num(v.qty) > 0)) { toast("送转份额需大于 0"); return false; }
    } else if (!(amount > 0)) {
      toast("分红金额需大于 0"); return false;
    }
    amount = Math.round(amount * 10000) / 10000;
    const rec = {
      id: d ? d.id : uid(),
      type: t,
      basis: perShareUsed ? "perShare" : "amount",
      perShare: num(v.perShare),
      sharesRef: t === "bonus" ? 0 : Math.round(sharesRef * 10000) / 10000,
      amount: t === "bonus" ? 0 : amount,
      exDate: day,
      price: t === "reinvest" ? price : 0,
      priceSrc: t === "reinvest" ? priceSrc : "manual",
      shares: t === "bonus" ? Math.round(num(v.qty) * 10000) / 10000
        : (t === "reinvest" ? Math.round(amount / price * 10000) / 10000 : 0),
      cashBooked: t === "cash",
      note: String(v.note || ""),
      at: Date.now()
    };
    if (d) applyDividend(h, d, -1);
    applyDividend(h, rec, 1);
    if (d) {
      const i = h.dividends.indexOf(d);
      if (i >= 0) h.dividends[i] = rec;
    } else {
      dividendList(h).push(rec);
    }
    touchRec(h);
    commit();
    if (t === "reinvest") toast("已记红利再投资，新增 " + fmtNum(rec.shares, 4) + " 份");
    else if (t === "bonus") toast("已记送转股 " + fmtNum(rec.shares, 4) + " 份");
    else toast("已记现金分红 " + money(amount));
    return true;
  }, "保存");

  bindDivPreview(Sheet.el, s);
}

/* 表单里的实时预览 */
function bindDivPreview(ov, s) {
  if (!ov) return;
  const form = ov.querySelector("form");
  if (!form) return;
  const q = function (n) { const el = form.querySelector('[name="' + n + '"]'); return el ? el.value : ""; };
  const upd = function () {
    const box = form.querySelector("#divPreview");
    if (!box) return;
    const t = (form.querySelector('input[name="divType"]:checked') || {}).value || "cash";
    const ref = num(q("sharesRef")) > 0 ? num(q("sharesRef")) : s.shares;
    let amount = num(q("amount"));
    if (!(amount > 0) && num(q("perShare")) > 0) amount = num(q("perShare")) * ref;
    const price = num(q("price")) || num(s.price) || num(s.cps);
    if (t === "bonus") {
      box.textContent = "送转股只增加份额、不改变成本：+" + fmtNum(num(q("qty")), 4) + " 份，成本价随之摊薄。";
    } else if (t === "reinvest") {
      box.textContent = "再投资 " + money(amount) + "，按 " + (price > 0 ? price.toFixed(4) : "—") +
        " 折算，新增 " + (price > 0 ? fmtNum(amount / price, 4) : "—") + " 份；持仓成本同步增加 " + money(amount) + "。";
    } else {
      box.textContent = "现金分红 " + money(amount) + " 计入现金余额与已实现盈亏，份额与成本价都不变。";
    }
  };
  form.addEventListener("input", upd);
  form.addEventListener("change", upd);
  upd();
}

/* 现金分红 → 红利再投资 */
function openConvertReinvest(hid, divId) {
  const h = state.holdings.find(x => x.id === hid);
  if (!h) return;
  const d = (h.dividends || []).find(x => x.id === divId);
  if (!d || d.type !== "cash") return;
  const s = holdingStats(h);
  const guess = s.price > 0 ? s.price : s.cps;
  const body =
    field("标的", '<div class="static">' + esc(h.name || h.code) + ' <span class="code">' + esc(h.code) + '</span></div>') +
    field("这笔现金分红", '<div class="static">' + money(d.amount) + " · 除息日 " + esc(d.exDate) + '</div>') +
    '<div class="field-row">' +
      field("折算日期", '<input name="date" type="date" value="' + esc(d.exDate) + '">') +
      field("折算价格（元/份）", '<input name="price" type="text" inputmode="decimal" value="' +
        (guess > 0 ? guess : "") + '">') +
    "</div>" +
    '<button type="button" class="btn small" data-fetch-price="' + esc(h.id) + '" data-kind="' + esc(h.kind) +
      '" data-code="' + esc(h.code) + '" style="width:100%;margin-bottom:10px">取该日净值 / 收盘价</button>' +
    '<p class="hint">转换后：新增 ' + (guess > 0 ? fmtNum(d.amount / guess, 4) : "—") +
    ' 份，持仓成本增加 ' + money(d.amount) + '，现金余额扣回 ' + money(d.amount) +
    '，已实现盈亏不变。留空则按当前价折算。</p>';
  Sheet.open("转为红利再投资", body, function (v) {
    let price = num(v.price), priceSrc = "manual";
    if (!(price > 0)) {
      if (s.price > 0) { price = s.price; priceSrc = "current"; }
      else if (s.cps > 0) { price = s.cps; priceSrc = "cost"; }
    }
    if (!(price > 0)) { toast("缺少折算价格"); return false; }
    const add = Math.round(num(d.amount) / price * 10000) / 10000;
    if (!(add > 0)) { toast("折算份额无效"); return false; }
    if (d.cashBooked !== false) state.cash = Math.max(0, num(state.cash) - num(d.amount));
    h.shares = num(h.shares) + add;
    h.cost = num(h.cost) + num(d.amount);
    d.type = "reinvest";
    d.shares = add;
    d.price = price;
    d.priceSrc = priceSrc;
    d.exDate = /^\d{4}-\d{2}-\d{2}$/.test(v.date || "") ? v.date : d.exDate;
    d.cashBooked = false;
    touchRec(h);
    commit();
    toast("已转为再投资，新增 " + fmtNum(add, 4) + " 份");
    return true;
  }, "确认转换");
}

/* ============ 存款表单 ============ */
/* 到期入账：本金 + 已产生利息一次性进「到期入账账户」，并留一条锁定流水；
   入账后这笔定存不再计入总资产（避免同一笔钱算两遍） */
function matureDeposit(id) {
  const d = (state.deposits || []).filter(function (x) { return x.id === id; })[0];
  if (!d) { toast("这笔定存已经不在了"); return; }
  if (d.maturedAt) { toast("这笔已经入账过了"); return; }
  const c = depositCalc(d);
  const amt = num(d.principal) + c.interest;
  const acct = d.matureAccount || d.cashAccount || "";
  Sheet.open("到期入账 · v" + APP_VERSION,
    '<div class="kv"><div><span>本金</span><b class="num">' + money(num(d.principal)) + '</b></div>' +
    '<div><span>到期利息</span><b class="num up">' + money(c.interest) + "</b></div>" +
    '<div><span>合计入账</span><b class="num up">' + money(amt) + "</b></div>" +
    '<div><span>入账账户</span><b>' + esc(cashAccountLabel(acct) || "自动") + "</b></div></div>" +
    '<p class="hint">确认后现金增加 ' + money(amt) + "，并自动记一条锁定收支记录「定期存款到期」。入账后这笔定存不再计入总资产。</p>",
    function () {
      cashDelta(amt, acct);
      logCashFlow("deposit", amt, acct, todayISO(), "定期存款到期 · " + (d.bank || "定存"), d.id);
      d.maturedAt = todayISO();
      commit(); toast("已入账 " + money(amt));
      setTimeout(renderDeposits, 60);
      return true;
    }, "确认入账");
}
function openDepositForm(id) {
  const d = id ? state.deposits.find(x => x.id === id) : null;
  const unit = d ? d.termUnit : "month";
  const body =
    field("银行", '<select name="bank">' + bankOptions(d ? d.bank : "工商银行") + "</select>") +
    field("产品名称", '<input name="product" placeholder="如 三年期整存整取" value="' + esc(d ? d.product : "") + '">') +
    '<div class="field-row">' +
      field("本金（元）", '<input name="principal" type="text" inputmode="decimal" required placeholder="0" value="' + (d ? d.principal : "") + '">') +
      field("年利率（%）", '<input name="rate" type="text" inputmode="decimal" placeholder="如 2.15，可填 0" value="' + (d ? d.rate : "") + '">') +
    "</div>" +
    '<div class="field-row">' +
      field("起存日", '<input name="startDate" type="date" required value="' + (d ? d.startDate : todayISO()) + '">') +
      field("期限", '<input name="termValue" type="text" inputmode="numeric" required value="' + (d ? d.termValue : 12) + '">') +
    "</div>" +
    field("期限单位", '<div class="seg"><label><input type="radio" name="termUnit" value="month"' + (unit === "month" ? " checked" : "") +
      '><span>个月</span></label><label><input type="radio" name="termUnit" value="year"' + (unit === "year" ? " checked" : "") +
      '><span>年</span></label><label><input type="radio" name="termUnit" value="day"' + (unit === "day" ? " checked" : "") +
      '><span>天</span></label></div>') +
    field("计息方式", '<div class="seg"><label><input type="radio" name="compound" value="0"' + (!d || !d.compound ? " checked" : "") +
      '><span>单利</span></label><label><input type="radio" name="compound" value="1"' + (d && d.compound ? " checked" : "") +
      '><span>年复利</span></label></div>') +
    '<div class="field-row">' +
      field("提前支取日", '<input name="earlyDate" type="date" value="' + (d && d.earlyDate ? d.earlyDate : "") + '">') +
      field("活期利率（%）", '<input name="earlyRate" type="text" inputmode="decimal" value="' + (d && d.earlyRate != null ? d.earlyRate : 0.35) + '">') +
    "</div>" +
    field("扣款账户", '<select name="cashAccount">' + cashAccountOptions(d ? d.cashAccount : "", true) + "</select>") +
    field("到期入账账户", '<select name="matureAccount">' + cashAccountOptions(d ? d.matureAccount : "", true) + "</select>") +
    field("备注", '<input name="note" placeholder="选填" value="' + esc(d ? d.note : "") + '">') +
    '<p class="hint">到期日按起存日加期限推算（月末不足时取当月最后一天）；利息按设置的计息基准折算。填了「提前支取日」就按活期利率算到支取日为止，利息不再增长。</p>';
  Sheet.open(d ? "编辑定存" : "新增定期存款", body, function (v) {
    const principal = num(v.principal), rate = num(v.rate), termValue = Math.round(num(v.termValue));
    if (!isFinite(principal) || principal <= 0) { toast("本金需大于 0"); return false; }
    if (!isFinite(rate) || rate < 0) { toast("年利率不能为负数"); return false; }
    if (!isFinite(termValue) || termValue <= 0) { toast("期限需大于 0"); return false; }
    const startDate = v.startDate || todayISO();
    const earlyDate = String(v.earlyDate || "").trim();
    if (earlyDate) {
      const maturity = addTerm(startDate, termValue, v.termUnit || "month");
      if (daysBetween(startDate, earlyDate) <= 0) { toast("提前支取日需晚于起存日"); return false; }
      if (daysBetween(earlyDate, maturity) <= 0) { toast("提前支取日需早于到期日 " + maturity); return false; }
    }
    const payload = {
      bank: v.bank, product: v.product.trim(), principal: principal, rate: rate,
      startDate: startDate, termValue: termValue,
      termUnit: v.termUnit || "month", compound: v.compound === "1",
      earlyDate: earlyDate, earlyRate: Math.max(0, num(v.earlyRate)),
      note: v.note.trim(), cashAccount: asStr(v.cashAccount), matureAccount: asStr(v.matureAccount)
    };
    const prevP = d ? num(d.principal) : 0;
    if (d) Object.assign(d, payload);
    else state.deposits.push(Object.assign({ id: uid() }, payload));
    const cur = d || state.deposits[state.deposits.length - 1];
    /* 存进去的本金是现金支出：差额进扣款账户，并留一条锁定流水 */
    const diff = num(payload.principal) - prevP;
    if (Math.abs(diff) > 0.004) {
      cashDelta(-diff, payload.cashAccount);
      logCashFlow("deposit", -diff, payload.cashAccount, payload.startDate, "定期存款 · " + (payload.bank || "定存"), cur.id);
    }
    touchRec(cur);
    commit();
    toast(d ? "存款已更新" : "存款已添加");
  });
}

/* ============ 借款表单 ============ */
/* 借款 ↔ 现金的唯一资金流：借出去扣现金，收回本金加回来。
   利息不在这里动 —— 已收利息单独作为「利息」计入总资产，免得同一笔钱记两遍。 */
/* 指定了账户就整笔走那个账户（可以为负，界面上看得见、随时能在弹窗里调平）；
   没指定才走瀑布：扣款按 现金 → 银行卡 → 微信 → 支付宝，收款一律进「现金存款」 */
/* 账户下拉：四个大账户 + 每张银行卡（值 bank:<id>，cashDelta 认识） */
function cashAccountChoices(withAuto) {
  const list = withAuto === false ? [] : [["", "自动（现金 → 银行卡 → 微信 → 支付宝）"]];
  const p = state.cashParts || {};
  CASH_KEYS.forEach(function (k) {
    list.push([k, CASH_LABEL[k] + " · " + (num(p[k]) < 0 ? "−" : "") + money(Math.abs(num(p[k])))]);
  });
  (Array.isArray(state.bankCards) ? state.bankCards : []).forEach(function (c) {
    list.push(["bank:" + c.id, c.name + " · " + (num(c.amount) < 0 ? "−" : "") + money(Math.abs(num(c.amount)))]);
  });
  return list;
}
function isCashAccountValue(v) {
  const t = String(v == null ? "" : v);
  return CASH_KEYS.indexOf(t) >= 0 || /^bank:[A-Za-z0-9_-]+$/.test(t);
}
function cashAccountOptions(sel, withAuto) {
  const cur = String(sel || "");
  const list = cashAccountChoices(withAuto);
  if (cur && !list.some(function (x) { return x[0] === cur; })) list.push([cur, cashAccountLabel(cur)]);
  return list.map(function (x) {
    return '<option value="' + esc(x[0]) + '"' + (x[0] === cur ? " selected" : "") + ">" + esc(x[1]) + "</option>";
  }).join("");
}
/* 四个账户任何操作都不允许出现负数：余额不够就整笔拒绝（不写半截），
   由 Sheet 的提交口统一回滚并提示还差多少 */
const CASH_SHORT = { v: null };
let CASH_TX = null;
/* 一次操作里第一次动到现金就先拍快照；余额不足时整笔退回去（余额、流水、收支记录一起退），
   然后重绘当前页面并提示差额 —— 不管入口是记一笔、互转、借出、项目款项还是投资扣款，
   都走这同一条路，不会再留半截数据 */
function cashFinalize() {
  if (CASH_SHORT.v == null) { CASH_TX = null; return; }
  const short = CASH_SHORT.v;
  CASH_SHORT.v = null;
  if (CASH_TX) { try { state = JSON.parse(CASH_TX); } catch (e) { /* 快照坏了就保持原样 */ } }
  CASH_TX = null;
  try { commit(); } catch (e) { /* 存不进也不影响下一次操作 */ }
  try { render(); } catch (e) { /* 重绘失败留到下次渲染 */ }
  toast("余额不足，还差 " + moneyFull(short) + "，没有保存");
}
function cashShort(short) {
  CASH_SHORT.v = Math.abs(cash2(short));
  /* 拒绝时弹窗必须留着让人改金额：各表单自己的 setTimeout(Sheet.close) 一律作废一次 */
  Sheet._blocked = true;
  setTimeout(cashFinalize, 0);
  return 0;
}
function cashDelta(delta, acct) {
  const d = cash2(delta);
  if (!d) return 0;
  if (CASH_TX == null) { try { CASH_TX = JSON.stringify(state); } catch (e) { CASH_TX = null; } }
  if (!state.cashParts || typeof state.cashParts !== "object" || Array.isArray(state.cashParts)) {
    state.cashParts = normCashParts(null, state.cash);
  }
  const p = state.cashParts;
  const rawAcct = String(acct || "");
  const cardId = rawAcct.indexOf("bank:") === 0 ? rawAcct.slice(5) : "";
  const key = CASH_KEYS.indexOf(acct) >= 0 ? acct : "";
  if (cardId) {
    /* 走具体某张卡：只动这张卡，银行卡合计跟着重算 */
    const card = bankCardById(cardId) || ensureBankCard();
    if (d < 0 && cash2(num(card.amount) + d) < -0.004) return cashShort(num(card.amount) + d);
    card.amount = cash2(num(card.amount) + d);
    p.bank = bankCardsSum();
  } else if (key === "bank") {
    /* 只说了「银行卡」：按卡片顺序分摊，先第一张、不够再下一张，都不够就让第一张变负 */
    const cards = (Array.isArray(state.bankCards) && state.bankCards.length) ? state.bankCards : [ensureBankCard()];
    if (d < 0 && cash2(bankCardsSum() + d) < -0.004) return cashShort(bankCardsSum() + d);
    let left = d;
    cards.forEach(function (c) {
      if (Math.abs(left) < 0.005) return;
      if (left > 0) { c.amount = cash2(num(c.amount) + left); left = 0; return; }
      const take = Math.min(Math.max(0, num(c.amount)), -left);
      if (take > 0) { c.amount = cash2(num(c.amount) - take); left = cash2(left + take); }
    });
    if (left < -0.005) cards[0].amount = cash2(num(cards[0].amount) + left);
    p.bank = bankCardsSum();
  } else if (key) {
    if (d < 0 && cash2(num(p[key]) + d) < -0.004) return cashShort(num(p[key]) + d);
    p[key] = cash2(num(p[key]) + d);
  } else if (d < 0 && cash2(cashSum(p) + d) < -0.004) {
    return cashShort(cashSum(p) + d);
  } else if (d > 0) {
    p.cash = cash2(num(p.cash) + d);             /* 收回来的钱先进「现金存款」 */
  } else {
    /* 扣款瀑布：现金 → 银行卡 → 微信 → 支付宝。四格都不够时让「现金」变负，
       跟以前那个可以为负的总数一致，界面上看得见，随时可以在弹窗里调平 */
    let left = -d;
    CASH_ORDER.forEach(function (k) {
      if (left <= 0.004) return;
      const take = Math.min(Math.max(0, num(p[k])), left);
      if (take > 0) { p[k] = cash2(num(p[k]) - take); left = cash2(left - take); }
    });
    if (left > 0.004) p.cash = cash2(num(p.cash) - left);
  }
  state.cash = cash2(num(state.cash) + d);
  state.cashParts = normCashParts(p, state.cash);   /* 兜底：任何一步算歪都以合计为准 */
  return d;
}

/* 存款页的「现金」入口：四个账户各填一个数，合计就是总览里的现金 */
/* 现金：四个账户只能通过「记一笔」加减，避免手改金额改出对不上的账 */
function cashBarHTML(p) {
  const pos = CASH_KEYS.filter(function (k) { return num(p[k]) > 0; });
  const sum = pos.reduce(function (a, k) { return a + num(p[k]); }, 0);
  return pos.map(function (k) {
    return '<i style="flex:' + (num(p[k]) / sum) + ";background:" + CASH_COLOR[k] + '"></i>';
  }).join("");
}
/* 首屏只画最近 30 条，点「再看 50 条」再加。流水多到几百条时，
   以前每次重画现金页都要拼几百行 HTML、建上千个节点，光这里就够卡一下。 */
let cashLogLimit = 30;
function cashLogRows(limit) {
  /* 日期倒序，同一天按更新时间倒序（口径与之前完全一致） */
  const log = (state.cashLog || []).slice().sort(function (a, b) {
    return a.date < b.date ? 1 : (a.date > b.date ? -1 : (b.updatedAt - a.updatedAt));
  });
  const max = limit || cashLogLimit;
  if (!log.length) return '<div class="empty" style="padding:14px"><b>还没有收支记录</b>点上面「＋ 记一笔」开始记</div>';
  return '<div class="cash-log">' + log.slice(0, max).map(function (x) {
    return '<div class="cash-log-row' + (x.kind === "in" ? " is-in" : "") + '" data-cashview="' + esc(x.id) + '" role="button" tabindex="0" aria-label="查看这笔收支详情">' +
      '<span class="cash-log-date">' + esc(x.date) + "</span>" +
      '<span class="cash-log-acc expandable">' + esc(cashAccountLabel(x.account) || "—") + (x.note ? " · " + esc(x.note) : "") + "</span>" +
      '<b class="num ' + (x.kind === "in" ? "up" : "down") + '">' + (x.kind === "in" ? "+" : "−") + money(x.amount) + "</b>" +
      (x.locked ? '<span class="pill" style="font-size:11px">自动</span>' : '<button type="button" class="mini" data-cashlog="' + esc(x.id) + '">删</button>') +
      "</div>";
  }).join("") + "</div>" +
    (log.length > max
      ? '<p class="hint" style="margin-top:6px">显示最近 ' + max + " 条（共 " + log.length + " 条）" +
        ' <button type="button" class="btn small ghost" style="margin-left:6px" data-cashmore="1">再看 50 条</button></p>'
      : "");
}
/* 收支记录：从弹窗里挪到页面上，一进现金页就能看到全部流水 */
function renderCashLogPage() {
  const anchorEl = $("#cashPageDiv");
  if (!anchorEl || !anchorEl.parentNode) return;
  const pane = $("#cashPane") || anchorEl.parentNode;
  let box = $("#cashLogPage");
  if (!box) {
    box = document.createElement("div");
    box.id = "cashLogPage";
    box.className = "card";
    box.style.marginTop = "10px";
    pane.appendChild(box);          /* 只在「现金」窗口里，切到别的页签一起隐藏 */
  }
  patchHTML(box, '<div class="cash-log-head" style="margin-top:0;border-top:0;padding-top:0"><b>收支记录</b>' +
    '<button type="button" class="btn small ghost" data-cashtransfer="1">⇄ 互转</button>' +
    '<button type="button" class="btn small" data-cash="add">＋ 记一笔</button></div>' +
    cashLogRows());
}
/* 银行卡明细：这里的金额就是「银行卡存款」的四个格子之一，改这里等于改那一格 */
/* 账户互转：一转一出两条锁定流水，四个账户之间随便搬 */
function openCashTransfer() {
  const body =
    field("转出账户", '<select name="from">' + cashAccountOptions("bank", false) + "</select>") +
    field("转入账户", '<select name="to">' + cashAccountOptions("wechat", false) + "</select>") +
    field("金额（元）", '<input name="amount" type="text" inputmode="decimal" placeholder="0">') +
    field("日期", '<input name="date" type="date" value="' + todayISO() + '">') +
    '<p class="hint">转出转入各记一条收支记录，合计为 0，不影响总资产。</p>';
  Sheet.open("账户互转 · v" + APP_VERSION, body, function (v) {
    const amt = num(v.amount);
    if (!isFinite(amt) || amt <= 0) { toast("金额需大于 0"); return false; }
    if (!v.from || !v.to || v.from === v.to) { toast("转出和转入不能是同一个账户"); return false; }
    const date = isDateStr(v.date) ? v.date : todayISO();
    cashDelta(-amt, v.from); state.cashLog.push({ id: uid(), kind: "out", amount: amt, account: v.from, date: date,
      note: "账户互转 → " + cashAccountLabel(v.to), locked: true, ref: { kind: "transfer", id: "" }, updatedAt: Date.now() });
    cashDelta(amt, v.to); state.cashLog.push({ id: uid(), kind: "in", amount: amt, account: v.to, date: date,
      note: "账户互转 ← " + cashAccountLabel(v.from), locked: true, ref: { kind: "transfer", id: "" }, updatedAt: Date.now() });
    commit(); toast("已互转 " + money(amt));
    return true;
  }, "确认互转");
}
/* 一次性清理：早期版本「删借入又反手记一条流水」留下的重复记录。
   只清备注以「删除借入 / 删除借出 / 删除项目款项 / 删除投资」开头的行，
   清完打标记，不再执行第二次。 */
function cleanupDuplicateFlows() {
  const FLAG = "licai_cleanup_dupflow_v1";
  try { if (localStorage.getItem(FLAG) === "1") return 0; } catch (e) { /* 隐私模式 */ }
  const list = Array.isArray(state.cashLog) ? state.cashLog : [];
  const keep = list.filter(function (x) { return !/^删除(借入|借出|项目款项|投资)/.test(asStr(x.note)); });
  const n = list.length - keep.length;
  if (n > 0) { state.cashLog = keep; commit(); }
  try { localStorage.setItem(FLAG, "1"); } catch (e) { /* 配额满 */ }
  return n;
}
function openBankCards() {
  const cards = Array.isArray(state.bankCards) ? state.bankCards : [];
  const sum = bankCardsSum();
  const rows = cards.length
    ? cards.map(function (c) {
        return '<div class="bank-row" data-bank-row="' + esc(c.id) + '">' +
          '<div class="bank-main"><b>' + esc(c.name) + "</b>" +
          (c.note ? "<small>" + esc(c.note) + "</small>" : "") + "</div>" +
          '<b class="num">' + moneyFull(c.amount) + "</b>" +
          '<button type="button" class="mini" data-bank="edit:' + esc(c.id) + '">改</button>' +
          '<button type="button" class="mini danger" data-bank="del:' + esc(c.id) + '">删</button></div>';
      }).join("")
    : '<div class="empty" style="padding:14px"><b>还没有银行卡</b>点下面「＋ 添加银行卡」，第一张会叫「主银行卡」</div>';
  const body =
    '<div class="cash-total"><span>银行卡合计</span><b class="num">' + money(sum) +
      ' <i class="hint" style="font-style:normal;font-weight:400">（' + moneyFull(sum) + "，等于各卡之和）</i></b></div>" +
    '<div class="bank-list">' + rows + "</div>" +
    '<button type="button" class="btn small" data-bank="add" style="width:100%;margin-top:10px">＋ 添加银行卡</button>' +
    '<p class="hint">这里改的是每张卡的余额，合计会自动等于「银行卡存款」那一格；' +
    "基金/股票的买卖如果指定了某张卡，也会记到这张卡的余额上。</p>";
  Sheet.open("银行卡 · v" + APP_VERSION, body, function () { return true; }, "关闭", function () { renderCashPane(); });
}
function openBankCardForm(id) {
  const card = id ? bankCardById(id) : null;
  const body =
    field("卡名", '<input name="name" maxlength="20" placeholder="如 招商银行 6225" value="' +
      esc(card ? card.name : "") + '">') +
    field("余额（元）", '<input name="amount" type="text" inputmode="decimal" placeholder="0" value="' +
      (card ? String(card.amount) : "") + '">') +
    field("备注", '<input name="note" maxlength="30" placeholder="选填" value="' + esc(card ? card.note : "") + '">') +
    '<p class="hint">余额可以是负数（信用卡/透支），负数会从总资产里扣。</p>' +
    '<p class="err" hidden></p>';
  Sheet.open(card ? "编辑银行卡" : "添加银行卡", body, function (v) {
    const name = String(v.name || "").trim();
    const t = numText(v.amount);
    if (!name) { toast("请填卡名"); return false; }
    if (!t.ok) { toast("余额填的不是数字"); return false; }
    const amount = cash2(t.empty ? 0 : t.value);
    if (card) {
      const delta = cash2(amount - num(card.amount));
      card.name = name; card.note = String(v.note || "").trim();
      if (Math.abs(delta) >= 0.005) cashDelta(delta, "bank:" + card.id);
      else card.amount = amount;
    } else {
      if (!Array.isArray(state.bankCards)) state.bankCards = [];
      const nc = { id: uid(), name: name, amount: 0, note: String(v.note || "").trim() };
      state.bankCards.push(nc);
      if (Math.abs(amount) >= 0.005) cashDelta(amount, "bank:" + nc.id);
    }
    commit();
    toast(card ? "银行卡已更新" : "银行卡已添加");
    setTimeout(openBankCards, 300);
    return true;
  }, card ? "保存" : "添加", function () { openBankCards(); });
}
function deleteBankCard(id) {
  const card = bankCardById(id);
  if (!card) { toast("这张卡已经不在了"); return; }
  Sheet.open("删除银行卡", '<p class="hint">确认删除「' + esc(card.name) + "」？余额 " + money(card.amount) +
    " 会从「银行卡存款」里一起减掉，总资产会变。</p>", function () {
      if (Math.abs(num(card.amount)) >= 0.005) cashDelta(-num(card.amount), "bank:" + id);
      state.bankCards = (state.bankCards || []).filter(function (c) { return c.id !== id; });
      commit();
      toast("已删除");
      setTimeout(openBankCards, 300);
      return true;
    }, "删除");
}
function openCashEntryForm() {
  const body =
    field("类型", '<div class="seg" id="cashKindSeg">' +
      '<label><input type="radio" name="kind" value="in" checked><span>收入</span></label>' +
      '<label><input type="radio" name="kind" value="out"><span>支出</span></label></div>') +
    field("金额（元）", '<input name="amount" type="text" inputmode="decimal" required placeholder="0">') +
    field("记入账户", '<select name="account">' + cashAccountOptions("", false) + "</select>") +
    field("日期", '<input name="date" type="date" required value="' + todayISO() + '">') +
    field("备注", '<input name="note" maxlength="40" placeholder="选填，如 工资 / 房租">') +
    '<p class="hint">收入加到这个账户，支出从它扣；四个账户都不允许透支，余额不够会拒绝并告诉你还差多少。删掉这笔记录，金额会原样退回去。</p>';
  Sheet.open("记一笔 · v" + APP_VERSION, body, function (v) {
    const t = numText(v.amount);
    if (!t.ok) { toast("金额填的不是数字"); return false; }
    if (t.empty || t.value <= 0) { toast("金额需大于 0"); return false; }
    const date = String(v.date || "").trim();
    if (!isDateStr(date)) { toast("日期格式不对"); return false; }
    if (!isCashAccountValue(v.account)) { toast("请选择账户"); return false; }
    const kind = v.kind === "out" ? "out" : "in";
    if (!Array.isArray(state.cashLog)) state.cashLog = [];
    state.cashLog.push({ id: uid(), kind: kind, amount: t.value, account: v.account, date: date,
      note: String(v.note || "").trim(), updatedAt: Date.now() });
    cashDelta(kind === "in" ? t.value : -t.value, v.account);
    commit();
    toast((kind === "in" ? "已记收入 " : "已记支出 ") + money(t.value) + " · " + cashAccountLabel(v.account));
    setTimeout(function () { try { Sheet.close(); } catch (e) {} }, 300);
    return true;
  }, "保存");
}
function deleteCashLog(id) {
  const rec = (state.cashLog || []).filter(function (x) { return x.id === id; })[0];
  if (!rec) { toast("这条记录已经不在了"); return; }
  /* 买卖/追投自动生成的记录不能在这里删：只能回源头改或删，否则账目对不上 */
  if (rec.locked) { toast("这条是买卖自动记的，回持仓里改流水"); return; }
  Sheet.open("删除这笔", '<p class="hint">确认删除 ' + esc(rec.date) + " 的" +
    (rec.kind === "in" ? "收入 " : "支出 ") + money(rec.amount) + "？账户金额会跟着退回去。</p>", function () {
      cashDelta(rec.kind === "in" ? -rec.amount : rec.amount, rec.account);
      state.cashLog = (state.cashLog || []).filter(function (x) { return x.id !== id; });
      commit();
      toast("已删除并退回");
      setTimeout(function () { try { Sheet.close(); } catch (e) {} }, 300);
      return true;
    }, "删除");
}
/* 隐藏的记录：逐条勾选，取消勾选就是收起 */
function openCashLogDetail(id) {
  const x = (state.cashLog || []).filter(function (r) { return r.id === id; })[0];
  if (!x) { toast("这笔收支已经不在了"); return; }
  const refTxt = x.locked && x.ref ? ({
    loan: "借出款项", borrow: "借入款项", collect: "项目款项", trade: "买卖流水",
    invest: "投资分红", investRepay: "投资回款"
  }[x.ref.kind] || "自动生成") : "";
  const body =
    '<div class="kv">' +
      '<div><span>方向</span><b class="' + (x.kind === "in" ? "up" : "down") + '">' + (x.kind === "in" ? "收入" : "支出") + '</b></div>' +
      '<div><span>金额</span><b class="num">' + money(x.amount) + '</b></div>' +
      '<div><span>日期</span><b class="num">' + esc(x.date) + '</b></div>' +
      '<div><span>账户</span><b>' + esc(cashAccountLabel(x.account) || "自动（现金 → 银行卡 → 微信 → 支付宝）") + '</b></div>' +
      '<div><span>备注</span><b>' + esc(x.note || "—") + '</b></div>' +
      (refTxt ? '<div><span>来源</span><b>' + esc(refTxt) + ' · 自动生成</b></div>' : '') +
    '</div>' +
    (x.locked ? '<p class="hint">这笔是借款 / 项目款项自动记的，不能单独删——回源头改或删，这里会跟着变。</p>'
      : '<p class="hint">这条是手动记的，可以在列表里直接删掉。</p>');
  /* 关闭 / 取消 / 叉都只回上一层（收支记录列表），不要一路关到底 */
  const back = function () { setTimeout(function () { try { Sheet.close(); } catch (e) {} }, 60); };
  Sheet.open("收支详情 · v" + APP_VERSION, body, function () { back(); return true; }, "关闭", back);
}
function openHiddenList() {
  const total = hiddenCount();
  const body =
    '<p class="hint" style="margin-bottom:10px">勾上 = 显示，取消勾选 = 隐藏。隐藏的记录<b>不计入总览和任何合计</b>，但不会被删除，导出和备份里都还在。</p>' +
    (total ? '<button type="button" class="btn small" data-hide-all="1" style="width:100%;margin-bottom:12px">全部显示（' +
      total + " 条）</button>" : "") +
    HIDDEN_GROUPS.map(function (g) {
      const arr = state[g.k] || [];
      if (!arr.length) return "";
      return '<div class="hide-group"><h3>' + g.label + " · " + arr.length + " 笔</h3>" +
        arr.map(function (x) {
          return '<label class="hide-row"><input type="checkbox" data-hide="' + g.k + ":" + esc(x.id) + '"' +
            (x.hidden ? "" : " checked") + "><span>" + esc(g.name(x)) + "</span></label>";
        }).join("") + "</div>";
    }).join("") || '<div class="empty"><b>还没有任何记录</b>先去记一笔</div>';
  const badge = $("#hideBadge");
  if (badge) badge.textContent = total + " 条已隐藏";
  Sheet.open("隐藏的记录 · v" + APP_VERSION, body, function () { return true; }, "关闭");
}
function openLoanForm(id) {
  const l = id ? state.loans.find(x => x.id === id) : null;
  /* 记录已经被删掉（比如另一个窗口先删了）：别再弹出一个「新增」骗人 */
  if (id && !l) { toast("这条借款已经不在了"); return; }
  const unit = l ? l.termUnit : "month";
  const body =
    field("借款人", '<input name="borrower" maxlength="30" placeholder="如 张三" value="' + esc(l ? l.borrower : "") + '">') +
    field("联系电话", '<input name="phone" type="tel" inputmode="tel" maxlength="20" placeholder="选填，如 13800000000" value="' + esc(l ? (l.phone || "") : "") + '">') +
    '<div class="field-row">' +
      field("借款金额（元）", '<input name="amount" type="text" inputmode="decimal" required placeholder="0" value="' + (l ? l.amount : "") + '">') +
      field("借款时间", '<input name="startDate" type="date" required value="' + (l ? l.startDate : todayISO()) + '">') +
    "</div>" +
    '<div class="field-row">' +
      field("借款期限", '<input name="termValue" type="text" inputmode="numeric" required value="' + (l ? l.termValue : 12) + '">') +
      field("利率", '<div class="row2"><input name="rate" type="text" inputmode="decimal" placeholder="如 5，可填 0" value="' + (l ? l.rate : "") + '">' +
        '<select name="rateUnit">' +
        '<option value="year"' + (!l || !l.rateUnit || l.rateUnit === "year" ? " selected" : "") + ">% / 年</option>" +
        '<option value="month"' + (l && l.rateUnit === "month" ? " selected" : "") + ">% / 月</option>" +
        '<option value="day"' + (l && l.rateUnit === "day" ? " selected" : "") + ">% / 天</option>" +
        "</select></div>") +
    "</div>" +
    field("逾期利率（%，选填）", '<input name="overdueRate" type="text" inputmode="decimal" placeholder="逾期后按这个年利率算罚息，0 或留空不算" value="' + esc(l ? (l.overdueRate || "") : "") + '">') +
    field("期限单位", '<div class="seg">' +
      '<label><input type="radio" name="termUnit" value="month"' + (unit === "month" ? " checked" : "") + '><span>个月</span></label>' +
      '<label><input type="radio" name="termUnit" value="year"' + (unit === "year" ? " checked" : "") + '><span>年</span></label>' +
      '<label><input type="radio" name="termUnit" value="day"' + (unit === "day" ? " checked" : "") + '><span>天</span></label></div>') +
    field("扣款账户", '<select name="cashAccount">' + cashAccountOptions(l ? l.cashAccount : "") + "</select>") +
    field("备注", '<input name="note" placeholder="选填，如 借条编号 / 用途" value="' + esc(l ? l.note : "") + '">') +
    '<p class="hint">到期日按借款时间加期限推算（月末不足取当月最后一天）。年利率填 0 表示不收到期利息；上限 ' + LOAN_MAX_RATE + '%。' +
    '应收利息按单利、未还本金分段算到到期日（每还一笔从还款日起按剩下的本金算），到期未还按逾期利率继续计息；还款在列表里点「还款」逐笔记录。</p>';
  const ovL = Sheet.open(l ? "编辑借款" : "新增借出款", body, function (v) {
    const borrower = String(v.borrower || "").trim();
    const phone = asStr(v.phone);
    if (phone && !/^[0-9+\-\s]{5,20}$/.test(phone)) { toast("电话号码格式不对"); return false; }
    const amtT = numText(v.amount), rateT = numText(v.rate), termT = numText(v.termValue);
    const startDate = String(v.startDate || "").trim();
    if (!borrower) { toast("请填借款人名称"); return false; }
    const rateUnit = v.rateUnit === "month" ? "month" : (v.rateUnit === "day" ? "day" : "year");
    if (borrower.length > 30) { toast("借款人名称最多 30 个字"); return false; }
    if (!amtT.ok) { toast("借款金额填的不是数字"); return false; }
    if (amtT.empty || amtT.value <= 0) { toast("借款金额需大于 0"); return false; }
    if (amtT.value > 1e12) { toast("借款金额过大，请检查"); return false; }
    if (!isDateStr(startDate)) { toast("借款时间格式不对"); return false; }
    if (daysBetween(startDate, todayISO()) < 0) { toast("借款时间不能晚于今天"); return false; }
    if (!termT.ok) { toast("借款期限填的不是数字"); return false; }
    if (termT.empty || Math.round(termT.value) <= 0) { toast("借款期限需大于 0"); return false; }
    if (!rateT.ok) { toast("年利率填的不是数字"); return false; }
    if (rateT.value < 0) { toast("年利率不能为负数"); return false; }
    if (rateT.value > LOAN_MAX_RATE) { toast("年利率不能超过 " + LOAN_MAX_RATE + "%"); return false; }
    const amount = amtT.value, rate = rateT.value, termValue = Math.round(termT.value);
    const payload = {
      borrower: borrower, amount: amount, startDate: startDate,
      termValue: termValue, termUnit: v.termUnit || "month", rate: rate,
      rateUnit: rateUnit, phone: phone,
      overdueRate: Math.min(LOAN_MAX_RATE, Math.max(0, num(v.overdueRate))),
      note: String(v.note || "").trim(),
      /* "" = 自动（瀑布）；选了具体账户就只动那一格 */
      cashAccount: CASH_KEYS.indexOf(v.cashAccount) >= 0 ? v.cashAccount : ""
    };
    if (l) {
      /* 改金额就是改「借出去多少」：多借出去再扣一笔，少借就退回现金 */
      const diff = amount - num(l.amount);
      Object.assign(l, payload);
      cashDelta(-diff, payload.cashAccount);
      logCashFlow("loan", -diff, payload.cashAccount, todayISO(), "借出 · " + borrower, l.id);
      touchRec(l);
    } else {
      state.loans.push(Object.assign({ id: uid(), repayments: [], cashBooked: true }, payload));
      cashDelta(-amount, payload.cashAccount);  /* 借出去的钱从现金里出 */
      logCashFlow("loan", -amount, payload.cashAccount, startDate, "借出 · " + borrower, state.loans[state.loans.length - 1].id);
      touchRec(state.loans[state.loans.length - 1]);
    }
    commit();
    toast(l ? "借款已更新（现金已按差额调整）" : "借款已添加，现金已扣 " + money(amount));
  });
}
/* 还款金额 / 已付利息的唯一校验口径：弹窗、快捷还款、导入全都走这里 */
/* 两个入口各自校验：本金 > 0；利息 ≥ 0（留空按 0），都没有「谁不能大于谁」这种关系 */
function validateRepayment(kind, amountRaw) {
  const isP = kind !== "interest";
  const label = isP ? "还款金额" : "已付利息";
  const t = numText(amountRaw);
  if (!t.ok) return { ok: false, msg: label + "填的不是数字" };
  const val = t.empty ? 0 : t.value;
  if (isP && val <= 0) return { ok: false, msg: "还款金额需大于 0" };
  if (!isP && val < 0) return { ok: false, msg: "已付利息不能为负数" };
  return { ok: true, kind: isP ? "principal" : "interest", amount: val };
}

/* 唯一写入口：不管从哪个入口写还款记录，都要过这一关，金额 ≤ 0 绝不落库 */
function saveRepayment(l, rep, payload) {
  if (!l || !Array.isArray(l.repayments)) return false;
  const chk = validateRepayment(payload.kind, payload.amount);
  if (!chk.ok) { toast(chk.msg); return false; }
  const clean = { kind: chk.kind, amount: chk.amount, date: payload.date, note: String(payload.note || "") };
  /* 方向按记账口径：借出收到本金/利息 → 现金增加（入到所选账户）；
     借入还本金/付利息 → 现金减少（从所选账户扣）。本金和利息都真的动账户。 */
  const isBorrow = (state.borrowings || []).some(function (x) { return x.id === l.id; });
  const dir = isBorrow ? -1 : 1;
  const rid = rep ? rep.id : uid();
  /* 改之前先把上一次自动写的那笔流水整笔冲回去，避免重复入账 / 重复扣款 */
  removeCashFlows("loan", rid, "");
  if (rep) Object.assign(rep, clean);
  else l.repayments.push(Object.assign({ id: rid }, clean));
  cashDelta(dir * chk.amount, l.cashAccount);   /* 真的加到 / 扣掉所选账户 */
  const who = isBorrow ? (l.name || "借入") : (l.borrower || "借出");
  logCashFlow("loan", dir * chk.amount, l.cashAccount, clean.date,
    (isBorrow ? "借入 · " : "借出 · ") + who + (chk.kind === "interest" ? " · 利息" : " · 本金"), rid);
  return true;
}

function openRepayForm(loanId, repId, kind) {
  /* 借出和借入共用这个表单：只查 loans 的话，借入那条永远「不存在」 */
  const l = state.loans.find(x => x.id === loanId) || (state.borrowings || []).find(x => x.id === loanId);
  if (!l) { toast("这条借款已经不在了"); return; }
  if (!Array.isArray(l.repayments)) { l.repayments = []; bumpCalc(); }
  const c = loanCalc(l);
  const r = repId ? l.repayments.find(x => x.id === repId) : null;
  if (repId && !r) { toast("这条记录已经不在了"); return; }
  const k = (r && (r.kind === "interest" ? "interest" : "principal")) || (kind === "interest" ? "interest" : "principal");
  const isP = k === "principal";
  const title = (r ? "编辑" : "记一笔") + (isP ? "还款（本金）" : "已付利息") + " · v" + APP_VERSION;
  const body =
    field(isP ? "还款金额（本金，元）" : "已付利息（元）",
      '<input name="amount" type="text" inputmode="decimal" placeholder="0" value="' + (r ? r.amount : "") + '">') +
    field(isP ? "还款时间" : "收息时间", '<input name="date" type="date" required value="' + (r ? r.date : todayISO()) + '">') +
    field("备注", '<input name="note" placeholder="选填，如 微信转账" value="' + esc(r ? r.note : "") + '">') +
    '<p class="hint" id="repSplit"></p>' +
    '<p class="err" id="repErr" hidden></p>' +
    (isP
      ? '<p class="hint">这一栏只记<b>本金</b>：只有它冲减未还本金，必须大于 0。收到利息请用另一个入口「记一笔已付利息」单独记。</p>'
      : '<p class="hint">这一栏只记<b>利息</b>：不冲减未还本金，可以是 0，不能为负。还回来的本金请用另一个入口「记一笔还款（本金）」单独记。</p>') +
    "当前未还本金 <b>" + money(c.balance) + "</b>、应收利息 <b>" + money(c.interestDue) + "</b>。" +
    (isP ? "还款时间不能早于借款时间 " : "收息时间不能早于借款时间 ") + esc(l.startDate) + "，也不能晚于今天。";
  let ov = null;
  function showRepErr(msg) {
    const el = ov && ov.querySelector("#repErr");
    if (!el) return;
    el.textContent = msg || "";
    el.hidden = !msg;
  }
  /* 弹窗标题带构建号：一眼就能确认打开的是不是最新那一版 */
  ov = Sheet.open(title, body, function (v) {
    const chk = validateRepayment(k, v.amount);
    const date = String(v.date || "").trim();
    const when = isP ? "还款" : "收息";
    if (!chk.ok) { showRepErr(chk.msg); toast(chk.msg); return false; }
    if (!isDateStr(date)) { showRepErr(when + "时间格式不对"); toast(when + "时间格式不对"); return false; }
    if (daysBetween(l.startDate, date) < 0) {
      showRepErr(when + "时间不能早于借款时间 " + l.startDate);
      toast(when + "时间不能早于借款时间 " + l.startDate); return false;
    }
    if (daysBetween(date, todayISO()) < 0) { showRepErr(when + "时间不能晚于今天"); toast(when + "时间不能晚于今天"); return false; }
    const payload = { kind: k, amount: chk.amount, date: date, note: String(v.note || "").trim() };
    if (!saveRepayment(l, r, payload)) return false;   // 数据层再拦一次，双保险
    touchRec(l);
    commit();
    toast((r ? "已更新：" : "已记录：") + (isP ? "还款本金 " + money(chk.amount) : "已付利息 " + money(chk.amount)));
  });
  /* 只有一个金额框，实时显示「这一笔会怎么记账」 */
  (function () {
    const fa = ov.querySelector('[name="amount"]'), sp = ov.querySelector("#repSplit");
    if (!fa || !sp) return;
    function paint() {
      showRepErr("");
      const a = numText(fa.value);
      if (a.empty) { sp.textContent = ""; return; }
      const av = a.ok ? a.value : 0;
      sp.textContent = isP
        ? "将记为：还款本金 " + money(av) + "（未还本金剩 " + money(Math.max(0, c.balance - av)) + "）"
        : "将记为：已付利息 " + money(av) + "（应收利息剩 " + money(Math.max(0, c.interestDue - av)) + "）";
    }
    fa.addEventListener("input", paint);
    paint();
  })();
}

/* ============ 通用 JSONP ============ */
/* 天天基金用 callback 参数，东方财富 push2 用 cb；两者都走 JSONP，静态页不受 CORS 限制 */
let jpSeq = 0;
function jsonp(url, timeoutMs, cbParam) {
  return new Promise(function (resolve, reject) {
    const name = "__emjp" + (++jpSeq) + "_" + Date.now().toString(36);
    const s = document.createElement("script");
    let done = false;
    const timer = setTimeout(function () { finish(new Error("请求超时")); }, timeoutMs || 8000);
    function finish(err, data) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { delete window[name]; } catch (e) { window[name] = undefined; }
      try { s.remove(); } catch (e) {}
      if (err) reject(err); else resolve(data);
    }
    window[name] = function (d) { finish(null, d); };
    s.onerror = function () { finish(new Error("网络不可达")); };
    s.src = url + (url.indexOf("?") >= 0 ? "&" : "?") + (cbParam || "cb") + "=" + name + "&_=" + Date.now();
    document.head.appendChild(s);
  });
}


/* ============ 交易日历（A 股：周一至周五，排除法定节假日） ============ */
/* 只放「工作日的法定休市日」；周末本来就不开市。2026 年依据国务院放假安排。
   没有内置年份的，退回「仅按周末判断」，并在状态里说明。 */
const CN_CAL_YEARS = [2026];
const CN_OFF_DAYS = [
  "2026-01-01", "2026-01-02",
  "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19", "2026-02-20", "2026-02-23",
  "2026-04-06",
  "2026-05-01", "2026-05-04", "2026-05-05",
  "2026-06-19",
  "2026-09-25",
  "2026-10-01", "2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07"
];
/* 统一按北京时间判断，用户时区不同也不会错 */
function bjDate(base) {
  const n = base ? new Date(base.getTime()) : new Date();
  return new Date(n.getTime() + (n.getTimezoneOffset() + 480) * 60000);
}
/* 接口给的是北京时间字符串/秒级时间戳，统一按 UTC+8 还原成 YYYY-MM-DD */
function bjDayOf(base) { return fmtDate(bjDate(base)); }
function prevTradingDay(base) {
  const d = new Date(base.getTime());
  for (let i = 0; i < 400; i++) {
    d.setDate(d.getDate() - 1);
    if (isTradingDay(d)) break;
  }
  return fmtDate(d);
}
/* 「这个时点应该已经有的最早数据日期」：股票 09:30 后算当日，基金 19:00 后算当日，其余算上一交易日 */
function expectedDataDate(h) {
  const d = bjDate();
  const mins = d.getHours() * 60 + d.getMinutes();
  /* 黄金是上金所，交易日历和 A 股不一样（还有夜盘）：拿 A 股日历判断会一直认为「已是最新」，
     自动刷新永远不触发。这里按自然日算，昨天及更早就算过期，一天最多自动拉一次 */
  if (h.kind === "gold") return fmtDate(d);
  if (isTradingDay(d)) {
    if (h.kind === "stock" && mins >= 570) return fmtDate(d);
    if (h.kind === "fund" && mins >= 1140) return fmtDate(d);
  }
  return prevTradingDay(d);
}
/* 数据日期落后于「应到日期」时补一句，避免把旧净值当成实时 */
function dateTag(h) {
  if (!h.priceDate) return "";
  const exp = expectedDataDate(h);
  if (h.priceDate >= exp) return "";
  const lag = Math.max(1, Math.round((parseDate(exp) - parseDate(h.priceDate)) / 86400000));
  if (lag === 1) return h.kind === "fund" ? " · 今日净值未公布" : " · 非今日行情";
  return " · 落后 " + lag + " 天";
}
/* 总览右上角显示真实的数据日期，而不是今天的日期 */
function dataAsOfText() {
  /* 隐藏的持仓不参与「数据截至」：它已经不显示了，日期却还跟着它走会很怪 */
  const ds = live(state.holdings).map(h => h.priceDate).filter(Boolean).sort();
  if (!ds.length) return "—";
  const hasStock = live(state.holdings).some(h => h.kind === "stock");
  return (hasStock ? "行情 " : "净值 ") + ds[ds.length - 1].slice(5).replace("-", "/");
}
function isTradingDay(d) {
  const w = d.getDay();
  if (w === 0 || w === 6) return false;
  if (CN_CAL_YEARS.indexOf(d.getFullYear()) < 0) return true;
  return CN_OFF_DAYS.indexOf(fmtDate(d)) < 0;
}
function sessionNow() {
  const d = bjDate();
  const mins = d.getHours() * 60 + d.getMinutes();
  const known = CN_CAL_YEARS.indexOf(d.getFullYear()) >= 0;
  const day = fmtDate(d);
  if (!isTradingDay(d)) {
    return { phase: "closed", day: day, label: (d.getDay() === 0 || d.getDay() === 6 ? "周末休市" : "节假日休市") +
      (known ? "" : "（" + d.getFullYear() + " 年节假日表未内置，仅按周末判断）") };
  }
  if ((mins >= 555 && mins <= 695) || (mins >= 775 && mins <= 905)) {
    return { phase: "trade", day: day, label: "交易时段" };
  }
  if (mins > 905 && mins <= 1410) return { phase: "nav", day: day, label: "收盘后等净值公布" };
  if (mins < 555) return { phase: "closed", day: day, label: "开盘前" };
  return { phase: "closed", day: day, label: "夜间休市" };
}
function relTime(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "刚刚";
  if (s < 3600) return Math.floor(s / 60) + " 分钟前";
  if (s < 86400) return Math.floor(s / 3600) + " 小时前";
  return Math.floor(s / 86400) + " 天前";
}
const STALE_MS = 30 * 60000;
function staleInfo(h) {
  if (h.source === "manual") return null;
  const s = sessionNow();
  if (s.phase === "closed") {
    return { tone: "off", text: (h.kind === "fund" ? "净值日 " : "行情日 ") + (h.priceDate || "未知") };
  }
  if (h.source === "fail") return { tone: "warn", text: "刷新失败 · 保留上次值" };
  if (!h.priceAt) return { tone: "warn", text: "尚未自动更新" };
  if (Date.now() - h.priceAt > STALE_MS) return { tone: "warn", text: "陈旧 · 上次成功 " + relTime(h.priceAt) };
  return null;
}
function autoMinutes() {
  const v = Number(state.settings.refreshMinutes);
  return [1, 5, 15, 30].indexOf(v) >= 0 ? v : 5;
}
function autoGapMs() {
  const s = sessionNow();
  const base = Math.max(60000, autoMinutes() * 60000);              // 最快 1 分钟，别把接口打爆
  return s.phase === "trade" ? base : Math.max(base, 15 * 60000);   // 收盘后最少 15 分钟
}
let autoTimer = null, nextAutoAt = 0, lastRefreshAt = 0;
function renderRefreshStatus() {
  const el = document.querySelector("#autoStatus");
  const badge = document.querySelector("#autoBadge");
  if (!el && !badge) return;
  const s = sessionNow();
  let tone = "ok", text = "";
  if (!state.settings.autoRefresh) { tone = "off"; text = "自动刷新已关闭"; }
  else if (lockEl) { tone = "off"; text = "已锁定，暂停刷新"; }
  else if (document.hidden) { tone = "off"; text = "切到后台，已暂停"; }
  else if (!needsQuoteRefresh()) {
    const ds = live(state.holdings).map(function (h) { return h.priceDate; }).filter(Boolean).sort();
    const latest = ds.length ? ds[ds.length - 1] : "";
    tone = "ok";
    text = latest
      ? "净值日 " + latest.slice(5).replace("-", "/") + " 已是最近一期 · 今日净值 19:00 后公布"
      : "已是最新净值 · 有新数据时自动拉取";
  }
  else if (s.phase === "closed") { tone = "ok"; text = s.label + " · 正在补最新净值"; }
  else { tone = "ok"; text = s.label + " · 每 " + Math.max(1, Math.round(autoGapMs() / 60000)) + " 分钟"; }
  if (el) el.textContent = text + (lastRefreshAt ? " · 上次刷新 " + relTime(lastRefreshAt) : "");
  if (badge) {
    badge.className = "pill " + tone;
    badge.textContent = state.settings.autoRefresh ? (lockEl || document.hidden ? "暂停" : "运行中") : "已关闭";
  }
  const en = document.querySelector("#autoEnabled");
  if (en) en.checked = !!state.settings.autoRefresh;
  const mx = document.querySelector("#autoMinutes");
  if (mx) mx.value = String(autoMinutes());
}
/* 还有没有「该更新但没更新」的持仓：按每只自己的预期数据日期判断。
   以前这里用「交易时段」一刀切，导致晚上 19:00 净值公布后（此时早就收盘）永远不刷新，
   第二天开盘前打开看到的还是前一天的净值——这才是「日涨跌 / 盈亏 不更新」的根因 */
function needsQuoteRefresh() {
  const t = todayISO();
  return state.holdings.some(function (h) {
    const d = String(h.priceDate || "");
    /* 没有净值日、或者被写成了未来日期（手工填错 / 时区错乱）都要重新拉一次，
       否则「净值日 >= 应到日期」永远成立，自动刷新会一直空转、日期再也不动 */
    if (!isDateStr(d) || d > t) return true;
    return d < expectedDataDate(h);
  });
}
async function autoRefreshTick() {
  if (lockEl) return;                       // 锁屏状态不拉取
  renderRefreshStatus();
  if (!state.settings.autoRefresh) return;
  if (document.hidden) { nextAutoAt = 0; return; }   // 后台停
  if (!needsQuoteRefresh()) { nextAutoAt = 0; return; }  // 已经是最新净值，不再空转请求
  const now = Date.now();
  if (nextAutoAt && now < nextAutoAt) return;
  nextAutoAt = now + autoGapMs();
  await refreshAll(true, false);
  renderRefreshStatus();
}
/* 美股 / 港股：5 秒轮询一次（只在有这两类持仓、且开关打开、且页面在前台时跑）；
   取不到就保持上一次有效价并在状态行标红，绝不写 0 */
let ovTimer = null, ovBusy = false;
function ovHoldings() {
  return live(state.holdings).filter(function (h) {
    return h.kind === "stock" && marketOf(h.code) !== "cn";
  });
}
function ovAutoOn() {
  const el = document.getElementById("usAuto5s");
  return el ? el.checked : true;
}
async function ovTick(silent) {
  const list = ovHoldings();
  if (!list.length || ovBusy) return;
  if (document.hidden || lockEl) return;
  if (!ovAutoOn() || !state.settings.autoRefresh) return;
  ovBusy = true;
  try {
    /* 报价每 5 秒回来一次，但价格通常没变（休市、同一分钟内同一价）。
       以前不管变没变都 commit() + render()：整份数据重新序列化写盘、快照、广播，
       再把当前页整块重建一遍——挂着美股持仓时每 5 秒卡一下，就是这么来的。
       现在只有「价格/涨跌/净值日期真的变了」才落盘重绘，否则只更新那行状态文字。 */
    let changed = false;
    const sigOf = function (h) {
      return [h.price, h.prevPrice, h.priceDate, h.pct, h.mmf, h.moneyPer10k, h.quoteNote, h.quoteFail || ""].join("|");
    };
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      const before = sigOf(h);
      try {
        const q = await quoteForNetwork(h);
        if (applyQuote(h, q)) h.quoteFail = "";
        else throw new Error("无有效报价");
      } catch (e) {
        h.quoteFail = e && e.message ? e.message : "行情接口失败";
      }
      if (sigOf(h) !== before) changed = true;
    }
    if (changed) commit();
    if (!silent) toast("已刷新美股 / 港股报价");
  } finally {
    ovBusy = false;
    paintOvStamp();
  }
}
function paintOvStamp() {
  const el = document.getElementById("usQuoteAt");
  if (!el) return;
  const list = ovHoldings();
  if (!list.length) { el.textContent = "最后更新：暂无美股 / 港股持仓"; return; }
  const fails = list.filter(function (h) { return h.quoteFail; });
  const last = list.reduce(function (a, h) { return Math.max(a, num(h.quoteAt)); }, 0);
  el.textContent = "最后更新：" + (last ? new Date(last).toLocaleTimeString("zh-CN", { hour12: false }) : "—") +
    (fails.length ? " · 数据源失败：" + fails[0].quoteFail : "");
}
function startOverseasTicker() {
  if (ovTimer) clearInterval(ovTimer);
  ovTimer = setInterval(function () { ovTick(true); }, 5000);
  setTimeout(function () { ovTick(true); }, 600);
}
function startAutoRefresh() {
  if (autoTimer) clearInterval(autoTimer);
  autoTimer = setInterval(function () { autoRefreshTick(); }, 15000);
  nextAutoAt = 0;
}

/* ============ 基金：天天基金移动端（免密钥 / 免 Referer） ============ */
const FUND_API = {
  detail: function (c) {
    return "https://fundmobapi.eastmoney.com/FundMNewApi/FundMNDetailInformation?FCODE=" + c +
      "&deviceid=1&plat=Android&product=EFund&version=1";
  },
  nav: function (c) {
    return "https://fundmobapi.eastmoney.com/FundMApi/FundNetDiagram.ashx?FCODE=" + c +
      "&RANGE=y&deviceid=1&plat=Android&product=EFund&version=1";
  }
};
/* 按日期取基金单位净值：取「净值日 <= 所选日期」里最近的一条（那天没净值就取上一个交易日）。
   原来走 FundNetDiagram.ashx，RANGE 只回最近 1 个月（1y / 12y / all 都是 23 条，3y 是 61 条），
   所以选到一个月前的日期就查不到；改用 pingzhongdata 的全量净值序列（上市以来每一天，约 200 KB），
   同一只基金一次加载后缓存在内存里，之后翻日期不再发请求 */
const fundHistCache = {};
function loadFundHistory(code) {
  const c = String(code).replace(/\D/g, "");
  if (fundHistCache[c]) return Promise.resolve(fundHistCache[c]);
  return new Promise(function (resolve, reject) {
    const s = document.createElement("script");
    let done = false;
    const timer = setTimeout(function () { finish(new Error("净值接口超时")); }, 15000);
    function finish(err, list) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.onload = s.onerror = null;
      if (s.parentNode) s.parentNode.removeChild(s);
      try { delete window.Data_netWorthTrend; } catch (e) { window.Data_netWorthTrend = null; }
      if (err) reject(err); else resolve(list);
    }
    s.onload = function () {
      const arr = window.Data_netWorthTrend;
      if (!Array.isArray(arr) || !arr.length) return finish(new Error("净值接口无数据"));
      const list = arr.map(function (r) {
        return { date: bjDayOf(new Date(Number(r.x))), nav: Number(r.y) };
      }).filter(function (r) { return isDateStr(r.date) && isFinite(r.nav) && r.nav > 0; })
        .sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
      if (!list.length) return finish(new Error("净值接口无数据"));
      fundHistCache[c] = list;
      finish(null, list);
    };
    s.onerror = function () { finish(new Error("净值接口失败")); };
    s.src = "https://fund.eastmoney.com/pingzhongdata/" + c + ".js?v=" + Date.now();
    (document.head || document.documentElement).appendChild(s);
  });
}
async function fetchFundNavOn(code, date) {
  const c = String(code).replace(/\D/g, "");
  if (c.length !== 6) throw new Error("基金代码需 6 位");
  if (!isDateStr(date)) throw new Error("日期无效");
  const list = await loadFundHistory(c);
  const cand = list.filter(function (r) { return r.date <= date; }).pop();
  if (!cand) throw new Error("该日期暂无净值");
  return { price: cand.nav, date: cand.date };
}
async function fetchFundQuote(code) {
  const c = String(code).replace(/\D/g, "");
  if (c.length !== 6) throw new Error("基金代码需 6 位");
  let info = null;
  try {
    const d = await jsonp(FUND_API.detail(c), 7000, "callback");
    if (d && d.Datas) info = d.Datas;
  } catch (e) { /* 详情失败不影响净值 */ }
  const res = await jsonp(FUND_API.nav(c), 9000, "callback");
  const rows = (res && res.Datas) || [];
  if (!rows.length) throw new Error("接口无净值");
  const sorted = rows.slice().sort(function (a, b) { return a.FSRQ < b.FSRQ ? 1 : -1; });
  const last = sorted[0];
  const unit = parseFloat(last.DWJZ);
  if (!isFinite(unit) || unit <= 0) throw new Error("净值无效");
  const isMoney = !!(info && /货币/.test(String(info.FTYPE || "")));
  /* 昨净值 = 上一条净值记录；货币基金的「净值」恒为 1，万份收益没有日涨跌概念，不参与 */
  const prevRow = sorted[1];
  const prevNav = prevRow ? parseFloat(prevRow.DWJZ) : NaN;
  const prevOk = !isMoney && isFinite(prevNav) && prevNav > 0;
  let pct = parseFloat(last.JZZZL);
  if (!isFinite(pct) && prevOk) pct = (unit - prevNav) / prevNav * 100;
  return {
    isMoney: isMoney,
    name: info && info.SHORTNAME ? String(info.SHORTNAME) : "",
    ftype: info && info.FTYPE ? String(info.FTYPE) : "",
    price: isMoney ? 1 : unit,
    moneyPer10k: isMoney ? unit : null,
    /* 货币基金只有万份收益，没有净值涨跌：把整段日序列带回去，按自然日逐天累加，
       这样关掉几天再打开也能把漏掉的每个自然日各算一次（只算接口真的给了数的天） */
    mmfSeries: isMoney ? sorted.map(function (x) {
      const v = parseFloat(x.DWJZ);
      return { date: String(x.FSRQ || ""), per10k: isFinite(v) && v >= 0 ? v : null };
    }).filter(function (x) { return isDateStr(x.date) && x.per10k != null; })
      .sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); }) : null,
    date: last.FSRQ || todayISO(),
    prevPrice: prevOk ? prevNav : null,
    /* 货币基金的「净值」恒为 1，日涨跌没有意义（0.00% 也是假精度），一律不显示 */
    pct: isMoney ? null : (isFinite(pct) ? pct : null)
  };
}

/* ============ 股票：东方财富 push2 为主，腾讯行情兜底 ============ */
function tencentQuote(digits) {
  return new Promise(function (resolve, reject) {
    const c = (/^[689]/.test(digits) ? "sh" : (/^[48]/.test(digits) ? "bj" : "sz")) + digits;
    const varName = "v_" + c;
    const s = document.createElement("script");
    let done = false;
    const timer = setTimeout(function () { finish(new Error("请求超时")); }, 6000);
    function finish(err, data) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { s.remove(); } catch (e) {}
      if (err) reject(err); else resolve(data);
    }
    s.charset = "gbk";
    s.onload = function () {
      try {
        const raw = window[varName];
        if (!raw || typeof raw !== "string") { finish(new Error("无行情数据")); return; }
        const arr = raw.split("~");
        const price = parseFloat(arr[3]);
        if (!isFinite(price) || price <= 0) { finish(new Error("暂无成交价")); return; }
        const t = String(arr[30] || "");        // 20261118092626（北京时间）
        const qd = /^\d{8}/.test(t) ? t.slice(0, 4) + "-" + t.slice(4, 6) + "-" + t.slice(6, 8) : "";
        const prevP = parseFloat(arr[4]);
        finish(null, { price: price, name: "", prevPrice: isFinite(prevP) && prevP > 0 ? prevP : null,
          pct: parseFloat(arr[32]) || null, date: qd });
      } catch (e) { finish(e); }
    };
    s.onerror = function () { finish(new Error("网络不可达")); };
    s.src = "https://qt.gtimg.cn/q=" + c + "&r=" + Date.now();
    document.head.appendChild(s);
  });
}
async function fetchStockQuote(code) {
  const sym = String(code || "").trim().toUpperCase();
  const mk = marketOf(sym);
  if (mk !== "cn") {
    /* 美股 / 港股：东方财富同一套报价接口，靠 secid 前缀区分市场。
       美股依次试纳斯达克 105、纽交所 106、美交所 107；港股 116。取不到就明确抛错，绝不写 0 */
    const list = mk === "us" ? ["105.", "106.", "107."] : ["116."];
    let lastErr = null;
    for (let i = 0; i < list.length; i++) {
      try {
        const d = await jsonp("https://push2.eastmoney.com/api/qt/stock/get?secid=" + list[i] + encodeURIComponent(sym) +
          "&fields=f43,f57,f58,f59,f60,f169,f170,f86", 7000);
        const x = d && d.data;
        if (x && Number(x.f43) > 0) {
          const dec = isFinite(x.f59) ? Number(x.f59) : 2;
          const ts = isFinite(x.f86) && Number(x.f86) > 0 ? new Date(Number(x.f86) * 1000) : null;
          return {
            price: Number(x.f43) / Math.pow(10, dec),
            name: x.f58 ? String(x.f58) : sym,
            prevPrice: isFinite(x.f60) && Number(x.f60) > 0 ? Number(x.f60) / Math.pow(10, dec) : null,
            pct: isFinite(x.f170) ? Number(x.f170) / 100 : null,
            date: ts ? bjDayOf(ts) : "",
            cur: mk === "us" ? "USD" : "HKD",
            src: "eastmoney"
          };
        }
        lastErr = new Error(x && Number(x.f43) === 0 ? "暂无成交价（可能休市）" : "无行情数据");
      } catch (e) { lastErr = e; }
    }
    throw new Error((lastErr ? lastErr.message : "行情失败") + "（" + sym + "）");
  }
  const c = String(code).replace(/\D/g, "");
  if (c.length !== 6) throw new Error("股票代码需 6 位");
  const secid = (/^[56]/.test(c) ? "1." : "0.") + c;
  let firstErr = null;
  try {
    const d = await jsonp("https://push2.eastmoney.com/api/qt/stock/get?secid=" + secid +
      "&fields=f43,f57,f58,f59,f60,f169,f170,f86", 7000);
    const x = d && d.data;
    if (x && x.f43 > 0) {
      const dec = isFinite(x.f59) ? Number(x.f59) : 2;
      const ts = isFinite(x.f86) && Number(x.f86) > 0 ? new Date(Number(x.f86) * 1000) : null;
      return {
        price: x.f43 / Math.pow(10, dec),
        name: x.f58 ? String(x.f58) : "",
        /* f60 = 昨收：日涨跌优先用它算，f170 只在拿不到昨收时兜底 */
        prevPrice: isFinite(x.f60) && Number(x.f60) > 0 ? Number(x.f60) / Math.pow(10, dec) : null,
        pct: isFinite(x.f170) ? Number(x.f170) / 100 : null,
        date: ts ? bjDayOf(ts) : "",
        src: "eastmoney"
      };
    }
    firstErr = new Error(x && x.f43 === 0 ? "暂无成交价（可能未开盘）" : "无行情数据");
  } catch (e) { firstErr = e; }
  try {
    const q = await tencentQuote(c);
    q.src = "tencent";
    return q;
  } catch (e2) {
    throw new Error((firstErr ? firstErr.message : "行情失败") + " / 兜底：" + e2.message);
  }
}

/* ============ 刷新 ============ */
const updating = {};
/* 只取数、不落地；返回待写入的字段 */
/* 黄金：上海黄金交易所的合约在东方财富是 118 市场（AU9999 等），
   6 位纯数字当 ETF 走股票那条路（如 518880 黄金 ETF） */
function goldSecidOf(code) {
  const raw = String(code == null ? "" : code).trim().toUpperCase();
  if (!raw) return "118.AU9999";
  if (/^(118|113)\./.test(raw)) return raw;
  return "118." + raw;
}
/* 金价三源兜底：
   ① 东方财富实时（上金所 AU9999 精确价，JSONP，不走 CORS）
   ② 东方财富日 K 最后收盘
   ③ 国际金价（api.gold-api.com，CORS 开放）按美元汇率折成 元/克
   全部失败就把每个源的原因都带出来，绝不静默留旧价 */
const GOLD_OZ_GRAM = 31.1034768;
async function usdCnyRate() {
  const cached = num((state.fx && state.fx.rates || {}).USD);
  if (cached > 0) return cached;
  const r = await fetch("https://api.frankfurter.dev/v1/latest?from=CNY&to=USD", { cache: "no-store" });
  if (!r.ok) throw new Error("汇率 HTTP " + r.status);
  const d = await r.json();
  const per = num(d && d.rates && d.rates.USD);
  if (!(per > 0)) throw new Error("汇率返回无效");
  const v = Math.round(1 / per * 10000) / 10000;
  state.fx = Object.assign({ at: 0, base: "CNY", rates: {} }, state.fx, {
    rates: Object.assign({}, (state.fx && state.fx.rates) || {}, { USD: v })
  });
  return v;
}
async function fetchGoldQuote(code, retried) {
  const secid = goldSecidOf(code);
  const errs = [];
  /* ① 上金所实时 */
  try {
    const d = await jsonp("https://push2.eastmoney.com/api/qt/stock/get?secid=" + encodeURIComponent(secid) +
      "&fields=f43,f57,f58,f59,f60,f169,f170,f86", 12000);
    const x = d && d.data;
    if (x && x.f43 > 0) {
      const dec = isFinite(x.f59) ? Number(x.f59) : 2;
      const ts = isFinite(x.f86) && Number(x.f86) > 0 ? new Date(Number(x.f86) * 1000) : null;
      return {
        price: x.f43 / Math.pow(10, dec),
        name: x.f58 ? String(x.f58) : "",
        prevPrice: isFinite(x.f60) && Number(x.f60) > 0 ? Number(x.f60) / Math.pow(10, dec) : null,
        pct: isFinite(x.f170) ? Number(x.f170) / 100 : null,
        date: ts ? bjDayOf(ts) : "",
        src: "上金所"
      };
    }
    errs.push("实时无数据");
  } catch (e) { errs.push("实时 " + (e && e.message ? e.message : "失败")); }
  /* ② 日 K 兜底 */
  try {
    const d2 = await jsonp("https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=" + encodeURIComponent(secid) +
      "&klt=101&fqt=0&lmt=2&end=20500101&fields1=f1,f2,f3&fields2=f51,f53", 10000);
    const kl = (d2 && d2.data && d2.data.klines) || [];
    if (kl.length) {
      const last = String(kl[kl.length - 1]).split(",");
      const prev = kl.length > 1 ? String(kl[kl.length - 2]).split(",") : null;
      const price = Number(last[1]);
      if (price > 0) {
        return { price: price, name: (d2.data && d2.data.name) || "", prevPrice: prev ? Number(prev[1]) || null : null,
          pct: null, date: last[0] || "", src: "上金所·日K" };
      }
    }
    errs.push("日K无数据");
  } catch (e2) { errs.push("日K " + (e2 && e2.message ? e2.message : "失败")); }
  /* ③ 国际金价（美元/盎司）折成 元/克 */
  try {
    const r = await fetch("https://api.gold-api.com/price/XAU", { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const d3 = await r.json();
    const usdOz = num(d3 && d3.price);
    if (!(usdOz > 0)) throw new Error("返回无效");
    const cny = await usdCnyRate();
    const price = Math.round(usdOz * cny / GOLD_OZ_GRAM * 100) / 100;
    if (!(price > 0)) throw new Error("折算后为 0");
    return { price: price, name: "国际金价", prevPrice: null, pct: null, date: todayISO(), src: "国际折算" };
  } catch (e3) { errs.push("国际 " + (e3 && e3.message ? e3.message : "失败")); }
  /* 超时/断网这类一次性失败：整条链重试一次（手机第一次请求要等 DNS/TLS） */
  if (!retried && /超时|网络|timeout|Failed to fetch|NetworkError/i.test(errs.join("|"))) {
    await new Promise(function (r) { setTimeout(r, 900); });
    return fetchGoldQuote(code, true);
  }
  throw new Error("取不到金价（" + errs.join("；") + "）");
}

/* ============ 行情缓存（stale-while-revalidate + 缓存兜底，带时间戳/过期控制） ============
   慢链路上「每次打开都等行情」最卡。这里给每只标的的成功行情做一层本地缓存：
   - 缓存新鲜（TTL 内）：直接返回，零网络等待，秒开；
   - 缓存过期或没有：走网络，成功后回填缓存；
   - 网络失败：用上次成功值兜底，并保留原时间戳，界面会如实显示「陈旧」，绝不把旧价当新价。
   手动「刷新行情」传 force=true 强制走网络；美股/港股 5 秒轮询直接走网络，不受缓存影响。 */
const Q_CACHE_KEY = "licai_quote_cache_v1";
const Q_TTL_MS = 10 * 60000;   // 10 分钟内视为新鲜，减少慢网上的重复请求
let _qCache = null;
function qCacheAll() {
  if (_qCache) return _qCache;
  try { _qCache = JSON.parse(localStorage.getItem(Q_CACHE_KEY) || "{}") || {}; }
  catch (e) { _qCache = {}; }
  return _qCache;
}
function qCacheKey(h) { return (h && h.kind || "fund") + ":" + String((h && h.code) || "").trim(); }
function qCacheGet(h) {
  const c = qCacheAll()[qCacheKey(h)];
  if (!c || !c.q || !isFinite(c.q.price) || c.q.price <= 0 || !isFinite(c.ts)) return null;
  return c;
}
function qCachePut(h, q) {
  if (!q || !isFinite(q.price) || q.price <= 0) return;
  try {
    qCacheAll()[qCacheKey(h)] = { q: q, ts: Date.now() };
    localStorage.setItem(Q_CACHE_KEY, JSON.stringify(_qCache));
  } catch (e) { /* 存储不可用就跳过缓存，不影响取数 */ }
}
async function quoteFor(h, force) {
  const cached = qCacheGet(h);
  const age = cached ? Date.now() - cached.ts : Infinity;
  if (!force && cached && age >= 0 && age < Q_TTL_MS) {
    return Object.assign({}, cached.q, { _cachedAt: cached.ts });
  }
  try {
    const q = await quoteForNetwork(h);
    qCachePut(h, q);
    return q;
  } catch (e) {
    if (cached) return Object.assign({}, cached.q, { _cachedAt: cached.ts });
    throw e;
  }
}

async function quoteForNetwork(h) {
  if (h.kind === "gold") {
    /* 6 位纯数字当 ETF（如 518880 黄金 ETF），走股票那条路；其余按上金所合约 */
    if (/^\d{6}$/.test(String(h.code || "").trim())) {
      const q = await fetchStockQuote(h.code);
      return { price: q.price, priceDate: q.date || todayISO(), name: q.name || "", prevPrice: q.prevPrice, pct: q.pct, cur: q.cur || "CNY" };
    }
    const q = await fetchGoldQuote(h.code);
    /* src 一路带到卡片上：上金所 / 上金所·日K / 国际折算 */
    return { price: q.price, priceDate: q.date || todayISO(), name: q.name || "", prevPrice: q.prevPrice, pct: q.pct, src: q.src };
  }
  if (h.kind === "fund") {
    const q = await fetchFundQuote(h.code);
    const isMoney = q.ftype ? q.isMoney : !!h.mmf;
    return {
      mmf: isMoney,
      price: isMoney ? 1 : q.price,
      priceDate: q.date,
      moneyPer10k: isMoney ? (q.moneyPer10k == null ? (q.price > 0 ? q.price : h.moneyPer10k) : q.moneyPer10k) : null,
      name: q.name || "",
      prevPrice: isMoney ? null : q.prevPrice,
      pct: q.pct,
      mmfSeries: isMoney ? q.mmfSeries : null
    };
  }
  const q = await fetchStockQuote(h.code);
  return { price: q.price, priceDate: q.date || todayISO(), name: q.name || "", prevPrice: q.prevPrice, pct: q.pct, cur: q.cur || "CNY" };
}
/* 脏数据（0、非数值、负数）一律不写，保留上一次有效值 */
function applyQuote(h, p) {
  if (!p || !isFinite(p.price) || p.price <= 0) return false;
  h.price = p.price;
  h.quoteAt = (p && p._cachedAt) || Date.now();
  if (p.cur) h.cur = p.cur;
  if (p.priceDate) h.priceDate = p.priceDate;
  if (p.mmf !== undefined) h.mmf = !!p.mmf;
  /* 国际金价折算不是上金所报价，差 1~2% 很正常：卡片上要说清楚 */
  h.quoteNote = p.src === "国际折算"
    ? "上金所取不到，用国际金价（美元/盎司）× 美元汇率 ÷ 31.1035 折算，和上金所报价差 1~2%，可点「改价」手填"
    : "";
  if (p.moneyPer10k !== undefined) h.moneyPer10k = p.moneyPer10k;
  if (!h.name && p.name) h.name = p.name;
  /* 昨净值必须和这次报价同源：拿不到就清空，别留着上一次的旧值去算日涨跌 */
  if (isFinite(p.prevPrice) && p.prevPrice > 0) {
    h.prevPrice = Number(p.prevPrice);
    h.prevDate = p.priceDate || "";
  } else {
    h.prevPrice = 0;
    h.prevDate = "";
  }
  h.pct = (p.pct == null || !isFinite(p.pct)) ? null : Number(p.pct);
  /* 货币基金：万份收益按自然日累加。只累加「晚于上次已计日期、且不晚于今天」的那几天，
     同一天刷新一百次也只加一次；接口没给某天的数就不加，绝不按月数或均值去猜 */
  if (Array.isArray(p.mmfSeries) && p.mmfSeries.length) {
    const today = todayISO();
    const last = isDateStr(h.mmfLastDate) ? h.mmfLastDate : "";
    const fresh = p.mmfSeries.filter(function (x) { return x.date > last && x.date <= today; });
    if (!last) {
      /* 第一次拿到这只货基：只记基线，不把建仓之前的历史收益算进来 */
      h.mmfLastDate = p.mmfSeries[p.mmfSeries.length - 1].date;
    } else if (fresh.length) {
      /* 收益按净值 1.0000 折成份额：份额自己长大，第二天的万份收益就按新份额算 —— 这就是复利。
         逐日滚（不是拿第一天的份额乘天数），漏几天就按接口给的每一天各算一次。
         关键：折进份额的收益要像「红利再投资」一样同步进成本和已实现（净值恒为 1，金额 = 份数），
         成本价才会保持在买入价，不会随份额增长越摊越低；累计收益口径不变（浮动盈亏挪到已实现）。 */
      let sh = Math.max(0, num(h.shares)), acc = 0;
      fresh.forEach(function (x) {
        const add = sh / 10000 * x.per10k;
        sh += add;
        acc += add;
      });
      h.shares = sh;
      h.cost = Math.max(0, num(h.cost) + acc);               // 净值 1 元：折进多少份就加多少成本
      h.realized = num(h.realized) + acc;                    // 收益已实现，累计收益不变
      h.mmfAccrued = Math.max(0, num(h.mmfAccrued) + acc);   // 仅展示：累计折进来多少份
      h.mmfLastDate = fresh[fresh.length - 1].date;
    }
  }
  h.source = "auto";
  h.failMsg = "";
  h.quoteSrc = p.src || "";
  h.priceAt = (p && p._cachedAt) || Date.now();
  return true;
}
async function refreshHolding(id, silent, force) {
  const h = state.holdings.find(x => x.id === id);
  if (!h) return false;
  if (updating[id]) return false;
  updating[id] = true;
  try {
    const p = await quoteFor(h, force);
    if (!applyQuote(h, p)) throw new Error("返回数据无效");
    updating[id] = false;
    lastRefreshAt = Date.now();
    commit();
    renderRefreshStatus();
    if (!silent) toast((h.name || h.code) + " 已更新：" + h.price.toFixed(4) + (h.priceDate ? "（" + h.priceDate + "）" : ""));
    return true;
  } catch (err) {
    h.source = "fail";
    h.failMsg = (err && err.message) ? err.message : "请求失败";
    updating[id] = false;
    save(); render();
    if (!silent) toast((h.name || h.code) + " 自动更新失败（" + h.failMsg + "），已保留上一次的值");
    return false;
  }
}
let refreshing = false;
async function refreshAll(silent, force) {
  if (refreshing) return { ok: 0, fail: 0, busy: true };
  const list = state.holdings.slice();
  if (!list.length) { if (!silent) toast("还没有持仓可更新"); return { ok: 0, fail: 0, empty: true }; }
  if (navigator.onLine === false) {
    list.forEach(function (h) { if (h.source !== "manual") { h.source = "fail"; h.failMsg = "当前离线"; } });
    save(); render(); renderRefreshStatus();
    if (!silent) toast("当前离线，无法获取行情；账目数字保持不变");
    return { ok: 0, fail: list.length, offline: true };
  }
  refreshing = true;
  const btn = document.querySelector("#btnRefreshAll");
  if (btn) { btn.textContent = "刷新中…"; btn.disabled = true; }
  /* 并发拉取：单只失败不影响其他标的 */
  const results = await Promise.all(list.map(function (h) {
    return quoteFor(h, force).then(function (p) { return { h: h, p: p }; })
      .catch(function (e) { return { h: h, err: e }; });
  }));
  let ok = 0, fail = 0;
  const errs = [];
  results.forEach(function (r) {
    if (r.err) {
      r.h.source = "fail";
      r.h.failMsg = (r.err && r.err.message) ? r.err.message : "请求失败";
      fail++;
      errs.push((r.h.name || r.h.code) + "：" + r.h.failMsg);
      return;
    }
    if (applyQuote(r.h, r.p)) ok++;
    else {
      r.h.source = "fail";
      r.h.failMsg = "返回数据无效";
      fail++;
      errs.push((r.h.name || r.h.code) + "：返回数据无效");
    }
  });
  lastRefreshAt = Date.now();
  refreshing = false;
  if (btn) { btn.textContent = "刷新行情"; btn.disabled = false; }
  save(); render(); renderRefreshStatus();
  if (!silent) {
    toast(fail ? "更新完成：成功 " + ok + " 个，失败 " + fail + " 个（已保留原值）" : "更新完成：成功 " + ok + " 个");
  }
  return { ok: ok, fail: fail, errs: errs };
}

/* ============ 投资：项目 + 逐笔分红 ============ */
/* 已回款本金合计：没有回款记录就是 0，卡片上显示「回款本金 = 本金 − 已回款」 */
function investBackSum(it) {
  return (it.repays || []).reduce(function (a, x) { return a + num(x.amount); }, 0);
}
/* 项目状态：最近一次分红（一次没分过按投放日）距今 —— 1 年内「持有中」，超 1 年未满 3 年「中风险」，超 3 年「高风险」 */
function investRisk(it) {
  const last = investLastDiv(it) || it.date || "";
  if (!isDateStr(last)) return { text: "持有中", cls: "risk-hold", days: 0 };
  const days = Math.max(0, Math.round((parseDate(todayISO()) - parseDate(last)) / 86400000));
  if (days <= 365) return { text: "持有中", cls: "risk-hold", days: days };
  if (days <= 365 * 3) return { text: "中风险", cls: "risk-mid", days: days };
  return { text: "高风险", cls: "risk-high", days: days };
}
/* 已回款本金的折人民币口径：回款按项目汇率折算，和本金同基准 */
function investBackCNY(it) {
  const base = (it && it.currency) || "CNY";
  return cash2(((it && it.repays) || []).reduce(function (a, x) {
    return a + num(x.amount) * fxRateFor(base, it && it.fxRate);
  }, 0));
}
/* 最近一次分红的日期；一次都没分过就按投资日期算 */
function investLastDiv(it) {
  const ds = (it.dividends || []).map(function (x) { return x.date; }).sort();
  return ds.length ? ds[ds.length - 1] : (it.date || "");
}
/* 追投：首笔 + 每笔追加，都是原币种金额 */
function investAddonSum(it) {
  return (it.addons || []).reduce(function (a, x) { return a + num(x.amount); }, 0);
}
function investPrincipal(it) { return num(it.amount) + investAddonSum(it); }
/* 汇率：1 单位外币 = ? 元。每笔追投/分红自己记一份，没记就回落到项目上的 */
function fxRateFor(currency, own) {
  if (!currency || currency === "CNY") return 1;
  const o = num(own);
  if (o > 0) return o;
  return num((state.fx && state.fx.rates || {})[currency]) || 1;
}
function fxRateOf(it) { return fxRateFor(it && it.currency, it && it.fxRate); }
function investAddonCNYSum(it) {
  const base = (it && it.currency) || "CNY";
  return cash2(((it && it.addons) || []).reduce(function (a, x) {
    /* 没单独记汇率就跟项目走：别拿「今天的汇率表」去算历史那笔 */
    return a + num(x.amount) * fxRateFor(x.currency || base, x.fxRate || (it && it.fxRate));
  }, 0));
}
function investPrincipalCNY(it) { return cash2(num(it.amount) * fxRateOf(it) + investAddonCNYSum(it)); }
function haveForeignInvest() {
  return live(state.investments).some(function (x) { return x.currency && x.currency !== "CNY"; });
}
function investDivCNY(it) {
  const base = (it && it.currency) || "CNY";
  return cash2(((it && it.dividends) || []).reduce(function (a, x) {
    return a + num(x.amount) * fxRateFor(x.currency || base, x.fxRate || (it && it.fxRate));
  }, 0));
}
function investROI(it) {
  const amt = investPrincipalCNY(it);
  return amt > 0 ? investDivCNY(it) / amt * 100 : 0;
}
/* 人民币汇率：1 单位外币 = ? 元。12 小时内不重复请求 */
async function fetchFxRates(force) {
  const fx = (state.fx && typeof state.fx === "object") ? state.fx : (state.fx = { at: 0, base: "CNY", rates: {} });
  const fresh = num(fx.at) > 0 && Date.now() - num(fx.at) < 12 * 3600 * 1000;
  if (!force && fresh && Object.keys(fx.rates || {}).length) return fx;
  const need = FX_CODES.filter(function (c) { return c !== "CNY"; });
  let lastErr = null;
  const out = {};
  /* 两个都免密钥：欧洲央行先给 15 种，缺的（台币/澳门元/迪拉姆/卢布）用 er-api 补 */
  const urls = [
    "https://api.frankfurter.dev/v1/latest?from=CNY&to=" + FX_ECB.join(","),
    "https://open.er-api.com/v6/latest/CNY"
  ];
  for (let i = 0; i < urls.length; i++) {
    try {
      const r = await fetch(urls[i], { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const d = await r.json();
      const rates = (d && d.rates) || null;
      if (!rates) throw new Error("返回格式不对");
      need.forEach(function (c) {
        if (out[c] > 0) return;                        /* 前一个源已经给了 */
        const per = num(rates[c]);
        if (per > 0) out[c] = Math.round(1 / per * 10000) / 10000;
      });
    } catch (e) { lastErr = e; }
  }
  if (!Object.keys(out).length) throw new Error("汇率获取失败：" + (lastErr && lastErr.message ? lastErr.message : "网络不可达"));
  state.fx = { at: Date.now(), base: "CNY", rates: out };
  save();
  return state.fx;
}
/* 图片压到长边 720、JPEG 0.72：一张 2MB 的照片变成 ~60KB，localStorage 放得下 */
function compressImage(file, maxSide, quality) {
  return new Promise(function (resolve, reject) {
    const fr = new FileReader();
    fr.onerror = function () { reject(new Error("读不到这个文件")); };
    fr.onload = function () {
      const img = new Image();
      img.onerror = function () { reject(new Error("不是有效的图片")); };
      img.onload = function () {
        const w = img.naturalWidth || img.width || 0, h = img.naturalHeight || img.height || 0;
        if (!w || !h) { reject(new Error("图片尺寸异常")); return; }
        const scale = Math.min(1, (maxSide || 720) / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
        const cv = document.createElement("canvas");
        cv.width = cw; cv.height = ch;
        const ctx = cv.getContext && cv.getContext("2d");
        if (!ctx) { resolve(String(fr.result)); return; }
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, cw, ch);
        ctx.drawImage(img, 0, 0, cw, ch);
        try { resolve(cv.toDataURL("image/jpeg", quality || 0.72)); } catch (e) { resolve(String(fr.result)); }
      };
      img.src = String(fr.result);
    };
    fr.readAsDataURL(file);
  });
}
/* 超过 365 天没分红的项目：从没分过按投资日期算 */
/* minDays：多久没分红才算「未分红」。总览统计格用默认 365 天；
   弹窗里按用户选的档位传进来（3 个月 = 90 天），不能再写死 365，否则 90~365 天的项目全被吞掉 */
const STALE_MONTHS = [3, 6, 12, 24, 36];
function staleMonths() {
  const m = num(uiFold && uiFold.staleM);
  return STALE_MONTHS.indexOf(m) >= 0 ? m : 12;
}
function staleMonthText(m) { m = m || staleMonths(); return m % 12 === 0 ? (m / 12) + " 年" : m + " 个月"; }
function investStaleList(minDays) {
  const k = num(minDays) > 0 ? num(minDays) : 365;
  return memoOf("agg", "stale:" + k, function () { return investStaleListRaw(k); });
}
function investStaleListRaw(minDays) {
  const today = todayISO();
  const need = num(minDays) > 0 ? num(minDays) : 365;
  return live(state.investments).map(function (it) {
    const last = investLastDiv(it);
    return { it: it, last: last, days: last ? daysBetween(last, today) : 0 };
  }).filter(function (x) { return x.days >= need; }).sort(function (a, b) { return b.days - a.days; });
}
function investmentTotals() { return memoOf("agg", "invtot", investmentTotalsRaw); }
function investmentTotalsRaw() {
  const list = live(state.investments);
  /* 合计统一折成人民币：外币项目按各自记下的汇率折算，人民币项目汇率恒为 1 */
  const amount = list.reduce(function (a, x) { return a + investPrincipalCNY(x); }, 0);
  const div = list.reduce(function (a, x) { return a + investDivCNY(x); }, 0);
  return {
    count: list.length,
    amount: amount,
    div: div,
    roi: amount > 0 ? div / amount * 100 : 0,
    stale: investStaleList(num(uiFold.staleM) > 0 ? num(uiFold.staleM) * 30 : 365).length
  };
}
/* 三类记录共用一套照片逻辑：kind = invest | borrow | collect */
function photoStore(kind) {
  return kind === "borrow" ? state.borrowings
    : (kind === "collect" ? state.collections : (kind === "loan" ? state.loans : state.investments));
}
function findPhotoRec(kind, id) {
  const arr = photoStore(kind) || [];
  for (let i = 0; i < arr.length; i++) if (arr[i] && arr[i].id === id) return arr[i];
  /* 兜底：类型传错（老卡片没带 data-kind）也要能找到，别把「项目不在了」当结果 */
  const all = [state.investments, state.loans, state.borrowings, state.collections];
  for (let k = 0; k < all.length; k++) {
    const a = Array.isArray(all[k]) ? all[k] : [];
    for (let i = 0; i < a.length; i++) if (a[i] && a[i].id === id && Array.isArray(a[i].photos)) return a[i];
  }
  return null;
}
function recTitle(kind, r) {
  return kind === "borrow" ? (r.name || "借入款项")
    : (kind === "collect" ? (r.project || "项目款项") : (r.borrower || r.project || "未命名记录"));
}
function findInvest(id) {
  return (state.investments || []).filter(function (x) { return x.id === id; })[0] || null;
}
function fxOptions(sel) {
  const cur = FX_CODES.indexOf(sel) >= 0 ? sel : "CNY";
  return FX_CODES.map(function (c) {
    return '<option value="' + c + '"' + (c === cur ? " selected" : "") + ">" + FX_LABEL[c] + "（" + c + "）</option>";
  }).join("");
}
/* 币种换了就把已知汇率填进去，人民币锁成 1（三处表单共用） */
function bindFxFields(ov) {
  const sel = ov.querySelector('select[name="currency"]'), rateEl = ov.querySelector('input[name="fxRate"]');
  const preview = ov.querySelector(".fx-preview"), fetchBtn = ov.querySelector("[data-fxfetch]");
  if (!sel || !rateEl) return;
  const say = function () {
    if (!preview) return;
    const c = sel.value;
    if (c === "CNY") { preview.textContent = "人民币不用折算。"; return; }
    const r = num(rateEl.value);
    preview.textContent = r > 0
      ? "按 1 " + c + " = " + r.toFixed(4) + " 元折算（可手改）。"
      : "先点「取最新」或手填 1 " + c + " 等于多少元。";
  };
  /* reset=true 只在「换币种」时用：把该币种的缓存汇率填进去；
     用户手改过的值（touched）不覆盖，编辑老记录也不覆盖 */
  const paint = function (reset) {
    const c = sel.value;
    if (c === "CNY") { rateEl.value = "1"; rateEl.disabled = true; say(); return; }
    rateEl.disabled = false;
    const r = num((state.fx && state.fx.rates || {})[c]);
    if (reset && r > 0 && !rateEl.dataset.touched) rateEl.value = r.toFixed(4);
    say();
  };
  sel.addEventListener("change", function () { delete rateEl.dataset.touched; paint(true); });
  rateEl.addEventListener("input", function () { rateEl.dataset.touched = "1"; say(); });
  if (fetchBtn) fetchBtn.addEventListener("click", async function () {
    fetchBtn.disabled = true;
    const old = fetchBtn.textContent;
    fetchBtn.textContent = "取…";
    try {
      const fx = await fetchFxRates(true);
      const c = sel.value;
      if (c === "CNY") { toast("人民币不用汇率"); return; }
      const r = num(fx.rates[c]);
      if (!(r > 0)) { toast("这个源没有 " + c + " 的牌价，请手填"); return; }
      rateEl.value = r.toFixed(4);
      delete rateEl.dataset.touched;
      say();
      toast("已填入 1 " + c + " = " + r.toFixed(4) + " 元");
    } catch (e) {
      toast(e && e.message ? e.message : "取汇率失败，可以手填");
    } finally {
      fetchBtn.disabled = false;
      fetchBtn.textContent = old;
    }
  });
  paint(false);
}
function openInvestmentForm(id) {
  const it = id ? findInvest(id) : null;
  const cur = it && FX_CODES.indexOf(it.currency) >= 0 ? it.currency : "CNY";
  const rate = it ? fxRateOf(it) : 1;
  const body =
    field("项目名称", '<input name="project" placeholder="如 朋友店铺入股" value="' + esc(it ? it.project : "") + '">') +
    field("扣款银行卡", '<select name="cashAccount">' + cashAccountOptions(it ? it.cashAccount : "", true) + "</select>") +
    '<div class="field-row">' +
      field("投资日期", '<input name="date" type="date" value="' + (it ? it.date : todayISO()) + '">') +
      field("投资金额", '<input name="amount" type="text" inputmode="decimal" value="' + (it ? it.amount : "") + '">') +
    "</div>" +
    field("币种", '<select name="currency">' + fxOptions(cur) + "</select>") +
    field("人民币汇率（1 外币 = ? 元）", '<div class="field-row" style="gap:8px"><input name="fxRate" type="text" inputmode="decimal" value="' +
      (cur === "CNY" ? "1" : rate.toFixed(4)) + '"' + (cur === "CNY" ? ' disabled' : "") + '>' +
      '<button type="button" class="btn small" data-fxfetch="1" style="flex:none;white-space:nowrap">取最新</button></div>') +
    '<div class="field-row">' +
      field("联系人姓名", '<input name="contact" placeholder="选填" value="' + esc(it ? it.contact : "") + '">') +
      field("联系电话", '<input name="phone" type="text" inputmode="tel" placeholder="选填" value="' + esc(it ? it.phone : "") + '">') +
    "</div>" +
    field("备注", '<input name="note" placeholder="选填" value="' + esc(it ? it.note : "") + '">') +
    '<p class="hint fx-preview">' + (cur === "CNY" ? "人民币项目不折算。" :
      "按 1 " + cur + " = " + rate.toFixed(4) + " 元折算；汇率来自欧洲央行公开数据，12 小时内不重复请求，取不到就用手填的。") + "</p>" +
    '<p class="err" hidden></p>' +
    '<p class="hint">这里只记投资本身；分红、追投、照片都在列表里点对应按钮逐笔加。</p>';
  const ov = Sheet.open((it ? "编辑投资" : "新增投资") + " · v" + APP_VERSION, body, function (v) {
    const amount = num(v.amount);
    if (!isFinite(amount) || amount <= 0) { toast("投资金额需大于 0"); return false; }
    const c = FX_CODES.indexOf(v.currency) >= 0 ? v.currency : "CNY";
    const r = c === "CNY" ? 1 : num(v.fxRate);
    if (c !== "CNY" && !(r > 0)) { toast("请填汇率，或点「取最新」"); return false; }
    const date = v.date || todayISO();
    const rec = {
      project: v.project.trim(), date: date, amount: amount,
      currency: c, fxRate: r,
      contact: v.contact.trim(), phone: v.phone.trim(), note: v.note.trim(), updatedAt: Date.now()
    };
    const acct = asStr(v.cashAccount);
    const cny = num(rec.amount) * (rec.currency === "CNY" || !rec.currency ? 1 : fxRateFor(rec.currency, rec.fxRate));
    const oldCny = it ? num(it.amount) * (it.currency && it.currency !== "CNY" ? fxRateFor(it.currency, it.fxRate) : 1) : 0;
    rec.cashAccount = acct;
    if (it) Object.assign(it, rec);
    else state.investments.push(Object.assign({ id: uid(), dividends: [], addons: [], photos: [] }, rec));
    const cur = it || state.investments[state.investments.length - 1];
    /* 投出去的本金从卡里出：差额进账户，并留一条锁定流水 */
    if (Math.abs(cny - oldCny) > 0.004) {
      cashDelta(-(cny - oldCny), acct);
      logCashFlow("invest", -(cny - oldCny), acct, rec.date, "投资 · " + (rec.project || "未命名"), cur.id);
    }
    commit();
    toast(it ? "已保存" : "已添加");
    return true;
  }, it ? "保存" : "添加");
  /* 币种/汇率联动统一在 bindFxFields 里（三处表单共用一份） */
  bindFxFields(ov);
}
/* 追投：已经投过的项目再加一笔本金 */
function openAddonForm(invId, addonId) {
  const it = findInvest(invId);
  if (!it) { toast("这个项目已经不在了"); return; }
  const one = addonId ? (it.addons || []).filter(function (x) { return x.id === addonId; })[0] : null;
  const rows = (it.addons || []).slice().sort(function (a, b) { return a.date < b.date ? -1 : 1; });
  const body =
    field("本金（折人民币）", '<div class="static">' + money(investPrincipalCNY(it)) + "（首笔 " + money(num(it.amount) * fxRateOf(it)) +
      " + 追投 " + money(investAddonCNYSum(it)) + "）</div>") +
    (rows.length ? '<div class="dl-list">' + rows.map(function (x) {
      const c = x.currency || it.currency || "CNY";
      return '<div class="dl-row"><div class="dl-main"><b>追投 ' + (c !== "CNY" ? c + " " : "¥") + money(x.amount, 2).replace("¥", "") + "</b><small>" +
        esc(x.date) + (c !== "CNY" ? " · 折合 " + money(num(x.amount) * fxRateFor(c, x.fxRate)) : "") +
        (x.note ? " · " + esc(x.note) : "") + "</small></div>" +
        '<button type="button" class="mini" data-addon="edit:' + esc(x.id) + '" data-id="' + esc(it.id) + '">改</button>' +
        '<button type="button" class="mini danger" data-addon="del:' + esc(x.id) + '" data-id="' + esc(it.id) + '">删</button></div>';
    }).join("") + "</div>" : "") +
    field("扣款银行卡", '<select name="cashAccount">' + cashAccountOptions(one ? one.cashAccount : "", true) + "</select>") +
    '<div class="field-row" style="margin-top:12px">' +
      field("追投金额", '<input name="amount" type="text" inputmode="decimal" placeholder="0" value="' + (one ? one.amount : "") + '">') +
      field("追投日期", '<input name="date" type="date" value="' + (one ? one.date : todayISO()) + '">') +
    "</div>" +
    field("币种", '<select name="currency">' + fxOptions((one && one.currency) || it.currency || "CNY") + "</select>") +
    field("人民币汇率（1 外币 = ? 元）", '<div class="field-row" style="gap:8px"><input name="fxRate" type="text" inputmode="decimal" value="' +
      fxRateFor((one && one.currency) || it.currency || "CNY", one ? one.fxRate : it.fxRate).toFixed(4) + '">' +
      '<button type="button" class="btn small" data-fxfetch="1" style="flex:none;white-space:nowrap">取最新</button></div>') +
    field("备注", '<input name="note" maxlength="30" placeholder="选填，如 第二次追加" value="' + esc(one ? one.note : "") + '">') +
    '<p class="hint fx-preview"></p>' +
    '<p class="hint">追投只加本金，不算分红；回报率 = 累计分红 ÷（首笔 + 所有追投，全部折成人民币）。</p>' +
    '<p class="err" hidden></p>';
  const ovA = Sheet.open((one ? "编辑追投" : "追投") + " · " + esc(it.project || "未命名项目"), body, function (v) {
    const amt = num(v.amount);
    if (!(amt > 0)) { toast("追投金额需大于 0"); return false; }
    const acur = FX_CODES.indexOf(v.currency) >= 0 ? v.currency : "CNY";
    const arate = acur === "CNY" ? 1 : num(v.fxRate);
    if (acur !== "CNY" && !(arate > 0)) { toast("请填汇率"); return false; }
    const date = isDateStr(v.date) ? v.date : todayISO();
    if (!Array.isArray(it.addons)) it.addons = [];
    const acct = asStr(v.cashAccount);
    const cny = cash2(amt) * (acur === "CNY" ? 1 : arate);
    const oldCny = one ? num(one.amount) * (one.currency && one.currency !== "CNY" ? fxRateFor(one.currency, one.fxRate) : 1) : 0;
    const rec = { amount: cash2(amt), currency: acur, fxRate: arate, date: date, note: String(v.note || "").trim(), cashAccount: acct };
    if (one) Object.assign(one, rec);
    else it.addons.push(Object.assign({ id: uid() }, rec));
    /* 追投的钱从卡里出：差额进账户，并留一条锁定流水 */
    const diff = cny - oldCny;
    if (Math.abs(diff) > 0.004) {
      cashDelta(-diff, acct);
      logCashFlow("invest", -diff, acct, date, "投资追投 · " + (it.project || "未命名"), it.id);
    }
    it.updatedAt = Date.now();
    commit();
    toast(one ? "追投已更新" : "已记追投");
    setTimeout(function () { openAddonForm(it.id); }, 300);
    return true;
  }, one ? "保存" : "记一笔追投");
  bindFxFields(ovA);
  /* 编辑态给个明显标记：金额框自动聚焦并全选，一眼看出改的是哪一笔 */
  if (one) {
    const amtEl = ovA.querySelector('input[name="amount"]');
    if (amtEl) { try { amtEl.focus(); amtEl.select(); } catch (e) { /* 桌面端才有 */ } }
  }
}
/* 照片：每笔投资可传多张，压缩后存在本地 */
function openPhotoSheet(invId, kind) {
  kind = kind || "invest";
  const it = findPhotoRec(kind, invId);
  if (!it) { toast("这个项目已经不在了"); return; }
  const photos = it.photos || [];
  const body =
    '<p class="hint" style="margin-bottom:10px">每张照片会压到长边 720、JPEG 0.72（约 60KB），最多 ' + PHOTO_MAX +
    " 张（共 " + photos.length + " 张）。照片只存在这台设备上，导出 JSON 会一起带走。</p>" +
    (photos.length ? '<div class="photo-grid">' + photos.map(function (ph, i) {
      return '<div class="photo-cell" role="button" tabindex="0" data-photo="view:' + esc(ph.id) + '" data-id="' + esc(it.id) + '" data-kind="' + esc(kind) + '">' +
        '<img src="' + esc(ph.data) + '" alt="' + esc(ph.name || ("投资照片 " + (i + 1))) + '">' +
        '<span class="photo-idx">' + (i + 1) + '</span>' +
        '<button type="button" class="photo-btn" data-photo="down:' + esc(ph.id) + '" data-id="' + esc(it.id) + '" data-kind="' + esc(kind) +
        '" aria-label="保存这张照片">⤓</button>' +
        '<button type="button" class="photo-del" data-photo="del:' + esc(ph.id) + '" data-id="' + esc(it.id) + '" data-kind="' + esc(kind) +
        '" aria-label="删除这张照片">×</button></div>';
    }).join("") + "</div>" +
      '<div class="photo-tools"><button type="button" class="btn small" data-photo="downall" data-id="' + esc(it.id) + '" data-kind="' + esc(kind) +
      '">全部保存</button><span class="hint">点图可放大查看</span></div>'
      : '<div class="empty" style="padding:14px"><b>还没有照片</b>点下面选图，可以一次选多张</div>') +
    '<p class="hint" style="margin-top:10px">手机上点「⤓」会弹系统分享面板，选「<b>存储图像</b>」才会进相册（网页没有直接写相册的权限）；' +
    "桌面上会弹「另存为」，自己选保存位置。</p>" +
    (photos.length >= PHOTO_MAX ? '<p class="err">已经到 ' + PHOTO_MAX + " 张上限，删掉几张再加</p>" :
      '<label class="btn small" style="display:block;text-align:center;margin-top:12px">＋ 选择照片' +
      '<input type="file" id="invPhotoInput" accept="image/*" multiple hidden></label>') +
    '<p class="err" id="photoErr" hidden></p>';
  const ov = Sheet.open("照片 · " + esc(recTitle(kind, it)), body, function () { return true; }, "关闭");
  const input = ov.querySelector("#invPhotoInput");
  if (input) input.addEventListener("change", async function () {
    const files = Array.prototype.slice.call(input.files || []);
    if (!files.length) return;
    const errEl = ov.querySelector("#photoErr");
    let added = 0, failed = 0;
    if (!Array.isArray(it.photos)) it.photos = [];
    for (let i = 0; i < files.length; i++) {
      if (it.photos.length >= PHOTO_MAX) break;
      try {
        const data = await compressImage(files[i], 720, 0.72);
        it.photos.push({ id: uid(), data: data, name: String(files[i].name || "").slice(0, 40), at: Date.now() });
        added++;
      } catch (e) { failed++; }
    }
    it.updatedAt = Date.now();
    try {
      commit();
    } catch (e) {
      if (errEl) { errEl.hidden = false; errEl.textContent = "本地存储放不下了，先删几张再加"; }
      return;
    }
    toast("已添加 " + added + " 张" + (failed ? "，失败 " + failed + " 张" : ""));
    setTimeout(function () { openPhotoSheet(it.id); }, 300);
  });
}
/* 点图放大：整屏看，带下载和关闭 */
function openPhotoView(invId, photoId, kind) {
  kind = kind || "invest";
  const it = findPhotoRec(kind, invId);
  const list = it ? (it.photos || []) : [];
  const idx = list.map(function (x) { return x.id; }).indexOf(photoId);
  const ph = idx >= 0 ? list[idx] : null;
  if (!ph) { toast("这张照片不在了"); return; }
  const multi = list.length > 1;
  const body =
    '<div class="photo-stage">' +
      '<img class="photo-big" src="' + esc(ph.data) + '" alt="' + esc(ph.name || "投资照片") + '">' +
      (multi ? '<button type="button" class="photo-nav prev" data-photo="prev" data-cur="' + esc(ph.id) +
        '" data-id="' + esc(it.id) + '" aria-label="上一张">‹</button>' +
        '<button type="button" class="photo-nav next" data-photo="next" data-cur="' + esc(ph.id) +
        '" data-id="' + esc(it.id) + '" aria-label="下一张">›</button>' : "") +
    "</div>" +
    '<div class="photo-tools" style="justify-content:space-between">' +
      '<span class="hint">' + esc(it.project || "") + " · 第 " + (idx + 1) + " / " + list.length + " 张" +
        (multi ? " · 可左右滑动" : "") + " · 长按图片可「存储到照片」</span>" +
      '<button type="button" class="btn small" data-photo="down:' + esc(ph.id) + '" data-id="' + esc(it.id) + '" data-kind="' + esc(kind) + '">保存到相册</button>' +
    "</div>";
  /* 取消 / 叉 / 点遮罩 → 只回照片列表，不退回主界面 */
  const ov = Sheet.open("查看照片", body, function () { return true; }, "关闭", function () { openPhotoSheet(invId, kind); });
  const stage = ov.querySelector(".photo-stage");
  const step = function (d) {
    const n = (idx + d + list.length) % list.length;
    openPhotoView(invId, list[n].id, kind);
  };
  if (stage) {
    let sx = 0, sy = 0, moved = false;
    stage.addEventListener("touchstart", function (e) {
      if (!e.touches || !e.touches.length) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; moved = false;
    }, { passive: true });
    stage.addEventListener("touchmove", function (e) {
      if (!e.touches || !e.touches.length) return;
      if (Math.abs(e.touches[0].clientX - sx) > 12) moved = true;
    }, { passive: true });
    stage.addEventListener("touchend", function (e) {
      if (!multi || !e.changedTouches || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
      if (Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) * 1.4) step(dx < 0 ? 1 : -1);
      else if (!moved) { /* 点一下什么都不做：别把轻点当成翻页 */ }
    }, { passive: true });
    stage.addEventListener("keydown", function (e) {
      if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    });
    try { stage.setAttribute("tabindex", "0"); stage.focus(); } catch (e) { /* 老浏览器 */ }
  }
}
/* 下载：dataURL 直接存成文件；iOS Safari 会走「存储到文件/照片」 */
/* iOS / iPadOS：data: 链接上的 download 属性是「静默无效」——
   点了既不报错也不落盘，所以不能让用户以为存进去了，必须给长按路径 */
function isIOSLike() {
  const ua = String((navigator && navigator.userAgent) || "");
  if (/iP(hone|ad|od)/.test(ua)) return true;
  return !!(navigator && navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
/* dataURL → Blob（同步，别让 user activation 过期，否则「另存为」弹不出来） */
function dataUrlToBlob(u) {
  const t = String(u || "");
  const i = t.indexOf(",");
  if (i < 0) return null;
  const head = t.slice(0, i), body = t.slice(i + 1);
  const mime = (head.match(/data:([^;]+)/) || [])[1] || "image/jpeg";
  try {
    if (/;base64/i.test(head)) {
      const bin = atob(body), arr = new Uint8Array(bin.length);
      for (let k = 0; k < bin.length; k++) arr[k] = bin.charCodeAt(k);
      return new Blob([arr], { type: mime });
    }
    return new Blob([decodeURIComponent(body)], { type: mime });
  } catch (e) { return null; }
}
/* 能选路径就弹系统「另存为」，选不了（iOS Safari）就走下载 */
async function downloadPhoto(invId, photoId, kind) {
  kind = kind || "invest";
  const it = findPhotoRec(kind, invId);
  const list = it ? (it.photos || []) : [];
  const idx = list.map(function (x) { return x.id; }).indexOf(photoId);
  const ph = idx >= 0 ? list[idx] : null;
  if (!ph) { toast("这张照片不在了"); return false; }
  const name = (String(it.project || "投资").replace(/[\\/:*?"<>|]/g, "") || "投资") + "-" + (idx + 1) + ".jpg";
  const blob = dataUrlToBlob(ph.data);
  const why = [];        /* 每一层为什么没成，最后一起告诉用户，绝不静默 */
  /* ① 手机（iOS Safari / PWA）：网页写不进系统相册，只能调系统分享面板，
        用户在面板里选「存储图像」才会进相册。canShare 先问一句，免得白弹。 */
  if (blob && typeof File === "function" && navigator.canShare) {
    try {
      const file = new File([blob], name, { type: blob.type || "image/jpeg" });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        toast("已打开分享面板：选「存储图像」才会进相册");
        return true;
      }
      why.push("浏览器不支持分享图片");
    } catch (e) {
      /* 用户自己关掉分享面板 = 取消，别接着去下载 */
      if (e && e.name === "AbortError") { toast("已取消，没有保存"); return false; }
      why.push("分享面板打不开（" + ((e && (e.name || e.message)) || "被系统拒绝") + "）");
    }
  } else {
    why.push("没有分享能力");
  }
  /* ② 桌面：弹系统「另存为」，自己选目录和文件名 */
  if (blob && typeof window.showSaveFilePicker === "function") {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: name,
        types: [{ description: "JPEG 图片", accept: { "image/jpeg": [".jpg", ".jpeg"] } }]
      });
      const w = await handle.createWritable();
      await w.write(blob);
      await w.close();
      toast("已保存到 " + (handle.name || name));
      return true;
    } catch (e) {
      /* AbortError = 用户自己取消，别当成失败去走下载 */
      if (e && e.name === "AbortError") { toast("已取消，没有保存"); return false; }
      why.push("另存为失败（" + ((e && (e.name || e.message)) || "无权限") + "）");
    }
  }
  /* ③ iOS：a[download] 对 data: 是静默无效，点了什么都不会发生 ——
        所以既不假装成功，也不偷偷点一下，直接把大图打开让你长按保存。 */
  if (isIOSLike()) {
    openPhotoView(invId, photoId);
    toast("这个浏览器不能直接存文件（" + why.join("；") + "）：请长按图片选「存储图像」");
    return false;
  }
  try {
    const a = document.createElement("a");
    a.href = ph.data;
    a.download = name;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast("已开始下载 " + name + "（在浏览器下载列表里）");
    return true;
  } catch (e) {
    toast("下载没有启动（" + ((e && e.message) || "浏览器不支持") + "）：请长按图片选「存储照片」");
    return false;
  }
}
async function downloadAllPhotos(invId, kind) {
  kind = kind || "invest";
  const it = findPhotoRec(kind, invId);
  const list = it ? (it.photos || []) : [];
  if (!list.length) { toast("还没有照片"); return; }
  const base = String(it.project || "投资").replace(/[\\/:*?"<>|]/g, "") || "投资";
  const whyAll = [];
  /* 手机：一次把全部照片丢进分享面板，全选「存储图像」就都进相册了 */
  if (typeof File === "function" && navigator.canShare && list.every(function (x) { return !!dataUrlToBlob(x.data); })) {
    try {
      const files = list.map(function (ph, i) {
        const b = dataUrlToBlob(ph.data);
        return new File([b], base + "-" + (i + 1) + ".jpg", { type: b.type || "image/jpeg" });
      });
      if (navigator.canShare({ files: files })) {
        await navigator.share({ files: files, title: base });
        toast("已打开分享面板，全选后点「存储图像」");
        return true;
      }
      whyAll.push("浏览器不支持一次分享多张");
    } catch (e) {
      if (e && e.name === "AbortError") { toast("已取消，没有保存"); return false; }
      whyAll.push("分享面板打不开（" + ((e && (e.name || e.message)) || "被系统拒绝") + "）");
    }
  } else {
    whyAll.push("没有分享能力");
  }
  if (isIOSLike()) {
    openPhotoView(invId, list[0].id);
    toast("不能批量存文件（" + whyAll.join("；") + "）：请点开大图后长按选「存储图像」");
    return false;
  }
  /* 桌面 / 不支持分享：逐个触发，浏览器可能只放行第一个 */
  list.forEach(function (ph, i) { setTimeout(function () { downloadPhoto(invId, ph.id, kind); }, i * 400); });
  toast("开始下载 " + list.length + " 张" + (list.length > 1 ? "（若只存下一张，可逐张点 ⤓）" : ""));
  return true;
}
function deleteInvestPhoto(invId, photoId, kind) {
  kind = kind || "invest";
  const it = findPhotoRec(kind, invId);
  if (!it) return;
  it.photos = (it.photos || []).filter(function (x) { return x.id !== photoId; });
  it.updatedAt = Date.now();
  commit();
  toast("已删除照片");
  setTimeout(function () { openPhotoSheet(it.id); }, 300);
}
/* 总览和存款页共用一张汇总表：projects / amount / div / roi / stale */
function openInvestSummary(kind) {
  const all = live(state.investments).slice().sort(function (a, b) {
    return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0);
  });
  if (!all.length) { toast("还没有投资记录"); return; }
  const t = investmentTotals();
  const K = ["projects", "amount", "div", "roi", "stale"].indexOf(kind) >= 0 ? kind : "projects";
  const TITLE = { projects: "项目", amount: "投资本金", div: "累计分红", roi: "投资回报率", stale: "未分红项目" };
  const SUB = {
    projects: function (it) { return esc(it.date) + (it.contact ? " · " + esc(it.contact) : ""); },
    amount: function (it) { return "投于 " + esc(it.date) + (it.contact ? " · " + esc(it.contact) : ""); },
    div: function (it) {
      const n = (it.dividends || []).length;
      return n ? n + " 笔 · 最近 " + esc(investLastDiv(it)) : "还没有分红";
    },
    roi: function (it) {
      return "分红 " + money(investDivCNY(it)) + " ÷ 本金 " + money(investPrincipalCNY(it)) +
        (it.currency && it.currency !== "CNY" ? "（" + it.currency + " 按 " + fxRateOf(it).toFixed(4) + " 折算）" : "");
    },
    stale: function (it) { return "上次分红 " + esc(investLastDiv(it)) + " · 已经 " + daysBetween(investLastDiv(it), todayISO()) + " 天"; }
  };
  const VAL = {
    projects: function (it) { return money(investPrincipalCNY(it)); },
    amount: function (it) { return money(investPrincipalCNY(it)); },
    div: function (it) { return money(investDivCNY(it)); },
    roi: function (it) { return investROI(it).toFixed(2) + "%"; },
    stale: function (it) { return daysBetween(investLastDiv(it), todayISO()) + " 天"; }
  };
  /* 未分红项目：可以按「最近 N 年 / N 个月」筛，默认 1 年 */
  const SM = STALE_MONTHS;
  const sm = staleMonths();
  const staleBar = K === "stale"
    ? '<div class="seg" style="margin-bottom:10px">' + SM.map(function (m) {
        return '<button type="button" class="mini' + (m === sm ? " on" : "") + '" data-stalem="' + m + '">' +
          (m % 12 === 0 ? (m / 12) + " 年" : m + " 个月") + "</button>";
      }).join("") + "</div>"
    : "";
  const list = K === "stale" ? investStaleList(sm * 30).map(function (x) { return x.it; }) : all;
  const sum = {
    projects: t.count + " 个",
    amount: money(t.amount),
    div: money(t.div),
    roi: t.roi.toFixed(2) + "%",
    stale: list.length + " 个"
  }[K];
  const body = staleBar +
    '<div class="stats" style="margin-bottom:12px">' +
      statRow("合计", sum) +
      statRow("笔数", list.length + " 笔") +
    "</div>" +
    (list.length
      ? '<div class="dl-list">' + list.map(function (it) {
          return '<div class="dl-row" data-goto="deposits" data-goto-id="' + esc(it.id) + '" role="button" tabindex="0">' +
            '<div class="dl-main"><b>' + esc(it.project || "未命名项目") + '</b><small class="expandable">' + SUB[K](it) + "</small></div>" +
            '<b class="num' + (K === "roi" && investROI(it) > 0 ? " up" : "") + '">' + VAL[K](it) + "</b></div>";
        }).join("") + "</div>"
      : '<div class="empty"><b>这段时间没分红的项目：0 个</b>收到一次分红这里就会清空</div>') +
    '<p class="hint" style="margin-top:10px">' + (K === "roi"
      ? "回报率 = 累计分红 ÷ 投资本金；只算已经收到的分红，本金本身不算收益。"
      : (K === "stale"
        ? "「未分红」按最近一次分红日期算，一次都没分过的按投资日期算；上面可以选「多久没分红」。"
        : "点某一行跳到存款页「投资」里的那个项目。")) + "</p>";
  const selText = K === "stale" ? " · 最近 " + (sm % 12 === 0 ? (sm / 12) + " 年" : sm + " 个月") : "";
  Sheet.open(TITLE[K] + selText + " · v" + APP_VERSION, body, function () {
    if (K === "stale") renderOverview();
    return true;
  }, "关闭");
}
/* 账户代码 → 中文名（弹窗里显示用） */
function acctName(a) {
  const k = String(a || "");
  if (!k) return "自动（现金→银行卡→微信→支付宝）";
  if (k.indexOf("bank:") === 0) {
    const c = (state.bankCards || []).filter(function (x) { return x.id === k.slice(5); })[0];
    return c ? c.name : "银行卡";
  }
  return ({ cash: "现金", wechat: "微信", alipay: "支付宝", bank: "银行卡" })[k] || k;
}
function openInvestRepayForm(invId, rid) {
  const it = findInvest(invId);
  if (!it) { toast("这条投资已经不在了"); return; }
  const rec = (it.repays || []).filter(function (x) { return x.id === rid; })[0] || null;
  const back = investBackSum(it), left = Math.max(0, investPrincipal(it) - back);
  const body =
    field("回款本金（元）", '<input type="text" inputmode="decimal" name="amount" placeholder="' + (rec ? "" : "还剩 " + numText(left)) + '" value="' + (rec ? numText(rec.amount) : "") + '">') +
    field("回款日期", '<input type="date" name="date" value="' + (rec ? esc(rec.date) : todayISO()) + '">') +
    field("入账账户", '<select name="account">' + cashAccountOptions(rec ? rec.cashAccount : (it.cashAccount || ""), false) + "</select>") +
    field("备注", '<input type="text" name="note" placeholder="可留空" value="' + (rec ? esc(rec.note || "") : "") + '">') +
    '<p class="hint">回款会记进所选账户，并在「现金 → 收支记录」里生成一条自动流水（不能在那里删，要回这里改或删）。</p>';
  Sheet.open("回款本金 · v" + APP_VERSION, body, function (v) {
    const a = numText(v.amount);
    if (!a.ok || !(a.value > 0)) { toast("请填回款金额"); return false; }
    if (!isDateStr(v.date)) { toast("请选回款日期"); return false; }
    const acct = String(v.account || "");
    const id = rec ? rec.id : uid();
    /* 先冲回上一次的流水，再按新金额重新入账，避免改完重复计 */
    removeCashFlows("investRepay", id, "");
    const item = { id: id, amount: Math.round(a.value * 100) / 100, date: v.date, note: String(v.note || ""), cashAccount: acct };
    if (rec) it.repays = (it.repays || []).map(function (x) { return x.id === id ? item : x; });
    else it.repays = (it.repays || []).concat([item]);
    it.updatedAt = Date.now();
    cashDelta(item.amount, acct);
    logCashFlow("investRepay", item.amount, acct, item.date, "投资回款 · " + (it.project || "未命名项目"), id);
    commit(); render();
    toast((rec ? "已改回款 " : "已记回款 ") + money(item.amount));
    return true;
  }, "保存");
}
function openInvestRepayList(invId) {
  const it = findInvest(invId);
  if (!it) { toast("这条投资已经不在了"); return; }
  const rows = (it.repays || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });
  const body = rows.length
    ? '<div class="dl-list">' + rows.map(function (r) {
      return '<div class="dl-row"><div class="dl-main"><b>' + moneyFull(r.amount) + '</b><small>' + esc(r.date) +
        " · " + esc(acctName(r.cashAccount)) + (r.note ? " · " + esc(r.note) : "") + "</small></div>" +
        '<button type="button" class="mini" data-repay="' + esc(it.id) + '" data-rid="' + esc(r.id) + '">改</button>' +
        '<button type="button" class="mini danger" data-repaydel="' + esc(it.id) + '" data-rid="' + esc(r.id) + '">删</button></div>';
    }).join("") + "</div>"
    : '<div class="empty"><b>还没有回款记录</b>点下面按钮记第一笔</div>';
  Sheet.open("回款记录 · v" + APP_VERSION, body +
    '<div style="margin-top:12px"><button type="button" class="btn small" data-repay="' + esc(it.id) + '">＋ 记一笔回款</button></div>',
    function () { return true; }, "关闭");
}
function openInvestBacked() {
  const rows = live(state.investments).map(function (it) {
    return { it: it, p: investPrincipal(it), b: investBackSum(it), left: Math.max(0, investPrincipal(it) - investBackSum(it)) };
  }).filter(function (x) { return x.b > 0.004; });
  const sum = rows.reduce(function (a, x) { return a + x.b; }, 0);
  const head = '<div class="stats">' +
    statRow("已回本金", moneyFull(sum), "up") +
    statRow("投资本金", moneyFull(rows.reduce(function (a, x) { return a + x.p; }, 0))) +
    "</div>";
  const body = head + (rows.length
    ? '<div class="dl-list">' + rows.map(function (x) {
      return '<div class="dl-row"><div class="dl-main"><b>' + esc(x.it.project || "未命名项目") + '</b>' +
        "<small>投资本金 " + moneyFull(x.p) + " · 已回本金 " + moneyFull(x.b) + " · 未回本金 " + moneyFull(x.left) + "</small></div></div>";
    }).join("") + "</div>"
    : '<div class="empty"><b>还没有回款</b>投资里记一笔回款后会出现在这里</div>');
  Sheet.open("已回本金 · v" + APP_VERSION, body, function () { return true; }, "关闭");
}
/* 已分红：只列分过红的项目；顶部只放「已分红金额」一张卡（按用户要求不再放项目数） */
function openInvestDivd() {
  const rows = live(state.investments).map(function (it) {
    return { it: it, p: investPrincipal(it), d: investDivCNY(it), n: (it.dividends || []).length };
  }).filter(function (x) { return x.n > 0; });
  const sum = rows.reduce(function (a, x) { return a + x.d; }, 0);
  const body = '<div class="stats">' + statRow("已分红金额", moneyFull(sum), "up") + "</div>" +
    (rows.length
      ? '<div class="dl-list">' + rows.map(function (x) {
        return '<div class="dl-row"><div class="dl-main"><b>' + esc(x.it.project || "未命名项目") + '</b>' +
          "<small>投资本金 " + moneyFull(x.p) + " · 已分红 " + moneyFull(x.d) + " · " + x.n + " 次</small></div></div>";
      }).join("") + "</div>"
      : '<div class="empty"><b>还没有分红</b>投资里记一笔分红后会出现在这里</div>');
  Sheet.open("已分红 · v" + APP_VERSION, body, function () { return true; }, "关闭");
}
function openInvestUnbacked() {
  /* 只有「一笔本金都没回过」的项目才算未回款；回过一笔就整条不再出现 */
  const rows = live(state.investments).map(function (it) {
    return { it: it, p: investPrincipal(it), b: investBackSum(it), left: Math.max(0, investPrincipal(it) - investBackSum(it)) };
  }).filter(function (x) { return x.b <= 0.004; });
  const sum = rows.reduce(function (a, x) { return a + x.left; }, 0);
  const head = '<div class="stats">' +
    statRow("未回款本金", moneyFull(sum)) +
    "</div>";
  const body = head + (rows.length
    ? '<div class="dl-list">' + rows.map(function (x) {
      return '<div class="dl-row"><div class="dl-main"><b>' + esc(x.it.project || "未命名项目") + '</b>' +
        "<small>投资日 " + esc(x.it.date) + "</small></div><b class=\"num\">" + moneyFull(x.left) + "</b></div>";
    }).join("") + "</div>"
    : '<div class="empty"><b>都回过了</b>每个项目都至少回了一笔本金</div>');
  Sheet.open("未回本金 · v" + APP_VERSION, body, function () { return true; }, "关闭");
}
function openInvestDivList(invId) {
  const it = findInvest(invId);
  if (!it) return;
  const divs = (it.dividends || []).slice().sort(function (a, b) {
    return a.date < b.date ? 1 : (a.date > b.date ? -1 : 0);
  });
  const sum = investDivCNY(it);
  const base = it.currency || "CNY";
  const body =
    '<div class="stats" style="margin-bottom:12px">' +
      statRow("分红笔数", divs.length + " 笔") +
      statRow("分红合计（人民币）", money(sum), sum > 0 ? "up" : "") +
    "</div>" +
    '<div class="inv-head"><span class="hint">' + esc(it.project || "未命名项目") + " · 投于 " + esc(it.date) + "</span>" +
      '<button type="button" class="btn small" data-invest="divadd" data-id="' + esc(invId) + '">＋ 记一笔分红</button></div>' +
    (divs.length
      ? '<div class="dl-list">' + divs.map(function (x) {
          const xc = x.currency || base;
          const cny = num(x.amount) * fxRateFor(xc, x.fxRate);
          return '<div class="dl-row"><div class="dl-main"><b>' + esc(x.date) + "</b><small>" + esc(x.note || "分红") +
            (xc !== base ? " · " + xc : "") + "</small></div>" +
            '<div class="dl-side"><b class="num up">' + (xc === base ? money(x.amount) : money(cny)) + "</b>" +
            '<button type="button" class="mini" data-invest="divedit" data-id="' + esc(invId) + '" data-did="' + esc(x.id) + '">改</button>' +
            '<button type="button" class="mini danger" data-invest="divdel" data-id="' + esc(invId) + '" data-did="' + esc(x.id) + '">删</button></div></div>';
        }).join("") + "</div>"
      : '<div class="empty"><b>还没有分红</b>收到一次就记一笔，金额会汇总到「现金」弹窗里</div>');
  Sheet.open("分红 · " + (it.project || "未命名") + " · v" + APP_VERSION, body, function () { return true; }, "关闭");
}
function openInvestDivForm(invId, divId) {
  const it = findInvest(invId);
  if (!it) return;
  const dv = divId ? (it.dividends || []).filter(function (x) { return x.id === divId; })[0] : null;
  const body =
    field("分红日期", '<input name="date" type="date" value="' + (dv ? dv.date : todayISO()) + '">') +
    field("分红金额", '<input name="amount" type="text" inputmode="decimal" value="' + (dv ? dv.amount : "") + '">') +
    field("币种", '<select name="currency">' + fxOptions((dv && dv.currency) || (it && it.currency) || "CNY") + "</select>") +
    field("人民币汇率（1 外币 = ? 元）", '<input name="fxRate" type="text" inputmode="decimal" value="' +
      fxRateFor((dv && dv.currency) || (it && it.currency) || "CNY", dv ? dv.fxRate : (it && it.fxRate)).toFixed(4) + '">') +
    field("入账银行卡", '<select name="cashAccount">' + cashAccountOptions(dv ? dv.cashAccount : "", true) + "</select>") +
    field("备注", '<input name="note" placeholder="选填，如 2026 上半年分红" value="' + esc(dv ? dv.note : "") + '">') +
    '<p class="hint fx-preview"></p>' +
    '<p class="err" hidden></p>' +
    '<p class="hint">每笔分红可以单独选币种（默认跟项目一致）。分红按人民币到账，进你选的银行卡（不选就按「现金 → 银行卡 → 微信 → 支付宝」自动找一个），并自动记一条收支记录。</p>';
  const ovD = Sheet.open((dv ? "编辑分红" : "记一笔分红") + " · v" + APP_VERSION, body, function (v) {
    const amount = num(v.amount);
    if (!isFinite(amount) || amount <= 0) { toast("分红金额需大于 0"); return false; }
    const dcur = FX_CODES.indexOf(v.currency) >= 0 ? v.currency : "CNY";
    const drate = dcur === "CNY" ? 1 : num(v.fxRate);
    if (dcur !== "CNY" && !(drate > 0)) { toast("请填汇率"); return false; }
    const acct = asStr(v.cashAccount);
    const cny = amount * drate;
    const oldCny = dv ? num(dv.amount) * fxRateFor(dv.currency || "CNY", dv.fxRate) : 0;
    const rec = { amount: amount, currency: dcur, fxRate: drate, date: v.date || todayISO(), note: v.note.trim(), cashAccount: acct };
    let did = dv ? dv.id : "";
    if (dv) Object.assign(dv, rec);
    else {
      const made = Object.assign({ id: uid() }, rec);
      it.dividends.push(made);
      did = made.id;
    }
    /* 分红是现金收入：差额进账户，并留一条锁定的收支记录（删分红时一起撤掉） */
    const diff = cny - oldCny;
    if (Math.abs(diff) > 0.004) {
      cashDelta(diff, acct);
      logCashFlow("invest", diff, acct, rec.date, "投资分红 · " + (it.project || "未命名"), did);
    }
    it.dividends.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    it.updatedAt = Date.now();
    commit();
    toast(dv ? "已保存" : "已记一笔分红");
    setTimeout(function () { openInvestDivList(invId); }, 300);
    return true;
  }, dv ? "保存" : "记一笔");
  bindFxFields(ovD);
}
function confirmDeleteInvest(it) {
  Sheet.open("删除投资 · v" + APP_VERSION,
    '<p class="hint">确定删除「' + esc(it.project || "未命名项目") + "」？它名下的 " +
    (it.dividends || []).length + " 笔分红也会一起删掉。</p>",
    function () {
      state.investments = (state.investments || []).filter(function (x) { return x.id !== it.id; });
      commit();
      toast("已删除「" + (it.project || "未命名项目") + "」");
      return true;
    }, "删除");
}

/* ============ 接口自检（自动） ============
   打开应用、以及前台运行时跟着自动刷新的节奏检测；切到后台后每小时检测一次。
   结果只写在本机，不上传。 */
const PROBE_KEY = "licai_jizhang_probe_v1";
let probing = false, lastProbeAt = 0, lastProbeOk = -1, lastProbeN = 0;
function loadProbeState() {
  try {
    const o = JSON.parse(localStorage.getItem(PROBE_KEY) || "{}");
    lastProbeAt = Math.max(0, num(o.at));
    lastProbeOk = o.ok == null ? -1 : num(o.ok);
    lastProbeN = num(o.n);
  } catch (e) { lastProbeAt = 0; lastProbeOk = -1; lastProbeN = 0; }
}
function saveProbeState() {
  try { localStorage.setItem(PROBE_KEY, JSON.stringify({ at: lastProbeAt, ok: lastProbeOk, n: lastProbeN })); } catch (e) {}
}
function probeGapMs() {
  /* 前台跟自动刷新同一个节奏（最短 5 分钟，免得一分钟五发请求）；后台每小时一次 */
  if (document.hidden) return 3600000;
  return Math.max(5, Number(state.settings.refreshMinutes) || 5) * 60000;
}
function probeDue() { return Date.now() - lastProbeAt >= probeGapMs(); }
function renderProbeBadge() {
  const el = $("#probeBadge");
  if (!el) return;
  if (probing) { el.textContent = "检测中…"; return; }
  if (!lastProbeAt) { el.textContent = "等待检测"; return; }
  const okTxt = lastProbeOk < 0 ? "" : " · " + lastProbeOk + "/" + lastProbeN + " 可用";
  el.textContent = "上次 " + new Date(lastProbeAt).toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" }) + okTxt;
}
async function runProbe(auto) {
  if (probing) return;
  probing = true;
  const box = $("#probeResult");
  renderProbeBadge();
  if (box) box.innerHTML = '<p class="hint" style="margin-bottom:10px">正在逐个请求，最多约需 45 秒…</p>';
  const tests = [
    ["基金净值 · FundNetDiagram（005455）", function () {
      return jsonp(FUND_API.nav("005455"), 10000, "callback").then(function (d) {
        const r = d && d.Datas && d.Datas[d.Datas.length - 1];
        if (!r) throw new Error("无数据");
        return r.FSRQ + " · 净值 " + r.DWJZ + " · " + r.JZZZL + "%";
      });
    }],
    ["基金详情 · FundMNDetailInformation（005455）", function () {
      return jsonp(FUND_API.detail("005455"), 9000, "callback").then(function (d) {
        if (!d || !d.Datas) throw new Error("无数据");
        return d.Datas.SHORTNAME + " · " + d.Datas.FTYPE;
      });
    }],
    ["货币基金 · 016778 万份收益", function () {
      return jsonp(FUND_API.nav("016778"), 10000, "callback").then(function (d) {
        const r = d && d.Datas && d.Datas[d.Datas.length - 1];
        if (!r) throw new Error("无数据");
        return r.FSRQ + " · 万份收益 " + r.DWJZ;
      });
    }],
    ["A 股行情 · push2（600519）", function () {
      return jsonp("https://push2.eastmoney.com/api/qt/stock/get?secid=1.600519&fields=f43,f58,f59,f170", 8000)
        .then(function (d) {
          if (!d || !d.data || !d.data.f43) throw new Error("无数据");
          return d.data.f58 + " " + (d.data.f43 / Math.pow(10, d.data.f59 || 2)).toFixed(2) + " 元";
        });
    }],
    ["A 股兜底 · 腾讯行情（sh600519）", function () {
      return tencentQuote("600519").then(function (q) { return q.price.toFixed(2) + " 元"; });
    }]
  ];
  const out = [];
  for (let i = 0; i < tests.length; i++) {
    const t0 = Date.now();
    try {
      const r = await tests[i][1]();
      out.push({ name: tests[i][0], ok: true, ms: Date.now() - t0, detail: String(r) });
    } catch (e) {
      out.push({ name: tests[i][0], ok: false, ms: Date.now() - t0, detail: e.message || "失败" });
    }
    box.innerHTML = out.map(function (r) {
      return '<div class="probe-row"><span class="probe-dot ' + (r.ok ? "ok" : "bad") + '"></span><b>' +
        esc(r.name) + '</b><em class="num">' + (r.ok ? "可用" : "不可用") + " · " + r.ms + 'ms</em>' +
        "<small>" + esc(r.detail) + "</small></div>";
    }).join("") + (out.length < tests.length ? '<p class="hint">检测中…</p>' : "");
  }
  probing = false;
  const okN = out.filter(x => x.ok).length;
  lastProbeAt = Date.now(); lastProbeOk = okN; lastProbeN = out.length;
  saveProbeState();
  renderProbeBadge();
  if (!auto) toast("自检完成：" + okN + "/" + out.length + " 个接口可用");
  else if (okN < out.length) toast("接口自检：" + okN + "/" + out.length + " 个可用，详情见 设置 → 数据来源");
}
/* 每分钟看一次该不该检测；页面隐藏时按一小时算，回到前台立刻补一次 */
function startProbeWatch() {
  loadProbeState();
  renderProbeBadge();
  setTimeout(function () { if (!document.hidden && probeDue()) runProbe(true); }, 6000);
  setInterval(function () { if (!document.hidden && probeDue()) runProbe(true); }, 60000);
}

/* ============ 备份 ============ */
/* 账目内容改动时间：合并同步时按它判断新旧（行情价单独按 priceAt 比，不算内容改动） */
function touchRec(x) { if (x && typeof x === "object") { x.updatedAt = Date.now(); bumpCalc(); } }
function payloadJSON() {
  const data = Object.assign({}, state);
  delete data.security;                 // 密码哈希绝不写进备份文件
  if (data.settings) {                  // 落点绑定是本机的，不跟文件走（否则导到别的设备会假装已绑定）
    const st = Object.assign({}, data.settings);
    delete st.link;
    data.settings = st;
  }
  return JSON.stringify({ app: "licai-jizhang", version: 1, exportedAt: localISO(), data: data }, null, 2);
}
/** 把一段文本存成文件；不支持 Blob/URL 的环境返回 false，由调用方给退路 */
function downloadText(name, text) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    return true;
  } catch (e) {
    return false;
  }
}
function exportJSON() {
  if (!downloadText("財PFM-" + todayISO() + ".json", payloadJSON())) toast("导出失败，请用「复制备份文本」");
  else toast("备份文件已生成");
}
function copyBackup() {
  const text = payloadJSON();
  const done = () => toast("备份 JSON 已复制到剪贴板");
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => showTextBackup(text));
  } else showTextBackup(text);
}
function showTextBackup(text) {
  Sheet.open("复制备份文本", '<p class="hint" style="margin-bottom:8px">长按全选复制，保存为 .json 文件即可。</p>' +
    '<div class="field"><textarea name="t" rows="10" style="font-size:12px;font-family:ui-monospace,monospace">' + esc(text) + "</textarea></div>",
    function () { return true; }, "关闭");
  setTimeout(() => { const t = $(".sheet textarea"); if (t) t.select(); }, 120);
}
/* 必须至少有一个账目数组是真数组：只看键名会把 {"holdings":"abc"} 当成空账本覆盖掉全部数据 */
function isBackupData(o) {
  if (!o || typeof o !== "object" || Array.isArray(o)) return false;
  return Array.isArray(o.holdings) || Array.isArray(o.deposits) || Array.isArray(o.loans) || Array.isArray(o.investments) ||
    Array.isArray(o.cashLog);
}
function isFutureBackup(o) {
  return !!(o && typeof o.version === "number" && o.version > 1);
}
function applyImport(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { toast("不是合法的 JSON"); return; }
  const inner = (obj && typeof obj === "object" && !Array.isArray(obj) &&
    obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) ? obj.data : obj;
  if (isFutureBackup(obj)) { toast("这份备份来自更新的版本（v" + obj.version + "），当前版本读不了"); return; }
  if (!isBackupData(inner)) { toast("这不像是本应用的备份，已取消导入"); return; }
  const next = normalize(inner);
  migrateReimbProjects(next);   /* .119 旧备份导入：报销项目一次性迁移 */
  const n = next.holdings.length + next.deposits.length + next.loans.length;
  Sheet.open("确认导入", '<p class="hint">将用备份覆盖当前数据：' + next.holdings.length + " 条持仓、" +
    next.deposits.length + " 笔定存、" + next.loans.length + " 笔借款" + (n ? "" : "（空的）") + "。当前已录入的数据会被替换。</p>",
    function () {
      const keepSec = state.security;        // 本机密码锁不因导入备份而改变
      const keepLink = state.settings.link;  // 落点绑定也不跟着换
      state = next;
      state.security = normalize({ security: keepSec }).security;
      state.settings.link = keepLink;
      commit();
      toast("导入完成");
      return true;
    }, "覆盖导入");
}
/* ============ 反向同步：把外部备份合并进来 ============ */
let pendingSync = null;   // {text, label}

/* 内容指纹：价格类字段单独走 priceAt，其余字段 + 分红明细一起比 */
const SYNC_META_KEYS = ["id", "updatedAt", "price", "priceAt", "source", "pct", "failMsg", "priceDate", "moneyPer10k"];
function syncContent(x) {
  const o = {};
  const isInv = x.project !== undefined;      /* 投资：分红是 {date, amount, note} 三联 */
  Object.keys(x).sort().forEach(function (k) {
    if (SYNC_META_KEYS.indexOf(k) < 0 && k !== "dividends" && k !== "repayments") o[k] = x[k];
  });
  o.__div = (Array.isArray(x.dividends) ? x.dividends : []).map(function (d) {
    return isInv ? [d.date, d.amount, d.note].join("|") : [d.type, d.amount, d.shares, d.exDate, d.price, d.cashBooked].join("|");
  }).sort().join(";");
  o.__rep = (Array.isArray(x.repayments) ? x.repayments : []).map(function (r) {
    return [r.kind, r.amount, r.date, r.note].join("|");
  }).sort().join(";");
  return JSON.stringify(o);
}
function syncBusinessKey(kind, x) {
  if (kind === "holding") return "h:" + (x.kind || "fund") + "|" + String(x.code || "").trim();
  if (kind === "loan") return "l:" + String(x.borrower || "").trim() + "|" + String(x.startDate || "") + "|" + num(x.amount);
  if (kind === "investment") return "i:" + String(x.project || "").trim() + "|" + String(x.date || "") + "|" + num(x.amount);
  if (kind === "cashlog") return "c:" + String(x.date || "") + "|" + (x.kind === "out" ? "out" : "in") + "|" + num(x.amount) + "|" + String(x.account || "");
  return "d:" + String(x.bank || "") + "|" + String(x.product || "") + "|" + String(x.startDate || "");
}
function syncTime(x) { return Math.max(0, num(x.updatedAt)); }
function syncName(kind, x) {
  if (kind === "holding") return (x.kind === "stock" ? "股票" : "基金") + " · " + (x.code || "—") + " " + (x.name || "未命名");
  if (kind === "loan") return "借款 · " + (x.borrower || "未命名") + " " + money(num(x.amount), 0) + " · " + (x.startDate || "");
  if (kind === "investment") return "投资 · " + (x.project || "未命名") + " " + money(num(x.amount), 0) + " · " + (x.date || "");
  if (kind === "cashlog") return "现金 · " + (x.kind === "out" ? "支出 " : "收入 ") + money(num(x.amount), 0) +
    " · " + (CASH_LABEL[x.account] || "") + " · " + (x.date || "");
  return "定存 · " + (x.bank || "") + (x.product ? " " + x.product : "") + " · " + (x.startDate || "");
}
function fmtTime(ms) {
  if (!ms) return "没有时间";
  const d = new Date(ms), p = n => (n < 10 ? "0" : "") + n;
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
/* 比对：先按 id 配，再按业务键（同代码 / 同银行+产品+起存日）配；一个本机记录只能配一次 */
function buildSyncPlan(kind, current, incoming) {
  const byId = new Map();
  current.forEach(function (x) { byId.set(x.id, x); });
  const keyCount = new Map();
  current.forEach(function (x) {
    const k = syncBusinessKey(kind, x);
    keyCount.set(k, (keyCount.get(k) || 0) + 1);
  });
  const used = new Set(), rows = [];
  (incoming || []).forEach(function (src) {
    let cur = byId.get(src.id) || null;
    if (cur && used.has(cur.id)) cur = null;
    if (!cur) {
      const k = syncBusinessKey(kind, src);
      if (keyCount.get(k) === 1) {
        const cand = current.filter(function (x) { return syncBusinessKey(kind, x) === k; })[0];
        if (cand && !used.has(cand.id)) cur = cand;
      }
    }
    if (!cur) { rows.push({ kind: kind, status: "add", cur: null, src: src }); return; }
    used.add(cur.id);
    if (syncContent(cur) === syncContent(src)) { rows.push({ kind: kind, status: "same", cur: cur, src: src }); return; }
    const a = syncTime(cur), b = syncTime(src);
    rows.push({ kind: kind, status: b > a ? "update" : (b < a ? "keep" : "conflict"), cur: cur, src: src, ay: a, by: b });
  });
  return { kind: kind, rows: rows, untouched: current.filter(function (x) { return !used.has(x.id); }) };
}
function applySyncPlan(plan, choices, keyStart) {
  const list = plan.kind === "holding" ? state.holdings
    : (plan.kind === "loan" ? state.loans
    : (plan.kind === "investment" ? state.investments
    : (plan.kind === "cashlog" ? state.cashLog : state.deposits)));
  const base = num(keyStart);
  let added = 0, updated = 0, kept = 0;
  plan.rows.forEach(function (r, i) {
    if (r.status === "same") return;
    if (r.status === "add") { list.push(r.src); added++; return; }
    if (choices["m" + (base + i)] === "src") {
      const rec = Object.assign({}, r.src, { id: r.cur.id });
      /* 按 id 找而不是按对象引用：预览页停留期间另一个窗口可能已经换掉了 state */
      const idx = list.findIndex(function (x) { return x.id === r.cur.id; });
      if (idx >= 0) list[idx] = rec; else list.push(rec);
      updated++;
    } else kept++;
  });
  return { added: added, updated: updated, kept: kept };
}
/* 合并前的强制备份（不受「内容相同就不存」的去重影响） */
/** 备份裁剪：先按条数，再按总字节；只留最新的一份，绝不把最后一份也裁掉 */
function trimBackups(b) {
  while (b.items.length > bkMax()) b.items.shift();
  while (b.items.length > 1 && JSON.stringify(b).length > BK_MAX_BYTES) b.items.shift();
}
function forceSnapshot(reason) {
  let json;
  try { json = JSON.stringify(snapshotData()); } catch (e) { return false; }
  const b = loadBackups(), now = Date.now();
  b.items.push({ id: uid(), at: now, firstAt: now, reason: reason || "pre-sync", json: json });
  trimBackups(b);
  saveBackups(b);
  renderBackups();
  return true;
}
const SYNC_TEXT = { add: "新增", update: "来源较新", keep: "本机较新", conflict: "冲突", same: "相同" };
const SYNC_BADGE = { add: "add", update: "upd", keep: "kep", conflict: "cf", same: "" };

/* 解析来源：本应用导出的 {app,version,exportedAt,data} / 备份列表导出的同结构 / 裸 data */
function parseSyncSource(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return { ok: false, msg: "不是合法的 JSON" }; }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { ok: false, msg: "顶层不是对象" };
  const data = (obj.data && typeof obj.data === "object" && !Array.isArray(obj.data)) ? obj.data : obj;
  if (isFutureBackup(obj)) return { ok: false, msg: "这份备份来自更新的版本（v" + obj.version + "），当前版本读不了" };
  if (!isBackupData(data)) return { ok: false, msg: "这不像是本应用的备份" };
  const inc = normalize(data);
  return {
    ok: true, data: inc,
    label: (obj.app === "licai-jizhang" ? "財PFM备份" : "未标记来源的 JSON") +
      (obj.exportedAt ? " · 导出于 " + fmtStampText(obj.exportedAt) : "") +
      (obj.backupAt ? " · 快照于 " + fmtStampText(obj.backupAt) : "")
  };
}

function openSyncPreview(text, label) {
  const parsed = parseSyncSource(text);
  if (!parsed.ok) { toast(parsed.msg); return; }
  const inc = parsed.data;
  const ph = buildSyncPlan("holding", state.holdings, inc.holdings);
  const pd = buildSyncPlan("deposit", state.deposits, inc.deposits);
  const pl = buildSyncPlan("loan", state.loans, inc.loans);
  const pi = buildSyncPlan("investment", state.investments, inc.investments);
  const pg = buildSyncPlan("cashlog", state.cashLog || [], inc.cashLog || []);
  const rows = ph.rows.concat(pd.rows, pl.rows, pi.rows, pg.rows);
  if (!inc.holdings.length && !inc.deposits.length && !inc.loans.length && !inc.investments.length && !(inc.cashLog || []).length) {
    toast("来源里没有任何持仓、存款、借款、投资或现金收支记录");
    return;
  }
  pendingSync = { text: text, label: label || parsed.label, ph: ph, pd: pd, pl: pl, pi: pi, pg: pg };
  const cnt = { add: 0, update: 0, keep: 0, conflict: 0, same: 0 };
  rows.forEach(function (r) { cnt[r.status]++; });
  const change = rows.filter(function (r) { return r.status === "add" || r.status === "update" || r.status === "conflict"; });
  const list = rows.map(function (r, i) {
    if (r.status === "same") return "";
    const badge = '<span class="sync-badge ' + SYNC_BADGE[r.status] + '">' + SYNC_TEXT[r.status] + '</span>';
    let detail;
    if (r.status === "add") {
      detail = "本机没有这条，直接加入";
    } else {
      detail = "来源 " + fmtTime(r.by) + " ／ 本机 " + fmtTime(r.ay);
    }
    const seg = r.status === "add" ? "" :
      '<div class="seg">' +
      '<label><input type="radio" name="m' + i + '" value="src"' + (r.status === "update" ? " checked" : "") + '><span>用来源</span></label>' +
      '<label><input type="radio" name="m' + i + '" value="cur"' + (r.status === "update" ? "" : " checked") + '><span>保留本机</span></label>' +
      '</div>';
    return '<div class="sync-row">' +
      '<div class="sync-main"><div class="t">' + badge + esc(syncName(r.kind, r.status === "add" ? r.src : r.cur)) + '</div>' +
      '<div class="d">' + esc(detail) + '</div></div>' + seg + '</div>';
  }).join("");

  const body =
    field("来源", '<div class="static">' + esc(label || parsed.label) + '</div>') +
    '<div class="stats" style="margin-bottom:10px">' +
      statRow("新增", cnt.add + " 条", "down") +
      statRow("需要确认", (cnt.update + cnt.keep + cnt.conflict) + " 条") +
    '</div>' +
    '<p class="hint" style="margin-bottom:8px">本机 ' + (state.holdings.length + state.deposits.length + state.loans.length + state.investments.length) +
      ' 条，来源 ' + (inc.holdings.length + inc.deposits.length + inc.loans.length + inc.investments.length) + ' 条；其中 ' + cnt.same + ' 条完全相同会被跳过，' +
      (pd.untouched.length + ph.untouched.length + pl.untouched.length + pi.untouched.length) + ' 条本机独有会原样保留。</p>' +
    (list || '<p class="hint">内容完全一致，没有需要合并的记录。</p>') +
    (change.length ? '<p class="hint" style="margin-top:8px">默认按改动时间选新的一份，你可以逐条改。合并不联网、不上传，只改本机数据。</p>' : '') +
    '<label class="chk" style="margin-top:10px"><input type="checkbox" name="takeCash" value="1"><span>同时用来源的现金余额（' +
      money(inc.cash) + '）覆盖本机（' + money(state.cash) + '）</span></label>' +
    '<button type="button" class="btn danger-ghost" data-overwrite style="width:100%;margin-top:10px">改用「整体覆盖」：清空本机后只留来源</button>';

  Sheet.open("同步预览", body, function (v) {
    if (!pendingSync) return false;
    forceSnapshot("pre-sync");
    const rh = applySyncPlan(pendingSync.ph, v, 0);
    const rd = applySyncPlan(pendingSync.pd, v, pendingSync.ph.rows.length);
    const rl = applySyncPlan(pendingSync.pl, v, pendingSync.ph.rows.length + pendingSync.pd.rows.length);
    const ri = applySyncPlan(pendingSync.pi, v, pendingSync.ph.rows.length + pendingSync.pd.rows.length + pendingSync.pl.rows.length);
    const rg = applySyncPlan(pendingSync.pg, v, pendingSync.ph.rows.length + pendingSync.pd.rows.length + pendingSync.pl.rows.length + pendingSync.pi.rows.length);
    if (v.takeCash === "1") {
      state.cash = cash2(inc.cash);
      state.cashParts = normCashParts(inc.cashParts, state.cash);
    }
    commit();
    pendingSync = null;
    toast("同步完成：新增 " + (rh.added + rd.added + rl.added + ri.added + rg.added) + " 条、更新 " +
      (rh.updated + rd.updated + rl.updated + ri.updated + rg.updated) +
      " 条、保留本机 " + (rh.kept + rd.kept + rl.kept + ri.kept + rg.kept) + " 条（合并前已存一份备份）");
    return true;
  }, "开始合并");
}
/* ============ 自动双向同步 ============ */
const TAB_ID = uid();
const CH_NAME = "licai-jizhang";
let bc = null, applyingRemote = false, lastSyncAt = 0, syncTimer = null, skipDirtyMark = false;
const peers = new Map();          // 其他窗口：tabId -> 最后心跳

function hashText(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(16);
}
function stateFingerprint(st) {
  try {
    return hashText(JSON.stringify({ h: st.holdings, d: st.deposits, l: st.loans, i: st.investments, g: st.cashLog, c: st.cash, cp: st.cashParts }));
  } catch (e) { return ""; }
}
function broadcastChange() {
  if (!bc) return;
  /* 指纹直接取整份 json 的哈希：内容一样哈希就一样，不用再序列化一遍子集 */
  try { bc.postMessage({ type: "change", tab: TAB_ID, fp: LAST_JSON ? hashText(LAST_JSON) : stateFingerprint(state) }); } catch (e) {}
}
function announce(type) {
  if (!bc) return;
  try { bc.postMessage({ type: type, tab: TAB_ID, at: Date.now() }); } catch (e) {}
}
function initCrossTab() {
  if (typeof BroadcastChannel === "function") {
    try {
      bc = new BroadcastChannel(CH_NAME);
      bc.onmessage = function (ev) {
        const m = ev && ev.data;
        if (!m || m.tab === TAB_ID) return;
        if (m.type === "change") pullRemote();
        else if (m.type === "hello") { peers.set(m.tab, Date.now()); announce("hi"); renderSyncCard(); }
        else if (m.type === "hi") { peers.set(m.tab, Date.now()); renderSyncCard(); }
        else if (m.type === "bye") { peers.delete(m.tab); renderSyncCard(); }
      };
    } catch (e) { bc = null; }
  }
  /* 兜底：老 Safari 没有 BroadcastChannel，靠 storage 事件 */
  window.addEventListener("storage", function (e) {
    if (e.key === BK_KEY) BK_CACHE = null;      // 别的标签页存过快照，本页缓存作废
    if (e.key === LS_KEY || e.key === null) pullRemote();
  });
  /* 切回来时对一次，防止后台期间漏掉的广播 */
  document.addEventListener("visibilitychange", function () { if (!document.hidden) pullRemote(); });
  announce("hello");
  syncTimer = setInterval(function () {
    announce("hello");
    const now = Date.now();
    let changed = false;
    peers.forEach(function (at, id) { if (now - at > 25000) { peers.delete(id); changed = true; } });
    if (changed) renderSyncCard();
  }, 10000);
  window.addEventListener("pagehide", function () { announce("bye"); });
  renderSyncCard();
}
/* 把别处写入的数据拉进来（本机 localStorage 是唯一真相） */
function pullRemote() {
  if (applyingRemote) return;
  if (document.querySelector(".lock")) return;          // 锁屏时不重绘，解锁后自然会读
  const raw = localStorage.getItem(LS_KEY);
  if (!raw) return;
  let next;
  try { next = normalize(JSON.parse(raw)); } catch (e) { return; }
  if (stateFingerprint(next) === stateFingerprint(state)) return;
  applyingRemote = true;
  try {
    const keepSec = state.security;                     // 本机密码锁不跟别处
    const keepLink = state.settings.link;               // 落点绑定是本机的
    state = next;
    state.security = keepSec;
    state.settings.link = keepLink;
    render();
    renderBackups();
    lastSyncAt = Date.now();
    renderSyncCard();
    toast("已同步其他窗口的改动");
  } catch (e) { console.warn("拉取同步失败", e); }
  finally { applyingRemote = false; }
}

/* 自动合并：谁新用谁，平手保留本机；被覆盖的那一份进「版本留痕」 */
function autoMerge(text, label) {
  const parsed = parseSyncSource(text);
  if (!parsed.ok) { toast(parsed.msg); return null; }
  const inc = parsed.data;
  if (!inc.holdings.length && !inc.deposits.length && !inc.loans.length && !inc.investments.length && !(inc.cashLog || []).length) { toast("来源里没有可合并的记录"); return null; }
  const ph = buildSyncPlan("holding", state.holdings, inc.holdings);
  const pd = buildSyncPlan("deposit", state.deposits, inc.deposits);
  const pl = buildSyncPlan("loan", state.loans, inc.loans);
  const pi = buildSyncPlan("investment", state.investments, inc.investments);
  const pg = buildSyncPlan("cashlog", state.cashLog || [], inc.cashLog || []);
  const rows = ph.rows.concat(pd.rows, pl.rows, pi.rows, pg.rows);
  const adds = rows.filter(function (r) { return r.status === "add"; }).length;
  const changes = rows.filter(function (r) { return r.status === "update" || r.status === "keep" || r.status === "conflict"; }).length;
  if (!adds && !changes) { toast("两边已经完全一致，不需要同步"); return { added: 0, updated: 0, kept: 0, trace: 0 }; }

  forceSnapshot("auto-sync");                 // 合并前先存一份，能退回
  const choices = {};
  const traces = [];
  rows.forEach(function (r, i) {
    if (r.status === "same") return;
    if (r.status === "add") { choices["m" + i] = "src"; return; }
    const useSrc = r.status === "update";      // 只有「来源更新」才覆盖本机
    choices["m" + i] = useSrc ? "src" : "cur";
    const loser = useSrc ? r.cur : r.src;
    traces.push({
      id: uid(), at: Date.now(), kind: r.kind,
      recordId: (r.cur && r.cur.id) || loser.id,
      side: (useSrc ? "本机旧版" : "来源旧版") +
        (r.status === "conflict" ? "（时间相同，保留本机）" : ""),
      label: syncName(r.kind, loser),
      json: JSON.stringify(loser)
    });
  });
  const rh = applySyncPlan(ph, choices, 0);
  const rd = applySyncPlan(pd, choices, ph.rows.length);
  const rl = applySyncPlan(pl, choices, ph.rows.length + pd.rows.length);
  const ri = applySyncPlan(pi, choices, ph.rows.length + pd.rows.length + pl.rows.length);
  const rg = applySyncPlan(pg, choices, ph.rows.length + pd.rows.length + pl.rows.length + pi.rows.length);
  state.trace = (Array.isArray(state.trace) ? state.trace : []).concat(traces).slice(-30);
  commit();
  renderTrace();
  return { added: rh.added + rd.added + rl.added + ri.added + rg.added, updated: rh.updated + rd.updated + rl.updated + ri.updated + rg.updated,
    kept: rh.kept + rd.kept + rl.kept + ri.kept + rg.kept, trace: traces.length };
}

function bindLink(text, name) {
  const r = autoMerge(text, "文件：" + name);
  if (!r) return;
  skipDirtyMark = true;          // 刚合并完，两边是一致的，不该标成待写回
  state.settings.link = { name: name, hash: hashText(text), at: Date.now(), dirty: false };
  commit();
  skipDirtyMark = false;
  renderSyncCard();
  toast("已同步并绑定落点：" + name + "（新增 " + r.added + "、覆盖 " + r.updated + "、保留本机 " + r.kept + "）");
}
/* 写回：只能由用户点一下（浏览器不给页面后台写文件的权限） */
function writeBackLink() {
  const lk = state.settings.link;
  if (!lk || !lk.name) { toast("先选一个同步落点文件"); return false; }
  const payload = payloadJSON();
  lk.dirty = false;
  lk.at = Date.now();
  lk.hash = hashText(payload);
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) {}
  broadcastChange();
  if (downloadText(lk.name, payload)) toast("已生成 " + lk.name + "，在「文件」App 里覆盖原文件即可");
  else toast("写回失败，请改用「导出 JSON」");
  renderSyncCard();
  return true;
}
function restoreTrace(id) {
  const t = (state.trace || []).filter(function (x) { return x.id === id; })[0];
  if (!t) { toast("这条留痕已经不在了"); return; }
  let rec;
  try { rec = JSON.parse(t.json); } catch (e) { toast("留痕内容已损坏"); return; }
  forceSnapshot("pre-restore");
  /* 留痕现在有四种记录：漏一种就会把这一份恢复到别的列表里去（投资加进来时中的枪） */
  const traceField = { holding: "holdings", loan: "loans", deposit: "deposits", investment: "investments" }[t.kind] || "deposits";
  const seed = {}; seed[traceField] = [rec];
  const n = normalize(seed);
  const obj = n[traceField][0];
  if (!obj) return;
  obj.updatedAt = Date.now();
  const list = state[traceField];
  const idx = list.findIndex(function (x) { return x.id === (t.recordId || obj.id); });
  if (idx >= 0) list[idx] = obj; else list.push(obj);
  state.trace = state.trace.filter(function (x) { return x.id !== id; });
  commit();
  renderTrace();
  toast("已恢复到该版本");
}
function renderTrace() {
  const el = $("#traceList");
  if (!el) return;
  const list = (state.trace || []).slice().reverse();
  const cnt = $("#traceCount");
  if (cnt) cnt.textContent = list.length ? list.length + " 条" : "";
  if (!list.length) {
    patchHTML(el, '<p class="hint">还没有留痕。自动合并时被新版本覆盖的那一份会留在这里，随时能恢复。</p>');
    return;
  }
  patchHTML(el, list.map(function (t) {
    return '<div class="div-row" style="align-items:flex-start">' +
      '<div class="div-main"><div class="t">' + esc(t.label) + '</div>' +
      '<div class="d">' + esc(t.side) + ' · ' + esc(fmtTime(t.at)) + '</div></div>' +
      '<div class="row-actions"><button type="button" class="btn small" data-trace="' + esc(t.id) + '">恢复</button>' +
      '<button type="button" class="btn small danger-ghost" data-trdel="' + esc(t.id) + '">删除</button></div></div>';
  }).join(""));
}
function renderSyncCard() {
  const badge = $("#syncBadge");
  if (!badge) return;
  const lk = state.settings.link || {};
  const n = peers.size;
  badge.textContent = lk.dirty ? "待写回" : (n > 0 ? "已连接" : "本机");
  badge.style.background = lk.dirty ? "rgba(181,115,10,.16)" : (n > 0 ? "rgba(14,156,109,.14)" : "var(--card2)");
  badge.style.color = lk.dirty ? "var(--warn)" : (n > 0 ? "var(--down)" : "var(--muted)");
  const pe = $("#syncPeers");
  if (pe) pe.textContent = n + " 个";
  const ag = $("#syncAgo");
  if (ag) ag.textContent = lastSyncAt ? syncAgoText(lastSyncAt) : "—";
  const ls = $("#linkState");
  if (ls) {
    if (lk.name) {
      ls.innerHTML = "已绑定落点 <b>" + esc(lk.name) + "</b>，上次写回 " + esc(fmtTime(lk.at)) + "。" +
        (lk.dirty ? "本机有改动，点「写回落点」生成新文件。" : "两边一致。") +
        "<br>浏览器不允许页面后台读文件：下次打开时点「选择同步落点」重选同一个文件，会自动合并并判断新旧。";
    } else {
      ls.innerHTML = "还没有绑定落点。选一个「文件」App 里的 JSON，应用会立刻按改动时间自动合并" +
        "（被覆盖的那份留在「版本留痕」），并记住它作为写回目标。";
    }
  }
  const wb = $("#btnWriteBack");
  if (wb) wb.disabled = !lk.name || !lk.dirty;
}
function syncAgoText(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 10) return "刚刚";
  if (s < 60) return s + " 秒前";
  if (s < 3600) return Math.round(s / 60) + " 分钟前";
  return Math.round(s / 3600) + " 小时前";
}

function clearAll() {
  Sheet.open("清空全部数据", '<p class="hint">将删除本机所有持仓、定存与现金记录，<b>自动备份也会一并删除</b>，且无法撤销。想留退路请先「导出 JSON」。</p>',
    function () {
      state = defaultState();
      commit();
      clearBackups();      // 先 commit 再清，否则 commit 里的 save() 会立刻补一份空白快照
      renderBackups();
      toast("已清空");
      return true;
    }, "确认清空");
}
function loadDemo() {
  Sheet.open("载入示例数据", '<p class="hint">会追加三只基金持仓、两笔定存和一笔借款示例（金额为示意，可随时修改或删除）。</p>',
    function () {
      state.holdings = state.holdings.filter(function (h) { return h.note !== "示例"; });
      state.deposits = state.deposits.filter(function (x) { return x.note !== "示例"; });
      state.loans = state.loans.filter(function (x) { return x.note !== "示例"; });
      const demo = [
        { code: "016778", name: "长城收益宝货币C", shares: 10000, cps: 1.0, price: 1.0, mmf: true, moneyPer10k: 0.3422 },
        { code: "005455", name: "建信睿丰纯债定期开放债券", shares: 5000, cps: 1.052, price: 1.061 },
        { code: "002750", name: "工银泰享三年理财债券", shares: 2000, cps: 1.12, price: 1.128 }
      ];
      demo.forEach(function (x) {
        state.holdings.push({
          id: uid(), kind: "fund", code: x.code, name: x.name, shares: x.shares,
          cost: x.shares * x.cps, price: x.price, realized: 0, priceDate: "", source: "manual",
          mmf: !!x.mmf, moneyPer10k: x.moneyPer10k == null ? null : x.moneyPer10k,
          mmfAccrued: 0, mmfLastDate: "", note: "示例",
          divMode: "cash", dividends: [], tx: [], updatedAt: Date.now()
        });
      });
      state.deposits.push({
        id: uid(), bank: "工商银行", product: "三年期整存整取", principal: 50000, rate: 2.35,
        startDate: "2025-03-15", termValue: 3, termUnit: "year", compound: false,
        earlyDate: "", earlyRate: 0.35, note: "示例", updatedAt: Date.now()
      });
      state.deposits.push({
        id: uid(), bank: "招商银行", product: "一年期大额存单", principal: 200000, rate: 1.85,
        startDate: "2026-01-10", termValue: 12, termUnit: "month", compound: false,
        earlyDate: "", earlyRate: 0.35, note: "示例", updatedAt: Date.now()
      });
      state.loans.push({
        id: uid(), borrower: "李四", amount: 30000, rate: 6,
        startDate: "2025-09-01", termValue: 12, termUnit: "month",
        repayments: [
          { id: uid(), kind: "principal", amount: 9400, date: "2026-03-01", note: "示例" },
          { id: uid(), kind: "interest", amount: 600, date: "2026-03-01", note: "示例" }
        ],
        note: "示例", cashBooked: true, updatedAt: Date.now()
      });
      state.cash = 8000;
      state.cashParts = normCashParts({ bank: 5000, cash: 1200, wechat: 1500, alipay: 300 }, 8000);
      commit();
      toast("示例数据已载入");
      return true;
    }, "载入");
}

/* ============ 交互 ============ */
/** 跳到某个页签；给了 id 就再滚到那一笔、展开折叠、闪两下。
 *  页签或那一笔不存在时只做能做的部分，不报错、不把界面切成空白。 */
/* 资产类别 → 目标页面/窗口。新增资产类别只在这里加一行，总览、资产分布、
   以后任何「点一下跳过去」的入口都自动生效，不会再出现点了没反应 */
const ASSET_ROUTE = {
  "基金": { page: "holdings", sub: "fund" },
  "股票": { page: "holdings", sub: "stock" },
  "黄金": { page: "holdings", sub: "gold" },
  "定存": { page: "deposits", sub: "dep" },
  "现金": { page: "deposits", sub: "cash" },
  "投资": { page: "deposits", sub: "invest" },
  "借出": { page: "loans", sub: "" },
  "利息": { page: "loans", sub: "" },
  "借入": { page: "loans", sub: "borrow" },
  "项目款项": { page: "loans", sub: "collect" }
};
function routeOf(kind) { return ASSET_ROUTE[kind] || { page: "overview", sub: "" }; }
function gotoSection(name, id, sub) {
  if (!$("#view-" + name)) return;
  /* 从弹窗里点过来的：先把弹窗收起来，别让浮层挡住目标 */
  if (document.querySelector(".overlay")) { try { Sheet.close(); } catch (e) { /* 没开着就算了 */ } }
  switchTab(name);
  /* 资产分布的「投资」：切到「存款」页签里的投资卡片，滚到中间并高亮 */
  if (name === "deposits" && sub === "invest") {
    setDepTab("invest");
    const pane = $("#investPane");
    const card = pane && (pane.closest(".card") || pane);
    if (card) {
      cancelTopScroll();
      try { card.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { try { card.scrollIntoView(); } catch (e2) { /* 老浏览器 */ } }
      card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
      setTimeout(function () { card.classList.remove("flash"); }, 1600);
    }
    return;
  }
  if (name === "overview" && sub === "invest") {
    const card = $("#ovInvStats") && $("#ovInvStats").closest(".card");
    if (card) {
      cancelTopScroll();
      try { card.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { try { card.scrollIntoView(); } catch (e2) { /* 老浏览器 */ } }
      card.classList.remove("flash"); void card.offsetWidth; card.classList.add("flash");
      setTimeout(function () { card.classList.remove("flash"); }, 1600);
    }
    return;
  }
  /* 资产分布点某项：只切到它自己的窗口（基金/股票/黄金、定存/现金），不再笼统停在第一个 */
  if (sub) {
    if (name === "holdings") { setHoldTab(sub); return; }
    if (name === "deposits") { setDepTab(sub); return; }
    /* 借款页三个窗口：借出 / 借入 / 项目款项 各回各家 */
    if (name === "loans") setLoanTab(sub);
  }
  if (!id) return;
  /* 目标藏在自己页面里的某个窗口后面时，先切到那个窗口，否则节点还没渲染 */
  if (name === "deposits") {
    const inv = (state.investments || []).filter(function (x) { return x.id === id; })[0];
    setDepTab(inv ? "invest" : "dep");
  }
  if (name === "holdings") {
    const h = state.holdings.filter(function (x) { return x.id === id; })[0];
    if (h && h.kind === "stock") setHoldTab("stock");
    else if (h) setHoldTab("fund");
  }
  const el = document.querySelector('#view-' + name + ' [data-id="' + id + '"]');
  if (!el) return;
  const head = el.querySelector("[data-fold]");
  if (head && !el.classList.contains("is-open")) toggleFold(head.dataset.fold, id, el);
  cancelTopScroll();
  try { el.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { try { el.scrollIntoView(); } catch (e2) { /* 老浏览器 */ } }
  /* 连着点同一条也要再闪：先把 class 摘掉、强制重排再加回去 */
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
  clearTimeout(el._flashTimer);
  el._flashTimer = setTimeout(function () { el.classList.remove("flash"); }, 2300);
}
function switchTab(name) {
  if (!VIEW_ELS.length || !VIEW_ELS[0].isConnected) cacheFrameNodes();
  for (let i = 0; i < VIEW_ELS.length; i++) {
    const on = VIEW_ELS[i].id === "view-" + name;
    if (VIEW_ELS[i].hidden === on) VIEW_ELS[i].hidden = !on;
  }
  for (let i = 0; i < TAB_BTNS.length; i++) {
    const b = TAB_BTNS[i];
    const want = b.dataset.tab === name ? "true" : "false";
    if (b.getAttribute("aria-selected") !== want) b.setAttribute("aria-selected", want);
  }
  /* 这一页在后台被标脏过就现在补画一次（懒渲染的入口，保证切过去看到的是最新数据） */
  if (typeof dirtyViews !== "undefined" && dirtyViews.indexOf(name) >= 0) paintView(name);
  /* 回顶放到下一帧：smooth 滚动在点击这一帧里要 2~4ms（Chrome 要建滚动动画），
     而「先读一下 window.scrollY 再决定要不要滚」更贵——刚改完 hidden，读 scrollY
     会强制同步重算样式和布局，实测 3.4ms。索性无条件排到 rAF 里，视觉上一样滑回顶部。
     用递增的令牌作废这次回顶：gotoCard / 资产分布跳转这类「切过去再滚到某张卡」的流程
     会调 cancelTopScroll()，否则下一帧的回顶会把卡片滚动顶掉。 */
  const myTok = ++topScrollTok;
  requestAnimationFrame(function () {
    if (myTok !== topScrollTok) return;
    try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch (e) { window.scrollTo(0, 0); }
  });
}
document.addEventListener("click", function (e) {
  /* 收益日历里的月份切换 / 选日 / 跳月 */
  const cal = e.target.closest("[data-cal]");
  if (cal && $("#calBody")) {
    const k = cal.dataset.cal;
    if (k === "prev") calShiftMonth(-1);
    else if (k === "next") calShiftMonth(1);
    else if (k === "day") { calPick = cal.dataset.date; paintCal(); }
    else if (k === "ym") { calCursor = String(cal.dataset.ym).slice(0, 7); calPick = ""; paintCal(); }
    else if (k === "year") { calCursor = String(cal.dataset.year) + "-01"; calPick = ""; paintCal(); }
    return;
  }

  /* 追投：改 / 删 */
  const ad = e.target.closest("[data-addon]");
  if (ad) {
    const v = String(ad.dataset.addon || ""), op = v.split(":")[0], aid = v.slice(op.length + 1);
    const iid = ad.dataset.id;
    if (op === "edit") openAddonForm(iid, aid);
    else if (op === "del") {
      const it = findInvest(iid);
      if (it) {
        it.addons = (it.addons || []).filter(function (x) { return x.id !== aid; });
        it.updatedAt = Date.now();
        commit();
        toast("已删除这笔追投");
        setTimeout(function () { openAddonForm(iid); }, 80);   /* 立刻刷新，别等用户再点开 */
      }
    }
    return;
  }
  /* 照片：查看 / 下载 / 删除 */
  const ph = e.target.closest("[data-photo]");
  if (ph) {
    const v = String(ph.dataset.photo || ""), op = v.split(":")[0], pid = v.slice(op.length + 1);
    const iid = ph.dataset.id || "";
    const pkind = ph.dataset.kind || "invest";     /* 借出 / 借入 / 项目款项 共用一套照片逻辑 */
    if (op === "view") openPhotoView(iid, pid, pkind);
    else if (op === "prev" || op === "next") {
      const it2 = findPhotoRec(pkind, iid);
      const ps = it2 ? (it2.photos || []) : [];
      const cur = ps.map(function (x) { return x.id; }).indexOf(String(ph.dataset.cur || ""));
      if (cur >= 0 && ps.length > 1) {
        const n = (cur + (op === "next" ? 1 : ps.length - 1)) % ps.length;
        openPhotoView(iid, ps[n].id, pkind);
      }
    } else if (op === "down") downloadPhoto(iid, pid, pkind);
    else if (op === "downall") downloadAllPhotos(iid, pkind);
    else if (op === "del") deleteInvestPhoto(iid, pid, pkind);
    else if (op === "open") openPhotoSheet(iid, pkind);
    return;
  }

  /* 持仓买卖流水：列表 / 更正 / 删除 */
  const txEl = e.target.closest("[data-tx]");
  if (txEl) {
    const v = String(txEl.dataset.tx || ""), op = v.split(":")[0], tid = v.slice(op.length + 1);
    const hid = txEl.dataset.id || (txEl.closest("[data-id]") && txEl.closest("[data-id]").dataset.id) || "";
    if (op === "edit") openTxForm(hid, tid);
    else if (op === "del") deleteTx(hid, tid);
    return;
  }
  /* 银行卡明细 */
  const bankEl = e.target.closest("[data-bank]");
  if (bankEl) {
    const v = String(bankEl.dataset.bank || ""), op = v.split(":")[0], bid = v.slice(op.length + 1);
    if (op === "manage") openBankCards();
    else if (op === "add") openBankCardForm(null);
    else if (op === "edit") openBankCardForm(bid);
    else if (op === "del") deleteBankCard(bid);
    return;
  }

  /* 投资汇总格（总览 / 存款页） */
  const invSum = e.target.closest("[data-invsum]");
  if (invSum) {
    if (invSum.dataset.invsum === "divd") openInvestDivd();
    else openInvestSummary(invSum.dataset.invsum);
    return;
  }

  /* 投资 */
  const il = e.target.closest("[data-investlist]");
  if (il) {
    const which = il.dataset.investlist;
    if (which === "backed") openInvestBacked();
    else if (which === "divd") openInvestDivd();
    else openInvestUnbacked();
    return;
  }
  const rp = e.target.closest("[data-repay]");
  if (rp) { openInvestRepayForm(rp.dataset.repay, rp.dataset.rid || null); return; }
  const rd = e.target.closest("[data-repaydel]");
  if (rd) {
    const it0 = findInvest(rd.dataset.repaydel), rid0 = rd.dataset.rid;
    const rec0 = it0 && (it0.repays || []).filter(function (x) { return x.id === rid0; })[0];
    if (!it0 || !rec0) { toast("这笔回款已经不在了"); return; }
    if (!confirm("删掉这笔回款？会从账户里扣回 " + moneyFull(rec0.amount))) return;
    it0.repays = (it0.repays || []).filter(function (x) { return x.id !== rid0; });
    it0.updatedAt = Date.now();
    /* 先撤流水（按反方向退现金），找不到流水才用金额兜底 */
    if (!removeCashFlows("investRepay", rid0, "")) cashDelta(-num(rec0.amount), rec0.cashAccount);
    commit(); render();
    toast("已删回款 " + money(rec0.amount));
    return;
  }
  const inv = e.target.closest("[data-invest]");
  if (inv) {
    const k = inv.dataset.invest, iid = inv.dataset.id, did = inv.dataset.did;
    if (k === "add") openInvestmentForm(null);
    else if (k === "edit") openInvestmentForm(iid);
    else if (k === "del") { const it = findInvest(iid); if (it) confirmDeleteInvest(it); }
    else if (k === "divs") openInvestDivList(iid);
    else if (k === "addon") openAddonForm(iid, null);
    else if (k === "photos") openPhotoSheet(iid);
    else if (k === "repay") openInvestRepayList(iid);
    else if (k === "divadd") openInvestDivForm(iid, null);
    else if (k === "divedit") openInvestDivForm(iid, did);
    else if (k === "divdel") {
      const it = findInvest(iid);
      if (it) {
        const dv = (it.dividends || []).filter(function (x) { return x.id === did; })[0];
        /* 先撤流水（每条按反方向退现金）；找不到流水（老数据）才用分红金额兜底 */
        const n = removeCashFlows("invest", did, "投资分红 · ");
        if (!n && dv) {
          cashDelta(-num(dv.amount) * fxRateFor(dv.currency || "CNY", dv.fxRate), dv.cashAccount);
        }
        it.dividends = (it.dividends || []).filter(function (x) { return x.id !== did; });
        it.updatedAt = Date.now();
        commit();
        toast(n ? "已删除这笔分红，收支记录也一起撤了" : "已删除这笔分红");
      }
    }
    return;
  }

  /* 存款页的到期提示条 */
  if (e.target.closest("#depDue")) { openDepDue(); return; }

  /* 持仓页的汇总格：切到对应的窗口 */
  const ht = e.target.closest("[data-holdtab]");
  if (ht) { setHoldTab(ht.dataset.holdtab); return; }

  /* 借款页的统计格：打开明细弹窗 */
  const lstat = e.target.closest("[data-loan]");
  if (lstat) { openLoanDetail(lstat.dataset.loan); return; }

  /* 总览里的统计格 / 图例：跳到对应的页签。放在 data-tab 之前，两者不会同时命中 */
  const go = e.target.closest("[data-goto]");
  if (go) { gotoSection(go.dataset.goto, go.dataset.gotoId, go.dataset.gotoSub); return; }

  const cashAdd = e.target.closest("[data-cash]");
  if (cashAdd) { openCashEntryForm(); return; }
  const staleEl = e.target.closest("[data-stalem]");
  if (staleEl) {
    uiFold.staleM = num(staleEl.getAttribute("data-stalem"));
    saveFold();
    renderOverview();
    openInvestSummary("stale");
    return;
  }
  if (e.target.closest("[data-cashmore]")) { cashLogLimit += 50; renderCashLogPage(); return; }
  if (e.target.closest("[data-cashtransfer]")) { openCashTransfer(); return; }
  const cashDel = e.target.closest("[data-cashlog]");
  if (cashDel) { deleteCashLog(cashDel.getAttribute("data-cashlog")); return; }
  /* 收支记录：点整行看详情（锁定的记录没有删除按钮，只能看） */
  /* 点「展开/收回」的那一小块只切换文字，不要顺带打开详情 */
  const expHit = e.target.closest(".expandable");
  if (expHit) { expHit.classList.toggle("is-open"); return; }
  const cashView = e.target.closest("[data-cashview]");
  if (cashView) { openCashLogDetail(cashView.getAttribute("data-cashview")); return; }

  const tab = e.target.closest("[data-tab]");
  if (tab) { switchTab(tab.dataset.tab); return; }

  const fold = e.target.closest("[data-fold]");
  if (fold && !e.target.closest("button")) {
    const host = fold.closest("[data-id]");
    if (host) { toggleFold(fold.dataset.fold, host.dataset.id, host); return; }
  }

  const add = e.target.closest("[data-add]");
  if (add) {
    const k = add.dataset.add;
    if (k === "dep") openDepositForm(null);
    else if (k === "loan") openLoanForm(null);
    else openHoldingForm(null, k === "cur" ? holdTabNow() : k);
    return;
  }
  // ---- 分红记录 ----
  const dmode = e.target.closest("[data-divmode]");
  if (dmode) {
    const hh = state.holdings.find(x => x.id === dmode.dataset.hid);
    if (hh) {
      hh.divMode = dmode.value === "reinvest" ? "reinvest" : "cash";
      save();
      toast("默认分红方式：" + (hh.divMode === "reinvest" ? "红利再投资" : "现金分红"));
      renderHoldings();
    }
    return;
  }
  const dadd = e.target.closest("[data-divadd]");
  if (dadd) { openDividendForm(dadd.dataset.hid, null, dadd.dataset.divadd); return; }
  const dact = e.target.closest("[data-divact]");
  if (dact) {
    const row = dact.closest("[data-divid]");
    const hid = row && row.dataset.hid;
    const did = row && row.dataset.divid;
    if (hid && did) {
      const a2 = dact.dataset.divact;
      if (a2 === "edit") openDividendForm(hid, did);
      else if (a2 === "convert") openConvertReinvest(hid, did);
      else if (a2 === "del") {
        const hh = state.holdings.find(x => x.id === hid);
        const rec = hh && (hh.dividends || []).find(x => x.id === did);
        if (rec) {
          Sheet.open("删除分红", '<p class="hint">确认删除 ' + esc(rec.exDate) + " 的这笔" +
            DIV_LABEL[rec.type] + "？" + (rec.type === "bonus" ? "份额" :
              (rec.type === "reinvest" ? "份额与成本" : "现金与已实现盈亏")) +
            "会一并回滚，撤销后不可恢复。</p>", function () {
              applyDividend(hh, rec, -1);
              hh.dividends = hh.dividends.filter(x => x.id !== did);
              commit();
              toast("已删除并回滚");
              return true;
            }, "删除");
        }
      }
    }
    return;
  }
  const tr = e.target.closest("[data-trace]");
  if (tr) { restoreTrace(tr.getAttribute("data-trace")); return; }
  const td = e.target.closest("[data-trdel]");
  if (td) {
    state.trace = (state.trace || []).filter(function (x) { return x.id !== td.getAttribute("data-trdel"); });
    commit();
    renderTrace();
    return;
  }
  const overwrite = e.target.closest("[data-overwrite]");
  if (overwrite) {
    const txt = pendingSync && pendingSync.text;
    if (!txt) { toast("来源已失效，请重新选择文件"); return; }
    pendingSync = null;
    Sheet.close();
    setTimeout(function () { applyImport(txt); }, 240);
    return;
  }
  const fprice = e.target.closest("[data-fetch-price]");
  if (fprice) {
    e.preventDefault();
    const form = fprice.closest("form");
    if (!form) return;
    const dateEl = form.querySelector('input[name="date"]');
    const priceEl = form.querySelector('input[name="price"]');
    const old = fprice.textContent;
    fprice.disabled = true;
    fprice.textContent = "查询中…";
    fetchExPrice(fprice.dataset.kind, fprice.dataset.code, dateEl ? dateEl.value : todayISO()).then(function (r) {
      if (priceEl) {
        priceEl.value = String(r.price);
        priceEl.dispatchEvent(new Event("input", { bubbles: true }));
      }
      fprice.textContent = r.moneyFund ? "货币基金净值 1.0000"
        : (r.exact ? "已取到 " + r.date + " 的 " + r.price : "当日休市，取 " + r.date + " 的 " + r.price);
      toast(r.moneyFund ? "货币基金净值恒为 1，已填入 1.0000"
        : (r.exact ? "已填入 " + r.date + " 的折算价 " + r.price : "该日休市，已按 " + r.date + " 的 " + r.price + " 折算"));
      setTimeout(function () { fprice.disabled = false; fprice.textContent = old; }, 1800);
    }).catch(function (err) {
      fprice.disabled = false;
      fprice.textContent = old;
      toast("取价失败：" + (err && err.message ? err.message : "网络错误"));
    });
    return;
  }

  const rdel = e.target.closest("[data-repdel]");
  if (rdel) {
    const host = rdel.closest("[data-id]");
    const lid = host && host.dataset.id;
    /* 借入的还款行也在同一个列表里：只查 loans 会「点了没反应」 */
    const l0 = state.loans.find(x => x.id === lid) || (state.borrowings || []).find(x => x.id === lid);
    const rec = l0 && (l0.repayments || []).find(x => x.id === rdel.getAttribute("data-repdel"));
    if (l0 && rec) {
      const isP = rec.kind !== "interest";
      Sheet.open(isP ? "撤销这笔还款" : "撤销这笔利息", '<p class="hint">确认删除 ' + esc(rec.date) + " 的" +
        (isP ? "还款本金 <b>" : "已付利息 <b>") + money(rec.amount) +
        "</b>？删除后未还本金和应计利息会重新计算，无法撤销。</p>", function () {
          /* 已经删过就直接返回，避免重复回退现金 */
          if (!(l0.repayments || []).some(x => x.id === rec.id)) return true;
          l0.repayments = l0.repayments.filter(x => x.id !== rec.id);
          /* 先撤自动流水（含利息那条）；老数据没有流水才按方向兜底退 */
          if (!removeCashFlows("loan", rec.id, "")) {
            const isBorrow = (state.borrowings || []).some(x => x.id === l0.id);
            cashDelta((isBorrow ? 1 : -1) * num(rec.amount), l0.cashAccount);
          }
          touchRec(l0);
          commit();
          toast(isP ? "已撤销这笔还款" : "已撤销这笔利息");
          return true;
        }, "撤销");
    }
    return;
  }

  const redit = e.target.closest("[data-repedit]");
  if (redit) {
    const host = redit.closest("[data-id]");
    const lid = host && host.dataset.id;
    const l0 = state.loans.find(x => x.id === lid) || (state.borrowings || []).find(x => x.id === lid);
    const rec = l0 && (l0.repayments || []).find(x => x.id === redit.getAttribute("data-repedit"));
    if (l0 && rec) openRepayForm(lid, rec.id);
    return;
  }

  /* 借出 / 借入 / 项目款项 列表里的「编辑」用的是 data-edit + data-kind，
     之前没有对应分支 → 点了完全没反应 */
  if (e.target.closest("[data-duedays]")) { openDueDays(); return; }
  const edEl = e.target.closest("[data-edit]");
  if (edEl) {
    const eid = edEl.dataset.edit, ek = edEl.dataset.kind;
    if (ek === "loan") openLoanForm(eid);
    else if (ek === "borrow") openBorrowForm(eid);
    else if (ek === "collect") openCollectForm(eid);
    else if (ek === "deposit") openDepositForm(eid);
    return;
  }
  const act = e.target.closest("[data-act]");
  if (act) {
    const host = act.closest("[data-id]");
    const id = host && host.dataset.id;
    const a = act.dataset.act;
    /* 借入、项目款项也各有自己的表单：漏掉就会掉进 openHoldingForm(id)，
       id 对不上任何持仓 → 什么都不发生（「编辑点了没反应」就是这里） */
    const kind = state.loans.some(x => x.id === id) ? "loan"
      : ((state.borrowings || []).some(x => x.id === id) ? "borrow"
      : ((state.collections || []).some(x => x.id === id) ? "collect"
      : (state.deposits.some(x => x.id === id) ? "deposit" : "holding")));
    if (a === "edit") {
      if (kind === "loan") openLoanForm(id);
      else if (kind === "borrow") openBorrowForm(id);
      else if (kind === "collect") openCollectForm(id);
      else if (kind === "deposit") openDepositForm(id);
      else openHoldingForm(id);
    }
    else if (a === "addrep") { openRepayForm(id, null, "principal"); }
    else if (a === "addint") { openRepayForm(id, null, "interest"); }
    else if (a === "div") { openDividend(id); }
    else if (a === "del") {
      const label = kind === "loan"
        ? ("借给 " + ((state.loans.find(x => x.id === id) || {}).borrower || "未填借款人"))
        : (kind === "deposit"
          ? (function () { const it = state.deposits.find(x => x.id === id) || {}; return (it.bank || "") + (it.product ? " " + it.product : ""); })()
          : (function () { const it = state.holdings.find(x => x.id === id) || {}; return it.name || it.code || ""; })());
      Sheet.open("删除记录", '<p class="hint">确认删除「' + esc(label) + "」？" +
        (kind === "loan" ? "这笔借款下面的还款记录会一起删除，" : "") + "删除后不可恢复。</p>",
        function () {
          if (kind === "loan") {
            const gone = state.loans.find(x => x.id === id);
            if (gone) cashDelta(Math.max(0, loanCalc(gone).balance), gone.cashAccount);   /* 删掉借款 → 没还的本金回到现金 */
            state.loans = state.loans.filter(x => x.id !== id);
          }
          else if (kind === "deposit") state.deposits = state.deposits.filter(x => x.id !== id);
          else state.holdings = state.holdings.filter(x => x.id !== id);
          commit(); toast("已删除"); return true;
        }, "删除");
    }
    else if (a === "buy") openTrade(id, "buy");
    else if (a === "sell") openTrade(id, "sell");
    else if (a === "tx") openTxList(id);
    else if (a === "price") openPrice(id);
    else if (a === "refresh") refreshHolding(id, false, true);
    return;
  }
});
/* 键盘：Enter / 空格 展开收起（role="button" 的等价语义） */
document.addEventListener("keydown", function (e) {
  if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
  const ivSumEl = e.target && e.target.closest && e.target.closest("[data-invsum]");
  if (ivSumEl) { e.preventDefault(); openInvestSummary(ivSumEl.dataset.invsum); return; }
  const lstatEl = e.target && e.target.closest && e.target.closest("[data-loan]");
  if (lstatEl) { e.preventDefault(); openLoanDetail(lstatEl.dataset.loan); return; }
  const goEl = e.target && e.target.closest && e.target.closest("[data-goto]");
  if (goEl) { e.preventDefault(); gotoSection(goEl.dataset.goto, goEl.dataset.gotoId, goEl.dataset.gotoSub); return; }
  const head = e.target && e.target.closest && e.target.closest("[data-fold]");
  if (!head) return;
  if (e.target.closest("button")) return;   /* 表单按钮的 Enter 走自己的 click，别连带折叠 */
  e.preventDefault();
  const host = head.closest("[data-id]");
  if (host) toggleFold(head.dataset.fold, host.dataset.id, host);
});
$("#btnIncomeCal").addEventListener("click", openIncomeCal);
$("#btnRefreshAll").addEventListener("click", function () { refreshAll(false, true); });
const btnBatchNav = $("#btnBatchNav");
if (btnBatchNav) btnBatchNav.addEventListener("click", function () { openBatchNav(); });
$("#btnExport").addEventListener("click", exportJSON);
$("#btnCopy").addEventListener("click", copyBackup);
$("#btnImportFile").addEventListener("click", () => $("#fileInput").click());
$("#btnImportText").addEventListener("click", function () {
  Sheet.open("粘贴同步", '<div class="field"><label>备份 JSON</label>' +
    '<textarea name="t" rows="9" placeholder="粘贴之前导出的 JSON 内容" style="font-size:12px;font-family:ui-monospace,monospace"></textarea></div>' +
    '<p class="hint">解析后先给你看合并预览，不会直接写入。</p>',
    function (d) {
      const t = String(d.t || "").trim();
      if (!t) { toast("内容为空"); return false; }
      setTimeout(function () { openSyncPreview(t, "粘贴的内容"); }, 30);
      return true;
    }, "解析");
});
$("#fileInput").addEventListener("change", function (e) {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = function () { openSyncPreview(String(reader.result || ""), "文件：" + f.name); };
  reader.onerror = function () { toast("读取文件失败"); };
  reader.readAsText(f, "utf-8");
  e.target.value = "";
});
$("#btnLinkFile").addEventListener("click", function () { $("#linkInput").click(); });
$("#btnWriteBack").addEventListener("click", writeBackLink);
$("#linkInput").addEventListener("change", function (e) {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = function () { bindLink(String(reader.result || ""), f.name); };
  reader.onerror = function () { toast("读取文件失败"); };
  reader.readAsText(f, "utf-8");
  e.target.value = "";
});
$("#autoEnabled").addEventListener("change", function (e) {
  state.settings.autoRefresh = !!e.target.checked;
  save();
  renderRefreshStatus();
  if (e.target.checked) { nextAutoAt = 0; autoRefreshTick(); }
  toast(e.target.checked ? "自动刷新已开启" : "自动刷新已关闭");
});
$("#autoMinutes").addEventListener("change", function (e) {
  const v = Number(e.target.value);
  state.settings.refreshMinutes = [1, 5, 15, 30].indexOf(v) >= 0 ? v : 5;
  save();
  nextAutoAt = 0;
  renderRefreshStatus();
  toast("刷新间隔：" + state.settings.refreshMinutes + " 分钟");
});
$("#btnRefreshNow").addEventListener("click", function () { refreshAll(false, true); });
document.addEventListener("visibilitychange", function () {
  if (document.hidden) { nextAutoAt = 0; renderRefreshStatus(); return; }
  if (lockEl) return;
  nextAutoAt = 0;
  autoRefreshTick();          // 回到前台立即补拉一次
  /* 收益日历：回到前台重算一次（跨天后金额会变） */
  refreshCalIfOpen();
  /* 外币投资：汇率超过 12 小时就补拉一次，拉不到保留旧值 */
  if (typeof haveForeignInvest === "function" && haveForeignInvest()) {
    fetchFxRates().then(function () { render(); }).catch(function () { /* 离线时静默保留旧汇率 */ });
  }
});
$("#bkEnabled").addEventListener("change", function (e) {
  state.settings.backup.enabled = !!e.target.checked;
  save();
  renderBackups();
  toast(e.target.checked ? "自动备份已开启" : "自动备份已关闭");
  if (e.target.checked) maybeSnapshot("manual");
});
$("#bkMax").addEventListener("change", function (e) {
  const v = Number(e.target.value);
  state.settings.backup.max = [5, 10, 20, 50].indexOf(v) >= 0 ? v : 10;
  save();
  const b = loadBackups();
  trimBackups(b);
  saveBackups(b);
  renderBackups();
  toast("最多保留 " + bkMax() + " 份");
});
$("#btnSnapshotNow").addEventListener("click", function () {
  const before = loadBackups().items.length;
  maybeSnapshot("manual");
  toast(loadBackups().items.length > before ? "已生成一份备份" : "数据没有变化，未新增备份");
});
$("#bkList").addEventListener("click", function (e) {
  const btn = e.target.closest("[data-bk]");
  if (!btn) return;
  const id = btn.getAttribute("data-id");
  if (btn.getAttribute("data-bk") === "restore") restoreBackup(id);
  else exportBackup(id);
});
$("#btnSetPwd").addEventListener("click", function () { openSetPassword(false); });
$("#btnChangePwd").addEventListener("click", openChangePassword);
$("#btnDisableLock").addEventListener("click", openDisableLock);
$("#btnLockNow").addEventListener("click", function () { lockNow(); });
$("#idleSel").addEventListener("change", function (e) {
  sec().idleMs = [0, 30000, 300000, 3600000].indexOf(Number(e.target.value)) >= 0 ? Number(e.target.value) : 30000;
  save();
  toast("已设为：" + e.target.options[e.target.selectedIndex].text + "后重新上锁");
});
$("#btnDemo").addEventListener("click", loadDemo);
$("#btnClear").addEventListener("click", clearAll);
$("#basisSeg").addEventListener("change", function (e) {
  if (e.target.name !== "basis") return;
  state.settings.basis = Number(e.target.value) === 360 ? 360 : 365;
  commit();
  toast("计息基准已切换为 " + state.settings.basis + " 天");
});
$("#depSeg").addEventListener("change", function (e) {
  if (e.target.name !== "depTab") return;
  setDepTab(e.target.value);
});
/* 折叠：卡片右上角那个箭头，收的是「当前这一窗」——基金 / 股票各记各的，定存 / 现金 / 投资也是 */
$("#foldHold").addEventListener("click", function () { toggleCollapse("hold"); });
$("#foldDep").addEventListener("click", function () { toggleCollapse(depTabNow()); });
$("#btnHidden").addEventListener("click", openHiddenList);
/* 一键全放回来：隐藏得多了逐条勾太累 */
document.addEventListener("click", function (e) {
  const all = e.target && e.target.closest && e.target.closest("[data-hide-all]");
  if (!all) return;
  let n = 0;
  HIDDEN_GROUPS.forEach(function (g) {
    (state[g.k] || []).forEach(function (x) { if (x.hidden) { x.hidden = false; n++; } });
  });
  if (!n) { toast("没有隐藏的记录"); return; }
  commit();
  toast("已放回 " + n + " 条");
  setTimeout(openHiddenList, 300);
});
/* 勾选 / 取消勾选 = 显示 / 隐藏 */
document.addEventListener("change", function (e) {
  const box = e.target && e.target.closest && e.target.closest("[data-hide]");
  if (!box) return;
  const pair = String(box.getAttribute("data-hide")).split(":");
  const kind = pair[0], id = pair.slice(1).join(":");
  const rec = (state[kind] || []).filter(function (x) { return x.id === id; })[0];
  if (!rec) { toast("这条记录已经不在了"); return; }
  rec.hidden = !box.checked;
  commit();
  toast(rec.hidden ? "已隐藏这一条（不计入任何合计）" : "已放回来（重新计入合计）");
});
$("#holdSeg").addEventListener("change", function (e) {
  if (e.target.name !== "holdTab") return;
  setHoldTab(e.target.value);
});
$("#themeSeg").addEventListener("change", function (e) {
  if (e.target.name !== "theme") return;
  setTheme(e.target.value);
  toast("外观已切换为「" + THEME_LABEL[state.settings.theme] + "」");
});
/* 选「跟随系统」时，系统在深浅之间切换要立刻跟着变 */
function watchSystemTheme() {
  if (!window.matchMedia) return;
  try {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = function () { if (((state.settings && state.settings.theme) || "auto") === "auto") applyTheme(); };
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else if (mq.addListener) mq.addListener(onChange);
  } catch (e) { /* 老浏览器没有 matchMedia 就算了，首屏那段已经定过主题 */ }
}


/* ============ 应用锁：PBKDF2-HMAC-SHA256 ============ */
/* 浏览器有 WebCrypto 就用原生 PBKDF2（快），没有就走下面的纯 JS 实现；
   两条路径输出同一种 PBKDF2-HMAC-SHA256 十六进制，可互相校验。 */
const SHA256 = (function () {
  const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
  return function sha256(bytes) {
    const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
    const l = bytes.length;
    const buf = new Uint8Array((((l + 8) >> 6) + 1) << 6);
    buf.set(bytes);
    buf[l] = 0x80;
    const dv = new DataView(buf.buffer);
    const bits = l * 8;
    dv.setUint32(buf.length - 8, Math.floor(bits / 4294967296));
    dv.setUint32(buf.length - 4, bits >>> 0);
    const w = new Uint32Array(64);
    for (let i = 0; i < buf.length; i += 64) {
      for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4);
      for (let j = 16; j < 64; j++) {
        const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
        const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
        w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let j = 0; j < 64; j++) {
        const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[j] + w[j]) >>> 0;
        const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    const out = new Uint8Array(32), od = new DataView(out.buffer);
    for (let i = 0; i < 8; i++) od.setUint32(i * 4, H[i]);
    return out;
  };
})();
function hmacSha256(key, msg) {
  let k = key;
  if (k.length > 64) k = SHA256(k);
  const kp = new Uint8Array(64); kp.set(k);
  const inner = new Uint8Array(64 + msg.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) { inner[i] = kp[i] ^ 0x36; outer[i] = kp[i] ^ 0x5c; }
  inner.set(msg, 64);
  outer.set(SHA256(inner), 64);
  return SHA256(outer);
}
function utf8(str) { return new TextEncoder().encode(str); }
function toHex(u8) { let o = ""; for (let i = 0; i < u8.length; i++) o += (u8[i] < 16 ? "0" : "") + u8[i].toString(16); return o; }
function pbkdf2Raw(pwd, salt, iter) {
  const pw = utf8(pwd), sa = utf8(salt);
  const blk = new Uint8Array(sa.length + 4);
  blk.set(sa);
  new DataView(blk.buffer).setUint32(sa.length, 1);
  let u = hmacSha256(pw, blk);
  const out = u.slice();
  for (let n = 1; n < iter; n++) {
    u = hmacSha256(pw, u);
    for (let j = 0; j < out.length; j++) out[j] ^= u[j];
  }
  return out;
}
/* 零分配 PBKDF2-HMAC-SHA256（32 字节输出）：与 pbkdf2Raw 逐位相同，
   但把 SHA256/HMAC 的缓冲区提出来复用。密码派生不降迭代（仍是 sec().iter 次），
   去掉的是每次 HMAC 都 new 三四个 Uint8Array 带来的 GC 抖动；
   非安全上下文（http://NAS-IP）没有 WebCrypto，这条路径就是解锁 einzige 瓶颈。 */
function makePbkdf2Fast() {
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  const H0 = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const H = new Uint32Array(8), w = new Uint32Array(64), buf = new Uint8Array(256), dv = new DataView(buf.buffer);
  function core(msg, len, out) {
    const bl = (((len + 8) >> 6) + 1) << 6;
    buf.fill(0, 0, bl); buf.set(msg.subarray(0, len)); buf[len] = 0x80;
    const bits = len * 8;
    dv.setUint32(bl - 8, Math.floor(bits / 4294967296)); dv.setUint32(bl - 4, bits >>> 0);
    H.set(H0);
    for (let i = 0; i < bl; i += 64) {
      for (let j = 0; j < 16; j++) w[j] = dv.getUint32(i + j * 4);
      for (let j = 16; j < 64; j++) {
        const x = w[j-15], y = w[j-2];
        const s0 = ((x>>>7)|(x<<25)) ^ ((x>>>18)|(x<<14)) ^ (x>>>3);
        const s1 = ((y>>>17)|(y<<15)) ^ ((y>>>19)|(y<<13)) ^ (y>>>10);
        w[j] = (w[j-16] + s0 + w[j-7] + s1) >>> 0;
      }
      let a=H[0],b=H[1],c=H[2],d=H[3],e=H[4],f=H[5],g=H[6],h=H[7];
      for (let j = 0; j < 64; j++) {
        const s1 = ((e>>>6)|(e<<26)) ^ ((e>>>11)|(e<<21)) ^ ((e>>>25)|(e<<7));
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + s1 + ch + K[j] + w[j]) >>> 0;
        const s0 = ((a>>>2)|(a<<30)) ^ ((a>>>13)|(a<<19)) ^ ((a>>>22)|(a<<10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (s0 + maj) >>> 0;
        h=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;
      }
      H[0]=(H[0]+a)>>>0;H[1]=(H[1]+b)>>>0;H[2]=(H[2]+c)>>>0;H[3]=(H[3]+d)>>>0;
      H[4]=(H[4]+e)>>>0;H[5]=(H[5]+f)>>>0;H[6]=(H[6]+g)>>>0;H[7]=(H[7]+h)>>>0;
    }
    const od = new DataView(out.buffer, out.byteOffset, 32);
    for (let i = 0; i < 8; i++) od.setUint32(i*4, H[i]);
  }
  const inner = new Uint8Array(192), outer = new Uint8Array(192), d1 = new Uint8Array(32);
  const kp = new Uint8Array(64), pwHash = new Uint8Array(32), out = new Uint8Array(32), u = new Uint8Array(32), blk = new Uint8Array(96);
  return function pbkdf2(pwd, salt, iter) {
    const pw = new TextEncoder().encode(pwd), sa = new TextEncoder().encode(salt);
    if (pw.length > 64) { core(pw, pw.length, pwHash); pw = pwHash; }
    for (let i = 0; i < 64; i++) { const k = i < pw.length ? pw[i] : 0; kp[i] = k; }
    for (let i = 0; i < 64; i++) { inner[i] = kp[i] ^ 0x36; outer[i] = kp[i] ^ 0x5c; }
    blk.set(sa); new DataView(blk.buffer).setUint32(sa.length, 1);
    /* 第一次 HMAC(pw, salt||1) */
    inner.set(blk.subarray(0, sa.length+4), 64); core(inner, 64 + sa.length + 4, d1);
    outer.set(d1, 64); core(outer, 96, u);
    out.set(u);
    for (let n = 1; n < iter; n++) {
      inner.set(u, 64); core(inner, 96, d1);
      outer.set(d1, 64); core(outer, 96, u);
      for (let j = 0; j < 32; j++) out[j] ^= u[j];
    }
    return out;
  };
}

function hasSubtle() {
  return !!(window.crypto && window.crypto.subtle && window.crypto.subtle.importKey && window.isSecureContext !== false);
}
let PW_WORKER = null, PW_WORKER_SEQ = 0, PW_WORKER_PENDING = {};
function pwWorkerFail(err) {
  Object.keys(PW_WORKER_PENDING).forEach(function (k) { PW_WORKER_PENDING[k].reject(err); });
  PW_WORKER_PENDING = {};
  PW_WORKER = null;
}
function pbkdf2InWorker(pwd, salt, iter) {
  return new Promise(function (resolve, reject) {
    if (!PW_WORKER) {
      try {
        const src = "var pb=(" + makePbkdf2Fast.toString() + ")();\n" +
          "var hex=function(u){var o='';for(var i=0;i<u.length;i++)o+=(u[i]<16?'0':'')+u[i].toString(16);return o;};\n" +
          "self.onmessage=function(e){var d=e.data;try{self.postMessage({id:d.id,hex:hex(pb(d.p,d.s,d.i))});}" +
          "catch(err){self.postMessage({id:d.id,error:String(err)});}};";
        const url = URL.createObjectURL(new Blob([src], { type: "text/javascript" }));
        PW_WORKER = new Worker(url);
        try { URL.revokeObjectURL(url); } catch (e) {}
        PW_WORKER.onmessage = function (e) {
          const d = e.data, p = PW_WORKER_PENDING[d.id];
          if (!p) return;
          delete PW_WORKER_PENDING[d.id];
          if (d.error) p.reject(new Error(d.error)); else p.resolve(d.hex);
        };
        PW_WORKER.onerror = function (e) { pwWorkerFail(new Error("worker error")); };
      } catch (e) { return reject(e); }
    }
    const id = ++PW_WORKER_SEQ;
    PW_WORKER_PENDING[id] = { resolve: resolve, reject: reject };
    try { PW_WORKER.postMessage({ id: id, p: pwd, s: salt, i: iter }); }
    catch (e) { delete PW_WORKER_PENDING[id]; reject(e); }
  });
}
function deriveHash(pwd, salt, iter) {
  if (!hasSubtle()) {
    /* 非安全上下文：WebCrypto 不可用。先用后台线程跑零分配 PBKDF2；
       worker 建不起来（极老浏览器/受限 webview）就退回主线程，输出相同 */
    return pbkdf2InWorker(pwd, salt, iter).catch(function () {
      return toHex(makePbkdf2Fast()(pwd, salt, iter));
    });
  }
  if (hasSubtle()) {
    return window.crypto.subtle.importKey("raw", utf8(pwd), "PBKDF2", false, ["deriveBits"])
      .then(function (k) {
        return window.crypto.subtle.deriveBits(
          { name: "PBKDF2", salt: utf8(salt), iterations: iter, hash: "SHA-256" }, k, 256);
      })
      .then(function (bits) { return toHex(new Uint8Array(bits)); })
      .catch(function () { return toHex(pbkdf2Raw(pwd, salt, iter)); });
  }
  return Promise.resolve(toHex(pbkdf2Raw(pwd, salt, iter)));
}
function randomSalt() {
  const b = new Uint8Array(16);
  if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  return toHex(b);
}
function safeEqual(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/* ============ 应用锁：状态与流程 ============ */
const LOCK_BYPASS = "licai_lock_bypass";
const PWD_RE = /^[A-Za-z0-9]{4,32}$/;
function sec() {
  if (!state.security || typeof state.security !== "object") {
    state.security = { enabled: false, asked: false, salt: "", hash: "", iter: 150000, fails: 0, lockUntil: 0, idleMs: 30000 };
  }
  return state.security;
}
function failWait(fails) {
  if (fails < 5) return 0;
  return Math.min(30 * Math.pow(2, Math.min(fails - 5, 5)), 900) * 1000;
}
let lockEl = null, lockTimer = null;
/* 锁屏期间 .wrap 会被清空（DOM 里不能留账目）；把原始节点树暂存在内存变量里，
   校验通过后原样装回来。只存在 JS 内存里，不写 localStorage/sessionStorage。 */
/* .116 原地解锁：保存 .wrap 节点本身，不再用 innerHTML 字符串重建。
   旧做法 innerHTML="" + 字符串快照 + innerHTML=快照 会把 .wrap 里所有元素换成全新节点，
   绑在元素上的顶层监听（收益日历/刷新行情/设置页开关等）全部丢失，
   只剩绑在 document 上的委托（切页签）幸存 —— 解锁后能切页签、按钮却点了没反应。
   摘下节点再插回，事件绑定随节点一起保留，同时锁屏期间 body 里仍无账目 DOM。 */
let LOCK_NODE = null, LOCK_NEXT = null;
let bootFinished = false;

function clearLock() {
  if (lockTimer) { clearInterval(lockTimer); lockTimer = null; }
  if (lockEl) { lockEl.remove(); lockEl = null; }
}
function showLock(mode) {
  const wrap0 = document.querySelector(".wrap");
  if (wrap0 && wrap0.parentNode && !LOCK_NODE) {
    LOCK_NODE = wrap0;
    LOCK_NEXT = wrap0.nextSibling;      /* 记住原位（通常紧挨 #toastHost） */
    wrap0.parentNode.removeChild(wrap0);/* 整块摘下：节点与事件绑定都留在对象里，body 里不再有账目 DOM */
  }
  clearLock();
  try { Sheet.close(); } catch (e) {}
  document.querySelectorAll(".overlay").forEach(function (el) { el.remove(); });
  document.title = "財PFM";
  lockEl = document.createElement("div");
  lockEl.className = "lock";
  document.body.appendChild(lockEl);
  paintLock(mode || "unlock");
}
function paintLock(mode) {
  if (!lockEl) return;
  if (lockTimer) { clearInterval(lockTimer); lockTimer = null; }
  if (mode === "forgot") return paintForgot();
  const s = sec();
  const left = Math.max(0, Math.ceil((s.lockUntil - Date.now()) / 1000));
  lockEl.innerHTML =
    '<div class="lock-inner">' +
      '<div class="lock-logo" aria-hidden="true">¥</div>' +
      "<h1>財PFM</h1>" +
      '<p class="lock-sub">已加锁 · 输入密码查看账目</p>' +
      '<form class="lock-form" id="lkForm" autocomplete="off">' +
        '<input id="lkPwd" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="密码" aria-label="密码"' + (left ? " disabled" : "") + ">" +
        '<button class="btn primary lock-btn" type="submit" id="lkBtn"' + (left ? " disabled" : "") + ">" + (left ? "请等待 " + left + " 秒" : "解锁") + "</button>" +
      "</form>" +
      '<p class="lock-msg" id="lkMsg" role="alert"></p>' +
      '<button class="lock-link" type="button" id="lkForgot">忘记密码？</button>' +
      '<p class="lock-note">密码只在本机做 PBKDF2 哈希后保存，不上传、无法找回。它能挡住拿到手机随手点开的人，但挡不住能直接读取本地存储的人。</p>' +
    "</div>";
  const form = lockEl.querySelector("#lkForm");
  const pwd = lockEl.querySelector("#lkPwd");
  const msg = lockEl.querySelector("#lkMsg");
  const btn = lockEl.querySelector("#lkBtn");
  lockEl.querySelector("#lkForgot").addEventListener("click", function () { paintLock("forgot"); });
  if (left) {
    lockTimer = setInterval(function () {
      const n = Math.ceil((sec().lockUntil - Date.now()) / 1000);
      if (n <= 0) { paintLock("unlock"); return; }
      btn.textContent = "请等待 " + n + " 秒";
    }, 400);
  }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (sec().lockUntil > Date.now()) return;
    const v = pwd.value;
    if (!v) { msg.className = "lock-msg"; msg.textContent = "请输入密码"; pwd.focus(); return; }
    btn.disabled = true;
    msg.className = "lock-msg";
    msg.textContent = "正在校验…";
    setTimeout(function () { deriveHash(v, sec().salt, sec().iter).then(function (hex) {
      if (safeEqual(hex, sec().hash)) {
        sec().fails = 0; sec().lockUntil = 0;
        save();
        msg.className = "lock-msg ok";
        msg.textContent = "解锁成功，正在打开…";
        try { sessionStorage.setItem(LOCK_BYPASS, "1"); } catch (err) {}
        /* 原地解锁：一次点击就进账本。以前 reload 要让 iOS 重新拉 HTML、再串行读
           /api/health 和 /api/state，NAS 上这几步加起来比密码校验本身还慢。 */
        setTimeout(finishUnlock, 0);
        return;
      }
      sec().fails = Math.max(0, Math.round(num(sec().fails))) + 1;
      const wait = failWait(sec().fails);
      if (wait > 0) sec().lockUntil = Date.now() + wait;
      save();
      pwd.value = "";
      if (wait > 0) {
        paintLock("unlock");
      } else {
        btn.disabled = false;
        msg.className = "lock-msg";
        msg.textContent = "密码错误，请重试（再错 " + (5 - sec().fails) + " 次将需要等待）。";
        pwd.focus();
      }
    }).catch(function () {
      btn.disabled = false;
      msg.textContent = "校验失败，请重试";
    }); }, 0);
  });
  if (pwd && !left) setTimeout(function () { try { pwd.focus(); } catch (e) {} }, 80);
}
function paintForgot() {
  lockEl.innerHTML =
    '<div class="lock-inner">' +
      '<div class="lock-logo" aria-hidden="true">?</div>' +
      "<h1>忘记密码</h1>" +
      '<p class="lock-sub">本机没有找回密码的途径——密码只以 PBKDF2 哈希保存，无法还原成明文。</p>' +
      '<div class="lock-card"><b>唯一的办法：清空本机数据，重新开始。</b>' +
        '<p class="hint" style="margin-top:7px">会删除全部持仓、定存、现金记录以及密码本身，且无法撤销。如果导出过 JSON 备份，清空后可以再导入。</p></div>' +
      '<form class="lock-form" id="fkForm" autocomplete="off" style="margin-top:16px">' +
        '<input id="fkConfirm" type="text" placeholder="输入「清空」两个字确认" aria-label="确认清空" style="letter-spacing:0;font-size:15px">' +
        '<button class="btn danger-ghost lock-btn" type="submit" id="fkBtn" disabled>清空本机数据</button>' +
      "</form>" +
      '<p class="lock-msg" id="fkMsg" role="alert"></p>' +
      '<button class="lock-link" type="button" id="fkBack">返回输入密码</button>' +
      '<p class="lock-note">清空后数据无法恢复。这是本机唯一的自救方式，我们也不会代为解锁。</p>' +
    "</div>";
  const input = lockEl.querySelector("#fkConfirm");
  const btn = lockEl.querySelector("#fkBtn");
  const msg = lockEl.querySelector("#fkMsg");
  lockEl.querySelector("#fkBack").addEventListener("click", function () { paintLock("unlock"); });
  input.addEventListener("input", function () { btn.disabled = input.value.trim() !== "清空"; });
  lockEl.querySelector("#fkForm").addEventListener("submit", function (e) {
    e.preventDefault();
    if (input.value.trim() !== "清空") { msg.textContent = "请输入「清空」两个字确认"; return; }
    try { localStorage.removeItem(LS_KEY); } catch (err) {}
    try { sessionStorage.setItem(LOCK_BYPASS, "1"); } catch (err) {}
    msg.className = "lock-msg ok";
    msg.textContent = "已清空，正在重新开始…";
    setTimeout(function () { location.reload(); }, 150);
  });
}
function lockNow() {
  if (!sec().enabled) return;
  if (lockEl) return;
  showLock("unlock");
}

/* ============ 应用锁：设置里的三个入口 ============ */
function openSetPassword(firstRun) {
  sec().asked = true;
  save();
  const body =
    field("新密码", '<input name="p1" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="4 位以上数字或字母">') +
    field("确认密码", '<input name="p2" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="再输一次">') +
    '<p class="hint">只支持数字和字母，4–32 位。密码只在本机做 PBKDF2 哈希后保存，不上传；忘记密码只能清空本机数据重来。</p>';
  Sheet.open("设置打开密码", body, function (d) {
    const p1 = String(d.p1 || ""), p2 = String(d.p2 || "");
    if (!PWD_RE.test(p1)) { toast("密码需 4–32 位，只能包含数字和字母"); return false; }
    if (p1 !== p2) { toast("两次输入的密码不一致"); return false; }
    const salt = randomSalt();
    const iter = hasSubtle() ? 150000 : 20000;
    const btn = sheetSubmitBtn();
    if (btn) { btn.disabled = true; btn.textContent = "正在生成…"; }
    deriveHash(p1, salt, iter).then(function (hex) {
      state.security = { enabled: true, asked: true, salt: salt, hash: hex, iter: iter, fails: 0, lockUntil: 0, idleMs: sec().idleMs };
      save();
      render();
      toast("密码锁已启用");
    }).catch(function () {
      if (btn) { btn.disabled = false; btn.textContent = "保存"; }
      toast("设置失败，请重试");
    });
    return true;
  }, "启用密码锁", firstRun ? function () { sec().asked = true; save(); } : null);
}
function openChangePassword() {
  const body =
    field("当前密码", '<input name="old" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="输入当前密码">') +
    field("新密码", '<input name="p1" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="4 位以上数字或字母">') +
    field("确认新密码", '<input name="p2" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="再输一次">') +
    '<p class="hint">修改前必须验证当前密码。</p>';
  Sheet.open("修改密码", body, function (d) {
    const oldP = String(d.old || ""), p1 = String(d.p1 || ""), p2 = String(d.p2 || "");
    if (!PWD_RE.test(p1)) { toast("新密码需 4–32 位，只能包含数字和字母"); return false; }
    if (p1 !== p2) { toast("两次输入的新密码不一致"); return false; }
    if (p1 === oldP) { toast("新密码不能与当前密码相同"); return false; }
    const btn = sheetSubmitBtn();
    const restore = function () { if (btn) { btn.disabled = false; btn.textContent = "确认修改"; } };
    if (btn) { btn.disabled = true; btn.textContent = "正在校验…"; }
    deriveHash(oldP, sec().salt, sec().iter).then(function (hex) {
      if (!safeEqual(hex, sec().hash)) { restore(); toast("当前密码不正确"); return; }
      const salt = randomSalt();
      const iter = hasSubtle() ? 150000 : 20000;
      return deriveHash(p1, salt, iter).then(function (h2) {
        sec().salt = salt; sec().hash = h2; sec().iter = iter; sec().fails = 0; sec().lockUntil = 0;
        save();
        render();
        toast("密码已更新");
      });
    }).catch(function () { restore(); toast("修改失败，请重试"); });
    return true;
  }, "确认修改");
}
function openDisableLock() {
  const body =
    field("当前密码", '<input name="old" type="password" inputmode="text" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="输入当前密码">') +
    '<p class="hint">关闭后打开 App 不再需要密码。账目仍然只存在本机。</p>';
  Sheet.open("关闭密码锁", body, function (d) {
    const oldP = String(d.old || "");
    if (!oldP) { toast("请输入当前密码"); return false; }
    const btn = sheetSubmitBtn();
    const restore = function () { if (btn) { btn.disabled = false; btn.textContent = "确认关闭"; } };
    if (btn) { btn.disabled = true; btn.textContent = "正在校验…"; }
    deriveHash(oldP, sec().salt, sec().iter).then(function (hex) {
      if (!safeEqual(hex, sec().hash)) { restore(); toast("密码不正确，未关闭"); return; }
      state.security = { enabled: false, asked: true, salt: "", hash: "", iter: 150000, fails: 0, lockUntil: 0, idleMs: sec().idleMs };
      save();
      render();
      toast("密码锁已关闭");
    }).catch(function () { restore(); toast("操作失败，请重试"); });
    return true;
  }, "确认关闭");
}

/* 切后台超过设定时间 → 重新上锁（idleMs = 0 表示立即上锁，不能用 || 兜底） */
function idleThreshold() {
  const v = Number(sec().idleMs);
  return isFinite(v) && v >= 0 ? v : 30000;
}
let hiddenAt = 0;
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
  if (!hiddenAt) return;
  const gap = Date.now() - hiddenAt;
  hiddenAt = 0;
  if (!sec().enabled) return;
  if (gap >= idleThreshold()) lockNow();
});
window.addEventListener("pagehide", function () { hiddenAt = Date.now(); });
window.addEventListener("pageshow", function (ev) {
  if (!ev.persisted || !hiddenAt) return;
  const gap = Date.now() - hiddenAt;
  hiddenAt = 0;
  if (sec().enabled && gap >= idleThreshold()) lockNow();
});


/* ============ 19:00–23:59 登录自动存一次 ============ */
const AUTOSAVE_DB = "licai-autosave";
function autoSaveWindowOpen(now) {
  const h = new Date(now || Date.now()).getHours();
  return h >= 19 && h <= 23;
}
function idbHandle(kind) {
  return new Promise(function (res) {
    if (!window.indexedDB) { res(null); return; }
    const rq = indexedDB.open(AUTOSAVE_DB, 1);
    rq.onupgradeneeded = function () { try { rq.result.createObjectStore("h"); } catch (e) { /* 已存在 */ } };
    rq.onerror = function () { res(null); };
    rq.onsuccess = function () {
      const db = rq.result;
      try {
        const g = db.transaction("h", kind === "get" ? "readonly" : "readwrite").objectStore("h");
        if (kind === "get") { const q = g.get("file"); q.onsuccess = function () { res(q.result || null); }; q.onerror = function () { res(null); }; }
        else { const q = g.put(kind, "file"); q.onsuccess = function () { res(true); }; q.onerror = function () { res(null); }; }
      } catch (e) { res(null); }
    };
  });
}
/* 一次登录只存一次：用「今天」做键，同一天重开不再弹 */
async function maybeAutoSave() {
  if (!autoSaveWindowOpen()) return false;
  if (!state.settings || !state.settings.autoSaveDaily) return false;
  const key = "licai_autosave_" + todayISO();
  try { if (localStorage.getItem(key)) return false; } catch (e) { /* 隐私模式 */ }
  const text = payloadJSON();
  const name = "財PFM-自动备份-" + todayISO() + ".json";
  let ok = false, where = "";
  try {
    const handle = await idbHandle("get");
    if (handle && handle.createWritable) {
      const wr = await handle.createWritable();
      await wr.write(new Blob([text], { type: "application/json" }));
      await wr.close();
      ok = true; where = handle.name || "上次选的文件";
    }
  } catch (e) { /* 没授权就往下走 */ }
  if (!ok) {
    try {
      downloadText(name, text);
      ok = true; where = isIOSLike() ? "文件 App → 下载" : "浏览器下载目录";
    } catch (e) { toast("自动备份失败：" + ((e && e.message) || "浏览器不允许")); return false; }
  }
  try { localStorage.setItem(key, String(Date.now())); } catch (e) { /* 忽略 */ }
  state.settings.autoSaveAt = Date.now();
  state.settings.autoSavePath = where;
  commit();
  toast("已自动备份到 " + where + "（今天只存这一次）");
  return true;
}
/* 选中「每次自动写入的文件」（只需一次，之后静默写） */
async function pickAutoSaveFile() {
  if (!window.showSaveFilePicker) { toast("这个浏览器不支持记住文件，会自动下载到下载目录"); return; }
  try {
    const handle = await window.showSaveFilePicker({
      suggestedName: "財PFM-自动备份.json",
      types: [{ description: "JSON 备份", accept: { "application/json": [".json"] } }]
    });
    await idbHandle(handle);
    toast("已记住：" + (handle.name || "备份文件") + "，今晚起自动写入");
    renderAutoSaveCard();
  } catch (e) { if (!e || e.name !== "AbortError") toast("没选成：" + ((e && e.name) || "未知")); }
}
function renderAutoSaveCard() {
  const el = $("#autoSaveInfo");
  if (!el) return;
  const at = num(state.settings && state.settings.autoSaveAt);
  el.textContent = at ? "上次自动保存：" + fmtTime(at) + (state.settings.autoSavePath ? " · " + state.settings.autoSavePath : "") : "还没自动保存过";
}
/* 这些都是 document 级委托，绑一次就够（bootApp 启动时绑，借款页首绘再调一次是幂等的）。
   以前每次 render() 都绑一遍，用一个下午就叠了几十层同样的点击处理，每次点一下要跑几十遍 closest。 */
let loanWiringBound = false;
function bindLoanWiring() {
  if (loanWiringBound) return;
  loanWiringBound = true;
  document.addEventListener("change", function (e) {
    const t = e.target;
    if (t && t.name === "loantab") setLoanTab(t.value);
    if (t && t.name === "reimtab") setReimTab(t.value);
  });
  const bp = $("#btnPickAutoSave"), bn = $("#btnAutoSaveNow");
  if (bp) bp.onclick = pickAutoSaveFile;
  if (bn) bn.onclick = function () { try { localStorage.removeItem("licai_autosave_" + todayISO()); } catch (e) { /* 忽略 */ } maybeAutoSave(); };
  document.addEventListener("click", function (e) {
    const t = e.target;
    if (!t || !t.closest) return;
    let el;
    if ((el = t.closest("[data-reim]"))) {
      const op = el.dataset.reim;
      if (op === "add") openReimForm();
      else if (op === "done") openReimDoneForm(el.dataset.id);
      else if (op === "projadd") openReimProjectForm(null);
      else if (op === "projedit") openReimProjectForm(el.dataset.id);
      else if (op === "projdel") deleteReimProject(el.dataset.id);
      else if (op === "edit") openReimEditForm(el.dataset.id);
      else if (op === "undone") undoReimDone(el.dataset.id);
      else if (op === "delreim") deleteReimDone(el.dataset.id);
      return;
    }
    if ((el = t.closest("[data-loantab-btn]"))) { setLoanTab(el.dataset.loantabBtn); return; }
    if ((el = t.closest("[data-ovstat]"))) { openOvStat(el.dataset.ovstat); return; }
    if ((el = t.closest("[data-bsum]"))) { openDebtSum("borrow", el.dataset.bsum); return; }
    if ((el = t.closest("[data-csum]"))) { openCollectSum(el.dataset.csum); return; }
    if ((el = t.closest("[data-cact]"))) {
      const op = el.dataset.cact, key = el.dataset.group || "";
      if (op === "contract") openCollectContractForm(key);
      else if (op === "income") openCollectActualDetail(key);
      else if (op === "expadd") openCollectExpenseForm(key, null);
      else if (op === "expedit") openCollectExpenseForm(key, el.dataset.eid);
      else if (op === "expdel") deleteCollectExpense(key, el.dataset.eid);
      return;
    }
    if ((el = t.closest("[data-note]"))) { el.classList.toggle("is-open"); return; }
    if ((el = t.closest("[data-cflow]"))) {
      const op = el.dataset.cflow;
      if (op === "edit") openCollectEntryForm(el.dataset.cid, el.dataset.eid, el.dataset.fid);
      else if (op === "del") deleteCollectEntry(el.dataset.cid, el.dataset.eid, el.dataset.fid);
      return;
    }
    if ((el = t.closest("[data-centry]"))) {
      const v = String(el.dataset.centry || ""), op = v.split(":")[0], eid = v.slice(op.length + 1);
      if (op === "add") openCollectEntryForm(el.dataset.id);
      else if (op === "edit") openCollectEntryForm(el.dataset.id, eid);
      else if (op === "del") deleteCollectEntry(el.dataset.id, eid);
      return;
    }
    if ((el = t.closest("[data-add]"))) {
      const k = el.dataset.add;
      if (k === "borrow") { openBorrowForm(null); return; }
      if (k === "collect") { openCollectForm(null); return; }
    }
    if ((el = t.closest("[data-edit][data-kind]"))) {
      const k = el.dataset.kind;
      if (k === "borrow") { openBorrowForm(el.dataset.edit); return; }
      if (k === "collect") { openCollectForm(el.dataset.edit); return; }
    }
    const expEl = e.target.closest(".expandable");
  if (expEl) { expEl.classList.toggle("is-open"); return; }
  if ((el = t.closest("[data-depmature]"))) { matureDeposit(el.getAttribute("data-depmature")); return; }
    if ((el = t.closest("[data-del][data-kind]"))) {
      const k = el.dataset.kind;
      if (["loan", "borrow", "collect", "deposit"].indexOf(k) < 0) return;
      const arr = k === "loan" ? state.loans : (k === "borrow" ? state.borrowings : (k === "collect" ? state.collections : state.deposits));
      const rec = (arr || []).filter(function (x) { return x.id === el.dataset.del; })[0];
      if (!rec) return;
      const who = k === "collect" ? (rec.project || "未命名") : (k === "deposit" ? (rec.bank || "定存") : (rec.borrower || rec.name || "未填"));
      Sheet.open("删除确认",
        '<p class="hint">将删除「' + esc(who) + '」，并<b>一并撤掉它自动记的收支流水</b>，现金按原路退回。删除后无法撤销。</p>',
        function () {
          /* 撤流水时每条已经按反方向退过现金了，这里不要再退一次；
             只有一条流水都找不到（老数据）时才用本金兜底，避免重复冲回 */
          const n = removeCashFlows(k, rec.id,
            k === "loan" ? "借出 · " : (k === "borrow" ? "借入 · " : (k === "collect" ? "项目款项 · " : "定期存款 · ")));
          if (!n) {
            if (k === "loan") cashDelta(num(rec.amount), rec.cashAccount);
            else if (k === "borrow") cashDelta(-num(rec.amount), rec.cashAccount);
            else if (k === "deposit") cashDelta(num(rec.principal), rec.cashAccount);
            else cashDelta(-collectGot(rec), rec.account);
          }
          const key = { loan: "loans", borrow: "borrowings", collect: "collections", deposit: "deposits" }[k];
          state[key] = arr.filter(function (x) { return x.id !== rec.id; });
          commit();
          toast(n ? "已删除，收支流水也一起撤了" : "已删除");
          setTimeout({ loan: renderLoans, borrow: renderBorrowings, collect: renderCollections, deposit: renderDeposits }[k], 60);
          return true;
        }, "删除");
      return;
    }
  });
}
/* ============ 自动备份（快照 + 轮转） ============ */
/* 纯前端没有后台定时器：只在「打开应用」和「数据改动」两个时机写快照。
   快照单独存一个 localStorage 键，不混进主数据，也不会被导出 JSON 带出去。 */
const BK_KEY = "licai_jizhang_backups_v1";
const BK_REASON = { open: "打开应用", change: "数据改动", manual: "手动备份", restore: "恢复前" };
const BK_MAX_BYTES = 2 * 1024 * 1024;   // 快照总量上限，超了从最旧的丢

function bkEnabled() {
  const b = state.settings && state.settings.backup;
  return !b || b.enabled !== false;
}
function bkMax() {
  const v = Number(state.settings && state.settings.backup && state.settings.backup.max);
  return [5, 10, 20, 50].indexOf(v) >= 0 ? v : 10;
}
/* 快照缓存：以前每次 save() 都从 localStorage 读回来再 parse 一遍（最多 200 份 × 每份几百 KB），
   现在内存里留一份，写的时候同步更新；别的标签页存过就靠 storage 事件作废。 */
let BK_CACHE = null;
function loadBackups() {
  if (BK_CACHE) return BK_CACHE;
  try {
    const raw = JSON.parse(localStorage.getItem(BK_KEY) || "null");
    const items = (raw && Array.isArray(raw.items)) ? raw.items : [];
    BK_CACHE = {
      v: 1,
      items: items.filter(function (x) {
        return x && typeof x.json === "string" && typeof x.at === "number" && typeof x.id === "string";
      }).slice(-200)
    };
  } catch (e) { BK_CACHE = { v: 1, items: [] }; }
  return BK_CACHE;
}
function saveBackups(b) {
  BK_CACHE = b;
  let body = JSON.stringify(b);
  while (true) {
    try { localStorage.setItem(BK_KEY, body); return true; }
    catch (e) {
      if (b.items.length <= 1) { console.warn(e); return false; }   // 实在存不下
      b.items.shift();                                              // 配额满：丢最旧的再试
      body = JSON.stringify(b);
    }
  }
}
function clearBackups() {
  BK_CACHE = null;
  try { localStorage.removeItem(BK_KEY); } catch (e) {}
}
function snapshotData() {
  /* 原来先 JSON 深拷贝再 stringify，同一份数据要走两遍。
     这里只返回一个引用同一批数组的字面量，紧接着就被 stringify，不再多走一遍。 */
  return ({
    v: 1,
    cash: state.cash,
    cashParts: state.cashParts,
    bankCards: state.bankCards,
    fx: state.fx,
    holdings: state.holdings,
    deposits: state.deposits,
    loans: state.loans,
    borrowings: state.borrowings,
    collections: state.collections,
    reimbursements: state.reimbursements,
    reimbProjects: state.reimbProjects,
    reimbProjectsMigrated: state.reimbProjectsMigrated,
    investments: state.investments,
    cashLog: state.cashLog,
    trace: state.trace,
    settings: {
      basis: state.settings.basis,
      autoRefresh: state.settings.autoRefresh,
      backup: state.settings.backup
    }
  });
}
function maybeSnapshot(reason) {
  if (lockEl) return;                    // 锁屏期间不写，也不碰备份
  if (!bkEnabled()) return;
  let json;
  try { json = JSON.stringify(snapshotData()); } catch (e) { return; }
  const b = loadBackups();
  const last = b.items[b.items.length - 1];
  if (last && last.json === json) return;                        // 内容一样，不重复存
  const now = Date.now();
  /* 一分钟内的连续改动合并成同一份（按首次生成时间算，避免一直滚动导致不留档） */
  if (last && reason === "change" && last.reason === "change" &&
      now - (last.firstAt || last.at) < 60000) {
    last.at = now;
    last.json = json;
    saveBackups(b);
    renderBackups();
    return;
  }
  b.items.push({ id: uid(), at: now, firstAt: now, reason: reason || "change", json: json });
  trimBackups(b);
  saveBackups(b);
  renderBackups();
}
function scheduleSnapshot() {
  try { maybeSnapshot("change"); } catch (e) { console.warn(e); }
}
function fmtStamp(ts) {
  const d = new Date(ts);
  return (d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " + pad2(d.getHours()) + ":" + pad2(d.getMinutes());
}
function fmtStampFile(ts) {
  const d = new Date(ts);
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + "-" + pad2(d.getHours()) + pad2(d.getMinutes());
}
function fmtBytes(n) {
  if (n >= 1048576) return (n / 1048576).toFixed(2) + " MB";
  if (n >= 1024) return (n / 1024).toFixed(1) + " KB";
  return n + " B";
}
function renderBackups() {
  const list = document.querySelector("#bkList");
  if (!list) return;                      // 锁屏时主内容已清空
  /* 设置页没打开（滚动快照每次保存都会调到这里）：不必为看不见的列表重建 DOM，
     设置页渲染时 renderSettings() 会再调一次。 */
  if (activeViewName() !== "settings") return;
  const b = loadBackups();
  const badge = document.querySelector("#bkBadge");
  if (badge) {
    badge.textContent = bkEnabled() ? "已开启" : "已关闭";
    badge.style.background = bkEnabled() ? "rgba(14,156,109,.14)" : "var(--card2)";
    badge.style.color = bkEnabled() ? "var(--down)" : "var(--muted)";
  }
  const en = document.querySelector("#bkEnabled");
  if (en) en.checked = bkEnabled();
  const mx = document.querySelector("#bkMax");
  if (mx) { mx.value = String(bkMax()); mx.disabled = !bkEnabled(); }
  const now = document.querySelector("#btnSnapshotNow");
  if (now) now.disabled = !bkEnabled();
  let bytes = 0;
  try { bytes = new Blob([localStorage.getItem(BK_KEY) || ""]).size; } catch (e) { bytes = 0; }
  const sizeEl = document.querySelector("#bkSize");
  if (sizeEl) {
    sizeEl.textContent = b.items.length
      ? "已存 " + b.items.length + " / " + bkMax() + " 份，占用 " + fmtBytes(bytes) + "。"
      : "还没有备份。" + (bkEnabled() ? "打开应用或改动数据后会自动生成。" : "自动备份已关闭。");
  }
  if (!b.items.length) { patchHTML(list, ""); return; }
  patchHTML(list, b.items.slice().reverse().map(function (it) {
    let cnt = "—";
    try {
      const d = JSON.parse(it.json);
      cnt = (d.holdings || []).length + " 条持仓 · " + (d.deposits || []).length + " 笔定存" +
        " · 现金 " + money(d.cash || 0);
    } catch (e) { /* 坏快照 */ }
    return '<div class="bk-row"><div class="bk-main"><b>' + fmtStamp(it.at) + "</b>" +
      '<span class="bk-sub">' + esc(BK_REASON[it.reason] || "备份") + " · " + cnt + "</span></div>" +
      '<div class="bk-act"><button type="button" class="btn" data-bk="restore" data-id="' + esc(it.id) + '">恢复</button>' +
      '<button type="button" class="btn" data-bk="export" data-id="' + esc(it.id) + '">导出</button></div></div>';
  }).join(""));
}
function restoreBackup(id) {
  const it = loadBackups().items.filter(function (x) { return x.id === id; })[0];
  if (!it) { toast("这份备份已经不在了"); return; }
  let d;
  try { d = JSON.parse(it.json); } catch (e) { toast("备份内容损坏，无法恢复"); return; }
  Sheet.open("恢复备份",
    '<p class="hint">将把当前数据替换为 <b>' + fmtStamp(it.at) + "</b>（" + esc(BK_REASON[it.reason] || "备份") + "）的快照：<br>" +
    (d.holdings || []).length + " 条持仓、" + (d.deposits || []).length + " 笔定存、" +
    ((d.loans || []).length ? (d.loans || []).length + " 笔借款、" : "") + "现金 " + money(d.cash || 0) + "。<br><br>" +
    "恢复前会先把当前数据存成一份备份，手滑了还能再退回来。</p>",
    function () {
      /* 恢复是不可逆操作，弹窗里也写了「恢复前会先把当前数据存成一份备份」：
         这里必须无条件存，不能因为自动备份开关关着就少一层安全网 */
      forceSnapshot("restore");
      const keepSec = state.security;
      const keepLink = state.settings.link;
      state = normalize(d);
      migrateReimbProjects(state);   /* .119 老快照恢复时也一次性迁移 */
      state.security = keepSec;
      state.settings.link = keepLink;
      commit();
      toast("已恢复到 " + fmtStamp(it.at));
      return true;
    }, "确认恢复");
}
function exportBackup(id) {
  const it = loadBackups().items.filter(function (x) { return x.id === id; })[0];
  if (!it) { toast("这份备份已经不在了"); return; }
  try {
    let d;
    try { d = JSON.parse(it.json); } catch (e) { toast("备份内容损坏，无法导出"); return; }
    const payload = JSON.stringify({
      app: "licai-jizhang", version: 1,
      exportedAt: localISO(),
      backupAt: localISO(new Date(it.at)),
      data: d
    }, null, 2);
    if (downloadText("財PFM-备份-" + fmtStampFile(it.at) + ".json", payload)) toast("备份已导出");
    else toast("导出失败，请用「复制备份文本」");
  } catch (e) {
    toast("导出失败，请用「复制备份文本」");
  }
}

/* ============ 视口锁定：禁掉一切缩放 ============ */
const VIEWPORT_CONTENT = "width=device-width,initial-scale=1,minimum-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover";
function initViewportLock() {
  const stop = function (e) { if (e.cancelable) e.preventDefault(); };
  // iOS Safari：user-scalable=no 在部分版本被忽略，捏合手势单独拦
  ["gesturestart", "gesturechange", "gestureend"].forEach(function (n) {
    document.addEventListener(n, stop, { passive: false });
  });
  // 双指触摸 = 捏合放大。
  // 以前这个 touchmove 一直挂在 document 上且 passive:false：iOS 每次滚动都得先问一遍这个回调
  // 才能动，滚动会有一点点「黏」。改成只在第二根手指按下时才临时挂上，平时 document 上没有
  // 非 passive 的 touchmove，滚动交还给系统。
  let pinchGuard = null;
  const pinchOn = function () {
    if (pinchGuard) return;
    pinchGuard = function (e) { if (e.cancelable) e.preventDefault(); };
    document.addEventListener("touchmove", pinchGuard, { passive: false });
  };
  const pinchOff = function () {
    if (!pinchGuard) return;
    document.removeEventListener("touchmove", pinchGuard);
    pinchGuard = null;
  };
  document.addEventListener("touchstart", function (e) {
    if (e.touches && e.touches.length > 1) pinchOn();
  }, { passive: true });
  document.addEventListener("touchend", pinchOff, { passive: true });
  document.addEventListener("touchcancel", pinchOff, { passive: true });
  // 双击放大：只在非交互元素上拦，避免把连续点按钮的第二下吞掉
  let lastTap = 0;
  document.addEventListener("touchend", function (e) {
    if (e.touches && e.touches.length) return;
    const now = Date.now();
    const hit = e.target && e.target.closest &&
      e.target.closest('button,input,select,textarea,a,label,[data-act],[data-tab],[data-add],[data-divact],[data-divadd],[data-fetch-price],[data-close],[data-fold]');
    if (!hit && now - lastTap < 320 && e.cancelable) e.preventDefault();
    lastTap = now;
  }, { passive: false });
  document.addEventListener("dblclick", stop, { passive: false });
  // 输入框聚焦后若仍被放大，重新写 viewport 把页面拉回 1 倍
  const vv = window.visualViewport;
  if (!vv) return;
  /* vv 的 scroll 在 iOS 上每帧都会触发（键盘弹出、页面回弹都算），
     这里合到一帧里最多检查一次，避免在滚动/缩放时和渲染抢主线程 */
  let resetting = false, guardQueued = false;
  const guardNow = function () {
    guardQueued = false;
    if (resetting || !(vv.scale > 1.01)) return;
    const meta = document.querySelector('meta[name="viewport"]');
    if (!meta) return;
    resetting = true;
    meta.setAttribute("content", VIEWPORT_CONTENT + ",maximum-scale=1");
    setTimeout(function () {
      meta.setAttribute("content", VIEWPORT_CONTENT);
      resetting = false;
    }, 60);
  };
  const guard = function () {
    if (guardQueued) return;
    guardQueued = true;
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(guardNow);
    else guardNow();
  };
  vv.addEventListener("resize", guard, { passive: true });
  vv.addEventListener("scroll", guard, { passive: true });
}

/* ============ 启动 ============ */
/* 空闲时再做：首屏只渲染看得见的那一页，备份探测、行情拉取这类事别跟首屏抢主线程 */
const whenIdle = (function () {
  if (typeof window.requestIdleCallback === "function") {
    return function (fn) { window.requestIdleCallback(function () { try { fn(); } catch (e) { console.warn(e); } }, { timeout: 1500 }); };
  }
  return function (fn) { setTimeout(function () { try { fn(); } catch (e) { console.warn(e); } }, 120); };
})();
function finishBoot() {
  if (bootFinished) return;
  bootFinished = true;
  render();                            /* 只有这一句挡首屏，其余排到空闲再说 */
  /* 首屏真实数据已经画好，立刻撤掉骨架占位（head 里的 2.5s 只是兜底） */
  try { document.documentElement.removeAttribute("data-booting"); } catch (e) {}
  /* 「打开时快照」保留原来的语义（一进来就留一份），只是挪到首屏画完之后：
     0ms 延时，用户还来不及改任何东西，但不再跟首屏渲染抢同一帧 */
  setTimeout(function () { try { maybeSnapshot("open"); } catch (e) { /* 快照失败不影响用 */ } }, 0);
  whenIdle(startProbeWatch);
  initCrossTab();
  startAutoRefresh();
  startOverseasTicker();
  whenIdle(function () { autoRefreshTick(); });   // 解锁后拉一次行情，不抢首屏
}
function finishUnlock() {
  if (LOCK_NODE) {
    try {
      if (LOCK_NEXT && LOCK_NEXT.parentNode === document.body) document.body.insertBefore(LOCK_NODE, LOCK_NEXT);
      else document.body.appendChild(LOCK_NODE);
    } catch (e) {
      try { document.body.appendChild(LOCK_NODE); } catch (e2) {}
    }
    LOCK_NODE = null; LOCK_NEXT = null;
  }
  cacheFrameNodes();
  clearLock();
  finishBoot();                        /* 派生通过后续跑首屏/快照/后台任务，不重载页面 */
  try { paintStoreBadge(); } catch (e) {}
}
function bootApp() {
  try { cleanupDuplicateFlows(); } catch (e) { /* 清理失败不影响打开 */ }
  bindLoanWiring();      /* 全局点击委托（总览统计格/到期支取/删除编辑备注…）启动就绑，
                            不能等「借款」页签第一次绘制才绑，否则没进过借款页的会话里点了没反应 */
  applyTheme();          /* 先把 head 里定下的主题落到 meta 和分段控件上 */
  watchSystemTheme();
  let skip = false;
  try {
    skip = sessionStorage.getItem(LOCK_BYPASS) === "1";
    if (skip) sessionStorage.removeItem(LOCK_BYPASS);
  } catch (e) { /* 隐私模式下 sessionStorage 可能不可用 */ }
  if (sec().enabled && !skip) { showLock("unlock"); return; }
  finishBoot();
  if (!sec().enabled && !sec().asked) setTimeout(function () { openSetPassword(true); }, 600);
}
initViewportLock();
bootApp();
initRemoteStore();
window.addEventListener("error", function (ev) { console.warn("页面错误", ev.message); });

/* ============ PWA：注册 Service Worker（离线缓存） ============ */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).then(function (reg) {
      reg.addEventListener("updatefound", function () {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", function () {
          if (nw.state === "installed" && navigator.serviceWorker.controller) {
            try {
              if (sessionStorage.getItem("sw_update_hint") === "1") return;
              sessionStorage.setItem("sw_update_hint", "1");
            } catch (e) {}
            if (typeof toast === "function") toast("离线缓存已更新，下次打开生效");
          }
        });
      });
    }).catch(function (e) { console.warn("Service Worker 注册失败", e); });
  });
}

