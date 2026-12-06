import { useEffect, useState } from 'react'
import { ApiError } from '@/api/http'
import { adminApi, type AdminDorm } from '@/api/admin'
import Booting from '@/components/Booting'
import PageHeader from '@/components/PageHeader'

/**
 * 寝室长看板（管理员）。
 *
 * 只展示统计：寝室、寝室长、成员数、本周签到/不合格、累计星级。
 * **不展示任何照片** —— 值日照片可能拍到寝室内部，管理员看板不需要看，
 * 后端 dormList 也只返回计数（见 api/admin.cjs 的注释）。
 */
export default function AdminDormsPage() {
  const [items, setItems] = useState<AdminDorm[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    void adminApi
      .dormList()
      .then((r) => setItems(r.items))
      .catch((e) => setError(e instanceof ApiError ? e.message : '加载失败，请稍后重试'))
  }, [])

  if (error) {
    return (
      <div className="animate-rise">
        <PageHeader title="寝室长看板" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">{error}</p>
      </div>
    )
  }
  if (!items) return <Booting />

  return (
    <div className="animate-rise">
      <PageHeader title="寝室长看板" subtitle="所有寝室的本周值日概况（不含照片）" />

      {items.length === 0 ? (
        <p className="card py-12 text-center text-[0.8125rem] text-muted">
          还没有寝室创建值日群
        </p>
      ) : (
        <div className="space-y-3">
          {items.map((d) => (
            <section key={d.id} className="card p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[0.875rem] font-medium text-ink">{d.name}</p>
                  <p className="mt-0.5 text-[0.6875rem] text-muted">
                    寝室长 {d.ownerName} · {d.memberCount} 人 · 邀请码 {d.inviteCode}
                  </p>
                </div>
                <span className="shrink-0 text-[0.75rem] text-muted">{d.totalStars} 星</span>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                <div className="rounded-lg bg-paper/60 py-2">
                  <p className="text-[1rem] font-bold tabular-nums text-ink">{d.weekChecks}</p>
                  <p className="text-[0.625rem] text-muted">本周签到</p>
                </div>
                <div className="rounded-lg bg-paper/60 py-2">
                  <p className="text-[1rem] font-bold tabular-nums text-ink">{d.weekRejected}</p>
                  <p className="text-[0.625rem] text-muted">本周不合格</p>
                </div>
                <div className="rounded-lg bg-paper/60 py-2">
                  <p className="text-[1rem] font-bold tabular-nums text-ink">{d.totalApproved}</p>
                  <p className="text-[0.625rem] text-muted">累计合格</p>
                </div>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
