/**
 * 「数据存储方式」的切换流程。
 *
 * 单独一个模块，理由和 store/bootstrap.ts 一样：这是**跨 store** 的编排
 * （要读四个 store 的当前内容、写本地库、再让它们重载），塞进任何单个 store
 * 都会把依赖方向搞乱。
 *
 * 切换时当场问用户的那一句（用户明确要求过），答案就是这里的 `copyFromCloud`：
 *   true  —— 把屏幕上正看着的这份服务器数据抄进本机
 *   false —— 从空白开始
 */
import { clearAll, loadAll } from '@/store/bootstrap'
import { useCourseStore } from '@/store/useCourseStore'
import { useDeedStore } from '@/store/useDeedStore'
import { usePhotoStore } from '@/store/usePhotoStore'
import { useRouteStore } from '@/store/useRouteStore'
import { useUserStore } from '@/store/useUserStore'
import type { Course, Deed, Photo } from '@/types'
import {
  META_SEQ,
  META_USER,
  TABLE,
  clearTable,
  nextSeq,
  putOne,
  writeMeta,
  type Row,
} from './local/db'
import { importCloudLogs } from './local/points'
import { replaceAll } from './local/routes'
import { useModeStore } from './mode'

/** 清掉四张数据表 + 账本。meta 里的用户名片不动（那是登录态的一部分） */
async function wipeData(): Promise<void> {
  await Promise.all([
    clearTable(TABLE.courses),
    clearTable(TABLE.photos),
    clearTable(TABLE.deeds),
    clearTable(TABLE.routes),
    clearTable(TABLE.points),
    clearTable(TABLE.importTasks),
  ])
  await writeMeta(META_SEQ, 0)
}

/** 把内存里那份服务器数据抄进本地库 */
async function copyRecords(): Promise<void> {
  const courses = useCourseStore.getState().courses
  const photos = usePhotoStore.getState().photos
  const deeds = useDeedStore.getState().deeds

  // 序号要连成一条，别各写各的 —— 否则课程和照片的 _seq 会撞，
  // 决定不了「谁排在前面」
  let seq = await nextSeq()
  for (const c of courses) await putOne<Course & Row>(TABLE.courses, { ...c, _seq: seq++ })
  for (const p of photos) await putOne<Photo & Row>(TABLE.photos, { ...p, _seq: seq++ })
  for (const d of deeds) await putOne<Deed & Row>(TABLE.deeds, { ...d, _seq: seq++ })
  await writeMeta(META_SEQ, seq - 1)
}

/** 切完模式后重新灌一遍 store —— 这一次 loadAll 走的是新那一侧的接口 */
async function reload(): Promise<void> {
  clearAll()
  await loadAll()
  await useUserStore.getState().refresh()
}

/**
 * 切到「仅本机」。
 *
 * @param copyFromCloud 是否把服务器上的数据复制一份过来
 */
export async function switchToLocal(copyFromCloud: boolean): Promise<void> {
  const user = useUserStore.getState().user
  if (!user) throw new Error('还没有登录，无法切换存储方式')

  // 先清空再复制。不清的话，第二次切过来时本地已有的记录会和刚抄下来的
  // 服务器记录混在一起 —— id 不同、内容重复，列表里凭空多出一倍
  await wipeData()

  // ⚠️ 路线两种方式都带过来。它是**应用内容**（全局模板），不是我的记录 ——
  //    不带的话切到本地后「路线」整个 Tab 就是空的，用户只会以为坏了。
  //    两者只差在打卡进度：复制时保留，从空白开始时清零
  await replaceAll(useRouteStore.getState().routes, copyFromCloud)

  if (copyFromCloud) {
    await copyRecords()
    // 明细只有最近 200 条，总分是权威值，两个都传进去
    await importCloudLogs(useUserStore.getState().pointLog, useUserStore.getState().points)
  }

  await writeMeta(META_USER, {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
  })

  useModeStore.getState().setMode('local')
  await reload()
}

/**
 * 切回云端。
 *
 * 本地那份数据**原样留在 IndexedDB 里** —— 不删、也不上传。
 * 再切回本地时它还在，这是破坏性最小的默认；而「上传合并」一旦做了，
 * 这个开关就变成一台隐蔽的同步器，正是用户说不想要的那个东西。
 */
export async function switchToCloud(): Promise<void> {
  useModeStore.getState().setMode('cloud')
  await reload()
}
