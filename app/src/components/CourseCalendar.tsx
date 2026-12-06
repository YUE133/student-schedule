import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Link } from 'react-router-dom'
import type { Course } from '@/types'
import { useToastStore } from '@/store/useToastStore'
import { checkBlockedReason } from '@/utils/checkin'
import { courseBlockStyle } from '@/utils/courseColor'
import {
  WEEK_NAMES,
  coursesAt,
  dateOf,
  dayRuleOf,
  fmtDate,
  isToday,
  sessionDone,
} from '@/utils/date'
import { BELL_SETS, DEFAULT_BELL } from '@/utils/periods'
import { GRID_ROWS, rowOf, startLabel, startMinutes } from '@/utils/weekGrid'
import { IconCheck } from './Icons'

/**
 * 日历视图 —— 整页周课表。
 *
 * 形状照着官网介绍页里那张手机示意图做：上面一行「星期 + 日期」，下面是一张
 * 「星期 × 两节一档」的网格，每门课是一个独立圆角色块，色块里放课名和时间/教室。
 * 网格线、表头这些都没有 —— 只靠留白和色块把结构撑起来。
 *
 * 和「课表」视图的区别不是数据口径，而是**整页的呈现方式**：
 * 这里始终铺满一整周（手机上也一样），不再切到单日列表；翻周用的仍是页面顶部
 * 那一组「上一周 / 第 N 周 / 下一周」。
 *
 * 色块颜色来自 `courseBlockStyle()`，和介绍页手机示意图同一套四色渐变；
 * 课程没手选颜色时按课程名自动分配，所以老课程也不会是灰的。
 *
 * 交互：点色块看详情，**长按色块**给这一次课确认上完（今天及以前、本周的周期课）。
 * 不能打卡的情况会弹一条说明，不会静默无反应。
 */

/**
 * 一个格子里最多叠几块。
 *
 * 正常课表一个格子 1~2 门；演示账号里那种一天几十门的重复数据会把整页拉到
 * 几千像素，所以这里封顶并显示「+N」。要看全部就切到「列表」视图。
 */
const MAX_PER_CELL = 3

/** 长按判定时长。太短会误触，太长在手机上会觉得没反应 */
const LONG_PRESS_MS = 500

/**
 * 左列时间轴的兜底时刻。
 *
 * 一档可能横跨几栋楼（10:00 / 10:10 / 10:20 都有），所以优先取「这一档里出现
 * 次数最多的开始时刻」；一格课都没有时才用默认作息（三号教学楼）的时刻填轴。
 */
const DEFAULT_STARTS = BELL_SETS[DEFAULT_BELL].bands.map((b) => b.start)

