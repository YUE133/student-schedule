/**
 * 寝室值日（P1）。
 *
 * 这是全站**第一个多人协作模块**：数据不属于单个用户，而属于「寝室群」。
 * 所以每条查询都必须带 `dorm_id` + 「当前用户是不是这个寝室的成员」两道校验 ——
 * 只靠 id 猜是拦不住越权的（id 是 24 位随机串，但成员关系是另一回事）。
 *
 * 本文件只做 P1：寝室群 / 邀请 / 排班 / 签到 / 审核 / 重新提交。
 * 换值日、群聊、周报、提醒、看板、排行在后续阶段补，不塞进这里。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const { str, int, pick, bad, notFound, newId, HttpError } = require("../http.cjs");

const DORM_NAME_MAX = 50;
const COMMENT_MAX = 500;
const PHOTO_MAX = 3;
/** 单张 base64 字符串的长度上限。前端会压到 1600px / 80%，这里只是防绕过 */
const PHOTO_LEN_MAX = 7 * 1024 * 1024;

/** 邀请码字符集：去掉 0/O、1/I 这类容易看错的 */
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function makeCode() {
  let s = "";
  for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}

async function uniqueCode() {
  for (let i = 0; i < 12; i++) {
    const code = makeCode();
    const hit = await db.one("SELECT id FROM dorms WHERE invite_code = ?", [code]);
    if (!hit) return code;
  }
  throw new HttpError(500, "邀请码生成失败，请重试");
}

/** 当前用户必须是这个寝室的成员，否则 403 */
async function requireMember(userId, dormId) {
  const row = await db.one(
    `SELECT d.id, d.name, d.invite_code, d.owner_id, m.role
       FROM dorms d
       JOIN dorm_members m ON m.dorm_id = d.id AND m.user_id = ?
      WHERE d.id = ?`,
    [userId, dormId],
  );
  if (!row) throw new HttpError(403, "你不是这个寝室的成员");
  return row;
}

/** 只有寝室长能做的动作 */
async function requireOwner(userId, dormId) {
  const row = await requireMember(userId, dormId);
  if (row.role !== "owner") throw new HttpError(403, "只有寝室长能操作");
  return row;
}

/** db 的 DATE 列可能回 Date（配置了 dateStrings 应该不会，但兜一层） */
function dateStr(v) {
  if (!v) return null;
  if (typeof v === "string") return v.slice(0, 10);
  return v.toISOString().slice(0, 10);
}

function todayStr() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 某一天「实际该谁值日」：排班表 + 已接受的换值日覆盖。
 *
 * 换值日只影响指定日期，不改每周排班（见 duty_swaps 的注释）。签到校验和
 * 首页「今日值日」都走这一个函数，避免两处各算一套、对不上。
 */
async function dutyUsersOn(dormId, date) {
  const weekday = new Date(`${date}T00:00:00`).getDay() || 7;
  const [scheduled, swaps] = await Promise.all([
    db.many("SELECT user_id FROM duty_schedules WHERE dorm_id = ? AND weekday = ?", [dormId, weekday]),
    db.many(
      `SELECT from_user, to_user, from_date, to_date, kind
         FROM duty_swaps
        WHERE dorm_id = ? AND status = 'accepted'
          AND (from_date = ? OR to_date = ?)`,
      [dormId, date, date],
    ),
  ]);
  const users = new Set(scheduled.map((r) => Number(r.user_id)));

  for (const s of swaps) {
    const from = Number(s.from_user);
    const to = Number(s.to_user);
    if (s.kind === "cover" && dateStr(s.from_date) === date) {
      users.delete(from);
      users.add(to);
    } else if (s.kind === "swap") {
      if (dateStr(s.from_date) === date) {
        users.delete(from);
        users.add(to);
      }
      if (dateStr(s.to_date) === date) {
        users.delete(to);
        users.add(from);
      }
    }
  }
  return [...users];
}

