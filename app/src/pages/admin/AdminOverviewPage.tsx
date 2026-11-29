import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ApiError } from '@/api/http'
import { adminApi, type AdminStats } from '@/api/admin'
import Booting from '@/components/Booting'
import EmptyState from '@/components/EmptyState'
import PageHeader from '@/components/PageHeader'
import { IconChevronRight, IconHeart, IconShield } from '@/components/Icons'
import { fmtDate } from '@/utils/date'

/**
 * 数据总览。
 *
 * ⚠️ 这里**没有趋势图**，是有意的：
 *    1. 后端的 /api/admin/stats 给的是一组**标量**（总数、7 天新增），
 *       没有按天分桶的序列。要画柱图就得在前端编一段数据出来 —— 后台不做这种事。
 *    2. 就算有了序列也只画**单序列**：配色实测过 moss #2F6B57 与 cinnabar #B5432F
 *       在纸色底上的红色盲色差 ΔE 只有 5.9（下限 6），两条序列摆一起分不开。
 *       所以整页只有 moss 一种数据色，朱砂只用在「需要你动手」的那一张卡上，
 *       而且一定同时带文字标签（色 + 字，不能只靠颜色）。
 */

/** 一张小计数卡 */
function Stat({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="rounded-card border border-line/60 bg-white/60 px-3.5 py-3">
      <div className="text-[0.71875rem] text-muted">{label}</div>
      <div className="mt-1 text-[1.25rem] font-bold leading-none tabular-nums text-ink">{value}</div>
      {note && <div className="mt-1.5 text-[0.65625rem] text-pale">{note}</div>}
    </div>
  )
}

/** 一组计数卡（带小节标题） */
function Group({
  title,
  children,
  cols = 4,
}: {
  title: string
  children: ReactNode
  cols?: number
}) {
  return (
    <section className="mt-4">
      <h2 className="mb-2 text-[0.8125rem] font-medium text-ink">{title}</h2>
      <div
        className={`grid grid-cols-2 gap-2.5 ${cols === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-4'}`}
      >
        {children}
      </div>
    </section>
  )
}

