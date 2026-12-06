import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import CourseCalendar from '@/components/CourseCalendar'
import CourseDeck from '@/components/CourseDeck'
import CourseItem from '@/components/CourseItem'
import PageHeader from '@/components/PageHeader'
import ProgressRing from '@/components/ProgressRing'
import {
  IconCalendar,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconGrid,
  IconList,
  IconScan,
  IconSparkle,
} from '@/components/Icons'
import { useCourseStore } from '@/store/useCourseStore'
import { useCoursesViewStore } from '@/store/useCoursesViewStore'
import { useUserStore } from '@/store/useUserStore'
import type { Course } from '@/types'
import { canCheck } from '@/utils/checkin'
import { courseBlockStyle } from '@/utils/courseColor'
import {
  WEEK_NAMES,
  coursesAt,
  currentWeek,
  dateOf,
  dayRuleOf,
  fmtDate,
  sessionDone,
  sessionsOfWeek,
  weekdayOf,
} from '@/utils/date'
import { toNextLevel } from '@/utils/points'
import { GRID_ROWS as ROWS, rowOf, startLabel, startMinutes } from '@/utils/weekGrid'

export default function CoursesPage() {
  const courses = useCourseStore((s) => s.courses)
  const points = useUserStore((s) => s.points)
  const nav = useNavigate()

  const today = new Date()
  const todayWeekday = weekdayOf(today)
  const thisWeek = currentWeek()

  /* 视图状态放全局 store：进课程详情时本页会被卸载，用 useState 的话回来就
     重置成默认课表视图、周次也回到当前周。只在内存里，刷新仍从默认视图开始。 */
  const mode = useCoursesViewStore((s) => s.mode)
  const setMode = useCoursesViewStore((s) => s.setMode)
  const storedWeek = useCoursesViewStore((s) => s.week)
  const setWeek = useCoursesViewStore((s) => s.setWeek)
  const storedDay = useCoursesViewStore((s) => s.day)
  const setDay = useCoursesViewStore((s) => s.setDay)

  /* 没手动翻过就跟随当前周；翻过之后保持在用户选的那一周 */
  const week = storedWeek ?? thisWeek

  /* 今天有课就显示今天，今天没课（比如周日）顺延到最近有课的一天。
     手动选过某一天后就用用户选的，不再被「今天有没有课」重新推断。 */
  const day = useMemo(() => {
    if (storedDay != null) return storedDay
    for (let k = 0; k < 7; k++) {
      const d = ((todayWeekday - 1 + k) % 7) + 1
      if (coursesAt(courses, thisWeek, d).length > 0) return d
    }
    return todayWeekday
  }, [storedDay, courses, thisWeek, todayWeekday])

  const checkIn = useCourseStore((s) => s.checkIn)
  const cancelCheckIn = useCourseStore((s) => s.cancelCheckIn)

  /* 本周真实发生的**每一次课**（含调休）。这是全页唯一的「哪天上哪门课」口径 ——
     由 sessionsOfWeek 架在 coursesAt 上派生，别再自己遍历 7 天算一遍。
     放假的课天然进不来，所以进度环不会再出现「一进来就不是 0」那种事。 */
  const weekSessions = useMemo(() => sessionsOfWeek(courses, week), [courses, week])
  const weekDone = weekSessions.filter((s) => sessionDone(s.course, s.date)).length

  const todayCourses = useMemo(
    () => coursesAt(courses, week, todayWeekday).sort((a, b) => startMinutes(a) - startMinutes(b)),
    [courses, week, todayWeekday],
  )
  const dayCourses = useMemo(
    () => coursesAt(courses, week, day).sort((a, b) => startMinutes(a) - startMinutes(b)),
    [courses, week, day],
  )

  /* 卡片模式当前看的是哪一天，以及**这一天整体**能不能打卡。
     ⚠️ 这里刻意不复用下面的 canCheck()：那个还要求课程是 weekly，拿它判断「整天」
        的话，一天只有一次性活动时会被判成不能打卡，于是卡片模式给出「翻回本周」
        这种驴唇不对马嘴的提示（真正的原因在课程类型，不在周次）。
        课级的那半判断留在 CourseDeck 里自己做。 */
  const cardDate = fmtDate(dateOf(week, day), '-')
  const cardCheckable = week === thisWeek && cardDate <= fmtDate(new Date(), '-')

  /* 「今天」的那一天。看本周时它就等于今天，翻到别的周时指的是那一周的同一个星期几
     —— 环只在看本周时才渲染，所以后者只是为了让变量总有个值 */
  const todayDate = fmtDate(dateOf(week, todayWeekday), '-')
  const todayDone = todayCourses.filter((c) => sessionDone(c, todayDate)).length
  const isThisWeek = week === thisWeek
  const next = toNextLevel(points)

  /* 打卡/取消打卡的统一入口。失败由 store 的 guarded 弹 toast、不抛异常，
     这里不做乐观翻转 —— 状态以服务端返回的 checkedDates 为准。

     ⚠️ **要返回 Promise**（不能像以前那样 `void (...)`）：卡片模式靠这个布尔值
        决定那张卡是飞出去还是弹回来。其余调用方（CourseItem / 周视图）拿到的
        是个被忽略的返回值，行为不变。 */
  const toggle = (c: Course, date: string) =>
    sessionDone(c, date) ? cancelCheckIn(c.id, date) : checkIn(c.id, date)

  /* 今天的调休安排（只有正在看本周时才有意义） */
  const todayRule = week === thisWeek ? dayRuleOf(thisWeek, todayWeekday) : null

  const hasImported = courses.some((c) => c.source === 'imported')

  return (
    <div className="animate-rise">
      <PageHeader
        title="我的课表"
        subtitle={`第 ${week} 周 · 周${WEEK_NAMES[todayWeekday - 1]} ${fmtDate(today, '/')}`}
        action={
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost !px-3" onClick={() => nav('/courses/new')}>
              添加
            </button>
            <button
              type="button"
              className="btn-ghost !px-3"
              onClick={() => nav('/courses/new?week=this')}
            >
              本周加课
            </button>
            <button type="button" className="btn-primary" onClick={() => nav('/courses/import')}>
              <IconScan className="h-4 w-4" />
              <span className="hidden sm:inline">导入课表</span>
              <span className="sm:hidden">导入</span>
            </button>
          </div>
        }
      />

      {/* ── 今日概览 ──
          卡片模式下整块收起 —— 那一屏只留周次/样式切换、日期条和一张卡
          （改进建议：卡片模式下去掉圆环这类信息）。是**不渲染**而不是 hidden：
          两个圆环身上挂着 transition，藏着照样在算。 */}
      {mode !== 'card' && mode !== 'calendar' && (
      <section className="card p-4 wide:p-5">
        <div className="flex flex-col gap-3.5 sm:flex-row sm:items-center sm:gap-5">
          {/* 两个环**只在看本周时**出现 —— 翻到第 3 周还摆一个 0/N 出来毫无信息量。
              中心显示 M/N 而不是百分比：3 节课时「1/3」比「33%」直观得多。
              今日环是可点击的那一个，用主色；本周环用次要绿。 */}
          {isThisWeek && (
            <div className="flex shrink-0 items-start gap-2.5">
              <ProgressRing
                value={todayCourses.length ? todayDone / todayCourses.length : 0}
                size={84}
                stroke={8}
                center={todayCourses.length ? `${todayDone}/${todayCourses.length}` : '—'}
                sub="今日"
              />
              <ProgressRing
                value={weekSessions.length ? weekDone / weekSessions.length : 0}
                size={84}
                stroke={8}
                center={weekSessions.length ? `${weekDone}/${weekSessions.length}` : '—'}
                sub="本周"
                color="#8FA79B"
              />
            </div>
          )}

          <div className="min-w-0 flex-1">
            {isThisWeek && (
              <>
                <p className="text-[0.84375rem] font-medium text-ink">
                  本周共 {weekSessions.length} 节课
                  {weekSessions.length > 0 && (
                    <span className="text-muted"> · 已确认 {weekDone} 节</span>
                  )}
                </p>
                <p className="mt-1 text-[0.6875rem] text-pale">按「确认上完」统计 · 不计分</p>
              </>
            )}
            <p
              className={`text-[0.75rem] leading-relaxed text-muted ${
                isThisWeek ? 'mt-1.5' : ''
              }`}
            >
              {next
                ? `距「${next.next}」还差 ${next.need} 分`
                : '已是最高等级 · 清廉先锋'}
            </p>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-faint">
              <div
                className="h-full rounded-full bg-moss transition-all duration-700"
                style={{ width: `${points === 0 ? 0 : Math.max(4, (next?.progress ?? 1) * 100)}%` }}
              />
            </div>
            <p className="mt-1.5 text-[0.6875rem] text-pale">当前积分 {points} 分</p>
          </div>
        </div>

        {/* 今日课程 */}
        <div className="mt-4 border-t border-line/60 pt-3.5">
          {todayRule && (
            <p
              className={`mb-2 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[0.71875rem] ${
                todayRule.kind === 'off'
                  ? 'bg-ink/[.05] text-muted'
                  : 'bg-cinnabar/[.07] text-cinnabar'
              }`}
            >
              <IconCalendar className="h-3.5 w-3.5 shrink-0" />
              {todayRule.kind === 'off'
                ? `今天放假 · ${todayRule.label}`
                : `调休补课 · 今天按周${WEEK_NAMES[todayRule.asWeekday - 1]}上课`}
            </p>
          )}
          {todayCourses.length === 0 ? (
            <p className="py-2 text-center text-[0.78125rem] text-muted">
              {todayRule?.kind === 'off'
                ? '今天不上课，去路线模块走走吧'
                : week === thisWeek
                  ? '今天没有课程，去路线模块走走吧'
                  : '这一天没有安排课程'}
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {todayCourses.map((c) => {
                /* 快速打卡落点①（今日课程列表）。按钮是 <Link> 的兄弟、绝对定位 ——
                   `<a>` 里嵌 `<button>` 是非法 HTML，不能靠 stopPropagation 硬塞。 */
                const can = canCheck(c, todayDate, week, thisWeek)
                const done = sessionDone(c, todayDate)
                return (
                  <li key={c.id} className="relative">
                    <Link
                      to={`/courses/${c.id}`}
                      className={`flex items-center gap-3 rounded-lg py-1.5 pl-1 transition hover:bg-moss/[.04] ${
                        can ? 'pr-9' : 'pr-1'
                      } ${c.suspended ? 'opacity-60' : ''}`}
                    >
                      <span className="w-[46px] shrink-0 text-[0.71875rem] tabular-nums text-muted">
                        {startLabel(c)}
                      </span>
                      <span className="tag shrink-0 text-white" style={courseBlockStyle(c)}>
                        {c.category}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink">{c.title}</span>
                      <span className="hidden shrink-0 text-[0.71875rem] text-muted sm:inline">
                        {c.place}
                      </span>
                    </Link>
                    {can && (
                      <button
                        type="button"
                        aria-label={done ? '取消确认上完' : '确认上完'}
                        title={done ? '取消确认上完' : '确认上完（不计分）'}
                        onClick={() => toggle(c, todayDate)}
                        className={`absolute right-0 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border transition active:scale-95 ${
                          done
                            ? 'border-moss bg-moss text-white'
                            : 'border-moss/40 bg-white text-moss hover:bg-moss/10'
                        }`}
                      >
                        <IconCheck className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </section>
      )}

      {/* ── 未导入时的引导 ──
          日历模式要整页保持周课表的形状，这条引导会插在网格和切换条之间，
          所以那一屏不渲染它（切回其它视图仍然能看到）。 */}
      {!hasImported && mode !== 'calendar' && (
        <Link
          to="/courses/import"
          className="card mt-3 flex items-center gap-3 border-dashed p-4 transition hover:border-moss/40"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
            <IconScan className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[0.84375rem] font-medium text-ink">导入本学期课表</p>
            <p className="mt-0.5 text-[0.71875rem] leading-relaxed text-muted">
              上传课表截图，自动识别课程、时间与教室
            </p>
          </div>
          <IconChevronRight className="h-4 w-4 shrink-0 text-pale" />
        </Link>
      )}

      {/* ── 周次切换 + 视图切换 ── */}
      <div className="mt-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-line/70 bg-white/60 px-1 py-1">
          <button
            type="button"
            aria-label="上一周"
            onClick={() => setWeek(Math.max(1, week - 1))}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition hover:bg-white hover:text-ink disabled:opacity-30"
            disabled={week <= 1}
          >
            <IconChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setWeek(thisWeek)}
            className="min-w-[74px] px-1 text-[0.78125rem] font-medium text-ink"
          >
            第 {week} 周
            {week === thisWeek && <span className="ml-1 text-[0.65625rem] text-moss">本周</span>}
          </button>
          <button
            type="button"
            aria-label="下一周"
            onClick={() => setWeek(week + 1)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-muted transition hover:bg-white hover:text-ink"
          >
            <IconChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-line/70 bg-white/60 px-1 py-1">
          {(
            [
              { k: 'board' as const, Icon: IconGrid, label: '课表' },
              { k: 'list' as const, Icon: IconList, label: '列表' },
              { k: 'card' as const, Icon: IconSparkle, label: '卡片' },
              { k: 'calendar' as const, Icon: IconCalendar, label: '日历' },
            ]
          ).map(({ k, Icon, label }) => (
            <button
              key={k}
              type="button"
              onClick={() => setMode(k)}
              /* 三档之后 375px 的窄屏摆不下「图标 + 两个字」×3（加上左边那组周次切换
                 会溢出一行），所以 sm 以下只留图标 —— 于是 aria-label / title
                 不是可选的装饰，是那一格唯一的名字。 */
              aria-label={label}
              title={label}
              className={`flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[0.75rem] transition sm:px-2.5 ${
                mode === k ? 'bg-moss/10 font-medium text-moss' : 'text-muted hover:text-ink'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="hidden sm:inline">{label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ── 列表视图 ── */}
      {mode === 'list' && (
        <section className="mt-3 flex flex-col gap-2">
          {weekSessions.length === 0 ? (
            <p className="card py-10 text-center text-[0.8125rem] text-muted">这一周没有课程</p>
          ) : (
            /* 快速打卡落点④（列表视图）。按**课次**列而不是按门 —— 换天补课会让同一门课
               当周出现两行，这是对的，也和进度环的分母同口径。 */
            weekSessions
              .slice()
              .sort((a, b) =>
                a.date === b.date
                  ? startMinutes(a.course) - startMinutes(b.course)
                  : a.date < b.date
                    ? -1
                    : 1,
              )
              .map((s) => {
                const can = canCheck(s.course, s.date, week, thisWeek)
                return (
                  <CourseItem
                    key={`${s.course.id}-${s.date}`}
                    course={s.course}
                    showState={s.course.schedule.kind === 'once'}
                    date={can ? s.date : undefined}
                    onToggle={toggle}
                  />
                )
              })
          )}
        </section>
      )}

      {/* ── 课表视图（移动端单日 / 桌面周表） ── */}
      {mode === 'board' && (
        <>
          {/* 移动端：单日视图 */}
          <section className="mt-3 wide:hidden">
            <DayStrip
              week={week}
              value={day}
              onChange={setDay}
              todayWeekday={week === thisWeek ? todayWeekday : 0}
            />
            <div className="mt-3 flex flex-col gap-2">
              {dayCourses.length === 0 ? (
                <p className="card py-10 text-center text-[0.8125rem] text-muted">
                  {dayRuleOf(week, day)?.kind === 'off'
                    ? `周${WEEK_NAMES[day - 1]}放假`
                    : `周${WEEK_NAMES[day - 1]}没有课程`}
                </p>
              ) : (
                dayCourses.map((c) => {
                  /* 快速打卡落点③（移动端单日视图）。日期就是这一列代表的那一天 */
                  const date = fmtDate(dateOf(week, day), '-')
                  const can = canCheck(c, date, week, thisWeek)
                  return (
                    <CourseItem key={c.id} course={c} date={can ? date : undefined} onToggle={toggle} />
                  )
                })
              )}
            </div>
          </section>

          {/* 桌面端：周视图 */}
          <section className="mt-3 hidden wide:block">
            <WeekGrid courses={courses} week={week} thisWeek={thisWeek} onToggle={toggle} />
          </section>
        </>
      )}

      {/* ── 日历视图（整页周课表，配色取每门课的自定义色块） ── */}
      {mode === 'calendar' && (
        <CourseCalendar
          courses={courses}
          week={week}
          thisWeek={thisWeek}
          onToggle={toggle}
        />
      )}

      {/* ── 卡片视图（当天叠成一摞，滑一下就是打卡） ── */}
      {mode === 'card' && (
        <>
          {/* 日期条照用单日视图那一份；外面套一层限宽，免得在桌面上被拉成一整行 */}
          <div className="mx-auto mt-3 max-w-[26rem]">
            <DayStrip
              week={week}
              value={day}
              onChange={setDay}
              todayWeekday={week === thisWeek ? todayWeekday : 0}
            />
          </div>
          <CourseDeck
            /* ⚠️ key 用日期、不是星期几：换周时同一列代表的是另一天，重挂一次
               才能把「今天有没有刚打完卡」那几个 ref 清干净 */
            key={cardDate}
            courses={dayCourses}
            date={cardDate}
            weekday={day}
            checkable={cardCheckable}
            onToggle={toggle}
            onDismiss={() => setMode('board')}
          />
        </>
      )}
    </div>
  )
}

/** 移动端日期条 */
function DayStrip({
  week,
  value,
  onChange,
  todayWeekday,
}: {
  week: number
  value: number
  onChange: (d: number) => void
  /** 0 表示当前查看的不是本周，不标「今天」 */
  todayWeekday: number
}) {
  return (
    <div className="flex gap-1.5 overflow-x-auto pb-1">
      {[1, 2, 3, 4, 5, 6, 7].map((d) => {
        const date = dateOf(week, d)
        const active = d === value
        const rule = dayRuleOf(week, d)
        return (
          <button
            key={d}
            type="button"
            onClick={() => onChange(d)}
            className={`flex min-w-[46px] flex-1 flex-col items-center rounded-lg border px-1 py-2 transition ${
              active
                ? 'border-moss/30 bg-moss/10 text-moss'
                : 'border-line/60 bg-white/50 text-muted'
            }`}
          >
            <span className="text-[0.6875rem]">周{WEEK_NAMES[d - 1]}</span>
            <span className="mt-0.5 text-[0.78125rem] font-medium tabular-nums">
              {d === todayWeekday ? '今天' : date.getDate()}
            </span>
            {/* 调休角标。没有安排时占位撑着高度，免得整条日期条高度忽高忽低 */}
            <span
              className={`mt-0.5 text-[0.59375rem] leading-none ${
                rule ? (rule.kind === 'off' ? 'text-pale' : 'text-cinnabar') : 'text-transparent'
              }`}
            >
              {rule ? (rule.kind === 'off' ? '放假' : `补周${WEEK_NAMES[rule.asWeekday - 1]}`) : '·'}
            </span>
          </button>
        )
      })}
    </div>
  )
}

/** 桌面端周视图网格 */
function WeekGrid({
  courses,
  week,
  thisWeek,
  onToggle,
}: {
  courses: Course[]
  week: number
  thisWeek: number
  onToggle: (c: Course, date: string) => void
}) {
  const byDay = [1, 2, 3, 4, 5, 6, 7].map((d) => coursesAt(courses, week, d))

  return (
    <div className="card overflow-x-auto p-3">
      <table className="w-full min-w-[820px] border-separate border-spacing-1">
        <thead>
          <tr>
            <th className="w-[74px]" />
            {[1, 2, 3, 4, 5, 6, 7].map((d) => {
              const rule = dayRuleOf(week, d)
              return (
                <th
                  key={d}
                  className="pb-1.5 text-center text-[0.75rem] font-medium text-muted"
                >
                  周{WEEK_NAMES[d - 1]}
                  {rule && (
                    <span
                      className={`tag ml-1 ${
                        rule.kind === 'off'
                          ? 'bg-ink/[.06] text-pale'
                          : 'bg-cinnabar/10 text-cinnabar'
                      }`}
                    >
                      {rule.kind === 'off' ? '假' : `补周${WEEK_NAMES[rule.asWeekday - 1]}`}
                    </span>
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {ROWS.map((row, ri) => (
            <tr key={row.label}>
              <td className="align-top pt-2 text-right text-[0.65625rem] leading-tight text-pale">
                {row.label}
              </td>
              {byDay.map((list, i) => {
                const rule = dayRuleOf(week, i + 1)
                /* 快速打卡落点②（桌面周视图格子）。整列的日期是同一个 */
                const cellDate = fmtDate(dateOf(week, i + 1), '-')
                const hit = list.filter((c) => {
                  const s = c.schedule
                  if (s.kind === 'once') return rowOf(c) === ri
                  return s.startPeriod <= row.to && row.from <= s.endPeriod
                })
                return (
                  <td key={i} className="align-top">
                    <div className="relative flex min-h-[42px] flex-col gap-1 rounded-md bg-paper/60 p-1">
                      {/* 放假日这一列盖一层，说清楚「这天空着不是因为没课」 */}
                      {rule?.kind === 'off' && (
                        <span className="absolute inset-0 flex items-center justify-center rounded-md bg-white/60 text-[0.65625rem] text-pale">
                          放假
                        </span>
                      )}
                      {hit.map((c) => {
                        const can = canCheck(c, cellDate, week, thisWeek)
                        const done = sessionDone(c, cellDate)
                        return (
                          <div key={c.id} className="relative">
                            <Link
                              to={`/courses/${c.id}`}
                              className={`block rounded-md py-1 text-white transition hover:brightness-[.97] ${
                                can ? 'pl-1.5 pr-6' : 'px-1.5'
                              } ${c.suspended ? 'opacity-50' : ''}`}
                              style={courseBlockStyle(c)}
                            >
                              <div className="truncate text-[0.6875rem] font-medium leading-tight">
                                {c.title}
                              </div>
                              <div className="truncate text-[0.625rem] leading-tight opacity-70">
                                {c.place}
                              </div>
                            </Link>
                            {can && (
                              <button
                                type="button"
                                aria-label={done ? '取消确认上完' : '确认上完'}
                                title={done ? '取消确认上完' : '确认上完（不计分）'}
                                onClick={() => onToggle(c, cellDate)}
                                className={`absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full border transition active:scale-95 ${
                                  done
                                    ? 'border-white bg-white text-ink'
                                    : 'border-white/70 bg-white/20 text-white hover:bg-white/35'
                                }`}
                              >
                                <IconCheck className="h-2.5 w-2.5" />
                              </button>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
