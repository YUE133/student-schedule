/**
 * 课程表导入任务。
 *
 * 前端流程：选图片 → 识别出若干条 ImportedCourse（带置信度、是否勾选、
 * 撞车提示）→ 用户逐条确认 → 一次性提交成真课程。
 *
 * 服务端对应三张表：import_tasks / import_task_items / courses。
 * commit 必须是事务：建课程 + 改任务状态要么全成，要么全不成。
 *
 * 识别本身（多模态大模型那段）这一轮不做 —— 前端有个 VITE_VISION_ENDPOINT
 * 的预留接口，将来接上时把结果 POST 到这里建任务即可。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const S = require("../serialize.cjs");
const schedule = require("../schedule.cjs");
const { str, pick, bad, notFound, conflict, newId } = require("../http.cjs");

const STATUSES = ["待识别", "识别中", "待确认", "已导入", "失败"];
const WEEK_TYPES = ["all", "odd", "even"];

async function itemsOf(taskIds) {
  if (!taskIds.length) return new Map();
  const rows = await db.many(
    `SELECT * FROM import_task_items
      WHERE task_id IN (${taskIds.map(() => "?").join(",")})
      ORDER BY task_id, temp_id`,
    taskIds,
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.task_id)) map.set(r.task_id, []);
    map.get(r.task_id).push(r);
  }
  return map;
}

async function list(req) {
  const u = await auth.requireUser(req);
  const rows = await db.many(
    "SELECT * FROM import_tasks WHERE user_id = ? ORDER BY created_at DESC",
    [u.id],
  );
  const items = await itemsOf(rows.map((r) => r.id));
  return rows.map((r) => S.importTask(r, items.get(r.id) || []));
}

async function get(req, { id }) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM import_tasks WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("导入任务不存在");
  const items = await itemsOf([row.id]);
  return S.importTask(row, items.get(row.id) || []);
}

/**
 * 条目的周次 → 段数组（已规范化）。
 *
 * 优先认新的 `weekRanges`（段数组，或 `1-8,10` 这样的串）；没给就退回老的
 * `startWeek` / `endWeek` 单区间 —— 旧前端、缓存里的旧 bundle 发的都是老形状。
 * 归一化（排序 / 合并重叠与相邻）与格式校验统一由 schedule.weeklyRangesOf 做，
 * 这里只负责补上「第 N 条」前缀，用户才知道是哪一条有问题。
 */
function rangesOf(it, label) {
  try {
    return schedule.weeklyRangesOf({
      weekRanges: it.weekRanges,
      // 老形状一个都没给时的兜底，保持原样：默认 1~16 周
      startWeek: it.startWeek ?? 1,
      endWeek: it.endWeek ?? 16,
    });
  } catch (e) {
    throw bad(`${label}：${e.message}`);
  }
}

/** 校验一条识别结果。识别可能给出乱七八糟的值，这里全部卡死 */
function validateItem(it, i) {
  const label = `第 ${i + 1} 条`;
  const ranges = rangesOf(it, label);
  // startWeek / endWeek 收窄成**外框**（所有段的 min / max）写入，
  // 真正的周次在 weekRanges 里。老前端只读外框，至少不会把课渲染丢
  const [sw, ew] = schedule.envelope(ranges);

  const t = {
    tempId: String(it.tempId || `t-${String(i + 1).padStart(2, "0")}`).slice(0, 32),
    title: String(it.title || "").trim().slice(0, 200) || `${label}（未识别出课程名）`,
    teacher: String(it.teacher || "未知").trim().slice(0, 100),
    place: String(it.place || "未知").trim().slice(0, 200),
    weekday: Number(it.weekday),
    startPeriod: Number(it.startPeriod),
    endPeriod: Number(it.endPeriod),
    startWeek: sw,
    endWeek: ew,
    weekRanges: schedule.formatRanges(ranges),
    weekType: WEEK_TYPES.includes(it.weekType) ? it.weekType : "all",
    confidence: Math.min(1, Math.max(0, Number(it.confidence ?? 0.5))),
    selected: it.selected === undefined ? true : Boolean(it.selected),
    conflictWith: it.conflictWith ? String(it.conflictWith).slice(0, 32) : null,
  };

  if (!Number.isInteger(t.weekday) || t.weekday < 1 || t.weekday > 7) throw bad(`${label}：星期几不合法`);
  if (!Number.isInteger(t.startPeriod) || t.startPeriod < 1 || t.startPeriod > 12) throw bad(`${label}：起始节次不合法`);
  if (!Number.isInteger(t.endPeriod) || t.endPeriod < t.startPeriod || t.endPeriod > 12) throw bad(`${label}：结束节次不合法`);
  // 周次已由 rangesOf 校验（含 1~30 与起止关系），这里不再重复
  return t;
}

