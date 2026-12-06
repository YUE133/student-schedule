import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import AdjustWeeksSheet from '@/components/AdjustWeeksSheet'
import PageHeader from '@/components/PageHeader'
import {
  IconArrowRight,
  IconCheck,
  IconClock,
  IconEdit,
  IconPin,
  IconRoute,
  IconTrash,
  IconUser,
} from '@/components/Icons'
import { useCourseStore } from '@/store/useCourseStore'
import { useRouteStore } from '@/store/useRouteStore'
import { useUserStore } from '@/store/useUserStore'
import { goBack } from '@/utils/back'
import { courseBlockStyle } from '@/utils/courseColor'
import {
  courseState,
  coursesAt,
  currentWeek,
  dateOf,
  fmtDate,
  scheduleText,
  sessionDone,
  weekTypeLabel,
} from '@/utils/date'
import { periodRange } from '@/utils/periods'
import { POINT_RULES } from '@/utils/points'
import { removeWeeks } from '@/utils/weeks'

export default function CourseDetailPage() {
  const { id = '' } = useParams()
  const nav = useNavigate()

  const course = useCourseStore((s) => s.courses.find((c) => c.id === id))
  const saveNote = useCourseStore((s) => s.saveNote)
  const toggleDone = useCourseStore((s) => s.toggleDone)
  const checkIn = useCourseStore((s) => s.checkIn)
  const cancelCheckIn = useCourseStore((s) => s.cancelCheckIn)
  const removeCourse = useCourseStore((s) => s.removeCourse)
  const updateCourse = useCourseStore((s) => s.updateCourse)
  const routes = useRouteStore((s) => s.routes)
  const pointLog = useUserStore((s) => s.pointLog)

  const [draft, setDraft] = useState(course?.note ?? '')
  const [saved, setSaved] = useState(false)
  /** 「停一段时间」弹层。三个操作现在是详情页上的三个按钮 */
  const [rangeOpen, setRangeOpen] = useState(false)

  if (!course) {
    return (
      <div className="animate-rise">
        <PageHeader title="课程不存在" back="/courses" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">该课程可能已被删除</p>
      </div>
    )
  }

  const state = courseState(course)
  const linked = course.routeId ? routes.find((r) => r.id === course.routeId) : undefined

  /* 本周这门课落在哪一天（调休算过之后）。详情页没有周次上下文，一律看本周。
     ⚠️ 换天补课可能让同一门课当周出现两天（真周三 + 补课的周六），这里取先遇到的
     那天 —— 详情页只是「就近兜底」的打卡入口，课表页的快速打卡覆盖了更细的场景。 */
  const thisWeek = currentWeek()
  const todayStr = fmtDate(new Date(), '-')
  let weekDay: Date | null = null
  let weekDate: string | null = null
  if (course.schedule.kind === 'weekly') {
    for (let d = 1; d <= 7; d++) {
      if (coursesAt([course], thisWeek, d).length > 0) {
        weekDay = dateOf(thisWeek, d)
        weekDate = fmtDate(weekDay, '-')
        break
      }
    }
  }
  const weekDone = weekDate !== null && sessionDone(course, weekDate)
  const weekDateLabel = weekDay ? `${weekDay.getMonth() + 1} 月 ${weekDay.getDate()} 日` : ''
  /* 允许给本周**已经过去**的那天补打卡，不限于今天 —— 周五才想起周一那节没点很正常 */
  const weekPast = weekDate !== null && weekDate <= todayStr
  const checkedCount = course.checkedDates?.length ?? 0

  /* 这里只用来决定标签上写「已获得积分」还是「保存可得 N 分」——
     积分本身由服务端结算，前端不再自己加分（否则会双倍）。 */
  const noteRewarded = pointLog.some((l) => l.source === `撰写学习笔记 · ${course.title}`)

  const onSave = async () => {
    await saveNote(course.id, draft.trim())
    setSaved(true)
    window.setTimeout(() => setSaved(false), 1800)
  }

  const onRemove = async () => {
    if (!window.confirm(`确定从课表中移除「${course.title}」？`)) return
    // 课程已经被删了，详情页不能再留在历史里，否则返回到一张「课程不存在」
    if (await removeCourse(course.id)) goBack(nav, '/courses')
  }

  /* 「本学期不再上」是停课不是删除：课程、笔记、打卡记录都留着，只是课表里变灰、
     不再提醒、不能打卡，学期内随时能恢复 */
  const onSuspend = async () => {
    if (!window.confirm(`把「${course.title}」标记为本学期停课？\n课程会保留在课表里，之后可以随时恢复。`))
      return
    await updateCourse(course.id, { suspended: true })
  }

  const onResume = async () => {
    await updateCourse(course.id, { suspended: false })
  }

  /** 「这周不上」：直接删掉当前周，不弹层 */
  const onSkipThisWeek = async () => {
    if (course.schedule.kind !== 'weekly') return
    const cw = Math.max(1, currentWeek())
    const { weekRanges, weekType } = removeWeeks(
      course.schedule.weekRanges,
      course.schedule.weekType,
      cw,
      cw,
    )
    if (!weekRanges.length) {
      if (window.confirm('删掉这一周后就不剩课了，要把这门课标记为停课吗？')) {
        await updateCourse(course.id, { suspended: true })
      }
      return
    }
    await updateCourse(course.id, {
      schedule: { ...course.schedule, weekRanges, weekType },
    })
  }

  const rows: [string, string][] = [
    ['授课教师', course.teacher],
    ['上课地点', course.place],
    ['课程类别', course.category],
    ['时间安排', scheduleText(course)],
  ]
  if (course.schedule.kind === 'weekly') {
    rows.push([
      '单双周',
      weekTypeLabel(course.schedule.weekType),
    ])
    rows.push([
      '节次时段',
      // 作息按教学楼分套，所以要带上地点 —— 同一节课在 3# 和 5# 上，时刻不一样
      periodRange(course.schedule.startPeriod, course.schedule.endPeriod, course.place),
    ])
    rows.push([
      '确认记录',
      checkedCount ? `本学期已确认 ${checkedCount} 次` : '还没有确认过',
    ])
  }
  rows.push(['课程来源', course.source === 'imported' ? '课表导入' : '手动录入'])

  return (
    <div className="animate-rise">
      <PageHeader
        title="课程详情"
        back="/courses"
        action={
          <button
            type="button"
            onClick={() => nav(`/courses/${course.id}/edit`)}
            className="-mr-1 flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[0.78125rem] text-muted transition hover:bg-white/80 hover:text-ink"
          >
            <IconEdit className="h-4 w-4" />
            编辑
          </button>
        }
      />

      {/* 标题区 */}
      <section className="card p-4 wide:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="tag text-white" style={courseBlockStyle(course)}>
            {course.category}
          </span>
          {course.source === 'imported' && (
            <span className="tag bg-line/50 text-muted">课表导入</span>
          )}
          {course.suspended && <span className="tag bg-line/50 text-muted">已停课</span>}
          {course.schedule.kind === 'once' && (
            <span
              className={`tag ${
                state === '已完成'
                  ? 'bg-moss/10 text-moss'
                  : state === '进行中'
                    ? 'bg-cinnabar/10 text-cinnabar'
                    : 'bg-line/50 text-muted'
              }`}
            >
              {state}
            </span>
          )}
          {course.schedule.kind === 'weekly' && weekDone && weekDate === todayStr && (
            <span className="tag bg-moss/10 text-moss">今天已确认</span>
          )}
        </div>

        <h2 className="mt-2.5 text-[1.0625rem] font-bold leading-snug text-ink wide:text-[1.1875rem]">
          {course.title}
        </h2>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.75rem] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <IconUser className="h-4 w-4" />
            {course.teacher}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <IconClock className="h-4 w-4" />
            {scheduleText(course)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <IconPin className="h-4 w-4" />
            {course.place}
          </span>
        </div>
      </section>

      {/* 关联实践路线 */}
      {linked && (
        <Link
          to={`/routes/${linked.id}`}
          className="card mt-3 flex items-center gap-3 border-moss/25 bg-moss/[.04] p-4 transition hover:border-moss/45"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-moss/12 text-moss">
            <IconRoute className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[0.71875rem] text-moss">本课程关联实践路线</p>
            <p className="mt-0.5 truncate text-[0.84375rem] font-medium text-ink">{linked.title}</p>
            <p className="mt-0.5 text-[0.71875rem] text-muted">
              {linked.checkpoints.filter((c) => c.checkedIn).length} / {linked.checkpoints.length}{' '}
              个点位已打卡
            </p>
          </div>
          <IconArrowRight className="h-4 w-4 shrink-0 text-moss/60" />
        </Link>
      )}

      {/* 课程信息 */}
      <section className="card mt-3 overflow-hidden">
        <h3 className="border-b border-line/60 px-4 py-3 text-[0.8125rem] font-medium text-ink">
          课程信息
        </h3>
        <dl>
          {rows.map(([k, v], i) => (
            <div
              key={k}
              className={`flex gap-4 px-4 py-2.5 text-[0.78125rem] ${
                i % 2 === 1 ? 'bg-paper/50' : ''
              }`}
            >
              <dt className="w-[72px] shrink-0 text-muted">{k}</dt>
              <dd className="min-w-0 flex-1 text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* 学习笔记 */}
      <section className="card mt-3 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-[0.8125rem] font-medium text-ink">学习笔记</h3>
          <span className="text-[0.6875rem] text-pale">
            {noteRewarded ? '已获得积分' : `保存可得 ${POINT_RULES.note.value} 分`}
          </span>
        </div>
        <textarea
          className="field min-h-[110px] resize-y leading-relaxed"
          placeholder="记下这节课让你印象最深的一句话，或者一个和自己有关的场景……"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div className="mt-3 flex items-center gap-2">
          <button type="button" className="btn-primary" onClick={onSave}>
            <IconCheck className="h-4 w-4" />
            保存笔记
          </button>
          {saved && <span className="text-[0.75rem] text-moss">已保存</span>}
        </div>
        <p className="mt-2 text-[0.6875rem] leading-relaxed text-pale">
          笔记保存在服务器上，换设备登录同一账号也能看到。
        </p>
      </section>

      {/* 操作 */}
      <section className="mt-3 flex flex-wrap gap-2">
        {!course.suspended && course.schedule.kind === 'once' && (
          <button
            type="button"
            className={course.done ? 'btn-ghost' : 'btn-primary'}
            onClick={() => void toggleDone(course.id)}
          >
            <IconCheck className="h-4 w-4" />
            {course.done ? '取消完成标记' : '标记为已完成'}
          </button>
        )}
        {/* 周期性课程：按天「确认上完」。四态，见下面每个分支的注释 */}
        {!course.suspended && course.schedule.kind === 'weekly' &&
          (weekDate === null ? (
            /* ① 本周没有这节课（放假，或周次不覆盖这一周）—— 禁用而不是隐藏，
               让用户知道「不是不能打卡，是这周本来就没课」 */
            <button type="button" className="btn-ghost" disabled>
              <IconCheck className="h-4 w-4" />
              本周没有这节课
            </button>
          ) : weekDone ? (
            /* ② 已经打过 —— 再点就是撤销这一次 */
            <button
              type="button"
              className="btn-ghost"
              onClick={() => void cancelCheckIn(course.id, weekDate)}
            >
              <IconCheck className="h-4 w-4" />
              取消本次打卡
            </button>
          ) : weekPast ? (
            /* ③ 那天是今天或已经过去 —— 可以确认，也允许补打本周更早那天的卡 */
            <>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void checkIn(course.id, weekDate)}
              >
                <IconCheck className="h-4 w-4" />
                确认上完这节课
              </button>
              <span className="self-center text-[0.6875rem] text-pale">不计分</span>
            </>
          ) : (
            /* ④ 那天还没到 —— 不给未来的课次打卡，禁用到那天为止 */
            <button type="button" className="btn-ghost" disabled>
              <IconCheck className="h-4 w-4" />
              {weekDateLabel}才上这门课
            </button>
          ))}
        {course.suspended ? (
          <button type="button" className="btn-primary" onClick={() => void onResume()}>
            <IconCheck className="h-4 w-4" />
            恢复上课
          </button>
        ) : (
          <>
            {course.schedule.kind === 'weekly' && (
              <>
                <button type="button" className="btn-ghost" onClick={() => void onSkipThisWeek()}>
                  这周不上
                </button>
                <button type="button" className="btn-ghost" onClick={() => setRangeOpen(true)}>
                  停一段时间
                </button>
              </>
            )}
            <button type="button" className="btn-ghost" onClick={() => void onSuspend()}>
              本学期不再上
            </button>
          </>
        )}
        <button type="button" className="btn-ghost text-cinnabar" onClick={onRemove}>
          <IconTrash className="h-4 w-4" />
          从课表移除
        </button>
      </section>

      {rangeOpen && (
        <AdjustWeeksSheet course={course} initialMode="range" onClose={() => setRangeOpen(false)} />
      )}
    </div>
  )
}
