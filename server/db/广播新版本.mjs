/**
 * 发版后自动广播站内信。
 *
 * 用法（在 /opt/qingfeng 下）：
 *   node db/广播新版本.mjs
 *
 * 读 www/download/latest.json（发布APK.mjs 发版时生成，部署时随 www/ 一起上线），
 * 把这一版的版本号和更新说明发给**所有在用用户**，一条站内信。
 *
 * 由 部署上传.mjs 第 6.5 步自动调用 —— 每次上线新版本都会跑一次。
 * 也可以手动重跑：靠 messages 表的 uk_dedupe (dedupe_key, user_id) 幂等，
 * 同一个版本不会重复发。
 *
 * ⚠️ 前置条件：messages 表必须已经存在。所以「补表」那一步必须排在发代码
 *    之前（见 部署说明.md 的加表顺序）—— 顺序反了这里会直接报表不存在。
 *
 * ⚠️ 这个脚本**不该让部署失败**：信没发出去不等于部署失败。latest.json
 *    缺失 / 解析失败一律打印警告后 exit(0)。调用方也额外容错了一层。
 *
 * 控制台是 GBK，本文件所有输出只用 ASCII 标记，不要加 emoji。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");

const ok = (m) => console.log(`[OK]   ${m}`);
const info = (m) => console.log(`[..]   ${m}`);
const warn = (m) => console.log(`[!]    ${m}`);

// ── 配置 ─────────────────────────────────────────────────────
//
// ⚠️ 这个 readEnvFile 与 db/建库.mjs 里的那一段是**同一份逻辑**，改一处记得改另一处。
//
//    为什么非有它不可：src/config.cjs 只认 process.env，而手动 `node` 跑命令时
//    systemd 的 EnvironmentFile=/opt/qingfeng/.env 并不生效（那只对服务进程有效）。
//    少了这个回退，在服务器上手跑就会拿空口令连库，直接失败。
//    db/建库.mjs 能在服务器上跑通，靠的正是这个函数。
function readEnvFile() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return {};
  const out = {};
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const envFile = readEnvFile();
const DB = {
  host: process.env.DB_HOST || envFile.DB_HOST || "127.0.0.1",
  port: Number(process.env.DB_PORT || envFile.DB_PORT || 3306),
  user: process.env.DB_USER || envFile.DB_USER || "qingfeng",
  password: process.env.DB_PASSWORD || envFile.DB_PASSWORD || "",
  database: process.env.DB_NAME || envFile.DB_NAME || "qingfeng",
  charset: "utf8mb4",
  timezone: "+08:00",
};

// ── 读更新清单 ───────────────────────────────────────────────
const wwwRoot = process.env.WWW_ROOT || path.join(ROOT, "www");
const latestPath = path.join(wwwRoot, "download", "latest.json");

if (!fs.existsSync(latestPath)) {
  warn(`${latestPath} 不存在，跳过广播`);
  process.exit(0);
}

let latest;
try {
  latest = JSON.parse(fs.readFileSync(latestPath, "utf8"));
} catch (e) {
  warn(`latest.json 解析失败（${e.message}），跳过广播`);
  process.exit(0);
}

const version = String(latest.versionName || "").trim();
if (!version) {
  warn("latest.json 里没有 versionName，跳过广播");
  process.exit(0);
}

// 正文：更新说明的每一条之间空一行（前端按 whitespace-pre-line 渲染，正好分段）
const notes = Array.isArray(latest.notes) ? latest.notes.map((s) => String(s).trim()).filter(Boolean) : [];
const title = `已更新到 ${version}`;
const body = notes.length
  ? notes.join("\n\n")
  : `新版本 ${version} 已上线，到「设置 - 检查更新」可以下载。`;

// 这一版所有收件人共用的批次号。风格与 http.cjs 的 newId() 一致（前缀 + 进制时间戳）
const batchId = `m-${Date.now().toString(36)}`;
// 幂等键：同一个版本只发一次
const dedupeKey = `update:${version}`;

// ── 广播 ─────────────────────────────────────────────────────
let conn;
try {
  conn = await mysql.createConnection(DB);
} catch (e) {
  warn(`连不上数据库：${e.message}`);
  process.exit(1);
}

try {
  // INSERT IGNORE 配上 uk_dedupe (dedupe_key, user_id)：重复跑时唯一键冲突，
  // 那一行被忽略，affectedRows 为 0 —— 不会重复发。
  const [r] = await conn.execute(
    `INSERT IGNORE INTO messages (user_id, batch_id, kind, title, body, dedupe_key)
     SELECT id, ?, 'update', ?, ?, ?
       FROM users WHERE is_active = 1`,
    [batchId, title, body, dedupeKey],
  );

  if (r.affectedRows > 0) {
    ok(`已广播 ${version} 给 ${r.affectedRows} 位用户`);
  } else {
    info(`${version} 已经广播过，跳过`);
  }
} catch (e) {
  // 最常见的是「messages 表不存在」—— 说明补表那一步没做或做晚了
  warn(`广播失败：${e.message}`);
  process.exitCode = 1;
} finally {
  await conn.end();
}
