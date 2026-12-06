/**
 * 管理后台接口。
 *
 * ── 两种身份，一条分界线 ──────────────────────────────────────
 *
 *   admin（管理员）        全站。`auth.requireAdmin(req)`
 *   classadmin（班级管理员） **只碰本班**。`scopeOf(req)` + 把范围传给 targetUser
 *
 * 班级管理员能做的：看本班学生、重置本班学生的课表与密码、给本班发通知。
 * 不能做的：停用/删除、改角色、善举审核、内容管理、班级增删改、清全体课表。
 * 这条界线是**逐接口**划的，不是「进得来后台就都能干」—— 所以每个 handler
 * 的第一句要么是 requireAdmin、要么是 scopeOf，没有第三种写法。
 *
 * 四个模块放在一个文件里，而不是拆成 api/admin/*.cjs 一个资源一个文件：
 * 那样 src/api/admin/users.cjs 里的 `../auth.cjs` 会指向 src/api/auth.cjs
 * 而不是 src/auth.cjs，两个「auth.cjs」靠相对层级区分太容易看错 ——
 * 而鉴权引错文件的后果是静默的权限漏洞。单文件里 `require("../auth.cjs")`
 * 无歧义，`app.cjs` 也只需要多一行 require。超过 ~1500 行再拆。
 *
 * ⚠️ 三条框架约束（改这个文件前先读）：
 *
 * 1. **query string 在 app.cjs 那层就被丢掉了**（它只用 req.url 取 pathname）。
 *    handler 的 params 里只有路径上的具名段，没有 ?limit=20。要读查询参数
 *    只能拿着 req 自己再解析一遍 —— 见本文件的 queryOf()。
 *
 * 2. **DELETE 读不到请求体**（app.cjs 的 HAS_BODY 只含 POST/PATCH/PUT）。
 *    所以「需要带参数才敢执行」的写操作一律走 POST：删用户要敲登录名确认，
 *    就绝不能是 DELETE（confirm 会静默变成 undefined，确认形同虚设）。
 *    不需要 body 的（删照片、下架课程）才用 DELETE。
 *
 * 3. **列表查询的 SQL 形状必须固定**，筛选条件一律走「哨兵值 + `? = '' OR ...`」，
 *    绝不在 JS 里拼 WHERE。db.cjs 用的是 pool.execute（预处理语句），而
 *    config.db.maxPreparedStatements 是 100 —— 按筛选组合动态拼 SQL，光三个
 *    列表页就能多出二十几条互不相同的语句，加上原有的就贴着上限了，
 *    超了会直接报错。固定形状则每个接口只占一条。
 *
 * ⚠️ 这里**没有**、也**不该有**路线删除接口。理由见 routePatch 上方那段注释。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const config = require("../config.cjs");
const S = require("../serialize.cjs");
const schedule = require("../schedule.cjs");
const { award } = require("../points.cjs");
const accountApi = require("./auth.cjs");
const coursesApi = require("./courses.cjs");
const classApi = require("./classes.cjs");
const catalog = require("../catalog.cjs");
const { str, int, pick, bad, notFound, conflict, forbidden, newId } = require("../http.cjs");

// ── 工具 ─────────────────────────────────────────────────────

/**
 * 取查询参数。
 *
 * ⚠️ 见文件头约束 1：app.cjs 那层把 query string 丢了，这里只能自己解析 req.url。
 *    解析失败不抛错 —— 后台少个筛选条件不该让整个页面报错。
 */
function queryOf(req) {
  try {
    return new URL(String(req.url || "/"), "http://localhost").searchParams;
  } catch {
    return new URLSearchParams();
  }
}

/** 取字符串型筛选条件，缺省给空串（配合 SQL 里的 `? = ''` 哨兵） */
function filterOf(req, key, allowed) {
  const v = (queryOf(req).get(key) || "").trim();
  if (!v) return "";
  if (allowed && !allowed.includes(v)) return "";
  return v;
}

/**
 * 取分页参数。返回值**保证是整数**。
 *
 * ⚠️ 下面 SQL 里的 `LIMIT ${limit} OFFSET ${offset}` 是字符串拼接，
 *    安全性**完全依赖**「这里返回的一定是经 Number + Math.floor + 钳制过的整数」。
 *    改这个函数时务必守住这条 —— 一旦让它透传原始字符串就是注入口子。
 *    （不用占位符 `LIMIT ?` 是因为 mysql2 的 execute 对 LIMIT 绑定
 *      在不同版本上行为不一致，有的版本直接语法错。）
 *
 * ⚠️ `Number(null)` 是 **0** 不是 NaN —— 参数缺失时必须先判 null，
 *    否则 `?limit` 不给会变成「取 1 条」，而不是取 defaultLimit。
 */
function paging(req, { defaultLimit = 20, maxLimit = 100 } = {}) {
  const sp = queryOf(req);
  const lRaw = sp.get("limit");
  const oRaw = sp.get("offset");
  const lNum = lRaw === null ? NaN : Number(lRaw);
  const oNum = oRaw === null ? NaN : Number(oRaw);
  return {
    limit: Number.isFinite(lNum) ? Math.min(maxLimit, Math.max(1, Math.floor(lNum))) : defaultLimit,
    offset: Number.isFinite(oNum) ? Math.max(0, Math.floor(oNum)) : 0,
  };
}

/**
 * 启停筛选的哨兵值。
 * `0` = 只看停用 / `1` = 只看启用 / `-1` = 全部（is_active 是 TINYINT，永不等于 -1）
 */
function activeOf(req) {
  const v = (queryOf(req).get("active") || "").trim();
  if (v === "1" || v === "true") return 1;
  if (v === "0" || v === "false") return 0;
  return -1;
}

/**
 * LIKE 的模糊匹配串。
 *
 * ⚠️ 必须转义 `%` `_` —— 搜索框里敲一个 `%` 就能匹配全表，敲 `_` 匹配任意单字，
 *    用户会以为自己搜出了数据。
 *
 * ⚠️ 用 `!` 当转义符而不是反斜杠：MySQL 的 LIKE 默认转义符是 `\`，但开了
 *    NO_BACKSLASH_ESCAPES 的实例上不是。`ESCAPE '!'` 把转义符写在 SQL 里，
 *    与实例配置无关。
 */
function likeOf(q) {
  return `%${String(q).replace(/[!%_]/g, (c) => "!" + c)}%`;
}

/** 取布尔字段（后台的开关类入参） */
function bool(body, key) {
  const v = body?.[key];
  if (v === undefined || v === null || v === "") throw bad(`缺少字段：${key}`);
  if (typeof v === "boolean") return v;
  if (v === 1 || v === 0 || v === "1" || v === "0") return Boolean(Number(v));
  if (v === "true" || v === "false") return v === "true";
  throw bad(`${key} 必须是 true 或 false`);
}

/** 取小数并做范围校验（DECIMAL 列用） */
function decimal(body, key, { min, max, label }) {
  const name = label || key;
  const n = Number(body?.[key]);
  if (!Number.isFinite(n)) throw bad(`${name} 必须是数字`);
  if (n < min || n > max) throw bad(`${name} 必须在 ${min} ~ ${max} 之间`);
  // DECIMAL(6,1)：留一位小数，免得 "5.25" 被 MySQL 静默四舍五入
  return Math.round(n * 10) / 10;
}

/** 分页返回的统一形状 */
function page(items, total, offset) {
  return { items, total, truncated: offset + items.length < total };
}

// ── 行 → JSON ────────────────────────────────────────────────
//
// 这三个映射刻意放在这里而不是 serialize.cjs：那是学生端契约
// （前端 src/types/index.ts 的镜像），后台的对应物是 app/src/api/admin.ts，
// 没有第二个消费者。混进 serialize.cjs 反而会让「改一处忘了另一处」。

/**
 * 用户行 → 后台用的 JSON。
 *
 * ⚠️ 入参的行**必须**来自显式的列清单，绝不能是 `SELECT u.*` ——
 *    users 表里有 password_hash。这里就算不输出它，一旦有人在中间加了句
 *    `...row` 展开，口令哈希就上了公网。列名写死在 SQL 里，从源头堵住。
 */
function toAdminUser(row) {
  return {
    id: Number(row.id),
    username: row.username,
    displayName: row.display_name,
    role: row.role,
    active: Boolean(row.is_active),
    createdAt: row.created_at,
    // 班级 / 学院 / 学号。classCode 由级数 + 班号**现拼**（见 USER_COLS），
    // 用户没选班级时是空串 —— 前端要把它显示成「未选班级」而不是留白。
    classId: row.class_id || null,
    classCode: row.grade_no != null ? classApi.codeOf(row.grade_no, row.class_no) : "",
    // 级数 / 班号单独也给一份 —— 后台列表要显示「25 级 1 班」，而从编号 251
    // 反解是歧义的（2 级 51 班也是 251）。没选班级时是 null
    gradeNo: row.grade_no != null ? Number(row.grade_no) : null,
    classNo: row.class_no != null ? Number(row.class_no) : null,
    college: row.college || "",
    major: row.major || "",
    studentNo: row.student_no || "",
    courses: Number(row.courses || 0),
    photos: Number(row.photos || 0),
    deeds: Number(row.deeds || 0),
    checkins: Number(row.checkins || 0),
    points: Number(row.points || 0),
    lastLogin: row.last_login || null,
  };
}

