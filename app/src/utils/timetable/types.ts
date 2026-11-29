import type { WeekRange, WeekType } from '@/types'

/**
 * 归一化后的二维网格。
 *
 * 三种文档（Excel / PDF / Word）的读取方式完全不同，但都先转成这个形状，
 * 后面共用同一套「网格 → 课程」的解析逻辑 —— 解析规则只写一遍。
 */
export type Grid = string[][]

/** 能直接解析的文档类型 */
export type DocKind = 'xlsx' | 'pdf' | 'docx'

/** 识别过程的进度回调，和图片识别那边的签名保持一致 */
export type OnStep = (text: string, percent: number) => void

/**
 * 没法继续解析时抛这个 —— 消息是**直接给用户看的**，所以要写清楚「为什么」和「那该怎么办」。
 * 调用方会捕获它，连同正常解析出来的提示语一起显示。
 */
export class TimetableParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TimetableParseError'
  }
}

/** 提取器的产出：网格 + 要一并说给用户听的说明 */
export interface ExtractResult {
  grid: Grid
  notes: string[]
  /**
   * 这份网格是**降级**还原出来的（认不出表头，星期按列的位置猜）。
   *
   * 只有图片识别会产生它，见 imageGrid.ts 的 salvageGridFromWords。核对页靠它把
   * 每一条都标红 —— 这时候 `confidence` 是「文字认得多准」，跟「位置猜得对不对」
   * 是两回事，所以不能用置信度表达这件事。
   */
  degraded?: boolean
}

/**
 * OCR 识出来的一个词块：文字 + 像素坐标。
 *
 * 定义放在这里而不是 ocr.ts，是为了让 imageGrid.ts 能只依赖类型、不依赖 tesseract ——
 * 于是「把词块还原成表格」那段纯逻辑可以脱离浏览器跑，见 核对解析.mts 的 ocr 命令。
 */
export interface OcrWord {
  text: string
  x0: number
  y0: number
  x1: number
  y1: number
  /** tesseract 的置信度，0~100 */
  conf: number
}

/** 单格解析出来的课程，还没分配 tempId / selected */
export interface ParsedCourse {
  title: string
  teacher: string
  place: string
  weekday: number
  startPeriod: number
  endPeriod: number
  /** 周次段。`1-8,10(周)` 这种不连着的写法会原样存成两段，不再压成 1-10 */
  weekRanges: WeekRange[]
  weekType: WeekType
  /** 0~1，信号越足分越高 */
  confidence: number
}