export default function AdminOverviewPage() {
  const [data, setData] = useState<AdminStats | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    let alive = true
    adminApi
      .stats()
      .then((d) => {
        if (alive) setData(d)
      })
      .catch((e) => {
        if (alive) setErr(e instanceof ApiError ? e.message : '读取失败，请稍后重试')
      })
    return () => {
      alive = false
    }
  }, [])

  if (err) return <EmptyState title="没能读到统计数据" desc={err} />
  if (!data) return <Booting label="正在统计…" />

  const { users, content, deeds, checkins, points } = data

  return (
    <div className="animate-rise">
      <PageHeader title="数据总览" subtitle="全站账号、内容与审核状态一览" />

      {/* ── 唯一一张需要动作的卡：待审核 ──
          整页只有这里用朱砂，而且数字旁边永远带着「待审核善举」这几个字 */}
      <Link
        to="/admin/deeds"
        className={`card flex items-center gap-4 p-4 transition hover:border-cinnabar/30 ${
          deeds.pending > 0 ? 'border-cinnabar/25 bg-cinnabar/[.04]' : ''
        }`}
      >
        <span
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
            deeds.pending > 0 ? 'bg-cinnabar/10 text-cinnabar' : 'bg-moss/10 text-moss'
          }`}
        >
          <IconHeart className="h-6 w-6" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[0.75rem] text-muted">待审核善举</div>
          <div
            className={`mt-0.5 text-[1.875rem] font-bold leading-none tabular-nums ${
              deeds.pending > 0 ? 'text-cinnabar' : 'text-ink'
            }`}
          >
            {deeds.pending}
          </div>
          <div className="mt-1.5 text-[0.71875rem] leading-relaxed text-muted">
            {deeds.pending > 0
              ? '有同学提交了善举，通过后由系统为其计入积分'
              : '全部审完了。学生新提交的善举会出现在这里'}
          </div>
        </div>
        <IconChevronRight className="h-4 w-4 shrink-0 text-pale" />
      </Link>

      <Group title="账号" cols={4}>
        <Stat label="账号总数" value={users.total} />
        <Stat label="学生" value={users.student} note={`管理员 ${users.admin} 个`} />
        <Stat label="近 7 天新增" value={users.newIn7d} />
        <Stat label="已停用" value={users.disabled} />
      </Group>

      <Group title="善举与打卡">
        <Stat label="善举总数" value={deeds.total} />
        <Stat label="已通过" value={deeds.approved} />
        <Stat label="未通过" value={deeds.rejected} />
        <Stat
          label="打卡记录"
          value={checkins.total}
          note={`${checkins.users} 位同学参与过`}
        />
      </Group>

      <Group title="内容">
        <Stat label="课程" value={content.courses} />
        <Stat label="路线模板" value={content.routesTemplate} />
        <Stat label="路线点位" value={content.checkpoints} />
        <Stat label="影集照片" value={content.photos} />
      </Group>

      {/* 全站积分：单序列，只有数字没有对比，所以直接用文字点明口径 */}
      <section className="mt-4">
        <div className="rounded-card border border-line/60 bg-moss/[.05] px-4 py-3.5">
          <div className="text-[0.71875rem] text-muted">全站累计积分</div>
          <div className="mt-1 text-[1.625rem] font-bold leading-none tabular-nums text-moss">
            {points.total}
          </div>
          <div className="mt-1.5 text-[0.65625rem] leading-relaxed text-pale">
            由 point_logs 累加得出，是积分的唯一真相来源。删除课程或照片不会回收已发的分。
          </div>
        </div>
      </section>

      <div className="mt-4 grid gap-3 wide:grid-cols-2">
        {/* ── 最近待审核 ── */}
        <section className="card p-4">
          <h2 className="text-[0.8125rem] font-medium text-ink">最久没审的几条</h2>
          {data.recentPendingDeeds.length === 0 ? (
            <p className="mt-3 text-[0.75rem] text-muted">没有待审核的善举。</p>
          ) : (
            <ul className="mt-2.5 flex flex-col">
              {data.recentPendingDeeds.map((d) => (
                <li
                  key={d.id}
                  className="flex items-center gap-2.5 border-b border-line/50 py-2 last:border-0"
                >
                  <span className="tag shrink-0 bg-cinnabar/10 text-cinnabar">待审核</span>
                  <span className="min-w-0 flex-1 truncate text-[0.78125rem] text-ink">{d.type}</span>
                  <span className="shrink-0 text-[0.71875rem] text-muted">{d.userName}</span>
                  <span className="shrink-0 text-[0.6875rem] tabular-nums text-pale">{d.date}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* ── 最近注册 ── */}
        <section className="card p-4">
          <h2 className="text-[0.8125rem] font-medium text-ink">最近注册的账号</h2>
          <ul className="mt-2.5 flex flex-col">
            {data.recentUsers.map((u) => (
              <li
                key={u.id}
                className="flex items-center gap-2.5 border-b border-line/50 py-2 last:border-0"
              >
                <span className="min-w-0 flex-1 truncate text-[0.78125rem] text-ink">
                  {u.displayName}
                </span>
                <span className="shrink-0 text-[0.71875rem] text-muted">@{u.username}</span>
                {u.role === 'admin' ? (
                  <span className="tag shrink-0 bg-cinnabar/10 text-cinnabar">管理员</span>
                ) : (
                  <span className="tag shrink-0 bg-line/50 text-muted">学生</span>
                )}
                <span className="hidden shrink-0 text-[0.6875rem] tabular-nums text-pale sm:inline">
                  {fmtDate(new Date(u.createdAt)).slice(5)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <p className="mt-4 flex items-start gap-2 rounded-card border border-line/60 bg-white/50 px-3.5 py-3 text-[0.6875rem] leading-relaxed text-muted">
        <IconShield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-moss" />
        管理后台的所有写操作都会记进服务器日志（谁、对哪个账号、做了什么），但不会记录任何密码。
      </p>
    </div>
  )
}