/** 善举行 → 后台用的 JSON（带提交人与审核人，学生端的 S.deed 不含这些） */
function toAdminDeed(row) {
  return {
    id: row.id,
    userId: Number(row.user_id),
    username: row.username,
    userName: row.display_name,
    date: row.deed_date,
    place: row.place,
    type: row.type,
    description: row.description,
    points: row.award_points,
    status: row.status,
    reviewedAt: row.reviewed_at || null,
    // 种子里灌的那几条已通过的历史数据，reviewed_by 是 NULL ——
    // 前端要显示成「—（历史数据）」而不是空白，详见 AdminDeedsPage
    reviewerName: row.reviewer_name || null,
    createdAt: row.created_at,
  };
}

/**
 * 照片行 → 后台列表用的 JSON。**不含 dataUrl。**
 *
 * ⚠️ 见 photoList 上方那段红线注释。这里只给一个体积数字，真要看图走 photoGet。
 */
function toAdminPhoto(row) {
  return {
    id: row.id,
    userId: Number(row.user_id),
    username: row.username,
    userName: row.display_name,
    caption: row.caption,
    routeId: row.route_id || null,
    routeTitle: row.route_title || null,
    checkpointId: row.checkpoint_id || null,
    takenAt: row.taken_at,
    placeName: row.place_name,
    watermarked: Boolean(row.watermarked),
    // base64 文本是二进制体积的约 4/3。这里给原始文本长度，前端自己换算显示
    bytes: Number(row.data_len || 0),
  };
}

// ── 防呆 ─────────────────────────────────────────────────────
//
// 这些断言必须在**服务端**成立。前端也会拦一道，但那只省用户一次白跑，
// 绕过它只要一行 curl。

/**
 * 鉴权 + 定范围。**所有后台 handler 的第一句**。
 *
 *   admin      → 全站，isAdmin = true、classId = null
 *   classadmin → 只碰本班，isAdmin = false、classId = 自己那个班
 *   其它角色   → 403（requireRole 抛）
 *
 * ⚠️ 拿到 isAdmin = **false** 时不代表「这个接口不能用」，而是「用的时候必须
 *    带范围」。凡是面向学生的读写，都要把 scope 交给 targetUser 或拼进 WHERE 哨兵；
 *    忘了收范围，班管就能摸到别班学生的课表和密码 —— 那正是这条设计要防的事。
 */
async function scopeOf(req) {
  const u = await auth.requireRole(req, "admin", "classadmin");
  return { u, isAdmin: u.role === "admin", classId: u.classId };
}

/**
 * 取出要操作的目标账号，顺带做完全部防呆。**任何用户写操作的第一句都应该是它。**
 *
 * 规则（按顺序，先失败的先报）：
 *   1. id 不合法 / 查不到 → 400 / 404。绝不能让「删一个不存在的 id」变成静默成功。
 *   2. 演示账号 → 403。它是给评委看的，停掉/删掉整个演示当场就废了，
 *      与 deleteAccount 里那条是同一条边界（config.demoUsername）。
 *   3. **目标是 admin → 403，一律不动。**
 *      这一条同时覆盖「不能停用/删除自己」和「不能弄掉最后一个管理员」——
 *      管理员自己的 role 就是 admin，比逐个判断简单，也不会数错。
 *      代价是后台**没有任何**处置 admin 账号的途径，这是**有意的**：
 *      只有一个例外口子（服务器上 `建库.mjs --reset-admin`）比五条特例好记，
 *      而且「拿到后台的人也锁不死你」。
 *   4. **班管的范围闸**：非 admin 的调用者只能操作**本班**学生。
 *      两边 class_id 都得非空且相等 —— 一个自己都没选班级的班管，
 *      范围是空集，谁都管不到（而不是「全班都归他」）。没选班级的学生
 *      （class_id 为 NULL）同样落在这道闸外面，前端要提醒他们去选班。
 *
 * ⚠️ 必须在**改动任何数据之前**调用 —— 早失败，也别为一个注定被拒的操作
 *    白跑一次 16MB 内存的 scrypt。
 */
async function targetUser(id, scope) {
  if (!/^\d+$/.test(String(id))) throw bad("账号 id 不合法");

  const row = await db.one(
    "SELECT id, username, display_name, role, is_active, class_id FROM users WHERE id = ?",
    [id],
  );
  if (!row) throw notFound("账号不存在");

  if (row.username === config.demoUsername) {
    throw forbidden("演示账号不开放停用或删除。那是给评委看的账号，动了整个演示就废了");
  }
  if (row.role === "admin") {
    throw forbidden(
      "管理员账号不能在后台停用、改密码或删除。要重置口令请在服务器上跑 建库.mjs --reset-admin",
    );
  }
  if (scope && !scope.isAdmin) {
    if (!scope.classId || row.class_id !== scope.classId) {
      throw forbidden("这个学生不在你管的班级里");
    }
  }
  return row;
}

// ── 数据总览 ─────────────────────────────────────────────────

/**
 * 一次给全的统计。前端只调这一个接口就能画完整页，少一堆往返。
 *
 * ⚠️ `(SELECT COUNT(*) FROM photos)` 数的是**行数**，不会去读 data_url —— 这是安全的。
 *    千万别图省事写成 `SUM(CHAR_LENGTH(data_url))` 当「存储占用」：那会把每张图的
 *    base64 全读进内存，在只有 1.6GB 内存的机器上就是一次自伤。
 */
const STATS_SQL = `
  SELECT
    (SELECT COUNT(*) FROM users)                                    AS users_total,
    (SELECT COUNT(*) FROM users WHERE role = 'student')             AS users_student,
    (SELECT COUNT(*) FROM users WHERE role = 'admin')               AS users_admin,
    (SELECT COUNT(*) FROM users WHERE role = 'classadmin')          AS users_classadmin,
    (SELECT COUNT(*) FROM users WHERE is_active = 0)                AS users_disabled,
    (SELECT COUNT(*) FROM users WHERE created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)) AS users_7d,
    (SELECT COUNT(*) FROM courses)                                  AS courses,
    (SELECT COUNT(*) FROM routes WHERE user_id IS NULL)             AS routes_template,
    (SELECT COUNT(*) FROM route_checkpoints)                        AS checkpoints,
    (SELECT COUNT(*) FROM user_checkpoint_checkins)                 AS checkins,
    (SELECT COUNT(DISTINCT user_id) FROM user_checkpoint_checkins)  AS checkin_users,
    (SELECT COUNT(*) FROM photos)                                   AS photos,
    (SELECT COUNT(*) FROM deeds)                                    AS deeds_total,
    (SELECT COUNT(*) FROM deeds WHERE status = '待审核')             AS deeds_pending,
    (SELECT COUNT(*) FROM deeds WHERE status = '已通过')             AS deeds_approved,
    (SELECT COUNT(*) FROM deeds WHERE status = '未通过')             AS deeds_rejected,
    (SELECT COALESCE(SUM(value), 0) FROM point_logs)                AS points_total`;

async function stats(req) {
  await auth.requireAdmin(req);

  const c = await db.one(STATS_SQL);

  // 两条「最近」小列表。都显式枚举列、都 LIMIT 5：
  // 总览页只需要一个「有没有事情要做」的信号，不是又一份列表。
  const [pending, recent] = await Promise.all([
    db.many(
      `SELECT d.id, d.type, d.deed_date, u.display_name
         FROM deeds d JOIN users u ON u.id = d.user_id
        WHERE d.status = '待审核'
        ORDER BY d.created_at ASC
        LIMIT 5`,
    ),
    db.many(
      `SELECT id, username, display_name, role, created_at
         FROM users ORDER BY created_at DESC, id DESC LIMIT 5`,
    ),
  ]);

  const n = (k) => Number(c[k] || 0);
  return {
    users: {
      total: n("users_total"),
      student: n("users_student"),
      admin: n("users_admin"),
      // 班管既不是 student 也不是 admin —— 不单列出来的话，
      // 总览页上会出现「总数 5、学生 3、管理员 1」少了一个人的情况
      classadmin: n("users_classadmin"),
      disabled: n("users_disabled"),
      newIn7d: n("users_7d"),
    },
    content: {
      courses: n("courses"),
      routesTemplate: n("routes_template"),
      checkpoints: n("checkpoints"),
      photos: n("photos"),
    },
    deeds: {
      total: n("deeds_total"),
      pending: n("deeds_pending"),
      approved: n("deeds_approved"),
      rejected: n("deeds_rejected"),
    },
    checkins: { total: n("checkins"), users: n("checkin_users") },
    points: { total: n("points_total") },
    recentPendingDeeds: pending.map((r) => ({
      id: r.id,
      type: r.type,
      date: r.deed_date,
      userName: r.display_name,
    })),
    recentUsers: recent.map((r) => ({
      id: Number(r.id),
      username: r.username,
      displayName: r.display_name,
      role: r.role,
      createdAt: r.created_at,
    })),
  };
}

