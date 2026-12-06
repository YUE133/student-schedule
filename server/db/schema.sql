-- =============================================================
--  清风润校园 · 数据库表结构
--  MySQL 8.0 / utf8mb4
--  执行方式：mysql -u qingfeng -p qingfeng < schema.sql
--            （或用 建库.mjs，它会连带建演示账号和灌种子数据）
-- =============================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ── 先按依赖倒序删，方便反复重建 ───────────────────────────
DROP TABLE IF EXISTS point_logs;
DROP TABLE IF EXISTS import_task_items;
DROP TABLE IF EXISTS import_tasks;
DROP TABLE IF EXISTS deeds;
DROP TABLE IF EXISTS photo_keywords;
DROP TABLE IF EXISTS photos;
DROP TABLE IF EXISTS user_checkpoint_checkins;
DROP TABLE IF EXISTS route_checkpoints;
DROP TABLE IF EXISTS routes;
DROP TABLE IF EXISTS course_checks;   -- 引用 courses 与 users，必须排在两者之前
DROP TABLE IF EXISTS courses;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS messages;        -- 引用 users，必须排在它之前
DROP TABLE IF EXISTS users;           -- 引用 classes，必须排在它之前
DROP TABLE IF EXISTS classes;

SET FOREIGN_KEY_CHECKS = 1;


-- =============================================================
--  一、班级与学院
-- =============================================================

