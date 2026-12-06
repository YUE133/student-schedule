/**
 * API 总装。
 *
 * 所有接口都挂在 /api/ 下，与静态站点**同源同端口**（8082）。
 * 这样做的三个好处：
 *   1. 不需要 CORS，也就没有预检请求和 cookie 跨域那些麻烦
 *   2. 不用再开一个端口，不用动 UFW（这台机器上 UFW 是唯一的闸门，
 *      每开一个端口都是一次风险，详见 服务器运维/宝塔说明.md）
 *   3. 前端只要用相对路径 /api/xxx，部署到哪都不用改配置
 *
 * 约定：handler 统一是 async (req, params, body) => 返回值，
 * 返回值直接 JSON 化；抛 HttpError 得到对应状态码，抛别的就是 500。
 */
const db = require("./db.cjs");
const auth = require("./auth.cjs");
const { makeRouter, sendJson, readJson, HttpError } = require("./http.cjs");
const seed = require("./seed.cjs");

const authApi = require("./api/auth.cjs");
const meApi = require("./api/me.cjs");
const classApi = require("./api/classes.cjs");
const courses = require("./api/courses.cjs");
const trails = require("./api/trails.cjs");
const photos = require("./api/photos.cjs");
const deeds = require("./api/deeds.cjs");
const imports = require("./api/imports.cjs");
const messages = require("./api/messages.cjs");
const dorm = require("./api/dorm.cjs");
const admin = require("./api/admin.cjs");

const router = makeRouter();

// ── 健康检查，部署脚本用它确认服务真的活着（不只是端口开着）──
router.get("/api/health", async () => {
  await db.ping();
  return { ok: true, time: new Date().toISOString() };
});

// ── 登录 ────────────────────────────────────────────────────
router.post("/api/auth/register", authApi.register);
router.post("/api/auth/login", authApi.login);
router.post("/api/auth/logout", authApi.logout);
router.get("/api/auth/me", authApi.me);
// ⚠️ 必须是 POST。下面 HAS_BODY 只收 POST/PATCH/PUT —— DELETE 请求读不到 body，
//    而注销要传密码做二次确认。改成 router.delete 会让密码永远传不进来。
router.post("/api/auth/delete-account", authApi.deleteAccount);

// ── 班级（只读、公开）────────────────────────────────────────
// ⚠️ **故意不鉴权**：注册页要在账号建出来之前拿到班级列表，那一刻没有 token。
//    班级名 / 学院名不是秘密（贴在教学楼门口的东西）。能**改**班级的是
//    /api/admin/classes 那一组，全部 requireAdmin。
router.get("/api/classes", classApi.list);

// ── 我的 ────────────────────────────────────────────────────
router.get("/api/me", meApi.summary);
router.get("/api/me/points", meApi.pointList);
// 改个人资料（姓名 / 学号 / 班级 / 学院）。用 PATCH —— 这是「改几个字段」，
// 不是「做一次动作」，和 courses/:id 那条同属一类。
router.patch("/api/me", meApi.update);

// ── 课程 ────────────────────────────────────────────────────
router.get("/api/courses", courses.list);
router.post("/api/courses", courses.create);
router.get("/api/courses/:id", courses.get);
router.patch("/api/courses/:id", courses.patch);
router.delete("/api/courses/:id", courses.remove);
// 「确认上完」按天打卡。两条都用 POST：HAS_BODY 只收 POST/PATCH/PUT，
// DELETE 读不到 body，而这里要传 date。取消做成独立的 /cancel 而不是
// DELETE .../:date —— 形状对称，前端两个方法也对称，比拼路径省心。
router.post("/api/courses/:id/check-in", courses.checkIn);
router.post("/api/courses/:id/check-in/cancel", courses.cancelCheckIn);
// 重置课表：清空**自己**的全部课程（含打卡与导入记录，积分保留）。
// 用 POST 而不是 DELETE —— 这是「做一次动作」，也没有一个 id 可删；
// `DELETE /api/courses/:id` 那条才是「删列表里某一门」。
// ⚠️ `reset` 这个字面段不会和课程 id 撞：课程 id 全是 `c-` 开头的短 id。
router.post("/api/courses/reset", courses.reset);

// ── 实践路线与打卡 ──────────────────────────────────────────
router.get("/api/routes", trails.list);
router.get("/api/routes/:id", trails.get);
router.post("/api/routes/:rid/checkpoints/:cid/checkin", trails.checkin);

// ── 影集 ────────────────────────────────────────────────────
router.get("/api/photos", photos.list);
router.post("/api/photos", photos.create);
router.get("/api/photos/:id", photos.get);
router.delete("/api/photos/:id", photos.remove);

