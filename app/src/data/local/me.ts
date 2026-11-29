/**
 * 本地模式下的「我的」汇总 —— 等价于后端 `GET /api/me`。
 *
 * 用户选的是「仍然要登录，数据只存本机」，所以：
 *   · 登录那一步照走 `/api/auth/login`（要联网）；
 *   · 登录成功后把用户名片（id / 登录名 / 昵称 / 角色）写进本地 meta 表；
 *   · 此后**每一次** refresh（保存笔记、上传照片、打卡……都会调）都只读本机，
 *     不再打 `/api/me` —— 否则本地模式一断网就被踢回登录页，
 *     而且服务器算出来的积分会盖掉本机那份，两边数字对不上。
 *
 * 统计口径照抄 `me.cjs`：课程数取**全部**（不排掉专业课），
 * 打卡数 = 已打卡点位数。
 */
import type { MeProfile, MeSummary } from '@/api'
import { ApiError } from '@/api/http'
import { levelOf, toNextLevel } from '@/utils/points'
import type { ApiUser } from '@/api'
import type { Deed, Photo, Route } from '@/types'
import type { Course } from '@/types'
import { META_PROFILE, META_USER, TABLE, getAll, readMeta } from './db'
import * as ledger from './points'

/** 演示账号不开放注销。与后端 `config.demoUsername`、`applyMe` 的兜底同源 */
const DEMO_USERNAME = 'demo'

/** 没缓存过时的空资料。形状与后端 profileOf() 一致 —— 四处都是同一份 */
export const EMPTY_PROFILE: MeProfile = {
  studentNo: '',
  college: '',
  major: '',
  classId: null,
  classCode: '',
  gradeNo: null,
  classNo: null,
}

export async function summary(): Promise<MeSummary> {
  const user = await readMeta<ApiUser>(META_USER)
  if (!user) {
    // 本地模式但本机从来没有登录记录（比如换了一台设备）。让上层退回登录页 ——
    // 用户选的是「仍要登录」，不是「不用登录」
    throw new ApiError(401, '本机还没有登录记录，请重新登录')
  }

  const [points, log, courses, photos, deeds, routes, profile] = await Promise.all([
    ledger.total(),
    ledger.logs(),
    getAll<Course>(TABLE.courses),
    getAll<Photo>(TABLE.photos),
    getAll<Deed>(TABLE.deeds),
    getAll<Route>(TABLE.routes),
    // 班级信息不参与「本机现算」——它是服务器上的资料，这里只是读缓存
    // （每次 applyMe 都会把最新的写进去，见 store/useUserStore 的 applyMe）
    readMeta<MeProfile>(META_PROFILE),
  ])

  const checkins = routes.reduce(
    (n, r) => n + r.checkpoints.filter((c) => c.checkedIn).length,
    0,
  )

  return {
    user,
    isDemo: user.username === DEMO_USERNAME,
    // 旧缓存里没有 major 字段 —— 补空串，别让界面拿到 undefined
    profile: profile ? { ...EMPTY_PROFILE, ...profile, major: profile.major ?? '' } : EMPTY_PROFILE,
    points,
    level: levelOf(points),
    nextLevel: toNextLevel(points),
    stats: {
      courses: courses.length,
      checkins,
      photos: photos.length,
      deeds: deeds.length,
      deedsApproved: deeds.filter((d) => d.status === '已通过').length,
    },
    log,
  }
}