// ── 用户管理 ─────────────────────────────────────────────────

/**
 * 用户列表。
 *
 * ⚠️ **绝不 `SELECT u.*`** —— users 表里有 password_hash。就算序列化时挑字段，
 *    一旦有人在中间加一句 `{...row}` 就是把口令哈希发到了公网。
 *    列名写死在 SQL 里，从源头堵住。自测里有一条断言卡死这点。
 *
 * 每行的 courses/photos/deeds/checkins/points 是相关子查询（只读，不落库）。
 * 几十行规模下完全够用；真上千行要改成 LEFT JOIN 聚合。
 *
 * 筛选走哨兵，SQL 形状固定（见文件头约束 3）。`q` 为 '' 时那三个占位符照样绑上,
 * MySQL 会自己短路 —— 就算不短路，`'' = ''` 已经为真，行的取舍不变。
 */
const USER_COLS = `
  u.id, u.username, u.display_name, u.role, u.is_active, u.created_at,
  u.class_id, u.student_no, u.college, u.major, cls.grade_no, cls.class_no,
  (SELECT COUNT(*) FROM courses  c  WHERE c.user_id  = u.id) AS courses,
  (SELECT COUNT(*) FROM photos   p  WHERE p.user_id  = u.id) AS photos,
  (SELECT COUNT(*) FROM deeds    d  WHERE d.user_id  = u.id) AS deeds,
  (SELECT COUNT(*) FROM user_checkpoint_checkins ci WHERE ci.user_id = u.id) AS checkins,
  (SELECT COALESCE(SUM(pl.value), 0) FROM point_logs pl WHERE pl.user_id = u.id) AS points,
  (SELECT MAX(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login`;

const USER_FROM = "FROM users u LEFT JOIN classes cls ON cls.id = u.class_id";

/**
 * ⚠️ 最后那两行是**班管的范围闸**（哨兵值同样是 ''）。
 *    管理员的 classScope 恒为 ''（不筛），班管的恒为自己的 class_id。
 *    顺序与 userList 里 push 进 args 的顺序必须一一对应。
 */
const USER_WHERE = `
  WHERE (? = '' OR u.username LIKE ? ESCAPE '!' OR u.display_name LIKE ? ESCAPE '!')
    AND (? = '' OR u.role = ?)
    AND (? = -1 OR u.is_active = ?)
    AND (? = '' OR u.class_id = ?)`;

async function userList(req) {
  const scope = await scopeOf(req);
  const { limit, offset } = paging(req);

  const q = filterOf(req, "q");
  const role = filterOf(req, "role", ["student", "teacher", "admin", "classadmin"]);
  const active = activeOf(req);
  // 班管：范围写死在自己那个班，**忽略**前端传来的任何 class 筛选
  //（否则改一下 query string 就能看别班）。管理员则接受前端的班级筛选。
  const classScope = scope.isAdmin
    ? filterOf(req, "classId", null)
    : scope.classId || "\u0000"; // 班管没有班级 → 一个匹配不到任何人的哨兵值
  const like = likeOf(q);
  const args = [q, like, like, role, role, active, active, classScope, classScope];

  const [rows, cnt] = await Promise.all([
    db.many(
      `SELECT ${USER_COLS} ${USER_FROM} ${USER_WHERE}
        ORDER BY u.created_at DESC, u.id DESC
        LIMIT ${limit} OFFSET ${offset}`,
      args,
    ),
    // total 用不带子查询的 COUNT，比把上面那堆相关子查询跑第二遍便宜得多
    db.one(`SELECT COUNT(*) AS n ${USER_FROM} ${USER_WHERE}`, args),
  ]);

  return page(rows.map(toAdminUser), Number(cnt.n || 0), offset);
}

/** 单个用户 + 最近 20 条积分明细 */
async function userGet(req, { id }) {
  const scope = await scopeOf(req);
  if (!/^\d+$/.test(String(id))) throw bad("账号 id 不合法");

  const row = await db.one(`SELECT ${USER_COLS} ${USER_FROM} WHERE u.id = ?`, [id]);
  if (!row) throw notFound("账号不存在");
  // 班管越班看别人 = 直接当 404，不告诉他「这个人存在但不在你班上」
  if (!scope.isAdmin && row.class_id !== scope.classId) throw notFound("账号不存在");

  const logs = await db.many(
    "SELECT label, value, created_at FROM point_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT 20",
    [id],
  );

  return {
    user: toAdminUser(row),
    pointLog: logs.map((r) => ({ at: r.created_at, source: r.label, value: Number(r.value) })),
  };
}

/**
 * 停用 / 启用。
 *
 * ⚠️ 停用要**顺手删光该账号的会话**。只改 is_active 的话，那台设备上已经打开的
 *    页面会继续发请求（requireUser 会拒，但用户看到的是每点一次弹一条错），
 *    而且他点「退出登录」就能回到登录页 —— 看起来像没停用成功。
 *    删会话 = 下一次请求就是 401，前端立刻清 token 退回登录页。
 */
async function userSetActive(req, { id }, body) {
  await auth.requireAdmin(req);
  const target = await targetUser(id);
  const active = bool(body, "active");

  await db.tx(async (conn) => {
    await conn.execute("UPDATE users SET is_active = ? WHERE id = ?", [active ? 1 : 0, target.id]);
    if (!active) {
      // sessions 主键是 token，**没有 id 列**，只能按 user_id 删（= 所有设备一起下线）
      const [r] = await conn.execute("DELETE FROM sessions WHERE user_id = ?", [target.id]);
      console.log(
        `[admin] 停用账号 ${target.username}（id=${target.id}），已清除 ${r.affectedRows} 个会话`,
      );
    }
  });

  return { ok: true, active };
}

/**
 * 重置密码。
 *
 * ⚠️ 目标**已经过 targetUser 的防呆** —— 所以这里改不了任何 admin 账号的口令。
 *    管理员忘了口令只能上服务器跑 `建库.mjs --reset-admin`，这是有意的单一出口。
 *
 * ⚠️ 口令只以 scrypt 哈希入库，**绝不写日志、绝不回显**。
 *    重置后同样要删光会话：改口令的常见原因是旧口令泄露了，不踢下线等于没改。
 */
async function userResetPassword(req, { id }, body) {
  const scope = await scopeOf(req);
  const target = await targetUser(id, scope);
  const password = str(body, "password", { min: 6, max: 128, label: "新密码" });

  const hash = await auth.hashPassword(password);
  await db.tx(async (conn) => {
    await conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", [hash, target.id]);
    await conn.execute("DELETE FROM sessions WHERE user_id = ?", [target.id]);
  });

  console.log(
    `[${scope.u.role}] 已重置账号 ${target.username}（id=${target.id}）的口令并作废其全部会话`,
  );
  return { ok: true };
}

/**
 * 彻底删除一个账号。**不可逆。**
 *
 * ⚠️ 必须 POST 不能 DELETE —— 要带 confirm 做二次确认，而 DELETE 的请求体根本
 *    读不进来（app.cjs 的 HAS_BODY），confirm 会静默变成 undefined，确认形同虚设。
 *
 * ⚠️ 删除逻辑**复用 api/auth.cjs 的 purgeAccount**，不在这里重写一份 11 张表的
 *    清单。两处清单一旦分叉，漏掉的那张表就会留下无主数据，而且不报错。
 *    注意上面那句 require 写的是 `./auth.cjs`（= src/api/auth.cjs），
 *    不是 `../auth.cjs`（= src/auth.cjs，鉴权模块）。
 */
async function userRemove(req, { id }, body) {
  await auth.requireAdmin(req);
  const target = await targetUser(id);

  // 敲一遍登录名才放行。前端也拦一道，但前端那道不算数
  const confirm = str(body, "confirm", { max: 64, label: "确认文本" });
  if (confirm.toLowerCase() !== target.username) {
    throw bad("确认文本与登录名不一致，账号没有删除");
  }

  const deleted = await db.tx((conn) => accountApi.purgeAccount(conn, target.id));
  const total = Object.values(deleted).reduce((a, b) => a + b, 0);
  // 只记「谁 + 删了多少行」，不记任何凭据
  console.log(`[admin] 账号已删除：${target.username}（id=${target.id}，共清理 ${total} 行）`);

  return { ok: true, deleted };
}

/**
 * 设置 / 撤销**班级管理员**。
 *
 * body: `{ role: 'student' | 'classadmin' }`
 *
 * ⚠️ **只有 admin 能用**（requireAdmin，不是 scopeOf）—— 班级管理员不能任命别的
 *    班级管理员，那是「谁的班」这件事本身。
 *
 * ⚠️ 升为班管必须**先有班级**（`class_id` 非空）：班管的全部权限都建立在
 *    「本班」这个范围上，没有班级的班管范围是空集，登进后台只会看到一片空白。
 *
 * ⚠️ 目标由 targetUser 防呆（挡住 admin 与演示账号）。一个**已是班管的人**
 *    会被放过 —— 那正是「把他降回学生」需要的路径。
 */
