import type { CSSProperties } from 'react'
import { COURSE_COLORS, type Course, type CourseColor } from '@/types'

/**
 * 课程色块配色 —— 唯一真相源。
 *
 * 四组渐变取自官网介绍页里那张手机课表示意图（`官网/qingfeng/index.html` 的
 * `.c1`~`.c4`），深色底 + 白字，在米白纸面上足够醒目，也不用为每一档再配一套
 * 文字色。周视图格子、列表标签、详情页标签都从这里取色，别再各写一份。
 */
export const COURSE_SWATCHES: ReadonlyArray<{
  key: CourseColor
  label: string
  from: string
  to: string
}> = [
  { key: 'blue', label: '蓝', from: '#3d7dff', to: '#2f5fd0' },
  { key: 'green', label: '绿', from: '#4fb58a', to: '#2f8a66' },
  { key: 'purple', label: '紫', from: '#8b6cff', to: '#6a4bd6' },
  { key: 'orange', label: '橙', from: '#d08a4a', to: '#a8682f' },
]

/** 色块的「自动」预览：四色斜切拼成一块，让用户一眼看出这是随机/自动分配 */
export const AUTO_GRADIENT =
  'linear-gradient(135deg,#3d7dff 0 25%,#4fb58a 25% 50%,#8b6cff 50% 75%,#d08a4a 75%)'

export function isCourseColor(v: unknown): v is CourseColor {
  return typeof v === 'string' && (COURSE_COLORS as readonly string[]).includes(v)
}

/**
 * 按课程名分配一个稳定的颜色。
 *
 * 用名字而不是 id：同一门课在「导入 → 删除 → 重新导入」之后 id 会变，颜色却应该
 * 还是那个颜色；同名课程同色也符合直觉。哈希只做 31 进制累加，不追求散列质量，
 * 只要同一个标题每次都落到同一档即可。
 */
export function autoCourseColor(title: string): CourseColor {
  let h = 0
  for (const ch of title.trim()) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0
  return COURSE_COLORS[h % COURSE_COLORS.length]
}

/** 这门课实际使用的颜色：手选优先，没选就按名字自动分配 */
export function courseColorOf(c: Pick<Course, 'title' | 'color'>): CourseColor {
  return isCourseColor(c.color) ? c.color : autoCourseColor(c.title)
}

/** 取某一档的渐变字符串。传错值按自动色兜底，不让页面因为脏数据白屏 */
export function colorGradient(color: CourseColor | null | undefined, title = ''): string {
  const key = isCourseColor(color) ? color : autoCourseColor(title)
  const s = COURSE_SWATCHES.find((x) => x.key === key) ?? COURSE_SWATCHES[0]
  return `linear-gradient(155deg,${s.from},${s.to})`
}

/** 课程色块的背景样式（直接给 style 用） */
export function courseBlockStyle(c: Pick<Course, 'title' | 'color'>): CSSProperties {
  return { background: colorGradient(c.color, c.title) }
}
