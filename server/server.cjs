/**
 * 清风润校园 · 站点入口
 *
 * 一个进程同时干两件事：
 *   /api/*  → 交给 src/app.cjs 的 API 路由
 *   其余     → 发 www/ 下的静态文件（Vite 产物）
 *
 * 为什么合成一个进程而不是拆两个服务：
 *   - 同源，前端用相对路径 /api/xxx 即可，不需要 CORS、不需要配 baseURL
 *   - 不用多开端口，也就不用动 UFW（这台机器上 UFW 是唯一的闸门）
 *
 * 目录布局（注意 www/ 和代码是分开的）：
 *   /opt/qingfeng/
 *     server.cjs        本文件
 *     src/              API 代码
 *     node_modules/     mysql2
 *     package.json
 *     .env              DB 口令，权限 600，不进 git
 *     www/              前端静态产物 ← 部署时只替换这一层
 *
 * 这样部署脚本每次只动 www/，不会把 node_modules 冲掉、不用重装依赖。
 *
 * 用法：node server.cjs             （默认 8082）
 *       PORT=9000 node server.cjs   （换端口）
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

const config = require("./src/config.cjs");
const app = require("./src/app.cjs");
const db = require("./src/db.cjs");
const { startDormJobs } = require("./src/dorm-jobs.cjs");

const PORT = config.port;
const HOST = config.host;
const ROOT = config.wwwRoot;

// 只认这几种类型，够这个站点用；其余按二进制流发出去
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  // 下载页上那两份使用说明（dist/download/user-guide*.docx，由 app/scripts/
  // 发布APK.mjs 拷进来）。不写这一条也能下 —— 会落到下面的二进制流兜底 ——
  // 但既然知道是什么类型，就写清楚。
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  // 端侧 OCR 的中文语言包。它本身是训练数据、不是文本流，写 octet-stream 最贴切 ——
  // 前端是 fetch 下来喂给 tesseract 的，不靠 Content-Type 判断。
  ".traineddata": "application/octet-stream",
};

// 值得压缩的类型。演示时评委多半用手机流量看，主包 228KB → gzip 后 75KB
//
// ⚠️ `.traineddata` 在列表里是**必须的**：语言包落盘时是解压态（2,471,033 B），
//    压缩后 1,718,768 B —— 差 750 KB，正是手机流量下那条路能不能走完的区别。
//    为什么落盘是解压态、而不是直接发那个 .gz，见 app/scripts/准备OCR资源.mjs 的长注释：
//    安卓打包链会把 assets 里的 .gz 解压改名，所以两个平台只能统一用不带 .gz 的名字，
//    网页版这边就得由服务端现场压回去。
const COMPRESSIBLE = new Set([
  ".html",
  ".css",
  ".js",
  ".mjs",
  ".json",
  ".svg",
  ".txt",
  ".map",
  ".traineddata",
]);

function send(res, code, headers, body) {
  res.writeHead(code, headers);
  res.end(body);
}

const plain = (msg) => ({ "Content-Type": "text/plain; charset=utf-8" });

const server = http.createServer(async (req, res) => {
  // API 优先。返回 true 表示已经响应过了
  try {
    if (await app.handle(req, res)) return;
  } catch (e) {
    // app.handle 自己会兜住业务异常，走到这里说明是更外层的意外
    console.error("[server] API 处理失败：", e);
    if (!res.headersSent) send(res, 500, { "Content-Type": "application/json; charset=utf-8" }, '{"error":"服务器内部错误"}');
    return;
  }

  if (req.method !== "GET" && req.method !== "HEAD") {
    return send(res, 405, { ...plain("Method Not Allowed"), Allow: "GET, HEAD" }, "Method Not Allowed");
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch {
    return send(res, 400, plain("Bad Request"), "Bad Request");
  }

  if (pathname === "/" || pathname.endsWith("/")) pathname += "index.html";

  // 防目录穿越：解析后必须仍在 ROOT 之内
  const filePath = path.resolve(ROOT, "." + pathname);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    return send(res, 403, plain("Forbidden"), "Forbidden");
  }

  fs.stat(filePath, (err, stat) => {
    // 文件不存在：不带扩展名的路径兜底到 index.html，其余 404
    if (err || !stat.isFile()) {
      if (!path.extname(pathname)) return serveIndex(res, req);
      return send(res, 404, plain("404 Not Found"), "404 Not Found");
    }
    if (stat.isDirectory()) return serveIndex(res, req);
    streamFile(res, req, filePath, path.extname(filePath).toLowerCase(), stat);
  });
});

function serveIndex(res, req) {
  const indexPath = path.join(ROOT, "index.html");
  fs.stat(indexPath, (err, stat) => {
    if (err) return send(res, 404, plain("index.html missing"), "index.html missing");
    streamFile(res, req, indexPath, ".html", stat);
  });
}

/**
 * 条件请求判定：命中就回 304，让浏览器用本地那份。
 *
 * ⚠️ 这两个响应头不是可选的装饰。没有它们时，「no-cache」的含义就变成了
 *    **每次刷新都把整个文件重下一遍** —— 端侧 OCR 那三个文件合计 5.7 MB，
 *    主页面的 chunk 又有几百 KB，用户每切一次页面就重来一次。这正是
 *    「中文语言包加载很慢」的一半原因（另一半在 ocr.ts 的 gzip 开关上）。
 *
 * 优先级照 RFC 9110：有 If-None-Match 就只看它，忽略 If-Modified-Since。
 */