async function userSetRole(req, { id }, body) {
  await auth.requireAdmin(req);
  const role = pick(body, "role", ["student", "classadmin"], { label: "角色" });
  const target = await targetUser(id);

  if (role === "classadmin" && !target.class_id) {
    throw bad("这位同学还没有选择班级。先让他在「我的」里选好班级，再设为班级管理员");
  }

  // role 一变，requireUser 下次查库就是新值 —— 不需要清会话（对比：改口令必须清）
  await db.run("UPDATE users SET role = ? WHERE id = ?", [role, target.id]);

  console.log(
    role === "classadmin"
      ? `[admin] ${target.username}（id=${target.id}）已设为班级管理员`
      : `[admin] ${target.username}（id=${target.id}）已降回学生`,
  );
  return { ok: true, role };
}

// ── 班级管理 ─────────────────────────────────────────────────
//
// student 看的是公开的 GET /api/classes（只读、无鉴权，见 api/classes.cjs）；
// 这一组是后台的读写，全部 requireAdmin。

function toAdminClass(row) {
  return {
    id: row.id,
    gradeNo: Number(row.grade_no),
    classNo: Number(row.class_no),
    // 显示用的编号，如 25 级 1 班 → "251"。它是拼出来的，不是唯一键
    code: classApi.codeOf(row.grade_no, row.class_no),
    college: row.college,
    major: row.major || "",
    sortOrder: Number(row.sort_order || 0),
    members: Number(row.members || 0),
    admins: Number(row.admins || 0),
    createdAt: row.created_at,
  };
}

/**
 * 班级的完整显示名：学院 · 专业 · 25 级 1 班。
 *
 * ⚠️ 唯一键扩展后，同一个「25 级 1 班」会同时存在于多个学院/专业，
 *    日志和报错里只说级班号就分不清说的是哪一个。
 */
function classLabelOf(row) {
  const parts = [row.college];
  if (row.major) parts.push(row.major);
  parts.push(`${row.grade_no} 级 ${row.class_no} 班`);
  return parts.join(" · ");
}

/** 级数 / 班号：1~100 的整数。范围照 db/schema.sql 的注释 */
function gradeNoOf(body, key) {
  return int(body, key, { min: 1, max: 100, label: key === "gradeNo" ? "级数" : "班号" });
}

/** 班级列表（含每班人数与班管数） */
async function classList(req) {
  await auth.requireAdmin(req);
  const rows = await db.many(
    `SELECT c.id, c.grade_no, c.class_no, c.college, c.major, c.sort_order, c.created_at,
            (SELECT COUNT(*) FROM users u WHERE u.class_id = c.id) AS members,
            (SELECT COUNT(*) FROM users u WHERE u.class_id = c.id AND u.role = 'classadmin') AS admins
       FROM classes c
      ORDER BY c.sort_order ASC, c.college ASC, c.major ASC, c.grade_no ASC, c.class_no ASC`,
  );
  // 班级是几十个量级，不分页 —— 前端一次拿全，用它画分组标签。
  return page(rows.map(toAdminClass), rows.length, 0);
}

async function classCreate(req, _params, body) {
  await auth.requireAdmin(req);
  const gradeNo = gradeNoOf(body, "gradeNo");
  const classNo = gradeNoOf(body, "classNo");
  const college = str(body, "college", { max: 100, min: 1, label: "学院" });
  // 旧后台（v2.3 及以前）不传 major —— 必须可选，不能 400
  const major = str(body, "major", { required: false, max: 100, label: "专业" }) || "";
  const sortOrder = int(body, "sortOrder", { required: false, min: -9999, max: 9999, fallback: 0 }) || 0;

  // 专业非空时必须属于所选学院。空专业是合法值（继续教育学院 / 历史数据）。
  // 学院本身不在目录里（学校改名前的旧值）时无从判断，原样放行。
  if (major && catalog.isKnownCollege(college) && !catalog.isKnownMajor(college, major)) {
    throw bad(`专业「${major}」不属于${college}`);
  }

  // ⚠️ 查重查的是**四元组**（学院 + 专业 + 级数 + 班号），不是拼出来的编号 ——
  //    「25 级 1 班」和「2 级 51 班」拼出来都是 251；旧版只比级数+班号，
  //    则不同学院/不同专业的同名班级会被误判成重复（本次要修的 bug）。
  const dup = await db.one(
    `SELECT id FROM classes
      WHERE college = ? AND major = ? AND grade_no = ? AND class_no = ?`,
    [college, major, gradeNo, classNo],
  );
  if (dup) {
    throw conflict(`${classLabelOf({ college, major, grade_no: gradeNo, class_no: classNo })} 已经有了`);
  }

  const id = newId("cls");
  try {
    await db.run(
      "INSERT INTO classes (id, grade_no, class_no, college, major, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
      [id, gradeNo, classNo, college, major, sortOrder],
    );
  } catch (e) {
    // 并发下两个管理员同时提交，唯一键兜底（1062）
    if (e && e.errno === 1062) {
      throw conflict(`${classLabelOf({ college, major, grade_no: gradeNo, class_no: classNo })} 已经有了`);
    }
    throw e;
  }
  console.log(
    `[admin] 新建班级 ${classLabelOf({ college, major, grade_no: gradeNo, class_no: classNo })}`,
  );
  return { ok: true, id };
}

async function classPatch(req, { id }, body) {
  await auth.requireAdmin(req);
  const cur = await db.one("SELECT * FROM classes WHERE id = ?", [id]);
  if (!cur) throw notFound("班级不存在");

  // 读当前值 → 覆盖被显式传的字段 → 一条固定形状的 UPDATE
  //（同 api/me.cjs 的 update：不按传了几个字段拼 SET 片段，省预处理语句）
  const next = {
    grade_no: cur.grade_no,
    class_no: cur.class_no,
    college: cur.college,
    major: cur.major || "",
    sort_order: cur.sort_order,
  };

  if (body.gradeNo !== undefined) next.grade_no = gradeNoOf(body, "gradeNo");
  if (body.classNo !== undefined) next.class_no = gradeNoOf(body, "classNo");
  if (body.college !== undefined) {
    next.college = str(body, "college", { max: 100, min: 1, label: "学院" });
  }
  if (body.major !== undefined) {
    next.major = str(body, "major", { required: false, max: 100, label: "专业" }) || "";
    if (
      next.major &&
      catalog.isKnownCollege(next.college) &&
      !catalog.isKnownMajor(next.college, next.major)
    ) {
      throw bad(`专业「${next.major}」不属于${next.college}`);
    }
  } else if (next.college !== cur.college && next.major) {
    // 只改了学院、没传专业（旧后台）：旧专业属于新学院就保留，
    // 不属于就清空 —— 不报 400，否则旧客户端改学院会直接失败。
    // 新学院不在目录里时无从判断，保留原值。
    if (catalog.isKnownCollege(next.college) && !catalog.isKnownMajor(next.college, next.major)) {
      next.major = "";
    }
  }
  if (body.sortOrder !== undefined) {
    next.sort_order = int(body, "sortOrder", { min: -9999, max: 9999, label: "排序" }) || 0;
  }

  // 四元组任一变化都要重新查重
  if (
    next.college !== cur.college ||
    next.major !== (cur.major || "") ||
    next.grade_no !== cur.grade_no ||
    next.class_no !== cur.class_no
  ) {
    const dup = await db.one(
      `SELECT id FROM classes
        WHERE college = ? AND major = ? AND grade_no = ? AND class_no = ? AND id <> ?`,
      [next.college, next.major, next.grade_no, next.class_no, id],
    );
    if (dup) throw conflict(`${classLabelOf(next)} 已经有了`);
  }

  // ⚠️ 班级 UPDATE 与 users 快照同步必须在**同一个事务**里：分开写的话，
  //    第二条失败会留下「班级改了、全班资料还是旧学院/专业」的漂移。
  try {
    await db.tx(async (conn) => {
      await conn.execute(
        "UPDATE classes SET grade_no = ?, class_no = ?, college = ?, major = ?, sort_order = ? WHERE id = ?",
        [next.grade_no, next.class_no, next.college, next.major, next.sort_order, id],
      );
      if (next.college !== cur.college || next.major !== (cur.major || "")) {
        // college/major 是 users 上的显示用冗余列（见 db/schema.sql）
        await conn.execute("UPDATE users SET college = ?, major = ? WHERE class_id = ?", [
          next.college,
          next.major,
          id,
        ]);
      }
    });
  } catch (e) {
    if (e && e.errno === 1062) throw conflict(`${classLabelOf(next)} 已经有了`);
    throw e;
  }

  console.log(`[admin] 已更新班级：${classLabelOf(next)}`);
  return { ok: true };
}

