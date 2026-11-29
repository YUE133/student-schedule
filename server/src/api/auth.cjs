/**
 * 注册 / 登录 / 登出。
 *
 * 前端原型里用户是硬编码的 '张三'，没有登录页。这一轮只做接口，
 * 下一轮再把登录页接上。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const config = require("../config.cjs");
const limit = require("../limit.cjs");
const catalog = require("../catalog.cjs");
const { str, bad, conflict, forbidden, unauthorized, newId } = require("../http.cjs");

/** 对外暴露的用户信息，绝不包含 password_hash */
function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    role: row.role,
  };
}

/**
 * 注册时最多往前补几天的通知（见下面补发那段）。
 *
 * 为什么不无限往前补：管理员勾一次「含新注册用户」，就等于对**今后所有**注册者
 * 生效。没有窗口的话，一条两年前的暑期放假通知会一直跟着每个新账号冒出来，
 * 管理员还没法收回（撤回只删存量行，标记本身还在）。
 */
const BACKFILL_DAYS = 60;

async function register(req, _params, body) {
  const username = str(body, "username", { max: 64, min: 3, label: "登录名" }).toLowerCase();
  const displayName = str(body, "displayName", { max: 64, min: 1, label: "姓名" });
  const password = str(body, "password", { max: 128, min: 6, label: "密码" });

  if (!/^[a-z0-9_.-]+$/.test(username)) {
    throw bad("登录名只能用字母、数字、下划线、点和横线");
  }

  const exists = await db.one("SELECT id FROM users WHERE username = ?", [username]);
  if (exists) throw conflict("这个登录名已经有人用了");

  // ── 班级 / 学院 / 学号（都是选填）──
  //
  // 注册时**能填就填**，但不强制：一个还没建班的院系不该被登记流程卡住。
  // 手机号、邀请码那种「必填」思路在这里不适用 —— 这些字段是给人看的，
  // 不是登录凭据。
  const classId = str(body, "classId", { required: false, max: 32, label: "班级" });
  const studentNo = str(body, "studentNo", { required: false, max: 32, label: "学号" });
  let college = str(body, "college", { required: false, max: 100, label: "学院" }) || "";
  let major = str(body, "major", { required: false, max: 100, label: "专业" }) || "";

  if (studentNo) {
    // uk_student_no 也会兜住这一条，但那条报的是「服务器内部错误」——
    // 先查一次，给一句人话
    const dup = await db.one("SELECT id FROM users WHERE student_no = ?", [studentNo]);
    if (dup) throw conflict("这个学号已经被别的账号填过了");
  }

  let realClassId = null;
  if (classId) {
    const cls = await db.one("SELECT id, college, major FROM classes WHERE id = ?", [classId]);
    if (!cls) throw bad("这个班级不存在，请重新选择");
    realClassId = cls.id;
    // 学院 / 专业跟着班级走，忽略客户端自填的那两个（同 api/me.cjs 的 update）
    college = cls.college;
    major = cls.major || "";
  } else if (
    major &&
    catalog.isKnownCollege(college) &&
    !catalog.isKnownMajor(college, major)
  ) {
    // 没选班级时才允许自填；只校验新提交的值，历史学院名不拦
    throw bad(`专业「${major}」不属于${college}`);
  }

  const hash = await auth.hashPassword(password);

  // 建账号与补发通知**在同一个事务里**：要么都成，要么都不成。
  // 半途失败留下「账号建好了、通知没跟上」是最坏的结果 —— 用户看不见少的是什么，
  // 事后也无从补（源头那批行的原发送时间只有这一次机会能照抄）。
  const userId = await db.tx(async (conn) => {
    const [r] = await conn.execute(
      "INSERT INTO users (username, display_name, password_hash, role, class_id, student_no, college, major) " +
        "VALUES (?, ?, ?, 'student', ?, ?, ?, ?)",
      [username, displayName, hash, realClassId, studentNo, college, major],
    );

    // 补发：管理员发信时勾了「含新注册用户」（to_new_users = 1）的通知，各补一份给他。
    //
    // - `INTERVAL ${BACKFILL_DAYS}` 是**拼进 SQL 的编译期常量**，不是占位符：
    //   mysql2 的 execute 绑 INTERVAL 在不同版本上行为不一致（同 messages.cjs 里
    //   LIMIT 那条注释）。BACKFILL_DAYS 是模块级数字常量，没有注入面。
    // - `MAX(kind) / MAX(title) / MAX(body)` 是照 api/admin.cjs 的 messageList 写的：
    //   同一个 batch_id 这几列本来就是同一批写进去的同一个值，MAX 只是让 MySQL 在
    //   ONLY_FULL_GROUP_BY 下认这组列，比 ANY_VALUE() 直白。
    // - `MIN(created_at)` 取**原批次的发送时间**，不是默认的 NOW()：否则每次注册都
    //   刷新时间戳，60 天窗口会随注册一次次顺延，一条旧公告永远死不掉。取原时间
    //   还有个好处 —— 学生端看到的就是这条通知**当初**发出的日期。
    // - `ORDER BY MIN(created_at)`：学生端列表按 id DESC 排（messages.cjs），补发的
    //   行 id 是这次批量新生成的，不排序的话展示顺序由 MySQL 的分组顺序决定，可能乱序。
    //   排好之后「最老的拿最小的 id」，倒序出来正好是正常的时间倒序。
    //
    // 用 INSERT 而非 INSERT IGNORE、dedupe_key 留 NULL：补发只在注册这一刻跑一次，
    // 同一次注册不可能执行两遍（username 唯一，第二次直接 409），不需要 uk_dedupe 兜底；
    // 也就不必给普通通知编造 dedupe_key（那会让 schema.sql 里「其它消息为 NULL」失真）。
    await conn.execute(
      `INSERT INTO messages (user_id, batch_id, kind, title, body, to_new_users, created_at)
       SELECT ?, batch_id, MAX(kind), MAX(title), MAX(body), 1, MIN(created_at)
         FROM messages
        WHERE to_new_users = 1
          AND created_at >= NOW() - INTERVAL ${BACKFILL_DAYS} DAY
        GROUP BY batch_id
        ORDER BY MIN(created_at)`,
      [r.insertId],
    );

    return r.insertId;
  });

  // 新用户不灌种子数据 —— 种子是给演示账号准备的，真实注册的人应该是空白课表
  // （上面补发的站内信是另一回事：那是管理员主动勾了「也发给今后注册的人」的通知）
  const token = await auth.createSession(userId);
  return { token, user: { id: userId, username, displayName, role: "student" } };
}

