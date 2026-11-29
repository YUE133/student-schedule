/**
 * 班级 / 学院（只读）。
 *
 * ⚠️ 这一组**故意不鉴权**。注册页要它来给学生列班级，而那一刻用户还没有 token
 *    （账号还没建出来）。班级编号与学院名不是秘密 —— 贴在教学楼门口的东西，
 *    暴露它没有风险。真正的闸门是「谁能**改**班级」，那在管理后台（api/admin.cjs），
 *    那几条接口一个都没少 requireAdmin。
 *
 * 学院 / 专业都不单独建表：它们是班级的属性，完整目录是静态常量
 * （src/catalog.cjs）。这里返回的 `colleges` / `majors` 是
 * 「目录 ∪ 历史班级里出现过的值」：目录保证新建的 10 个学院、41 个专业
 * 即使暂时没有班级也能选；历史值则保证学校改名 / 手工填过的旧数据
 * 不会从下拉里消失。
 */
const db = require("../db.cjs");
const catalog = require("../catalog.cjs");

/** 用 NUL 拼 key，避免学院名/专业名里出现分隔符导致误判 */
const pairKey = (college, major) => `${college}\u0000${major}`;

/**
 * 班级编号 = 级数拼上班号。25 级 1 班 → `251`。
 *
 * ⚠️ 这个拼接**可能撞车**（25 级 1 班与 2 级 51 班都是 `251`），所以它只用于
 *    **显示**。唯一性由数据库上的 (college, major, grade_no, class_no)
 *    四元组保证（见 db/schema.sql 的 uk_class）。想拿它当主键或唯一键是错的。
 *
 * 导出来给 api/admin.cjs 用 —— 两处各写一遍迟早会分叉成不同的拼法。
 */
function codeOf(gradeNo, classNo) {
  return `${gradeNo}${classNo}`;
}

/** 班级列表。学生注册 / 资料页从这里选 */
async function list() {
  const rows = await db.many(
    `SELECT id, grade_no, class_no, college, major FROM classes
      ORDER BY sort_order ASC, college ASC, major ASC, grade_no ASC, class_no ASC`,
  );

  // 目录顺序在前，历史值追加在后（旧数据里可能有学校改名前的学院）
  const colleges = [...catalog.COLLEGE_NAMES];
  const collegeSeen = new Set(colleges);
  const extraColleges = [...new Set(rows.map((r) => r.college))]
    .filter((c) => !collegeSeen.has(c))
    .sort((a, b) => a.localeCompare(b, "zh-CN"));
  colleges.push(...extraColleges);

  const majors = catalog.COLLEGES.flatMap((c) =>
    c.majors.map((m) => ({ college: c.name, name: m })),
  );
  const majorSeen = new Set(majors.map((m) => pairKey(m.college, m.name)));
  const extraMajors = [];
  for (const r of rows) {
    if (!r.major) continue; // 空专业 = 历史数据 / 继续教育学院，不占目录条目
    const key = pairKey(r.college, r.major);
    if (majorSeen.has(key)) continue;
    majorSeen.add(key);
    extraMajors.push({ college: r.college, name: r.major });
  }
  extraMajors.sort(
    (a, b) => a.college.localeCompare(b.college, "zh-CN") || a.name.localeCompare(b.name, "zh-CN"),
  );
  majors.push(...extraMajors);

  return {
    items: rows.map((r) => ({
      id: r.id,
      gradeNo: Number(r.grade_no),
      classNo: Number(r.class_no),
      code: codeOf(r.grade_no, r.class_no),
      college: r.college,
      major: r.major || "",
    })),
    // ⚠️ 旧版 APK（v2.3 及以前）只认字符串数组，这里**必须**保持原形状；
    //    major 是新增字段，旧客户端会忽略。
    colleges,
    majors,
  };
}

module.exports = { list, codeOf };
