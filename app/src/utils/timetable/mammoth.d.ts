/**
 * mammoth 自带没有 TypeScript 声明，淘宝源上也没有 `@types/mammoth`（404），
 * 所以在这里手写一份，只声明我们真正用到的那一个函数。
 *
 * 走的是包内预编译好的浏览器版（`mammoth.browser.js`）—— 它是自带全部依赖的
 * 独立包，不会把 `fs` / `path` 这些 Node 内置模块拖进前端构建。
 */
declare module 'mammoth/mammoth.browser.js' {
  export interface MammothMessage {
    type: string
    message: string
  }

  export interface MammothResult {
    /** 转换出来的 HTML 字符串 */
    value: string
    messages: MammothMessage[]
  }

  export function convertToHtml(input: { arrayBuffer: ArrayBuffer }): Promise<MammothResult>
  export function extractRawText(input: { arrayBuffer: ArrayBuffer }): Promise<MammothResult>

  const mammoth: {
    convertToHtml: typeof convertToHtml
    extractRawText: typeof extractRawText
  }
  export default mammoth
}
