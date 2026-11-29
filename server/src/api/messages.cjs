/**
 * 站内信（学生端）。
 *
 * 只有三条：列表（带未读计数）、标记单条已读、全部已读。
 * 发信有三处，都不在这个文件里：
 *   1. api/admin.cjs 的 messageSend —— 管理员在后台发
 *   2. db/广播新版本.mjs —— 发版时自动广播（kind = 'update'）
 *   3. api/auth.cjs 的 register —— 新用户注册时补发标了「含新注册用户」的通知
 * 第 3 处放在 auth.cjs 而不是这里，是因为本文件顶部 require 了 auth.cjs，
 * 反过来让它 require 本文件就是循环依赖（加载期会拿到半个导出）。
 *
 * ⚠️ 消息由**服务器**产生，所以这个模块永远走网络 —— 前端的 messageApi
 *    刻意不像课程/善举那样接「仅本机」分流，理由见 app/src/api/index.ts。
 *
 * ⚠️ 每条 SQL 都带 `AND user_id = ?`。消息 id 是自增的、可猜 ——
 *    少了这个条件，改一下 URL 里的数字就能读/改别人的消息（越权）。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const S = require("../serialize.cjs");
const { int } = require("../http.cjs");

/**
 * 一次最多拉回多少条。
 *
 * 站内信本来就是低频的，两百条够看很久；超了说明在囤消息，翻旧账没意义。
 * ⚠️ 它是**编译期常量、直接拼进 SQL**，不是用户输入 —— 不用占位符是因为
 *    mysql2 的 execute 绑 LIMIT 在不同版本上行为不一致（见 api/admin.cjs 的 paging）。
 */
const LIMIT = 200;

/**
 * 我的消息 + 未读数。
 *
 * `unread` 单独 COUNT 一次，而不是在 JS 里数列表 —— 列表被 LIMIT 截断时，
 * JS 里数出来的未读数会偏小，红点就错了。
 */
async function list(req) {
  const u = await auth.requireUser(req);
  const [rows, cnt] = await Promise.all([
    db.many(
      `SELECT id, kind, title, body, created_at, read_at
         FROM messages WHERE user_id = ? ORDER BY id DESC LIMIT ${LIMIT}`,
      [u.id],
    ),
    db.one("SELECT COUNT(*) AS n FROM messages WHERE user_id = ? AND read_at IS NULL", [u.id]),
  ]);
  return { items: rows.map(S.message), unread: Number(cnt.n || 0) };
}

/**
 * 标记一条已读。
 *
 * 两个条件都不能少：
 *   · `user_id = ?`      —— 越权防线（别人的消息 id 猜到了也改不了）
 *   · `read_at IS NULL`  —— 幂等，重复点不会把「第一次读的时间」冲成现在
 *
 * 影响 0 行**不算错**（可能本来就已读，也可能 id 是别人的）—— 幂等的标记
 * 操作不该报错，前端也就不会因为「点第二次」弹一个红条。
 */
async function markRead(req, { id }) {
  const u = await auth.requireUser(req);
  const mid = int({ id }, "id", { min: 1 });
  await db.run("UPDATE messages SET read_at = NOW() WHERE id = ? AND user_id = ? AND read_at IS NULL", [
    mid,
    u.id,
  ]);
  return { ok: true };
}

/** 全部标记已读。返回这次真被标了几条（已读过的不会重复计） */
async function markAllRead(req) {
  const u = await auth.requireUser(req);
  const r = await db.run("UPDATE messages SET read_at = NOW() WHERE user_id = ? AND read_at IS NULL", [u.id]);
  return { ok: true, n: r.affectedRows };
}

module.exports = { list, markRead, markAllRead };
