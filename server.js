#!/usr/bin/env node
/* 財PFM 理财记账 · NAS 容器服务（零依赖，Node 20+）
   同一域名下同时提供网页与 JSON 接口：
     GET  /api/health      健康检查 + 数据目录信息
     GET  /api/state       读回整份账本（没有就返回 state: null）
     PUT  /api/state       原子写入 data/state.json，并按自然日留备份
   静态文件全部来自 app/ 目录；除 /api 之外的路径都当静态资源处理。 */
const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const VERSION = "2026-11-20.108";
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = path.resolve(process.env.DATA_DIR || "/data");
const APP_DIR = path.resolve(__dirname, "app");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const MAX_BODY = 32 * 1024 * 1024;   /* 32 MB：照片以 dataURL 存在账本里也够用 */
const KEEP_BACKUPS = 10;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8"
};

function log() {
  const a = Array.prototype.slice.call(arguments);
  console.log(new Date().toISOString() + " " + a.join(" "));
}
function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store"
  });
  res.end(body);
}
async function ensureDirs() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(BACKUP_DIR, { recursive: true });
}
async function readState() {
  try {
    const raw = await fsp.readFile(STATE_FILE, "utf8");
    return JSON.parse(raw);
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}
async function backupDaily(prevRaw) {
  /* 每个自然日留一份「昨天最后的状态」：同一天只在没有备份时写，避免刷盘 */
  const day = new Date().toISOString().slice(0, 10);
  const file = path.join(BACKUP_DIR, "state-" + day + ".json");
  try {
    await fsp.access(file);
    return;                                  /* 今天已有备份，跳过 */
  } catch (e) { /* 没有就写 */ }
  if (prevRaw == null) return;               /* 首次写入没有旧数据可备 */
  await fsp.writeFile(file, prevRaw, "utf8");
  const names = (await fsp.readdir(BACKUP_DIR)).filter(function (n) { return /^state-\d{4}-\d{2}-\d{2}\.json$/.test(n); }).sort();
  const extra = names.slice(0, Math.max(0, names.length - KEEP_BACKUPS));
  for (const n of extra) {
    try { await fsp.unlink(path.join(BACKUP_DIR, n)); } catch (e) { /* 删不掉不影响主流程 */ }
  }
}
async function writeState(payload) {
  await ensureDirs();
  let prevRaw = null;
  try { prevRaw = await fsp.readFile(STATE_FILE, "utf8"); } catch (e) { /* 首次写入 */ }
  const body = JSON.stringify(payload, null, 2);
  const tmp = STATE_FILE + ".tmp-" + process.pid + "-" + Date.now();
  await fsp.writeFile(tmp, body, "utf8");
  await fsp.rename(tmp, STATE_FILE);         /* 原子替换：断电也不会留半截文件 */
  await backupDaily(prevRaw);
  const st = await fsp.stat(STATE_FILE);
  return { savedAt: new Date().toISOString(), bytes: st.size };
}
function readBody(req) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on("data", function (c) {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("请求体超过 32 MB"), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", function () { resolve(Buffer.concat(chunks).toString("utf8")); });
    req.on("error", reject);
  });
}
async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  const file = path.resolve(path.join(APP_DIR, rel));
  if (file !== APP_DIR && file.indexOf(APP_DIR + path.sep) !== 0) { sendJSON(res, 403, { ok: false, error: "forbidden" }); return; }
  let st;
  try { st = await fsp.stat(file); } catch (e) { sendJSON(res, 404, { ok: false, error: "not found" }); return; }
  if (st.isDirectory()) { sendJSON(res, 404, { ok: false, error: "not found" }); return; }
  const ext = path.extname(file).toLowerCase();
  const noCache = ext === ".html" || path.basename(file) === "sw.js" || ext === ".webmanifest";
  res.writeHead(200, {
    "Content-Type": MIME[ext] || "application/octet-stream",
    "Content-Length": st.size,
    "Cache-Control": noCache ? "no-cache" : "public, max-age=604800"
  });
  fs.createReadStream(file).pipe(res);
}
const server = http.createServer(async function (req, res) {
  const u = new URL(req.url, "http://" + (req.headers.host || "localhost"));
  const p = u.pathname;
  try {
    if (p === "/api/health") {
      let bytes = 0, savedAt = null;
      try { const st = await fsp.stat(STATE_FILE); bytes = st.size; savedAt = st.mtime.toISOString(); } catch (e) { /* 还没数据 */ }
      sendJSON(res, 200, { ok: true, version: VERSION, dataDir: DATA_DIR, stateBytes: bytes, savedAt: savedAt });
      return;
    }
    if (p === "/api/state") {
      if (req.method === "GET") {
        const state = await readState();
        sendJSON(res, 200, { ok: true, version: VERSION, state: state });
        return;
      }
      if (req.method === "PUT" || req.method === "POST") {
        const raw = await readBody(req);
        let obj;
        try { obj = JSON.parse(raw); } catch (e) { sendJSON(res, 400, { ok: false, error: "JSON 解析失败" }); return; }
        const payload = obj && obj.state && typeof obj.state === "object" ? obj.state : obj;
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
          sendJSON(res, 400, { ok: false, error: "缺少 state 对象" });
          return;
        }
        const out = await writeState(payload);
        log("saved", out.bytes, "bytes");
        sendJSON(res, 200, { ok: true, version: VERSION, savedAt: out.savedAt, bytes: out.bytes });
        return;
      }
      sendJSON(res, 405, { ok: false, error: "method not allowed" });
      return;
    }
    if (p.indexOf("/api/") === 0) { sendJSON(res, 404, { ok: false, error: "unknown api" }); return; }
    await serveStatic(req, res, p);
  } catch (e) {
    log("error", e && e.message);
    if (!res.headersSent) sendJSON(res, e.status || 500, { ok: false, error: String((e && e.message) || e) });
    else res.end();
  }
});
ensureDirs().then(function () {
  server.listen(PORT, "0.0.0.0", function () {
    log("財PFM " + VERSION + " listening on :" + PORT + " · data " + DATA_DIR);
  });
}).catch(function (e) {
  log("启动失败", e && e.message);
  process.exit(1);
});
["SIGTERM", "SIGINT"].forEach(function (sig) {
  process.on(sig, function () { log("收到 " + sig + "，退出"); server.close(function () { process.exit(0); }); });
});
