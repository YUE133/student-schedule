/**
 * 实践路线与点位打卡。
 *
 * 结构上最关键的一处改造：前端的 checkedIn / checkedAt 是内嵌在 Checkpoint
 * 里的，属于「模板里混着用户进度」。多人场景下同一个 cp-0101 对甲是已打卡、
 * 对乙是未打卡，所以必须外移到 user_checkpoint_checkins。
 *
 * 于是「走完整条路线」不再是前端数数，而是：
 *   该路线的点位总数 == 该用户在这条路线上的打卡数
 * 由服务端判定，并且 50 分只加一次。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const S = require("../serialize.cjs");
const { award } = require("../points.cjs");
const { bad, notFound, int } = require("../http.cjs");

/** 一条路线下的点位 + 当前用户的打卡态 */
async function loadRoutes(userId, routeRows) {
  if (!routeRows.length) return [];

  const ids = routeRows.map((r) => r.id);
  const holes = ids.map(() => "?").join(",");

  const [cps, checkins] = await Promise.all([
    db.many(
      `SELECT * FROM route_checkpoints WHERE route_id IN (${holes}) ORDER BY route_id, order_no`,
      ids,
    ),
    db.many("SELECT checkpoint_id, checked_at FROM user_checkpoint_checkins WHERE user_id = ?", [
      userId,
    ]),
  ]);

  const byRoute = new Map();
  for (const cp of cps) {
    if (!byRoute.has(cp.route_id)) byRoute.set(cp.route_id, []);
    byRoute.get(cp.route_id).push(cp);
  }
  const checkinMap = new Map(checkins.map((c) => [c.checkpoint_id, c.checked_at]));

  return routeRows.map((r) => S.route(r, byRoute.get(r.id) || [], checkinMap));
}

async function list(req) {
  const u = await auth.requireUser(req);
  // user_id IS NULL = 全局模板；将来允许学生自建路线时，自己的那些也在里面
  const rows = await db.many(
    "SELECT * FROM routes WHERE user_id IS NULL OR user_id = ? ORDER BY sort_order, id",
    [u.id],
  );
  return loadRoutes(u.id, rows);
}

async function get(req, { id }) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM routes WHERE id = ? AND (user_id IS NULL OR user_id = ?)", [
    id,
    u.id,
  ]);
  if (!row) throw notFound("路线不存在");
  const [out] = await loadRoutes(u.id, [row]);
  return out;
}

/**
 * 点位打卡。
 *
 * body.answerIndex 必传 —— 前端是先答对题才调这个接口的，
 * 服务端再校验一遍，避免有人直接打接口白拿分。
 *
 * 三笔分：打卡 15、答对 10，走完整条路线再 50。全部走幂等键，
 * 重复提交不会重复计分。
 */
async function checkin(req, { rid, cid }, body) {
  const u = await auth.requireUser(req);
  const answerIndex = int(body, "answerIndex", { min: 0, max: 9 });

  const cp = await db.one("SELECT * FROM route_checkpoints WHERE id = ? AND route_id = ?", [cid, rid]);
  if (!cp) throw notFound("点位不存在");

  if (answerIndex !== cp.quiz_answer_index) {
    return { correct: false, message: "答错了，正确答案已标出，再试一次" };
  }

  const route = await db.one("SELECT * FROM routes WHERE id = ?", [rid]);
  if (!route) throw notFound("路线不存在");

  return db.tx(async (conn) => {
    const [ins] = await conn.execute(
      "INSERT IGNORE INTO user_checkpoint_checkins (user_id, checkpoint_id, checked_at) VALUES (?, ?, NOW())",
      [u.id, cid],
    );

    // 已经打过卡：不重复计分，但仍然把当前状态返回给前端
    const already = ins.affectedRows === 0;
    let gained = 0;

    if (!already) {
      const a = await award(conn, u.id, "checkin", cid, `打卡 · ${cp.name}`);
      const b = await award(conn, u.id, "quiz", cid, `点位问答答对 · ${cp.name}`);
      gained += a.value + b.value;
    }

    const [{ total }] = await conn
      .execute("SELECT COUNT(*) AS total FROM route_checkpoints WHERE route_id = ?", [rid])
      .then(([r]) => r);

    const [{ done }] = await conn
      .execute(
        `SELECT COUNT(*) AS done
           FROM user_checkpoint_checkins ci
           JOIN route_checkpoints c ON c.id = ci.checkpoint_id
          WHERE ci.user_id = ? AND c.route_id = ?`,
        [u.id, rid],
      )
      .then(([r]) => r);

    const routeDone = Number(done) === Number(total) && Number(total) > 0;

    // 完成整条路线的额外奖励，只在「本次刚好走完」时尝试加，幂等键保证只有一次生效
    if (routeDone) {
      const c = await award(conn, u.id, "route", rid, `完成路线 · ${route.title}`);
      gained += c.value;
    }

    return {
      correct: true,
      alreadyCheckedIn: already,
      routeDone,
      progress: { done: Number(done), total: Number(total) },
      pointsAwarded: gained,
    };
  });
}

module.exports = { list, get, checkin };