/** 一张照片的合法性：必须是 data:image/... 的 base64，长度受限 */
function cleanPhotos(input) {
  if (input === undefined) return null;
  if (!Array.isArray(input)) throw bad("照片格式不对");
  if (input.length > PHOTO_MAX) throw bad(`一次最多 ${PHOTO_MAX} 张照片`);
  const out = [];
  for (const p of input) {
    if (typeof p !== "string" || !/^data:image\//.test(p)) throw bad("照片格式不对");
    if (p.length > PHOTO_LEN_MAX) throw bad("单张照片太大，请重新选择");
    out.push(p);
  }
  return out;
}

/* ── 读 ───────────────────────────────────────────────────── */

/** 我的寝室 + 成员 + 排班 + 今天的值日 + 本周记录。没加入返回 null */
async function me(req) {
  const u = await auth.requireUser(req);
  const mine = await db.one(
    `SELECT d.id, d.name, d.invite_code, d.owner_id, m.role
       FROM dorms d JOIN dorm_members m ON m.dorm_id = d.id
      WHERE m.user_id = ? LIMIT 1`,
    [u.id],
  );
  if (!mine) return null;
  return summary(mine, u.id);
}

async function detail(req, { id }) {
  const u = await auth.requireUser(req);
  const row = await requireMember(u.id, id);
  return summary(row, u.id);
}

async function summary(dorm, userId) {
  const today = todayStr();
  const [members, schedules, checks, todayDuty, swaps, rankRows] = await Promise.all([
    db.many(
      `SELECT m.user_id, m.role, m.joined_at, u.display_name
         FROM dorm_members m JOIN users u ON u.id = m.user_id
        WHERE m.dorm_id = ? ORDER BY m.role = 'owner' DESC, m.joined_at`,
      [dorm.id],
    ),
    db.many(
      `SELECT id, weekday, user_id FROM duty_schedules
        WHERE dorm_id = ? ORDER BY weekday, user_id`,
      [dorm.id],
    ),
    // 本周：以今天所在自然周（周一~周日）为界，直接把 7 天的记录都拉回来
    db.many(
      `SELECT c.id, c.user_id, c.duty_date, c.status, c.star, c.comment,
              c.reviewed_by, c.reviewed_at, c.makeup, c.created_at,
              LENGTH(c.photos) > 2 AS has_photos
         FROM duty_checkins c
        WHERE c.dorm_id = ?
          AND c.duty_date BETWEEN DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY)
                              AND DATE_ADD(DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY), INTERVAL 6 DAY)
        ORDER BY c.duty_date, c.user_id`,
      [dorm.id],
    ),
    dutyUsersOn(dorm.id, today),
    db.many(
      `SELECT s.id, s.from_user, s.to_user, s.from_date, s.to_date, s.kind, s.status,
              s.created_at, s.responded_at
         FROM duty_swaps s
        WHERE s.dorm_id = ? AND s.status IN ('pending','accepted')
        ORDER BY s.created_at DESC LIMIT 20`,
      [dorm.id],
    ),
    // 排行：按审核合格累计的星数
    db.many(
      `SELECT user_id, SUM(star) AS stars, COUNT(*) AS approved
         FROM duty_checkins
        WHERE dorm_id = ? AND status = 'approved'
        GROUP BY user_id
        ORDER BY stars DESC`,
      [dorm.id],
    ),
  ]);

  return {
    id: dorm.id,
    name: dorm.name,
    inviteCode: dorm.invite_code,
    ownerId: dorm.owner_id,
    myRole: dorm.role,
    today,
    todayDuty,
    members: members.map((m) => ({
      userId: m.user_id,
      name: m.display_name,
      role: m.role,
      joinedAt: m.joined_at,
    })),
    schedules: schedules.map((s) => ({ id: s.id, weekday: s.weekday, userId: s.user_id })),
    checks: checks.map((c) => ({
      id: c.id,
      userId: c.user_id,
      date: dateStr(c.duty_date),
      status: c.status,
      star: c.star,
      comment: c.comment,
      reviewedBy: c.reviewed_by,
      reviewedAt: c.reviewed_at,
      makeup: Boolean(c.makeup),
      hasPhotos: Boolean(c.has_photos),
      createdAt: c.created_at,
    })),
    swaps: swaps.map((s) => ({
      id: s.id,
      fromUser: Number(s.from_user),
      toUser: Number(s.to_user),
      fromDate: dateStr(s.from_date),
      toDate: s.to_date ? dateStr(s.to_date) : null,
      kind: s.kind,
      status: s.status,
      createdAt: s.created_at,
      respondedAt: s.responded_at,
    })),
    rank: rankRows.map((r) => ({
      userId: Number(r.user_id),
      stars: Number(r.stars || 0),
      approved: Number(r.approved || 0),
    })),
  };
}

/* ── 寝室群 ───────────────────────────────────────────────── */

async function create(req, _params, body) {
  const u = await auth.requireUser(req);
  const name = str(body, "name", { max: DORM_NAME_MAX, label: "寝室名" }).trim();
  if (!name) throw bad("寝室名不能为空");

  const has = await db.one("SELECT dorm_id FROM dorm_members WHERE user_id = ?", [u.id]);
  if (has) throw bad("你已经加入了一个寝室，先退出才能创建新的");

  const id = newId("d");
  const code = await uniqueCode();

  await db.tx(async (conn) => {
    await conn.execute("INSERT INTO dorms (id, name, invite_code, owner_id) VALUES (?, ?, ?, ?)", [
      id,
      name,
      code,
      u.id,
    ]);
    await conn.execute(
      "INSERT INTO dorm_members (dorm_id, user_id, role) VALUES (?, ?, 'owner')",
      [id, u.id],
    );
  });

  return detail(req, { id });
}

async function join(req, _params, body) {
  const u = await auth.requireUser(req);
  const code = str(body, "code", { max: 12, label: "邀请码" }).trim().toUpperCase();

  const dorm = await db.one("SELECT id FROM dorms WHERE invite_code = ?", [code]);
  if (!dorm) throw bad("邀请码不对，问一下室友");

  const has = await db.one("SELECT dorm_id FROM dorm_members WHERE user_id = ?", [u.id]);
  if (has) throw bad("你已经加入了一个寝室，先退出才能加入新的");

  await db.run("INSERT INTO dorm_members (dorm_id, user_id, role) VALUES (?, ?, 'member')", [
    dorm.id,
    u.id,
  ]);
  return detail(req, { id: dorm.id });
}

async function leave(req, { id }) {
  const u = await auth.requireUser(req);
  const row = await requireMember(u.id, id);

  if (row.role === "owner") {
    const others = await db.one(
      "SELECT COUNT(*) AS n FROM dorm_members WHERE dorm_id = ? AND user_id <> ?",
      [id, u.id],
    );
    if (Number(others.n) > 0) throw bad("寝室长不能直接退出，先把寝室长转给其他人");
    // 最后一个人退出：整个寝室一起删（外键 CASCADE 带走排班和记录）
    await db.run("DELETE FROM dorms WHERE id = ?", [id]);
    return { ok: true, dissolved: true };
  }

  await db.run("DELETE FROM dorm_members WHERE dorm_id = ? AND user_id = ?", [id, u.id]);
  return { ok: true };
}

async function removeMember(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireOwner(u.id, id);
  const target = int(body, "userId", { min: 1 });
  if (target === u.id) throw bad("不能移除自己");

  const r = await db.run("DELETE FROM dorm_members WHERE dorm_id = ? AND user_id = ?", [id, target]);
  if (!r.affectedRows) throw notFound("成员不存在");
  return { ok: true };
}

/* ── 排班 ─────────────────────────────────────────────────── */

/**
 * 整批替换排班。
 *
 * body.items = [{ weekday, userId }, ...]，同一 (星期, 人) 只能出现一次；
 * 不传就是清空。用「先删后插」而不是逐条对比 —— 排班表很小，整批替换最简单，
 * 也不会留下旧班次的孤儿行。
 */
async function schedule(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireOwner(u.id, id);

  const items = body.items;
  if (!Array.isArray(items)) throw bad("排班格式不对");
  if (items.length > 7 * 20) throw bad("排班条目太多");

  const memberRows = await db.many("SELECT user_id FROM dorm_members WHERE dorm_id = ?", [id]);
  const allowed = new Set(memberRows.map((r) => Number(r.user_id)));

  const seen = new Set();
  const clean = [];
  for (const it of items) {
    const weekday = int(it, "weekday", { min: 1, max: 7 });
    const userId = int(it, "userId", { min: 1 });
    if (!allowed.has(userId)) throw bad("排班里出现了非本寝室成员");
    const key = `${weekday}:${userId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push([newId("ds"), id, weekday, userId]);
  }

  await db.tx(async (conn) => {
    await conn.execute("DELETE FROM duty_schedules WHERE dorm_id = ?", [id]);
    for (const row of clean) {
      await conn.execute(
        "INSERT INTO duty_schedules (id, dorm_id, weekday, user_id) VALUES (?, ?, ?, ?)",
        row,
      );
    }
  });

  return detail(req, { id });
}

/* ── 签到与审核 ───────────────────────────────────────────── */

/**
 * 签到。
 *
 * body: { date?, photos: string[] }
 *   · date 默认今天；小于今天算「补签」（makeup=1）
 *   · photos 至少 1 张、最多 3 张（强制拍照）
 *   · 同一个人同一天只有一条记录：已有 pending/approved 时拒绝重复提交，
 *     rejected 时允许直接覆盖（等于「调整后重新提交」）
 */
async function checkin(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);

  const date = body.date ? str(body, "date", { max: 10, label: "日期" }) : todayStr();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("日期格式不对");
  if (date > todayStr()) throw bad("不能给未来的日子签到");

  const photos = cleanPhotos(body.photos);
  if (!photos || photos.length === 0) throw bad("请至少上传 1 张照片");

  // 必须是当天**实际**值日生 —— 排班 + 已接受的换值日都算
  const onDuty = await dutyUsersOn(id, date);
  if (!onDuty.includes(Number(u.id))) throw bad("今天不是你值日");

  const exist = await db.one(
    "SELECT id, status FROM duty_checkins WHERE dorm_id = ? AND user_id = ? AND duty_date = ?",
    [id, u.id, date],
  );
  if (exist && exist.status !== "rejected") throw bad("这一天已经签过到了");

  const makeup = date < todayStr() ? 1 : 0;
  if (exist) {
    await db.run(
      `UPDATE duty_checkins
          SET photos = ?, status = 'pending', star = NULL, comment = NULL,
              reviewed_by = NULL, reviewed_at = NULL, makeup = ?
        WHERE id = ?`,
      [JSON.stringify(photos), makeup, exist.id],
    );
  } else {
    await db.run(
      `INSERT INTO duty_checkins (id, dorm_id, user_id, duty_date, photos, status, makeup)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      [newId("dc"), id, u.id, date, JSON.stringify(photos), makeup],
    );
  }
  return detail(req, { id });
}

