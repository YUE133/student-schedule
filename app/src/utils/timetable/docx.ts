import type { ExtractResult, OnStep } from './types'
import { TimetableParseError } from './types'
import { gridFromHtmlText } from './html'

/**
 * Word → 网格。
 *
 * 用 mammoth 把 .docx 转成 HTML，剩下的交给 `html.ts`。
 *
 * 走的是包内预编译好的 `mammoth.browser.js`：它是自带全部依赖的独立包，
 * 不会把 `fs` / `path` 这些 Node 内置模块拖进前端构建（走 `lib/index.js` 就得
 * 依赖 package.json 里那份 browser 字段映射，多一层不确定性）。
 *
 * 老式 `.doc` 是 OLE 二进制，mammoth 读不了 —— 在 `index.ts` 里按文件头就拦下了。
 */
export async function gridFromDocx(file: File, onStep: OnStep): Promise<ExtractResult> {
  onStep('正在读取 Word 文档…', 25)
  const mammoth = await import('mammoth/mammoth.browser.js')

  let html: string
  try {
    const r = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() })
    html = r.value
  } catch {
    throw new TimetableParseError(
      '这个 Word 文档读不出来。试试用 Word 打开后重新「另存为 .docx」，或导出成 PDF 再上传。',
    )
  }

  onStep('正在解析文档里的表格…', 60)
  const grid = gridFromHtmlText(html)
  if (!grid) {
    throw new TimetableParseError(
      '这份 Word 文档里没有表格，读不到课表。如果课表在文档里是截图，请改用图片识别。',
    )
  }

  return { grid, notes: [] }
}
