/**
 * 演示种子数据。
 *
 * 数据源自前端 src/mock/*.ts，日期按**学期第几周**算出来（见下面的 `once()`），
 * 学期基准是一个真实常量。
 *
 * 三个函数职责不同：
 *   seedGlobal  —— 路线模板，全局一份，user_id 为 NULL，所有人共用
 *   seedUser    —— 某个学生自己的课表/打卡/影集/善举/积分
 *   seedClasses —— 全校班级建档（41 专业 × 25/26 级 × 30 班），一次性
 * 「演示复位」按钮调的就是 seedUser。
 */
const crypto = require("node:crypto");
const schedule = require("./schedule.cjs");
const { COLLEGES } = require("./catalog.cjs");

// ── 日期工具，与前端 src/utils/date.ts 保持一致 ────────────────

/**
 * 学期起始日 = 第 1 周的周一。
 *
 * ⚠️ **必须和前端 `app/src/utils/calendar.ts` 的 `TERM_START` 是同一个日期。**
 *    两边不一致的话，种子里按周次算出来的日期会被前端记到别的周去 ——
 *    一次性课程会整体错位，在课表上根本找不到。
 *
 * ⚠️ 用 `new Date(y, m, d)` 构造，**不要**写 `new Date('2026-08-24')` —— 后者按 UTC 解析。
 *
 * 早先这里是「本周一往前推两周」现算的（好处是当前周恒为第 3 周，方便演示），
 * 现在已经换成真实开学日；`dateOf()` 拿到它会就地 `setDate`，所以返回**副本**。
 */
const TERM_START = new Date(2026, 7, 24); // 2026-08-24（周一）

function termStart() {
  return new Date(TERM_START);
}

function dateOf(week, weekday) {
  const d = termStart();
  d.setDate(d.getDate() + (week - 1) * 7 + (weekday - 1));
  return d;
}

/** n 天前的某个时刻 */
function daysAgo(n, h, m) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  d.setHours(h, m, 0, 0);
  return d;
}