/** 覆盖写条目（先删后插，比逐条 diff 简单可靠） */
async function replaceItems(conn, taskId, items) {
  await conn.execute("DELETE FROM import_task_items WHERE task_id = ?", [taskId]);
  for (const it of items) {
    await conn.execute(
      `INSERT INTO import_task_items
         (task_id, temp_id, title, teacher, place, weekday, start_period, end_period,
          start_week, end_week, week_type, week_ranges, confidence, selected, conflict_with)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [
        taskId, it.tempId, it.title, it.teacher, it.place, it.weekday,
        it.startPeriod, it.endPeriod, it.startWeek, it.endWeek, it.weekType,
        it.weekRanges, it.confidence, it.selected ? 1 : 0, it.conflictWith,
      ],
    );
  }
}

async function create(req, _params, body) {
  const u = await auth.requireUser(req);
  const imageName = str(body, "imageName", { max: 255, label: "图片文件名" });
  const raw = Array.isArray(body.items) ? body.items : [];
  if (!raw.length) throw bad("items 不能为空");

  const items = raw.map(validateItem);
  const id = newId("it");

  await db.tx(async (conn) => {
    await conn.execute(
      "INSERT INTO import_tasks (id, user_id, image_name, status) VALUES (?, ?, ?, ?)",
      [id, u.id, imageName, pick(body, "status", STATUSES, { required: false, fallback: "待确认" })],
    );
    await replaceItems(conn, id, items);
  });

  return get(req, { id });
}

/** 改状态或改条目（用户在确认页勾选/改课名都走这里） */
async function patch(req, { id }, body) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM import_tasks WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("导入任务不存在");

  const status = body.status === undefined ? null : pick(body, "status", STATUSES);
  const items = Array.isArray(body.items) ? body.items.map(validateItem) : null;
  if (!status && !items) throw bad("没有要更新的字段");

  await db.tx(async (conn) => {
    if (status) {
      await conn.execute("UPDATE import_tasks SET status = ? WHERE id = ?", [status, id]);
    }
    if (items) await replaceItems(conn, id, items);
  });

  return get(req, { id });
}

/**
 * 两门周期性课程是否撞车。
 *
 * `a` / `b` 都是归一形状 `{ weekday, startPeriod, endPeriod, weekRanges, weekType }`，
 * 周次必须是**段数组**（用 S.weekRangesOfRow 把库行归一化，它会处理老行的 NULL）。
 *
 * 周次判定交给 schedule.weeksClash：展开成具体周次集合求交。
 * 老的「外框相交 + 单双周相容」近似两个方向都会错（详见 schedule.cjs 注释）。
 */
function clash(a, b) {
  if (a.weekday !== b.weekday) return false;
  if (a.endPeriod < b.startPeriod || b.endPeriod < a.startPeriod) return false;
  return schedule.weeksClash(a.weekRanges, a.weekType, b.weekRanges, b.weekType);
}

/** 库行（课程 / 导入条目）→ 归一形状，供 clash 使用 */
function weeklyOf(row) {
  return {
    weekday: row.weekday,
    startPeriod: row.start_period,
    endPeriod: row.end_period,
    // ⚠️ 必须走这个回退：老行 week_ranges 是 NULL，直接用 row.week_ranges
    //    会得到 undefined → weeksClash 里 expandWeeks 收到 undefined 直接抛 TypeError
    weekRanges: S.weekRangesOfRow(row),
    weekType: row.week_type,
  };
}

/**
 * 提交导入：把勾选的条目变成真课程。
 *
 * 落库前对已有课程再查一次冲突 —— 前端那份 conflictWith 是打开确认页时的快照，
 * 中间用户可能又加过课。
 *
 * 撞车了怎么办由**用户自己定**：body 里的 `forceTempIds` 是他点名要上的条目
 * （核对页里冲突条目默认不勾选，勾上即表示「知道撞了，照上」）。
 * 只有这些条目会与已有课程并存入库；其余在落库这一刻才冒出来的新冲突照旧跳过 ——
 * 那是用户压根没见过的冲突，不能替他决定。
 */
async function commit(req, { id }, body) {
  const u = await auth.requireUser(req);
  const task = await db.one("SELECT * FROM import_tasks WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!task) throw notFound("导入任务不存在");
  if (task.status === "已导入") throw conflict("这个任务已经导入过了");

  const items = await itemsOf([id]);
  const picked = (items.get(id) || []).filter((it) => it.selected);
  if (!picked.length) throw bad("没有勾选任何条目");

  const force = new Set(
    Array.isArray(body && body.forceTempIds)
      ? body.forceTempIds.slice(0, 500).map((t) => String(t).slice(0, 32))
      : [],
  );

  const existing = await db.many(
    "SELECT * FROM courses WHERE user_id = ? AND schedule_kind = 'weekly'",
    [u.id],
  );

  const created = [];
  const skipped = [];
  const forced = [];

  await db.tx(async (conn) => {
    for (const it of picked) {
      // 库行 → 周次段数组（老行 week_ranges 为 NULL 时回退到 start_week~end_week）
      const ranges = S.weekRangesOfRow(it);
      const wk = {
        kind: "weekly",
        weekday: it.weekday,
        startPeriod: it.start_period,
        endPeriod: it.end_period,
        startWeek: it.start_week,
        endWeek: it.end_week,
        // 数组而不是库里的串：wk 会随 rec.schedule 原样返回给前端
        weekRanges: ranges,
        weekType: it.week_type,
      };

      const hit = existing.find((c) =>
        clash(
          {
            weekday: it.weekday,
            startPeriod: it.start_period,
            endPeriod: it.end_period,
            weekRanges: ranges,
            weekType: it.week_type,
          },
          weeklyOf(c),
        ),
      );
      if (hit) {
        if (force.has(it.temp_id)) {
          // 用户点名要上 —— 照常入库，两门课并存。只是记一笔，好在结果里跟他说清
          forced.push({ tempId: it.temp_id, title: it.title, conflictWith: hit.title });
        } else {
          skipped.push({ tempId: it.temp_id, title: it.title, conflictWith: hit.title });
          continue;
        }
      }

      const cols = schedule.toColumns(wk);
      const cid = newId("c");
      await conn.execute(
        `INSERT INTO courses
           (id, user_id, title, teacher, place, category, source,
            schedule_kind, weekday, start_period, end_period,
            start_week, end_week, week_type, week_ranges)
         VALUES (?,?,?,?,?,'专业课','imported', ?,?,?,?,?,?,?,?)`,
        [
          cid, u.id, it.title, it.teacher, it.place,
          cols.schedule_kind, cols.weekday, cols.start_period, cols.end_period,
          cols.start_week, cols.end_week, cols.week_type, cols.week_ranges,
        ],
      );

      // 记下来，同时把新课程也放进 existing，防止同一批里两条互相重复。
      // push 的必须是**库行形状**（snake_case），weeklyOf 按那个形状读；
      // 直接用 cols 正好 —— 它就是刚落库的那组列值，语义与库里那行完全一致
      const rec = {
        id: cid,
        title: it.title,
        teacher: it.teacher,
        place: it.place,
        category: "专业课",
        source: "imported",
        schedule: wk,
      };
      created.push(rec);
      existing.push(cols);
    }

    await conn.execute("UPDATE import_tasks SET status = '已导入' WHERE id = ?", [id]);
  });

  return {
    imported: created.length,
    skipped,
    forced,
    courses: created,
    task: await get(req, { id }),
  };
}

async function remove(req, { id }) {
  const u = await auth.requireUser(req);
  const r = await db.run("DELETE FROM import_tasks WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!r.affectedRows) throw notFound("导入任务不存在");
  return { ok: true };
}

module.exports = { list, get, create, patch, commit, remove };