// ── 好人好事 ────────────────────────────────────────────────
// ⚠️ 这里**只有**读和提交。原来那条 `POST /api/deeds/:id/review`（学生自审、
//    自己给自己加 20 分）已整个删除，审核收归到下面的管理后台。
//    前端 DeedsPage 上的「模拟审核通过」按钮同步去掉了。
router.get("/api/deeds", deeds.list);
router.post("/api/deeds", deeds.create);
router.get("/api/deeds/:id", deeds.get);

// ── 寝室值日 ────────────────────────────────────────────────
// ⚠️ `/api/dorm/me` 必须注册在 `/api/dorm/:id` **之前**：makeRouter 按注册顺序
//    匹配，反过来 `me` 会被当成一个寝室 id。
router.get("/api/dorm/me", dorm.me);
router.post("/api/dorm/join", dorm.join);
router.post("/api/dorm", dorm.create);
router.get("/api/dorm/:id", dorm.detail);
router.post("/api/dorm/:id/leave", dorm.leave);
router.post("/api/dorm/:id/members/remove", dorm.removeMember);
router.patch("/api/dorm/:id/schedule", dorm.schedule);
router.post("/api/dorm/:id/checkin", dorm.checkin);
router.post("/api/dorm/:id/review", dorm.review);
// 照片单独取：列表只发 hasPhotos，避免一次详情带上几十 MB 的 base64
router.get("/api/dorm/:id/checkins/:checkinId/photos", dorm.photosOf);

// P2：换值日 / 群聊 / 排行 / 周报
router.post("/api/dorm/:id/swap", dorm.createSwap);
router.post("/api/dorm/:id/swap/respond", dorm.respondSwap);
router.post("/api/dorm/:id/messages/list", dorm.listMessages);
router.post("/api/dorm/:id/messages", dorm.sendMessage);
router.get("/api/dorm/:id/rank", dorm.rank);
router.get("/api/dorm/:id/reports", dorm.listReports);

// ── 课程表导入 ──────────────────────────────────────────────
router.get("/api/import-tasks", imports.list);
router.post("/api/import-tasks", imports.create);
router.get("/api/import-tasks/:id", imports.get);
router.patch("/api/import-tasks/:id", imports.patch);
router.post("/api/import-tasks/:id/commit", imports.commit);
router.delete("/api/import-tasks/:id", imports.remove);

// ── 站内信 ──────────────────────────────────────────────────
// 消息由**服务器**产生（管理员在后台发 / 发版脚本自动广播），所以这一组
// 刻意**不参与「仅本机」分流** —— 前端的 messageApi 永远请求网络，
// 理由见 app/src/api/index.ts。
//
// 标记已读用 POST 而不是 PATCH：它不需要请求体，POST 的语义反而更贴切
// （这是「做一次动作」，不是「改字段」），也和 routes 的 checkin 写法一致。
router.get("/api/messages", messages.list);
router.post("/api/messages/:id/read", messages.markRead);
router.post("/api/messages/read-all", messages.markAllRead);

// ── 管理后台 ────────────────────────────────────────────────
//
// 每个 handler 的第一句都是 auth.requireAdmin(req)（在 api/admin.cjs 内部），
// 所以这一组整体是「登录 + role='admin'」才能进。没登录给 401、
// 登录了但不是管理员给 **403** —— 403 才不会把误入的学生清 token 踢下线。
//
// ⚠️ 删用户 / 改路线一律走 **POST/PATCH 不走 DELETE**：
//    要带确认文本，而 HAS_BODY（下面那行）只含 POST/PATCH/PUT，
//    DELETE 的请求体根本读不进来，confirm 会静默变成 undefined。
//    不需要 body 的（删照片、下架课程、删导入记录）才用 DELETE。
router.get("/api/admin/stats", admin.stats);

// ⚠️ 这一组里 userList / userGet / userResetPassword / userCoursesReset 是
//    **管理员与班级管理员共用**的：handler 内部用 scopeOf() 把班管的范围锁在本班
//    （见 api/admin.cjs）。其余几条（停用、删除、改角色）仍然只有管理员能做。
router.get("/api/admin/users", admin.userList);
router.get("/api/admin/users/:id", admin.userGet);
router.post("/api/admin/users/:id/active", admin.userSetActive);
router.post("/api/admin/users/:id/password", admin.userResetPassword);
router.post("/api/admin/users/:id/delete", admin.userRemove);
// 设置 / 撤销班级管理员。**只有管理员能用** —— 班管不能任命别的班管。
router.post("/api/admin/users/:id/role", admin.userSetRole);
// 清空某个学生的课表：课程、打卡、导入记录一并清掉，**积分和账号都保留**。
// 走 POST 带 confirm（敲一遍目标登录名），理由同上。
router.post("/api/admin/users/:id/courses/reset", admin.userCoursesReset);

