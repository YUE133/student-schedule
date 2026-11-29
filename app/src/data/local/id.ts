/**
 * 本地记录 id。
 *
 * 形状与后端 `http.cjs` 的 `newId()` 完全一致（前缀 + 10 位十六进制），
 * 但前缀**多一个 l**：`lc-` / `lp-` / `ld-` / `lit-`。
 * 这样本地记录和服务器记录永远不可能撞号 —— 用户切回云端时本地那份原样留着，
 * 万一将来要做对照，一眼就能分出哪些是本机产生的。
 *
 * ⚠️ 用 `crypto.getRandomValues` 而**不是** `crypto.randomUUID()`。
 *    `randomUUID` 是**安全上下文专属** API，而线上站点只有 HTTP（没有 HTTPS），
 *    在生产的浏览器里调它会直接抛 TypeError。`getRandomValues` 是 Crypto 接口
 *    里不受这个限制的那一半，而且在 Android WebView 里同样可用。
 *    （同类坑：`navigator.clipboard`、`navigator.geolocation` 也都只在安全上下文里。）
 */
export function newId(prefix: string): string {
  const bytes = new Uint8Array(5)
  crypto.getRandomValues(bytes)
  return `${prefix}-${Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')}`
}
