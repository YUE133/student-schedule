import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import PageHeader from '@/components/PageHeader'
import CourseColorPicker from '@/components/CourseColorPicker'
import CourseFields, { type CourseFieldValue } from '@/components/CourseFields'
import { IconCheck } from '@/components/Icons'
import { useCourseStore } from '@/store/useCourseStore'
import { CATEGORIES, type Category, type CourseColor } from '@/types'
import { goBack } from '@/utils/back'
import { WEEK_NAMES, currentWeek } from '@/utils/date'
import { bellOf, periodEnd, periodStart } from '@/utils/periods'
import { normalizeRanges } from '@/utils/weeks'

/** 手动录入的课默认按「专业课」归类 —— 它是最中性的一档 */
const DEFAULT_CATEGORY: Category = '专业课'

const EMPTY: CourseFieldValue = {
  title: '',
  teacher: '',
  place: '',
  weekday: 1,
  startPeriod: 1,
  endPeriod: 2,
  weekRanges: [[1, 16]],
  weekType: 'all',
}

/**
 * 手动添加一门课。
 *
 * 走整页表单而不是弹层：八个字段在手机上做 Sheet 会很高、还会和软键盘打架，
 * 站内已有整页表单的先例（`DeedNewPage`）。
 *
 * ⚠️ 只建**周期性**课程（`kind: 'weekly'`）。一次性活动那条线是「好人好事 / 实践路线」的
 *    场景，不该从这里进。
 */
export default function CourseNewPage() {
  const nav = useNavigate()
  const [params] = useSearchParams()
  const addCourse = useCourseStore((s) => s.addCourse)

  /**
   * 「本周加课」入口带 `?week=this` 进来：周次默认只填当前这一周，
   * 剩下的字段用户照常填。普通「添加」还是默认 1~16 周。
   */
  const thisWeekOnly = params.get('week') === 'this'
  const cw = Math.max(1, currentWeek())
  const [draft, setDraft] = useState<CourseFieldValue>(() =>
    thisWeekOnly ? { ...EMPTY, weekRanges: [[cw, cw]] } : EMPTY,
  )
  const [category, setCategory] = useState<Category>(DEFAULT_CATEGORY)
  /** undefined = 自动（按课程名分配）。明确选一档才落库 */
  const [color, setColor] = useState<CourseColor | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  const patch = (p: Partial<CourseFieldValue>) => setDraft((d) => ({ ...d, ...p }))

  // 后端 `schedule.cjs` 对这三个字段是**必填**（`str()` 默认 required），空着会被 400 打回。
  // 所以这里不能像别处那样标「选填」—— 标了就是骗人
  const filled = draft.title.trim() && draft.teacher.trim() && draft.place.trim()
  // 节次被清空时是 0/0，`0 >= 0` 会放它过去，然后被后端 400 打回。判据和
  // utils/conflict.ts 的 timingFilled 是同一条：起 >= 1，且止 >= 起
  const periodOk = draft.startPeriod >= 1 && draft.endPeriod >= draft.startPeriod
  // CourseFields 的每段都保证「止 >= 起」，这里只需挡住「一段都不剩」——
  // 段里的数越界、倒序由 normalizeRanges 顺手丢掉
  const pickedWeeks = normalizeRanges(draft.weekRanges)
  const weekOk = pickedWeeks.length > 0
  const canSubmit = Boolean(filled) && periodOk && weekOk

  // 作息按教学楼分六套，从教室号里认 —— 填完地点就把这门课的上课时刻算给用户看
  const bell = draft.place.trim() ? bellOf(draft.place) : null
  const startAt = bell ? periodStart(draft.startPeriod, draft.place) : ''
  const endAt = bell ? periodEnd(draft.endPeriod, draft.place) : ''

  async function submit() {
    if (!canSubmit || busy) return
    setBusy(true)
    try {
      const created = await addCourse({
        title: draft.title.trim(),
        teacher: draft.teacher.trim(),
        place: draft.place.trim(),
        category,
        color,
        source: 'manual',
        schedule: {
          kind: 'weekly',
          weekday: draft.weekday,
          startPeriod: draft.startPeriod,
          endPeriod: draft.endPeriod,
          // 保存前统一规范化：合并相邻/重叠的段，让 `1-8` + `9` 只留一种写法
          weekRanges: pickedWeeks,
          weekType: draft.weekType,
        },
      })
      // 失败时不要跳走 —— 提示条已经说明原因了（`guarded` 负责弹）
      // 保存成功后「退回去」而不是再压一层 /courses：push 的话历史会变成
      // 「课表 → 新增 → 课表」，在课表页按返回又回到刚提交完的表单
      if (created) goBack(nav, '/courses')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="animate-rise">
      <PageHeader title="添加课程" subtitle="课程名称、授课教师、上课地点都要填" back="/courses" />

      <div className="card p-4">
        <CourseFields value={draft} onChange={patch} />

        <div className="mt-4">
          <span className="label">课程类别</span>
          <div className="flex flex-wrap gap-2">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCategory(c)}
                className={`rounded-lg border px-3 py-1.5 text-[0.78125rem] transition ${
                  category === c
                    ? 'border-moss/40 bg-moss/10 font-medium text-moss'
                    : 'border-line/70 bg-white/60 text-muted hover:border-line'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>

        <CourseColorPicker title={draft.title} value={color} onChange={setColor} />

        {bell && (
          <p className="mt-4 rounded-lg bg-paper/70 px-3 py-2 text-[0.71875rem] leading-relaxed text-muted">
            {startAt ? (
              <>
                按「{bell.label}」的作息，这门课是{' '}
                <span className="text-ink">
                  {startAt} — {endAt}
                </span>
                。
              </>
            ) : (
              <>
                第 {draft.startPeriod}—{draft.endPeriod} 节超出「{bell.label}」的作息表，
                没有对应的上课时刻。
              </>
            )}
          </p>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="btn-primary flex-1"
          disabled={!canSubmit || busy}
          onClick={() => void submit()}
        >
          <IconCheck className="h-4 w-4" />
          {busy ? '保存中…' : '保存到课表'}
        </button>
        <button type="button" className="btn-ghost" onClick={() => goBack(nav, '/courses')}>
          取消
        </button>
      </div>

      {!canSubmit && (
        <p className="mt-2 px-1 text-[0.6875rem] leading-relaxed text-pale">
          {!periodOk
            ? '结束节次不能早于起始节次。'
            : !weekOk
              ? '至少要留一段上课周次。'
              : '填写课程名称、授课教师和上课地点，就可以保存了。'}
        </p>
      )}

      <p className="mt-3 px-1 text-[0.6875rem] leading-relaxed text-pale">
        保存后会出现在周
        {WEEK_NAMES[draft.weekday - 1]} 的课表里。
        填错了不用删掉重建 —— 课程详情页有「编辑」，名称、教师、地点、时间都能改。
      </p>
    </div>
  )
}
