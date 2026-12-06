/**
 * 课程 CRUD。
 *
 * 注意 profile：这条线是「先给课表灌数据，再在页面上勾选/记笔记」。
 * 课程完成（done）和学习笔记（note）各自对应一笔积分，幂等键都是课程 id，
 * 所以同一门课重复保存笔记不会重复加分。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const S = require("../serialize.cjs");
const schedule = require("../schedule.cjs");
const { award } = require("../points.cjs");
const { str, pick, bad, notFound, newId } = require("../http.cjs");

const CATEGORIES = ["理论", "案例", "实践", "微党课", "专业课"];

/**
 * 课程色块白名单。**必须与前端 src/types/index.ts 的 COURSE_COLORS 一字不差**。
 * NULL = 还没手选，由前端按课程名自动分配（老数据、导入课程都走这一路）。
 */
const COURSE_COLORS = ["blue", "green", "purple", "orange"];

/**
 * `schedule.toColumns()` 产出的那批列。改课程时间时**整批重写**，见 patch()。
 *
 * 顺序不重要（列名都写死在 UPDATE 的 SET 里），但列**名**必须是这十个 ——
 * 少写一个就会让 schedule_kind 和其余列对不上，撞上表上的 `ck_schedule_shape`。
 */
const SCHEDULE_COLS = [
  "schedule_kind", "start_at", "end_at", "weekday",
  "start_period", "end_period", "start_week", "end_week",
  "week_type", "week_ranges",
];

async function list(req) {
  const u = await auth.requireUser(req);
  const [rows, checks] = await Promise.all([
    db.many(
      `SELECT * FROM courses WHERE user_id = ?
        ORDER BY (schedule_kind = 'once') DESC, start_at DESC, weekday, start_period`,
      [u.id],
    ),
    db.many(
      `SELECT course_id, check_date FROM course_checks WHERE user_id = ?
        ORDER BY course_id, check_date`,
      [u.id],
    ),
  ]);
  // 聚成 course_id -> ['2026-10-08', ...]。check_date 是 DATE 列，
  // config.cjs 的 dateStrings: ["DATE"] 已经让它以 'YYYY-MM-DD' 字符串返回。
  const byCourse = new Map();
  for (const c of checks) {
    const arr = byCourse.get(c.course_id);
    if (arr) arr.push(c.check_date);
    else byCourse.set(c.course_id, [c.check_date]);
  }
  return rows.map((r) => S.course(r, byCourse.get(r.id)));
}

async function get(req, { id }) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM courses WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("课程不存在");
  // ⚠️ 这里漏了 checkedDates 的话：patch（保存笔记）与 create 都 return get(...)，
  //    前端拿返回值覆盖本地 -> 打卡标记集体消失、进度环当场掉下去，还不报错。
  const checks = await db.many(
    "SELECT check_date FROM course_checks WHERE user_id = ? AND course_id = ? ORDER BY check_date",
    [u.id, id],
  );
  return S.course(row, checks.map((c) => c.check_date));
}

/**
 * 'YYYY-MM-DD' 合法且真实存在。
 *
 * 正则只挡格式，`2026-02-30` 这种格式对、日子不存在的要另外验 —— 用**本地构造**
 * 回读三个字段对比。⚠️ 别写 `new Date('2026-10-08')`：那是按 UTC 解析的，
 * 东八区会变成 10-08 08:00，西半球直接退回 10-07（calendar.ts 有同样的告诫）。
 */
