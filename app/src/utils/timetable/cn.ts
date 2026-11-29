/**
 * 课表里中文数字与星期的识别。
 *
 * 只处理课表实际会出现的范围（节次 1~12、星期一~日），
 * 不做通用的大数转换 —— 用不上的复杂度不必写。
 */
import { bandRange } from '@/utils/periods'

const CN_DIGIT: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

/** 「一」→1、「十」→10、「十一」→11、「十二」→12；认不出返回 null */
export function cnNum(text: string): number | null {
  const t = text.trim()
  if (!t) return null
  if (/^\d+$/.test(t)) return Number(t)
  if (t === '十') return 10

  const shi = /^十([一二三四五六七八九])$/.exec(t)
  if (shi) return 10 + CN_DIGIT[shi[1]]

  const tens = /^([一二三四五六七八九])十([一二三四五六七八九])?$/.exec(t)
  if (tens) return CN_DIGIT[tens[1]] * 10 + (tens[2] ? CN_DIGIT[tens[2]] : 0)

  return CN_DIGIT[t] ?? null
}

/**
 * 从「第 3-4 节」里取出 3 和 4。
 *
 * 只写一个（「第一节」）时**按两节一档展开** —— 这套系统里「第 N 节」指的是
 * 第 N 个两节档，也就是第 [2N-1, 2N] 节。依据是真实的教务导出：行标签只写
 * 「第一节」，而该行格子里一律标着 `[01-02节]`、第八行一律 `[09-10节]`。
 *
 * 优先级不能动：中文区间 → `(01,02小节)` → `(0102小节)` → 这个回退。
 * 旧样例走前两条、示例图走纯数字那条，都不受影响。
 */
export function parsePeriodLabel(text: string): [number, number] | null {
  const cn = /第\s*([一二三四五六七八九十]+)\s*[-—~至]\s*([一二三四五六七八九十]+)\s*节/.exec(text)
  if (cn) {
    const a = cnNum(cn[1])
    const b = cnNum(cn[2])
    if (a && b) return [Math.min(a, b), Math.max(a, b)]
  }

  const single = /第\s*([一二三四五六七八九十]+)\s*节/.exec(text)
  if (single) {
    const a = cnNum(single[1])
    if (a) {
      // 「第一节」本身只说了节次序号，真正的起止看括号里的 (01,02 小节)
      const pair = /[（(]\s*(\d{1,2})\s*[,，]\s*(\d{1,2})\s*小节/.exec(text)
      if (pair) {
        const p = Number(pair[1])
        const q = Number(pair[2])
        return [Math.min(p, q), Math.max(p, q)]
      }
      const wide = /[（(]\s*(\d{2})\s*(\d{2})\s*小节/.exec(text)
      if (wide) {
        const p = Number(wide[1])
        const q = Number(wide[2])
        return [Math.min(p, q), Math.max(p, q)]
      }
      // 超过第 6 档（第 11/12 节）说明这里的「第 N 节」是**单节**、不是档位，
      // 按原样返回，免得展开成 [21,22] 这种越界值
      return a <= 6 ? bandRange(a) : [a, a]
    }
  }

  // 「1-2 节」「1、2 节」这类纯数字写法
  const num = /(\d{1,2})\s*[-—~、,，]\s*(\d{1,2})\s*节/.exec(text)
  if (num) {
    const a = Number(num[1])
    const b = Number(num[2])
    return [Math.min(a, b), Math.max(a, b)]
  }

  return null
}

const WEEKDAY_CN: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
}

/** 「星期一 / 周一 / 礼拜一 / 星期日 / 星期天」→ 1~7；认不出返回 null */
export function parseWeekdayLabel(text: string): number | null {
  const m = /(?:星期|周|礼拜)\s*([一二三四五六日天])/.exec(text)
  if (m) return WEEKDAY_CN[m[1]] ?? null

  const en = /\b(mon|tue|wed|thu|fri|sat|sun)/i.exec(text)
  if (en) {
    const k = en[1].toLowerCase()
    return { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 }[k] ?? null
  }
  return null
}
