import { Link } from 'react-router-dom'
import PageHeader from '@/components/PageHeader'
import { IconArrowRight, IconCheck, IconPin, IconRoute } from '@/components/Icons'
import { useRouteStore } from '@/store/useRouteStore'
import type { Route } from '@/types'

/** 单条路线卡片 */
function RouteCard({ route }: { route: Route }) {
  const total = route.checkpoints.length
  const done = route.checkpoints.filter((c) => c.checkedIn).length
  const pct = total ? done / total : 0
  const complete = total > 0 && done === total

  return (
    /* .card 自带玻璃。`hover:bg-white` 会整块盖住玻璃，降到 /75；
       active 的按压缩放改成亮度 —— transform 让 backdrop-filter 每帧重新栅格化。 */
    <Link
      to={`/routes/${route.id}`}
      className="card block p-4 transition hover:border-moss/30 hover:bg-white/75 active:brightness-[.98]"
    >
      <div className="flex items-start gap-3">
        <span
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
            complete ? 'bg-moss text-white' : 'bg-moss/10 text-moss'
          }`}
        >
          {complete ? <IconCheck className="h-5 w-5" /> : <IconRoute className="h-5 w-5" />}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="min-w-0 flex-1 truncate text-[0.90625rem] font-medium text-ink">
              {route.title}
            </h3>
            {complete && <span className="tag shrink-0 bg-moss/10 text-moss">已完成</span>}
          </div>
          <p className="mt-1 line-clamp-2 text-[0.75rem] leading-relaxed text-muted">{route.desc}</p>
        </div>

        <IconArrowRight className="mt-1 h-4 w-4 shrink-0 text-pale" />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.71875rem] text-muted">
        <span className="inline-flex items-center gap-1">
          <IconPin className="h-3.5 w-3.5" />
          {route.origin} → {route.destination}
        </span>
        <span>全程约 {route.distanceKm} 公里</span>
        <span>{total} 个点位</span>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-faint">
          <div
            className="h-full rounded-full bg-moss transition-all duration-700"
            style={{ width: `${pct * 100}%` }}
          />
        </div>
        <span className="shrink-0 text-[0.71875rem] tabular-nums text-muted">
          {done} / {total}
        </span>
      </div>
    </Link>
  )
}

export default function RoutesPage() {
  const routes = useRouteStore((s) => s.routes)

  const doneCount = routes.filter((r) =>
    r.checkpoints.length ? r.checkpoints.every((c) => c.checkedIn) : false,
  ).length

  return (
    <div className="animate-rise">
      <PageHeader
        title="实践路线"
        subtitle={`3 条推荐路线 · 已走完 ${doneCount} 条`}
      />

      <div className="flex flex-col gap-3">
        {routes.map((r) => (
          <RouteCard key={r.id} route={r} />
        ))}
      </div>

      <p className="mt-4 px-1 text-[0.6875rem] leading-relaxed text-pale">
        到达点位后打卡并回答一个问题，答对即计入实践记录。打卡需要现场照片佐证。
      </p>
    </div>
  )
}