export default function CourseCalendar({
  courses,
  week,
  thisWeek,
  onToggle,
}: {
  courses: Course[]
  /** 当前查看第几周。由课表页的周次切换器统一控制 */
  week: number
  /** 本周周次。打卡只在本周有效 */
  thisWeek: number
  /** 打卡 / 取消打卡。第一个参数是课程，第二个是这次课的日期 */
  onToggle: (c: Course, date: string) => Promise<boolean>
}) {
  const days = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const weekday = i + 1
        const date = dateOf(week, weekday)
        return {
          weekday,
          date,
          dateKey: fmtDate(date, '-'),
          rule: dayRuleOf(week, weekday),
        }
      }),
    [week],
  )

  /**
   * `行-星期` → 当天这一档要显示的课程。
   *
   * 每门课只放在**它开始的那一档**，不像桌面周视图那样在跨档的每一行都画一遍：
   * 介绍页那张示意图就是一格一块，重复画会把「一门课」看成「几门课」。
   * 第 11/12 节超出五档骨架，归到最后一档，宁可在晚上挤一点也别把课弄丢。
   */
  const cells = useMemo(() => {
    const map = new Map<string, Course[]>()

    for (let d = 1; d <= 7; d++) {
      for (const c of coursesAt(courses, week, d)) {
        const found = rowOf(c)
        const row = found < 0 ? GRID_ROWS.length - 1 : found
        const key = `${row}-${d}`
        const list = map.get(key)
        if (list) list.push(c)
        else map.set(key, [c])
      }
    }

    for (const list of map.values()) {
      list.sort((a, b) => startMinutes(a) - startMinutes(b))
    }
    return map
  }, [courses, week])

  /** 左列时间轴：每一档取这一周里最常见的开始时刻 */
  const rowTimes = useMemo(
    () =>
      GRID_ROWS.map((_, rowIndex) => {
        const counts = new Map<string, number>()
        for (let d = 1; d <= 7; d++) {
          for (const c of cells.get(`${rowIndex}-${d}`) ?? []) {
            const t = startLabel(c)
            if (t) counts.set(t, (counts.get(t) ?? 0) + 1)
          }
        }

        let best = ''
        let bestCount = 0
        for (const [t, n] of counts) {
          if (n > bestCount) {
            best = t
            bestCount = n
          }
        }
        return best || DEFAULT_STARTS[rowIndex] || ''
      }),
    [cells],
  )

  return (
    <section className="mt-3" aria-label={`第 ${week} 周课表`}>
      <div className="card p-1.5 sm:p-3">
        <div className="grid grid-cols-[2.125rem_repeat(7,minmax(0,1fr))] gap-0.5 sm:grid-cols-[3.25rem_repeat(7,minmax(0,1fr))] sm:gap-1.5">
          {/* 左上角是时间轴的标题格；右边 7 格是日期表头 */}
          <div className="flex items-end justify-center pb-1 text-[0.5rem] leading-none text-pale sm:text-[0.625rem]">
            时间
          </div>
          {/* 表头：星期 + 日期。和示意图一样只占一行，不画分隔线 */}
          {days.map(({ weekday, date, rule }) => {
            const today = isToday(date)
            return (
              <div key={`head-${weekday}`} className="flex flex-col items-center gap-0.5 pb-1">
                <span className="text-[0.625rem] font-medium leading-none text-muted">
                  {WEEK_NAMES[weekday - 1]}
                </span>
                <span className="flex items-center gap-0.5 leading-none">
                  <span
                    className={
                      today
                        ? 'flex h-5 w-5 items-center justify-center rounded-full bg-moss text-[0.6875rem] font-semibold tabular-nums text-white'
                        : 'text-[0.8125rem] font-semibold tabular-nums text-ink'
                    }
                  >
                    {date.getDate()}
                  </span>
                  {rule && (
                    <span
                      className={`text-[0.5rem] font-medium ${
                        rule.kind === 'off' ? 'text-pale' : 'text-cinnabar'
                      }`}
                    >
                      {rule.kind === 'off' ? '假' : '补'}
                    </span>
                  )}
                </span>
              </div>
            )
          })}

          {/* 每一档：左列时间轴 + 7 天。空格子也保留，整页才是同一张课表的形状 */}
          {GRID_ROWS.map((row, rowIndex) => (
            <Fragment key={`row-${row.label}`}>
              <div className="flex flex-col items-end gap-0.5 pt-1 pr-0.5 text-right sm:pr-1">
                <span className="text-[0.5625rem] font-medium leading-none tabular-nums text-muted sm:text-[0.6875rem]">
                  {rowTimes[rowIndex] || '—'}
                </span>
                <span className="text-[0.5rem] leading-none text-pale sm:text-[0.5625rem]">
                  {row.from}-{row.to}节
                </span>
              </div>

              {days.map(({ weekday, dateKey }) => {
                const list = cells.get(`${rowIndex}-${weekday}`) ?? []
                return (
                  <div
                    key={`${week}-${rowIndex}-${weekday}`}
                    className="flex min-h-[58px] min-w-0 flex-col gap-1 sm:min-h-[88px]"
                  >
                    {list.slice(0, MAX_PER_CELL).map((c) => (
                      <CalendarCourseBlock
                        key={c.id}
                        course={c}
                        dateKey={dateKey}
                        blockedReason={checkBlockedReason(c, dateKey, week, thisWeek)}
                        done={sessionDone(c, dateKey)}
                        onToggle={onToggle}
                      />
                    ))}

                    {list.length > MAX_PER_CELL && (
                      <span className="text-center text-[0.5625rem] leading-none text-pale">
                        +{list.length - MAX_PER_CELL}
                      </span>
                    )}
                  </div>
                )
              })}
            </Fragment>
          ))}
        </div>
      </div>

      <p className="mt-2 px-1 text-center text-[0.6875rem] leading-relaxed text-pale">
        长按课程色块可确认上完 · 仅限本周今天及以前的周期课程
      </p>
    </section>
  )
}

