import type { CellRect, StitchOptions, StitchPlan } from './gridlines'
import { planStitch } from './gridlines'

/**
 * 把源图上「有字的那几格」裁下来、逐格放大、拼成一张规整的大白图。
 *
 * 排版算好了在 `gridlines.ts` 的 `planStitch`（纯函数、离线可核对），这里只负责画。
 * 分工的原因：canvas 在 Node 里没有，几何能不能算对和画得对不对是两件事，
 * 前者必须能脱离浏览器核对。
 *
 * ⚠️ **这个文件不能进 `核对解析.mts`** —— 它一 import 就把 `document` 带进来，
 *    离线核对当场崩。所有需要核对的判断都留在 `planStitch` 里。
 */

/**
 * canvas 单边上限。
 *
 * 各机型不一（iOS 上大约 4096，Android 视 GPU 而定），**超了 `drawImage` 不报错、
 * 直接出白图** —— 那会比识别失败更难查（图是「成功」画出来的，只是全白）。
 * 取 4096 这个保守值，宁可排版难看一点也不能出一张白图。
 */
const MAX_SIDE = 4096

export interface Stitched {
  canvas: HTMLCanvasElement
  plan: StitchPlan
}

/**
 * 裁切 + 放大 + 拼图。没有可用的格子（全空）或拼图无论如何都超限时返回 `null`，
 * 调用方安全放弃、走老路。
 *
 * `cells` 里 `ink === false` 的格子会被跳过（空课的格子不送 OCR —— 这是提速的一半）。
 */
export function stitchCells(
  source: CanvasImageSource,
  cells: CellRect[],
  opts: StitchOptions = {},
): Stitched | null {
  const rects = cells.filter((c) => c.ink)
  if (!rects.length) return null

  let perRow = Math.max(1, opts.perRow ?? Math.max(...rects.map((r) => r.col)) + 1)
  let plan = planStitch(rects, { ...opts, perRow })

  // 超单边就减半重排。减 perRow 会让图变高，所以两个方向都可能超 —— 每轮 perRow
  // 严格变小，最多 log2(n) 轮就收敛到 1，不会来回打转。
  // 槽上带着原表的 row/col，归位不看排版长什么样，所以改成多行拼不影响结果。
  while (plan.width > MAX_SIDE || plan.height > MAX_SIDE) {
    if (perRow <= 1) return null
    perRow = Math.max(1, Math.ceil(perRow / 2))
    plan = planStitch(rects, { ...opts, perRow })
  }

  const canvas = document.createElement('canvas')
  canvas.width = plan.width
  canvas.height = plan.height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  // ⚠️ 必须铺白底。canvas 默认是透明的，tesseract 会把透明当黑，
  //    整张拼图就成了黑底白字，一个词都认不出来。
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, plan.width, plan.height)
  // 放大时开平滑，边缘更接近原图抗锯齿后的样子 —— 和 Python 原型里
  // PIL 放大用的是同一路（双三次/兰乔斯），实测识别率就是靠这个涨上来的
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  for (let i = 0; i < plan.slots.length; i++) {
    const slot = plan.slots[i]
    const rect = rects[i]
    const rw = rect.x1 - rect.x0
    const rh = rect.y1 - rect.y0
    if (rw <= 0 || rh <= 0) continue

    const sw = slot.x1 - slot.x0
    const sh = slot.y1 - slot.y0
    // 保持长宽比、居中。**不拉伸填满** —— 跨节的课格子又窄又高，
    // 拉成方的字就被压扁了，OCR 反而更差
    const k = Math.min(sw / rw, sh / rh)
    const dw = rw * k
    const dh = rh * k
    const dx = slot.x0 + (sw - dw) / 2
    const dy = slot.y0 + (sh - dh) / 2

    ctx.drawImage(source, rect.x0, rect.y0, rw, rh, dx, dy, dw, dh)
  }

  return { canvas, plan }
}
