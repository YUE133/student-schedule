/**
 * 本地模式的课程 + 课表导入。
 *
 * 形状、排序、积分触发点**逐条对着后端 `api/courses.cjs` 和 `api/imports.cjs` 抄**。
 * 两边行为一旦分叉，用户切一次模式就会发现数据长得不一样 —— 那种 bug 最难解释。
 *
 * ⚠️ 积分只在**首次**触发时记一笔，判定条件也和后端一字不差：
 *    「完成」要求课程是一次性的、且之前没完成过；「笔记」要求之前没有笔记。
 *    这不是为了省分，是因为后端就是这么写的，保持一致。
 */
import type { CommitResult } from '@/api'
import { ApiError } from '@/api/http'
import type { Course, ImportTask, ImportedCourse, WeekRange } from '@/types'
import { findConflict } from '@/utils/conflict'
import { TABLE, clearTable, deleteOne, getAll, getOne, nextSeq, putOne, type Row } from './db'
import { newId } from './id'
import * as ledger from './points'

type CourseRow = Course & Row
type TaskRow = ImportTask & Row

function fail(message: string): never {
  throw new ApiError(400, message)
}

/** 剥掉存储层的私有字段，返回给页面的必须与云端序列化出来的一模一样 */
function strip(row: CourseRow): Course {
  const out = { ...row } as Partial<CourseRow>
  delete out._seq
  return out as Course
}

function stripTask(row: TaskRow): ImportTask {
  const out = { ...row } as Partial<TaskRow>
  delete out._seq
  return out as ImportTask
}

/**
 * 列表排序，照抄后端 list() 的 `ORDER BY`：
 * 一次性活动排在最前（按开始时间倒序），其余按「周几 → 第几节」。
 */
function byListOrder(a: Course, b: Course): number {
  const sa = a.schedule
  const sb = b.schedule
  const onceA = sa.kind === 'once'
  const onceB = sb.kind === 'once'
  if (onceA !== onceB) return onceA ? -1 : 1
  if (sa.kind === 'once' && sb.kind === 'once') return sb.startAt.localeCompare(sa.startAt)
  if (sa.kind === 'weekly' && sb.kind === 'weekly') {
    return sa.weekday - sb.weekday || sa.startPeriod - sb.startPeriod
  }
  return 0
}

export async function list(): Promise<Course[]> {
  const rows = await getAll<CourseRow>(TABLE.courses)
  return rows.map(strip).sort(byListOrder)
}

export async function create(b: Omit<Course, 'id'>): Promise<Course> {
  // checkedDates 云端**总是**输出（空数组也发），本地也总是给上，
  // 否则页面里少一处 `?? []` 就是一次 undefined 崩溃
  const course: Course = { ...b, id: newId('lc'), checkedDates: b.checkedDates ?? [] }
  await putOne<CourseRow>(TABLE.courses, { ...course, _seq: await nextSeq() })
  return course
}

/**
 * 局部更新。认两组字段（与后端一致）：
 *   课程信息 —— title / teacher / place / category / schedule
 *   学习状态 —— note / done / routeId
 * 没传的键就是不改。
 */
export async function patch(id: string, p: Partial<Course>): Promise<Course> {
  const row = await getOne<CourseRow>(TABLE.courses, id)
  if (!row) fail('课程不存在')

  const prev = strip(row)
  const next: Course = { ...prev, ...p }

  // 一次性课程的 done 才有意义；weekly 上强制抹掉，与后端写成 NULL 等价
  if (next.schedule.kind !== 'once') delete next.done

  await putOne<CourseRow>(TABLE.courses, { ...next, _seq: row._seq })

  // 判定条件照抄后端 patch()：只在「第一次」发生时记分。
  // label 用**旧**标题 —— 后端那笔分是在 UPDATE 之前读的行，写的也是旧标题
  if (!prev.done && next.done && next.schedule.kind === 'once') {
    await ledger.award('course', id, `完成课程 · ${prev.title}`)
  }
  if (!prev.note && next.note) {
    await ledger.award('note', id, `撰写学习笔记 · ${prev.title}`)
  }

  return next
}

/** 删除课程。**不回收已得的分** —— 与后端 remove() 的注释同一条理由 */
export async function remove(id: string): Promise<void> {
  const row = await getOne<CourseRow>(TABLE.courses, id)
  if (!row) fail('课程不存在')
  await deleteOne(TABLE.courses, id)
}

/** 「确认上完」某一天。幂等：重复点同一天不会出错，也不发积分 */
export async function checkIn(id: string, date: string): Promise<Course> {
  const row = await getOne<CourseRow>(TABLE.courses, id)
  if (!row) fail('课程不存在')

  const course = strip(row)
  if (course.schedule.kind !== 'weekly') fail('一次性课程请用「标记为已完成」')

  const dates = new Set(course.checkedDates ?? [])
  dates.add(date)
  const next: Course = { ...course, checkedDates: [...dates].sort() }
  await putOne<CourseRow>(TABLE.courses, { ...next, _seq: row._seq })
  return next
}