/** 取某条记录 + 校验它属于这个寝室 */
async function checkinOf(dormId, checkinId) {
  const row = await db.one(
    "SELECT * FROM duty_checkins WHERE id = ? AND dorm_id = ?",
    [checkinId, dormId],
  );
  if (!row) throw notFound("值日记录不存在");
  return row;
}

/**
 * 审核。body: { checkinId, approved, star?, comment? }
 *   · approved=true  → star 1~5 必填
 *   · approved=false → comment 必填（告诉对方哪里不合格）
 */
async function review(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireOwner(u.id, id);

  const checkinId = str(body, "checkinId", { max: 32, label: "记录" });
  const row = await checkinOf(id, checkinId);
  const approved = Boolean(body.approved);

  if (approved) {
    const star = int(body, "star", { min: 1, max: 5 });
    await db.run(
      `UPDATE duty_checkins
          SET status = 'approved', star = ?, comment = NULL,
              reviewed_by = ?, reviewed_at = NOW()
        WHERE id = ?`,
      [star, u.id, row.id],
    );
  } else {
    const comment = str(body, "comment", { max: COMMENT_MAX, label: "评语" }).trim();
    if (!comment) throw bad("不合格要写一句评语");
    await db.run(
      `UPDATE duty_checkins
          SET status = 'rejected', star = NULL, comment = ?,
              reviewed_by = ?, reviewed_at = NOW()
        WHERE id = ?`,
      [comment, u.id, row.id],
    );
  }
  return detail(req, { id });
}

