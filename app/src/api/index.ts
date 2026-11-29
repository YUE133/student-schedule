/**
 * 接口清单。
 *
 * 返回值形状与 src/types/index.ts 完全一致 —— 后端的 serialize.cjs
 * 就是照着那份类型把数据库行还原回来的，所以页面组件一行都不用改。
 *
 * ⚠️ **这里是「云端 / 仅本机」的分流点**（用户可见的「数据存储方式」设置）。
 *    每个方法都是一个三元：本地模式走 `@/data/local/*`，否则走网络。
 *
 *    分流点选在这一层、而不是 http.ts，是因为 http.ts 只认 URL 字符串 ——
 *    在它那儿分流就得把 `/api/courses/:id/check-in` 反解析回「资源 + 动作」，
 *    等于手写一个迷你 router。而这一层已经是语义化的（`courseApi.checkIn(id)`），
 *    一个判断就够；好处是**所有 store 一行都不用改**。
 *
 *    authApi（登录/注册/注销账号）**永远走网络** —— 用户选的是「仍然要登录，
 *    只是数据只存本机」，不是「不用登录的离线模式」。
 */
import * as localCourses from '@/data/local/courses'
import * as localDeeds from '@/data/local/deeds'
import * as localMe from '@/data/local/me'
import * as localPhotos from '@/data/local/photos'
import * as localRoutes from '@/data/local/routes'
import { isLocal } from '@/data/mode'
import { ApiError, request } from './http'
import type { Course, Deed, ImportTask, ImportedCourse, Message, Photo, PointLog, Route } from '@/types'

export interface ApiUser {
  id: number
  username: string
  displayName: string
  role: string
}

export interface NextLevel {
  next: string
  need: number
  progress: number
}

/**
 * 班级 / 学院 / 学号。
 *
 * ⚠️ 这三样**不属于 ApiUser**。ApiUser 是登录凭据那一面的形状（register / login
 *    都返回它，用户中心那份名片也是它）；班级信息是「填过没有」的资料，只有
 *    进 App 之后才会拿到，塞进 ApiUser 会让两处都多出一堆空值。
 */
export interface MeProfile {
  studentNo: string
  college: string
  /**
   * 专业。有班级时由班级带出，没有班级时可自填；空串 = 未设置
   * （继续教育学院 / 历史数据）。
   */
  major: string
  /** 所属班级 id；没选班级就是 null */
  classId: string | null
  /** 班级编号 = 级数拼班号（25 级 1 班 → `251`）。没选班级是空串 */
  classCode: string
  /**
   * 级数与班号，**单独给一份**。`classCode` 是拼好的缩写（适合当标签），
   * 「25 级 1 班」这种读法拼不出来 —— 从 `251` 反解是歧义的（2 级 51 班也是 251）。
   * 没选班级时是 null。
   */
  gradeNo: number | null
  classNo: number | null
}

/**
 * 一个可选的班级（后台预建，学生只能从中选）。
 *
 * ⚠️ 班级**没有名字字符串** —— 名字由 `code` 现拼。唯一键是
 *    (学院, 专业, 级数, 班号) 四元组：25 级 1 班和 2 级 51 班拼出来都是 `251`，
 *    不同学院/专业也可以各有自己的「25 级 1 班」。
 */
export interface ClassInfo {
  id: string
  /** 级数，1~100 */
  gradeNo: number
  /** 班号，1~100 */
  classNo: number
  /** 显示用编号，= `${gradeNo}${classNo}` */
  code: string
  college: string
  /** 专业；空串 = 未设置（继续教育学院 / 历史数据） */
  major: string
}

/**
 * GET /api/classes 的返回。
 *
 * `colleges` 保持**字符串数组**（旧版 APK 也读它，不能改成对象）；
 * `majors` 是后来追加的字段，旧客户端会忽略。
 */
