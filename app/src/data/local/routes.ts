/**
 * 本地模式的实践路线与点位打卡。
 *
 * ⚠️ 路线与别的实体不一样：它是**应用内容**（全局模板，`user_id IS NULL`），
 *    不是用户产生的记录。切到本地存储之后没有服务器可问，所以这份数据是
 *    **切换那一刻从服务器抄下来的快照**，此后不再更新。
 *
 *    云端把「模板」和「用户打卡态」拆成两张表（routes / user_checkpoint_checkins），
 *    这儿合成一份 —— 本地只有一个人用，分开存没有意义。
 *
 *    判题、计分、幂等键全部对着 `api/trails.cjs` 的 checkin() 抄：
 *    打卡 15 + 答对 10，走完整条路线再 50，三笔都用 checkpoint_id / route_id 当幂等键。
 */
import type { CheckinResult } from '@/api'
import { ApiError } from '@/api/http'
import type { Checkpoint, Route } from '@/types'
import { META_SEQ, TABLE, clearTable, getAll, getOne, nextSeq, putOne, writeMeta, type Row } from './db'
import * as ledger from './points'

type RouteRow = Route & Row

function strip(row: RouteRow): Route {
  const out = { ...row } as Partial<RouteRow>
  delete out._seq
  return out as Route
}

export async function list(): Promise<Route[]> {
  const rows = await getAll<RouteRow>(TABLE.routes)
  // 云端按 sort_order 排，模板的原始顺序就是用户看到的顺序
  return rows.sort((a, b) => a._seq - b._seq).map(strip)
}

export async function checkIn(
  routeId: string,
  checkpointId: string,
  answerIndex: number,
): Promise<CheckinResult> {
  const row = await getOne<RouteRow>(TABLE.routes, routeId)
  if (!row) throw new ApiError(400, '路线不存在')

  const route = strip(row)
  const cp = route.checkpoints.find((c) => c.id === checkpointId)
  if (!cp) throw new ApiError(400, '点位不存在')

  if (cp.quiz.answerIndex !== answerIndex) {
    // 文案与后端一字不差
    return { correct: false, message: '答错了，正确答案已标出，再试一次' }
  }

  const already = cp.checkedIn
  const checkpoints = route.checkpoints.map((c) =>
    c.id === checkpointId && !c.checkedIn
      ? { ...c, checkedIn: true, checkedAt: new Date().toISOString() }
      : c,
  )
  await putOne<RouteRow>(TABLE.routes, { ...route, checkpoints, _seq: row._seq })

  let gained = 0
  if (!already) {
    const a = await ledger.award('checkin', checkpointId, `打卡 · ${cp.name}`)
    const b = await ledger.award('quiz', checkpointId, `点位问答答对 · ${cp.name}`)
    // award 返回「这次真的记上了吗」，所以重复打卡不会重复计入 pointsAwarded
    if (a) gained += 15
    if (b) gained += 10
  }

  const done = checkpoints.filter((c) => c.checkedIn).length
  const total = checkpoints.length
  const routeDone = done === total && total > 0
  if (routeDone) {
    const c = await ledger.award('route', routeId, `完成路线 · ${route.title}`)
    if (c) gained += 50
  }

  return {
    correct: true,
    alreadyCheckedIn: already,
    routeDone,
    progress: { done, total },
    pointsAwarded: gained,
  }
}

/* ── 给「切换存储方式」用 ── */

/**
 * 整批覆盖路线。
 *
 * `keepProgress = false` 时把打卡态一并清零 —— 用户选「从空白开始」时走这条路：
 * 路线本身是应用内容（课表上的课程可以不要，但「清风广场」这条路不该凭空消失），
 * 而**打卡进度是我的记录**，那个才该归零。
 */
export async function replaceAll(routes: Route[], keepProgress: boolean): Promise<void> {
  await clearTable(TABLE.routes)
  let seq = await nextSeq()
  for (const r of routes) {
    const next: Route = keepProgress
      ? r
      : {
          ...r,
          checkpoints: r.checkpoints.map((c) => {
            const cleared: Checkpoint = { ...c, checkedIn: false }
            delete cleared.checkedAt
            return cleared
          }),
        }
    await putOne<RouteRow>(TABLE.routes, { ...next, _seq: seq++ })
  }
  // 序号一次用掉一批，推进到底 —— 不推进的话，路线之后新建的记录会插到它们中间
  await writeMeta(META_SEQ, seq - 1)
}
