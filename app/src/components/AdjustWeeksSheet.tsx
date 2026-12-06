import { useState } from 'react'
import Sheet from '@/components/Sheet'
import { useCourseStore } from '@/store/useCourseStore'
import { currentWeek } from '@/utils/date'
import { formatRangesCN, MAX_WEEK, removeWeeks } from '@/utils/weeks'
import type { Course } from '@/types'

/**
 * 「停一段时间」：只做周期调整，选起止周，把这段从上课周次里挖掉。
 *
 * 早期的三选一（这周不上 / 停一段时间 / 本学期不再上）已经拆成课程详情页
 * 上的三个独立按钮，所以这里**只保留周期调整**这一件事。
 */
export default function AdjustWeeksSheet({
  course,
  onClose,
}: {
  course: Course
  onClose: () => void
}) {
  const updateCourse = useCourseStore((s) => s.updateCourse)
  const sch = course.schedule

  const now = Math.min(MAX_WEEK, Math.max(1, currentWeek()))
  const [from, setFrom] = useState(now)
  const [to, setTo] = useState(now)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (sch.kind !== 'weekly') return null

  const preview = removeWeeks(sch.weekRanges, sch.weekType, from, to)
  const empty = preview.weekRanges.length === 0

  const submit = async () => {
    if (empty) return
    setBusy(true)
    setError('')
    try {
      const ok = await updateCourse(course.id, {
        schedule: {
          kind: 'weekly',
          weekday: sch.weekday,
          startPeriod: sch.startPeriod,
          endPeriod: sch.endPeriod,
          weekRanges: preview.weekRanges,
          weekType: preview.weekType,
        },
      })
      if (!ok) throw new Error('保存失败，请重试')
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败')
    } finally {
      setBusy(false)
    }
  }

  const weekOptions = Array.from({ length: MAX_WEEK }, (_, i) => i + 1)

  return (
    <Sheet
      title="调整上课周期"
      subtitle={course.title}
      onClose={onClose}
      dismissible
      busy={busy}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn-ghost flex-1" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary flex-1"
            onClick={() => void submit()}
            disabled={busy || empty}
          >
            确认调整
          </button>
        </div>
      }
    >
      <p className="text-[0.75rem] leading-relaxed text-muted">当前：{formatRangesCN(sch.weekRanges)}</p>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-[0.78125rem] text-ink">
        从第
        <select className="field w-24" value={from} onChange={(e) => setFrom(Number(e.target.value))}>
          {weekOptions.map((w) => (
            <option key={w} value={w}>
              {w} 周
            </option>
          ))}
        </select>
        到第
        <select
          className="field w-24"
          value={to}
          onChange={(e) => {
            const v = Number(e.target.value)
            setTo(v)
            // 结束周不能早于起始周：用户往回选时把起始周一起带过去
            if (v < from) setFrom(v)
          }}
        >
          {weekOptions.map((w) => (
            <option key={w} value={w}>
              {w} 周
            </option>
          ))}
        </select>
      </div>

      <div
        className={`mt-4 rounded-xl border p-3 text-[0.75rem] leading-relaxed ${
          empty ? 'border-cinnabar/40 bg-cinnabar/[.05] text-cinnabar' : 'border-line/70 bg-paper/60 text-ink'
        }`}
      >
        {empty ? (
          <>调整后一周都不剩了。请改用「本学期不再上」，或直接删除这门课。</>
        ) : (
          <>
            调整后：<span className="font-medium">{formatRangesCN(preview.weekRanges)}</span>
          </>
        )}
      </div>

      {error && <p className="mt-3 text-[0.75rem] text-cinnabar">{error}</p>}
    </Sheet>
  )
}
