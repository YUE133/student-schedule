/**
 * 建库 / 重建演示数据。
 *
 * 用法（在 /opt/qingfeng 下）：
 *   node db/建库.mjs                 建表 + 建演示账号 + 灌种子（**会 DROP 旧表，数据全清**）
 *   node db/建库.mjs --keep          跳过建表；补缺列 + 灌路线模板 + 建管理员；不碰任何用户数据
 *   node db/建库.mjs --reset         只重置演示账号的数据，不重建表
 *   node db/建库.mjs --reset-admin   把管理员口令重置回 ADMIN_PASSWORD（隐含 --keep）
 *
 * ⚠️ 加了新列（如点位坐标、is_active）或改了角色枚举之后，**线上要跑的是 --keep，
 *    不是无参数的建库** —— 无参数版本是 DROP + CREATE，会把 sessions / courses /
 *    photos / deeds 全清掉，除演示账号外的学生数据一个不剩，在线用户当场 401。
 *
 * 口令来源（按优先级）：
 *   1. 环境变量 DB_PASSWORD / ADMIN_PASSWORD
 *   2. 同目录上一级的 .env 文件里的同名项
 * 绝不把口令打到屏幕上，也不写进这个文件。管理员口令**没有默认值** ——
 * 没有 ADMIN_PASSWORD 时只跳过建号（站点没有管理员仍能正常跑学生端）。
 *
 * 控制台是 GBK，本文件所有输出只用 ASCII 标记，不要加 emoji。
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
const warn = (m) => console.log(`[!]    ${m}`);
const die = (m) => {
  console.error(`[FAIL] ${m}`);
  process.exit(1);
};

// ── 参数 ─────────────────────────────────────────────────────
const args = new Set(process.argv.slice(2));

// ⚠️ --reset-admin 隐含 --keep。它是个纯管理动作（补列 + 重置管理员口令），
//    不建表、不灌种子、不碰演示账号。不这么写的话，
//    `node db/建库.mjs --reset-admin` 会因为没带 --keep 而走上 DROP + CREATE ——
//    本意只是想改个口令，结果把学生的课程、影集、善举全清了。
const RESET_ADMIN = args.has("--reset-admin");
const KEEP = args.has("--keep") || RESET_ADMIN;
const RESET_ONLY = args.has("--reset");

// ── 口令 ─────────────────────────────────────────────────────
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

// 演示账号。口令可用 DEMO_PASSWORD 覆盖
//
// ⚠️ 登录名是 `demo` 而不是某个真实学生的名字 —— 演示账号的口令是**公开**的
//    （登录页那张一键填充卡上明写着，前端包里也硬编码着），它必须是一个
//    「随便谁拿去折腾都无所谓、事后一键重置」的一次性账号。早先这个位置是
//    `yzn`，那既是个真实学生账号又是公开口令，等于把一个人的课表交给了所有人。
const DEMO = {
  username: (process.env.DEMO_USER || "demo").toLowerCase(),
  // 演示账号的显示名。线上那条旧名字（"岳振南"）靠下面「演示账号」那段的同步
  // 语句收敛过来 —— 光改这里的默认值只对**新建**的库生效。
  displayName: process.env.DEMO_NAME || "演示账号",
  password: process.env.DEMO_PASSWORD || "qingfeng2026",
};

// 管理后台账号。
//
// ⚠️ **口令没有默认值，只能从环境变量或 .env 读。** 这个文件会随
//    `部署上传.mjs --api` 一起传到服务器，本地目录日后也可能被推走 ——
//    口令写进源码就再也收不回来了。
//    服务器上把它写进 /opt/qingfeng/.env（600，不进 git，与 DB_PASSWORD 同处）。
//
// 没配口令时**不报错、只是跳过建号**：站点没有管理员也能正常跑学生端，
// 不该因为少一个环境变量就让整个建库失败。
const ADMIN = {
  username: (process.env.ADMIN_USER || envFile.ADMIN_USER || "houduanguanliyuan001").toLowerCase(),
  displayName: process.env.ADMIN_NAME || envFile.ADMIN_NAME || "后台管理员",
  password: process.env.ADMIN_PASSWORD || envFile.ADMIN_PASSWORD || "",
};

// ── 连接 ─────────────────────────────────────────────────────
const pool = mysql.createPool({ ...DB, waitForConnections: true, connectionLimit: 2, multipleStatements: true });

// 项目里的模块是 CommonJS，用 createRequire 引进来
const require = createRequire(import.meta.url);
const auth = require(path.join(ROOT, "src", "auth.cjs"));
const seed = require(path.join(ROOT, "src", "seed.cjs"));

/**
 * 给 route_checkpoints 补上真实坐标列。
 *
 * 线上已有的库**不能**用 schema.sql 全量重建 —— 那是 DROP+CREATE，
 * 会把 sessions（在线用户立刻被踢）、courses、photos、deeds 全部清掉，
 * 也就是除演示账号外的所有学生数据全丢。所以这里走 ALTER：
 * 只加列、不动任何一行数据。
 *
 * MySQL 8.0 不支持 `ADD COLUMN IF NOT EXISTS`，只能查 information_schema 自己判断。
 * 列顺序刻意排在 y 之后，让「示意坐标 x/y」和「真实坐标 lat/lng」相邻。
 */
const COORD_COLUMNS = [
  ["lat", "DECIMAL(9,6) NULL COMMENT '真实纬度 WGS-84；NULL = 未采集'"],
  ["lng", "DECIMAL(9,6) NULL COMMENT '真实经度 WGS-84；NULL = 未采集'"],
  [
    "coord_source",
    "ENUM('osm','estimated','manual') NOT NULL DEFAULT 'estimated' COMMENT '坐标来源：osm 查证 / estimated 推定 / manual 现场校准'",
  ],
  ["coord_note", "VARCHAR(200) NULL COMMENT '坐标说明，UI 上给用户看的提示'"],
];

