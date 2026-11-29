import type { ReactNode } from 'react'
import Booting from '@/components/Booting'
import EmptyState from '@/components/EmptyState'
import type { AdminList } from './useAdminList'

/**
 * 后台几个页面共用的小件。
 *
 * ⚠️ 抽在这里而不是各页各写一份：Segments / Sheet / ListMore 三个东西
 *    在用户管理、善举审核、内容管理里都要用（Sheet 两个页面用）。三份
 *    `overflow-x-auto` 的段控写法迟早会有一份忘了改。
 *
 * 学生端不引这个文件 —— 那边有自己的语义化类（.card / .btn / .tag），
 * 而且是手机优先，两边壳子的差别比共性大。
 */

/** 一排小段控（页内筛选，不改变路由） */
export function Segments({
  value,
  onChange,
  options,
}: {
  value: string
  onChange: (v: string) => void
  options: { k: string; label: string }[]
}) {
  return (
    <div className="flex shrink-0 items-center gap-1 overflow-x-auto rounded-lg border border-line/70 bg-white/60 p-1">
      {options.map((o) => (
        <button
          key={o.k || 'all'}
          type="button"
          onClick={() => onChange(o.k)}
          className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-[0.75rem] transition ${
            value === o.k ? 'bg-moss/10 font-medium text-moss' : 'text-muted hover:text-ink'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/**
 * 底部抽屉。**与全站用的是同一个实现**（`@/components/Sheet`），这里只做再导出 ——
 * 共用的那个 props 完全兼容（`title` 从 `string` 放宽到 `ReactNode`），
 * 所以三个调用点（重置密码 / 删除账号 / 照片详情）一个字都不用改。
 */
export { default as Sheet } from '@/components/Sheet'

/**
 * 「加载中 / 出错 / 空」三态，外加列表本体。
 *
 * ⚠️ 学生端**没有** loading 态（靠 status='ready' 闸门，进来时数据已经在了），
 *    后台是每页自取，所以这一层是后台独有的。直接用现成的 <Booting/>，
 *    不新造 spinner。
 *
 * ⚠️ 三态判断顺序不能换：先看错误。出错时 items 一定是空的，
 *    先判空就会显示「没有记录」——把一次失败伪装成「一切正常」。
 */
export function ListState<T>({
  list,
  emptyTitle,
  emptyDesc,
  children,
}: {
  list: AdminList<T>
  emptyTitle: string
  emptyDesc?: string
  /** items 非空时渲染。不用自己判空 */
  children: (items: T[]) => ReactNode
}) {
  if (list.error) {
    return (
      <div className="mt-4">
        <EmptyState title="没能读到数据" desc={list.error} />
      </div>
    )
  }
  if (list.loading) return <Booting label="正在读取…" />
  if (list.items.length === 0) {
    return (
      <div className="mt-4">
        <EmptyState title={emptyTitle} desc={emptyDesc} />
      </div>
    )
  }
  return <>{children(list.items)}</>
}

/**
 * 列表底部：还有就「加载更多」，没有了就说明「已显示全部 N 条」。
 *
 * ⚠️ 一定要显示总数 —— 后台的默认 limit 是 20，不说明的话
 *    管理员看到 20 条会以为库里就只有 20 条。
 */
export function ListMore<T>({ list, unit = '条' }: { list: AdminList<T>; unit?: string }) {
  if (list.loading || list.items.length === 0) return null
  return (
    <div className="mt-3 flex items-center justify-center">
      {list.hasMore ? (
        <button
          type="button"
          className="btn-ghost"
          disabled={list.loadingMore}
          onClick={() => void list.loadMore()}
        >
          {list.loadingMore
            ? '读取中…'
            : `加载更多（已显示 ${list.items.length} / ${list.total} ${unit}）`}
        </button>
      ) : (
        <p className="text-[0.71875rem] text-pale">
          已显示全部 {list.total} {unit}
        </p>
      )}
    </div>
  )
}

/** 「数据总览」等页面用的一句话说明块 */
export function Note({ icon, children }: { icon?: ReactNode; children: ReactNode }) {
  return (
    <p className="mt-4 flex items-start gap-2 rounded-card border border-line/60 bg-white/50 px-3.5 py-3 text-[0.6875rem] leading-relaxed text-muted">
      {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
      <span className="min-w-0 flex-1">{children}</span>
    </p>
  )
}
