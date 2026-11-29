import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import PageHeader from '@/components/PageHeader'
import CourseColorPicker from '@/components/CourseColorPicker'
import CourseFields, { type CourseFieldValue } from '@/components/CourseFields'
import { IconCheck } from '@/components/Icons'
import { useCourseStore } from '@/store/useCourseStore'
import { CATEGORIES, type Category, type Course, type CourseColor, type WeekRange } from '@/types'
import { goBack } from '@/utils/back'
import { bellOf, periodEnd, periodStart } from '@/utils/periods'
import { normalizeRanges } from '@/utils/weeks'

/**
 * 改一门已存在的课。
 *
 * 走整页表单，和「添加课程」同一套排版（`CourseNewPage`）—— 八个字段在手机上做
 * Sheet 会很高、还会和软键盘打架，站内已有整页表单的先例（`DeedNewPage`）。
 *
 * ⚠️ **只改内容，不改 kind**。weekly 和 once 是两种形状完全不同的课
 *    （一个是「每周三 5-6 节」，一个是「10 月 8 日 14:00 那一场」），
 *    想把一种变成另一种应该新建一门，不该在编辑页里变魔术。
 *
 * weekly 那条路**完全复用 `CourseFields`** —— 「节次 1~12 的上下限、周次下拉的范围、
 * 星期的中文写法」只有那一处定义。别在这里手写第二份。
 */

/** 一次性活动的占位时间字段。它整块不渲染 CourseFields，这几个值只是为了让
 *  「名称/教师/地点」和 weekly 那条路共用同一个 state 形状 */
const TIME_PLACEHOLDER = {
  weekday: 1,
  startPeriod: 1,
  endPeriod: 2,
  weekRanges: [[1, 16]] as WeekRange[],
  weekType: 'all' as const,
}

/**
 * 已有课程 → 表单初值。
 *
 * `weekRanges` 深拷一层：`CourseFields` 的 onChange 是「映射出新数组」的写法，
 * 本不会改到 store 里那个对象，但编辑中途放弃时用的是**同一个引用**，
 * 少一层拷贝就多一条「没保存却变了」的路径。拷贝很便宜。
 */
function draftOf(c: Course): CourseFieldValue {
  const base = { title: c.title, teacher: c.teacher, place: c.place }
  if (c.schedule.kind !== 'weekly') return { ...base, ...TIME_PLACEHOLDER }
  return {
    ...base,
    weekday: c.schedule.weekday,
    startPeriod: c.schedule.startPeriod,
    endPeriod: c.schedule.endPeriod,
    weekRanges: c.schedule.weekRanges.map((r) => [r[0], r[1]] as WeekRange),
    weekType: c.schedule.weekType,
  }
}

/**
 * ISO / DATETIME 串 → `<input type="datetime-local">` 认的**本地**时间串
 * （`YYYY-MM-DDTHH:mm`）。
 *
 * ⚠️ 不能直接切 ISO 的前 16 个字符 —— 那是 UTC 的时刻，东八区会整体差 8 小时：
 *    用户看到 06:00，什么都没改就点保存，课的时间就这么被挪走了。必须过一遍 Date，
 *    让它按本机时区格式化回来。
 */
function toLocalInput(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `T${p(d.getHours())}:${p(d.getMinutes())}`
  )
}