/**
 * 登录。
 *
 * `body.asAdmin` 是管理员入口用的：走的是**同一个接口、同一段 scrypt 校验**，
 * 只是多一道角色闸。不新开 /api/auth/admin-login 的理由 —— 两套登录接口意味着
 * 两处口令校验逻辑，将来改一处忘一处就是漏洞；而且分开之后很容易忘了
 * 「非管理员不许拿 token」，等于给学生白开一个后台会话。
 */
async function login(req, _params, body) {
  const username = str(body, "username", { max: 64, label: "登录名" }).toLowerCase();
  const password = str(body, "password", { max: 128, label: "密码" });

  // 限流闸放在**查库之前**：被锁的请求不该再白跑一次 16MB 的 scrypt，
  // 也不该给它任何「这个登录名存不存在」的时序线索
  const ip = limit.ipOf(req);
  limit.check(username, ip);

  const row = await db.one("SELECT * FROM users WHERE username = ?", [username]);
  // 用户不存在和密码错误给同一个提示，不泄露「这个账号存在」
  if (!row) {
    limit.fail(username, ip);
    throw unauthorized("登录名或密码不对");
  }

  const okPw = await auth.verifyPassword(password, row.password_hash);
  if (!okPw) {
    limit.fail(username, ip);
    throw unauthorized("登录名或密码不对");
  }

  // ⚠️ 停用判定放在口令校验**之后**：反过来的话，随便拿个用户名试一下就能问出
  //    「这个账号被停用了」，等于泄露了账号是否存在。能走到这里的已经证明
  //    自己就是这个账号的主人，告诉他被停用没有额外风险。
  //
  // ⚠️ 这里必须是 **403 而不是 401**。401 会让 http.ts 清 token 并触发
  //    bootstrap 的 onUnauthorized，在登录页上弹一句「登录已过期，请重新登录」——
  //    用户正要登录，这句话是纯粹的噪音，还会把真正的失败原因盖在 toast 里。
  //    403 只会变成一条 ApiError，由登录页内联显示，人留在原地。
  //    （对比：requireUser 里的停用**必须**是 401 —— 那边确实有一个已失效的会话
  //      需要被清掉、把用户送回登录页。）
  if (!row.is_active) throw forbidden("这个账号已被停用，请联系管理员");

  // 管理员入口：学生账号走这条路要当场拒掉，且**不建会话** —— 否则前端会拿到
  // 一个可用的学生 token，页面上变成「后台进不去但也没报错」的半登录状态
  if (body && body.asAdmin && row.role !== "admin") {
    throw forbidden("这个账号不是管理员，请用管理员账号登录");
  }

  // 走到这里才算真正登录成功，把失败计数清零
  limit.succeed(username, ip);

  await auth.cleanupExpiredSessions();
  const token = await auth.createSession(row.id);
  return { token, user: publicUser(row) };
}