/**
 * 日历里的一个课程色块。
 *
 * 短按是普通链接（去详情页），长按 500ms 触发打卡。两者必须互斥：
 * 长按结束时浏览器仍会补一个 click，如果不管它，打完卡就会顺手跳走。
 * 这里用 `fired` 标记把那次 click 吃掉；下一次 pointerdown 再清零。
 */
function CalendarCourseBlock({
  course,
  dateKey,
  blockedReason,
  done,
  onToggle,
}: {
  course: Course
  dateKey: string
  /** null = 可以打卡；非 null = 不能打卡的原因，长按时提示给用户 */
  blockedReason: string | null
  done: boolean
  onToggle: (c: Course, date: string) => Promise<boolean>
}) {
  const [pressed, setPressed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const fired = useRef(false)

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current)
    },
    [],
  )

  const stop = () => {
    if (timer.current !== null) {
      clearTimeout(timer.current)
      timer.current = null
    }
    setPressed(false)
  }

  const start = (e: ReactPointerEvent<HTMLAnchorElement>) => {
    // 只认左键 / 触摸。右键长按不打卡
    if (e.button !== 0) return
    stop()
    fired.current = false
    setPressed(true)

    timer.current = setTimeout(() => {
      timer.current = null
      fired.current = true
      setPressed(false)

      if (blockedReason) {
        useToastStore.getState().push(blockedReason)
        return
      }

      navigator.vibrate?.(15)
      void onToggle(course, dateKey).then((ok) => {
        if (ok) {
          useToastStore.getState().push(done ? '已取消打卡' : '已确认上完', 'ok')
        }
      })
    }, LONG_PRESS_MS)
  }

  return (
    <Link
      to={`/courses/${course.id}`}
      draggable={false}
      title={`${course.title}${course.place ? ` · ${course.place}` : ''}${
        blockedReason ? '' : ' · 长按确认上完'
      }`}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if (fired.current) {
          fired.current = false
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      className={`relative block min-w-0 select-none overflow-hidden rounded-md px-1 py-1 text-white shadow-sm transition [-webkit-touch-callout:none] hover:brightness-105 active:scale-[.98] sm:rounded-lg sm:px-1.5 sm:py-1.5 ${
        pressed ? 'brightness-95 ring-2 ring-white/80' : ''
      } ${course.suspended ? 'opacity-50' : ''}`}
      style={courseBlockStyle(course)}
    >
      <div className="line-clamp-3 break-words pr-2 text-[0.625rem] font-semibold leading-[1.2] sm:line-clamp-2 sm:text-[0.6875rem]">
        {course.title}
      </div>
      {/* 手机上左列已经有时间轴了，块里优先放教室（没教室才退回时间），
          桌面空间宽裕就两样都显示 */}
      <div className="mt-0.5 truncate text-[0.5rem] leading-tight opacity-75 sm:text-[0.625rem]">
        <span className="sm:hidden">{course.place || startLabel(course)}</span>
        <span className="hidden sm:inline">
          {startLabel(course)}
          {course.place ? ` · ${course.place}` : ''}
        </span>
      </div>

      {done && (
        <span className="absolute right-0.5 top-0.5 flex h-3 w-3 items-center justify-center rounded-full bg-white/95 text-moss shadow-sm">
          <IconCheck className="h-2 w-2" />
        </span>
      )}
    </Link>
  )
}
