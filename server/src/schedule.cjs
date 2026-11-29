/**
 * Course.schedule 的多态校验与落库，以及**周次的唯一真相来源**。
 *
 * 前端的 schedule 是两种完全不同的形状：
 *   { kind:'once',   startAt, endAt }
 *   { kind:'weekly', weekday, startPeriod, endPeriod, weekRanges, weekType }
 * 数据库用「判别列 + 可空列」放一张表里，这里负责两边互转并挡住非法组合。
 * （表上还有 CHECK 约束兜底，这里是第一道，能给出人话错误信息。）
 *
 * ── 周次为什么是「段数组」而不是一对起止周 ──────────────────────
 * 有些课一学期里不是连续上的，教务课表写成 `1-8,10(周)`（第 1~8 周上、第 9 周停、
 * 第 10 周又上）。老的单区间模型只能压成 `1-10`，把不上课的第 9 周也算进去。
 * 现在一门课带**若干段**，落在 `week_ranges` 列（紧凑串 `1-8,10`），
 * 而 `start_week` / `end_week` 收窄成**外框**（所有段的 min / max）——
 * 这样既有的索引与 CHECK 约束一个都不用改，老数据也不用回填
 * （`week_ranges` 为 NULL 就等价于「外框就是全部」）。
 *
 * ⚠️ **语义：weekType 是一个「与」条件，在每一段之内生效** ——
 *    最终周次集合 = (落在任一段内) ∩ (奇/偶)。
 *    `odd` + `[[1,8],[10,10]]` → {1,3,5,7}：第 10 周虽然自己成段，但它是偶数，仍被筛掉。
 *    这是对的 —— 课表写「1-8,10 周，单周上」，第 10 周本来就不上课。
 *
 * ⚠️ 前端 `app/src/utils/weeks.ts` 是这套规则的镜像实现，**两边必须一致**。
 */
const { bad } = require("./http.cjs");

const WEEK_TYPES = ["all", "odd", "even"];

/** 与 schema.sql 的 ck_weeks 一致 */
const MAX_WEEK = 30;

/** 与 week_ranges 的列宽一致。规范串最长约 49 字符，见 toColumns 里的兜底说明 */
const RANGES_MAX_LEN = 128;

/** `1-8,10` / `1、3、5` / `7-10,12-19` —— 用于严厉拒绝，而不是「尽力解析」 */
const RANGES_RE = /^\d{1,2}\s*(?:[-—~]\s*\d{1,2})?(?:\s*[,，、]\s*\d{1,2}\s*(?:[-—~]\s*\d{1,2})?)*$/;

/**
 * 周次串 → 段数组。`1-8,10` → `[[1,8],[10,10]]`
 *
 * ⚠️ **必须按原始串的结构切**，不能「先按分隔符全部切开再折段」——
 *    那样只剩端点、区间信息全丢：`7-10,12-19` 会变成 `[7,10,12,19]`，
 *    再折段就成了 `[[7,7],[10,10],[12,12],[19,19]]`（前端 cell.ts 的
 *    `parseNumbers` 就是这种切法，所以那边**不能**拿它来折段）。
 */
function parseRanges(text) {
  const out = [];
  for (const chunk of String(text).split(/[,，、]/)) {
    const s = chunk.trim();
    if (!s) continue;
    const m = /^(\d{1,2})\s*[-—~]\s*(\d{1,2})$/.exec(s);
    if (m) {
      out.push([Number(m[1]), Number(m[2])]);
    } else if (/^\d{1,2}$/.test(s)) {
      const n = Number(s);
      out.push([n, n]);
    }
  }
  return out;
}

/**
 * 排序 → 合并重叠 → 合并**相邻**。
 *
 * 合并相邻（`1-8` + `9-10` → `1-10`）是因为两者语义完全相同 ——
 * 不合并的话 `1-8,9-10` 和 `1-10` 会并存成两种写法，长度校验也失去意义。
 * 顺带丢掉越界与倒序的段（校验那一关会另外报错）。
 */
