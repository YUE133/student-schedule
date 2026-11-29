/**
 * 影集。
 *
 * 前端现在把 base64 dataURL 整个塞进 localStorage，而 localStorage 上限约 5MB，
 * 一张压缩后的照片约 400KB，也就是十来张就写满、setItem 抛异常、全站白屏。
 * 搬到服务端是这一轮最实在的收益。
 *
 * 代价：data_url 是 LONGTEXT，库里存的是 base64 文本，比二进制大 33%。
 * 生产环境应该换对象存储只存 URL。这个规模先不折腾。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const S = require("../serialize.cjs");
const { award } = require("../points.cjs");
const { str, bad, notFound, newId } = require("../http.cjs");

const MAX_KEYWORDS = 6;

/** 把标签写进子表。前端限制最多 6 个 */
async function saveKeywords(conn, photoId, keywords) {
  const list = Array.isArray(keywords)
    ? [...new Set(keywords.map((k) => String(k).trim()).filter(Boolean))].slice(0, MAX_KEYWORDS)
    : [];
  for (let i = 0; i < list.length; i += 1) {
    await conn.execute(
      "INSERT IGNORE INTO photo_keywords (photo_id, keyword, sort_order) VALUES (?, ?, ?)",
      [photoId, list[i].slice(0, 50), i],
    );
  }
  return list;
}

async function keywordsOf(photoIds) {
  if (!photoIds.length) return new Map();
  const rows = await db.many(
    `SELECT photo_id, keyword FROM photo_keywords
      WHERE photo_id IN (${photoIds.map(() => "?").join(",")})
      ORDER BY photo_id, sort_order`,
    photoIds,
  );
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.photo_id)) map.set(r.photo_id, []);
    map.get(r.photo_id).push(r.keyword);
  }
  return map;
}

async function list(req) {
  const u = await auth.requireUser(req);
  const rows = await db.many(
    "SELECT * FROM photos WHERE user_id = ? ORDER BY taken_at DESC, created_at DESC",
    [u.id],
  );
  const kw = await keywordsOf(rows.map((r) => r.id));
  return rows.map((r) => S.photo(r, kw.get(r.id)));
}

async function get(req, { id }) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM photos WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("照片不存在");
  const kw = await keywordsOf([row.id]);
  return S.photo(row, kw.get(row.id));
}

async function create(req, _params, body) {
  const u = await auth.requireUser(req);

  const dataUrl = str(body, "dataUrl", { max: 12 * 1024 * 1024, label: "图片数据" });
  if (!/^data:image\//.test(dataUrl)) throw bad("dataUrl 必须是 data:image/ 开头的图片");

  const takenAt = new Date(body.takenAt || Date.now());
  if (Number.isNaN(takenAt.getTime())) throw bad("takenAt 不是合法时间");

  // 关联的路线/点位要校验存在，并且顺手把路线标题快照下来 ——
  // 路线以后改名了，老照片仍然显示当时那个名字
  let routeTitle = null;
  const routeId = body.routeId ? String(body.routeId) : null;
  if (routeId) {
    const r = await db.one("SELECT title FROM routes WHERE id = ?", [routeId]);
    if (!r) throw bad("关联的路线不存在");
    routeTitle = r.title;
  }

  const checkpointId = body.checkpointId ? String(body.checkpointId) : null;
  if (checkpointId) {
    const c = await db.one("SELECT id FROM route_checkpoints WHERE id = ?", [checkpointId]);
    if (!c) throw bad("关联的点位不存在");
  }

  const id = newId("p");
  const p = (n) => String(n).padStart(2, "0");
  const takenStr =
    `${takenAt.getFullYear()}-${p(takenAt.getMonth() + 1)}-${p(takenAt.getDate())} ` +
    `${p(takenAt.getHours())}:${p(takenAt.getMinutes())}:${p(takenAt.getSeconds())}`;

  await db.tx(async (conn) => {
    await conn.execute(
      `INSERT INTO photos
         (id, user_id, data_url, caption, route_id, route_title, checkpoint_id,
          taken_at, place_name, watermarked)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [
        id,
        u.id,
        dataUrl,
        str(body, "caption", { required: false, max: 500, label: "说明" }) || "现场留影",
        routeId,
        routeTitle,
        checkpointId,
        takenStr,
        str(body, "placeName", { required: false, max: 200, label: "地点" }) || "未标注地点",
        body.watermarked ? 1 : 0,
      ],
    );
    await saveKeywords(conn, id, body.keywords);
    // 幂等键就是照片 id：一张照片只加一次分
    await award(conn, u.id, "photo", id, `上传现场照片 · ${body.placeName || "未标注地点"}`);
  });

  return get(req, { id });
}

/** 删照片。同样不回收积分，理由见 courses.remove */
async function remove(req, { id }) {
  const u = await auth.requireUser(req);
  const r = await db.run("DELETE FROM photos WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!r.affectedRows) throw notFound("照片不存在");
  return { ok: true };
}

module.exports = { list, get, create, remove };