function notModified(req, tag, stat) {
  const inm = req.headers["if-none-match"];
  if (inm) return inm.split(",").some((t) => t.trim() === tag || t.trim() === "*");

  const ims = req.headers["if-modified-since"];
  if (!ims) return false;
  const since = Date.parse(ims);
  // Last-Modified 只到秒，比较时要把 mtime 也截到秒，否则同一秒内会被判成"改过了"
  return Number.isFinite(since) && Math.floor(stat.mtimeMs / 1000) * 1000 <= since;
}

function streamFile(res, req, filePath, ext, stat) {
  const type = MIME[ext] || "application/octet-stream";

  // Vite 产出的文件名带内容哈希，可以长期缓存；
  // index.html 必须每次校验，否则更新后用户拿到旧壳子
  const isHashed = /^\/assets\//.test(filePath.slice(ROOT.length).replace(/\\/g, "/"));

  // 文本资源按需 gzip
  const accept = String(req.headers["accept-encoding"] || "");
  const useGzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(accept) && stat.size > 1024;

  /*
   * 内容标签：体积 + mtime，够精确了 —— 每次部署都是整目录换入，同名文件的
   * mtime 必然变，不存在"内容换了标签没换"的情况。
   *
   * ⚠️ 末尾那个 `-gz` 不能省。gzip 与不 gzip 是**两份不同的实体**：标签若共用，
   *    中间缓存可能拿着 gzip 那份的标签去命中一个没带 Accept-Encoding 的请求，
   *    回 304 之后客户端在本地找不到对应变体，就成了一片空白。
   */
  const tag = `W/"${stat.size.toString(16)}-${Math.trunc(stat.mtimeMs).toString(16)}${useGzip ? "-gz" : ""}"`;

  const headers = {
    "Content-Type": type,
    "Cache-Control": isHashed ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
    ETag: tag,
    "Last-Modified": stat.mtime.toUTCString(),
  };
  // 可压缩类型必须声明这条：同一个 URL 在两种编码下是两个变体，缓存得分开存
  if (COMPRESSIBLE.has(ext)) headers["Vary"] = "Accept-Encoding";

  if (notModified(req, tag, stat)) {
    // 304 不带正文，也不该带 Content-Length / Content-Encoding
    return send(res, 304, headers, null);
  }

  if (useGzip) {
    headers["Content-Encoding"] = "gzip";
    if (req.method === "HEAD") return send(res, 200, headers, "");
    res.writeHead(200, headers);
    fs.createReadStream(filePath)
      .pipe(zlib.createGzip({ level: 6 }))
      .on("error", () => res.destroy())
      .pipe(res);
    return;
  }

  headers["Content-Length"] = stat.size;
  if (req.method === "HEAD") return send(res, 200, headers, "");
  res.writeHead(200, headers);
  fs.createReadStream(filePath)
    .on("error", () => res.destroy())
    .pipe(res);
}

/**
 * 先确认数据库连得上再监听端口。
 *
 * 刻意不「连不上也先起来」：那样线上会表现为「网页能开、一操作就报错」，
 * 比起不启动更难排查。起不来 systemd 会一直重试，日志里原因一目了然。
 */
async function boot() {
  try {
    await db.ping();
  } catch (e) {
    console.error("[server] 连不上数据库，启动中止：", e.message);
    process.exit(1);
  }
  if (!fs.existsSync(path.join(ROOT, "index.html"))) {
    console.warn(`[server] 警告：${ROOT}/index.html 不存在，静态站点暂时是空的`);
  }
  server.listen(PORT, HOST, () => {
    console.log(`清风润校园 已启动  http://${HOST}:${PORT}/`);
    console.log(`静态根目录：${ROOT}`);
    console.log(`数据库：${config.db.user}@${config.db.host}:${config.db.port}/${config.db.database}`);
    // 值日定时任务：20:00 提醒 / 周日 22:00 周报 / 周日 23:00 清照片
    startDormJobs();
  });
}

/** 收到停止信号时把在途请求放完再退，避免部署时正好在写的请求被腰斩 */
for (const sig of ["SIGTERM", "SIGINT"]) {
  process.on(sig, () => {
    console.log(`[server] 收到 ${sig}，正在退出 …`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}

boot();
