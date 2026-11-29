/**
 * HTTP 小工具：统一响应格式、请求体解析、错误类型、路由匹配。
 * 不引框架，跟这个项目「零依赖静态服务器」的路子保持一致。
 */
const config = require("./config.cjs");

/**
 * 业务异常。抛它就能得到干净的 JSON 错误响应，且不会在日志里打堆栈。
 *
 * 可选的第三个参数 `headers` 是给 429 用的 —— 限流要回 `Retry-After`，
 * 而 sendJson 的响应头是写死的，所以让异常自己把要补的头捎出去，
 * 由 app.cjs 的 catch 落到 `res` 上。其它错误不带它，行为一个字不变。
 */
class HttpError extends Error {
  constructor(status, message, headers) {
    super(message);
    this.status = status;
    if (headers) this.headers = headers;
  }
}

const bad = (msg) => new HttpError(400, msg);
const unauthorized = (msg = "请先登录") => new HttpError(401, msg);
const forbidden = (msg = "没有权限") => new HttpError(403, msg);
const notFound = (msg = "资源不存在") => new HttpError(404, msg);
const conflict = (msg) => new HttpError(409, msg);
/** 429：请求太频繁。目前只有登录限流用它，见 src/limit.cjs */
const tooMany = (msg, headers) => new HttpError(429, msg, headers);

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    // 接口一律不缓存，否则前端会拿到过期的课程/积分
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

/**
 * 读请求体并解析 JSON。
 *
 * 上限 config.maxBodyBytes（16MB）——影集传的是 base64 图片，
 * 一张 300KB 的 JPEG 转 base64 后约 400KB，留足余量。
 * 超限直接断开，避免有人拿大包把只有 1.6GB 内存的机器打满。
 */
function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > config.maxBodyBytes) {
        reject(new HttpError(413, "请求体过大"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!size) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(bad("请求体不是合法 JSON"));
      }
    });
    req.on("error", reject);
  });
}

/** 取字符串字段并做长度校验。空字符串按「未填」处理 */
function str(body, key, { required = true, max = 200, min = 0, label } = {}) {
  const name = label || key;
  const v = body[key];
  if (v === undefined || v === null || String(v).trim() === "") {
    if (required) throw bad(`缺少字段：${name}`);
    return null;
  }
  const s = String(v).trim();
  if (s.length < min) throw bad(`${name} 至少 ${min} 个字`);
  if (s.length > max) throw bad(`${name} 不能超过 ${max} 个字`);
  return s;
}

/** 取枚举字段 */
function pick(body, key, allowed, { required = true, fallback } = {}) {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw bad(`缺少字段：${key}`);
    return fallback;
  }
  if (!allowed.includes(v)) {
    throw bad(`${key} 只能是：${allowed.join(' / ')}`);
  }
  return v;
}

/** 取整数并做范围校验 */
function int(body, key, { required = true, min = -Infinity, max = Infinity, fallback } = {}) {
  const v = body[key];
  if (v === undefined || v === null || v === "") {
    if (required) throw bad(`缺少字段：${key}`);
    return fallback;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n)) throw bad(`${key} 必须是整数`);
  if (n < min || n > max) throw bad(`${key} 必须在 ${min} ~ ${max} 之间`);
  return n;
}

/**
 * 路由表匹配。
 *
 * 表形如 [method, '/api/courses/:id', handler]，
 * 命中后把 :id 等具名段塞进 params。
 */
function makeRouter() {
  const table = [];

  const add = (method, pattern, handler) => {
    const names = [];
    const regex = new RegExp(
      "^" +
        pattern
          .split("/")
          .map((seg) => {
            if (!seg.startsWith(":")) return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            names.push(seg.slice(1));
            return "([^/]+)";
          })
          .join("/") +
        "/?$",
    );
    table.push({ method, regex, names, handler });
  };

  return {
    get: (p, h) => add("GET", p, h),
    post: (p, h) => add("POST", p, h),
    patch: (p, h) => add("PATCH", p, h),
    delete: (p, h) => add("DELETE", p, h),

    /** 返回 { handler, params, allowed } —— allowed 用于 405 与 Allow 头 */
    match(method, pathname) {
      const allowed = new Set();
      for (const r of table) {
        const m = pathname.match(r.regex);
        if (!m) continue;
        if (r.method === method) {
          const params = {};
          r.names.forEach((n, i) => {
            params[n] = decodeURIComponent(m[i + 1]);
          });
          return { handler: r.handler, params, allowed };
        }
        allowed.add(r.method);
      }
      return { handler: null, params: null, allowed };
    },
  };
}

/** 生成带前缀的短 id，跟前端 uid() 的风格一致（前端是 Math.random 那段） */
function newId(prefix) {
  const rand = require("node:crypto").randomBytes(5).toString("hex");
  return `${prefix}-${rand}`;
}

module.exports = {
  HttpError,
  bad,
  unauthorized,
  forbidden,
  notFound,
  conflict,
  tooMany,
  sendJson,
  readJson,
  str,
  pick,
  int,
  makeRouter,
  newId,
};