export interface ClassListResult {
  items: ClassInfo[]
  colleges: string[]
  /** 目录 41 对 + 历史班级里出现过的 (学院, 专业) */
  majors: { college: string; name: string }[]
}

/** GET /api/me 的一次性汇总 */
export interface MeSummary {
  user: ApiUser
  /** 是不是演示账号。前端据此把注销入口换成一句提示（后端仍会独立拦一次） */
  isDemo: boolean
  profile: MeProfile
  points: number
  level: string
  nextLevel: NextLevel | null
  stats: {
    courses: number
    checkins: number
    photos: number
    deeds: number
    deedsApproved: number
  }
  log: PointLog[]
}

/** 打卡结果。答错时只回 { correct: false, message } */
export interface CheckinResult {
  correct: boolean
  alreadyCheckedIn?: boolean
  routeDone?: boolean
  progress?: { done: number; total: number }
  pointsAwarded?: number
  message?: string
}

/** 提交导入的结果 */
export interface CommitResult {
  imported: number
  /** 落库那一刻才发现撞车、又没被用户点名放行的条目 —— 一律没导入 */
  skipped: { tempId: string; title: string; conflictWith: string }[]
  /** 用户明知冲突仍选择导入的条目，已经和已有课程并存 */
  forced: { tempId: string; title: string; conflictWith: string }[]
  courses: Course[]
  task: ImportTask
}

export const authApi = {
  /**
   * 注册。
   *
   * classId / studentNo / college / major 都是**选填**：一个还没建班的院系不该被
   * 登记流程卡住。传了 classId 就以那个班的学院/专业为准（后端会忽略自填值）。
   */
  register: (b: {
    username: string
    displayName: string
    password: string
    classId?: string | null
    studentNo?: string
    college?: string
    major?: string
  }) => request<{ token: string; user: ApiUser }>('/api/auth/register', { method: 'POST', body: b }),

  login: (b: { username: string; password: string }) =>
    request<{ token: string; user: ApiUser }>('/api/auth/login', { method: 'POST', body: b }),

  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),

  /**
   * 注销账号 —— 硬删除，不可恢复。
   *
   * 走 POST 不走 DELETE：要带密码做二次确认，而后端 app.cjs 的 HAS_BODY
   * 只含 POST/PATCH/PUT，DELETE 的请求体读不进来（密码会静默变成空）。
   */
  deleteAccount: (password: string) =>
    request<{ ok: true }>('/api/auth/delete-account', {
      method: 'POST',
      body: { password },
    }),
}

export const meApi = {
  /**
   * 本地模式下**不打这个接口** —— 积分、统计、明细全部就地从 IndexedDB 现算。
   * 否则保存一次笔记就要联网一次，断网立刻被踢回登录页；而且服务器算出来的
   * 分数会盖掉本机那份，两边数字对不上。
   */
  summary: () => (isLocal() ? localMe.summary() : request<MeSummary>('/api/me')),

  /**
   * 改个人资料：姓名 / 学号 / 班级 / 学院 / 专业。
   *
   * ⚠️ **永远走网络，和 authApi 同一档待遇**。班级信息是**学校的管理数据**
   *    （班管按班管人、后台按班分组都靠它），只存在这台手机上毫无意义 ——
   *    本机模式下就算把课表存在本地，班级也得写回服务器，否则老师那边
   *    永远看不到你属于哪个班。
   *
   * 只传要改的字段（PATCH 语义）：没传的保持原值，不会被清空。
   */
  update: (
    b: Partial<{
      displayName: string
      studentNo: string
      classId: string | null
      college: string
      major: string
    }>,
  ) => request<{ ok: true; profile: MeProfile }>('/api/me', { method: 'PATCH', body: b }),
}

/**
 * 班级（只读）。
 *
 * ⚠️ 这个接口**不需要登录**（后端 api/classes.cjs 里没有 requireUser）——
 *    注册页要在账号建出来之前列出班级。所以它没有 isLocal() 分流，
 *    也不是「本机数据」：班级是学校预建的，本机模式一样得问服务器。
 */