/**
 * 删除一个班级。**不删学生** —— users.class_id 是 ON DELETE SET NULL，
 * 班里的人只是变回「未选班级」。
 *
 * ⚠️ 但**班管必须降回学生**：外键只清 class_id，role 还停在 classadmin，
 *    那就留下一个「不属于任何班的班管」—— 范围是空集，却还顶着后台入口。
 */
async function classRemove(req, { id }) {
  await auth.requireAdmin(req);
  // ⚠️ classes 表**没有 name 列**（班级名是级数+班号拼出来的）。早先这里查
  //    `SELECT name`，导致删除班级必定 Unknown column → 500。
  const cur = await db.one(
    "SELECT grade_no, class_no, college, major FROM classes WHERE id = ?",
    [id],
  );
  if (!cur) throw notFound("班级不存在");

  const demoted = await db.tx(async (conn) => {
    const [r] = await conn.execute(
      "UPDATE users SET role = 'student' WHERE class_id = ? AND role = 'classadmin'",
      [id],
    );
    await conn.execute("DELETE FROM classes WHERE id = ?", [id]);
    return r.affectedRows;
  });

  console.log(`[admin] 已删除班级 ${classLabelOf(cur)}，${demoted} 名班级管理员降回学生`);
  return { ok: true, demoted };
}

// ── 善举审核 ─────────────────────────────────────────────────

// 列清单与 FROM 子句**分开**存：计数查询要的是 `SELECT COUNT(*) AS n ${FROM} ${WHERE}`，
// 若把 FROM 混进列清单里，拼出来会是 `SELECT COUNT(*) AS n d.id, ...` 直接语法错。
const DEED_SELECT = `
  d.id, d.user_id, d.deed_date, d.place, d.type, d.description,
  d.award_points, d.status, d.reviewed_at, d.created_at,
  u.username, u.display_name,
  rv.display_name AS reviewer_name`;

const DEED_FROM = `
  FROM deeds d
  JOIN users u  ON u.id  = d.user_id
  LEFT JOIN users rv ON rv.id = d.reviewed_by`;

const DEED_WHERE = `
  WHERE (? = '' OR d.status = ?)
    AND (? = '' OR u.username LIKE ? ESCAPE '!' OR u.display_name LIKE ? ESCAPE '!')`;

async function deedList(req) {
  await auth.requireAdmin(req);
  const { limit, offset } = paging(req);

  const status = filterOf(req, "status", ["待审核", "已通过", "未通过"]);
  const q = filterOf(req, "q");
  const like = likeOf(q);
  const args = [status, status, q, like, like];

  const [rows, cnt] = await Promise.all([
    db.many(
      // ORDER BY (status='待审核') DESC 让待审核浮到最前 —— 那是管理员唯一要动手的东西
      `SELECT ${DEED_SELECT} ${DEED_FROM} ${DEED_WHERE}
        ORDER BY (d.status = '待审核') DESC, d.created_at DESC
        LIMIT ${limit} OFFSET ${offset}`,
      args,
    ),
    db.one(`SELECT COUNT(*) AS n ${DEED_FROM} ${DEED_WHERE}`, args),
  ]);

  return page(rows.map(toAdminDeed), Number(cnt.n || 0), offset);
}

/**
 * 审核一条善举（管理员，可以审**任何人**的）。
 *
 * 与学生端原有的自助审核（已按振南的决定整个删除）的两处关键差别：
 *   1. 不按 user_id 过滤 —— 管理员就是要审别人的
 *   2. 写 reviewed_by，留下「谁审的」
 *
 * ⚠️ 状态流转用**单条 UPDATE 的条件写**兜并发，而不是「先 SELECT 看状态、
 *    再 UPDATE」：后者两个请求会同时读到「待审核」，双双穿过检查。
 *    这里 affectedRows === 0 就是「已经被别人审过了」，直接 409。
 *
 * ⚠️ 重复审核**不会重复加分**，这是两道独立的闸：
 *    ① 上面那条 UPDATE 的 affectedRows 判定 —— 挡掉绝大多数重复请求
 *    ② point_logs 的 UNIQUE uk_idempotent(user_id, kind, ref_key) + award() 里的
 *       INSERT IGNORE —— 就算 ① 被并发穿过去，第二笔 award 也只插入 0 行
 *    缺一不可：只靠 ① 挡不住并发，只靠 ② 挡不住状态被覆盖。
 *
 * ⚠️ 加分给善举的**主人** row.user_id，不是管理员 u.id。
 *    照抄学生端那版（那边 u 就是本人）会让管理员自己涨分。
 */
async function deedReview(req, { id }, body) {
  const u = await auth.requireAdmin(req);
  // ⚠️ 白名单里**没有** '待审核' —— 允许把它传进来等于给自己开后门，
  //    能把已审的记录退回重审、再触发一次加分路径
  const status = pick(body, "status", ["已通过", "未通过"]);

  const row = await db.one("SELECT id, user_id, type FROM deeds WHERE id = ?", [id]);
  if (!row) throw notFound("记录不存在");

  await db.tx(async (conn) => {
    const [r] = await conn.execute(
      `UPDATE deeds SET status = ?, reviewed_at = NOW(), reviewed_by = ?
        WHERE id = ? AND status = '待审核'`,
      [status, u.id, id],
    );
    if (!r.affectedRows) throw conflict("这条记录已经被审核过了");

    if (status === "已通过") {
      await award(conn, row.user_id, "deed", id, `好人好事审核通过 · ${row.type}`);
    }
  });

  const fresh = await db.one(`SELECT ${DEED_SELECT} ${DEED_FROM} WHERE d.id = ?`, [id]);
  return toAdminDeed(fresh);
}

// ── 内容管理 · 课程 ──────────────────────────────────────────

// ⚠️ 显式枚举列，**不要** c.* —— note 是 TEXT，列表页一个字都用不到
const COURSE_SELECT = `
  c.id, c.user_id, c.title, c.teacher, c.place, c.category, c.source,
  c.schedule_kind, c.weekday, c.start_period, c.end_period,
  c.start_week, c.end_week, c.week_type, c.week_ranges, c.start_at, c.end_at,
  c.route_id, c.created_at,
  u.username, u.display_name`;

const COURSE_FROM = "FROM courses c JOIN users u ON u.id = c.user_id";

const COURSE_WHERE = `
  WHERE (? = ''
     OR c.title LIKE ? ESCAPE '!'
     OR u.username LIKE ? ESCAPE '!'
     OR u.display_name LIKE ? ESCAPE '!')`;

async function courseList(req) {
  await auth.requireAdmin(req);
  const { limit, offset } = paging(req);

  const q = filterOf(req, "q");
  const like = likeOf(q);
  const args = [q, like, like, like];

  const [rows, cnt] = await Promise.all([
    db.many(
      `SELECT ${COURSE_SELECT} ${COURSE_FROM} ${COURSE_WHERE}
        ORDER BY c.created_at DESC
        LIMIT ${limit} OFFSET ${offset}`,
      args,
    ),
    db.one(`SELECT COUNT(*) AS n ${COURSE_FROM} ${COURSE_WHERE}`, args),
  ]);

  const items = rows.map((r) => ({
    id: r.id,
    userId: Number(r.user_id),
    username: r.username,
    userName: r.display_name,
    title: r.title,
    teacher: r.teacher,
    place: r.place,
    category: r.category,
    source: r.source,
    // 只给一句人能读的排课描述，别把多态字段整个端出去让前端拼。
    //
    // 周次写真实段（`1-8,10`）而不是外框 `1-10` —— 后者会把不上课的第 9 周
    // 也算进去，管理员按这句话核对时会被误导。老行 week_ranges 为 NULL，
    // weekRangesOfRow 自动回退成外框，输出与改前一致。
    when:
      r.schedule_kind === "once"
        ? `${r.start_at || ""} ~ ${r.end_at || ""}`
        : `周${r.weekday} 第${r.start_period}-${r.end_period}节 · ${schedule.formatRanges(
            S.weekRangesOfRow(r),
          )}周 · ${
            { all: "每周", odd: "单周", even: "双周" }[r.week_type] || r.week_type || ""
          }`,
    routeId: r.route_id || null,
    createdAt: r.created_at,
  }));

  return page(items, Number(cnt.n || 0), offset);
}

/**
 * 下架一门课。
 *
 * ⚠️ **不回收已发的积分**，与现有的 courses.remove 口径一致：
 *    point_logs 是唯一真相来源，撤回要写负值，半截的撤回逻辑比没有更危险。
 *    管理员若在意分，该用的是「停用账号」而不是删单门课。
 */
async function courseRemove(req, { id }) {
  await auth.requireAdmin(req);
  const row = await db.one("SELECT id, user_id, title FROM courses WHERE id = ?", [id]);
  if (!row) throw notFound("课程不存在");

  await db.run("DELETE FROM courses WHERE id = ?", [id]);
  console.log(`[admin] 已下架课程 ${row.title}（id=${id}，属于 user ${row.user_id}）`);
  return { ok: true };
}

