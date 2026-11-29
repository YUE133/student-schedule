import { create } from 'zustand'
import { authApi, demoApi, meApi, type ApiUser, type MeProfile } from '@/api'
import { adminApi } from '@/api/admin'
import { getToken, setToken } from '@/api/http'
import { bindOwner, META_PROFILE, writeMeta } from '@/data/local/db'
import { EMPTY_PROFILE } from '@/data/local/me'
import { isLocal } from '@/data/mode'
import type { PointLog } from '@/types'
import { resetBackStack } from '@/utils/back'
import { levelOf, toNextLevel } from '@/utils/points'

/**
 * 登录态 + 积分。
 *
 * ⚠️ 这里**没有 addPoints**。原型阶段前端自己加分（靠拼接字符串当幂等键），
 * 接后端后积分一律由服务端结算 —— 前端再加一次就是双倍。
 * 需要让积分变化的地方，统一调 refresh() 重新拉，不本地推算。
 */

export type AuthStatus = 'guest' | 'loading' | 'ready'

/** 能通过「编辑资料」改的字段。displayName 不在 MeProfile 里，单独走 */
type ProfilePatch = Partial<{
  displayName: string
  studentNo: string
  classId: string | null
  college: string
  major: string
}>

/**
 * 仅本机模式下的资料合并（`updateProfile` 的那条本地分支）。
 *
 * ⚠️ **班级在这条路上改不动**：班级清单来自服务器（store/useClassStore 在 isLocal
 *    时直接进 error，压根选不了），所以这里只认「清空班级」。真传来了一个非空
 *    classId（云端选好的班，用户又切回本机模式），保留原值 —— 本机没有班级表，
 *    没法校验那个 id 还在不在，而抹掉会让人以为班没了。
 */
function mergeLocalProfile(cur: MeProfile, patch: ProfilePatch): MeProfile {
  const next = { ...cur }
  if (patch.studentNo !== undefined) next.studentNo = patch.studentNo
  if (patch.college !== undefined) next.college = patch.college
  if (patch.major !== undefined) next.major = patch.major
  if (patch.classId === null) {
    next.classId = null
    next.classCode = ''
    next.gradeNo = null
    next.classNo = null
  }
  return next
}

interface UserState {
  /** guest=未登录（去登录页）；loading=正在恢复会话/加载数据；ready=可以渲染了 */
  status: AuthStatus
  user: ApiUser | null
  /** 兼容既有页面的字段名（SideNav / ProfilePage 读的是 name） */
  name: string
  /** 演示账号不开放注销。来自 /api/me，ProfilePage 据此决定是弹提示还是弹确认框 */
  isDemo: boolean
  /**
   * 班级 / 学院 / 学号。
   *
   * ⚠️ 云端模式下这是**服务器那一份的投影**（写回走 PATCH /api/me）；仅本机模式下
   *    它自己就是权威，存在 localStorage 的 profile 键里，不上传（见 updateProfile
   *    与 data/local/me.ts）。
   */
  profile: MeProfile
  points: number
  pointLog: PointLog[]

  /**
   * 登录。asAdmin=true 时走管理员入口（同一个接口 + 一道 role 闸）。
   * ⚠️ 登录响应里的 user 已经带 role，所以**登录后立刻就能判身份**，不用等 refresh()
   */
  login: (username: string, password: string, asAdmin?: boolean) => Promise<void>
  register: (
    b: { username: string; displayName: string; password: string } & Partial<{
      classId: string | null
      studentNo: string
      college: string
      major: string
    }>,
  ) => Promise<void>
  /**
   * 改资料。走 PATCH /api/me，**永远联网**（本机模式下也一样 —— 班级是学校
   * 的管理数据，只存在这台手机上等于没填）。成功后就地更新 store，不用再 refresh。
   */
  updateProfile: (b: ProfilePatch) => Promise<void>
  logout: () => Promise<void>
  /** 注销账号（硬删除，不可恢复）。失败会**抛出**，调用方必须把错误显示出来 */
  deleteAccount: (password: string) => Promise<void>
  /** 重新拉一次积分与明细 */
  refresh: () => Promise<void>
  /** 演示复位 */
  resetDemo: () => Promise<void>
  /** 启动时恢复会话。返回 true 表示已登录（数据还没加载，由 bootstrap.ts 接着做） */
  bootstrap: () => Promise<boolean>
  /** 只清本地状态，不动服务器 */
  clear: () => void
}

