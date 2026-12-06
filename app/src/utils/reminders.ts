import type { Course } from '@/types'
import { sessionDone, sessionsOfWeek, termStart } from './date'
import { periodStart } from './periods'
import { MAX_WEEK } from './weeks'

/**
 * 课前提醒：把课表换算成**一串绝对时刻**。
 *
 * 这里刻意只算「什么时候响、响的时候显示什么」，**不碰原生**。原生侧拿到的是
 * `{at, title, body}` 三样，它不需要懂课表、不需要懂周次，也就不会和这边算得不一样。
 *
 * ⚠️ 课次的唯一口径是复用 `sessionsOfWeek`（`utils/date.ts`）—— 放假、调休换天
 *    那两层都在它里面，`date.ts` 顶部明确写了别再造「遍历 7 天比星期几」的第二套。
 *    本文件只做三件它不管的事：把节次换成钟点、减去提前量、滤掉已经过去的。
 */

export interface Reminder {
  /** 提醒触发的绝对时刻（epoch ms）。**原生侧只认这个数** */
  at: number
  /** 通知标题 */
  title: string
  /** 通知正文 */
  body: string
  /** 只给设置页那行「下一次提醒」预览用，原生侧不读 */
  courseTitle: string
}

/**
 * 往后排多少天。
 *
 * 每次打开 App 都会重排（见 `store/useReminderStore.ts` 的订阅），所以这个窗口
 * 只需要覆盖「一段时间没打开 App」—— 14 天够用；排满整学期会一次挂几百个闹钟，
 * 既笨重又会让「改了课表要全部重排」变慢。
 *
 * 代价是：连续 14 天不打开 App，窗口末尾之后就没有提醒了。开机自启那个 receiver
 * 兜的是重启，兜不了这个。
 */
export const HORIZON_DAYS = 14

const DAY_MS = 86400000

/**
 * 算出现在之后 `HORIZON_DAYS` 天内的全部提醒，按时间升序。
 *
 * `leadMinutes` 是提前量（用户可在设置里调），默认由调用方给 20。
 */
export function buildReminders(courses: Course[], leadMinutes: number, now = Date.now()): Reminder[] {
  // 停课（本学期不再上）的课程不排提醒 —— 它还在课表里只是给人看，不会真的上课。
  // 放在函数最前面统一过滤，后面所有分支都不用再各判一次。
  courses = courses.filter((c) => !c.suspended)
  const lead = Math.max(0, Math.round(leadMinutes)) * 60000
  const until = now + HORIZON_DAYS * DAY_MS
  const out: Reminder[] = []

  // 14 天最多跨 3 个自然周。学期开始前会算出 ≤ 0，挡掉。
  const first = Math.max(1, weekOf(now))
  const last = Math.min(MAX_WEEK, first + 2)

  // 同一门课同一个时刻只排一条。**这是为 once 课程准备的** ——
  // 调休换天的那一周，`coursesAt` 会把同一门 once 课同时算在「它真正的那天」
  // 和「被换成那天的补课日」上（`date` 不同），但 once 的钟点来自它自己的
  // `startAt`，两条会算出同一个 at，于是重复响两次。
  const seen = new Set<string>()

  for (let week = first; week <= last; week++) {
    for (const { course, date } of sessionsOfWeek(courses, week)) {
      const startMs = startMsOf(course, date)
      if (startMs === null) continue

      // 已经上完的那一次课不再提醒（weekly 看那天有没有打卡，once 看 done）
      if (sessionDone(course, date)) continue

      const at = startMs - lead
      if (at <= now || at > until) continue

      const key = `${course.id}@${at}`
      if (seen.has(key)) continue
      seen.add(key)

      out.push({
        at,
        title: `还有 ${lead / 60000} 分钟上课：${course.title}`,
        body: bodyOf(startMs, course.place),
        courseTitle: course.title,
      })
    }
  }

  return out.sort((a, b) => a.at - b.at)
}

/** 设置页那行「下一次提醒」用 */
export function nextReminder(courses: Course[], leadMinutes: number): Reminder | null {
  return buildReminders(courses, leadMinutes)[0] ?? null
}

/** `10 月 9 日 07:40` —— 设置页预览那行的排版 */
export function fmtReminderTime(at: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${p(d.getHours())}:${p(d.getMinutes())}`
}

/**
 * 这一次课几点开始（epoch ms）。算不出来就 null，调用方跳过。
 *
 * ⚠️ **两类课程的时间来源不是一回事**：
 *
 *   · `weekly` —— 钟点在作息表里，得先知道教室号才能取（`periodStart` 要 place）。
 *     第 11/12 节超出作息表，`periodStart` 返回**空字符串**（`periods.ts` 刻意
 *     「宁可空着，也不给一个错的时刻」）→ 这里返回 null 跳过。
 *     **千万别把空串当成 00:00 排一条半夜的提醒。**
 *
 *   · `once` —— 自带绝对时刻（`startAt` 是 ISO UTC 串）。`sessionsOfWeek` 只按
 *     「落在第几周 + 星期几」把它捞出来，**具体钟点得从 startAt 读**，
 *     查作息表是错的（一次性活动不受作息表管）。
 */
function startMsOf(course: Course, date: string): number | null {
  const s = course.schedule

  if (s.kind === 'once') {
    const t = new Date(s.startAt).getTime()
    return Number.isNaN(t) ? null : t
  }

  const hhmm = periodStart(s.startPeriod, course.place)
  if (!hhmm) return null

  // date 是 'YYYY-MM-DD'。**必须本地构造**（`new Date(y, m-1, d, hh, mm)`），
  // 和 `TERM_START` / `dateOf` 同一口径 —— 写成 new Date('2026-10-09T08:00')
  // 会按 UTC 解析，在东八区整整差 8 小时。
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = hhmm.split(':').map(Number)
  return new Date(y, m - 1, d, hh, mm).getTime()
}

/** `08:00 上课 · 三号教学楼 305`。地点为空时只留前半截 */
function bodyOf(startMs: number, place: string): string {
  const d = new Date(startMs)
  const p = (n: number) => String(n).padStart(2, '0')
  const time = `${p(d.getHours())}:${p(d.getMinutes())} 上课`
  const where = (place || '').trim()
  return where ? `${time} · ${where}` : time
}

/**
 * 某个时刻是第几周。
 *
 * 是 `date.ts` 的 `currentWeek()` 的「带参数版」—— 那边写死了 `Date.now()`。
 * 这里必须从传进来的 `now` 推，不能调 `currentWeek()`：否则「周次按真实今天算、
 * 过滤按 `now` 算」，两者一旦不一致就会漏排或重复排，而且核对脚本里根本没法
 * 把时间钉住。正常路径上 `now === Date.now()`，两者结论相同。
 */
function weekOf(ms: number): number {
  return Math.floor((ms - termStart().getTime()) / DAY_MS / 7) + 1
}