function normalizeRanges(rs) {
  const ok = rs.filter(
    (r) =>
      Array.isArray(r) &&
      Number.isInteger(r[0]) &&
      Number.isInteger(r[1]) &&
      r[0] >= 1 &&
      r[1] >= r[0] &&
      r[1] <= MAX_WEEK,
  );
  if (!ok.length) return [];
  ok.sort((a, b) => a[0] - b[0]);

  const out = [ok[0].slice()];
  for (let i = 1; i < ok.length; i++) {
    const [a, b] = ok[i];
    const last = out[out.length - 1];
    if (a <= last[1] + 1) last[1] = Math.max(last[1], b); // 重叠或紧邻 → 并进去
    else out.push([a, b]);
  }
  return out;
}

/** 段数组 → 紧凑串（存库用）。规格化在前，保证同一个集合只有一种写法 */
function formatRanges(rs) {
  return normalizeRanges(rs)
    .map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`))
    .join(",");
}

/** 外框：所有段的 min / max，写进 start_week / end_week */
function envelope(rs) {
  const n = normalizeRanges(rs);
  return [n[0][0], n[n.length - 1][1]];
}

/** 某周是否落在任一段内（**不含**单双周过滤） */
function inRanges(rs, week) {
  return rs.some(([a, b]) => week >= a && week <= b);
}

/** 展开成具体周次集合：先取段、再按单双周过滤 */
function expandWeeks(rs, weekType) {
  const out = [];
  for (let w = 1; w <= MAX_WEEK; w++) {
    if (!inRanges(rs, w)) continue;
    if (weekType === "odd" && w % 2 === 0) continue;
    if (weekType === "even" && w % 2 === 1) continue;
    out.push(w);
  }
  return out;
}

/**
 * 两门周课的上课周次是否相交。
 *
 * 用「展开成具体周次再求交」而不是「外框相交 + 单双周相容」那种近似：
 * 30 周是常数级开销，换来的是**精确**。旧的近似两个方向都会错：
 *   假阳性 —— A「每周 1-8 周」与 B「单周 8-16 周」，外框在第 8 周相交就判冲突，
 *             可 B 在 8~16 里的单周是 {9,11,13,15}，跟 A 的 {1…8} 根本没有交集；
 *   假阴性 —— A「单周 1-5」与 B「单周 3-9」，外框相交且单双周相同，旧规则放行，
 *             但两者的单周集合在 {3,5} 是实打实地撞了。
 */
function weeksClash(aRanges, aType, bRanges, bType) {
  const set = new Set(expandWeeks(bRanges, bType));
  return expandWeeks(aRanges, aType).some((w) => set.has(w));
}

/** 校验并拆成 SQL 列 */
function toColumns(s) {
  if (!s || typeof s !== "object") throw bad("缺少 schedule");
  const kind = s.kind;

  if (kind === "once") {
    const start = new Date(s.startAt);
    const end = new Date(s.endAt);
    if (Number.isNaN(start.getTime())) throw bad("startAt 不是合法时间");
    if (Number.isNaN(end.getTime())) throw bad("endAt 不是合法时间");
    if (end <= start) throw bad("结束时间必须晚于开始时间");

    return {
      schedule_kind: "once",
      start_at: fmt(start),
      end_at: fmt(end),
      weekday: null,
      start_period: null,
      end_period: null,
      start_week: null,
      end_week: null,
      week_type: null,
      week_ranges: null,
    };
  }

  if (kind === "weekly") {
    const wk = Number(s.weekday);
    const sp = Number(s.startPeriod);
    const ep = Number(s.endPeriod);
    const wt = s.weekType ?? "all";

    if (!Number.isInteger(wk) || wk < 1 || wk > 7) throw bad("weekday 必须是 1~7");
    if (!Number.isInteger(sp) || sp < 1 || sp > 12) throw bad("startPeriod 必须是 1~12");
    if (!Number.isInteger(ep) || ep < sp || ep > 12) throw bad("endPeriod 必须不小于 startPeriod 且不超过 12");
    if (!WEEK_TYPES.includes(wt)) throw bad("weekType 只能是 all / odd / even");

    const ranges = weeklyRangesOf(s);
    const [sw, ew] = envelope(ranges);

    // 列宽兜底，理论上不可达：ranges 已经过 normalizeRanges，最长的规范串约 49 字符
    // （`1-2,4-5,…,29-30` 这种），离列宽 128 还远。
    // 仍然留着 —— 真让 MySQL 抛 1406 Data too long 是个 500，
    // 这里能给出 400 + 人话；万一 normalize 漏了某种写法，至少不难查。
    const packed = formatRanges(ranges);
    if (packed.length > RANGES_MAX_LEN) throw bad("周次写法过长");

    return {
      schedule_kind: "weekly",
      start_at: null,
      end_at: null,
      weekday: wk,
      start_period: sp,
      end_period: ep,
      start_week: sw,
      end_week: ew,
      week_type: wt,
      week_ranges: packed,
    };
  }

  throw bad("schedule.kind 只能是 once 或 weekly");
}

/**
 * 从 weekly schedule 里取出周次段。
 *
 * 优先认新的 `weekRanges`（段数组，或等价的 `1-8,10` 串）；没给就退回老的
 * `startWeek` / `endWeek` 单区间 —— 旧前端、缓存里的旧 bundle、以及
 * 后端自己的 `自测.mjs` / `联调自测.mjs` 都还在用老形状，这个兼容层是
 * 「后端先上、前端后跟」两阶段上线的地基。
 */
function weeklyRangesOf(s) {
  let ranges;

  if (s.weekRanges !== undefined && s.weekRanges !== null) {
    if (typeof s.weekRanges === "string") {
      const text = s.weekRanges.trim();
      if (text && !RANGES_RE.test(text)) throw bad("weekRanges 格式不合法，应形如 1-8,10");
      ranges = text ? parseRanges(text) : [];
    } else if (Array.isArray(s.weekRanges)) {
      ranges = s.weekRanges.map((r) => (Array.isArray(r) ? [Number(r[0]), Number(r[1])] : [Number(r), Number(r)]));
    } else {
      throw bad("weekRanges 只能是数组或字符串");
    }
  } else {
    const sw = Number(s.startWeek);
    const ew = Number(s.endWeek);
    if (!Number.isInteger(sw) || sw < 1 || sw > MAX_WEEK) throw bad("startWeek 必须是 1~30");
    if (!Number.isInteger(ew) || ew < sw || ew > MAX_WEEK) throw bad("endWeek 必须不小于 startWeek 且不超过 30");
    ranges = [[sw, ew]];
  }

  const norm = normalizeRanges(ranges);
  if (!norm.length) throw bad("周次不能为空，且必须落在 1~30 周内（起不得晚于止）");
  return norm;
}

/** 判断一门「周期性」课程在第 week 周、星期 weekday 是否开课 */
function weeklyHits(s, week, weekday) {
  if (s.kind !== "weekly") return false;
  if (s.weekday !== weekday) return false;
  if (!expandWeeks(weeklyRangesOf(s), s.weekType ?? "all").includes(week)) return false;
  return true;
}

/** Date → MySQL DATETIME 字面量（按 +08:00 渲染，与连接池时区一致） */
function fmt(d) {
  const p = (n) => String(n).padStart(2, "0");
  // 连接池设了 timezone:'+08:00'，用本地时间渲染即可
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  );
}

module.exports = {
  toColumns,
  fmt,
  weeklyHits,
  // 周次工具箱（imports.cjs / serialize.cjs 都用，避免各写一份）
  MAX_WEEK,
  parseRanges,
  normalizeRanges,
  formatRanges,
  envelope,
  inRanges,
  expandWeeks,
  weeksClash,
  weeklyRangesOf,
};
