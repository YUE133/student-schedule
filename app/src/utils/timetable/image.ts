import type { ExtractResult, OnStep } from './types'
import { TimetableParseError } from './types'
import { recognizeWords } from './ocr'
import { gridFromWords, salvageGridFromWords, MIN_CONF } from './imageGrid'
import { parseGrid } from './grid'
import { detectGridLines, planCells, gridFromCells } from './gridlines'
import type { Gray } from './gridlines'
import { stitchCells } from './stitch'
import { loadImage } from '@/utils/image'

/**
 * 图片课表 → 网格。全在浏览器里做：图片不出这台设备。
 *
 * 这里只负责「取到词块」和「准备图片」两件事，把词块还原成表格的几何逻辑在
 * imageGrid.ts —— 那份是纯函数，能脱离浏览器核对。
 */

/** 图片最长边小于这个值就先放大 —— 字高只有几个像素时 OCR 基本读不出 */
const MIN_EDGE = 1400

/** 最长边超过这个值就缩回来，纯粹为了别太慢 */
const MAX_EDGE = 2400

/**
 * 已经是位图 dataURL 的判定。只用来决定「尺寸合适时要不要省掉重编码」。
 */
const IS_BITMAP = /^data:image\/(png|jpe?g|bmp|webp);base64,/i

/**
 * 把图片来源统一成 tesseract 吃得下的**位图** dataURL。
 *
 * ⚠️ SVG 必须先栅格化。tesseract 的 loadImage 只认 `data:image/xxx;base64,` 这种写法，
 *    匹配用的是 /data:image\/([a-zA-Z]*);base64,/ —— `image/svg+xml` 里的 `+` 过不了，
 *    会掉进 fetch 分支把 SVG 的**文本**当图片字节塞给 leptonica，直接
 *    「Error attempting to read image」。示例图片就是 SVG，非走这一步不可。
 *
 * ⚠️ 这里对**所有来源一视同仁地量尺寸**。早先的写法是「位图 dataURL 直接 return」，
 *    结果 MIN_EDGE 的放大逻辑对位图**从来不生效** —— 而这条路进来的绝大多数就是位图
 *    （ImportPage 先 compress 过），等于放大那段一直是死代码。一张 1140×713 的课表
 *    截图就那么原样送去 OCR，字高只有几个像素，识别率明显吃亏。
 *    现在只有「尺寸本来就落在区间内、且已经是位图」时才真的原样返回（省一次重编码）。
 */
export interface Bitmap {
  /** 位图 dataURL，喂给 tesseract 的那一份 */
  url: string
  /**
   * 同一个位图。表格线那条路要拿它 `getImageData` 取灰度、还要当裁剪源剪格子。
   *
   * ⚠️ 给的是 canvas 而**不是**再解码一次 url：`toBitmapImage` 里解码 + 缩放 + 铺白底
   *    只做一遍。调用方自己 `loadImage(url)` 会把这些白做第二次，一张 2400px 的图
   *    多花几百毫秒。
   */
  canvas: HTMLCanvasElement
  width: number
  height: number
}

/**
 * 位图（dataURL + canvas）一次出。缩放规则和以前完全一样，只是顺手把 canvas 交出来。
 */
export async function toBitmapImage(src: string): Promise<Bitmap> {
  const img = await loadImage(src)
  const long = Math.max(img.width, img.height)
  if (!long) throw new TimetableParseError('这张图片读出来是空的，换一张试试。')

  // 太小放大（不超过 3 倍，再大也没用），太大缩小
  let scale = 1
  if (long < MIN_EDGE) scale = Math.min(3, MIN_EDGE / long)
  else if (long > MAX_EDGE) scale = MAX_EDGE / long

  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))

  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d')
  if (!ctx) throw new TimetableParseError('这台设备的浏览器给不了画布，没法做本地识别。')

  // 先铺白底。SVG 是透明的，不铺的话 tesseract 把透明区当黑，整张图糊成一团
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(img, 0, 0, w, h)

  // 尺寸本来就在区间内、来源又是位图时，URL 直接沿用原串 —— 省一次 PNG 重编码
  // （2400px 的图要几百毫秒）。canvas 照样建，两条路都要用
  const url = scale === 1 && IS_BITMAP.test(src) ? src : cv.toDataURL('image/png')
  return { url, canvas: cv, width: w, height: h }
}

/** 只要 tesseract 吃的那份 dataURL 的旧入口。薄壳，输出与重构前一致 */
export async function toBitmap(src: string): Promise<string> {
  return (await toBitmapImage(src)).url
}

/**
 * 取灰度。0.299R + 0.587G + 0.114B 是 BT.601 的亮度权重，够准也够快。
 *
 * 白底已经铺好，alpha 一律 255，不用看 alpha。
 */
