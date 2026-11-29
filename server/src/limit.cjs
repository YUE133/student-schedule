/**
 * 登录失败限流。
 *
 * 为什么需要它：scrypt 本身抗爆破（16MB 内存 / 次），但**在线无限次试**是另一回事
 * —— 前端包里能读到用户名范围，等于给了一份靶子清单。这里给登录加一道
 * 「同一个账号试 10 次、同一个 IP 试 30 次，就锁 15 分钟」的闸。
 *
 * ⚠️ 这是本仓库**唯一**的跨请求进程内状态。全仓没有任何模块级可变变量、
 *    没有 `setInterval`、没有内存缓存 —— 唯一沾边的先例是 auth.cjs 的
 *    `cleanupExpiredSessions()`（登录时顺手清一次，刻意不上定时任务）。
 *    这里照同一个路子：清理挂在 `fail()` 里，不引入定时器。
 *
 * ⚠️ 状态在**进程内存**里。服务是单进程（qingfeng.service，Type=simple，
 *    无 cluster），`Restart=always` 重启即清零。这是有意的取舍：重启只发生在
 *    部署时，而部署时没有人在爆破；为它落一张表，代价远大于收益。
 */

const { tooMany } = require("./http.cjs");

/** 阈值：单账号 10 次、单 IP 30 次 */
const USER_MAX = 10;
const IP_MAX = 30;

/** 计数窗口与锁定时长，都是 15 分钟 */
const WINDOW_MS = 15 * 60 * 1000;
const LOCK_MS = 15 * 60 * 1000;

/** 攒到这么多键才做一次全表清扫 —— 校园规模的项目到不了 */
const SWEEP_AT = 2000;

const byUser = new Map();
const byIp = new Map();

/**
 * 时钟。生产就是 Date.now；自检脚本用 `_setClock` 换成假时钟，
 * 否则「15 分钟后自动解开」这条只能靠真睡 15 分钟来验。
 */
let clock = Date.now;

/** 取一条计数；没有就建一条空的 */
function entryOf(map, key) {
  let e = map.get(key);
  if (!e) {
    e = { fails: 0, windowStart: clock(), lockedUntil: 0 };
    map.set(key, e);
  }
  return e;
}

/**
 * 记一次失败。
 *
 * ⚠️ 已经锁着的时候**直接返回、不再累加**。否则攻击者只要持续重试，
 *    就能把受害者的锁定时间无限往后推 —— 那是一个「用限流把人锁死」的
 *    拒绝服务，比暴力破解本身还糟。
 *
 * 触发锁定后把窗口重置到当下：这样锁解开之后是**崭新的一轮**，而不是
 * 「一进门又超限、再锁 15 分钟」。
 */
function bump(map, key, max) {
  const now = clock();
  const e = entryOf(map, key);
  if (e.lockedUntil > now) return;

  if (now - e.windowStart >= WINDOW_MS) {
    e.fails = 0;
    e.windowStart = now;
  }

  e.fails += 1;
  if (e.fails >= max) {
    e.lockedUntil = now + LOCK_MS;
    e.fails = 0;
    e.windowStart = now;
  }
}

/** 剩余分钟数。向上取整、至少 1，免得出现「请 0 分钟后再试」 */
function minutesLeft(until, now) {
  return Math.max(1, Math.ceil((until - now) / 60000));
}

/** 超限就抛 429；返回 undefined 表示放行 */
function check(username, ip) {
  const now = clock();

  const u = byUser.get(username);
  const uUntil = u && u.lockedUntil > now ? u.lockedUntil : 0;
  const i = byIp.get(ip);
  const iUntil = i && i.lockedUntil > now ? i.lockedUntil : 0;

  const until = Math.max(uUntil, iUntil);
  if (!until) return;

  // 分开报，是因为这两种情况对用户的意义完全不同：锁 IP 时他本人的账号
  // 一点问题都没有，说清楚能省掉一通报错「我密码没错啊」
  const why = iUntil >= uUntil ? "这个网络" : "这个账号";
  throw tooMany(`登录尝试次数过多（${why}），请 ${minutesLeft(until, now)} 分钟后再试`, {
    "Retry-After": String(Math.ceil((until - now) / 1000)),
  });
}

/** 登录成功：两张表里跟这次登录有关的条目都清掉 */
function succeed(username, ip) {
  // IP 也一并清是有意的 —— 一次成功登录证明这个出口不是纯粹的爆破源。
  // 比赛现场「评委手抖输错几次 + 有人乱试」叠加时，这一条能明显降低
  // 把你自己也锁在门外的概率。
  byUser.delete(username);
  byIp.delete(ip);
}

/** 攒够了就清扫一次过期键，避免 Map 无限长大 */
function sweep() {
  if (byUser.size + byIp.size <= SWEEP_AT) return;
  const now = clock();
  const dead = (e) => e.lockedUntil <= now && now - e.windowStart >= WINDOW_MS;
  for (const [k, e] of byUser) if (dead(e)) byUser.delete(k);
  for (const [k, e] of byIp) if (dead(e)) byIp.delete(k);
}

/** 记一次失败（账号名与 IP 各记一笔），顺手清扫 */
function fail(username, ip) {
  bump(byUser, username, USER_MAX);
  bump(byIp, ip, IP_MAX);
  sweep();
}

/**
 * 取客户端 IP。
 *
 * ⚠️ **只认 `req.socket.remoteAddress`，绝不读 `X-Forwarded-For`。**
 *    站点是 node 直接监听 8082、前面没有任何反向代理（部署说明.md：
 *    「一个进程同时干两件事」），所以 remoteAddress 就是真实来源。
 *    那个请求头客户端可以随便伪造 —— 读了它，限流器只要带个头就绕过去了，
 *    等于白写。
 *
 * IPv6 写法归一：同一个客户端在双栈监听下可能报成 `::ffff:1.2.3.4`，
 * 不归一的话它会占两个键、阈值实际翻倍。
 */
function ipOf(req) {
  const raw = (req.socket && req.socket.remoteAddress) || "";
  return raw.startsWith("::ffff:") ? raw.slice(7) : raw;
}

/** 仅供自检脚本：换时钟 / 清空计数（`_reset` 刻意不动时钟，两个钩子各管一件事） */
function _setClock(fn) {
  clock = fn || Date.now;
}
function _reset() {
  byUser.clear();
  byIp.clear();
}

module.exports = { check, fail, succeed, ipOf, USER_MAX, IP_MAX, WINDOW_MS, LOCK_MS, _setClock, _reset };