/**
 * 清空**指定学生**的课表：课程、打卡、导入记录一并清掉，**不动账号、不动积分**。
 *
 * ⚠️ 复用 courses.cjs 的 clearCourses，不在这里重写那四张表的清单 ——
 *    两处清单一旦分叉，漏掉的那张表会留下无主数据而且不报错
 *    （同 userRemove 复用 purgeAccount 的理由）。
 *
 * ⚠️ targetUser() 已经把演示账号与管理员挡在外面（403）。演示账号的课表是
 *    演示动线的数据源，动它整个演示当场就废了 —— 这是既有边界，不是这里的疏漏。
 *
 * ⚠️ 必须 POST 不能 DELETE：要带 confirm 做二次确认，而 HAS_BODY 只含 POST/PATCH/PUT，
 *    DELETE 的请求体读不进来，confirm 会静默变成 undefined、确认形同虚设（文件头约束 2）。
 */
async function userCoursesReset(req, { id }, body) {
  const scope = await scopeOf(req);
  const target = await targetUser(id, scope);

  // 敲一遍登录名才放行。前端也拦一道，但前端那道不算数
  const confirm = str(body, "confirm", { max: 64, label: "确认文本" });
  if (confirm.toLowerCase() !== target.username) {
    throw bad("确认文本与登录名不一致，课表没有清空");
  }

  const deleted = await db.tx((conn) => coursesApi.clearCourses(conn, target.id));
  const total = Object.values(deleted).reduce((a, b) => a + b, 0);
  console.log(
    `[${scope.u.role}] 已清空 ${target.username}（id=${target.id}）的课表，共 ${total} 行（积分未动）`,
  );
  return { ok: true, deleted };
}

/**
 * 「清空全体学生课表」要原样敲对的短语。
 * ⚠️ 写死在服务端，前端抄一份 —— 前端那道是给用户看的，不算数。
 */
const RESET_ALL_PHRASE = "清空全体学生课表";

/**
 * 清空**全体学生**的课表。
 *
 * 范围：`role = 'student'` **且** 登录名不是演示账号 ——
 *   · 管理员自己（role='admin'）天然不在内；
 *   · 演示账号的课表是演示动线的数据源，删掉整个演示就废了（同 targetUser 那条边界）。
 *   含**已停用**的学生：停用只是不能登录，数据还在，一起清干净。
 *
 * ⚠️ **只清得到服务器上的数据。** 开着「仅本机存储」的学生，课表在人家手机的
 *    IndexedDB 里；而服务器**无从知道**谁是本机模式 —— 那是个纯前端的开关
 *    （app/src/data/mode.ts 的 `qf-store-mode`），一个字节都不上报。
 *    前端文案必须说清这一点，否则管理员会以为清干净了。
 *
 * ⚠️ **逐人循环**，不拼 `WHERE user_id IN (?,?,...)`：动态占位符每多一个人就多一条
 *    预处理语句，而 maxPreparedStatements 只有 100（文件头约束 3）。逐人走的是
 *    同一条 SQL，形状固定；19 个学生 × 4 条 = 76 次 execute，在一个事务里、
 *    涉及的行很少，耗时与锁都可以忽略。
 */
async function courseResetAll(req, _params, body) {
  await auth.requireAdmin(req);

  const confirm = str(body, "confirm", { max: 64, label: "确认文本" });
  if (confirm !== RESET_ALL_PHRASE) {
    throw bad(`确认文本不匹配，课表没有清空。请原样输入「${RESET_ALL_PHRASE}」`);
  }

  const deleted = { course_checks: 0, import_task_items: 0, import_tasks: 0, courses: 0 };
  const users = await db.tx(async (conn) => {
    // 名单在**事务内**取：免得 SELECT 与删除之间有人注册进来被漏掉
    const [rows] = await conn.execute(
      "SELECT id FROM users WHERE role = 'student' AND username <> ?",
      [config.demoUsername],
    );
    for (const r of rows) {
      const c = await coursesApi.clearCourses(conn, Number(r.id));
      for (const k of Object.keys(deleted)) deleted[k] += c[k];
    }
    return rows.length;
  });

  const total = Object.values(deleted).reduce((a, b) => a + b, 0);
  console.log(
    `[admin] 已清空全体学生课表：${users} 个账号，共 ${total} 行` +
      `（积分未动；本机存储的学生不在服务器上，清不到）`,
  );
  return { ok: true, users, deleted, total };
}

// ── 内容管理 · 影集 ──────────────────────────────────────────

/**
 * 照片列表。**只回元信息，绝不回 data_url。**
 *
 * ⚠️ 这是整个后台最容易被写坏的一处，改动前务必读完这段。
 *
 * data_url 是 LONGTEXT 的 base64 图片本体，一张约 300KB（base64 之后约 400KB）。
 * 学生端的 GET /api/photos 只取**自己**那几张，扛得住；后台是**全站**照片，
 * 100 张就是约 40MB 的 JSON —— 只有 1.6GB 内存的机器要把它拼成一个字符串，
 * 浏览器还要收下来再 JSON.parse 一次，当场卡死。
 *
 * ⚠️ 这条约束**没有任何编译期保护**：以后谁把它改成 SELECT p.*、
 *    或者图省事复用了 serialize.photo()，就会悄无声息地埋一颗几十 MB 的雷，
 *    而且本地只有几张照片时完全看不出问题。
 *    要看图走 photoGet（一次一张，管理员点开才拉）。自测里有一条断言卡死这点。
 */
async function photoList(req) {
  await auth.requireAdmin(req);
  const { limit, offset } = paging(req);

  const [rows, cnt] = await Promise.all([
    db.many(
      // ⚠️ 这里用 CHAR_LENGTH 而不是把 data_url 选出来 —— 见上面那段红线注释。
      //    代价是这一列必须在这里写死，不能直接复用 PHOTO_COLS
      `SELECT p.id, p.user_id, p.caption, p.route_id, p.route_title, p.checkpoint_id,
              p.taken_at, p.place_name, p.watermarked,
              u.username, u.display_name,
              CHAR_LENGTH(p.data_url) AS data_len
         FROM photos p JOIN users u ON u.id = p.user_id
        ORDER BY p.taken_at DESC, p.id DESC
        LIMIT ${limit} OFFSET ${offset}`,
    ),
    db.one("SELECT COUNT(*) AS n FROM photos"),
  ]);

  return page(rows.map(toAdminPhoto), Number(cnt.n || 0), offset);
}

/** 单张照片（**含** dataUrl）。管理员点「查看」才拉，一次一张 */
async function photoGet(req, { id }) {
  await auth.requireAdmin(req);
  const row = await db.one(
    `SELECT p.id, p.data_url, p.caption, p.route_id, p.route_title, p.checkpoint_id,
            p.taken_at, p.place_name, p.watermarked,
            u.username, u.display_name,
            CHAR_LENGTH(p.data_url) AS data_len
       FROM photos p JOIN users u ON u.id = p.user_id
      WHERE p.id = ?`,
    [id],
  );
  if (!row) throw notFound("照片不存在");

  const kws = await db.many(
    "SELECT keyword FROM photo_keywords WHERE photo_id = ? ORDER BY sort_order",
    [id],
  );

  return {
    ...toAdminPhoto(row),
    dataUrl: row.data_url,
    keywords: kws.map((k) => k.keyword),
  };
}

/** 删照片（连标签一起）。标签表虽然也是 CASCADE，但显式删与 purgeUser 保持同一路子 */
async function photoRemove(req, { id }) {
  await auth.requireAdmin(req);
  const row = await db.one("SELECT id, user_id FROM photos WHERE id = ?", [id]);
  if (!row) throw notFound("照片不存在");

  await db.tx(async (conn) => {
    await conn.execute("DELETE FROM photo_keywords WHERE photo_id = ?", [id]);
    await conn.execute("DELETE FROM photos WHERE id = ?", [id]);
  });

  console.log(`[admin] 已删除照片 ${id}（属于 user ${row.user_id}）`);
  return { ok: true };
}

// ── 内容管理 · 导入记录 ──────────────────────────────────────

async function importList(req) {
  await auth.requireAdmin(req);
  const { limit, offset } = paging(req);

  const [rows, cnt] = await Promise.all([
    db.many(
      // ⚠️ 只数条目，**不拉 items 明细** —— 一条导入任务可能有几十行识别结果，
      //    后台列表页只需要知道「这份文件认出来几门课」
      `SELECT t.id, t.user_id, t.image_name, t.status, t.created_at,
              u.username, u.display_name,
              (SELECT COUNT(*) FROM import_task_items i WHERE i.task_id = t.id) AS item_count
         FROM import_tasks t JOIN users u ON u.id = t.user_id
        ORDER BY t.created_at DESC
        LIMIT ${limit} OFFSET ${offset}`,
    ),
    db.one("SELECT COUNT(*) AS n FROM import_tasks"),
  ]);

  const items = rows.map((r) => ({
    id: r.id,
    userId: Number(r.user_id),
    username: r.username,
    userName: r.display_name,
    // imageName 装的是**用户上传时的文件名**，不一定是图片（也可能是 xlsx/docx/pdf）
    fileName: r.image_name,
    status: r.status,
    itemCount: Number(r.item_count || 0),
    createdAt: r.created_at,
  }));

  return page(items, Number(cnt.n || 0), offset);
}

