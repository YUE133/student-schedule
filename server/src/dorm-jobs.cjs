/**
 * 值日模块的定时任务（P2）。
 *
 * 三件事，都按「整点触发 + 当天去重」做：
 *   · 每天 20:00 —— 给今天值日但还没签到的人发站内信
 *   · 周日 22:00 —— 为每个寝室生成当周周报，生成后清空该寝室群聊
 *   · 周日 23:00 —— 清空值日照片（记录保留，周报里只剩状态和评语）
 *
 * 为什么放在进程内的 setInterval，而不是 systemd timer：
 *   项目只有这一台服务器、单实例部署，setInterval 最省事；代价是服务重启会
 *   丢掉当前时间窗，所以启动 30 秒后先补跑一次。任务本身全部幂等（站内信靠
 *   dedupe_key、周报靠 UNIQUE(dorm_id, week_start)、清理是幂等 UPDATE/DELETE），
 *   补跑不会重复。
 *
 * ⚠️ 不要改成每 10 分钟无脑执行 —— 提醒/周报都要按「一天一次」去重，
 *    这里用 `lastKey` 记住本次进程内已经跑过的「日期+小时」，跨天自然重置。
 */
const db = require("./db.cjs");
const { buildWeeklyReport } = require("./api/dorm.cjs");

const TICK_MS = 10 * 60 * 1000;
let running = false;
let lastKey = "";

function pad(n) {
  return String(n).padStart(2, "0");
}
function fmt(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function weekStartOf(d) {
  const x = new Date(d);
  const day = x.getDay() || 7;
  x.setDate(x.getDate() - (day - 1));
  return fmt(x);
}

/** 今天值日但没有任何签到记录的人，发一条提醒（同一天同一个人只发一次） */
async function remind(now) {
  const date = fmt(now);
  const weekday = now.getDay() || 7;
  const rows = await db.many(
    `SELECT ds.dorm_id, ds.user_id
       FROM duty_schedules ds
      WHERE ds.weekday = ?
        AND NOT EXISTS (
          SELECT 1 FROM duty_checkins c
           WHERE c.dorm_id = ds.dorm_id AND c.user_id = ds.user_id AND c.duty_date = ?
        )`,
    [weekday, date],
  );
  for (const r of rows) {
    await db.run(
      `INSERT IGNORE INTO messages (user_id, batch_id, kind, title, body, dedupe_key)
       VALUES (?, 'dorm-remind', 'notice', ?, ?, ?)`,
      [
        r.user_id,
        "今天轮到你值日",
        `别忘了签到并上传照片（${date}），寝室长还要审核哦。`,
        `duty-remind-${date}`,
      ],
    );
  }
  return rows.length;
}

/** 周日：生成每个寝室的周报，然后清空群聊（用户口径：周报生成后清空） */
async function weekly(now) {
  const weekStart = weekStartOf(now);
  const dorms = await db.many("SELECT id FROM dorms");
  for (const d of dorms) {
    await buildWeeklyReport(d.id, weekStart);
    await db.run("DELETE FROM dorm_messages WHERE dorm_id = ?", [d.id]);
  }
  return dorms.length;
}

/** 周日 23 点：清空值日照片，记录保留（周报里只剩状态/星级/评语） */
async function cleanupPhotos() {
  const r = await db.run("UPDATE duty_checkins SET photos = NULL WHERE photos IS NOT NULL");
  return r.affectedRows || 0;
}

async function tick() {
  if (running) return;
  running = true;
  try {
    const now = new Date();
    const hour = now.getHours();
    const day = now.getDay(); // 0 = 周日
    const key = `${fmt(now)}-${hour}`;
    if (key === lastKey) return;

    if (hour === 20) await remind(now);
    if (day === 0 && hour === 22) await weekly(now);
    if (day === 0 && hour === 23) await cleanupPhotos();

    lastKey = key;
  } catch (e) {
    console.error("[dorm-jobs]", e && e.message);
  } finally {
    running = false;
  }
}

function startDormJobs() {
  // 启动 30 秒后补跑一次：覆盖服务重启错过的时间窗（任务全部幂等）
  setTimeout(() => void tick(), 30_000);
  setInterval(() => void tick(), TICK_MS);
  console.log("[dorm-jobs] 已启动：20:00 提醒 / 周日 22:00 周报 / 周日 23:00 清理照片");
}

module.exports = { startDormJobs };
