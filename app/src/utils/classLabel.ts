import type { ClassInfo } from '@/api'

/**
 * 班级的统一显示名：`学院 · 专业 · 25 级 1 班`。
 *
 * ⚠️ 唯一键扩展后，同一个「25 级 1 班」会同时存在于多个学院/专业 ——
 *    只写级班号，后台列表和删除确认里根本分不清是哪一个。
 *
 * 没选班级（级数/班号缺失）时返回空串，由调用方决定写「未选班级」还是留白。
 */
export interface ClassLabelInput {
  college?: string | null
  major?: string | null
  gradeNo?: number | null
  classNo?: number | null
}

export function classLabelOf(c: ClassLabelInput): string {
  if (c.gradeNo == null || c.classNo == null) return ''
  const parts: string[] = []
  if (c.college) parts.push(c.college)
  if (c.major) parts.push(c.major)
  parts.push(`${c.gradeNo} 级 ${c.classNo} 班`)
  return parts.join(' · ')
}

/** 只取「25 级 1 班」这一截，用于空间紧张的地方 */
export function classShortLabelOf(c: ClassLabelInput): string {
  if (c.gradeNo == null || c.classNo == null) return ''
  return `${c.gradeNo} 级 ${c.classNo} 班`
}

/** 从 /api/classes 的 ClassInfo 得到完整标签 */
export function classInfoLabel(c: ClassInfo | null): string {
  return c ? classLabelOf(c) : ''
}
