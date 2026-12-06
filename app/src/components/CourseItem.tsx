import { Link } from 'react-router-dom'
import type { Course } from '@/types'
import { courseBlockStyle } from '@/utils/courseColor'
import { WEEK_NAMES, courseState, scheduleText, sessionDone } from '@/utils/date'
import { periodRange } from '@/utils/periods'
import { IconCheck, IconChevronRight, IconClock, IconPin } from './Icons'

/** 一行时间地点摘要 */
function line(c: Course): string {
  if (c.schedule.kind === 'once') return scheduleText(c)
  const s = c.schedule
  return `周${WEEK_NAMES[s.weekday - 1]} 第 ${s.startPeriod}—${s.endPeriod} 节 · ${periodRange(
    s.startPeriod,
    s.endPeriod,
    c.place,
  )}`
}

/**
 * 一行课程。
 *
 * `date` + `onToggle` 一起传才显示「确认上完」小圆点 —— 表示**这一天**的课次
 * 可以打卡（调用方负责判断「当前周 ∩ 不晚于今天」，不满足时别传 onToggle）。
 * 桌面周视图不用它（格子太窄，那边直接就地画了个更小的点）。
 */
export default function CourseItem({
  course,
  showState = false,
  date,
  onToggle,
}: {
  course: Course
  showState?: boolean
  /** 这一次课的日期 'YYYY-MM-DD' */
  date?: string
  onToggle?: (c: Course, date: string) => void
}) {
  const state = courseState(course)
  const canCheck = Boolean(onToggle && date)
  const done = date ? sessionDone(course, date) : false

  return (
    /* ⚠️ 按钮必须是 <Link> 的**兄弟**、不能塞进去 —— `<a>` 里嵌 `<button>`
       是非法 HTML（button 是 interactive content）。所以外面套 relative，
       按钮绝对定位到右侧，Link 留出 pr 让位。 */
    <div className="relative">
      <Link
        to={`/courses/${course.id}`}
        /* ⚠️ 这张卡不走 .card 类（它是手写的），所以玻璃要自己加 `.glass`。
           原来的 `bg-white/65` 必须删掉：utilities 层压过 .glass 的底色，
           留着就是「切档没反应」。
           `hover:bg-white` 也一并降到 /75 —— 全白会把玻璃整个盖住，
           鼠标一放上去就像换了张卡。active 反馈从 scale 改成 brightness：
           transform 会让 backdrop-filter 的宿主每帧重新栅格化，手机上按一下
           掉一堆帧，而亮度变化是免费的。 */
        className={`glass relative flex items-center gap-3 rounded-card border border-line/70 py-3 pl-3.5 transition hover:border-moss/30 hover:bg-white/75 active:brightness-[.98] ${
          canCheck ? 'pr-14' : 'pr-3.5'
        } ${course.suspended ? 'opacity-60' : ''}`}
      >
        {/* 课程色条。列表里不整块铺渐变 —— 白玻璃卡是列表的阅读底色，
            整块染色会把课程名和时间的对比度一起拉下去 */}
        <span
          aria-hidden="true"
          className="absolute inset-y-3 left-0 w-[3px] rounded-r-full"
          style={courseBlockStyle(course)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="tag text-white" style={courseBlockStyle(course)}>
              {course.category}
            </span>
            {course.suspended && <span className="tag bg-line/50 text-muted">已停课</span>}
            {showState && state === '已完成' && (
              <span className="tag bg-moss/10 text-moss">已完成</span>
            )}
            {showState && state === '进行中' && (
              <span className="tag bg-cinnabar/10 text-cinnabar">进行中</span>
            )}
            {canCheck && done && (
              <span className="tag bg-moss/10 text-moss">今天已确认</span>
            )}
          </div>

          <h3 className="mt-1.5 truncate text-[0.875rem] font-medium text-ink">{course.title}</h3>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.71875rem] text-muted">
            <span className="inline-flex items-center gap-1">
              <IconClock className="h-3.5 w-3.5" />
              {line(course)}
            </span>
            <span className="inline-flex items-center gap-1">
              <IconPin className="h-3.5 w-3.5" />
              {course.place}
            </span>
          </div>
        </div>

        {!canCheck && <IconChevronRight className="h-4 w-4 shrink-0 text-pale" />}
      </Link>

      {canCheck && date && onToggle && (
        <button
          type="button"
          aria-label={done ? '取消确认上完' : '确认上完'}
          title={done ? '取消确认上完' : '确认上完（不计分）'}
          onClick={() => onToggle(course, date)}
          className={`absolute right-3.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border transition active:scale-95 ${
            done
              ? 'border-moss bg-moss text-white'
              : 'border-moss/40 bg-white text-moss hover:bg-moss/10'
          }`}
        >
          <IconCheck className="h-4 w-4" />
        </button>
      )}
    </div>
  )
}
