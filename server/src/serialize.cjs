/**
 * 数据库行 → 前端类型。
 *
 * 前端 src/types/index.ts 是契约，这里负责把 snake_case 的列名还原成
 * 那套 camelCase 结构，并且**字段名和嵌套形状一个都不能变** ——
 * 只要对上，下一轮改前端时把 store 里的 localStorage 读写换成 fetch 就行，
 * 11 个页面和所有展示组件都不用动。
 *
 * 两个坑：
 *   1. mysql2 把 DECIMAL 当字符串返回（保精度），这里必须 Number() 回来，
 *      否则前端拿到 "5.2" 做数学运算会变成字符串拼接。
 *   2. DATETIME 用 toISOString() 输出，前端 new Date(iso) 能正确解析。
 */

const { parseRanges } = require("./schedule.cjs");

/** Date → ISO 字符串；null/undefined 原样返回 */
function iso(v) {
  if (!v) return undefined;
  return v instanceof Date ? v.toISOString() : String(v);
}

/** DECIMAL/BIGINT 这类被 mysql2 变成字符串的数值 */
function num(v) {
  return v === null || v === undefined ? 0 : Number(v);
}

/**
 * 一行的周次段数组。
 *
 * ⚠️ **必须处理 `week_ranges` 为 NULL 的老行** —— 线上库里已有的课程/条目全是 NULL
 *    （这列是后加的，没有回填）。少了这个回退，它们会序列化出空数组，
 *    **课表上一门课都不显示，而且不报任何错**，静默失效最难查。
 */
function weekRangesOfRow(row) {
  if (row.week_ranges) {
    const rs = parseRanges(row.week_ranges);
    if (rs.length) return rs;
  }
  return [[row.start_week, row.end_week]];
}

/**
 * 课程行 → Course。
 *
 * `checkedDates` 是「确认上完」的日期列表，由调用方按用户查好传进来
 * （list / get 各查一次，见 api/courses.cjs）。**空数组也照发**，不做
 * 「null 时不输出」：数组没有 undefined 歧义，前端少写 `?? []`，
 * 且旧 bundle 天然无视这个新字段。
 *
 * ⚠️ `list` 与 `get` **都必须带上它**。全站是「PATCH 返回整个 Course →
 *    store 覆盖本地」，patch / create 都以 `return get(...)` 收尾 ——
 *    只要 get 漏了，用户保存一次笔记就会把打卡标记集体清空、环当场掉下去，
 *    而且不报任何错。
 */
function course(row, checkedDates) {
  const schedule =
    row.schedule_kind === "once"
      ? {
          kind: "once",
          startAt: iso(row.start_at),
          endAt: iso(row.end_at),
        }
      : {
          kind: "weekly",
          weekday: row.weekday,
          startPeriod: row.start_period,
          endPeriod: row.end_period,
          // ⚠️ startWeek / endWeek **保留不删**。SPA 是静态产物原子替换，
          //    但用户标签页里跑的可能还是旧 bundle，它的 courseInWeek
          //    （app/src/utils/date.ts）读的就是这两个字段。删掉 = 旧页面白屏。
          //    它们本来就在库里（外框，NOT NULL），发出去不花额外代价。
          startWeek: row.start_week,
          endWeek: row.end_week,
          // 新字段：真实周次段。前端逻辑一律以它为准
          weekRanges: weekRangesOfRow(row),
          weekType: row.week_type,
        };

  const out = {
    id: row.id,
    title: row.title,
    teacher: row.teacher,
    place: row.place,
    category: row.category,
    source: row.source,
    schedule,
  };

  // 可选字段：为 null 时不输出，保持前端 `note?: string` 的语义
  // color 同理：NULL = 自动分配，前端拿不到字段就按课程名哈希
  if (row.color) out.color = row.color;
  // 停课标记**始终输出**（包括 false）：前端把「有这字段且为 true」当作停课，
  // 漏发 false 会让旧前端把 undefined 当 false —— 结果一样，但调试时更糊。
  out.suspended = Boolean(row.suspended);
  if (row.note) out.note = row.note;
  if (row.done !== null && row.done !== undefined) out.done = Boolean(row.done);
  if (row.route_id) out.routeId = row.route_id;
  out.checkedDates = checkedDates || [];
  return out;
}

