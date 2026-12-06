import { useEffect, useState } from 'react'
import Sheet from '@/components/Sheet'
import { dormApi } from '@/api/dorm'
import type { Dorm } from '@/types'

interface ReportRow {
  id: string
  weekStart: string
  createdAt: string
}

/**
 * 寝室长控制台。
 *
 * 汇总本周值日情况、待审核、换值日记录和已生成的周报。只给寝室长看 ——
 * 入口在 DormPage 的标题栏，服务端的排班/审核接口本身也做了 owner 校验，
 * 这里只是把散在各处的信息集中到一屏。
 */
export default function DormConsoleSheet({ dorm, onClose }: { dorm: Dorm; onClose: () => void }) {
  const [reports, setReports] = useState<ReportRow[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    dormApi
      .reports(dorm.id)
      .then((r) => {
        if (alive) setReports(r.reports.map((x) => ({ id: x.id, weekStart: x.weekStart, createdAt: x.createdAt })))
      })
      .catch(() => {})
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [dorm.id])

  const nameOf = (id: number) => dorm.members.find((m) => m.userId === id)?.name ?? `#${id}`
  const pending = dorm.checks.filter((c) => c.status === 'pending')
  const approved = dorm.checks.filter((c) => c.status === 'approved')
  const rejected = dorm.checks.filter((c) => c.status === 'rejected')
  const totalStars = dorm.rank.reduce((s, r) => s + r.stars, 0)

  return (
    <Sheet title="寝室控制台" subtitle={dorm.name} onClose={onClose} dismissible>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="本周签到" value={dorm.checks.length} />
        <Stat label="待审核" value={pending.length} />
        <Stat label="本周合格" value={approved.length} />
        <Stat label="本周不合格" value={rejected.length} />
        <Stat label="累计星数" value={totalStars} />
        <Stat label="成员" value={dorm.members.length} />
      </div>

      {pending.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-2 text-[0.8125rem] font-medium text-ink">待你审核</h3>
          <div className="space-y-2">
            {pending.map((c) => (
              <div key={c.id} className="rounded-xl border border-line/70 p-3 text-[0.75rem] text-ink">
                {c.date.slice(5)} · {nameOf(c.userId)}
                {c.makeup && <span className="ml-1 text-[0.625rem] text-pale">补签</span>}
              </div>
            ))}
          </div>
        </section>
      )}

      {dorm.swaps.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-2 text-[0.8125rem] font-medium text-ink">换值日记录</h3>
          <div className="space-y-2">
            {dorm.swaps.map((s) => (
              <div key={s.id} className="rounded-xl border border-line/70 p-3 text-[0.75rem] text-ink">
                {nameOf(s.fromUser)} → {nameOf(s.toUser)} · {s.fromDate.slice(5)}
                {s.kind === 'swap' ? ` 换 ${s.toDate?.slice(5) ?? ''}` : '（代班）'}
                <span className="ml-2 text-[0.625rem] text-pale">
                  {s.status === 'accepted' ? '已接受' : s.status === 'pending' ? '待回复' : '已拒绝'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mt-4">
        <h3 className="mb-2 text-[0.8125rem] font-medium text-ink">周报</h3>
        {loading ? (
          <p className="text-[0.75rem] text-muted">加载中…</p>
        ) : reports.length === 0 ? (
          <p className="text-[0.75rem] text-muted">每周日 22:00 自动生成</p>
        ) : (
          <div className="space-y-2">
            {reports.map((r) => (
              <div key={r.id} className="rounded-xl border border-line/70 p-3 text-[0.75rem] text-ink">
                {r.weekStart} 那一周
                <span className="ml-2 text-[0.625rem] text-pale">已生成</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </Sheet>
  )
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-paper/60 px-3 py-2.5">
      <p className="text-[0.65625rem] text-muted">{label}</p>
      <p className="mt-0.5 text-[1.125rem] font-bold tabular-nums text-ink">{value}</p>
    </div>
  )
}