/** 'YYYY-MM-DD' */
function ymd(d) {
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 一次性课程的时间段 */
function once(week, weekday, h, m, durMin = 90) {
  const s = dateOf(week, weekday);
  s.setHours(h, m, 0, 0);
  return { start: s, end: new Date(s.getTime() + durMin * 60000) };
}

const newId = (p) => `${p}-${crypto.randomBytes(5).toString("hex")}`;

// ── 演示照片：与前端 utils/placeholder.ts 同一套画法（SVG 现场生成，零网络）──
const SKIES = [
  ["#E4EDE8", "#B7CEC4"],
  ["#EDE7D8", "#CDBB9E"],
  ["#DFE7EC", "#ADC2CE"],
  ["#E9E5DC", "#C2C6B9"],
];
const HILLS = ["#8FA79B", "#A79C86", "#93A6B2", "#9EA795"];

function demoPhoto(seed, label) {
  const [c1, c2] = SKIES[seed % SKIES.length];
  const hill = HILLS[seed % HILLS.length];
  const ridge = 300 + (seed % 3) * 18;
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>
    </linearGradient>
    <linearGradient id="wall" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#F2EFE7"/><stop offset="1" stop-color="#D9D3C4"/>
    </linearGradient>
  </defs>
  <rect width="640" height="480" fill="url(#sky)"/>
  <path d="M0 ${ridge} L120 ${ridge - 62} L228 ${ridge - 18} L352 ${ridge - 84} L470 ${ridge - 26} L640 ${ridge - 70} L640 480 L0 480 Z" fill="${hill}" opacity=".42"/>
  <path d="M0 480 L0 ${ridge + 46} L140 ${ridge + 18} L300 ${ridge + 54} L470 ${ridge + 22} L640 ${ridge + 48} L640 480 Z" fill="${hill}" opacity=".3"/>
  <rect x="196" y="250" width="248" height="150" fill="url(#wall)"/>
  <path d="M186 250 L320 196 L454 250 Z" fill="#CFC7B6"/>
  <rect x="140" y="300" width="56" height="100" fill="url(#wall)" opacity=".9"/>
  <rect x="444" y="300" width="56" height="100" fill="url(#wall)" opacity=".9"/>
  <rect x="292" y="318" width="56" height="82" fill="#8C9A93"/>
  <rect x="228" y="286" width="34" height="30" fill="#B9C7C0" opacity=".85"/>
  <rect x="378" y="286" width="34" height="30" fill="#B9C7C0" opacity=".85"/>
  <rect x="330" y="150" width="4" height="46" fill="#9AA5A0"/>
  <path d="M334 152 L392 164 L334 178 Z" fill="#B5432F" opacity=".72"/>
  <rect x="272" y="400" width="96" height="9" fill="#C6BFB0"/>
  <rect x="256" y="409" width="128" height="9" fill="#BEB7A8"/>
  <rect x="240" y="418" width="160" height="9" fill="#B6AF9F"/>
  <rect x="0" y="430" width="640" height="50" fill="#1E2B27" opacity=".62"/>
  <text x="24" y="462" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="21" fill="#F7F5EF">${esc(label)}</text>
</svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}

// ── 路线模板（全局，固定 id，便于课程里的 routeId 引用）────────
//
// 每个点位的真实坐标字段（短名是为了让下面 10 条内联字面量还能看）：
//   lat / lng  WGS-84 经纬度（国际标准真值，前端按地图厂商换算）
//   cs         coord_source：'osm' 查到真值 / 'estimated' 按地名推定 / 'manual' 现场校准
//   cn         coord_note：**给用户看的**一句话（会显示在导航弹层里），别写开发备注
//
// 10 个点位的可信度（开发备注写在这里，不写进 coord_note）：
//   * cp-0202 杨子荣烈士陵园 —— 唯一真查到的（海林市子荣街 1 号，
//     OpenStreetMap/Mapcarta，与百度百科地址对得上），cs 标 osm。
//   * 其余 9 个都是按地名在牡丹江市区推定的，cs 标 estimated。
//   * **cp-0201 牡丹江党史馆最不可信** —— 两次不同关键词检索都没查到公开地址
//     或坐标，它可能是虚构的。**校准优先级最高**。
//   * cp-0203「八女投江」有两处完全不同的地点：市区江滨公园的纪念馆（本次采用）
//     与林口县刁翎镇的殉难地（45.825, 129.820，相距约 150 公里）。别搞混。
//   * **coord_note 里凡写了距离/地址的，都必须实算或查明再写** —— cp-0204 原先写作
//     「太平路 156 号，与上一个点位同属一个陵园」，但两点相距仅 340 米、距真正的
//     陵园 16 公里，是抄串的。这句是给用户看的，照它找过去会白跑一趟。
//   * r-01 三个展厅在同一院内（相距 150~250 米），而 route.distanceKm=5.2 是
//     「学校正门 → 基地」的车程 —— 两者不是一回事，算比值时会显得很怪，正常。
//
// 校准办法：改这里 → `node db/建库.mjs --keep`（幂等，不碰用户数据）。
// 现场用高德 App 长按读到的是 GCJ-02，需先反解成 WGS-84（utils/geo.ts 的
// gcj02ToWgs84），否则会偏 600 米。
const ROUTES = [
  {
    id: "r-01",
    title: "廉洁教育基地一日行",
    descr: "以市廉洁教育基地为核心的单点深度路线，三个展厅走下来约两小时",
    origin: "学校正门",
    destination: "市廉洁教育基地",
    distanceKm: 5.2,
    checkpoints: [
      { id: "cp-0101", name: "清风广场", order: 1, x: 0.18, y: 0.74,
        lat: 44.5686, lng: 129.621, cs: "estimated",
        cn: "按「市廉洁教育基地院内广场」推定",
        q: "《中国共产党廉洁自律准则》对党员领导干部提出「四廉」要求，下列哪一项不属于其中？",
        o: ["廉洁从政", "廉洁用权", "廉洁齐家", "廉洁经商"], a: 3 },
      { id: "cp-0102", name: "廉政教育展厅", order: 2, x: 0.46, y: 0.5,
        lat: 44.5676, lng: 129.6226, cs: "estimated",
        cn: "与上一个点位同院，相距约 170 米",
        q: "东汉羊续将下属送来的鱼挂在何处，以此表明不受？",
        o: ["庭院中", "门楣上", "书房里", "井边"], a: 0 },
      { id: "cp-0103", name: "警钟长鸣厅", order: 3, x: 0.76, y: 0.24,
        lat: 44.5666, lng: 129.6238, cs: "estimated",
        cn: "与上一个点位同院，相距约 170 米",
        q: "公仪休嗜鱼而不受鱼，他给出的理由是什么？",
        o: ["鱼不新鲜", "收了鱼就要看人脸色，早晚丢掉相位", "本来就不爱吃鱼", "嫌送得太少"], a: 1 },
    ],
  },
  {
    id: "r-02",
    title: "红色廉韵走廊",
    descr: "串联本地红色纪念场所，侧重革命传统中的廉洁作风",
    origin: "牡丹江站",
    destination: "八女投江纪念馆",
    distanceKm: 38,
    checkpoints: [
      { id: "cp-0201", name: "牡丹江党史馆", order: 1, x: 0.14, y: 0.62,
        lat: 44.581, lng: 129.612, cs: "estimated",
        cn: "暂未查到公开地址，按牡丹江站附近推定",
        q: "东北抗联在断粮时始终坚持的一条纪律是？",
        o: ["不动老百姓一粒米", "不放弃伤员", "不烧毁民房", "不接受劝降"], a: 0 },
      { id: "cp-0202", name: "杨子荣烈士陵园", order: 2, x: 0.38, y: 0.68,
        lat: 44.56578, lng: 129.40632, cs: "osm",
        cn: "海林市子荣街 1 号，已对照外部地图数据核实",
        q: "张富清同志转业后主动选择去到哪里工作？",
        o: ["省会城市", "湖北来凤县", "原籍陕西", "留在部队机关"], a: 1 },
      { id: "cp-0203", name: "八女投江纪念碑", order: 3, x: 0.63, y: 0.42,
        lat: 44.5621, lng: 129.6085, cs: "estimated",
        cn: "按市区江滨公园内「八女投江」烈士群雕推定",
        q: "八女投江发生在哪一年？", o: ["1931 年", "1937 年", "1938 年", "1945 年"], a: 2 },
      { id: "cp-0204", name: "八女投江纪念馆", order: 4, x: 0.85, y: 0.2,
        lat: 44.565, lng: 129.6072, cs: "estimated",
        cn: "按江滨公园内纪念馆推定，与上一个点位相距约 340 米",
        q: "八女投江时，八位女战士中年龄最小的是多少岁？",
        o: ["13 岁", "16 岁", "18 岁", "21 岁"], a: 0 },
    ],
  },
  {
    id: "r-03",
    title: "历史廉鉴走廊",
    descr: "沿着古代廉政人物雕塑与清风长廊走一圈，侧重以史为鉴",
    origin: "学校",
    destination: "廉政文化公园",
    distanceKm: 6.8,
    checkpoints: [
      { id: "cp-0301", name: "古代廉政人物雕塑园", order: 1, x: 0.2, y: 0.34,
        lat: 44.568, lng: 129.581, cs: "estimated",
        cn: "示意名，按「学校 → 廉政文化公园」途中推定",
        q: "「悬鱼太守」指的是哪位历史人物？", o: ["公仪休", "羊续", "包拯", "海瑞"], a: 1 },
      { id: "cp-0302", name: "清风长廊", order: 2, x: 0.5, y: 0.6,
        lat: 44.56, lng: 129.594, cs: "estimated",
        cn: "示意名，与上一个点位相距约 1.4 公里",
        q: "公仪休是哪个诸侯国的宰相？", o: ["齐国", "鲁国", "楚国", "魏国"], a: 1 },
      { id: "cp-0303", name: "廉政文化公园", order: 3, x: 0.8, y: 0.36,
        lat: 44.551, lng: 129.61, cs: "estimated",
        cn: "示意名，与上一个点位相距约 1.6 公里",
        q: "本课把「廉洁」的起点归结为什么？", o: ["一份信念", "一本账", "一次表态", "一项制度"], a: 1 },
    ],
  },
];

/**
 * 灌路线模板。已存在就跳过，不覆盖（用户可能改过）。
 *
 * 点位坐标走「两条语句」而不是一条 ON DUPLICATE KEY UPDATE：
 *   ① INSERT IGNORE 保持原语义 —— 行已存在就整行不动；
 *   ② 再单独 UPDATE 那 4 个坐标列，且带上 `coord_source <> 'manual'` 的门槛。
 *
 * 这样做的两个理由：
 *   * 用 ODKU 写「manual 就不覆盖」必须让 coord_source 的赋值排在最后，
 *     因为 ODKU 的 SET 是左到右求值的 —— 太隐晦，读的人稍不留神就写反。
 *   * INSERT IGNORE 本来就填不进已存在行的新列，坐标必须靠 UPDATE 补。
 *
 * `manual` = 有人拿着手机在现场校准过，谁重跑 --keep 都不该把它冲掉。
 */
async function seedGlobal(conn) {
  for (let i = 0; i < ROUTES.length; i += 1) {
    const r = ROUTES[i];
    await conn.execute(
      `INSERT IGNORE INTO routes
         (id, user_id, title, descr, origin, destination, distance_km, is_template, sort_order)
       VALUES (?, NULL, ?, ?, ?, ?, ?, 1, ?)`,
      [r.id, r.title, r.descr, r.origin, r.destination, r.distanceKm, i],
    );
    for (const cp of r.checkpoints) {
      await conn.execute(
        `INSERT IGNORE INTO route_checkpoints
           (id, route_id, name, order_no, x, y, lat, lng, coord_source, coord_note,
            quiz_question, quiz_options, quiz_answer_index)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          cp.id, r.id, cp.name, cp.order, cp.x, cp.y,
          cp.lat, cp.lng, cp.cs, cp.cn ?? null,
          cp.q, JSON.stringify(cp.o), cp.a,
        ],
      );

      await conn.execute(
        `UPDATE route_checkpoints SET lat=?, lng=?, coord_source=?, coord_note=?
          WHERE id = ? AND coord_source <> 'manual'`,
        [cp.lat, cp.lng, cp.cs, cp.cn ?? null, cp.id],
      );
    }
  }
}

// ── 管理后台账号 ─────────────────────────────────────────────
//
// ⚠️ 这里**只提供机制，不含任何口令**。口令由调用方（建库.mjs）
//    从环境变量或 .env 读出来传进来，然后**只以 scrypt 哈希入库**。
//
// 为什么不给个明文默认值图省事：这两个脚本会随 `部署上传.mjs --api` 一起上传到
// 服务器，本地目录日后也可能被推到公开的地方。口令一旦写进源码就再也收不回来了，
// 而它没法像数据库口令那样「改一下就完事」—— 改了源码也改不掉已经流出去的副本。

/**
 * 确保管理员账号存在。幂等，可以反复跑。
 *
 * ⚠️ **已存在时绝不覆盖口令** —— 否则每次 --keep 都会把管理员自己改过的口令
 *    打回原值。要重置口令走 `node db/建库.mjs --reset-admin`，那是个显式动作。
 *
 * ⚠️ 永远不给管理员 seedUser —— 后台账号不该有课表、照片、善举。
 *
 * @param {{username: string, displayName: string, password: string}} cred
 */
async function ensureAdminAccount(conn, cred) {
  const [[row]] = await conn.query("SELECT id, role, is_active FROM users WHERE username = ?", [
    cred.username,
  ]);

  if (row) {
    // 角色被人手工改过 / 被停用过，这里顺手扶正，但不碰口令
    if (row.role !== "admin" || !row.is_active) {
      await conn.execute("UPDATE users SET role = 'admin', is_active = 1 WHERE id = ?", [row.id]);
      return { id: row.id, created: false, fixed: true };
    }
    return { id: row.id, created: false, fixed: false };
  }

  const auth = require("./auth.cjs");
  const hash = await auth.hashPassword(cred.password);
  const [r] = await conn.execute(
    "INSERT INTO users (username, display_name, password_hash, role, is_active) VALUES (?, ?, ?, 'admin', 1)",
    [cred.username, cred.displayName, hash],
  );
  return { id: r.insertId, created: true, fixed: false };
}

/** 重置管理员口令。**显式动作**，只有 `建库.mjs --reset-admin` 会调 */
async function resetAdminPassword(conn, cred) {
  const auth = require("./auth.cjs");
  const hash = await auth.hashPassword(cred.password);
  const [r] = await conn.execute(
    "UPDATE users SET password_hash = ?, role = 'admin', is_active = 1 WHERE username = ?",
    [hash, cred.username],
  );
  if (!r.affectedRows) return false;
  // 口令变了，旧会话一律作废 —— 否则改口令等于没改，老 token 还能继续用
  await conn.execute(
    "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username = ?)",
    [cred.username],
  );
  return true;
}

/**
 * 灌某个学生的数据。
 *
 * 关键：积分不是照抄前端那份写死的 seedPointLog，而是**由实际数据推出来的** ——
 * 有打卡记录才有 checkin 分，有照片才有 photo 分，路线三个点位都打了才有 route 分。
 * 这样 point_logs 永远是对象的忠实镜像，不会出现「照片删了分还在」这种对不上的账。
 *
 * 顺带修了前端两处对不上的账（详见 说明.md）：
 *   1. c-01 标了 done 且写了笔记，但 seedPointLog 里没有对应的 course/note 两笔
 *   2. d-01/d-02/d-04 状态是「已通过」，但审核通过的 60 分没进台账
 */
async function seedUser(conn, userId) {
  const p = schedule.fmt;

  // 先清空这个用户的所有数据，让「演示复位」真的是复位
  await conn.execute("DELETE FROM point_logs WHERE user_id = ?", [userId]);
  await conn.execute("DELETE FROM user_checkpoint_checkins WHERE user_id = ?", [userId]);
  await conn.execute("DELETE FROM photo_keywords WHERE photo_id IN (SELECT id FROM photos WHERE user_id = ?)", [userId]);
  await conn.execute("DELETE FROM photos WHERE user_id = ?", [userId]);
  await conn.execute("DELETE FROM deeds WHERE user_id = ?", [userId]);
  await conn.execute("DELETE FROM import_task_items WHERE task_id IN (SELECT id FROM import_tasks WHERE user_id = ?)", [userId]);
  await conn.execute("DELETE FROM import_tasks WHERE user_id = ?", [userId]);
  // 站内信：先全清、再灌一条固定的欢迎信。
  //
  // ⚠️ 为什么是「清完再灌」而不是只清：消息中心是 1.7 才有的功能，演示动线上要
  //    让人看到「未读红点 → 点开变已读」这一串。只清不灌的话，无论是 建库.mjs
  //    新建的演示账号、还是按了「重置演示数据」之后，消息中心都是空的 ——
  //    功能就在眼前却演不出来。
  await conn.execute("DELETE FROM messages WHERE user_id = ?", [userId]);
  await conn.execute(
    "INSERT INTO messages (user_id, batch_id, kind, title, body) VALUES (?, ?, 'notice', ?, ?)",
    [
      userId,
      "m-" + crypto.randomBytes(5).toString("hex"),
      "欢迎来到消息中心",
      "每次 App 更新、以及老师发布的课程通知，都会出现在这里。没读过的那几条带红点，点开就算已读。",
    ],
  );
  // 打卡记录：虽然 DELETE courses 会级联清掉，但显式删一遍更符合这个块的
  // 「逐个用户态表列清楚」的风格，也免得日后 courses 的外键被改动时无声失效。
  // ⚠️ 漏了这行 → 「重置演示数据」后打卡还在，重复跑自测还会累积脏数据。
  await conn.execute("DELETE FROM course_checks WHERE user_id = ?", [userId]);
  await conn.execute("DELETE FROM courses WHERE user_id = ?", [userId]);

  const logs = [];
  const addLog = (at, kind, refKey, label, value) =>
    logs.push([userId, kind, label, refKey, value, p(at)]);

  // ── 课程 ────────────────────────────────────────────────
  // 这四门按学期第几周排（`once` 走的就是 `dateOf`），挑的是**今天（第 7 周）前后**
  // 的四周，好让「已完成 / 未开始」两种状态同时出现在演示动线上。
  //
  // ⚠️ 星期几不是随便定的，第 6~9 周里有两个雷区必须避开：
  //   ① 国庆假期 10/1~10/7 盖住了第 6 周周二~周日和第 7 周周一~周三 ——
  //      `coursesAt`（`app/src/utils/date.ts:100`）对放假日**直接返回空**，
  //      排进去的课会整门从课表上消失；
  //   ② 10-10（第 7 周周六）是换天补课日，那天按周三的课表上，而一次性课程比的是
  //      **自然**星期几（同文件 `:107`），排在那里同样匹配不上。
  //   所以第 7 周只剩 10-08(四) / 10-09(五) / 10-11(日) 这三天可用。
  const c1 = once(6, 1, 14, 0); // 《准则》解读，已完成、有笔记（第 6 周周一 09-28）
  const c2 = once(7, 4, 10, 0); // 第 7 周周四 10-08 —— 原来的周二会落进国庆假期
  const c3 = once(8, 6, 9, 0, 180); // 现场教学，关联 r-01（第 8 周周六 10-17，未来）
  const c4 = once(9, 3, 15, 0, 60); // 第 9 周周三 10-21，未来

  const oneOff = [
    ["c-01", "《中国共产党廉洁自律准则》解读", "张明", "文科楼 报告厅", "理论", c1, 1,
      "准则八条、四个必须。老师反复强调一句：标准不是给纪检看的，是给自己照着做的。记下来提醒自己——评助学金那一栏，只写真实的困难。"],
    ["c-02", "勤廉榜样案例教学：张富清", "李红", "文科楼 305", "案例", c2, 0, null],
    ["c-03", "「清风课堂」现场教学 · 市廉洁教育基地", "王志远", "市廉洁教育基地", "实践", c3, 0, null],
    ["c-04", "微党课：树立正确政绩观", "线上课程", "线上（学习通）", "微党课", c4, 0, null],
  ];

  for (const [id, title, teacher, place, category, t, done, note] of oneOff) {
    await conn.execute(
      `INSERT INTO courses
         (id, user_id, title, teacher, place, category, source,
          schedule_kind, start_at, end_at, note, done, route_id)
       VALUES (?,?,?,?,?,?,'manual','once', ?,?,?,?,?)`,
      [id, userId, title, teacher, place, category, p(t.start), p(t.end), note, done, id === "c-03" ? "r-01" : null],
    );
  }

  // 已完成的一次性课程 → 完成分；有笔记 → 笔记分
  addLog(c1.end, "course", "c-01", "完成课程 · 《中国共产党廉洁自律准则》解读", 10);
  addLog(c1.end, "note", "c-01", "撰写学习笔记 · 《中国共产党廉洁自律准则》解读", 5);

  // ── 周期性专业课（相当于从教务系统导入的）────────────────
  const weekly = [
    ["c-11", "高等数学（上）", "王××", "综合楼 A305", 1, 1, 2, 1, 16, "all"],
    ["c-12", "大学英语（二）", "刘××", "外语楼 B201", 1, 3, 4, 1, 16, "all"],
    ["c-13", "线性代数", "吴××", "综合楼 A201", 2, 1, 2, 9, 16, "all"],
    ["c-14", "数据结构", "陈××", "计算机楼 302", 2, 5, 6, 1, 16, "all"],
    ["c-15", "思想道德与法治", "赵××", "文科楼 105", 3, 3, 4, 1, 16, "all"],
    ["c-16", "大学物理", "孙××", "理科楼 401", 3, 5, 6, 1, 8, "all"],
    ["c-17", "体育（篮球）", "周××", "体育馆", 3, 7, 8, 1, 16, "even"],
    ["c-18", "概率论与数理统计", "郑××", "综合楼 A308", 4, 1, 2, 1, 16, "all"],
    ["c-19", "大学英语（二）听力", "刘××", "外语楼 语音室 3", 4, 5, 6, 1, 16, "odd"],
    ["c-20", "程序设计实验", "陈××", "计算机楼 机房 5", 5, 3, 4, 1, 16, "all"],
    ["c-21", "中国近现代史纲要", "钱××", "文科楼 203", 5, 5, 6, 1, 16, "all"],
  ];

  for (const [id, title, teacher, place, wd, sp, ep, sw, ew, wt] of weekly) {
    await conn.execute(
      `INSERT INTO courses
         (id, user_id, title, teacher, place, category, source,
          schedule_kind, weekday, start_period, end_period, start_week, end_week, week_type)
       VALUES (?,?,?,?,?,'专业课','imported', 'weekly',?,?,?,?,?,?)`,
      [id, userId, title, teacher, place, wd, sp, ep, sw, ew, wt],
    );
  }

  // ── 打卡（走完 r-01 的三个点位，9 天前）────────────────────
  const checkinTimes = { "cp-0101": daysAgo(9, 9, 42), "cp-0102": daysAgo(9, 10, 26), "cp-0103": daysAgo(9, 11, 8) };
  const cpNames = { "cp-0101": "清风广场", "cp-0102": "廉政教育展厅", "cp-0103": "警钟长鸣厅" };

  for (const [cpId, at] of Object.entries(checkinTimes)) {
    await conn.execute(
      "INSERT INTO user_checkpoint_checkins (user_id, checkpoint_id, checked_at) VALUES (?,?,?)",
      [userId, cpId, p(at)],
    );
    addLog(at, "checkin", cpId, `打卡 · ${cpNames[cpId]}`, 15);
    addLog(new Date(at.getTime() + 60000), "quiz", cpId, `点位问答答对 · ${cpNames[cpId]}`, 10);
  }
  addLog(daysAgo(9, 12, 5), "route", "r-01", "完成路线 · 廉洁教育基地一日行", 50);

  // ── 影集（三张，对应上面三个点位；另有一张属于 r-02）──────
  const photos = [
    ["p-01", 0, "市廉洁教育基地 · 正门", "在廉洁教育基地学习张富清先进事迹", ["榜样", "清风"], "r-01", "廉洁教育基地一日行", "cp-0101", daysAgo(9, 9, 42), "清风广场"],
    ["p-02", 1, "廉政教育展厅 · 展板", "展厅里关于「悬鱼太守」羊续的展板，第一次知道这个故事", ["廉鉴", "家风"], "r-01", "廉洁教育基地一日行", "cp-0102", daysAgo(9, 10, 26), "廉政教育展厅"],
    ["p-03", 2, "警钟长鸣厅 · 入口", "反面案例这一厅看得最久，墙上那句话记了很久", ["警示"], "r-01", "廉洁教育基地一日行", "cp-0103", daysAgo(9, 11, 8), "警钟长鸣厅"],
    ["p-04", 3, "八女投江纪念碑", "碑身刻着「八女英魂光照千秋」", ["榜样", "清风"], "r-02", "红色廉韵走廊", "cp-0203", daysAgo(22, 14, 51), "八女投江纪念碑"],
  ];

  for (const [id, seed, label, caption, kws, rId, rTitle, cpId, at, place] of photos) {
    await conn.execute(
      `INSERT INTO photos
         (id, user_id, data_url, caption, route_id, route_title, checkpoint_id, taken_at, place_name, watermarked)
       VALUES (?,?,?,?,?,?,?,?,?,1)`,
      [id, userId, demoPhoto(seed, label), caption, rId, rTitle, cpId, p(at), place],
    );
    for (let k = 0; k < kws.length; k += 1) {
      await conn.execute(
        "INSERT IGNORE INTO photo_keywords (photo_id, keyword, sort_order) VALUES (?,?,?)",
        [id, kws[k], k],
      );
    }
    addLog(new Date(at.getTime() + 3600000), "photo", id, `上传现场照片 · ${place}`, 8);
  }

  // ── 好人好事 ─────────────────────────────────────────────
  const deeds = [
    ["d-01", daysAgo(9, 0, 0), "市廉洁教育基地", "志愿服务", "已通过",
      "参观结束往外走的时候，看到展厅外的绿化带里散着几个矿泉水瓶和几张宣传单，就顺手捡了扔进分类桶。同行的一位老大爷也一起捡，聊了两句，他说他每周都来这边散步顺便看看。",
      "r-01", "廉洁教育基地一日行", null],
    ["d-02", daysAgo(6, 0, 0), "图书馆三楼自习区", "拾金不昧", "已通过",
      "在自习桌上捡到一个卡包，里面有校园卡和几十块现金。在原地等了大概二十分钟没等到人，就交到了一楼服务台并留了联系方式，后来失主加微信说了谢谢。",
      null, null, null],
    ["d-03", daysAgo(2, 0, 0), "本班班级群", "廉洁自律", "待审核",
      "这学期的班费收了一个多月，明细一直没公示过，群里也没人问。我找生活委员一起把收支整理成表发到了群里，顺手把上个月剩下一百七十多块的转结说明也写清楚了。",
      null, null, null],
    ["d-04", daysAgo(15, 0, 0), "宿舍楼三号楼", "助人为乐", "已通过",
      "室友脚崴了行动不便，帮他从食堂带了两周的饭，顺便帮他把实验报告的打印件也一起带了。",
      null, null, null],
  ];

  for (const [id, at, place, type, status, description, rId, rTitle, witness] of deeds) {
    await conn.execute(
      `INSERT INTO deeds
         (id, user_id, deed_date, place, type, description,
          related_route_id, related_route_title, witness, award_points, status, reviewed_at)
       VALUES (?,?,?,?,?,?,?,?,?,20,?,?)`,
      [id, userId, ymd(at), place, type, description, rId, rTitle, witness, status,
       status === "待审核" ? null : p(new Date(at.getTime() + 86400000))],
    );
    // 已通过的才结算。前端漏了这一步，这里补上
    if (status === "已通过") {
      addLog(new Date(at.getTime() + 86400000), "deed", id, `好人好事审核通过 · ${type}`, 20);
    }
  }

  // ── 积分明细，最后统一写 ──────────────────────────────────
  for (const [uid2, kind, label, refKey, value, at] of logs) {
    await conn.execute(
      `INSERT IGNORE INTO point_logs (user_id, kind, label, ref_key, value, created_at)
       VALUES (?,?,?,?,?,?)`,
      [uid2, kind, label, refKey, value, at],
    );
  }

  return logs.length;
}

// ── 全校班级建档 ─────────────────────────────────────────────
//
// 41 个专业 × 25/26 两个年级 × 每专业每级 30 个班 = 2460 行。
//
// ⚠️ **一次性播种**：只要库里存在任何 `cls-seed-%` 行就整段跳过。
//    不能做成每次 --keep 都补齐 —— 管理员在后台删掉的班会被下一次部署
//    悄悄灌回来，等于删不掉。
//
// ⚠️ id 固定成 `cls-seed-<年级>-<专业序号>-<班号>`，不参与业务判重
//    （判重一律看四元组唯一键），只是让重复执行可识别、日志可对照。
//
// ⚠️ 用 INSERT IGNORE：迁移前管理员可能已手工建过同样的班（同四元组、
//    不同 id），那种行不该让整个播种失败。跳过多少行看 affectedRows。
const CLASS_GRADES = [25, 26];
const CLASSES_PER_MAJOR = 30;
const CLASS_INSERT_CHUNK = 300; // 每块 300 行，单条 SQL 不至于太长

async function seedClasses(conn) {
  const [[seen]] = await conn.query(
    "SELECT 1 AS n FROM classes WHERE id LIKE 'cls-seed-%' LIMIT 1",
  );
  if (seen) return { inserted: 0, skipped: true };

  const rows = [];
  let majorNo = 0;
  for (const college of COLLEGES) {
    for (const major of college.majors) {
      majorNo += 1;
      const no = String(majorNo).padStart(2, "0");
      for (const gradeNo of CLASS_GRADES) {
        for (let classNo = 1; classNo <= CLASSES_PER_MAJOR; classNo += 1) {
          rows.push([
            `cls-seed-${gradeNo}-${no}-${String(classNo).padStart(2, "0")}`,
            gradeNo,
            classNo,
            college.name,
            major,
          ]);
        }
      }
    }
  }

  let inserted = 0;
  await conn.beginTransaction();
  try {
    for (let i = 0; i < rows.length; i += CLASS_INSERT_CHUNK) {
      const chunk = rows.slice(i, i + CLASS_INSERT_CHUNK);
      const values = chunk.map(() => "(?,?,?,?,?)").join(",");
      const [r] = await conn.query(
        `INSERT IGNORE INTO classes (id, grade_no, class_no, college, major)
         VALUES ${values}`,
        chunk.flat(),
      );
      inserted += r.affectedRows;
    }
    await conn.commit();
  } catch (e) {
    await conn.rollback();
    throw e;
  }

  return { inserted, skipped: false };
}

module.exports = {
  seedGlobal,
  seedUser,
  seedClasses,
  demoPhoto,
  termStart,
  dateOf,
  daysAgo,
  ymd,
  newId,
  ensureAdminAccount,
  resetAdminPassword,
};