/** 点位行 → Checkpoint（checkedIn / checkedAt 由调用方按用户填） */
function checkpoint(row, checkinAt) {
  const out = {
    id: row.id,
    name: row.name,
    order: row.order_no,
    x: num(row.x),
    y: num(row.y),
    quiz: {
      question: row.quiz_question,
      // JSON 列 mysql2 已解析成数组，但老版本可能给字符串，兼容一下
      options:
        typeof row.quiz_options === "string" ? JSON.parse(row.quiz_options) : row.quiz_options,
      answerIndex: row.quiz_answer_index,
    },
    checkedIn: Boolean(checkinAt),
    ...(checkinAt ? { checkedAt: iso(checkinAt) } : {}),
  };

  // 真实坐标（WGS-84），前端按地图厂商换算成 GCJ-02 / BD-09。
  // NULL = 没采集到 —— 这时**不输出**这些字段，前端据此整个隐藏导航入口。
  // 隐藏比禁用安全：禁用一个按钮会诱导用户去点，然后困惑于为什么没反应。
  //
  // num() 必须包住：mysql2 把 DECIMAL 返回成字符串，"44.568600".toFixed(6) 会直接抛
  // TypeError 让页面白屏（本文件开头第 1 条坑就是它）。
  if (row.lat !== null && row.lat !== undefined) {
    out.lat = num(row.lat);
    out.lng = num(row.lng);
    out.coordSource = row.coord_source || "estimated";
    if (row.coord_note) out.coordNote = row.coord_note;
  }

  return out;
}

/** 路线行 + 点位 + 用户打卡态 → Route */
function route(row, checkpointRows, checkinMap) {
  return {
    id: row.id,
    title: row.title,
    desc: row.descr,
    origin: row.origin,
    destination: row.destination,
    distanceKm: num(row.distance_km),
    isTemplate: Boolean(row.is_template),
    checkpoints: checkpointRows.map((cp) => checkpoint(cp, checkinMap.get(cp.id))),
  };
}

/** 照片行 + 标签 → Photo */
function photo(row, keywords) {
  const out = {
    id: row.id,
    dataUrl: row.data_url,
    caption: row.caption,
    keywords: keywords || [],
    takenAt: iso(row.taken_at),
    placeName: row.place_name,
    watermarked: Boolean(row.watermarked),
  };
  if (row.route_id) out.routeId = row.route_id;
  if (row.route_title) out.routeTitle = row.route_title;
  if (row.checkpoint_id) out.checkpointId = row.checkpoint_id;
  return out;
}

/** 善举行 → Deed。注意 date 是 'YYYY-MM-DD' 字符串（config 里 dateStrings 指定了） */
function deed(row) {
  const out = {
    id: row.id,
    date: row.deed_date,
    place: row.place,
    type: row.type,
    description: row.description,
    points: row.award_points,
    status: row.status,
  };
  if (row.related_course_id) out.relatedCourseId = row.related_course_id;
  if (row.related_course_title) out.relatedCourseTitle = row.related_course_title;
  if (row.related_route_id) out.relatedRouteId = row.related_route_id;
  if (row.related_route_title) out.relatedRouteTitle = row.related_route_title;
  if (row.witness) out.witness = row.witness;
  if (row.photo_id) out.photoId = row.photo_id;
  return out;
}

/** 导入条目行 → ImportedCourse */
function importItem(row) {
  const out = {
    tempId: row.temp_id,
    title: row.title,
    teacher: row.teacher,
    place: row.place,
    weekday: row.weekday,
    startPeriod: row.start_period,
    endPeriod: row.end_period,
    startWeek: row.start_week,
    endWeek: row.end_week,
    // 同 course()：ImportedCourse 对象**本身就是请求体**（useCourseStore 把 picked
    // 原样 POST 给 /api/import-tasks，中间没有 DTO 层），旧字段不能删
    weekRanges: weekRangesOfRow(row),
    weekType: row.week_type,
    confidence: num(row.confidence),
    selected: Boolean(row.selected),
  };
  if (row.conflict_with) out.conflictWith = row.conflict_with;
  return out;
}

/** 导入任务行 + 条目 → ImportTask */
function importTask(row, items) {
  return {
    id: row.id,
    createdAt: iso(row.created_at),
    imageName: row.image_name,
    status: row.status,
    items: items.map(importItem),
  };
}

/** 积分明细行 → PointLog。前端字段是 { at, source, value } */
function pointLog(row) {
  return {
    at: iso(row.created_at),
    source: row.label,
    value: row.value,
  };
}

/**
 * 站内信行 → Message。
 *
 * ⚠️ `readAt` 为 NULL 时**必须原样给 null，不能走 iso()** —— iso(null) 返回
 *    undefined，字段会在 JSON 里整个消失。前端 `readAt: string | null` 收到
 *    字段缺失就分不清「已读但时间是空的」和「没读过」，红点会算错。
 *
 * ⚠️ `id` 走 num()：它是 BIGINT UNSIGNED，mysql2 按字符串返回（同本文件开头第 1 条坑）。
 */
function message(row) {
  return {
    id: num(row.id),
    kind: row.kind,
    title: row.title,
    body: row.body,
    createdAt: iso(row.created_at),
    readAt: row.read_at ? iso(row.read_at) : null,
  };
}

module.exports = {
  iso,
  num,
  weekRangesOfRow,
  course,
  checkpoint,
  route,
  photo,
  deed,
  importItem,
  importTask,
  pointLog,
  message,
};
