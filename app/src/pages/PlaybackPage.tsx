import { Link, useParams } from 'react-router-dom'
import EmptyState from '@/components/EmptyState'
import PageHeader from '@/components/PageHeader'
import { IconArrowRight, IconCamera, IconCheck, IconClock, IconPin } from '@/components/Icons'
import { usePhotoStore } from '@/store/usePhotoStore'
import { useRouteStore } from '@/store/useRouteStore'
import type { Photo } from '@/types'
import { fmtDateTime } from '@/utils/date'

export default function PlaybackPage() {
  const { id = '' } = useParams()
  const route = useRouteStore((s) => s.routes.find((r) => r.id === id))
  const photos = usePhotoStore((s) => s.photos)

  if (!route) {
    return (
      <div className="animate-rise">
        <PageHeader title="路线不存在" back="/routes" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">该路线可能已被删除</p>
      </div>
    )
  }

  const done = [...route.checkpoints]
    .filter((c) => c.checkedIn && c.checkedAt)
    .sort((a, b) => (a.checkedAt ?? '').localeCompare(b.checkedAt ?? ''))

  const photoOf = (cpId: string): Photo | undefined =>
    photos.find((p) => p.checkpointId === cpId)

  if (done.length === 0) {
    return (
      <div className="animate-rise">
        <PageHeader title="回看这条路" back={`/routes/${route.id}`} />
        <EmptyState
          title="还没有打卡记录"
          desc="走到第一个点位打卡之后，这里会把整条路线串成一条时间轴。"
          action={
            <Link to={`/routes/${route.id}`} className="btn-primary">
              回到路线
              <IconArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      </div>
    )
  }

  const stamps = done.map((c) => c.checkedAt).filter((s): s is string => Boolean(s))
  const spanMin = stamps.length
    ? Math.max(
        1,
        Math.round(
          (new Date(stamps[stamps.length - 1]).getTime() - new Date(stamps[0]).getTime()) / 60000,
        ),
      )
    : 0

  return (
    <div className="animate-rise">
      <PageHeader
        title="回看这条路"
        subtitle={route.title}
        back={`/routes/${route.id}`}
      />

      {/* 小结 */}
      <section className="card mb-4 p-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          {[
            ['点位', `${done.length} / ${route.checkpoints.length}`],
            ['照片', `${done.filter((c) => photoOf(c.id)).length} 张`],
            ['用时', spanMin >= 60 ? `${(spanMin / 60).toFixed(1)} 小时` : `${spanMin} 分钟`],
          ].map(([k, v]) => (
            <div key={k}>
              <div className="text-[0.6875rem] text-muted">{k}</div>
              <div className="mt-0.5 text-[1rem] font-bold tabular-nums text-ink">{v}</div>
            </div>
          ))}
        </div>
      </section>

      {/* 时间轴 */}
      <ol className="relative pl-6">
        <span className="absolute bottom-2 left-[7px] top-2 w-[2px] bg-line/70" />

        {done.map((cp) => {
          const photo = photoOf(cp.id)
          return (
            <li key={cp.id} className="relative mb-4 last:mb-0">
              <span className="absolute -left-[22px] top-1 flex h-4 w-4 items-center justify-center rounded-full border-2 border-moss bg-paper">
                <span className="h-1.5 w-1.5 rounded-full bg-moss" />
              </span>

              <div className="card p-3.5">
                <div className="flex items-center gap-2">
                  <span className="tag bg-moss/10 text-moss">
                    <IconCheck className="mr-0.5 h-3 w-3" />
                    已打卡
                  </span>
                  <span className="inline-flex items-center gap-1 text-[0.6875rem] text-muted">
                    <IconClock className="h-3 w-3" />
                    {cp.checkedAt ? fmtDateTime(cp.checkedAt).slice(5) : ''}
                  </span>
                </div>

                <h3 className="mt-2 flex items-center gap-1.5 text-[0.875rem] font-medium text-ink">
                  <IconPin className="h-4 w-4 text-muted" />
                  {cp.name}
                </h3>

                {photo ? (
                  <Link to={`/photos/${photo.id}`} className="mt-2.5 block">
                    <img
                      src={photo.dataUrl}
                      alt={photo.caption}
                      className="w-full rounded-lg border border-line/70 object-cover"
                    />
                    <p className="mt-2 text-[0.75rem] leading-relaxed text-ink">{photo.caption}</p>
                  </Link>
                ) : (
                  <Link
                    to="/photos"
                    className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-dashed border-line bg-paper/40 px-3 py-2.5 transition hover:border-moss/40"
                  >
                    <IconCamera className="h-4 w-4 shrink-0 text-pale" />
                    <span className="text-[0.71875rem] text-muted">这个点位还没有留下照片</span>
                  </Link>
                )}

                <details className="mt-2.5">
                  <summary className="cursor-pointer text-[0.71875rem] text-muted">
                    回顾当时的问答
                  </summary>
                  <p className="mt-2 text-[0.71875rem] leading-relaxed text-muted">
                    {cp.quiz.question}
                  </p>
                  <p className="mt-1.5 text-[0.71875rem] text-moss">
                    正确答案：{cp.quiz.options[cp.quiz.answerIndex]}
                  </p>
                </details>
              </div>
            </li>
          )
        })}
      </ol>

      <p className="mt-5 px-1 text-center text-[0.6875rem] leading-relaxed text-pale">
        这些记录连同照片一起，构成这次实践活动的完整档案。
      </p>
    </div>
  )
}