-- 学院 / 专业**都不单独建表**：它们是班级的属性，完整目录是静态常量
-- （后端 src/catalog.cjs、前端 src/data/catalog.ts），下拉选项直接来自那里；
-- 数据库只存字符串快照。这样迁移面最小，断网 / 仅本机模式也能选学院和专业。
-- 历史数据里可能有目录之外的学院/专业（学校改名、手工填过），读取时原样保留。
--
-- ── 班级的标识：**级数 + 班号**，两级都是数字 ──────────────────
--
--   级数 25、班号 1  →  班级编号 `251`
--
-- 不存 `name` 字符串：班级名是由这两个数字**拼出来的**，存一份就多一个会和
-- 它俩对不上的副本（改了班号忘了改名字，全班就顶着旧编号）。
-- 拼接规则见 serialize 侧（api/classes.cjs 与 api/admin.cjs 的 codeOf）。
--
-- ⚠️ 唯一键是 **(college, major, grade_no, class_no) 四个字段**：
--    不同学院 / 不同专业都可以有「25 级 1 班」，只按年级+班号判重会误杀；
--    但也不能只看拼出来的 `251` —— 25 级 1 班与 2 级 51 班都是 251。
--    2026-10 之前旧键只有 (grade_no, class_no)，线上库靠 建库.mjs 的
--    ensureMajorSchema 重建，不 DROP 表。
--
-- 班级由**管理员在后台预建**，学生注册时从中选择（不能自建）——
-- 这是「班级管理员能管本班学生」这条权限的前提：范围判定需要 class_id
-- 是一个受控的、全班共用的值，学生各写各的字符串就没法按班分组了。
CREATE TABLE classes (
  id         VARCHAR(32)      NOT NULL,
  grade_no   TINYINT UNSIGNED NOT NULL              COMMENT '级数，1~100（如 25 = 25 级）',
  class_no   TINYINT UNSIGNED NOT NULL              COMMENT '班号，1~100',
  college    VARCHAR(100)     NOT NULL              COMMENT '所属学院',
  major      VARCHAR(100)     NOT NULL DEFAULT ''   COMMENT '所属专业；空 = 未设置（历史数据 / 继续教育学院）',
  sort_order INT              NOT NULL DEFAULT 0,
  created_at DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_class (college, major, grade_no, class_no),
  KEY idx_college (college)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='班级（学院+专业+级数+班号，后台预建，学生选择）';


-- =============================================================
--  二、用户与会话
-- =============================================================

-- 前端原本把用户名硬编码成 '岳振南'，没有 User 实体。
-- 多人场景必须新建这张表。
CREATE TABLE users (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  username      VARCHAR(64)     NOT NULL              COMMENT '登录名，用学号',
  display_name  VARCHAR(64)     NOT NULL              COMMENT '显示名，如「岳振南」',
  password_hash VARCHAR(255)    NOT NULL              COMMENT 'scrypt 格式，见 auth.cjs',
  -- ⚠️ 加新的角色只能**追加在末尾**。ENUM 的值是按顺序号存进行里的，
  --    一旦重排，所有已有用户的角色会集体错位（线上库靠 建库.mjs --keep 的
  --    ALTER ... MODIFY COLUMN 补，追加在末尾才能走 MySQL 8 的 INSTANT，不重建表）。
  --    classadmin = 班级管理员：能看本班学生、发本班通知，能重置本班学生的
  --    课表与密码，**不能**停用/删除/设角色（那些仍然只有 admin 能做）。
  role          ENUM('student','teacher','admin','classadmin') NOT NULL DEFAULT 'student',
  is_active     TINYINT(1)      NOT NULL DEFAULT 1     COMMENT '0 = 已停用：登录与验会话都会被拒，见 auth.cjs',
  -- ── 班级 / 学院 / 学号 ──
  --
  -- ⚠️ class_id 是**权限范围**的依据（班管按 `u.class_id = 班管自己的 class_id`
  --    圈定本班），不能是学生自填的字符串 —— 所以它是指向 classes 的外键。
  --    ON DELETE SET NULL：班级被后台删掉时学生不该跟着消失，只是变成「未选班级」。
  class_id      VARCHAR(32)     NULL                  COMMENT '所属班级；NULL = 未选（仍可看课表，但班管管不到）',
  -- ⚠️ 学号可空且**唯一索引允许多个 NULL** —— 绝大多数学生第一次进来都没填。
  --    千万别改成 NOT NULL DEFAULT ''，那样第二个没填学号的人就插不进来了。
  student_no    VARCHAR(32)     NULL                  COMMENT '学号；NULL = 未填',
  college       VARCHAR(100)    NOT NULL DEFAULT ''   COMMENT '学院：选了班级就由班级带出来，也可自填',
  major         VARCHAR(100)    NOT NULL DEFAULT ''   COMMENT '专业：选了班级就由班级带出来，也可自填',
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_username (username),
  UNIQUE KEY uk_student_no (student_no),
  KEY idx_class (class_id),
  CONSTRAINT fk_users_class FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户';


-- 用数据库存会话（而不是 JWT），好处是能「立即踢下线」、能看登录设备。
CREATE TABLE sessions (
  token      CHAR(64)        NOT NULL              COMMENT '32 字节随机数的 hex',
  user_id    BIGINT UNSIGNED NOT NULL,
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME        NOT NULL,
  PRIMARY KEY (token),
  KEY idx_user (user_id),
  KEY idx_expires (expires_at),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='登录会话';


-- =============================================================
--  二、路线模板与点位（拆掉了原来的内嵌数组）
-- =============================================================

CREATE TABLE routes (
  id          VARCHAR(32)   NOT NULL,
  user_id     BIGINT UNSIGNED NULL                  COMMENT 'NULL = 全局模板，所有人可见',
  title       VARCHAR(200)  NOT NULL,
  descr       TEXT          NOT NULL                COMMENT 'desc 是 MySQL 保留词，改名',
  origin      VARCHAR(200)  NOT NULL                COMMENT '起点',
  destination VARCHAR(200)  NOT NULL                COMMENT '终点',
  distance_km DECIMAL(6,1)  NOT NULL                COMMENT '公里，带一位小数',
  is_template TINYINT(1)    NOT NULL DEFAULT 1,
  sort_order  INT           NOT NULL DEFAULT 0,
  created_at  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_user (user_id),
  CONSTRAINT fk_routes_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='实践路线';


-- 原来 Checkpoint 内嵌在 Route.checkpoints[] 里，这里拆成独立表。
-- 注意：这张表只存「模板」，不含任何用户进度。
CREATE TABLE route_checkpoints (
  id                VARCHAR(32)   NOT NULL,
  route_id          VARCHAR(32)   NOT NULL,
  name              VARCHAR(200)  NOT NULL,
  order_no          TINYINT UNSIGNED NOT NULL       COMMENT '路线内顺序，1 起',
  x                 DECIMAL(6,4)  NOT NULL          COMMENT '示意地图相对坐标 0~1',
  y                 DECIMAL(6,4)  NOT NULL,
  -- 真实经纬度，坐标系固定为 WGS-84（国际标准真值）。
  -- 高德要 GCJ-02、百度要 BD-09，由前端 utils/geo.ts 现场换算 ——
  -- 后端只管存真值，不认任何地图厂商。
  -- 可空：线上是给已存在的行 ALTER 加列，那些行必然是 NULL。
  -- 给坐标一个 DEFAULT 是错的 —— 宁可 NULL 让前端隐藏按钮，也绝不渲染一个会跳到错误地点的按钮。
  lat               DECIMAL(9,6)  NULL              COMMENT '真实纬度 WGS-84；NULL = 未采集',
  lng               DECIMAL(9,6)  NULL              COMMENT '真实经度 WGS-84；NULL = 未采集',
  coord_source      ENUM('osm','estimated','manual') NOT NULL DEFAULT 'estimated'
                                                    COMMENT '坐标来源：osm 查证 / estimated 推定 / manual 现场校准',
  coord_note        VARCHAR(200)  NULL              COMMENT '坐标说明，UI 上给用户看的提示',
  quiz_question     TEXT          NOT NULL,
  quiz_options      JSON          NOT NULL          COMMENT '4 个选项的字符串数组',
  quiz_answer_index TINYINT UNSIGNED NOT NULL       COMMENT '正确项下标，0 起',
  PRIMARY KEY (id),
  UNIQUE KEY uk_route_order (route_id, order_no),
  CONSTRAINT fk_cp_route FOREIGN KEY (route_id) REFERENCES routes (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='路线点位（模板，无用户态）';


-- 原来 checkedIn / checkedAt 混在 Checkpoint 里，多人场景必须外移到这张表。
-- 有记录 = 已打卡；整条路线完成 = 该路线下点位数 == 本表该用户记录数。
CREATE TABLE user_checkpoint_checkins (
  user_id       BIGINT UNSIGNED NOT NULL,
  checkpoint_id VARCHAR(32)     NOT NULL,
  checked_at    DATETIME        NOT NULL,
  PRIMARY KEY (user_id, checkpoint_id),
  KEY idx_cp (checkpoint_id),
  CONSTRAINT fk_ci_user FOREIGN KEY (user_id)       REFERENCES users (id)              ON DELETE CASCADE,
  CONSTRAINT fk_ci_cp   FOREIGN KEY (checkpoint_id) REFERENCES route_checkpoints (id)  ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='用户打卡记录';


-- =============================================================
--  三、课程（含多态的 schedule）
-- =============================================================

-- 决策：schedule 用「判别列 + 可空列」放在同一张表，而不是拆两张子表。
-- 理由：这个规模下两张子表的 JOIN 成本大于收益，而且查询「某周全部课程」时
--       单表一次扫描完，不需要 UNION。用 CHECK 约束保证字段组合合法。
CREATE TABLE courses (
  id            VARCHAR(32)   NOT NULL,
  user_id       BIGINT UNSIGNED NOT NULL,
  title         VARCHAR(200)  NOT NULL,
  teacher       VARCHAR(100)  NOT NULL,
  place         VARCHAR(200)  NOT NULL,
  category      ENUM('理论','案例','实践','微党课','专业课') NOT NULL,
  -- 课表色块配色。NULL = 还没手选，前端按课程名自动分配（老数据 / 导入课程）
  color         VARCHAR(16)   NULL COMMENT 'blue/green/purple/orange；NULL=自动',
  -- 「本学期不再上」= 停课：课程数据保留、仍出现在课表里（灰色），
  -- 但不参与提醒、不能打卡，详情页可一键恢复。与删除区分开。
  suspended     TINYINT(1)    NOT NULL DEFAULT 0 COMMENT '1=本学期停课',
  source        ENUM('manual','imported') NOT NULL DEFAULT 'manual',

  -- ── 多态判别列 ──
  schedule_kind ENUM('once','weekly') NOT NULL,

  -- ── 仅 once 用 ──
  start_at      DATETIME      NULL,
  end_at        DATETIME      NULL,

  -- ── 仅 weekly 用 ──
  weekday       TINYINT UNSIGNED NULL COMMENT '1=周一 … 7=周日',
  start_period  TINYINT UNSIGNED NULL COMMENT '起始节次 1~12',
  end_period    TINYINT UNSIGNED NULL,
  start_week    TINYINT UNSIGNED NULL COMMENT '周次外框的起（所有段的 min），相对学期起始周',
  end_week      TINYINT UNSIGNED NULL COMMENT '周次外框的止（所有段的 max）',
  week_type     ENUM('all','odd','even') NULL COMMENT '每周 / 单周 / 双周（在各段之内生效）',
  -- 不连续的周次（`1-8,10` = 第 1~8 周 + 第 10 周，跳过第 9 周）。
  -- NULL = 周次连续，直接用 start_week~end_week 这个外框。老数据全是 NULL，不用回填。
  -- ⚠️ 刻意**不加 CHECK 约束**：格式校验放 src/schedule.cjs 里做（能给人话错误信息），
  --    用正则在 DB 层拦太脆，而且加 CONSTRAINT 的迁移比加列重得多。
  week_ranges   VARCHAR(128)    NULL COMMENT '多段周次，如 1-8,10；NULL=按 start_week~end_week 连续',

  note          TEXT          NULL COMMENT '学习笔记',
  done          TINYINT(1)    NULL COMMENT '仅 once 用；weekly 恒为 NULL',
  route_id      VARCHAR(32)   NULL COMMENT '关联的实践路线',
  created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (id),
  KEY idx_user_week (user_id, start_week, end_week),
  KEY idx_route (route_id),
  CONSTRAINT fk_courses_user  FOREIGN KEY (user_id)  REFERENCES users (id)  ON DELETE CASCADE,
  CONSTRAINT fk_courses_route FOREIGN KEY (route_id) REFERENCES routes (id) ON DELETE SET NULL,

  -- 两种形态的字段组合必须自洽，防止写入半截数据
  CONSTRAINT ck_schedule_shape CHECK (
    (schedule_kind = 'once'
       AND start_at IS NOT NULL AND end_at IS NOT NULL
       AND weekday      IS NULL AND start_period IS NULL AND end_period IS NULL
       AND start_week   IS NULL AND end_week     IS NULL AND week_type    IS NULL)
    OR
    (schedule_kind = 'weekly'
       AND start_at IS NULL AND end_at IS NULL
       AND weekday      IS NOT NULL AND start_period IS NOT NULL AND end_period IS NOT NULL
       AND start_week   IS NOT NULL AND end_week     IS NOT NULL AND week_type    IS NOT NULL)
  ),
  CONSTRAINT ck_weekday  CHECK (weekday      IS NULL OR (weekday      BETWEEN 1 AND 7)),
  CONSTRAINT ck_periods  CHECK (start_period IS NULL OR (start_period BETWEEN 1 AND 12 AND end_period BETWEEN start_period AND 12)),
  CONSTRAINT ck_weeks    CHECK (start_week   IS NULL OR (start_week   BETWEEN 1 AND 30  AND end_week   BETWEEN start_week AND 30))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='课程';


-- 周期性课程「这节课我上完了」的手工确认，一次课一行。
--
-- 为什么记**真实日历日期**而不是 (周次, 星期几)：调休那天（第 7 周周三的课挪到
-- 10-10 周六补）打卡记的自然就是 10-10。`deeds.deed_date` 是同一先例。
--
-- 为什么另起一张表而不是复用 courses.done：done 是**整门课**的状态，且只有 once
-- 用（见上面 courses.done 的注释）。「同一门课这周上了、下周还没上」按门存表达不了。
--
-- 幂等靠复合主键 + INSERT IGNORE（照 user_checkpoint_checkins 的写法，见
-- src/api/trails.cjs）。主键最左前缀已覆盖 `WHERE user_id = ?`，所以不再加
-- idx_user_date（冗余）；idx_course 是 InnoDB 外键用的（course_id 不是最左前缀）。
--
-- ⚠️ course_id 必须是 ON DELETE CASCADE —— 漏了的话「从课表移除」在有打卡行的
--    课程上会直接报外键错。
-- ⚠️ 这份 DDL 与 db/建库.mjs 的 ensureCourseChecksTable() 是**同一张表的两个副本**
--    （老库走 ALTER 路径，不能整段执行带 DROP 的 schema.sql）。改一处记得改另一处。
CREATE TABLE course_checks (
  user_id    BIGINT UNSIGNED NOT NULL,
  course_id  VARCHAR(32)     NOT NULL,
  check_date DATE            NOT NULL COMMENT '这一次课的实际日历日期',
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, course_id, check_date),
  KEY idx_course (course_id),
  CONSTRAINT fk_cc_user   FOREIGN KEY (user_id)   REFERENCES users (id)   ON DELETE CASCADE,
  CONSTRAINT fk_cc_course FOREIGN KEY (course_id) REFERENCES courses (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='课程按天打卡（确认上完）';


-- =============================================================
--  四、影集
-- =============================================================

-- 注意 data_url 存的是完整 base64 图片（最长边 1920、JPEG 0.85，约 300KB/张）。
-- 用 LONGTEXT 只是让数据先跑通，生产环境应改为对象存储（OSS）存 URL。
-- MySQL 的 max_allowed_packet 默认 64MB，够用。
CREATE TABLE photos (
  id            VARCHAR(32)   NOT NULL,
  user_id       BIGINT UNSIGNED NOT NULL,
  data_url      LONGTEXT      NOT NULL COMMENT 'base64 图片本体，后续应换对象存储',
  caption       VARCHAR(500)  NOT NULL,
  route_id      VARCHAR(32)   NULL,
  route_title   VARCHAR(200)  NULL COMMENT '冗余快照：路线改名后老照片仍显示当时的名字',
  checkpoint_id VARCHAR(32)   NULL,
  taken_at      DATETIME      NOT NULL,
  place_name    VARCHAR(200)  NOT NULL,
  watermarked   TINYINT(1)    NOT NULL DEFAULT 0,
  created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_user_time (user_id, taken_at DESC),
  KEY idx_checkpoint (checkpoint_id),
  CONSTRAINT fk_photos_user FOREIGN KEY (user_id)       REFERENCES users (id)             ON DELETE CASCADE,
  CONSTRAINT fk_photos_route FOREIGN KEY (route_id)     REFERENCES routes (id)            ON DELETE SET NULL,
  CONSTRAINT fk_photos_cp    FOREIGN KEY (checkpoint_id) REFERENCES route_checkpoints (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='影集照片';


-- keywords 是自由标签（前端限制最多 6 个），拆子表便于「按标签检索」
CREATE TABLE photo_keywords (
  photo_id   VARCHAR(32)  NOT NULL,
  keyword    VARCHAR(50)  NOT NULL,
  sort_order TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (photo_id, keyword),
  KEY idx_keyword (keyword),
  CONSTRAINT fk_kw_photo FOREIGN KEY (photo_id) REFERENCES photos (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='照片标签';


-- =============================================================
--  五、好人好事
-- =============================================================

-- 注意区分 award_points 和结算状态：
--   前端原本的 points 字段是「通过后可得的分」，待审核时就已经写好了，
--   但那时并没有计入总分。这里用 status + reviewed_at 表达得更清楚。
CREATE TABLE deeds (
  id                   VARCHAR(32)   NOT NULL,
  user_id              BIGINT UNSIGNED NOT NULL,
  deed_date            DATE          NOT NULL COMMENT 'date 是保留词，加前缀',
  place                VARCHAR(200)  NOT NULL,
  type                 ENUM('助人为乐','拾金不昧','志愿服务','廉洁自律','其他') NOT NULL,
  description          TEXT          NOT NULL,
  related_course_id    VARCHAR(32)   NULL,
  related_course_title VARCHAR(200)  NULL COMMENT '冗余快照',
  related_route_id     VARCHAR(32)   NULL,
  related_route_title  VARCHAR(200)  NULL COMMENT '冗余快照',
  witness              VARCHAR(100)  NULL,
  photo_id             VARCHAR(32)   NULL,
  award_points         INT           NOT NULL DEFAULT 20 COMMENT '审核通过后可得的分',
  status               ENUM('待审核','已通过','未通过') NOT NULL DEFAULT '待审核',
  reviewed_at          DATETIME      NULL,
  reviewed_by          BIGINT UNSIGNED NULL COMMENT '审核人（教师）',
  created_at           DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_user_status (user_id, status),
  CONSTRAINT fk_deeds_user   FOREIGN KEY (user_id)   REFERENCES users (id)    ON DELETE CASCADE,
  CONSTRAINT fk_deeds_course FOREIGN KEY (related_course_id) REFERENCES courses (id) ON DELETE SET NULL,
  CONSTRAINT fk_deeds_route  FOREIGN KEY (related_route_id)  REFERENCES routes (id)  ON DELETE SET NULL,
  CONSTRAINT fk_deeds_photo  FOREIGN KEY (photo_id)  REFERENCES photos (id)   ON DELETE SET NULL,
  CONSTRAINT fk_deeds_reviewer FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='好人好事记录';


-- =============================================================
--  六、积分明细（本表是总分的唯一真相来源）
-- =============================================================

-- 关键改造：前端原来的 PointLog.source 存的是「打卡 · 清风广场」这种拼接文案，
-- 且靠字符串匹配来防重复计分（很脆）。这里补两列：
--   kind    —— 计分来源枚举，可统计可筛
--   ref_key —— 幂等键（课程 id / 点位 id / 善举 id），配合唯一索引
-- 于是「同一门课不能重复加两次分」由数据库约束保证，而不是靠文本比对。
CREATE TABLE point_logs (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  kind       ENUM('course','note','checkin','quiz','photo','deed','route') NOT NULL,
  label      VARCHAR(200)    NOT NULL COMMENT '展示用文案，如「完成课程 · 高等数学（上）」',
  ref_key    VARCHAR(64)     NOT NULL COMMENT '幂等键，无关联对象时用固定串',
  value      INT             NOT NULL COMMENT '本条的分数，可为负（撤销时）',
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_idempotent (user_id, kind, ref_key),
  KEY idx_user_time (user_id, created_at DESC),
  CONSTRAINT fk_logs_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='积分明细';

-- 用户总分不落库，一律 SUM(point_logs.value) 现算 —— 避免两处数据不一致。
-- 等级阈值（清风新芽 0-299 / 廉洁青苗 300-799 / 清廉先锋 800+）是业务常量，
-- 写在代码里（与前端 utils/points.ts 保持一致），不入库。


-- =============================================================
--  七、课程表导入任务
-- =============================================================

CREATE TABLE import_tasks (
  id         VARCHAR(32)   NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  image_name VARCHAR(255)  NOT NULL,
  status     ENUM('待识别','识别中','待确认','已导入','失败') NOT NULL DEFAULT '待识别',
  created_at DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_user_time (user_id, created_at DESC),
  CONSTRAINT fk_tasks_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='课表导入任务';


-- 识别出来的待确认条目。原来内嵌在 ImportTask.items[] 里。
CREATE TABLE import_task_items (
  task_id       VARCHAR(32)      NOT NULL,
  temp_id       VARCHAR(32)      NOT NULL COMMENT '任务内唯一，如 t-01',
  title         VARCHAR(200)     NOT NULL,
  teacher       VARCHAR(100)     NOT NULL,
  place         VARCHAR(200)     NOT NULL,
  weekday       TINYINT UNSIGNED NOT NULL,
  start_period  TINYINT UNSIGNED NOT NULL,
  end_period    TINYINT UNSIGNED NOT NULL,
  start_week    TINYINT UNSIGNED NOT NULL COMMENT '周次外框的起',
  end_week      TINYINT UNSIGNED NOT NULL COMMENT '周次外框的止',
  week_type     ENUM('all','odd','even') NOT NULL,
  week_ranges   VARCHAR(128)     NULL COMMENT '多段周次，如 1-8,10；NULL=按 start_week~end_week 连续（同 courses.week_ranges）',
  confidence    DECIMAL(4,3)     NOT NULL COMMENT '识别置信度 0~1，低于 0.8 前端高亮',
  selected      TINYINT(1)       NOT NULL DEFAULT 1 COMMENT '是否勾选导入',
  conflict_with VARCHAR(32)      NULL COMMENT '撞车的已有课程 id',
  PRIMARY KEY (task_id, temp_id),
  CONSTRAINT fk_items_task FOREIGN KEY (task_id) REFERENCES import_tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_items_conflict FOREIGN KEY (conflict_with) REFERENCES courses (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='导入任务待确认条目';


-- =============================================================
--  六、站内信
-- =============================================================

-- **写扩散（fan-out）**：一次发送、每个收件人一行。群发给 N 个人就是 N 行。
--
-- 为什么不用「消息表 + 已读表」那种规范写法：这张表只有三种查询 ——
--   ① 某人有那些消息（`WHERE user_id = ?`）
--   ② 某人有几条未读（同上 + `read_at IS NULL`）
--   ③ 后台看某次发送的送达/已读数（按 batch_id 聚合）
-- 三张表要连接，一张表是最左前缀索引直接命中。用户量是校园级，行数不是问题。
--
-- `batch_id` 让「一次发送」在后台显示成一条（而不是收件人数量那么多条），
-- 也是撤回的单位：撤回就是 `DELETE ... WHERE batch_id = ?`。
--
-- ⚠️ `uk_dedupe (dedupe_key, user_id)` 是**版本更新广播的幂等键**。
--    广播脚本用 `INSERT IGNORE`，同一个版本重复跑不会重复发。
--    普通消息的 dedupe_key 是 NULL —— MySQL 的 UNIQUE 允许多个 NULL，
--    所以它们完全不受这个约束影响（别改成 NOT NULL + 空串，那样第二条就插不进去了）。
--
-- ⚠️ 这份 DDL 与 db/建库.mjs 的 ensureMessagesTable() 是**同一张表的两个副本**
--    （老库走 ALTER 路径，不能整段执行带 DROP 的 schema.sql）。改一处记得改另一处。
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
  -- 发送者。班级管理员只列得到 sender_id = 自己的那批（见 api/admin.cjs 的
  -- messageList）。NULL = 系统 / 发版脚本广播 —— 那种消息后台谁看都合理。
  -- 不加外键：发信人注销后这批通知不该跟着消失（收件人那边还有内容要看）。
  sender_id    BIGINT UNSIGNED NULL COMMENT '发送者；NULL = 系统 / 发版脚本广播',
  read_at      DATETIME        NULL COMMENT 'NULL = 未读',
  PRIMARY KEY (id),
  -- 最左前缀即 (user_id, id)，两条学生端查询（列表 / 未读计数）都走它
  KEY idx_user (user_id, id),
  UNIQUE KEY uk_dedupe (dedupe_key, user_id),
  CONSTRAINT fk_msg_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='站内信';


-- =============================================================
--  九、寝室值日（多用户协作，与个人数据分开）
-- =============================================================

CREATE TABLE dorms (
  id          VARCHAR(32)  NOT NULL,
  name        VARCHAR(50)  NOT NULL,
  invite_code CHAR(6)      NOT NULL COMMENT '6 位邀请码，去掉了 0/O/1/I 这类易混字符',
  owner_id    BIGINT UNSIGNED NOT NULL COMMENT '寝室长',
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_invite (invite_code),
  CONSTRAINT fk_dorm_owner FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='寝室群';

CREATE TABLE dorm_members (
  dorm_id    VARCHAR(32)     NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  role       ENUM('owner','member') NOT NULL DEFAULT 'member',
  joined_at  DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (dorm_id, user_id),
  KEY idx_dm_user (user_id),
  CONSTRAINT fk_dm_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
  CONSTRAINT fk_dm_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='寝室成员';

CREATE TABLE duty_schedules (
  id         VARCHAR(32)     NOT NULL,
  dorm_id    VARCHAR(32)     NOT NULL,
  weekday    TINYINT UNSIGNED NOT NULL COMMENT '1=周一 … 7=周日',
  user_id    BIGINT UNSIGNED NOT NULL,
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- 同一寝室同一星期同一个人只排一次；同一天多人值日是**多行**，不是一列多值
  UNIQUE KEY uk_duty (dorm_id, weekday, user_id),
  KEY idx_duty_week (dorm_id, weekday),
  CONSTRAINT fk_ds_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
  CONSTRAINT fk_ds_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT ck_duty_weekday CHECK (weekday BETWEEN 1 AND 7)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='每周值日排班';

CREATE TABLE duty_checkins (
  id          VARCHAR(32)     NOT NULL,
  dorm_id     VARCHAR(32)     NOT NULL,
  user_id     BIGINT UNSIGNED NOT NULL,
  duty_date   DATE            NOT NULL,
  -- 最多 3 张，存 JSON 数组（base64 dataURL）。周报生成后由定时任务清空，
  -- 记录本身保留 —— 周报还要靠它统计「谁值日、几星、合不合格」。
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
  -- 一人一天只有一条：被驳回后是覆盖，不是再插一条
  UNIQUE KEY uk_duty_check (dorm_id, user_id, duty_date),
  KEY idx_dc_date (dorm_id, duty_date),
  CONSTRAINT fk_dc_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
  CONSTRAINT fk_dc_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='值日签到与审核';

-- 换值日：代班（cover）或互换（swap）。每人每周只能发起 1 次，接受后只影响
-- 指定的那几天，不改每周排班表。寝室长只收知情通知，不参与审批。
CREATE TABLE duty_swaps (
  id           VARCHAR(32)     NOT NULL,
  dorm_id      VARCHAR(32)     NOT NULL,
  from_user    BIGINT UNSIGNED NOT NULL COMMENT '发起人（原值日生）',
  to_user      BIGINT UNSIGNED NOT NULL COMMENT '被申请人',
  from_date    DATE            NOT NULL COMMENT '发起人原本值日的那天',
  to_date      DATE            NULL COMMENT '互换时对方值日的那天；代班为 NULL',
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='换值日申请';

-- 寝室群聊。照片存 body（base64），每群最多 20 张，周报生成后清空。
CREATE TABLE dorm_messages (
  id         VARCHAR(32)     NOT NULL,
  dorm_id    VARCHAR(32)     NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  kind       ENUM('text','photo') NOT NULL DEFAULT 'text',
  body       MEDIUMTEXT      NOT NULL COMMENT '文字内容或照片 base64',
  created_at DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_dmsg_dorm (dorm_id, created_at),
  CONSTRAINT fk_dmsg_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE,
  CONSTRAINT fk_dmsg_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='寝室群聊（临时，周报后清空）';

-- 周报。每个寝室每周一条，生成后作为历史保留（照片另由清理任务处理）。
CREATE TABLE duty_reports (
  id          VARCHAR(32)  NOT NULL,
  dorm_id     VARCHAR(32)  NOT NULL,
  week_start  DATE         NOT NULL COMMENT '该周的周一',
  content     JSON         NOT NULL,
  created_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_report_week (dorm_id, week_start),
  CONSTRAINT fk_dr_dorm FOREIGN KEY (dorm_id) REFERENCES dorms (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci COMMENT='值日周报';