async function ensureCoordColumns(conn) {
  const [[{ n: hasTable }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'route_checkpoints'`,
  );
  // 表还不存在（全新库）：schema.sql 会带着新列一起建，这里不用管
  if (!hasTable) return;

  const [rows] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'route_checkpoints'`,
  );
  const have = new Set(rows.map((r) => r.c));
  if (COORD_COLUMNS.every(([name]) => have.has(name))) return; // 齐了，静默通过

  const added = [];
  let after = "y";
  for (const [name, ddl] of COORD_COLUMNS) {
    if (have.has(name)) {
      after = name;
      continue;
    }
    await conn.query(`ALTER TABLE route_checkpoints ADD COLUMN \`${name}\` ${ddl} AFTER \`${after}\``);
    added.push(name);
    after = name;
  }
  ok(`route_checkpoints 补列：${added.join(" / ")}`);
}

/**
 * 管理后台要的两处结构变更：role 枚举扩出 admin、users 补 is_active 列。
 *
 * 与 ensureCoordColumns 同样的理由走 ALTER —— 线上库不能用 schema.sql 全量重建
 * （那是 DROP+CREATE，会清掉所有学生数据）。MySQL 8.0 既不支持
 * `ADD COLUMN IF NOT EXISTS`，ENUM 也没有 IF NOT EXISTS，只能查
 * information_schema 自己判断，做成幂等的。
 */
async function ensureAdminSchema(conn) {
  const [[{ n: hasTable }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'`,
  );
  // 表还不存在（全新库）：schema.sql 会带着新定义一起建，这里不用管
  if (!hasTable) return;

  // ① role 枚举扩出 admin
  //
  // ⚠️ 'admin' 必须**追加在末尾**。ENUM 的值是按顺序号存进行里的，重排会让
  //    已有用户的角色集体错位。追加在末尾、成员数 2 -> 3 且都还在 1 字节内，
  //    MySQL 8 会走 INSTANT，不重建表、不长时间锁表。
  const [[{ ct }]] = await conn.query(
    `SELECT COLUMN_TYPE AS ct FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`,
  );
  if (ct && !String(ct).includes("'admin'")) {
    await conn.query(
      "ALTER TABLE users MODIFY COLUMN role ENUM('student','teacher','admin') NOT NULL DEFAULT 'student'",
    );
    ok("users.role 已扩展出 admin");
  }

  // ② is_active
  const [cols] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'`,
  );
  const have = new Set(cols.map((r) => r.c));
  if (!have.has("is_active")) {
    await conn.query(
      "ALTER TABLE users ADD COLUMN `is_active` TINYINT(1) NOT NULL DEFAULT 1 " +
        "COMMENT '0 = 已停用：登录与验会话都会被拒，见 auth.cjs' AFTER `role`",
    );
    ok("users 补列：is_active");
  }
}

/**
 * 班级 / 学院 / 学号：建 classes 表 + 扩 role 枚举 + users 补三列。
 *
 * 与 ensureAdminSchema 同样的理由走 ALTER —— 线上库不能用 schema.sql 全量重建
 * （那是 DROP+CREATE，会清掉所有学生数据）。MySQL 8.0 既不支持
 * `ADD COLUMN IF NOT EXISTS`，ENUM 也没有 IF NOT EXISTS，只能查
 * information_schema 自己判断，做成幂等的。
 *
 * ⚠️ **顺序不能改**：classes 表必须**先**建出来，users.class_id 那条外键才挂得上去。
 *    在全新库上 schema.sql 已经把它们都建好了，这里只是老库（--keep / --reset）的补丁。
 *
 * ⚠️ 被 users 引用的表（classes）在 schema.sql 的 DROP 段里必须排在 users **之后** ——
 *    删被引用者之前先删引用者。
 */
const CLASS_COLUMNS = [
  ["class_id", "VARCHAR(32) NULL COMMENT '所属班级；NULL = 未选（仍可看课表，但班管管不到）'"],
  ["student_no", "VARCHAR(32) NULL COMMENT '学号；NULL = 未填'"],
  ["college", "VARCHAR(100) NOT NULL DEFAULT '' COMMENT '学院：选了班级就由班级带出来，也可自填'"],
];

async function ensureClassSchema(conn) {
  const [[{ n: hasUsers }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'`,
  );
  // users 都不存在（全新库）：schema.sql 会带着全部新定义一起建，这里不用管
  if (!hasUsers) return;

  // ① classes 表
  const [[{ n: hasClasses }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'classes'`,
  );
  if (!hasClasses) {
    await conn.query(`
      CREATE TABLE classes (
        id         VARCHAR(32)      NOT NULL,
        grade_no   TINYINT UNSIGNED NOT NULL COMMENT '级数，1~100（如 25 = 25 级）',
        class_no   TINYINT UNSIGNED NOT NULL COMMENT '班号，1~100',
        college    VARCHAR(100)     NOT NULL COMMENT '所属学院',
        major      VARCHAR(100)     NOT NULL DEFAULT '' COMMENT '所属专业；空 = 未设置（历史数据 / 继续教育学院）',
        sort_order INT              NOT NULL DEFAULT 0,
        created_at DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_class (college, major, grade_no, class_no),
        KEY idx_college (college)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='班级（学院+专业+级数+班号，后台预建，学生选择）'
    `);
    ok("classes 表已创建");
  }

  // ② role 枚举扩出 classadmin
  //
  // ⚠️ 'classadmin' 同样**追加在末尾**（理由见 ensureAdminSchema 里那段）。
  //    这条 MODIFY 会把 ENUM 重写成完整四值 —— 顺序与 schema.sql 一字不差。
  const [[{ ct }]] = await conn.query(
    `SELECT COLUMN_TYPE AS ct FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'role'`,
  );
  if (ct && !String(ct).includes("'classadmin'")) {
    await conn.query(
      "ALTER TABLE users MODIFY COLUMN role ENUM('student','teacher','admin','classadmin') " +
        "NOT NULL DEFAULT 'student'",
    );
    ok("users.role 已扩展出 classadmin");
  }

  // ③ 三列
  const [cols] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'`,
  );
  const have = new Set(cols.map((r) => r.c));
  const added = [];
  let after = have.has("is_active") ? "is_active" : "role";
  for (const [name, ddl] of CLASS_COLUMNS) {
    if (have.has(name)) {
      after = name;
      continue;
    }
    await conn.query(`ALTER TABLE users ADD COLUMN \`${name}\` ${ddl} AFTER \`${after}\``);
    added.push(name);
    after = name;
  }
  if (added.length) ok(`users 补列：${added.join(" / ")}`);

  // ④ 外键与索引
  //
  // ⚠️ 索引和外键必须**分开**查：information_schema.STATISTICS 里能看到索引名，
  //    但外键名在 TABLE_CONSTRAINTS 里。漏检一次就会在第二次 --keep 时
  //    撞「Duplicate key name」，把整条部署脚本打断。
  const [idx] = await conn.query(
    `SELECT DISTINCT INDEX_NAME AS n FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'`,
  );
  const idxNames = new Set(idx.map((r) => r.n));
  if (!idxNames.has("uk_student_no")) {
    // 老库的 student_no 全是 NULL。MySQL 的唯一索引允许多个 NULL，
    // 所以「一大批还没填学号的人」不会互相撞车 —— 这正是选可空列的原因。
    await conn.query("ALTER TABLE users ADD UNIQUE KEY uk_student_no (student_no)");
    ok("users 加索引：uk_student_no");
  }
  if (!idxNames.has("idx_class")) {
    await conn.query("ALTER TABLE users ADD KEY idx_class (class_id)");
    ok("users 加索引：idx_class");
  }

  const [[{ n: hasFk }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLE_CONSTRAINTS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
        AND CONSTRAINT_NAME = 'fk_users_class'`,
  );
  if (!hasFk) {
    await conn.query(
      "ALTER TABLE users ADD CONSTRAINT fk_users_class FOREIGN KEY (class_id) " +
        "REFERENCES classes (id) ON DELETE SET NULL",
    );
    ok("users 加外键：fk_users_class");
  }
}

// ── 学院 / 专业迁移 ──────────────────────────────────────────
//
// classes 与 users 各加一列 major，并把 classes 的唯一键由
// (grade_no, class_no) 扩成 (college, major, grade_no, class_no)。
//
// 旧键的问题是「不同学院不能同时有 25 级 1 班」：学院根本没参与判重，
// 后台在第二个学院建同样的级班号会被误报「已被占用」。
//
// ⚠️ 全程走 ALTER，**不能**重跑 schema.sql —— 那是 DROP + CREATE。
// ⚠️ 新键比旧键更宽松，现有数据一定能通过；重建前仍做一次重复预检，
//    真撞上（理论上不会）就带着可读信息停下，不硬上。
const CLASS_UNIQUE_KEYS = ["college", "major", "grade_no", "class_no"];
const MAJOR_COLUMN_DDL =
  "VARCHAR(100) NOT NULL DEFAULT '' COMMENT '所属专业；空 = 未设置（历史数据 / 继续教育学院）'";

async function tableExists(conn, name) {
  const [[{ n }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [name],
  );
  return n > 0;
}

async function columnsOf(conn, table) {
  const [rows] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [table],
  );
  return new Set(rows.map((r) => r.c));
}

/**
 * 幂等迁移：users.major / classes.major / classes 唯一键。
 *
 * 三条路径（无参数 / --keep / --reset）都会跑；第二次 --keep 必须完全静默。
 * 必须在 ensureClassSchema **之后** —— users.college 是那条函数补的，
 * major 要排在它后面。
 */
async function ensureMajorSchema(conn) {
  // users 都不存在（全新库）：schema.sql 已带全部新定义，这里无事可做
  if (!(await tableExists(conn, "users"))) return;

  // ① users.major
  const userCols = await columnsOf(conn, "users");
  if (!userCols.has("major")) {
    const after = userCols.has("college") ? " AFTER `college`" : "";
    await conn.query(`ALTER TABLE users ADD COLUMN \`major\` ${MAJOR_COLUMN_DDL}${after}`);
    ok("users 补列：major");
  }

  // ensureClassSchema 一定会把 classes 建出来；这里再兜一次，避免异常路径下 500
  if (!(await tableExists(conn, "classes"))) return;

  // ② classes.major
  const classCols = await columnsOf(conn, "classes");
  if (!classCols.has("major")) {
    await conn.query(`ALTER TABLE classes ADD COLUMN \`major\` ${MAJOR_COLUMN_DDL}`);
    ok("classes 补列：major");
  }

  // ③ 唯一键：按**列组合**判断，不看索引名 —— 同名旧索引正是要换掉的那个
  const [idxRows] = await conn.query(
    `SELECT COLUMN_NAME AS col FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'classes'
        AND INDEX_NAME = 'uk_class'
      ORDER BY SEQ_IN_INDEX`,
  );
  const current = idxRows.map((r) => r.col);
  if (current.join(",") === CLASS_UNIQUE_KEYS.join(",")) return; // 已是目标，静默通过

  // 重复预检：按新键分组，有重复就不能建唯一索引
  const [dups] = await conn.query(
    `SELECT college, major, grade_no, class_no, COUNT(*) AS n
       FROM classes
      GROUP BY college, major, grade_no, class_no
     HAVING n > 1
      LIMIT 5`,
  );
  if (dups.length) {
    const sample = dups
      .map((d) => `${d.college}/${d.major || "(未设置专业)"}/${d.grade_no} 级 ${d.class_no} 班 x${d.n}`)
      .join("; ");
    throw new Error(`迁移中止：按「学院+专业+级数+班号」判重发现重复班级 -> ${sample}`);
  }

  // 孤儿预检：老库若没挂外键，users.class_id 可能指向已删的班
  const [[orphan]] = await conn.query(
    `SELECT COUNT(*) AS n FROM users u
       LEFT JOIN classes c ON c.id = u.class_id
      WHERE u.class_id IS NOT NULL AND c.id IS NULL`,
  );
  if (orphan.n > 0) {
    throw new Error(
      `迁移中止：有 ${orphan.n} 个用户的 class_id 指向不存在的班级，请先清理再重试`,
    );
  }

  const cols = CLASS_UNIQUE_KEYS.map((c) => `\`${c}\``).join(", ");
  const drop = current.length ? "DROP INDEX uk_class, " : "";
  const ddl = `ALTER TABLE classes ${drop}ADD UNIQUE KEY uk_class (${cols})`;

  try {
    // 原地重建，不锁表（2460 行规模其实瞬间完成，写上是为了语义明确）
    await conn.query(`${ddl}, ALGORITHM=INPLACE, LOCK=NONE`);
  } catch (e) {
    // 某些 MySQL 版本 / 存储引擎不支持这两个提示，去掉重试一次
    if (e && (e.errno === 1846 || e.code === "ER_ALGORITHM_NOT_SUPPORTED")) {
      await conn.query(ddl);
    } else {
      throw e;
    }
  }
  ok(`classes 唯一键已重建：(${CLASS_UNIQUE_KEYS.join(", ")})`);
}

/**
 * 给 courses 与 import_task_items 补「多段周次」列 week_ranges。
 *
 * 与 ensureCoordColumns 同样的理由走 ALTER —— 线上库不能用 schema.sql 全量重建
 * （那是 DROP+CREATE，会清掉所有学生数据）。MySQL 8.0 不支持
 * `ADD COLUMN IF NOT EXISTS`，只能查 information_schema 自己判断，做成幂等的。
 *
 * ⚠️ **两张表都要管**。只给 courses 加的话，`POST /api/import-tasks` 那条 INSERT
 *    （imports.cjs 的 replaceItems）会 Unknown column → 建导入任务 500，
 *    而「手动加课」却完全正常 —— 症状很迷惑，容易查错方向。
 *
 * 列宽 128 而不是 64：规范化后 30 周内最长约 46 字符，但客户端可以送来**未规范化**的
 * `1,2,3,…,30`（80 字符）。服务端在 schedule.cjs 里先 normalize 再卡长度，这里留足余量。
 */
async function ensureWeekRangeColumns(conn) {
  const added = [];
  for (const table of ["courses", "import_task_items"]) {
    const [[{ n: hasTable }]] = await conn.query(
      `SELECT COUNT(*) AS n FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    // 表还不存在（全新库）：schema.sql 会带着新列一起建，这里不用管
    if (!hasTable) continue;

    const [rows] = await conn.query(
      `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    const have = new Set(rows.map((r) => r.c));
    if (have.has("week_ranges")) continue; // 有了，静默通过

    // 排在 week_type 之后，让「周次」相关的列聚在一起
    const after = have.has("week_type") ? " AFTER `week_type`" : "";
    await conn.query(
      `ALTER TABLE \`${table}\` ADD COLUMN \`week_ranges\` VARCHAR(128) NULL ` +
        "COMMENT '多段周次，如 1-8,10；NULL=按 start_week~end_week 连续'" +
        after,
    );
    added.push(table);
  }
  if (added.length) ok(`${added.join(" / ")} 补列：week_ranges`);
}

/**
 * 给 courses 补「色块配色」列 color。
 *
 * 和 ensureWeekRangeColumns 同一个套路：老库走 ALTER，全新库由 schema.sql 建表时
 * 带上，第二次 --keep 静默通过。列必须**可空** —— 线上已有的课程、导入的课程
 * 都没有颜色，NULL 表示「自动分配」，前端会按课程名算一个，不需要回填。
 *
 * ⚠️ 新代码的 create / patch 都会写这一列；库里没有就是 Unknown column →
 *    加课、编辑课程全 500。
 */
async function ensureCourseColorColumn(conn) {
  const [[{ n: hasTable }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'`,
  );
  if (!hasTable) return; // 全新库：schema.sql 已经带着这列建好了

  const [rows] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'`,
  );
  const have = new Set(rows.map((r) => r.c));
  if (have.has("color")) return; // 有了，静默通过

  // 排在 category 之后，让「课程本身属性」聚在一起
  const after = have.has("category") ? " AFTER `category`" : "";
  await conn.query(
    "ALTER TABLE `courses` ADD COLUMN `color` VARCHAR(16) NULL " +
      "COMMENT 'blue/green/purple/orange；NULL=自动'" +
      after,
  );
  ok("courses 补列：color");
}

/**
 * 补 courses.suspended —— 「本学期停课」标记。
 *
 * 与 ensureCourseColorColumn 同一套路：老库走 ALTER，全新库由 schema.sql 建表时
 * 带上。默认 0（未停课），已有课程不需要回填 —— 只有用户主动点「本学期不再上」
 * 才会写 1。
 */
async function ensureCourseSuspendedColumn(conn) {
  const [[{ n: hasTable }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'`,
  );
  if (!hasTable) return; // 全新库：schema.sql 已经带着这列建好了

  const [rows] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'courses'`,
  );
  const have = new Set(rows.map((r) => r.c));
  if (have.has("suspended")) return; // 有了，静默通过

  const after = have.has("color") ? " AFTER `color`" : "";
  await conn.query(
    "ALTER TABLE `courses` ADD COLUMN `suspended` TINYINT(1) NOT NULL DEFAULT 0 " +
      "COMMENT '1=本学期停课'" +
      after,
  );
  ok("courses 补列：suspended");
}

/**
 * 建「课程按天打卡」表 course_checks。
 *
 * 这是本仓库**第一个幂等建表**函数 —— 前面几个都是补列。理由与它们相同：线上库
 * 不能用 schema.sql 全量重建（DROP+CREATE 会清掉所有学生数据），而 MySQL 8.0
 * 没有 `CREATE TABLE IF NOT EXISTS` 的等价物能带完整定义做这件事吗？有的，但
 * schema.sql 那份定义才是权威，这里靠 information_schema 判断、只在缺表时补建，
 * 不会和它抢话语权。
 *
 * ⚠️ **表定义必须与 schema.sql 里的 course_checks 保持一致**。两份是同一个 DDL
 *    的副本（老库走这里、新库走 schema.sql），改一处记得改另一处。
 *
 * ⚠️ 调用点必须在 `if (!RESET_ONLY)` **之外**：`--reset` 路径不建表，但它的
 *    `seedUser` 里有 `DELETE FROM course_checks` —— 表不存在就直接 die。
 */
async function ensureCourseChecksTable(conn) {
  const [[{ n: hasTable }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'course_checks'`,
  );
  if (hasTable) return; // 有了，静默通过

  // 全新库（无参数路径）：schema.sql 已经带着这张表建好了，走到这里说明
  // 它没建出来 —— 那就是在 --keep / --reset 的老库上补建。
  await conn.query(`
    CREATE TABLE course_checks (
      user_id    BIGINT UNSIGNED NOT NULL,
      course_id  VARCHAR(32)     NOT NULL,
      check_date DATE            NOT NULL COMMENT '这一次课的实际日历日期',
      created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, course_id, check_date),
      KEY idx_course (course_id),
      CONSTRAINT fk_cc_user   FOREIGN KEY (user_id)   REFERENCES users (id)   ON DELETE CASCADE,
      CONSTRAINT fk_cc_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='课程按天打卡（确认上完）'
  `);
  ok("course_checks 表已创建");
}

/**
 * 幂等补建寝室值日四张表（P1：寝室群 / 成员 / 排班 / 签到）。
 *
 * 与 ensureCourseChecksTable 同一个套路：老库（--keep）走这里补建，全新库走
 * schema.sql。**表定义必须与 schema.sql 保持一致**。
 *
 * ⚠️ 按外键依赖顺序建：dorms → dorm_members → duty_schedules → duty_checkins。
 *    反过来的话 CREATE TABLE 会因为引用不存在的表直接报错。
 */
async function ensureDormTables(conn) {
  const [[{ n: hasDorms }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dorms'`,
  );
  if (hasDorms) return; // 有了，静默通过

  await conn.query(`
    CREATE TABLE dorms (
      id          VARCHAR(32)  NOT NULL,
      name        VARCHAR(50)  NOT NULL,
      invite_code CHAR(6)      NOT NULL COMMENT '6 位邀请码，去掉了 0/O/1/I 这类易混字符',
      owner_id    BIGINT UNSIGNED NOT NULL COMMENT '寝室长',
      created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_invite (invite_code),
      CONSTRAINT fk_dorm_owner FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='寝室群'
  `);

  await conn.query(`
    CREATE TABLE dorm_members (
      dorm_id    VARCHAR(32)     NOT NULL,
      user_id    BIGINT UNSIGNED NOT NULL,
      role       ENUM('owner','member') NOT NULL DEFAULT 'member',
      joined_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (dorm_id, user_id),
      KEY idx_dm_user (user_id),
      CONSTRAINT fk_dm_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
      CONSTRAINT fk_dm_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='寝室成员'
  `);

  await conn.query(`
    CREATE TABLE duty_schedules (
      id         VARCHAR(32)     NOT NULL,
      dorm_id    VARCHAR(32)     NOT NULL,
      weekday    TINYINT UNSIGNED NOT NULL COMMENT '1=周一 … 7=周日',
      user_id    BIGINT UNSIGNED NOT NULL,
      created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_duty (dorm_id, weekday, user_id),
      KEY idx_duty_week (dorm_id, weekday),
      CONSTRAINT fk_ds_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
      CONSTRAINT fk_ds_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
      CONSTRAINT ck_duty_weekday CHECK (weekday BETWEEN 1 AND 7)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='每周值日排班'
  `);

  await conn.query(`
    CREATE TABLE duty_checkins (
      id          VARCHAR(32)     NOT NULL,
      dorm_id     VARCHAR(32)     NOT NULL,
      user_id     BIGINT UNSIGNED NOT NULL,
      duty_date   DATE            NOT NULL,
      photos      LONGTEXT        NULL,
      status      ENUM('pending','approved','rejected') NOT NULL DEFAULT 'pending',
      star        TINYINT UNSIGNED NULL COMMENT '审核合格时的 1~5 星',
      comment     VARCHAR(500)    NULL COMMENT '不合格评语',
      reviewed_by BIGINT UNSIGNED NULL,
      reviewed_at DATETIME        NULL,
      makeup      TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '1=补签',
      created_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_duty_check (dorm_id, user_id, duty_date),
      KEY idx_dc_date (dorm_id, duty_date),
      CONSTRAINT fk_dc_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
      CONSTRAINT fk_dc_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='值日签到与审核'
  `);
  ok("寝室值日表已创建");
}

/**
 * 幂等补建值日 P2 的三张表：换值日 / 群聊 / 周报。
 *
 * 与 ensureDormTables 同一个套路，单独一个函数是因为 P1 的四张表已经上线，
 * 不能再走「dorms 不存在才建」那个开关。
 */
async function ensureDormP2Tables(conn) {
  const q = async (sql) => {
    const [[{ n }]] = await conn.query(sql);
    return n;
  };

  if (!(await q(`SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='duty_swaps'`))) {
    await conn.query(`
      CREATE TABLE duty_swaps (
        id           VARCHAR(32)     NOT NULL,
        dorm_id      VARCHAR(32)     NOT NULL,
        from_user    BIGINT UNSIGNED NOT NULL,
        to_user      BIGINT UNSIGNED NOT NULL,
        from_date    DATE            NOT NULL,
        to_date      DATE            NULL,
        kind         ENUM('cover','swap') NOT NULL DEFAULT 'cover',
        status       ENUM('pending','accepted','declined','cancelled') NOT NULL DEFAULT 'pending',
        created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
        responded_at DATETIME        NULL,
        PRIMARY KEY (id),
        KEY idx_swap_dorm (dorm_id, status),
        KEY idx_swap_to (to_user, status),
        CONSTRAINT fk_sw_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
        CONSTRAINT fk_sw_from FOREIGN KEY (from_user) REFERENCES users (id) ON DELETE CASCADE,
        CONSTRAINT fk_sw_to FOREIGN KEY (to_user) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='换值日申请'
    `);
  }

  if (!(await q(`SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='dorm_messages'`))) {
    await conn.query(`
      CREATE TABLE dorm_messages (
        id         VARCHAR(32)     NOT NULL,
        dorm_id    VARCHAR(32)     NOT NULL,
        user_id    BIGINT UNSIGNED NOT NULL,
        kind       ENUM('text','photo') NOT NULL DEFAULT 'text',
        body       MEDIUMTEXT      NOT NULL,
        created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_dmsg_dorm (dorm_id, created_at),
        CONSTRAINT fk_dmsg_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
        CONSTRAINT fk_dmsg_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='寝室群聊（临时，周报后清空）'
    `);
  }

  if (!(await q(`SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='duty_reports'`))) {
    await conn.query(`
      CREATE TABLE duty_reports (
        id          VARCHAR(32)  NOT NULL,
        dorm_id     VARCHAR(32)  NOT NULL,
        week_start  DATE         NOT NULL,
        content     JSON         NOT NULL,
        created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uk_report_week (dorm_id, week_start),
        CONSTRAINT fk_dr_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='值日周报'
    `);
  }
  ok("值日 P2 表已就绪");
}

/**
 * 幂等补建 messages 表（站内信）。
 *
 * 与 ensureCourseChecksTable 同一个套路：老库（--keep / --reset）走到这里补建，
 * 全新库走 schema.sql。**表定义必须与 schema.sql 里的 messages 保持一致**。
 *
 * ⚠️ 调用点必须在 `if (!RESET_ONLY)` **之外**，且必须在下面 `seedUser` 之前 ——
 *    seedUser 的 DELETE 块里有 `DELETE FROM messages`，表不存在就直接 die。
 */
async function ensureMessagesTable(conn) {
  const [[{ n: hasTable }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages'`,
  );
  if (hasTable) return; // 有了，静默通过

  await conn.query(`
    CREATE TABLE messages (
      id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      user_id      BIGINT UNSIGNED NOT NULL,
      batch_id     VARCHAR(32)     NOT NULL COMMENT '一次发送共用一个批次号，后台按它聚合展示 / 撤回',
      kind         VARCHAR(16)     NOT NULL DEFAULT 'notice' COMMENT 'notice=管理员发送 / update=版本更新',
      title        VARCHAR(120)    NOT NULL,
      body         TEXT            NOT NULL,
      dedupe_key   VARCHAR(64)     NULL COMMENT '版本更新去重用（如 update:1.6）；其它消息为 NULL',
      created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
      to_new_users TINYINT(1)      NOT NULL DEFAULT 0 COMMENT '1 = 也投递给今后新注册的用户（管理员发信时选）；0 = 只发给发送时在用的账号',
      sender_id    BIGINT UNSIGNED NULL COMMENT '发送者；NULL = 系统 / 发版脚本广播',
      read_at      DATETIME        NULL COMMENT 'NULL = 未读',
      PRIMARY KEY (id),
      KEY idx_user (user_id, id),
      UNIQUE KEY uk_dedupe (dedupe_key, user_id),
      CONSTRAINT fk_msg_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='站内信'
  `);
  ok("messages 表已创建");
}

/**
 * 给已存在的 messages 表补列（老库走 ALTER，全新库由 schema.sql 带过去）。
 *
 * 与上面的 ensureMessagesTable 分工明确：那个只在**没表**时干活，这个只在
 * **有表但缺列**时干活。照着 ensureWeekRangeColumns 的套路写。
 *
 * `to_new_users` 是「含新注册用户」的投递标记（见 api/admin.cjs 的 messageSend
 * 与 api/auth.cjs 的 register）。新代码的 INSERT 已经带了这列，老库没补上就是
 * Unknown column → 管理员发信、新用户注册**全 500**。
 *
 * `sender_id` 是**班级管理员只看得到自己发的那批**的依据（后台消息列表按它过滤，
 * 见 api/admin.cjs 的 messageList / messageRemove）。同样：缺了它，发信就 500。
 */
const MESSAGE_COLUMNS = [
  [
    "to_new_users",
    "TINYINT(1) NOT NULL DEFAULT 0 COMMENT '1 = 也投递给今后新注册的用户（管理员发信时选）；0 = 只发给发送时在用的账号'",
  ],
  ["sender_id", "BIGINT UNSIGNED NULL COMMENT '发送者；NULL = 系统 / 发版脚本广播'"],
];

async function ensureMessageColumns(conn) {
  const [[{ n: hasTable }]] = await conn.query(
    `SELECT COUNT(*) AS n FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages'`,
  );
  if (!hasTable) return; // 没表：schema.sql / ensureMessagesTable 会带着新列一起建

  const [rows] = await conn.query(
    `SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages'`,
  );
  const have = new Set(rows.map((r) => r.c));

  // 逐列判断，**不要**写成「查 to_new_users 缺不缺，缺就加完 return」——
  // 老库可能已经有 to_new_users 而缺 sender_id，那样新代码的 INSERT（带 sender_id）
  // 就是 Unknown column → 管理员发信、新用户注册全 500。
  const added = [];
  let after = "created_at";
  for (const [name, ddl] of MESSAGE_COLUMNS) {
    if (have.has(name)) {
      after = name;
      continue;
    }
    await conn.query(`ALTER TABLE messages ADD COLUMN \`${name}\` ${ddl} AFTER \`${after}\``);
    added.push(name);
    after = name;
  }
  if (added.length) ok(`messages 补列：${added.join(" / ")}`);
}

async function main() {
  info(`连接数据库 ${DB.user}@${DB.host}:${DB.port}/${DB.database} ...`);
  const conn = await pool.getConnection();
  try {
    await conn.ping();
    ok("数据库连接正常");
  } catch (e) {
    die(`连不上数据库：${e.message}`);
  }

  if (!RESET_ONLY) {
    const sqlPath = path.join(HERE, "schema.sql");
    if (!fs.existsSync(sqlPath)) die(`找不到 ${sqlPath}`);

    if (KEEP) {
      info("--keep：跳过建表，只补坐标列与演示数据（不动任何用户数据）");
    } else {
      info("执行 schema.sql（会先 DROP 掉同名表）...");
      await conn.query(fs.readFileSync(sqlPath, "utf8"));
      ok("建表完成");
    }
  }

  // ⚠️ 补列**刻意放在 `if (!RESET_ONLY)` 之外** —— 三条路径（无参数 / --keep /
  //    --reset）都要经过。库里没 is_active 而新代码已在跑，requireUser 那条 SQL
  //    会 Unknown column → 每个鉴权请求 500，也就是**全站瘫痪**。
  //    代价只是两条 information_schema 查询，换掉这个风险很划算。
  await ensureAdminSchema(conn);

  // 班级 / 学院 / 学号：建 classes 表 + role 扩出 classadmin + users 补三列。
  // ⚠️ 必须排在 ensureAdminSchema **之后** —— 那条 MODIFY 的 ENUM 四值里已含 admin，
  //    先跑它才不会把 admin 这个值从枚举里抹掉。
  await ensureClassSchema(conn);

  // 学院 / 专业：两表补 major + classes 唯一键扩成四元组。
  // ⚠️ 必须在 ensureClassSchema 之后（users.college 是它补的）。
  await ensureMajorSchema(conn);

  // 全校班级建档：41 专业 × 25/26 级 × 30 班 = 2460 行，**一次性**播种。
  // --reset 只是重置演示账号的数据，不碰班级建档。
  if (!RESET_ONLY) {
    const seeded = await seed.seedClasses(conn);
    if (seeded.inserted) {
      ok(`班级建档：新增 ${seeded.inserted} 个（41 专业 × 25/26 级 × 30 班）`);
    } else {
      info("班级建档：已播种过，跳过（管理员删掉的班不会被重新灌回来）");
    }
  }

  // 同理放在这里：新代码的 INSERT 里已经带了 week_ranges，
  // 库里没这列就是 Unknown column → 加课 / 建导入任务 / 提交导入全 500。
  await ensureWeekRangeColumns(conn);

  // 同理：新代码的 create / patch 都会写 color 列，库里没有就是 Unknown column
  await ensureCourseColorColumn(conn);

  // 同理：patch 写 suspended、list / get 读它，库里没有就是 Unknown column
  await ensureCourseSuspendedColumn(conn);

  // 同理：新代码的 list / get 都 SELECT 这张表、check-in 往它 INSERT，
  // 库里没有就是 `Table 'course_checks' doesn't exist` → 每个鉴权请求 500。
  // ⚠️ 必须在下面 seedUser 之前 —— 它的 DELETE 块里有 `DELETE FROM course_checks`。
  await ensureCourseChecksTable(conn);

  // 同理：学生端的消息列表 / 未读计数、后台的发送 / 撤回都要读写这张表，
  // 库里没有就是 `Table 'messages' doesn't exist` → 消息接口全 500。
  // ⚠️ 必须在下面 seedUser 之前 —— 它的 DELETE 块里有 `DELETE FROM messages`。
  await ensureMessagesTable(conn);

  // 寝室值日四张表：dorms / dorm_members / duty_schedules / duty_checkins。
  // 老库（--keep）在这里补建；接口一旦上线缺表就是 500。
  await ensureDormTables(conn);
  await ensureDormP2Tables(conn);

  // 同理：新代码发信时 INSERT 带了 to_new_users，注册补发也要 SELECT 它，
  // 老库没这列就是 Unknown column → 管理员发信 / 新用户注册全 500。
  // 与上面那条同样必须在 seedUser 之前（seedUser 会往 messages 里灌欢迎信）。
  await ensureMessageColumns(conn);

  // 路线模板是全局的（user_id 为 NULL），所有人共用，单独灌。
  // 灌之前先保证坐标列存在 —— 老库是 ALTER 加上去的，不是重建的。
  if (!RESET_ONLY) {
    await ensureCoordColumns(conn);
    await seed.seedGlobal(conn);
    const [[{ n, m, c }]] = await conn.query(
      `SELECT (SELECT COUNT(*) FROM routes) AS n,
              (SELECT COUNT(*) FROM route_checkpoints) AS m,
              (SELECT COUNT(*) FROM route_checkpoints WHERE lat IS NOT NULL) AS c`,
    );
    ok(`路线模板：${n} 条路线 / ${m} 个点位，其中 ${c} 个带真实坐标`);
    if (c < m) warn(`有 ${m - c} 个点位没有坐标，前端会隐藏它们的导航入口`);
  }

  // 演示账号
  const [[existing]] = await conn.query("SELECT id FROM users WHERE username = ?", [DEMO.username]);
  let userId;

  if (existing) {
    userId = existing.id;

    // 昵称跟着 DEMO.displayName 走，**--keep 模式下也同步** —— 这是「--keep 不动演示
    // 数据」的唯一例外。理由：显示名是个标签，不是用户数据，改它不丢任何东西；而它
    // 只在上面的 DEMO 里定义一次，不让它跟着收敛的话线上那条旧昵称就再也改不掉了
    //（管理后台没有改昵称的接口，见 src/api/admin.cjs）。
    const [[cur]] = await conn.query("SELECT display_name FROM users WHERE id = ?", [userId]);
    if (cur && cur.display_name !== DEMO.displayName) {
      await conn.query("UPDATE users SET display_name = ? WHERE id = ?", [DEMO.displayName, userId]);
      info(`演示账号昵称：${cur.display_name} → ${DEMO.displayName}`);
    }

    if (RESET_ONLY || !KEEP) {
      info(`演示账号 ${DEMO.username} 已存在，重置其数据 ...`);
      await conn.beginTransaction();
      try {
        await seed.seedUser(conn, userId);
        await conn.commit();
      } catch (e) {
        await conn.rollback();
        die(`灌种子失败：${e.message}`);
      }
      ok("演示数据已重置");
    } else {
      warn(`演示账号 ${DEMO.username} 已存在，--keep 模式下不改动它的数据（昵称同步除外）`);
    }
  } else {
    info(`创建演示账号 ${DEMO.username} ...`);
    const hash = await auth.hashPassword(DEMO.password);
    const [r] = await conn.query(
      "INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, 'student')",
      [DEMO.username, DEMO.displayName, hash],
    );
    userId = r.insertId;

    await conn.beginTransaction();
    try {
      await seed.seedUser(conn, userId);
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      die(`灌种子失败：${e.message}`);
    }
    ok("演示账号与演示数据已就绪");
  }

  // ── 管理后台账号 ────────────────────────────────────────────
  //
  // ⚠️ 只建号，**不灌任何演示数据** —— 管理员不该有自己的课表 / 影集 / 善举。
  //    seedUser 一次都不能对它调（管理员那张空课表没有意义，还会污染统计）。
  //
  // ⚠️ 口令没配时**跳过而不是报错**：站点没有管理员也能正常跑学生端，
  //    不该因为少一个环境变量就让整个建库失败（--keep 会被部署脚本自动执行）。
  if (!ADMIN.password) {
    warn("没配 ADMIN_PASSWORD（环境变量或 .env），跳过管理员账号 —— 后台将无法登录");
  } else if (RESET_ADMIN) {
    const done = await seed.resetAdminPassword(conn, ADMIN);
    if (done) ok(`管理员 ${ADMIN.username} 口令已重置，该账号的全部登录会话已作废`);
    else warn(`库里没有 ${ADMIN.username}，没有可重置的账号。先跑一次 --keep 建号`);
  } else {
    // 幂等：已存在就只扶正 role / is_active，**绝不覆盖口令** ——
    // 否则管理员自己改过的密码会被下一次部署悄悄打回原值，且没有任何征兆。
    const r = await seed.ensureAdminAccount(conn, ADMIN);
    if (r.created) ok(`管理员账号已创建：${ADMIN.username}（口令不打印）`);
    else if (r.fixed) ok(`管理员 ${ADMIN.username} 已扶正为 admin / 启用态（口令未改动）`);
    else ok(`管理员账号 ${ADMIN.username} 已就绪（口令未改动）`);
  }

  // ── 汇总 ───────────────────────────────────────────────────
  console.log("");
  const [[counts]] = await conn.query(
    `SELECT
       (SELECT COUNT(*) FROM users)                      AS users,
       (SELECT COUNT(*) FROM courses  WHERE user_id = ?) AS courses,
       (SELECT COUNT(*) FROM photos   WHERE user_id = ?) AS photos,
       (SELECT COUNT(*) FROM deeds    WHERE user_id = ?) AS deeds,
       (SELECT COUNT(*) FROM user_checkpoint_checkins WHERE user_id = ?) AS checkins,
       (SELECT COUNT(*) FROM point_logs WHERE user_id = ?) AS logs,
       (SELECT COALESCE(SUM(value),0) FROM point_logs WHERE user_id = ?) AS points`,
    [userId, userId, userId, userId, userId, userId],
  );

  console.log("   表数量统计 ------------------------------------------");
  console.log(`   用户          ${counts.users}`);
  console.log(`   课程          ${counts.courses}`);
  console.log(`   打卡          ${counts.checkins}`);
  console.log(`   照片          ${counts.photos}`);
  console.log(`   好人好事      ${counts.deeds}`);
  console.log(`   积分明细      ${counts.logs}  条`);
  console.log(`   积分合计      ${counts.points}  分`);
  console.log("");
  console.log(`   演示账号      ${DEMO.username}（学生端）`);
  console.log(`   管理员        ${ADMIN.password ? ADMIN.username : "（未配置）"}`);
  console.log("   （口令一律不打印。管理员口令只认 ADMIN_PASSWORD，见本文件头注释）");
  console.log("");

  conn.release();
  await pool.end();
  ok("全部完成");
}

main().catch(async (e) => {
  console.error(`[FAIL] ${e.message}`);
  if (process.env.DEBUG) console.error(e);
  try {
    await pool.end();
  } catch {
    /* 收尾失败无所谓 */
  }
  process.exit(1);
});
