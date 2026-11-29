/**
 * 配置。全部走环境变量，代码里不写死任何密钥。
 *
 * 服务器上由 systemd 的 EnvironmentFile=/opt/qingfeng/.env 注入，
 * 那个文件权限 600，不进 git。
 */
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

module.exports = {
  port: Number(process.env.PORT || 8082),
  host: process.env.HOST || "0.0.0.0",

  /** 前端静态文件目录（Vite 产物）。app/ 的代码不在这里，所以重启部署不会冲掉 node_modules */
  wwwRoot: process.env.WWW_ROOT || path.join(ROOT, "www"),

  db: {
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "qingfeng",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "qingfeng",
    charset: "utf8mb4",
    // 服务器和数据库都是 +08:00，写死避免 Node 与 MySQL 时区不一致导致时间偏 8 小时
    timezone: "+08:00",
    // DATE 列（好人好事的日期）直接给 'YYYY-MM-DD' 字符串。
    // 否则 mysql2 会返回一个当地零点的 Date 对象，再转 ISO 容易差一天。
    dateStrings: ["DATE"],
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_POOL || 8),
    queueLimit: 0,
    // 单张照片 dataURL 可能上百 KB，默认 16MB 的包够用
    maxPreparedStatements: 100,
  },

  /** 会话有效期（天） */
  sessionDays: Number(process.env.SESSION_DAYS || 30),

  /**
   * 演示账号的登录名。它是全站的**受保护账号**，两个用途：
   *   1. **不开放注销** —— 那是给评委看的账号，删掉整个演示就废了。
   *      判定见 src/api/auth.cjs 的 deleteAccount。
   *   2. **管理后台也停用/删除不了它** —— 后台拿到它就能一键废掉演示，
   *      与第 1 条是同一个边界。判定见 src/api/admin.cjs 的 assertNotDemo。
   * 与 db/建库.mjs 读的是同一个环境变量（DEMO_USER），两边行为天然一致。
   */
  demoUsername: (process.env.DEMO_USER || "demo").toLowerCase(),

  /** 请求体上限。影集要传 base64 图片，得给足；再大就是异常请求 */
  maxBodyBytes: Number(process.env.MAX_BODY || 16 * 1024 * 1024),
};