export const classApi = {
  list: () => request<ClassListResult>('/api/classes'),
}

/**
 * 重置课表的返回：逐表清掉多少行。**积分不在这份清单里 —— 它原地不动。**
 *
 * 列名与后端 courses.cjs 的 clearCourses() 一一对应；本地模式（data/local/courses.ts）
 * 也照着这个形状返回，两边对得上界面的提示文案才不用分叉。
 */
export interface ResetCoursesResult {
  ok: true
  deleted: {
    courses: number
    course_checks: number
    import_tasks: number
    import_task_items: number
  }
}

export const courseApi = {
  list: () => (isLocal() ? localCourses.list() : request<Course[]>('/api/courses')),

  create: (b: Omit<Course, 'id'>) =>
    isLocal() ? localCourses.create(b) : request<Course>('/api/courses', { method: 'POST', body: b }),

  /**
   * 局部更新。后端认两组字段：
   *   课程信息 —— title / teacher / place / category / schedule（详情页的「编辑」）
   *   学习状态 —— note / done / routeId
   * 其余键会被静默忽略（PATCH 语义：没传就是不改）。
   */
  patch: (id: string, patch: Partial<Course>) =>
    isLocal()
      ? localCourses.patch(id, patch)
      : request<Course>(`/api/courses/${id}`, { method: 'PATCH', body: patch }),

  remove: (id: string) =>
    isLocal()
      ? localCourses.remove(id).then(() => ({ ok: true as const }))
      : request<{ ok: true }>(`/api/courses/${id}`, { method: 'DELETE' }),

  /**
   * 确认「这节课上完了」/ 取消确认。date 是 'YYYY-MM-DD' 的真实日历日期。
   *
   * 都是 POST：后端的 HAS_BODY 只收 POST/PATCH/PUT，DELETE 读不到 body。
   * 都用返回的整个 Course 覆盖本地（新字段 checkedDates 就在里面）。
   */
  checkIn: (id: string, date: string) =>
    isLocal()
      ? localCourses.checkIn(id, date)
      : request<Course>(`/api/courses/${id}/check-in`, { method: 'POST', body: { date } }),

  cancelCheckIn: (id: string, date: string) =>
    isLocal()
      ? localCourses.cancelCheckIn(id, date)
      : request<Course>(`/api/courses/${id}/check-in/cancel`, { method: 'POST', body: { date } }),

  /**
   * 重置课表：把自己课表里的课程、打卡、导入记录一并清掉，**积分保留**。
   *
   * 走 POST 没有 body —— 后端那条是「做一次动作」，语义上也没有 id 可传
   * （删的是「我的全部课程」，不是列表里某一门）。
   * 本地模式照样分流：本机的课表在本机清，断网也能用。
   */
  reset: () =>
    isLocal() ? localCourses.reset() : request<ResetCoursesResult>('/api/courses/reset', { method: 'POST' }),
}

export const routeApi = {
  list: () => (isLocal() ? localRoutes.list() : request<Route[]>('/api/routes')),

  checkIn: (routeId: string, checkpointId: string, answerIndex: number) =>
    isLocal()
      ? localRoutes.checkIn(routeId, checkpointId, answerIndex)
      : request<CheckinResult>(`/api/routes/${routeId}/checkpoints/${checkpointId}/checkin`, {
          method: 'POST',
          body: { answerIndex },
        }),
}

export const photoApi = {
  list: () => (isLocal() ? localPhotos.list() : request<Photo[]>('/api/photos')),

  create: (b: Omit<Photo, 'id'>) =>
    isLocal()
      ? localPhotos.create(b)
      : request<Photo>('/api/photos', { method: 'POST', body: b }),

  remove: (id: string) =>
    isLocal()
      ? localPhotos.remove(id).then(() => ({ ok: true as const }))
      : request<{ ok: true }>(`/api/photos/${id}`, { method: 'DELETE' }),
}