function validYmd(s) {
  if (typeof s !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(y, mo - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d;
}

/**
 * 「确认上完」这一次课。按 (课程, 真实日历日期) 记账，见 db/schema.sql 的 course_checks。
 *
 * 刻意**不校验**「这一天是不是这门课的上课日」：校历（app/src/utils/calendar.ts 的
 * DAY_RULES）自己写明是示例值、拿到真校历要整表替换，在后端复制一份就是个必然
 * 腐烂的副本，腐烂的后果是**合法打卡被 400 拒掉**，演示当场翻车。又不发积分，
 * 没有刷的动机。
 */
async function checkIn(req, { id }, body) {
  const u = await auth.requireUser(req);

  // ⚠️ 归属校验必须在 INSERT 之前单独做，不能指望 INSERT IGNORE 兜底：
  //    MySQL 的 IGNORE 不止吞重复键 1062，还会把**外键失败 1452** 降级成 warning
  //    并跳过该行，affectedRows 同样是 0 —— 症状与「已经打过卡」完全一样，
  //    会静默返回 200。
  const row = await db.one("SELECT id, schedule_kind FROM courses WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("课程不存在");
  if (row.schedule_kind !== "weekly") throw bad("一次性课程请用「标记为已完成」");

  const date = body && body.date;
  if (!validYmd(date)) throw bad("日期格式应为 YYYY-MM-DD");

  // 幂等：复合主键撞了就跳过，重复点不会出错
  await db.run("INSERT IGNORE INTO course_checks (user_id, course_id, check_date) VALUES (?,?,?)", [
    u.id,
    id,
    date,
  ]);
  return get(req, { id });
}

/**
 * 取消这一次打卡。没打过也算成功（幂等），与 checkIn 形状对称。
 *
 * 用 POST 而不是 DELETE —— app.cjs 的 HAS_BODY 只收 POST/PATCH/PUT，
 * **DELETE 请求读不到 body**，而这里要带 date。
 */
async function cancelCheckIn(req, { id }, body) {
  const u = await auth.requireUser(req);

  const row = await db.one("SELECT id, schedule_kind FROM courses WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("课程不存在");
  if (row.schedule_kind !== "weekly") throw bad("一次性课程请用「标记为已完成」");

  const date = body && body.date;
  if (!validYmd(date)) throw bad("日期格式应为 YYYY-MM-DD");

  await db.run("DELETE FROM course_checks WHERE user_id = ? AND course_id = ? AND check_date = ?", [
    u.id,
    id,
    date,
  ]);
  return get(req, { id });
}

async function create(req, _params, body) {
  const u = await auth.requireUser(req);
  const cols = schedule.toColumns(body.schedule);

  const routeId = body.routeId ? String(body.routeId) : null;
  if (routeId) {
    const r = await db.one("SELECT id FROM routes WHERE id = ?", [routeId]);
    if (!r) throw bad("关联的路线不存在");
  }

  const id = newId("c");
  await db.run(
    `INSERT INTO courses
       (id, user_id, title, teacher, place, category, color, source,
        schedule_kind, start_at, end_at, weekday, start_period, end_period,
        start_week, end_week, week_type, week_ranges, note, done, route_id)
     VALUES (?,?,?,?,?,?,?,?, ?,?,?,?,?,?,?,?,?,?, ?,?,?)`,
    [
      id,
      u.id,
      str(body, "title", { max: 200, label: "课程名" }),
      str(body, "teacher", { max: 100, label: "授课教师" }),
      str(body, "place", { max: 200, label: "上课地点" }),
      pick(body, "category", CATEGORIES),
      pick(body, "color", COURSE_COLORS, { required: false, fallback: null }),
      pick(body, "source", ["manual", "imported"], { required: false, fallback: "manual" }),
      cols.schedule_kind, cols.start_at, cols.end_at, cols.weekday,
      cols.start_period, cols.end_period, cols.start_week, cols.end_week, cols.week_type,
      cols.week_ranges,
      str(body, "note", { required: false, max: 5000, label: "笔记" }),
      body.done ? 1 : null,
      routeId,
    ],
  );

  return get(req, { id });
}

/**
 * 局部更新。
 *
 * 两类字段，来历不同：
 *   · **课程信息**（title / teacher / place / category / schedule）—— 详情页的
 *     「编辑」。它们不该发积分，也不该影响打卡记录：改的是「这门课是什么」，
 *     不是「上没上过」。
 *   · **学习状态**（note / done / routeId）—— 页面上随手勾选。note 和 done
 *     各对应一笔积分（幂等键是课程 id，重复保存不会重复加分）。
 *
 * 校验一律复用 create() 那套（str / pick / schedule.toColumns），不在两条路上
 * 各写一份 —— 两边对「什么算合法」有两份说法，迟早对不上。
 */
async function patch(req, { id }, body) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM courses WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("课程不存在");

  const sets = [];
  const params = [];
  let noteJustSaved = false;
  let justDone = false;

  if (body.title !== undefined) {
    sets.push("title = ?");
    params.push(str(body, "title", { max: 200, label: "课程名" }));
  }

  if (body.teacher !== undefined) {
    sets.push("teacher = ?");
    params.push(str(body, "teacher", { max: 100, label: "授课教师" }));
  }

  if (body.place !== undefined) {
    sets.push("place = ?");
    params.push(str(body, "place", { max: 200, label: "上课地点" }));
  }

  if (body.category !== undefined) {
    sets.push("category = ?");
    params.push(pick(body, "category", CATEGORIES));
  }

  /*
   * 颜色单独走一条：`null` 是合法值（= 回到自动分配），不能用 `if (body.color)` 判 ——
   * 那会把「用户点了自动」当成没传，旧颜色永远清不掉。
   */
  if (body.color !== undefined) {
    sets.push("color = ?");
    params.push(pick(body, "color", COURSE_COLORS, { required: false, fallback: null }));
  }

  /*
   * 停课标记：`false` 是合法值（= 恢复上课），不能用 `if (body.suspended)` 判 ——
   * 那会把「恢复上课」当成没传，课程永远停在停课状态。
   */
  if (body.suspended !== undefined) {
    sets.push("suspended = ?");
    params.push(body.suspended ? 1 : 0);
  }

  if (body.schedule !== undefined) {
    // 十列整批重写。**不能只写用户改到的那几个** —— schedule 是一个判别联合，
    // 从 weekly 改成 once（或反过来）时，旧的 weekday/start_at 必须被一起置空，
    // 否则 kind 和其余列互相矛盾，MySQL 直接以 ck_schedule_shape 拒掉（500）。
    const cols = schedule.toColumns(body.schedule);
    for (const k of SCHEDULE_COLS) {
      sets.push(`${k} = ?`);
      params.push(cols[k]);
    }
  }

  if (body.note !== undefined) {
    const note = str(body, "note", { required: false, max: 5000, label: "笔记" });
    sets.push("note = ?");
    params.push(note);
    if (note && !row.note) noteJustSaved = true;
  }

  if (body.done !== undefined) {
    const done = body.done ? 1 : 0;
    sets.push("done = ?");
    params.push(row.schedule_kind === "once" ? done : null);
    if (body.done && !row.done && row.schedule_kind === "once") justDone = true;
  }

  if (body.routeId !== undefined) {
    const routeId = body.routeId ? String(body.routeId) : null;
    if (routeId) {
      const r = await db.one("SELECT id FROM routes WHERE id = ?", [routeId]);
      if (!r) throw bad("关联的路线不存在");
    }
    sets.push("route_id = ?");
    params.push(routeId);
  }

  if (!sets.length) throw bad("没有要更新的字段");

  await db.tx(async (conn) => {
    await conn.execute(`UPDATE courses SET ${sets.join(", ")} WHERE id = ? AND user_id = ?`, [
      ...params,
      id,
      u.id,
    ]);

    // 积分必须和业务写入在同一个事务里，避免「课标记完成了但分没加」
    if (justDone) await award(conn, u.id, "course", id, `完成课程 · ${row.title}`);
    if (noteJustSaved) await award(conn, u.id, "note", id, `撰写学习笔记 · ${row.title}`);
  });

  return get(req, { id });
}

/**
 * 删除课程。
 * 刻意不回收已得的分 —— 课从课表里移走，不代表当时没上过。
 * （与前端的 removeCourse 行为一致：它也只删记录不动积分。）
 */
async function remove(req, { id }) {
  const u = await auth.requireUser(req);
  const r = await db.run("DELETE FROM courses WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!r.affectedRows) throw notFound("课程不存在");
  return { ok: true };
}

/**
 * 清空某个用户的课表：课程、按天打卡、导入任务与条目。**一行都不动 point_logs。**
 *
 * 与逐门 remove() 是同一条口径：课从课表里移走，不代表当时没上过，已发的分不回收。
 * 所以这里绝不碰积分表 —— 学生清空之后积分、等级、影集、善举全都原样。
 *
 * ⚠️ 调用方必须**已经开了事务**、并把那条 conn 传进来（同 api/auth.cjs 的 purgeUser 约定）。
 *    这里绝不能用 db.run / db.many —— 那会另取一条池连接，既不在事务里，
 *    又可能与事务持有的行锁互等。
 *
 * ⚠️ 顺序是**先子表后主表**，照 seed.cjs 的 seedUser 清场：import_task_items 靠
 *    子查询挂到 task_id 上，反过来先删 import_tasks 就一条都找不到了。
 *    course_checks 的外键虽然是 ON DELETE CASCADE，仍显式删一遍 ——
 *    「不靠级联」是本项目删数据的既定原则（见 api/auth.cjs 里 purgeUser 上方那段）：
 *    级联一旦在线上库缺失，那条语句不报错、不留痕、数据还在。
 *
 * ⚠️ 这里返回的列名（course_checks / import_task_items / import_tasks / courses）
 *    就是前端 ResetCoursesResult 的形状，改名要两边一起改。
 *
 * ⚠️ **一个必须知道的副作用**：schema 里有两条外键指向 courses 且是 ON DELETE SET NULL
 *    —— deeds.related_course_id（善举的关联课程）和 import_task_items.conflict_with
 *    （导入条目的冲突指向）。删课之后，引用被删课程的那几条**善举会保留、积分也保留**，
 *    只是它的「关联课程」字段被置空。这是数据库替我们做的，也正是想要的结果
 *    （清课表不该牵连善举），但它**不声不响**，所以写在这里备案。
 */
async function clearCourses(conn, userId) {
  const del = async (sql) => (await conn.execute(sql, [userId]))[0].affectedRows;
  return {
    course_checks: await del("DELETE FROM course_checks WHERE user_id = ?"),
    import_task_items: await del(
      "DELETE FROM import_task_items WHERE task_id IN (SELECT id FROM import_tasks WHERE user_id = ?)",
    ),
    import_tasks: await del("DELETE FROM import_tasks WHERE user_id = ?"),
    courses: await del("DELETE FROM courses WHERE user_id = ?"),
  };
}

/**
 * 清空**自己**的课表（学生自助）。
 *
 * 用 POST 而不是 DELETE：这是「做一次动作」，语义上也没有一个 id 可删 ——
 * `DELETE /api/courses/:id` 那条是「删列表里某一门」。
 * ⚠️ `reset` 这个字面段不会和课程 id 撞：课程 id 全是 `c-` 开头的短 id（见 http.cjs 的 newId）。
 *
 * 刻意**不拦演示账号**：演示账号的自助重置是可逆的（网页版「我的」页有现成的
 * 「重置演示数据」）；「排除演示账号」那条边界只针对管理员的一键清全体。
 */
async function reset(req) {
  const u = await auth.requireUser(req);
  const deleted = await db.tx((conn) => clearCourses(conn, u.id));
  const total = Object.values(deleted).reduce((a, b) => a + b, 0);
  // 只记「谁 + 清了多少行」，不记课程内容
  console.log(`[courses] ${u.username} 清空了自己的课表，共 ${total} 行（积分未动）`);
  return { ok: true, deleted };
}

module.exports = { list, get, create, patch, remove, checkIn, cancelCheckIn, reset, clearCourses };
