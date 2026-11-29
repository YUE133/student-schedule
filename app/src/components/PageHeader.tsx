import type { ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { goBack } from '@/utils/back'
import { IconChevronLeft } from './Icons'

interface Props {
  title: string
  subtitle?: string
  /**
   * 兜底返回路径，传了就显示返回箭头。
   *
   * 箭头**优先退历史上一页**，只有直接打开 / 刷新 / 深链进来、没有上一页时
   * 才退回这个路径（见 utils/back.ts 的 goBack）。所以它不再是「永远跳这里」，
   * 而是「没有来时路的时候回这里」。
   */
  back?: string
  /**
   * 自定义返回动作。传了就以它为准，`back` 只负责「要不要显示返回箭头」。
   *
   * 唯一的使用者是导入页：它的「核对」是页面内的一个步骤，返回应该先退回
   * 「选文件」，而不是直接离开整页（见 ImportPage 里的 onBack）。
   * 普通页面不要传 —— 默认的 goBack 已经会按来时的路退回去。
   */
  onBack?: () => void
  action?: ReactNode
}

export default function PageHeader({ title, subtitle, back, onBack, action }: Props) {
  const nav = useNavigate()

  /*
   * `glass-header` 的规则写在 index.css 的**无层区**，且限定在 `.app-shell` 之内：
   * 学生端它会吸顶成一条玻璃（内容从底下穿过才看得见模糊），
   * 桌面端（≥1200px）自动退回文档流。
   * ⚠️ 这里保留的 `mb-5 / wide:mb-7` 只是给**后台页**用的 —— 后台不走 AppShell，
   *    那条无层规则不匹配，间距还是它们说了算。别以为重复了就删。
   */
  return (
    <header className="glass-header mb-5 flex items-start gap-3 wide:mb-7">
      {(back || onBack) && (
        <button
          type="button"
          onClick={() => {
            if (onBack) onBack()
            else if (back) goBack(nav, back)
          }}
          aria-label="返回"
          className="-ml-1.5 mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-white/80 hover:text-ink"
        >
          <IconChevronLeft className="h-[19px] w-[19px]" />
        </button>
      )}

      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[1.1875rem] font-bold leading-tight text-ink wide:text-[1.375rem]">
          {title}
        </h1>
        {subtitle && <p className="mt-1 text-[0.78125rem] leading-relaxed text-muted">{subtitle}</p>}
      </div>

      {action && <div className="shrink-0">{action}</div>}
    </header>
  )
}