// ── 班级管理（只有管理员）────────────────────────────────────
// 学生端看的是公开的 GET /api/classes（只读）。这一组是增删改。
// ⚠️ 路径段是 `classes` 不是 `courses`，两者不会互相吃掉。
router.get("/api/admin/classes", admin.classList);
router.post("/api/admin/classes", admin.classCreate);
router.patch("/api/admin/classes/:id", admin.classPatch);
router.delete("/api/admin/classes/:id", admin.classRemove);

router.get("/api/admin/deeds", admin.deedList);
router.post("/api/admin/deeds/:id/review", admin.deedReview);

router.get("/api/admin/courses", admin.courseList);
router.delete("/api/admin/courses/:id", admin.courseRemove);
// 一键清空**全体学生**的课表。最重的一次写操作，所以要原样敲对固定短语才放行
// （短语常量在 api/admin.cjs 的 RESET_ALL_PHRASE，前端抄一份 —— 前端那道不算数）。
// ⚠️ 与上面那条 `:id` 不冲突：方法不同（POST vs DELETE），且没有 POST /api/admin/courses/:id。
router.post("/api/admin/courses/reset-all", admin.courseResetAll);

router.get("/api/admin/photos", admin.photoList);
router.get("/api/admin/photos/:id", admin.photoGet);
router.delete("/api/admin/photos/:id", admin.photoRemove);

router.get("/api/admin/import-tasks", admin.importList);
router.delete("/api/admin/import-tasks/:id", admin.importRemove);

// ⚠️ 路线**只读 + 改基础字段**，故意没有 DELETE —— 删一条模板会级联抹掉
//    学生在这条路线上的打卡记录，而积分不回收。理由详见 api/admin.cjs 的 routePatch。
router.get("/api/admin/routes", admin.routeList);
router.patch("/api/admin/routes/:id", admin.routePatch);

// 寝室长看板：所有寝室 + 本周值日统计（不返回照片）
router.get("/api/admin/dorms", admin.dormList);

// 站内信：发送 / 列表（按批次聚合）/ 撤回
// ⚠️ 撤回用 DELETE 是对的 —— 参数在路径上，不需要请求体（见 admin.cjs 文件头约束 2）
router.get("/api/admin/messages", admin.messageList);
router.post("/api/admin/messages", admin.messageSend);
router.delete("/api/admin/messages/:batchId", admin.messageRemove);

// ── 演示复位：把自己那份数据恢复成初始状态 ──────────────────
router.post("/api/demo/reset", async (req) => {
  const u = await auth.requireUser(req);
  return db.tx(async (conn) => {
    const n = await seed.seedUser(conn, u.id);
    void n;
    return { ok: true };
  });
});

/** 需要读 body 的方法 */
const HAS_BODY = new Set(["POST", "PATCH", "PUT"]);

/**
 * 处理一个 /api/ 请求。
 * @returns {boolean} true = 已经处理并响应；false = 不是 API 请求，交回静态服务器
 */
async function handle(req, res) {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    sendJson(res, 400, { error: "请求路径不合法" });
    return true;
  }

  if (!pathname.startsWith("/api/")) return false;

  // 尾斜杠容错：/api/courses/ 与 /api/courses 等价
  if (pathname.length > 5 && pathname.endsWith("/")) pathname = pathname.slice(0, -1);

  const { handler, params, allowed } = router.match(req.method, pathname);

  if (!handler) {
    if (allowed.size) {
      res.setHeader("Allow", [...allowed, "OPTIONS"].join(", "));
      sendJson(res, 405, { error: `该地址不支持 ${req.method}` });
    } else {
      sendJson(res, 404, { error: "接口不存在" });
    }
    return true;
  }

  try {
    const body = HAS_BODY.has(req.method) ? await readJson(req) : {};
    const data = await handler(req, params || {}, body);
    sendJson(res, 200, data);
  } catch (e) {
    if (e instanceof HttpError) {
      // 异常可以自带响应头（目前只有 429 的 Retry-After 用它，见 src/limit.cjs）。
      // ⚠️ 必须在 sendJson 之前设 —— writeHead 之后再 setHeader 会直接抛
      if (e.headers && !res.headersSent) {
        for (const [k, v] of Object.entries(e.headers)) res.setHeader(k, v);
      }
      sendJson(res, e.status, { error: e.message });
    } else {
      // 非预期错误：日志里留全栈，但只给客户端一句话，不外泄内部结构
      console.error(`[api] ${req.method} ${pathname} 出错：`, e);
      sendJson(res, 500, { error: "服务器内部错误" });
    }
  }
  return true;
}

module.exports = { handle, router };