export default function CourseEditPage() {
  const { id = '' } = useParams()
  const nav = useNavigate()

  const course = useCourseStore((s) => s.courses.find((c) => c.id === id))
  const updateCourse = useCourseStore((s) => s.updateCourse)

  /*
   * 初值只在**首帧**取一次。之后以本地 state 为准 —— 保存成功后 store 会换成
   * 服务端返回的那一份，若让 state 跟着 store 走，用户正在输入的内容会被盖回去。
   * （课程一定是有的：本页从详情页点进来，那时 store 已经加载完了。）
   */
  const [draft, setDraft] = useState<CourseFieldValue>(() =>
    course
      ? draftOf(course)
      : { title: '', teacher: '', place: '', ...TIME_PLACEHOLDER },
  )
  const [once, setOnce] = useState(() =>
    course && course.schedule.kind === 'once'
      ? {
          start: toLocalInput(course.schedule.startAt),
          end: toLocalInput(course.schedule.endAt),
        }
      : { start: '', end: '' },
  )
  const [category, setCategory] = useState<Category>(course?.category ?? '专业课')
  /** undefined = 自动。用户没动过色块就保持原值；点「自动」则显式写回 null */
  const [color, setColor] = useState<CourseColor | undefined>(course?.color ?? undefined)
  const [busy, setBusy] = useState(false)

  if (!course) {
    return (
      <div className="animate-rise">
        <PageHeader title="课程不存在" back="/courses" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">该课程可能已被删除</p>
      </div>
    )
  }

  const weekly = course.schedule.kind === 'weekly'
  /*
   * ⚠️ 这两个要在 `if (!course)` **之后**取好。TS 不把 narrowing 传进嵌套函数
   *    （`submit` 是 function 声明，可能在别处被调用），里面直接用 `course.id`
   *    会报「possibly undefined」—— 而它明明已经判过了。
   */
  const courseId = course.id
  const back = `/courses/${courseId}`

  const patch = (p: Partial<CourseFieldValue>) => setDraft((d) => ({ ...d, ...p }))

  // 后端 `schedule.cjs` 对这三个字段是**必填**（`str()` 默认 required），空着会被 400 打回
  const filled = draft.title.trim() && draft.teacher.trim() && draft.place.trim()
  // 节次被清空时是 0/0，`0 >= 0` 会放它过去，然后被后端 400 打回。判据和
  // utils/conflict.ts 的 timingFilled 是同一条：起 >= 1，且止 >= 起
  const periodOk = draft.startPeriod >= 1 && draft.endPeriod >= draft.startPeriod
  // 每段都保证「止 >= 起」，这里只需挡住「一段都不剩」——段里的数越界、倒序由
  // normalizeRanges 顺手丢掉
  const pickedWeeks = normalizeRanges(draft.weekRanges)
  const weekOk = pickedWeeks.length > 0
  const onceOk = weekly || (Boolean(once.start) && Boolean(once.end))
  const canSubmit = Boolean(filled) && periodOk && weekOk && onceOk

  // 作息按教学楼分六套，从教室号里认 —— 改完地点就把这门课的上课时刻算给用户看
  const bell = weekly && draft.place.trim() ? bellOf(draft.place) : null
  const startAt = bell ? periodStart(draft.startPeriod, draft.place) : ''
  const endAt = bell ? periodEnd(draft.endPeriod, draft.place) : ''

  async function submit() {
    if (!canSubmit || busy) return
    setBusy(true)
    try {
      const patch: Partial<Course> = {
        title: draft.title.trim(),
        teacher: draft.teacher.trim(),
        place: draft.place.trim(),
        category,
        // null 表示「自动」：必须显式传，undefined 会在 JSON 序列化时被丢掉，
        // 后端就把它当成「没传 = 不改」，用户选了自动却清不掉原来的颜色
        color: color ?? null,
      }
      if (weekly) {
        patch.schedule = {
          kind: 'weekly',
          weekday: draft.weekday,
          startPeriod: draft.startPeriod,
          endPeriod: draft.endPeriod,
          // 保存前统一规范化：合并相邻/重叠的段，让 `1-8` + `9` 只留一种写法
          weekRanges: pickedWeeks,
          weekType: draft.weekType,
        }
      } else if (once.start && once.end) {
        // 传 ISO 而不是裸的 `YYYY-MM-DDTHH:mm`：后者的时区含义取决于**服务器**在哪，
        // ISO 带 Z，服务器按自己的时区还原成本地时刻，语义没有歧义
        patch.schedule = {
          kind: 'once',
          startAt: new Date(once.start).toISOString(),
          endAt: new Date(once.end).toISOString(),
        }
      }
      // 失败时不要跳走 —— 提示条已经说明原因了（guarded 负责弹）
      // 保存成功后回到来时的详情页，并把表单这条历史替换掉 —— 用 nav(back)
      // 会 push 出第二条详情页，返回键会再把人送回表单
      if (await updateCourse(courseId, patch)) goBack(nav, back)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="animate-rise">
      <PageHeader title="编辑课程" back={back} />

      <div className="card p-4">
        {weekly ? (
          <CourseFields value={draft} onChange={patch} />
        ) : (
          /* 一次性活动：CourseFields 整块是围绕「星期 / 节次 / 周次」写的，套在它上面
             只会把 startAt / endAt 丢掉。这里另给一组最朴素的输入 */
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2">
              <span className="label">课程名称</span>
              <input className="field" value={draft.title} onChange={(e) => patch({ title: e.target.value })} />
            </label>
            <label className="col-span-2">
              <span className="label">授课教师</span>
              <input className="field" value={draft.teacher} onChange={(e) => patch({ teacher: e.target.value })} />
            </label>
            <label className="col-span-2">
              <span className="label">上课地点</span>
              <input className="field" value={draft.place} onChange={(e) => patch({ place: e.target.value })} />
            </label>
            <label>
              <span className="label">开始时间</span>
              <input
                type="datetime-local"
                className="field"
                value={once.start}
                onChange={(e) => setOnce((o) => ({ ...o, start: e.target.value }))}
              />
            </label>
            <label>
              <span className="label">结束时间</span>
              <input
                type="datetime-local"
                className="field"
                value={once.end}
                onChange={(e) => setOnce((o) => ({ ...o, end: e.target.value }))}
              />
            </label>
          </div>
        )}

        {/* 课程类别：CourseFields 刻意**不含**它（导入那条路没有类别，由后端给默认值），
            由调用方各自渲染 —— 这里和 CourseNewPage 是同一段 */}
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
          {busy ? '保存中…' : '保存修改'}
        </button>
        <button type="button" className="btn-ghost" onClick={() => goBack(nav, back)}>
          取消
        </button>
      </div>

      {!canSubmit && (
        <p className="mt-2 px-1 text-[0.6875rem] leading-relaxed text-pale">
          {!periodOk
            ? '结束节次不能早于起始节次。'
            : !weekOk
              ? '至少要留一段上课周次。'
              : !onceOk
                ? '开始和结束时间都要填。'
                : '填写课程名称、授课教师和上课地点，就可以保存了。'}
        </p>
      )}

      <p className="mt-3 px-1 text-[0.6875rem] leading-relaxed text-pale">
        改的是课表上的安排，已经打过的卡和写过的笔记都留着。
      </p>
    </div>
  )
}