/**
 * 看某条记录的照片。
 *
 * 照片单独一条接口，不塞进 detail —— 一次详情把本周所有记录的 base64 全带上，
 * 一个寝室一周就是几十 MB，手机直接卡死。列表只发 hasPhotos 布尔值。
 */
async function photosOf(req, { id, checkinId }) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);
  const row = await checkinOf(id, checkinId);
  let photos = [];
  try {
    photos = row.photos ? JSON.parse(row.photos) : [];
  } catch {
    photos = [];
  }
  return { photos: Array.isArray(photos) ? photos : [] };
}

/* ── P2：换值日 ─────────────────────────────────────────────── */

const SWAP_KINDS = ["cover", "swap"];

/** 本周（周一起）已经发起过几次换值日。每人每周 1 次 */
async function swapsThisWeek(userId, dormId) {
  const r = await db.one(
    `SELECT COUNT(*) AS n FROM duty_swaps
      WHERE dorm_id = ? AND from_user = ?
        AND YEARWEEK(created_at, 1) = YEARWEEK(NOW(), 1)`,
    [dormId, userId],
  );
  return Number(r.n || 0);
}

async function createSwap(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);

  const toUser = int(body, "toUserId", { min: 1 });
  const kind = pick(body, "kind", SWAP_KINDS, { fallback: "cover" });
  const fromDate = str(body, "fromDate", { max: 10, label: "值日日期" });
  const toDate = body.toDate ? str(body, "toDate", { max: 10, label: "互换日期" }) : null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) throw bad("日期格式不对");

  const member = await db.one("SELECT user_id FROM dorm_members WHERE dorm_id = ? AND user_id = ?", [id, toUser]);
  if (!member) throw bad("对方不是本寝室成员");
  if (toUser === Number(u.id)) throw bad("不能和自己换");

  const myDuty = await dutyUsersOn(id, fromDate);
  if (!myDuty.includes(Number(u.id))) throw bad("那天不是你值日");

  if (kind === "swap") {
    if (!toDate) throw bad("互换要选对方的日期");
    const theirDuty = await dutyUsersOn(id, toDate);
    if (!theirDuty.includes(toUser)) throw bad("那天不是对方值日");
  }

  if ((await swapsThisWeek(u.id, id)) >= 1) throw bad("这周已经发起过一次换值日了，下周再试");

  await db.run(
    `INSERT INTO duty_swaps (id, dorm_id, from_user, to_user, from_date, to_date, kind, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [newId("sw"), id, u.id, toUser, fromDate, kind === "swap" ? toDate : null, kind],
  );
  return detail(req, { id });
}

async function respondSwap(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);

  const swapId = str(body, "swapId", { max: 32, label: "申请" });
  const accept = Boolean(body.accept);
  const row = await db.one(
    "SELECT * FROM duty_swaps WHERE id = ? AND dorm_id = ? AND status = 'pending'",
    [swapId, id],
  );
  if (!row) throw notFound("这条申请不存在或已处理");
  if (Number(row.to_user) !== Number(u.id)) throw bad("这条申请不是发给你的");

  await db.run("UPDATE duty_swaps SET status = ?, responded_at = NOW() WHERE id = ?", [
    accept ? "accepted" : "declined",
    swapId,
  ]);
  return detail(req, { id });
}

/* ── P2：群聊 ───────────────────────────────────────────────── */

const MSG_TEXT_MAX = 500;
const MSG_PHOTO_MAX = 20;

async function listMessages(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);
  const after = body && body.after ? str(body, "after", { max: 40 }) : null;

  const rows = await db.many(
    after
      ? `SELECT m.id, m.user_id, m.kind, m.body, m.created_at, u.display_name
           FROM dorm_messages m JOIN users u ON u.id = m.user_id
          WHERE m.dorm_id = ? AND m.created_at > ? ORDER BY m.created_at LIMIT 100`
      : `SELECT m.id, m.user_id, m.kind, m.body, m.created_at, u.display_name
           FROM dorm_messages m JOIN users u ON u.id = m.user_id
          WHERE m.dorm_id = ? ORDER BY m.created_at DESC LIMIT 100`,
    after ? [id, after] : [id],
  );
  const list = after ? rows : rows.reverse();
  return {
    messages: list.map((m) => ({
      id: m.id,
      userId: Number(m.user_id),
      name: m.display_name,
      kind: m.kind,
      body: m.body,
      createdAt: m.created_at,
    })),
  };
}

async function sendMessage(req, { id }, body) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);

  const kind = pick(body, "kind", ["text", "photo"], { fallback: "text" });
  let text = "";
  if (kind === "text") {
    text = str(body, "body", { max: MSG_TEXT_MAX, label: "消息" }).trim();
    if (!text) throw bad("消息不能为空");
  } else {
    const photos = cleanPhotos([body.body]);
    if (!photos || !photos.length) throw bad("照片格式不对");
    text = photos[0];
    const cnt = await db.one("SELECT COUNT(*) AS n FROM dorm_messages WHERE dorm_id = ? AND kind = 'photo'", [id]);
    const over = Number(cnt.n) - MSG_PHOTO_MAX + 1;
    if (over > 0) {
      const old = await db.many(
        "SELECT id FROM dorm_messages WHERE dorm_id = ? AND kind = 'photo' ORDER BY created_at LIMIT ?",
        [id, over],
      );
      for (const o of old) await db.run("DELETE FROM dorm_messages WHERE id = ?", [o.id]);
    }
  }

  await db.run("INSERT INTO dorm_messages (id, dorm_id, user_id, kind, body) VALUES (?, ?, ?, ?, ?)", [
    newId("dm"),
    id,
    u.id,
    kind,
    text,
  ]);
  return listMessages(req, { id }, {});
}

/* ── P2：排行 ───────────────────────────────────────────────── */

async function rank(req, { id }) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);
  const rows = await db.many(
    `SELECT user_id, SUM(star) AS stars, COUNT(*) AS approved
       FROM duty_checkins
      WHERE dorm_id = ? AND status = 'approved'
      GROUP BY user_id
      ORDER BY stars DESC`,
    [id],
  );
  return {
    rank: rows.map((r) => ({
      userId: Number(r.user_id),
      stars: Number(r.stars || 0),
      approved: Number(r.approved || 0),
    })),
  };
}

/* ── P2：周报 ───────────────────────────────────────────────── */

function fmtDate(d) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function weekStartOf(date) {
  const d = new Date(`${date}T00:00:00`);
  const day = d.getDay() || 7;
  d.setDate(d.getDate() - (day - 1));
  return fmtDate(d);
}

async function listReports(req, { id }) {
  const u = await auth.requireUser(req);
  await requireMember(u.id, id);
  const rows = await db.many(
    "SELECT id, week_start, content, created_at FROM duty_reports WHERE dorm_id = ? ORDER BY week_start DESC LIMIT 12",
    [id],
  );
  return {
    reports: rows.map((r) => ({
      id: r.id,
      weekStart: dateStr(r.week_start),
      content: typeof r.content === "string" ? JSON.parse(r.content) : r.content,
      createdAt: r.created_at,
    })),
  };
}

/** 生成本周周报（幂等）。供定时任务和手动补生成调用 */
async function buildWeeklyReport(dormId, weekStart) {
  const exist = await db.one("SELECT id FROM duty_reports WHERE dorm_id = ? AND week_start = ?", [dormId, weekStart]);
  if (exist) return exist.id;

  const end = new Date(`${weekStart}T00:00:00`);
  end.setDate(end.getDate() + 6);
  const weekEnd = fmtDate(end);

  const rows = await db.many(
    `SELECT c.user_id, c.duty_date, c.status, c.star, c.comment, u.display_name
       FROM duty_checkins c JOIN users u ON u.id = c.user_id
      WHERE c.dorm_id = ? AND c.duty_date BETWEEN ? AND ?
      ORDER BY c.duty_date`,
    [dormId, weekStart, weekEnd],
  );

  const content = {
    weekStart,
    weekEnd,
    days: rows.map((r) => ({
      date: dateStr(r.duty_date),
      userId: Number(r.user_id),
      name: r.display_name,
      status: r.status,
      star: r.star,
      comment: r.comment,
    })),
    approved: rows.filter((r) => r.status === "approved").length,
    rejected: rows.filter((r) => r.status === "rejected").length,
    pending: rows.filter((r) => r.status === "pending").length,
  };

  const id = newId("rp");
  await db.run("INSERT INTO duty_reports (id, dorm_id, week_start, content) VALUES (?, ?, ?, ?)", [
    id,
    dormId,
    weekStart,
    JSON.stringify(content),
  ]);
  return id;
}

module.exports = {
  me,
  detail,
  create,
  join,
  leave,
  removeMember,
  schedule,
  checkin,
  review,
  photosOf,
  createSwap,
  respondSwap,
  listMessages,
  sendMessage,
  rank,
  listReports,
  buildWeeklyReport,
};
