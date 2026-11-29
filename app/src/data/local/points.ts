/**
 * 本地模式的积分账本。
 *
 * 规则与后端 `src/points.cjs` 一致，值直接从 `utils/points.ts` 的 `POINT_RULES`
 * 取 —— 那是前端已有的唯一真相源，不在这里再抄一份。
 *
 * 幂等键的形状照搬后端 `point_logs` 的 `UNIQUE(user_id, kind, ref_key)`：
 * 记录 id = `${kind}:${refKey}`，**写进去之前先看有没有**。于是「同一门课重复
 * 保存笔记」「同一条路线重复走完」都只会记一笔 —— 与云端行为一致。
 *
 * 所有业务 id 都是 `前缀-十六进制` 形状，不含冒号，所以拿冒号当分隔符是安全的。
 *
 * 另有一批 `cloud:N` 的记录，是「从云端切过来」时按 `MeSummary.log` 复制重建的。
 * 那边只有 `{ at, source, value }`，拿不到 kind 和 refKey，所以另起一个前缀 ——
 * 它们不参与幂等判定，只是把分数和明细原样搬过来。
 */
import type { PointLog } from '@/types'
import { POINT_RULES, type PointSource } from '@/utils/points'
import { TABLE, deleteOne, getAll, getOne, putOne } from './db'

interface PointRow {
  /** 幂等键，也是主键 */
  id: string
  value: number
  label: string
  at: string
}

/**
 * 写操作串行化。
 *
 * `award` 是「先查后写」，两次点击撞在一起会双双查不到、双双写入 ——
 * 虽然 put 是覆盖（不会真多出一条），但返回值 `awarded` 会双双报 true，
 * 调用方拿它算「本次得了几分」就会多算。排队最简单。
 */
let chain: Promise<unknown> = Promise.resolve()

function serialize<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn, fn)
  chain = next.catch(() => undefined)
  return next
}

const keyOf = (kind: PointSource, refKey: string) => `${kind}:${refKey}`

/** 记一笔分。返回 false 表示之前已经记过了（幂等命中） */
export function award(kind: PointSource, refKey: string, label: string): Promise<boolean> {
  return serialize(async () => {
    const id = keyOf(kind, refKey)
    if (await getOne<PointRow>(TABLE.points, id)) return false
    await putOne<PointRow>(TABLE.points, {
      id,
      value: POINT_RULES[kind].value,
      // 后端的 label 列是 VARCHAR(200)，截断行为保持一致
      label: label.slice(0, 200),
      at: new Date().toISOString(),
    })
    return true
  })
}

/**
 * 撤掉一笔分。
 *
 * ⚠️ 目前**没有任何地方调它** —— 后端也一样：删课程、删照片都刻意不回收已得
 *    的分（见 courses.cjs 的 remove 注释）。留着是为了将来真要回收时有地方下手，
 *    而不是让调用方自己去 deleteOne。
 */
export function revoke(kind: PointSource, refKey: string): Promise<void> {
  return serialize(() => deleteOne(TABLE.points, keyOf(kind, refKey)))
}

/** 总分。和后端一样**现算不落库**，免得两处数字打架 */
export async function total(): Promise<number> {
  const rows = await getAll<PointRow>(TABLE.points)
  return rows.reduce((n, r) => n + r.value, 0)
}

/** 积分明细，新的在前。后端给 200 条上限，这里照做 */
export async function logs(): Promise<PointLog[]> {
  const rows = await getAll<PointRow>(TABLE.points)
  return rows
    .slice()
    .sort((a, b) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id))
    .slice(0, 200)
    .map((r) => ({ at: r.at, source: r.label, value: r.value }))
}

/**
 * 切换存储方式时用：把服务器那份账本搬进本地。
 *
 * ⚠️ `totalPoints` 必须传 `/api/me` 给的**总分**，不能拿 `log` 求和顶上 ——
 *    明细只给最近 200 条，老记录是收不到的。少了这一步，用户切过来第一眼
 *    就发现积分掉了一截。差额补成一笔「历史积分」，让总额分毫不差。
 */
export function importCloudLogs(log: PointLog[], totalPoints: number): Promise<void> {
  return serialize(async () => {
    let i = 0
    let sum = 0
    for (const l of log) {
      await putOne<PointRow>(TABLE.points, {
        id: `cloud:${i++}`,
        value: l.value,
        label: l.source,
        at: l.at,
      })
      sum += l.value
    }

    const gap = totalPoints - sum
    if (gap !== 0) {
      await putOne<PointRow>(TABLE.points, {
        id: 'cloud:carry',
        value: gap,
        label: '更早的积分记录',
        at: log.length ? log[log.length - 1].at : new Date().toISOString(),
      })
    }
  })
}