function toGray(img: ImageData): Gray {
  const { data, width, height } = img
  const out = new Uint8ClampedArray(width * height)
  for (let i = 0, j = 0; j < out.length; i += 4, j++) {
    out[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
  }
  return { data: out, w: width, h: height }
}

/**
 * 表头没认全时给用户看的话。
 *
 * ⚠️ 要和 1.4 那条降级路径的说法**区分开**：那条是「按左右顺序数第几列」，
 *    这条的列是**从表格线量出来的**，可信得多 —— 但星期内容照样得核对。
 */
const TABLE_NOTE =
  '这张图的表格线很清楚，已按线切出每一格、逐格识别。但最上面「周一…周日」那一行没认准：' +
  '认得出来的按认出来的算，认不出的按列的位置补。列的左右位置是从表格线量出来的（不是数出来的），' +
  '不过星期请还是核对一下。'

/**
 * 「先量出表格结构、再逐格识别」这条路。
 *
 * 表格线是**几何事实**，不依赖 OCR 认不认得出字 —— 真实案例里表头带只有 22px 高，
 * 整张图就栽在表头认不出上（列的位置本来是靠表头那几个词块推的）。有线的时候，
 * 列由线决定，OCR 只负责认格子里的字。
 *
 * ⚠️ 任何一步不成都返回 `null`，**绝不抛错**：这条路是新增的，抛出去会把原来
 *    能认的图也一起拖下水。没有表格线的图（很多教务系统导出的是无边框表格）
 *    连 OCR 都不会跑 —— `detectGridLines` 就把它挡下了，不白花那一次识别的钱。
 */
async function tryTablePath(bitmap: Bitmap, onStep: OnStep): Promise<ExtractResult | null> {
  let gray: Gray
  try {
    const ctx = bitmap.canvas.getContext('2d')
    if (!ctx) return null
    gray = toGray(ctx.getImageData(0, 0, bitmap.width, bitmap.height))
  } catch {
    // 跨域图片没开 CORS 时 getImageData 会抛。取不到位就当这条路不存在
    return null
  }

  const lines = detectGridLines(gray)
  if (!lines) return null

  const plan = planCells(gray, lines)
  if (!plan || !plan.cells.some((c) => c.ink)) return null

  onStep('正在切分表格…', 30)
  const sheet = stitchCells(bitmap.canvas, plan.cells)
  if (!sheet) return null

  // 进度由 ocr.ts 按 tesseract 的阶段推，这里只把回调透传下去
  const words = await recognizeWords(sheet.canvas.toDataURL('image/png'), onStep)
  if (!words.length) return null

  const { grid, degraded } = gridFromCells(sheet.plan.slots, words, {
    rows: plan.rows,
    cols: plan.cols,
  })

  // 最后一道闸：组出来的表得真能解析出课，否则老老实实退回老路。
  // parseGrid 是纯函数、开销可忽略，换来「新路失败能自动退回」这个保命能力
  if (!parseGrid(grid).courses.length) return null

  return { grid, notes: degraded ? [TABLE_NOTE] : [], degraded }
}

/**
 * 图片 → 网格。
 *
 * `src` 是 dataURL 或同源的图片地址；上传的图片由 ImportPage 先压缩成 1600px 的 JPEG。
 */
export async function ocrGrid(src: string, onStep: OnStep): Promise<ExtractResult> {
  onStep('正在准备图片…', 2)
  const bitmap = await toBitmapImage(src)

  // ① 表格线清楚的话，先按线切格、逐格识别 —— 列的位置是量出来的，不靠 OCR 猜
  const viaTable = await tryTablePath(bitmap, onStep)
  if (viaTable) return viaTable

  // ② 量不到线 → 原路一字不动
  // 进度由 ocr.ts 按 tesseract 的阶段推，这里只把回调透传下去
  const words = await recognizeWords(bitmap.url, onStep)

  onStep('正在还原表格结构…', 96)
  const grid = gridFromWords(words)
  if (grid.length) return { grid, notes: [] }

  // 认不出「周一…周日」这一行表头时的降级：按列的位置猜星期，先把课程填进去。
  // 猜不出结构（没有节次列、列数对不上）还是 null，那就走下面原来的报错。
  const salvaged = salvageGridFromWords(words)
  if (salvaged) return { grid: salvaged.grid, notes: salvaged.notes, degraded: true }

  const lowConf = words.filter((w) => w.conf < MIN_CONF).length
  throw new TimetableParseError(
    words.length === 0
      ? '这张图里没读出文字。请确认图片清晰、是课表的截图，尽量不要歪斜和反光。'
      : lowConf > words.length / 2
        ? '图里的文字太模糊，认不准。换一张更清晰的截图，或者在光线好一点的地方重拍。'
        : '读到了文字，但没找到「周一…周日」这一行表头，认不出这是课表。请确认截图里有完整的表头行。',
  )
}