/** 删导入任务（连带条目）。条目表是 CASCADE，显式删是为了和 purgeUser 同风格 */
async function importRemove(req, { id }) {
  await auth.requireAdmin(req);
  const row = await db.one("SELECT id, user_id FROM import_tasks WHERE id = ?", [id]);
  if (!row) throw notFound("导入记录不存在");

  await db.tx(async (conn) => {
    await conn.execute("DELETE FROM import_task_items WHERE task_id = ?", [id]);
    await conn.execute("DELETE FROM import_tasks WHERE id = ?", [id]);
  });

  return { ok: true };
}

// ── 内容管理 · 路线模板 ──────────────────────────────────────

/**
 * 读全部全局路线模板 + 点位 + 影响面，**不做鉴权**（调用方负责）。
 *
 * ⚠️ `user_id IS NULL` 这个条件不能省，也不能写成 `user_id = ?`：
 *    全局模板的 user_id 就是 NULL，而 `NULL = ?` 的结果是 NULL（不是 true），
 *    永远匹配不到 —— 用 IS NULL 是**故意**只让后台看全局模板。
 *    （与 auth.cjs 里 purgeUser 那条注释是同一个道理，方向相反。）
 *
 * 3 条路线 / 10 个点位，一次全给前端，不必分页。
 */
async function loadRoutes() {
  const rows = await db.many(
    `SELECT r.id, r.title, r.descr, r.origin, r.destination, r.distance_km,
            r.is_template, r.sort_order,
            (SELECT COUNT(*) FROM route_checkpoints cp WHERE cp.route_id = r.id) AS checkpoint_count
       FROM routes r
      WHERE r.user_id IS NULL
      ORDER BY r.sort_order, r.id`,
  );
  const cps = await db.many(
    `SELECT cp.id, cp.route_id, cp.name, cp.order_no, cp.x, cp.y,
            cp.lat, cp.lng, cp.coord_source, cp.coord_note,
            cp.quiz_question, cp.quiz_options, cp.quiz_answer_index
       FROM route_checkpoints cp JOIN routes r ON r.id = cp.route_id
      WHERE r.user_id IS NULL
      ORDER BY cp.route_id, cp.order_no`,
  );

  // 影响面：有几个学生在这条路线上打过卡、有几门课/几张照片挂在上面。
  // 界面上要据 checkinCount 提示「这条删不得」（本轮不提供删除，见 routePatch 注释）。
  // 两条聚合查询搞定，不要放进循环里 —— 那是 N+1
  const checkins = await db.many(
    `SELECT cp.route_id, COUNT(c.user_id) AS n
       FROM route_checkpoints cp
       LEFT JOIN user_checkpoint_checkins c ON c.checkpoint_id = cp.id
      GROUP BY cp.route_id`,
  );
  const links = await db.many(
    `SELECT r.id,
            (SELECT COUNT(*) FROM courses c WHERE c.route_id = r.id) AS courses,
            (SELECT COUNT(*) FROM photos  p WHERE p.route_id = r.id) AS photos
       FROM routes r WHERE r.user_id IS NULL`,
  );

  const cpByRoute = new Map();
  for (const cp of cps) {
    if (!cpByRoute.has(cp.route_id)) cpByRoute.set(cp.route_id, []);
    cpByRoute.get(cp.route_id).push(cp);
  }
  const ciByRoute = new Map(checkins.map((r) => [r.route_id, Number(r.n || 0)]));
  const linkByRoute = new Map(links.map((r) => [r.id, r]));

  return rows.map((r) => {
    const lk = linkByRoute.get(r.id) || {};
    return {
      id: r.id,
      title: r.title,
      desc: r.descr,
      origin: r.origin,
      destination: r.destination,
      distanceKm: Number(r.distance_km),
      isTemplate: Boolean(r.is_template),
      sortOrder: r.sort_order,
      checkpointCount: Number(r.checkpoint_count || 0),
      checkinCount: ciByRoute.get(r.id) || 0,
      linkedCourses: Number(lk.courses || 0),
      linkedPhotos: Number(lk.photos || 0),
      checkpoints: (cpByRoute.get(r.id) || []).map((cp) => ({
        id: cp.id,
        name: cp.name,
        order: cp.order_no,
        x: Number(cp.x),
        y: Number(cp.y),
        lat: cp.lat === null ? null : Number(cp.lat),
        lng: cp.lng === null ? null : Number(cp.lng),
        coordSource: cp.coord_source,
        coordNote: cp.coord_note || null,
        quiz: {
          question: cp.quiz_question,
          options: typeof cp.quiz_options === "string" ? JSON.parse(cp.quiz_options) : cp.quiz_options,
          answerIndex: cp.quiz_answer_index,
        },
      })),
    };
  });
}

async function routeList(req) {
  await auth.requireAdmin(req);
  const items = await loadRoutes();
  return page(items, items.length, 0);
}

/**
 * 改路线模板的**基础字段**。点位只读（振南定的范围）。
 *
 * 只接受 title / desc / origin / destination / distanceKm / sortOrder，
 * 其余字段一律忽略 —— **尤其是 checkpoints**：传进来必须被明确无视，
 * 绝不能因为「没处理」而被误当成「要清空」。
 *
 * ⚠️ 这里**没有**、也永远不该有路线删除接口，三个理由：
 *    1. routes 表**没有任何创建接口** —— 每一行都是 seedGlobal 灌的模板，
 *       删了没有重建入口（下次 --keep 会把它灌回来，但点位 id 全变）
 *    2. 删路线会级联删 route_checkpoints → 再级联删 user_checkpoint_checkins，
 *       也就是**抹掉学生的打卡记录**，而 point_logs 里的分还留着（积分刻意不
 *       回收）—— 账与数据当场对不上，且不可逆。这是全场唯一会真正破坏
 *       学生数据的操作
 *    3. 「基础字段可改、点位只读」是既定的范围
 *
 * ⚠️ 改了 title 之后，photos.route_title / deeds.related_route_title 里的**快照
 *    不会跟着变** —— 这是设计如此（快照就是当时那个名字）。后台界面上要写一句
 *    提示，别让人以为改漏了。
 */
async function routePatch(req, { id }, body) {
  await auth.requireAdmin(req);

  const row = await db.one("SELECT id FROM routes WHERE id = ? AND user_id IS NULL", [id]);
  if (!row) throw notFound("路线模板不存在");

  // 逐字段「给了才改」，全都没给就是空操作 —— 不报错，前端可以放心做部分提交。
  // 列名是写死的字面量，值全部走占位符，没有注入面
  const sets = [];
  const args = [];
  const put = (col, val) => {
    sets.push(`${col} = ?`);
    args.push(val);
  };

  if (body?.title !== undefined) put("title", str(body, "title", { max: 200, label: "标题" }));
  if (body?.desc !== undefined) put("descr", str(body, "desc", { max: 2000, label: "简介" }));
  if (body?.origin !== undefined) put("origin", str(body, "origin", { max: 200, label: "起点" }));
  if (body?.destination !== undefined) {
    put("destination", str(body, "destination", { max: 200, label: "终点" }));
  }
  if (body?.distanceKm !== undefined) {
    // DECIMAL(6,1) → 最大 99999.9，但一条实践路线不会超过 10000 公里
    put("distance_km", decimal(body, "distanceKm", { min: 0, max: 10000, label: "里程" }));
  }
  if (body?.sortOrder !== undefined) {
    put("sort_order", int(body, "sortOrder", { min: -9999, max: 9999, label: "排序" }));
  }

  if (!sets.length) throw bad("没有要修改的字段");

  args.push(id);
  await db.run(
    `UPDATE routes SET ${sets.join(", ")} WHERE id = ? AND user_id IS NULL`,
    args,
  );

  const items = await loadRoutes();
  return items.find((x) => x.id === id);
}

// ── 站内信 ───────────────────────────────────────────────────

/**
 * 已发送的站内信列表，**按 batch_id 聚合** —— 一次发送算一条。
 *
 * 反例是「按行显示」：给 100 个人发一条通知，后台就刷出 100 条一模一样的行，
 * 没法看。聚合之后 `recipients` / `readCount` 才是「这次发送」的两个数。
 *
 * MAX(title) / MAX(body) / MAX(to_new_users) 取的是聚合里的代表值：同一个
 * batch_id 的这几列本来就是同一批写进去的同一个值，MAX 只是让 MySQL 认它
 * （比 ANY_VALUE() 直白，也不依赖 ONLY_FULL_GROUP_BY 的具体配置）。
 */
