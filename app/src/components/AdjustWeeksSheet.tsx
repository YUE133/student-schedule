import { useState } from 'react'
import Sheet from '@/components/Sheet'
import { useCourseStore } from '@/store/useCourseStore'
import { currentWeek } from '@/utils/date'
import { formatRangesCN, MAX_WEEK, removeWeeks } from '@/utils/weeks'
import type { Course } from '@/types'

/**
 * 调整上课周次。
 *
 * 三种操作共用同一个「从周次集合里挖掉一段」的算法（`removeWeeks`）：
 *   · 这周不上     —— 挖掉某一周
 *   · 停一段时间   —— 挖掉 [from, to]
 *   · 本学期不再上 —— 不挖周次，直接把课程标成停课（数据保留、可恢复）
 *
 * ⚠️ 挖完可能一段都不剩（比如整学期只有 1 周、又把那周删了）。这时不写库，
 *    提示用户「改成停课或直接删除」—— 空周次的课程在课表里没有意义，
 *    后端也会以 `至少保留一段` 拒绝。
 */
type Mode = 'week' | 'range' | 'suspend'

const MODES: { k: Mode; label: string; desc: string }[] = [
  { k: 'week', label: '这周不上', desc: '只跳过选中的这一周' },
  { k: 'range', label: '停一段时间', desc: '从第 X 周停到第 Y 周' },
  { k: 'suspend', label: '本学期不再上', desc: '课程保留在课表里，显示为「已停课」' },
]

export default function AdjustWeeksSheet({
  course,
  onClose,
  initialMode = 'week',
}: {
  course: Course
  onClose: () => void
  /** 从哪个操作进来：课程页三个按钮分别对应 week / range / suspend */
  initialMode?: Mode
}) {
  const updateCourse = useCourseStore((s) => s.updateCourse)
  const sch = course.schedule

  // 当前周兜底在 1~MAX_WEEK：学期开始前 currentWeek 可能 ≤ 0，下拉框会空
  const now = Math.min(MAX_WEEK, Math.max(1, currentWeek()))
  const [mode, setMode] = useState<Mode>(initialMode)
  const [week, setWeek] = useState(now)
  const [from, setFrom] = useState(now)
  const [to, setTo] = useState(now)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // 一次性活动没有周次，理论上入口不会显示；这里再挡一次，避免被别处调用
  if (sch.kind !== 'weekly') return null

  const preview =
    mode === 'week'
      ? removeWeeks(sch.weekRanges, sch.weekType, week, week)
      : mode === 'range'
        ? removeWeeks(sch.weekRanges, sch.weekType, from, to)
        : null
  const empty = preview !== null && preview.weekRanges.length === 0

  const submit = async () => {
    setBusy(true)
    setError('')
    try {
      if (mode === 'suspend') {
        if (!(await updateCourse(course.id, { suspended: true }))) throw new Error('保存失败，请重试')
      } else {
        if (!preview || empty) return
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
      }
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
      title="调整上课周次"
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
            {mode === 'suspend' ? '标记为停课' : '确认调整'}
          </button>
        </div>
      }
    >
      <p className="text-[0.75rem] leading-relaxed text-muted">
        当前：{formatRangesCN(sch.weekRanges)} · {nowText(sch.weekType)}
      </p>

      <div className="mt-3 grid gap-2">
        {MODES.map((m) => (
          <button
            key={m.k}
            type="button"
            onClick={() => setMode(m.k)}
            className={`rounded-xl border p-3 text-left transition ${
              mode === m.k
                ? 'border-moss/60 bg-moss/[.06]'
                : 'border-line/70 bg-white/60 hover:border-moss/35'
            }`}
          >
            <p className="text-[0.8125rem] font-medium text-ink">{m.label}</p>
            <p className="mt-0.5 text-[0.6875rem] text-muted">{m.desc}</p>
          </button>
        ))}
      </div>

      {mode === 'week' && (
        <label className="mt-4 flex items-center gap-3 text-[0.78125rem] text-ink">
          跳过第
          <select
            className="field w-24"
            value={week}
            onChange={(e) => setWeek(Number(e.target.value))}
          >
            {weekOptions.map((w) => (
              <option key={w} value={w}>
                {w} 周
              </option>
            ))}
          </select>
        </label>
      )}

      {mode === 'range' && (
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
      )}

      {mode !== 'suspend' && (
        <div
          className={`mt-4 rounded-xl border p-3 text-[0.75rem] leading-relaxed ${
            empty ? 'border-cinnabar/40 bg-cinnabar/[.05] text-cinnabar' : 'border-line/70 bg-paper/60 text-ink'
          }`}
        >
          {empty ? (
            <>调整后一周都不剩了。请改用「本学期不再上」，或直接删除这门课。</>
          ) : (
            <>
              调整后：<span className="font-medium">{formatRangesCN(preview!.weekRanges)}</span>
            </>
          )}
        </div>
      )}

      {mode === 'suspend' && (
        <div className="mt-4 rounded-xl border border-line/70 bg-paper/60 p-3 text-[0.75rem] leading-relaxed text-muted">
          课程和打卡记录都会保留，课表里显示为「已停课」，不再提醒、不能打卡。
          学期内随时可以在课程详情页恢复。
        </div>
      )}

      {error && <p className="mt-3 text-[0.75rem] text-cinnabar">{error}</p>}
    </Sheet>
  )
}

/** 周次类型的中文说法（这里只需要一句短说明） */
function nowText(t: 'all' | 'odd' | 'even'): string {
  return t === 'odd' ? '单周' : t === 'even' ? '双周' : '每周'
}