async function logout(req) {
  await auth.destroySession(auth_tokenOf(req));
  return { ok: true };
}

/** logout 只删当前这一个 token，不复用 requireUser（那边会顺手续期） */
function auth_tokenOf(req) {
  const m = String(req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : null;
}

/** 当前登录者 */
async function me(req) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM users WHERE id = ?", [u.id]);
  return { user: publicUser(row) };
}

/**
 * 彻底删掉一个账号的全部数据，返回每张表删了多少行。**不可逆。**
 *
 * 为什么按表逐条显式删、不靠外键级联：schema.sql 里那 20 条外键确实全是
 * CASCADE / SET NULL，一条 `DELETE FROM users WHERE id = ?` 就能收场。但线上
 * 那张库是 --keep ALTER 出来的、还是全量 schema.sql 建的，代码判断不了；
 * 万一手工改过、外键缺了，那条语句**不报错、不留痕、数据还在** —— 用户以为
 * 删干净了，课表照片其实还在库里飘着。删除不可逆，不赌这个。
 *
 * 清单与 seed.cjs 的 seedUser() 开头那段清场对应 —— 以后**新增任何带 user_id
 * 的表，两处都要加**。
 *
 * ⚠️ routes 那条的 `WHERE user_id = ?` 不能省，也不能改成 `<=>` 或 `NOT IN`：
 *    全局模板行 r-01/r-02/r-03 的 user_id 是 NULL，而 `NULL = ?` 的结果是 NULL
 *    （不是 true），所以永远匹配不到它们 —— 这正是我们要的。改了就
 *    会把所有人共用的路线模板连同 route_checkpoints 一起抹掉。
 *
 * ⚠️ `const [r] = await conn.execute(...)` 的解构不能少：conn.execute 返回的是
 *    [result, fields] 元组，不像 db.run 那样已经解包好。
 */
async function purgeUser(conn, userId) {
  const del = async (sql) => {
    const [r] = await conn.execute(sql, [userId]);
    return r.affectedRows;
  };

  return {
    point_logs: await del("DELETE FROM point_logs WHERE user_id = ?"),
    user_checkpoint_checkins: await del("DELETE FROM user_checkpoint_checkins WHERE user_id = ?"),
    photo_keywords: await del(
      "DELETE FROM photo_keywords WHERE photo_id IN (SELECT id FROM photos WHERE user_id = ?)",
    ),
    photos: await del("DELETE FROM photos WHERE user_id = ?"),
    deeds: await del("DELETE FROM deeds WHERE user_id = ?"),
    import_task_items: await del(
      "DELETE FROM import_task_items WHERE task_id IN (SELECT id FROM import_tasks WHERE user_id = ?)",
    ),
    import_tasks: await del("DELETE FROM import_tasks WHERE user_id = ?"),
    messages: await del("DELETE FROM messages WHERE user_id = ?"),
    // 打卡记录：漏过一轮（seed.cjs 的清场有它、这里没有）。外键级联兜得住，
    // 但这个清单的存在意义就是「不靠级联」，所以补上。
    course_checks: await del("DELETE FROM course_checks WHERE user_id = ?"),
    courses: await del("DELETE FROM courses WHERE user_id = ?"),
    routes: await del("DELETE FROM routes WHERE user_id = ?"),
  };
}

