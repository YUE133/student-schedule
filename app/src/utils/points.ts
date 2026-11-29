import type { Level } from '@/types'

/** 积分规则 —— 与《项目需求文档》3.5.2 一致 */
export const POINT_RULES = {
  course: { value: 10, label: '完成一门课程' },
  note: { value: 5, label: '撰写学习笔记' },
  checkin: { value: 15, label: '路线打卡' },
  quiz: { value: 10, label: '点位问答答对' },
  photo: { value: 8, label: '上传带水印现场照片' },
  deed: { value: 20, label: '记录好人好事' },
  route: { value: 50, label: '完成整条路线' },
} as const

export type PointSource = keyof typeof POINT_RULES

export const LEVELS: { name: Level; min: number; max: number }[] = [
  { name: '清风新芽', min: 0, max: 299 },
  { name: '廉洁青苗', min: 300, max: 799 },
  { name: '清廉先锋', min: 800, max: Number.POSITIVE_INFINITY },
]

export function levelOf(points: number): Level {
  for (const l of LEVELS) {
    if (points >= l.min && points <= l.max) return l.name
  }
  return '清风新芽'
}

/** 距下一等级还差多少分；已是最高级返回 null */
export function toNextLevel(points: number): { next: Level; need: number; progress: number } | null {
  const i = LEVELS.findIndex((l) => l.name === levelOf(points))
  const cur = LEVELS[i]
  const next = LEVELS[i + 1]
  if (!next) return null
  const span = next.min - cur.min
  const done = points - cur.min
  return { next: next.name, need: next.min - points, progress: Math.min(1, done / span) }
}

export function pointsOf(source: PointSource): number {
  return POINT_RULES[source].value
}
