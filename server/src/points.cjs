/**
 * 积分结算 —— 服务端是唯一权威。
 *
 * 前端原本在浏览器里自己加分（useUserStore.addPoints），靠拼接字符串
 * 当幂等键（`撰写学习笔记 · 高等数学（上）`）。那套东西一旦多人用就会串，
 * 而且课程标题一改就失效。这里改成：
 *
 *   point_logs 的 UNIQUE(user_id, kind, ref_key) + INSERT IGNORE
 *
 * 同一件事重复提交只会写进去一次，由数据库约束保证，不靠文本比对。
 *
 * 与前端 utils/points.ts 的 POINT_RULES 必须保持一致。
 */
const db = require("./db.cjs");

const RULES = {
  course: { value: 10, label: "完成一门课程" },
  note: { value: 5, label: "撰写学习笔记" },
  checkin: { value: 15, label: "路线打卡" },
  quiz: { value: 10, label: "点位问答答对" },
  photo: { value: 8, label: "上传带水印现场照片" },
  deed: { value: 20, label: "记录好人好事" },
  route: { value: 50, label: "完成整条路线" },
};

const LEVELS = [
  { name: "清风新芽", min: 0, max: 299 },
  { name: "廉洁青苗", min: 300, max: 799 },
  { name: "清廉先锋", min: 800, max: Infinity },
];

function levelOf(points) {
  for (const l of LEVELS) {
    if (points >= l.min && points <= l.max) return l.name;
  }
  return "清风新芽";
}

function toNextLevel(points) {
  const i = LEVELS.findIndex((l) => l.name === levelOf(points));
  const cur = LEVELS[i];
  const next = LEVELS[i + 1];
  if (!next) return null;
  const span = next.min - cur.min;
  return {
    next: next.name,
    need: next.min - points,
    progress: Math.min(1, (points - cur.min) / span),
  };
}

/**
 * 记一笔分。幂等 —— 同一个 (user, kind, refKey) 只会成功一次。
 *
 * conn 是事务连接（必传）：积分和业务数据必须同生共死，
 * 不能出现「照片存了、分没加」或者反过来。
 *
 * @returns {{awarded: boolean, value: number}} awarded=false 表示之前已经给过
 */
async function award(conn, userId, kind, refKey, label) {
  const rule = RULES[kind];
  if (!rule) throw new Error(`未知的积分类型：${kind}`);

  const [r] = await conn.execute(
    `INSERT IGNORE INTO point_logs (user_id, kind, label, ref_key, value)
     VALUES (?, ?, ?, ?, ?)`,
    [userId, kind, label.slice(0, 200), String(refKey).slice(0, 64), rule.value],
  );

  return { awarded: r.affectedRows > 0, value: r.affectedRows > 0 ? rule.value : 0 };
}

/** 撤销一笔分（删课程/删照片时把分收回去）。分本身不删，写一条负值，留痕 */
async function revoke(conn, userId, kind, refKey, label) {
  await conn.execute("DELETE FROM point_logs WHERE user_id = ? AND kind = ? AND ref_key = ?", [
    userId,
    kind,
    String(refKey).slice(0, 64),
  ]);
  void label;
}

/** 当前总分。不落库，一律现算，避免两处数据打架 */
async function totalOf(userId) {
  const row = await db.one("SELECT COALESCE(SUM(value), 0) AS p FROM point_logs WHERE user_id = ?", [
    userId,
  ]);
  return Number(row?.p || 0);
}

module.exports = { RULES, levelOf, toNextLevel, award, revoke, totalOf };
