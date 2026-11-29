/**
 * 好人好事（**学生端只读 + 提交**）。
 *
 * 两段式：提交时是「待审核」，不计分；审核通过才结算 20 分，幂等键是善举 id。
 *
 * ⚠️ 这里**没有审核接口**，这是刻意的。学生端原来有个「演示用：模拟审核通过」
 *    按钮直接调 POST /api/deeds/:id/review，等于任何登录用户都能给自己盖一个
 *    「已通过」并拿到 20 分 —— 那正是本文档「已知的限制」里挂着的待办。
 *    现在审核一律走管理后台：POST /api/admin/deeds/:id/review，
 *    由 auth.requireAdmin 把关（见 api/admin.cjs）。学生提交后只能等。
 */
const db = require("../db.cjs");
const auth = require("../auth.cjs");
const S = require("../serialize.cjs");
const { str, pick, bad, notFound, newId } = require("../http.cjs");

const TYPES = ["助人为乐", "拾金不昧", "志愿服务", "廉洁自律", "其他"];
const MIN_DESC = 10;

/** 关联对象存在性校验 + 标题快照 */
async function resolveLinks(body) {
  const out = { courseId: null, courseTitle: null, routeId: null, routeTitle: null, photoId: null };

  if (body.relatedCourseId) {
    const c = await db.one("SELECT id, title FROM courses WHERE id = ?", [String(body.relatedCourseId)]);
    if (!c) throw bad("关联的课程不存在");
    out.courseId = c.id;
    out.courseTitle = c.title;
  }
  if (body.relatedRouteId) {
    const r = await db.one("SELECT id, title FROM routes WHERE id = ?", [String(body.relatedRouteId)]);
    if (!r) throw bad("关联的路线不存在");
    out.routeId = r.id;
    out.routeTitle = r.title;
  }
  if (body.photoId) {
    const p = await db.one("SELECT id FROM photos WHERE id = ?", [String(body.photoId)]);
    if (!p) throw bad("关联的照片不存在");
    out.photoId = p.id;
  }
  return out;
}

async function list(req) {
  const u = await auth.requireUser(req);
  const rows = await db.many(
    "SELECT * FROM deeds WHERE user_id = ? ORDER BY deed_date DESC, created_at DESC",
    [u.id],
  );
  return rows.map(S.deed);
}

async function get(req, { id }) {
  const u = await auth.requireUser(req);
  const row = await db.one("SELECT * FROM deeds WHERE id = ? AND user_id = ?", [id, u.id]);
  if (!row) throw notFound("记录不存在");
  return S.deed(row);
}

async function create(req, _params, body) {
  const u = await auth.requireUser(req);

  const date = str(body, "date", { max: 10, label: "日期" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw bad("日期格式应为 YYYY-MM-DD");

  const links = await resolveLinks(body);
  const id = newId("d");

  await db.run(
    `INSERT INTO deeds
       (id, user_id, deed_date, place, type, description,
        related_course_id, related_course_title, related_route_id, related_route_title,
        witness, photo_id, award_points, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,20,'待审核')`,
    [
      id,
      u.id,
      date,
      str(body, "place", { max: 200, label: "地点" }),
      pick(body, "type", TYPES),
      str(body, "description", { min: MIN_DESC, max: 5000, label: "事迹描述" }),
      links.courseId, links.courseTitle, links.routeId, links.routeTitle,
      str(body, "witness", { required: false, max: 100, label: "见证人" }),
      links.photoId,
    ],
  );

  return get(req, { id });
}

module.exports = { list, get, create };