export const deedApi = {
  list: () => (isLocal() ? localDeeds.list() : request<Deed[]>('/api/deeds')),

  /**
   * ⚠️ 本地模式下建出来就是「已通过」并当场记 20 分 —— 本机没有管理员这个角色，
   *    照搬「待审核」的话那 20 分永远拿不到。设置页的提示条里写明了这一点。
   */
  create: (b: Omit<Deed, 'id' | 'points' | 'status'>) =>
    isLocal() ? localDeeds.create(b) : request<Deed>('/api/deeds', { method: 'POST', body: b }),

  // ⚠️ 这里**没有** review。学生端原来那个「模拟审核通过」按钮已整个去掉：
  //    它等于任何登录用户都能给自己盖「已通过」并拿 20 分。
  //    审核现在只在管理后台（见 @/api/admin 的 deedReview），由后端 requireAdmin 把关。
}

export const importApi = {
  list: () => (isLocal() ? localCourses.listImportTasks() : request<ImportTask[]>('/api/import-tasks')),

  create: (b: { imageName: string; status?: string; items: ImportedCourse[] }) =>
    isLocal()
      ? localCourses.createImportTask(b)
      : request<ImportTask>('/api/import-tasks', { method: 'POST', body: b }),

  /**
   * 提交导入。
   *
   * `forceTempIds` 是「明知时间冲突、仍确认要上」的条目 —— 后端对这些条目直接入库
   * （与已有课程并存）；其余在落库那一刻才发现的冲突照旧跳过，安全网不变。
   */
  commit: (id: string, forceTempIds: string[] = []) =>
    isLocal()
      ? localCourses.commitImport(id, forceTempIds)
      : request<CommitResult>(`/api/import-tasks/${id}/commit`, {
          method: 'POST',
          body: { forceTempIds },
        }),

  remove: (id: string) =>
    isLocal()
      ? localCourses.removeImportTask(id).then(() => ({ ok: true as const }))
      : request<{ ok: true }>(`/api/import-tasks/${id}`, { method: 'DELETE' }),
}

export const demoApi = {
  /** 把自己那份数据恢复成初始演示状态 */
  reset: () => {
    // 本地存储里没有「演示数据」这回事 —— 那是服务器上一份灌好的样板。
    // 不发请求，直接说清楚，比默默打了个没用的接口好
    if (isLocal()) throw new ApiError(400, '本地存储模式下没有演示数据可重置')
    return request<{ ok: true }>('/api/demo/reset', { method: 'POST' })
  },
}

/** GET /api/messages 的返回。`unread` 是服务端单独 COUNT 出来的，别拿列表现数 */
export interface MessagesResult {
  items: Message[]
  unread: number
}

/**
 * 站内信。
 *
 * ⚠️ **唯一一个永远走网络、不接 isLocal() 分流的业务接口**（authApi 也是永远走网络，
 *    但那是认证不是业务数据）。
 *
 *    理由：消息是**服务器**产生的 —— 管理员在后台发、发版脚本自动广播。本地模式下
 *    强行本地化只能退化成「一封也收不到」，那不是用户想要的；而且「仅本机」这个设置的
 *    原文是「课程、善举、照片只保存在这台设备上」，本来就没提消息。
 *
 * ⚠️ 标记已读走 POST：后端 app.cjs 的 HAS_BODY 只收 POST/PATCH/PUT，
 *    且这确实是「做一次动作」，不是「改某个字段」。
 */
export const messageApi = {
  list: () => request<MessagesResult>('/api/messages'),

  markRead: (id: number) => request<{ ok: true }>(`/api/messages/${id}/read`, { method: 'POST' }),

  markAllRead: () => request<{ ok: true; n: number }>('/api/messages/read-all', { method: 'POST' }),
}
