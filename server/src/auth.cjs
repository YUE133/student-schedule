/**
 * 登录鉴权：口令哈希 + 会话。
 *
 * 刻意用 node 内置的 scrypt，不引 bcrypt —— 这台机器上 node_modules 越少越好，
 * 而且 scrypt 本身就是抗暴力破解的内存硬函数，够用。
 *
 * 会话存数据库而不是签 JWT：能立刻踢人下线，也能看到登录了几处。
 */
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const db = require("./db.cjs");
const config = require("./config.cjs");
const { unauthorized, forbidden } = require("./http.cjs");

const scrypt = promisify(crypto.scrypt);

// scrypt 参数。N=16384/r=8 需要 128*N*r = 16MB 内存，node 默认 maxmem 是 32MB，放得下
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

/** 生成 `scrypt$N$r$p$salt$hash` —— 参数写进串里，以后调参不影响老密码 */
async function hashPassword(plain) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(plain, salt, KEYLEN, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64"), hash.toString("base64")].join("$");
}

/** 校验口令。用 timingSafeEqual 防时序侧信道 */
async function verifyPassword(plain, stored) {
  try {
    const [algo, n, r, p, saltB64, hashB64] = String(stored).split("$");
    if (algo !== "scrypt") return false;
    const salt = Buffer.from(saltB64, "base64");
    const expected = Buffer.from(hashB64, "base64");
    const actual = await scrypt(plain, salt, expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** 顺手清掉过期会话。登录时调一次就够，不必上定时任务 */
async function cleanupExpiredSessions() {
  await db.run("DELETE FROM sessions WHERE expires_at < NOW()", []);
}

/** 开会话，返回明文 token（只有这一次能拿到，库里存的就是它本身） */
async function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  const days = config.sessionDays;
  await db.run(
    "INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))",
    [token, userId, days],
  );
  return token;
}

async function destroySession(token) {
  if (token) await db.run("DELETE FROM sessions WHERE token = ?", [token]);
}

/** 从 Authorization: Bearer xxx 里取 token */
function tokenOf(req) {
  const h = String(req.headers.authorization || "");
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

/**
 * 取当前用户。没登录 / 会话过期 / **账号已停用**，一律抛 401。
 * 每个需要鉴权的 handler 开头 await 一下即可。
 *
 * ⚠️ 停用必须走 **401**（由 SQL 里的 `u.is_active = 1` 过滤掉），**绝不能是 403**。
 *    前端 http.ts 见到 401 会清 token、清空全部 store、退回登录页 —— 那正是
 *    「被停用」应有的结果。若走 403，页面会半死不活地留着：每点一次弹一条错，
 *    本地还存着一个永远用不了的 token，而用户不知道该干什么。
 *
 * ⚠️ 这条 SQL 也是「部署顺序」的原因：库里还没有 is_active 列时它会直接
 *    Unknown column → 每个鉴权请求 500，也就是**全站瘫痪**。
 *    所以补列必须发生在新代码上线**之前**（建库.mjs --keep 的 ensureAdminSchema）。
 */
async function requireUser(req) {
  const token = tokenOf(req);
  if (!token) throw unauthorized();

  const row = await db.one(
    `SELECT u.id, u.username, u.display_name, u.role, u.class_id, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
      WHERE s.token = ? AND s.expires_at > NOW() AND u.is_active = 1`,
    [token],
  );
  if (!row) throw unauthorized("登录已过期，请重新登录");

  // 顺手续期：只要还在用，就别让人演示到一半被踢出去
  await db.run("UPDATE sessions SET expires_at = DATE_ADD(NOW(), INTERVAL ? DAY) WHERE token = ?", [
    config.sessionDays,
    token,
  ]);

  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    // 班级管理员的「本班」由它圈定（见 api/admin.cjs 的 scopeOf）。学生自己
    // 不一定有班级 —— 那正是他选填的东西，所以这里可以是 null。
    classId: row.class_id || null,
    token,
  };
}

/**
 * 取当前用户，并要求 role 在白名单里。不在就抛 403。
 *
 * ⚠️ **必须 403，不能 401。** 前端把 401 当「会话过期」——会清 token、把人踢回
 *    登录页并提示「登录已过期」。学生只是误点 /admin，没权限而已，不该被踢下线，
 *    更不该收到一句假消息。所以「没登录」是 401（requireUser 抛），
 *    「登录了但没权限」是 403（这里抛）。
 *
 * ⚠️ role 不用再查库 —— requireUser 已经把它带回来了。
 *
 * ⚠️ 调用方拿到 u 之后，**范围**还得自己收（见 api/admin.cjs 的 scopeOf）：
 *    放行一个班管进来只是说「他能用这个接口」，不代表「他这条 SQL 没有 WHERE 限制」。
 */
async function requireRole(req, ...roles) {
  const u = await requireUser(req);
  if (!roles.includes(u.role)) throw forbidden("这个账号没有这个权限");
  return u;
}

/**
 * 取当前用户，并要求是管理员。非管理员抛 403。
 *
 * ⚠️ 严格等于 'admin'。'classadmin'（班级管理员）**不**从这里放行 ——
 *    那一档走 requireRole(req, 'admin', 'classadmin')，且必须在 handler 内部
 *    把数据范围锁到本班。两条路的区别是「能不能碰全站数据」，不是「能不能登录后台」。
 *
 * ⚠️ 'teacher' 目前仍是个没人用的枚举值。
 */
async function requireAdmin(req) {
  return requireRole(req, "admin");
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  requireUser,
  requireRole,
  requireAdmin,
  cleanupExpiredSessions,
};
