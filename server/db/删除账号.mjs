/**
 * 彻底删除一个账号（连同它名下全部数据）。**不可逆。**
 *
 * 为什么需要这个脚本：后台本来就能删用户，但那要管理员令牌，而管理员口令
 * 只认服务器上的 ADMIN_PASSWORD —— 跑一次性的运维动作不该逼人去拿那把它。
 * 于是把它做成一条命令行，和 建库.mjs 并列放在 db/ 下。
 *
 * 用法（在 /opt/qingfeng 下）：
 *   node db/删除账号.mjs <登录名>          只看清单，**什么都不删**
 *   node db/删除账号.mjs <登录名> --yes    真删
 *
 * ⚠️ 删除走的是 src/api/auth.cjs 的 purgeAccount —— 和用户自助注销、后台删用户
 *    **同一份清单**。绝不在这个脚本里自己写一遍 DELETE：那张清单是「以后新增任何
 *    带 user_id 的表，只改一处」的收敛点，抄一份就等于给自己埋一个漏删。
 *
 * ⚠️ 口令来源与 建库.mjs 一致（环境变量优先，其次 ROOT/.env）。src/config.cjs 只认
 *    process.env，而手动 `node` 跑命令时 systemd 的 EnvironmentFile 不生效 ——
 *    下面的 readEnvFile() 是手跑命令能连上库的**唯一**原因。
 *
 * 控制台是 GBK，[OK]/[..]/[!] 这类标记只用 ASCII。
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");

const ok = (m) => console.log(`[OK]   ${m}`);
const info = (m) => console.log(`[..]   ${m}`);
const die = (m) => {
  console.error(`[FAIL] ${m}`);
  process.exit(1);
};

const USAGE = [
  "用法：node db/删除账号.mjs <登录名> [--yes]",
  "      不带 --yes 只列出这个账号名下有什么，不删任何东西。",
].join("\n");

// ── 参数 ─────────────────────────────────────────────────────
const argv = process.argv.slice(2);
const YES = argv.includes("--yes");
const target = argv.find((a) => !a.startsWith("--"));

if (!target) die(`缺少登录名。\n${USAGE}`);

// 与 db/建库.mjs 是同一份逻辑，改一处记得改另一处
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
  timezone: "+08:00",
  dateStrings: ["DATE"],
};

if (!DB.password) {
  die("没找到数据库口令。请设置环境变量 DB_PASSWORD，或在 " + ROOT + "/.env 里写 DB_PASSWORD=...");
}

// ── 两个不能删的账号 ──────────────────────────────────────────
// 演示账号：口令是公开的、给评委看的，删掉整个演示就废了。与
// src/api/auth.cjs 的 deleteAccount、src/api/admin.cjs 的 targetUser 是同一条边界。
const PROTECTED = (process.env.DEMO_USER || envFile.DEMO_USER || "demo").toLowerCase();
const ADMIN_USER = (process.env.ADMIN_USER || envFile.ADMIN_USER || "").toLowerCase();

const username = target.toLowerCase();
if (username === PROTECTED) {
  die(`"${username}" 是演示账号，拒绝删除。这是给评委看的账号，删掉整个演示就废了。`);
}
if (ADMIN_USER && username === ADMIN_USER) {
  die(`"${username}" 是管理员账号，拒绝删除。口令不对去跑 建库.mjs --reset-admin；真要重来就跑 建库.mjs --keep。`);
}

// ── 连接 ─────────────────────────────────────────────────────
const pool = mysql.createPool({ ...DB, waitForConnections: true, connectionLimit: 2 });

const require = createRequire(import.meta.url);
const auth = require(path.join(ROOT, "src", "api", "auth.cjs"));

async function main() {
  const [[user]] = await pool.query(
    "SELECT id, username, display_name, role, is_active, created_at FROM users WHERE username = ?",
    [username],
  );
  if (!user) die(`没有这个账号：${username}`);

  const [[c]] = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM courses                 WHERE user_id = ?) AS courses,
       (SELECT COUNT(*) FROM course_checks            WHERE user_id = ?) AS course_checks,
       (SELECT COUNT(*) FROM user_checkpoint_checkins WHERE user_id = ?) AS checkins,
       (SELECT COUNT(*) FROM photos                   WHERE user_id = ?) AS photos,
       (SELECT COUNT(*) FROM deeds                    WHERE user_id = ?) AS deeds,
       (SELECT COUNT(*) FROM messages                 WHERE user_id = ?) AS messages,
       (SELECT COUNT(*) FROM point_logs               WHERE user_id = ?) AS point_logs,
       (SELECT COUNT(*) FROM sessions                 WHERE user_id = ?) AS sessions`,
    Array(8).fill(user.id),
  );

  console.log("");
  console.log(`   账号          ${user.username}（${user.display_name}）id=${user.id}`);
  console.log(`   角色          ${user.role}${user.is_active ? "" : "（已停用）"}`);
  console.log("   名下数据 --------------------------------------");
  console.log(`   课程          ${c.courses}`);
  console.log(`   课程打卡      ${c.course_checks}`);
  console.log(`   点位打卡      ${c.checkins}`);
  console.log(`   照片          ${c.photos}`);
  console.log(`   好人好事      ${c.deeds}`);
  console.log(`   站内信        ${c.messages}`);
  console.log(`   积分明细      ${c.point_logs}`);
  console.log(`   登录会话      ${c.sessions}`);
  console.log("");

  if (!YES) {
    info("以上只是清单，什么都没删。确认无误后加 --yes 重跑：");
    info(`  node db/删除账号.mjs ${user.username} --yes`);
    return;
  }

  const conn = await pool.getConnection();
  let deleted;
  try {
    await conn.beginTransaction();
    deleted = await auth.purgeAccount(conn, user.id);
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }

  console.log("   已删除 ----------------------------------------");
  for (const [table, n] of Object.entries(deleted)) {
    console.log(`   ${table.padEnd(24)} ${n}`);
  }
  console.log("");
  ok(`账号 ${user.username} 及其全部数据已删除`);
}

// 显式退出：src/api/auth.cjs 被 require 时还会连带建一个空连接池，
// 不给句柄自然退出的机会就可能挂在这儿等超时。
// ⚠️ 成功退出码是 0、失败是 1 —— 别把两条路并到一个 finally 里，那会让
//    「删到一半报错」也返回 0，在脚本编排里被当成成功。
main()
  .then(async () => {
    await pool.end().catch(() => {});
    process.exit(0);
  })
  .catch(async (e) => {
    console.error(`[FAIL] ${e.message}`);
    if (process.env.DEBUG) console.error(e);
    await pool.end().catch(() => {});
    process.exit(1);
  });