/** 把 /api/me 的结果写进 store */
function applyMe(
  set: (patch: Partial<UserState>) => void,
  me: { user: ApiUser; isDemo: boolean; profile?: MeProfile; points: number; log: PointLog[] },
): void {
  // 本地存储按登录名分库（见 data/local/db.ts 的 bindOwner）。
  // 挂在这里是因为**所有**拿到用户身份的路径都会经过 applyMe ——
  // 登录、注册、恢复会话、每次 refresh 各写一遍太容易漏。
  // 名字没变时 bindOwner 直接返回，不会有额外开销
  bindOwner(me.user.username)

  // profile 可能缺（比如连的是还没有这个字段的旧后端）—— 退回空资料，不崩。
  // 旧缓存 / 旧后端没有 major：统一补空串，别让界面拿到 undefined。
  const raw = me.profile ?? EMPTY_PROFILE
  const profile: MeProfile = { ...EMPTY_PROFILE, ...raw, major: raw.major ?? '' }
  // 顺手在本机留一份：本机模式下 summary 不打网络，资料页靠这份缓存显示
  void writeMeta(META_PROFILE, profile).catch(() => {})

  set({
    user: me.user,
    // 兜底：万一连的后端还是没有 isDemo 的老版本，退回按登录名判断（与 LoginPage
    // 预填的 DEMO 常量同源）。宁可多拦一次，也不能让演示账号被删掉。
    isDemo: me.isDemo === true || me.user.username === 'demo',
    profile,
    name: me.user.displayName,
    points: me.points,
    pointLog: me.log,
  })
}

/**
 * 登录 / 注册之后补拉个人资料。
 *
 * `POST /api/auth/login` 和 `/api/auth/register` 都只回 `{ token, user }`，
 * **没有 profile**；而学院 / 专业 / 班级 / 学号就存在 `users` 表里，注册时
 * 填的那几个字段后端也已经落库。不补拉一次的话，store 里的 `profile` 一直
 * 停在 `EMPTY_PROFILE` —— 登录后进「我的 → 个人资料」全是「未填写」，
 * 要刷新整个页面（走 bootstrap → summary）才同步过来。
 *
 * 用 `meApi.summary()` 而不是直接打 `/api/me`：仅本机模式下它读本机那份缓存，
 * 不会被服务器上的旧资料盖掉本机改过的值（见 updateProfile 的本地分支）。
 *
 * ⚠️ 失败只记日志、不往调用方抛：账号已经建好 / 已经登录成功，不能因为一次
 *    聚合查询失败就让用户看到「登录失败」—— 下次恢复会话还会再拉一次。
 */
async function syncOwnProfile(set: (patch: Partial<UserState>) => void): Promise<void> {
  try {
    applyMe(set, await meApi.summary())
  } catch (e) {
    console.warn('登录后同步个人资料失败：', e)
  }
}