/**
 * 彻底删掉一个账号：业务表 → 会话 → users 行，返回每张表删了多少行。
 *
 * 抽出来是因为有**两个调用方**：用户自助注销（deleteAccount）与管理员删用户
 * （api/admin/users.cjs）。两边必须是同一份清单 —— 以后新增任何带 user_id 的
 * 表只改一处，不会漏。漏一处的后果是「以为删干净了，数据其实还在库里飘着」，
 * 而且没有任何报错。
 *
 * ⚠️ 调用方必须**已经开了事务**，且传入的 conn 就是那条事务连接。
 *    这里绝不用 db.* —— 那会另取一条池连接，既不在事务内，
 *    又可能与事务持有的锁互相等待。
 */
async function purgeAccount(conn, userId) {
  const counts = await purgeUser(conn, userId);

  // sessions 主键是 token(CHAR(64))，**没有 id 列** —— 写 WHERE id = ? 会直接
  // SQL 报错变 500。按 user_id 删，等于把该账号所有设备一起下线。
  const [s] = await conn.execute("DELETE FROM sessions WHERE user_id = ?", [userId]);
  counts.sessions = s.affectedRows;

  const [r] = await conn.execute("DELETE FROM users WHERE id = ?", [userId]);
  counts.users = r.affectedRows;
  if (!r.affectedRows) {
    // 并发下另一台设备 / 另一个管理员已经先删掉了。目标状态已达成，当成功返回 ——
    // 这里若报错，用户会看到「删除失败」但账号其实已经没了，是最坏的一种误导。
    console.warn(`[auth] 删除时 users 行已不存在：id=${userId}`);
  }
  return counts;
}

/**
 * 注销账号 —— 硬删除，不可恢复。
 *
 * 用 POST 而不是 DELETE：要带密码做二次确认，而 app.cjs 的 HAS_BODY 只含
 * POST/PATCH/PUT，DELETE 的请求体根本不会被读进来（密码会静默变成 {}）。
 */
async function deleteAccount(req, _params, body) {
  const u = await auth.requireUser(req);

  // 演示账号的判定放在密码校验**之前**：早失败，也别为一个不让删的账号
  // 白跑一次 16MB 内存的 scrypt
  if (u.username === config.demoUsername) {
    throw forbidden("演示账号不开放注销。这是给评委看的账号，删掉整个演示就废了");
  }

  const password = str(body, "password", { max: 128, min: 1, label: "密码" });

  // ⚠️ 密码错必须是 400，**绝不能是 401**。前端 http.ts 见到 401 会清掉本地
  //    token、清空所有 store、退回登录页，还会弹一句「登录已过期」—— 用户只是
  //    输错一次密码，却整个人被踢下线，还收到一条假消息。
  const row = await db.one("SELECT password_hash FROM users WHERE id = ?", [u.id]);
  if (!row || !(await auth.verifyPassword(password, row.password_hash))) {
    console.warn(`[auth] 注销时密码校验失败：${u.username}`);
    throw bad("密码不对，账号没有删除");
  }

  // 密码校验一律在事务**之前**做：事务里只能共用同一个 conn，混用 db.one 会另取
  // 一条池连接 —— 既不在事务内，又可能与事务持有的锁互相等待
  const deleted = await db.tx((conn) => purgeAccount(conn, u.id));

  const total = Object.values(deleted).reduce((a, b) => a + b, 0);
  // 只记「谁 + 删了多少行」，不记密码，也不记姓名
  console.log(`[auth] 账号已注销：${u.username}（id=${u.id}，共清理 ${total} 行）`);
  return { ok: true, deleted };
}

module.exports = { register, login, logout, deleteAccount, me, publicUser, newId, purgeAccount };
