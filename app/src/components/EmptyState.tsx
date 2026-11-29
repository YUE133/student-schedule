import type { ReactNode } from 'react'
import { IconSparkle } from './Icons'

interface Props {
  title: string
  desc?: string
  action?: ReactNode
}

export default function EmptyState({ title, desc, action }: Props) {
  return (
    /* 手写卡片的第三处：加 `.glass`、去掉 bg-white/40（原因同 CourseItem） */
    <div className="glass flex flex-col items-center rounded-card border border-dashed border-line px-6 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-moss/10 text-moss">
        <IconSparkle className="h-6 w-6" />
      </span>
      <p className="mt-4 text-[0.875rem] font-medium text-ink">{title}</p>
      {desc && <p className="mt-1.5 max-w-xs text-[0.78125rem] leading-relaxed text-muted">{desc}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}
