/**
 * 「我的」页面需要的聚合数据，以及个人资料的读写。
 *
 * 前端 ProfilePage 现在跨 4 个 store 分别取数（courses/routes/photos/deeds），
 * 接后端后如果照搬就是 4 个并发请求。这里一次给全，少往返。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const config = require("../config.cjs");
const points = require("../points.cjs");
const S = require("../serialize.cjs");
const classApi = require("./classes.cjs");
const catalog = require("../catalog.cjs");
const { str, bad, conflict } = require("../http.cjs");

/** 积分明细。前端只显示最近若干条，这里给 200 条上限 */
async function pointList(req) {
  const u = await auth.requireUser(req);
  const rows = await db.many(
    "SELECT * FROM point_logs WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200",
    [u.id],
  );
  const total = await points.totalOf(u.id);
  return {
    points: total,
    level: points.levelOf(total),
    nextLevel: points.toNextLevel(total),
    log: rows.map(S.pointLog),
  };
}

/**
 * 班级 / 学院 / 专业 / 学号。**每个人都要有的一份**，summary 与 update 共用，
 * 免得「改完资料回的值」和「重新进页面拿到的值」形状不一样。
 *
 * 班级编号由级数 + 班号**现拼**（`codeOf`），不在 users 里冗余一列 ——
 * 管理员改了班号，所有人下次刷新就看到了，不需要回填。
 */
async function profileOf(userId) {
  const row = await db.one(
    `SELECT u.student_no, u.college, u.major, u.class_id,
            c.grade_no, c.class_no,
            COALESCE(c.college, u.college) AS eff_college,
            COALESCE(c.major, u.major) AS eff_major
       FROM users u
       LEFT JOIN classes c ON c.id = u.class_id
      WHERE u.id = ?`,
    [userId],
  );
  return {
    studentNo: (row && row.student_no) || "",
    // ⚠️ 有班级时以**班级**的学院/专业为准（COALESCE 的第一项），users 上的
    //    college/major 只是快照。班级被后台删掉之后 class_id 会被置 NULL，
    //    这时回退到快照 —— 学生自己填的学院/专业不该跟着消失。
    college: (row && row.eff_college) || "",
    major: (row && row.eff_major) || "",
    classId: (row && row.class_id) || null,
    classCode: row && row.grade_no != null ? classApi.codeOf(row.grade_no, row.class_no) : "",
    // 级数 / 班号**单独也给一份**：`classCode` 是「251」这种拼好的缩写（适合当
    // 标签），而「25 级 1 班」这种读法拼不出来 —— 从 "251" 反解是歧义的
    // （2 级 51 班也是 251）。没选班级时是 null。
    gradeNo: row && row.grade_no != null ? Number(row.grade_no) : null,
    classNo: row && row.class_no != null ? Number(row.class_no) : null,
  };
}

/** 个人中心的一次性汇总 */
async function summary(req) {
  const u = await auth.requireUser(req);

  const [total, logRows, stats] = await Promise.all([
    points.totalOf(u.id),
    db.many(
      "SELECT * FROM point_logs WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 200",
      [u.id],
    ),
    db.one(
      `SELECT
         (SELECT COUNT(*) FROM courses WHERE user_id = ?)                  AS courses,
         (SELECT COUNT(*) FROM user_checkpoint_checkins WHERE user_id = ?) AS checkins,
         (SELECT COUNT(*) FROM photos WHERE user_id = ?)                   AS photos,
         (SELECT COUNT(*) FROM deeds  WHERE user_id = ?)                   AS deeds,
         (SELECT COUNT(*) FROM deeds  WHERE user_id = ? AND status='已通过') AS deedsApproved`,
      [u.id, u.id, u.id, u.id, u.id],
    ),
  ]);

  return {
    user: { id: u.id, username: u.username, displayName: u.displayName, role: u.role },
    // 演示账号不开放注销。放顶层而不是塞进 user —— user 的形状是 ApiUser，
    // register / login 也返回它，塞进去要动三处。
    isDemo: u.username === config.demoUsername,
    profile: await profileOf(u.id),
    points: total,
    level: points.levelOf(total),
    nextLevel: points.toNextLevel(total),
    stats: {
      courses: Number(stats.courses),
      checkins: Number(stats.checkins),
      photos: Number(stats.photos),
      deeds: Number(stats.deeds),
      deedsApproved: Number(stats.deedsApproved),
    },
    log: logRows.map(S.pointLog),
  };
}