/** 取消某一天的打卡。没打过也算成功（幂等），与 checkIn 形状对称 */
export async function cancelCheckIn(id: string, date: string): Promise<Course> {
  const row = await getOne<CourseRow>(TABLE.courses, id)
  if (!row) fail('课程不存在')

  const course = strip(row)
  if (course.schedule.kind !== 'weekly') fail('一次性课程请用「标记为已完成」')

  const next: Course = {
    ...course,
    checkedDates: (course.checkedDates ?? []).filter((d) => d !== date),
  }
  await putOne<CourseRow>(TABLE.courses, { ...next, _seq: row._seq })
  return next
}

/* ── 课表导入 ── */

export async function listImportTasks(): Promise<ImportTask[]> {
  const rows = await getAll<TaskRow>(TABLE.importTasks)
  return rows.sort((a, b) => b._seq - a._seq).map(stripTask)
}

export async function createImportTask(b: {
  imageName: string
  status?: string
  items: ImportedCourse[]
}): Promise<ImportTask> {
  const task: ImportTask = {
    id: newId('lit'),
    createdAt: new Date().toISOString(),
    imageName: b.imageName,
    status: (b.status as ImportTask['status']) ?? '待确认',
    items: b.items,
  }
  await putOne<TaskRow>(TABLE.importTasks, { ...task, _seq: await nextSeq() })
  return task
}

/**
 * 提交导入：条目转成真课程。
 *
 * 与后端 `imports.cjs` 的 commit() 同一套规则：落库那一刻再查一次冲突，
 * 没被用户点名（forceTempIds）的冲突条目跳过。真到这一步还撞车的很少 ——
 * 前端 `setImportItems` 已经标记过一轮并且默认不勾选 —— 但两道闸都在才叫一致。
 */
export async function commitImport(id: string, forceTempIds: string[] = []): Promise<CommitResult> {
  const row = await getOne<TaskRow>(TABLE.importTasks, id)
  if (!row) fail('导入任务不存在')

  const task = stripTask(row)
  const force = new Set(forceTempIds)
  const existing = await list()

  const created: Course[] = []
  const skipped: CommitResult['skipped'] = []
  const forced: CommitResult['forced'] = []

  for (const it of task.items) {
    const hit = findConflict(existing, it)
    if (hit) {
      if (force.has(it.tempId)) {
        forced.push({ tempId: it.tempId, title: it.title, conflictWith: hit.title })
      } else {
        skipped.push({ tempId: it.tempId, title: it.title, conflictWith: hit.title })
        continue
      }
    }

    const course = await create({
      title: it.title,
      teacher: it.teacher,
      place: it.place,
      category: '专业课',
      source: 'imported',
      schedule: {
        kind: 'weekly',
        weekday: it.weekday,
        startPeriod: it.startPeriod,
        endPeriod: it.endPeriod,
        weekRanges: it.weekRanges as WeekRange[],
        weekType: it.weekType,
      },
      checkedDates: [],
    })
    created.push(course)
    // 放进 existing，防止同一批里两条互相撞车（后端也做了一样的事）
    existing.push(course)
  }

  const done: ImportTask = { ...task, status: '已导入' }
  await putOne<TaskRow>(TABLE.importTasks, { ...done, _seq: row._seq })

  return { imported: created.length, skipped, forced, courses: created, task: done }
}

export async function removeImportTask(id: string): Promise<void> {
  await deleteOne(TABLE.importTasks, id)
}

/**
 * 重置课表：清空本机的课程与导入任务，**积分一处都不动**。
 *
 * 逐条对着后端 `api/courses.cjs` 的 clearCourses() 抄 —— 也是它返回的 counts 形状。
 *
 * ⚠️ 本机**没有**云端那张独立的 `course_checks` 表：打卡日期是**内嵌在课程行**上的
 *    （`Course.checkedDates`），所以清掉 courses 就一并没了，天然和后端一致。
 *    但**别**因为这点就跳过 importTasks —— 那是另一张表，不单独清会留下孤儿导入任务。
 * ⚠️ **不动 TABLE.points** —— 与云端同一条口径：课从课表里移走，不代表当时没上过，
 *    已发的分不回收。清完之后积分、等级、影集、善举全都原样。
 *
 * 先数后清：clearTable 不回条数，而调用方要拿这个数字拼提示文案。
 * 本机数据量很小（一个人的课表），多读一遍无所谓。
 */
export async function reset(): Promise<{
  ok: true
  deleted: { courses: number; course_checks: number; import_tasks: number; import_task_items: number }
}> {
  const [courses, tasks] = await Promise.all([
    getAll<CourseRow>(TABLE.courses),
    getAll<TaskRow>(TABLE.importTasks),
  ])

  const deleted = {
    courses: courses.length,
    // 本机打卡就在课程行上，不是独立的行 —— 这里数的是打卡**次数**，
    // 与云端 course_checks 的 affectedRows 是同一个量（云端一行 = 一次打卡）
    course_checks: courses.reduce((n, c) => n + (c.checkedDates?.length ?? 0), 0),
    import_tasks: tasks.length,
    import_task_items: tasks.reduce((n, t) => n + (t.items?.length ?? 0), 0),
  }

  await clearTable(TABLE.courses)
  await clearTable(TABLE.importTasks)

  return { ok: true as const, deleted }
}