export const useUserStore = create<UserState>()((set, get) => ({
  // 本地有 token 就先当作「加载中」，避免刷新页面时闪一下登录页
  status: getToken() ? 'loading' : 'guest',
  user: null,
  name: '',
  isDemo: false,
  profile: EMPTY_PROFILE,
  points: 0,
  pointLog: [],

  login: async (username, password, asAdmin = false) => {
    // 管理员入口走的是同一个接口。非管理员会拿到 403「这个账号不是管理员」，
    // 而且后端**不会**建会话 —— 不会出现「后台进不去但手上有个学生 token」的半登录态
    const { token, user } = asAdmin
      ? await adminApi.login({ username, password })
      : await authApi.login({ username, password })
    setToken(token)
    // 登录响应里已经有用户名了，**立刻**把本地库绑到这个人名下。
    // 不能等 applyMe：它只在恢复会话 / refresh 时跑，而「刚登录就切本地存储」
    // 会在这之前发生，复制进去的数据会落进默认库，切完后刷新又把 dbName
    // 换成带用户名的库 —— 列表还是旧的，写操作却报「课程不存在」。
    bindOwner(user.username)
    set({ status: 'loading', user, name: user.displayName })
    // 登录响应里没有 profile —— 不补拉的话「我的」会一直显示未填写（见 syncOwnProfile）
    await syncOwnProfile(set)
  },

  register: async (b) => {
    const { token, user } = await authApi.register(b)
    setToken(token)
    bindOwner(user.username)
    // 注册响应里没有 profile（后端只回四个字段）—— 先放空资料占位，
    // 紧接着补拉一次：注册页填的学院 / 专业 / 班级 / 学号已经在服务端落库了，
    // 拉回来之后进「我的」立刻就能看到，不用刷新页面
    set({ status: 'loading', user, name: user.displayName, profile: EMPTY_PROFILE })
    await syncOwnProfile(set)
  },

  updateProfile: async (patch) => {
    // ⚠️ 仅本机模式**不走网络**。那份资料的权威副本在这台设备的 localStorage 里，
    //    发给服务器只会让两边各留一份不同的值 —— 而页面上显示的是本地那份，
    //    用户看到的「改成功了」和服务器上存的东西从此对不上。
    //    代价说清楚：仅本机模式下填的学院 / 学号，管理员在后台看不到。
    const profile = isLocal()
      ? mergeLocalProfile(get().profile, patch)
      : (await meApi.update(patch)).profile

    // ⚠️ 不重新拉 summary：那样会把积分也重算一遍，而这里一个字段都没动过它。
    //    另外 displayName 改了要同步 name（侧栏/个人页读的是它）
    const cur = get().user
    set({
      profile,
      ...(patch.displayName !== undefined && cur
        ? { name: patch.displayName, user: { ...cur, displayName: patch.displayName } }
        : {}),
    })
    void writeMeta(META_PROFILE, profile).catch(() => {})
  },

  logout: async () => {
    try {
      await authApi.logout()
    } catch {
      // 服务端删会话失败也要退出，本地清干净更重要
    }
    get().clear()
  },

  /**
   * 注销账号。**故意不吞异常** —— 和上面 logout 的写法正好相反，这是刻意的：
   *
   *   logout   的目标是「离开这台设备」，服务端删会话失败也该让人走；
   *   注销     的目标是「服务器上的数据被删掉」。要是也 catch 住照样清本地，
   *            用户会以为删干净了，其实账号原封不动 —— 而且他还退出了，
   *            再也找不回那个号。所以异常必须原样抛给弹层去显示。
   *
   * 也不能用 guarded()：它捕获后返回 undefined，成功和失败就分不出来了。
   */
  deleteAccount: async (password) => {
    await authApi.deleteAccount(password)
    // 服务端确实删干净了，这一步才清本地。clear() 会把 status 置 guest，
    // RequireAuth 自动 <Navigate to="/login" replace />，不用手写跳转。
    get().clear()
  },

  refresh: async () => {
    applyMe(set, await meApi.summary())
  },

  resetDemo: async () => {
    await demoApi.reset()
    await get().refresh()
  },

  bootstrap: async () => {
    if (!getToken()) {
      set({ status: 'guest' })
      return false
    }
    try {
      applyMe(set, await meApi.summary())
      return true
    } catch (e) {
      // token 过期 / 被踢下线：http.ts 已经清过 token，这里退回登录页
      // 网络不通也一样退回 —— 让用户在登录页看到明确的报错，好过卡在空白页
      console.warn('恢复会话失败：', e)
      set({
        status: 'guest',
        user: null,
        name: '',
        isDemo: false,
        profile: EMPTY_PROFILE,
        points: 0,
        pointLog: [],
      })
      return false
    }
  },

  clear: () => {
    setToken('')
    /*
     * 退出登录 = 清空返回栈。浏览器历史没法截断，所以把「当前这一层」当成
     * 新的返回底线：之后在登录页按返回是退出 App，而不是退回退出前的页面。
     * 注销账号、会话过期走的也是这条路。
     */
    resetBackStack()
    set({
      status: 'guest',
      user: null,
      name: '',
      isDemo: false,
      profile: EMPTY_PROFILE,
      points: 0,
      pointLog: [],
    })
  },
}))

/** 当前等级（由积分派生，不单独存） */
export function useLevel() {
  return useUserStore((s) => levelOf(s.points))
}

/** 距下一等级的信息 */
export function useNextLevel() {
  return useUserStore((s) => toNextLevel(s.points))
}