/**
 * 改个人资料：姓名 / 学号 / 班级 / 学院 / 专业。
 *
 * ⚠️ **一条固定形状的 UPDATE**，不是按传了几个字段拼 SET 片段。
 *    拼 SET 的话五个字段有 2^5 = 32 条互不相同的语句，而
 *    config.db.maxPreparedStatements 只有 100（同 api/admin.cjs 文件头约束 3）。
 *    这里先把当前行读出来，没传的字段原样填回去，永远只发同一条 UPDATE。
 *
 * ⚠️ **学院/专业跟着班级走**：选了班级就以班级的 college/major 为准，
 *    忽略客户端送来的值。否则同一个班会出现「信息学院」和「外国语学院」两种人，
 *    后台按学院分组就成了笑话。
 *    只有**没有班级**时（本来就没选，或者这次显式传 classId: '' 清空）
 *    才接受自填值 —— 那正是「我们班还没建」的出口。
 *
 * ⚠️ 早先的 bug：只要请求里带了 college，哪怕有班级也会覆盖快照，
 *    于是资料页的学院和班级对不上。现在有班级时一律忽略自填。
 *
 * ⚠️ 只认**显式传了**的字段（`!== undefined`）。前端只发改过的那几个，
 *    没发的保持原值 —— 不能因为一次「只改学号」的提交就把班级抹掉。
 */
async function update(req, _params, body) {
  const u = await auth.requireUser(req);

  const cur = await db.one(
    "SELECT display_name, student_no, college, major, class_id FROM users WHERE id = ?",
    [u.id],
  );
  if (!cur) throw bad("账号不存在");

  const next = {
    display_name: cur.display_name,
    student_no: cur.student_no,
    college: cur.college || "",
    major: cur.major || "",
    class_id: cur.class_id,
  };

  if (body.displayName !== undefined) {
    next.display_name = str(body, "displayName", { max: 64, min: 1, label: "姓名" });
  }

  if (body.studentNo !== undefined) {
    // 空串 = 清空（存 NULL）。uk_student_no 是唯一索引，而 MySQL 允许多个 NULL ——
    // 所以「一大批没填学号的人」不会互相撞车，这正是它可空的原因。
    const no = str(body, "studentNo", { required: false, max: 32, label: "学号" });
    if (no) {
      const dup = await db.one("SELECT id FROM users WHERE student_no = ? AND id <> ?", [no, u.id]);
      if (dup) throw conflict("这个学号已经被别的账号填过了");
    }
    next.student_no = no;
  }

  // 班级：非空 = 选中了新班，学院/专业一律由班级带出（忽略客户端自填）
  let tookClass = false;
  if (body.classId !== undefined) {
    const cid = str(body, "classId", { required: false, max: 32, label: "班级" });
    if (cid) {
      const cls = await db.one("SELECT id, college, major FROM classes WHERE id = ?", [cid]);
      if (!cls) throw bad("这个班级不存在，请重新选择");
      next.class_id = cls.id;
      next.college = cls.college;
      next.major = cls.major || "";
      tookClass = true;
    } else {
      // 显式清空班级：保留原学院/专业快照，允许下面自填覆盖
      next.class_id = null;
    }
  }

  // 没有班级（本来就没有，或这次刚清空）才接受自填；有班级时自填一律忽略
  if (!tookClass && !next.class_id) {
    if (body.college !== undefined) {
      next.college = str(body, "college", { required: false, max: 100, label: "学院" }) || "";
    }
    if (body.major !== undefined) {
      next.major = str(body, "major", { required: false, max: 100, label: "专业" }) || "";
    }
    // 只校验**新提交的值**；历史数据里的学院若不在目录里，原样保留不拦
    if (
      next.major &&
      catalog.isKnownCollege(next.college) &&
      !catalog.isKnownMajor(next.college, next.major)
    ) {
      throw bad(`专业「${next.major}」不属于${next.college}`);
    }
  }

  await db.run(
    "UPDATE users SET display_name = ?, student_no = ?, college = ?, major = ?, class_id = ? WHERE id = ?",
    [next.display_name, next.student_no, next.college, next.major, next.class_id, u.id],
  );

  return { ok: true, profile: await profileOf(u.id) };
}

module.exports = { pointList, summary, update };
