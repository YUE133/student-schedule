/**
 * 本地模式的好人好事。
 *
 * ⚠️ **与云端有一处**刻意的**行为差异：本地提交即「已通过」，并当场记 20 分。**
 *
 *    云端那条路是「学生提交 → 进待审核 → 管理员在后台点通过 → 才加分」
 *    （审核接口只在 admin.cjs 里，学生端连 review 都没有）。切到本地存储之后
 *    **本机根本不存在管理员这个角色**，照搬「待审核」的话那 20 分永远拿不到，
 *    记录也永远停在待审核 —— 功能等于废掉。
 *
 *    所以这里直接放行。设置页那条常驻提示条会写明这一点，不让用户以为
 *    本机也有审核环节。
 */
import type { Deed } from '@/types'
import { POINT_RULES } from '@/utils/points'
import { TABLE, getAll, nextSeq, putOne, type Row } from './db'
import { newId } from './id'
import * as ledger from './points'

type DeedRow = Deed & Row

function strip(row: DeedRow): Deed {
  const out = { ...row } as Partial<DeedRow>
  delete out._seq
  return out as Deed
}

export async function list(): Promise<Deed[]> {
  const rows = await getAll<DeedRow>(TABLE.deeds)
  return rows.sort((a, b) => b._seq - a._seq).map(strip)
}

export async function create(b: Omit<Deed, 'id' | 'points' | 'status'>): Promise<Deed> {
  const deed: Deed = {
    ...b,
    id: newId('ld'),
    points: POINT_RULES.deed.value,
    status: '已通过',
  }
  await putOne<DeedRow>(TABLE.deeds, { ...deed, _seq: await nextSeq() })
  // label 与 admin.cjs 审核通过时写的那句一字不差
  await ledger.award('deed', deed.id, `好人好事审核通过 · ${deed.type}`)
  return deed
}
