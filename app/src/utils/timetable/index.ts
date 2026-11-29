import type { ImportedCourse } from '@/types'
import type { DocKind, ExtractResult, OnStep } from './types'
import { TimetableParseError } from './types'
import { parseGrid } from './grid'
import { gridFromXlsx } from './xlsx'
import { gridFromPdf } from './pdf'
import { gridFromDocx } from './docx'
import { ocrGrid } from './image'

/**
 * 课表解析的总入口 —— 四种来源都从这里进。
 *
 * 图片走端侧 OCR（image.ts），三种文档各有一个提取器，但它们都先变成 `string[][]`，
 * 之后共用 `grid.ts` 那套「网格 → 课程」的解析规则。所以「课表长什么样」这件事
 * 只写了一遍。
 */

export interface ParseOutcome {
  items: ImportedCourse[]
  notes: string[]
  /**
   * 这批条目是**降级**解析出来的：认不出「周一…周日」表头，星期按列的位置猜的。
   *
   * 核对页拿它把每一条都标红，提醒用户逐条核对时间。只有图片识别会产生它。
   */
  degraded?: boolean
}

/** 扩展名不可信时认出来的真实类型 */
export type SniffedKind = DocKind | 'image' | 'legacy-doc' | 'unknown'

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|svg)$/

/**
 * 按**文件头**判定真实类型。
 *
 * 不能只看扩展名：教务系统会把 HTML 表格改名成 .xls，微信里转发的文件扩展名也常丢。
 * MIME 同样不可信 —— 微信/QQ 内置浏览器多半直接给个空串。
 */
export async function sniffKind(file: File): Promise<SniffedKind> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer())
  const hex = Array.from(head, b => b.toString(16).padStart(2, '0')).join('')
  const name = file.name.toLowerCase()

  // PK.. = zip 容器 → .docx / .xlsx
  if (hex.startsWith('504b0304')) return /\.docx$/.test(name) ? 'docx' : 'xlsx'
  // D0CF11E0 = 老式 OLE 复合文档 → 老 .doc（读不了）或老 .xls（能读）
  if (hex.startsWith('d0cf11e0')) return /\.doc$/.test(name) ? 'legacy-doc' : 'xlsx'
  if (hex.startsWith('25504446')) return 'pdf' // %PDF
  // `<?xml` 既可能是 SVG，也可能是 Excel 2003 的 SpreadsheetML 导出 ——
  // 教务系统导出的 .xls 十有八九是后者。这里扩展名反而比文件头可信
  if (hex.startsWith('3c3f786d6c') && /\.xlsx?$/.test(name)) return 'xlsx'
  if (
    hex.startsWith('ffd8ff') || // jpeg
    hex.startsWith('89504e47') || // png
    hex.startsWith('47494638') || // gif
    hex.startsWith('52494646') || // webp（RIFF）
    hex.startsWith('3c737667') || // <svg
    hex.startsWith('3c3f786d6c') // <?xml
  ) {
    return 'image'
  }

  if (IMAGE_EXT.test(name)) return 'image'
  if (/\.pdf$/.test(name)) return 'pdf'
  if (/\.docx$/.test(name)) return 'docx'
  if (/\.xlsx?$/.test(name)) return 'xlsx'
  return 'unknown'
}

/** 文件名要进后端的 `image_name`（非空、≤255），顺手挡掉路径字符 */
export function safeFileName(name: string, fallback: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim()
  return (cleaned || fallback).slice(0, 120)
}

export const KIND_LABEL: Record<DocKind, string> = {
  xlsx: 'Excel',
  pdf: 'PDF',
  docx: 'Word',
}

/**
 * 拿到网格之后的收尾，四种来源共用。
 *
 * `fallback` 是「一格都没解析出课程」时给用户看的话 —— 图片和文件该说的话不一样
 * （一个让人重拍，一个让人打开文件看看），所以由调用方给。
 */
function finish(raw: ExtractResult, onStep: OnStep, fallback: string): ParseOutcome {
  onStep('正在识别课程…', 80)
  const parsed = parseGrid(raw.grid)

  if (!parsed.courses.length) {
    throw new TimetableParseError(parsed.notes[0] ?? raw.notes[0] ?? fallback)
  }

  const items: ImportedCourse[] = parsed.courses.map((c, i) => ({
    ...c,
    // tempId 必须短、纯 ASCII、任务内唯一 —— 后端是 PRIMARY KEY (task_id, temp_id)，
    // 重复会直接 500。顺序编号天然满足这三条；不要用时间戳或内容 hash，
    // 后端会 slice(0,32)，长 id 截断后前缀相同照样撞
    tempId: `t-${String(i + 1).padStart(2, '0')}`,
    selected: true,
  }))

  onStep('正在比对已有课程…', 95)
  return { items, notes: [...raw.notes, ...parsed.notes], degraded: raw.degraded }
}

/** 文档课表：Excel / PDF / Word */
export async function extractTimetable(file: File, onStep: OnStep): Promise<ParseOutcome> {
  const kind = await sniffKind(file)

  if (kind === 'image') {
    // 界面上的两个入口已经分开了，正常走不到这里；防的是用户在选择框里选「所有文件」
    throw new TimetableParseError('这是一张图片，请用上面「拍照 / 选图片」那个入口。')
  }
  if (kind === 'legacy-doc') {
    throw new TimetableParseError(
      '不支持老式的 .doc 格式。请用 Word 打开后「另存为 .docx」，或者导出成 PDF 再上传。',
    )
  }
  if (kind === 'unknown') {
    throw new TimetableParseError(
      '认不出这个文件的格式。支持 Excel（.xlsx .xls）/ PDF / Word（.docx），图片请用另一个入口。',
    )
  }

  // 三个库都不小（加起来 2MB 出头），动态 import 让它们各自成为独立分包，
  // 只有真选了那种文件才下载。加载本身要一会儿，得先给用户一句话
  onStep('正在加载解析组件…', 10)

  let raw: ExtractResult
  if (kind === 'xlsx') raw = await gridFromXlsx(file, onStep)
  else if (kind === 'pdf') raw = await gridFromPdf(file, onStep)
  else raw = await gridFromDocx(file, onStep)

  return finish(
    raw,
    onStep,
    '没能从这个文件里解析出课程。请打开文件确认：课程名、星期、节次、周次是不是在同一张表里。',
  )
}

/**
 * 图片课表：走端侧 OCR，图片不出本机。
 *
 * `src` 是图片的 dataURL（或同源地址）。
 */
export async function extractTimetableFromImage(src: string, onStep: OnStep): Promise<ParseOutcome> {
  const raw = await ocrGrid(src, onStep)
  return finish(raw, onStep, '识别出了表格，但没能从里面解析出课程。可以在核对页手动补。')
}