async function messageList(req) {
  const scope = await scopeOf(req);
  const { limit, offset } = paging(req);
  // 班管只看得到**自己发出去的**（sender_id = 自己）；管理员看全部（哨兵 -1，
  // sender_id 是 BIGINT UNSIGNED，永远不等于 -1）。
  // ⚠️ 不这么收的话，班管一进消息页就看到全校的历史通知。
  const sender = scope.isAdmin ? -1 : scope.u.id;
  const [rows, cnt] = await Promise.all([
    db.many(
      `SELECT batch_id, MAX(kind) AS kind, MAX(title) AS title, MAX(body) AS body,
              MAX(to_new_users) AS to_new_users,
              MIN(created_at) AS created_at,
              COUNT(*) AS recipients, SUM(read_at IS NOT NULL) AS read_count
         FROM messages
        WHERE (? = -1 OR sender_id = ?)
        GROUP BY batch_id
        ORDER BY MIN(id) DESC
        LIMIT ${limit} OFFSET ${offset}`,
      [sender, sender],
    ),
    db.one("SELECT COUNT(DISTINCT batch_id) AS n FROM messages WHERE (? = -1 OR sender_id = ?)", [
      sender,
      sender,
    ]),
  ]);
  const items = rows.map((r) => ({
    batchId: r.batch_id,
    kind: r.kind,
    toNewUsers: Number(r.to_new_users || 0) === 1,
    title: r.title,
    body: r.body,
    createdAt: S.iso(r.created_at),
    recipients: Number(r.recipients || 0),
    // SUM() 是 DECIMAL，mysql2 按字符串返回（同 serialize.cjs 开头第 1 条坑）
    readCount: Number(r.read_count || 0),
  }));
  return page(items, Number(cnt.n || 0), offset);
}

/**
 * 发一条站内信。
 *
 * body：`{ title, body, to: 'all' | 'all-new' | 'users' | 'class', userIds?: number[], classId?: string }`
 *
 * `'class'` 的收件人 = 那个班**启用中**的学生。班管传它时收件班级写死成自己的班
 * （body 里的 classId 被忽略）；管理员传它时要带 classId。
 * ⚠️ `'all'` 与 `'all-new'` 的**收件人是同一批**（当前在用的账号），差别只在
 *    `to_new_users` 这个标记：`'all-new'` 会在注册时补给今后注册的人，见
 *    api/auth.cjs 的 register()。它不是一个独立的收件人集合，别把它当第三种范围。
 *
 * ⚠️ 写扩散在**一个事务**里完成：要么所有收件人都拿到，要么一个都没有。
 *    半途失败不该留下一封「只发给了前几个人」的信。
 *
 * ⚠️ 事务内一律用 `conn.execute`，不能混 `db.*` —— 那会另取一条池连接，
 *    既不在事务里，还可能和它自己的锁撞上（db.cjs 的 tx 注释写过）。
 *
 * ⚠️ 指定用户时**逐个校验**，不用 `WHERE id IN (?,?,...)`：动态占位符每多一种
 *    人数就多一条预处理语句，而 maxPreparedStatements 只有 100（文件头约束 3）。
 *    逐个走的是同一条 SQL，形状固定。
 *
 * 管理员自己也在 users 里，**不特殊排除** —— 他就是用户之一。
 */
async function messageSend(req, _params, body) {
  const scope = await scopeOf(req);

  const title = str(body, "title", { max: 120, label: "标题" });
  const text = str(body, "body", { max: 2000, label: "正文" });
  const to = pick(body, "to", ["all", "all-new", "users", "class"]);

  // ⚠️ 班管**只能**发本班（'class'）。给全校发通知是管理员的事 ——
  //    放行 'all' 就等于把全校的通知权交给每个班管。
  if (!scope.isAdmin && to !== "class") {
    throw forbidden("班级管理员只能给本班同学发通知");
  }

  // 「含新注册用户」= 落库时打个标记，register() 会据此补发给今后注册的人
  const toNewUsers = to === "all-new" ? 1 : 0;
  const batchId = newId("m");

  // 'class' 的收件班级：班管就是自己的班（**不接受前端传的 classId**，
  // 否则改一下 body 就能给别班群发）；管理员要显式指定。
  let classTarget = null;
  if (to === "class") {
    classTarget = scope.isAdmin ? str(body, "classId", { max: 32, label: "班级" }) : scope.classId;
    if (!classTarget) throw bad("请选择要发送的班级");
  }

  const recipients = await db.tx(async (conn) => {
    let ids;
    if (to === "class") {
      const [rows] = await conn.execute(
        "SELECT id FROM users WHERE is_active = 1 AND class_id = ?",
        [classTarget],
      );
      ids = rows.map((r) => Number(r.id));
    } else if (to !== "users") {
      const [rows] = await conn.execute("SELECT id FROM users WHERE is_active = 1");
      ids = rows.map((r) => Number(r.id));
    } else {
      const raw = Array.isArray(body?.userIds) ? body.userIds : [];
      const wanted = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
      if (!wanted.length) throw bad("请至少选一位收件人");
      ids = [];
      for (const id of wanted) {
        // 停用账号不发；id 不存在也自然被这条挡掉
        const [rows] = await conn.execute("SELECT id FROM users WHERE id = ? AND is_active = 1", [id]);
        if (rows.length) ids.push(Number(rows[0].id));
      }
    }

    if (!ids.length) throw bad("没有可发送的收件人（选中的账号可能都已停用）");

    for (const id of ids) {
      await conn.execute(
        "INSERT INTO messages (user_id, batch_id, kind, title, body, to_new_users, sender_id) " +
          "VALUES (?,?,?,?,?,?,?)",
        [id, batchId, "notice", title, text, toNewUsers, scope.u.id],
      );
    }
    return ids.length;
  });

  return { ok: true, batchId, recipients };
}

/**
 * 撤回一整批，硬删。
 *
 * 「已发出去的信」没有别的状态可改 —— `read_at` 已经被看过的人打上时间戳了，
 * 撤回的唯一含义就是让它消失。
 *
 * ⚠️ `DELETE` 读不到请求体（文件头约束 2），但这里的参数在**路径**上，
 *    不依赖 body，所以用 DELETE 是对的（同删照片、下架课程）。
 */
async function messageRemove(req, { batchId }) {
  const scope = await scopeOf(req);
  // 班管只能撤**自己发的**那一批 —— WHERE 多带一个 sender_id，
  // 传别人的 batchId 就是「删了 0 行」→ 404，行为与「不存在」一致
  const r = scope.isAdmin
    ? await db.run("DELETE FROM messages WHERE batch_id = ?", [batchId])
    : await db.run("DELETE FROM messages WHERE batch_id = ? AND sender_id = ?", [
        batchId,
        scope.u.id,
      ]);
  if (!r.affectedRows) throw notFound("这条站内信不存在");
  return { ok: true, n: r.affectedRows };
}

/**
 * 寝室长看板：所有寝室 + 本周值日概况。
 *
 * 只给统计，**不返回任何照片内容** —— 值日照片可能拍到寝室内部，管理员看板
 * 不需要也不应该看。需要看照片的只有本寝室成员（走 /api/dorm/:id）。
 */
async function dormList(req) {
  await auth.requireAdmin(req);
  const rows = await db.many(`
    SELECT d.id, d.name, d.invite_code, d.created_at,
           u.display_name AS owner_name,
           (SELECT COUNT(*) FROM dorm_members m WHERE m.dorm_id = d.id) AS member_count,
           (SELECT COUNT(*) FROM duty_checkins c
             WHERE c.dorm_id = d.id
               AND c.duty_date BETWEEN DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY)
                                   AND DATE_ADD(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 6 DAY)
           ) AS week_checks,
           (SELECT COUNT(*) FROM duty_checkins c
             WHERE c.dorm_id = d.id AND c.status = 'rejected'
               AND c.duty_date BETWEEN DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY)
                                   AND DATE_ADD(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 6 DAY)
           ) AS week_rejected,
           (SELECT COUNT(*) FROM duty_checkins c
             WHERE c.dorm_id = d.id AND c.status = 'approved') AS total_approved,
           (SELECT COALESCE(SUM(c.star), 0) FROM duty_checkins c
             WHERE c.dorm_id = d.id AND c.status = 'approved') AS total_stars
      FROM dorms d JOIN users u ON u.id = d.owner_id
     ORDER BY d.created_at DESC
  `);
  return {
    items: rows.map((r) => ({
      id: r.id,
      name: r.name,
      inviteCode: r.invite_code,
      ownerName: r.owner_name,
      memberCount: Number(r.member_count),
      weekChecks: Number(r.week_checks),
      weekRejected: Number(r.week_rejected),
      totalApproved: Number(r.total_approved),
      totalStars: Number(r.total_stars),
      createdAt: r.created_at,
    })),
  };
}

module.exports = {
  stats,
  userList,
  userGet,
  userSetActive,
  userResetPassword,
  userRemove,
  userSetRole,
  classList,
  classCreate,
  classPatch,
  classRemove,
  deedList,
  deedReview,
  courseList,
  courseRemove,
  userCoursesReset,
  courseResetAll,
  photoList,
  photoGet,
  photoRemove,
  importList,
  importRemove,
  routeList,
  routePatch,
  messageList,
  messageSend,
  messageRemove,
  dormList,
};
