/**
 * 管理后台接口。
 *
 * 与学生端的 @/api 分开一个文件：那边的 `api/index.ts` 对应 types/index.ts
 * 那套契约，这边是后台自己的形状（列表统一 { items, total, truncated }），
 * 混在一起会让「改一处忘了另一处」。
 *
 * ⚠️ 这一层只是**便利**，不是权限。真正的闸门在后端 auth.requireAdmin()。
 *    学生拿着自己的 token 直接 curl /api/admin/stats 照样会被 403 挡下；
 *    但反过来说，这里少写一个鉴权判断也不会出安全事 —— 别因此就在前端放松。
 *
 * ⚠️ 后台刻意**不建 zustand store**：每个模块的数据只被它自己那一页读，
 *    没有学生端那种跨组件共享的需求（SideNav 要读 points 才是 store 存在的理由）。
 *    放进页内 state 还顺带避免了「退出登录后内存里还留着一份全站用户列表」。
 */
import { request } from './http'
import type { ApiUser } from './index'

/** 列表接口的统一形状 */
export interface Paged<T> {
  items: T[]
  total: number
  /** 还有没显示的（offset + items.length < total）。后台据此显示「共 N 条」 */
  truncated: boolean
}

/** 寝室长看板的一行。只含统计，不含照片内容 */
export interface AdminDorm {
  id: string
  name: string
  inviteCode: string
  ownerName: string
  memberCount: number
  weekChecks: number
  weekRejected: number
  totalApproved: number
  totalStars: number
  createdAt: string
}

export interface AdminUser {
  id: number
  username: string
  displayName: string
  /** student / teacher / admin / classadmin */
  role: string
  /** 停用后：登录与验会话都会被拒，见后端 auth.cjs */
  active: boolean
  createdAt: string
  /** 所属班级 id；没选班级就是 null（空串是**班级编号**那个字段的缺省，见下） */
  classId: string | null
  /** 班级编号 = 级数拼班号（`251`）。没选班级时是**空串** —— 显示成「未选班级」 */
  classCode: string
  /** 级数 / 班号。列表要显示「25 级 1 班」，而从 `251` 反解是歧义的。没选班级是 null */
  gradeNo: number | null
  classNo: number | null
  college: string
  /** 专业；空串 = 未设置 */
  major: string
  studentNo: string
  courses: number
  photos: number
  deeds: number
  checkins: number
  points: number
  /** 该账号最近一次开会话的时间。从没登录过就是 null */
  lastLogin: string | null
}

/** 后台看到的班级（含人数）。学生端看的是 /api/classes 那份精简的 */
export interface AdminClass {
  id: string
  /** 级数，1~100 */
  gradeNo: number
  /** 班号，1~100 */
  classNo: number
  /** 显示用编号，= `${gradeNo}${classNo}`。**不是唯一键**（25 级 1 班与 2 级 51 班同为 251） */
  code: string
  college: string
  /** 专业；空串 = 未设置（继续教育学院 / 历史数据） */
  major: string
  sortOrder: number
  /** 这个班里有几个学生（含班管自己） */
  members: number
  /** 其中几个是班级管理员 */
  admins: number
  createdAt: string
}

export interface AdminDeed {
  id: string
  userId: number
  username: string
  userName: string
  date: string
  place: string
  type: string
  description: string
  points: number
  status: string
  reviewedAt: string | null
  /** 种子灌的历史数据 reviewed_by 是 NULL → 这里是 null，UI 要显示「—（历史数据）」 */
  reviewerName: string | null
  createdAt: string
}

export interface AdminCourse {
  id: string
  userId: number
  username: string
  userName: string
  title: string
  teacher: string
  place: string
  category: string
  source: string
  /** 后端拼好的一句人能读的排课描述 */
  when: string
  routeId: string | null
  createdAt: string
}

export interface AdminPhoto {
  id: string
  userId: number
  username: string
  userName: string
  caption: string
  routeId: string | null
  routeTitle: string | null
  checkpointId: string | null
  takenAt: string
  placeName: string
  watermarked: boolean
  /** base64 文本长度（不是二进制字节数）。列表接口**不含 dataUrl** —— 见后端 admin.cjs */
  bytes: number
}

export interface AdminImportTask {
  id: string
  userId: number
  username: string
  userName: string
  /** 用户上传时的文件名，不一定是图片（也可能是 xlsx/docx/pdf） */
  fileName: string
  status: string
  itemCount: number
  createdAt: string
}

export interface AdminCheckpoint {
  id: string
  name: string
  order: number
  x: number
  y: number
  lat: number | null
  lng: number | null
  coordSource: string
  coordNote: string | null
  quiz: { question: string; options: string[]; answerIndex: number }
}

export interface AdminRoute {
  id: string
  title: string
  desc: string
  origin: string
  destination: string
  distanceKm: number
  isTemplate: boolean
  sortOrder: number
  checkpointCount: number
  /** 有几个学生在这条路线上打过卡。> 0 就绝不能删（所以后台干脆不给删除入口） */
  checkinCount: number
  linkedCourses: number
  linkedPhotos: number
  checkpoints: AdminCheckpoint[]
}

export interface AdminStats {
  users: {
    total: number
    student: number
    admin: number
    /** 班级管理员。单独一档 —— 他们既不算学生也不算管理员 */
    classadmin: number
    disabled: number
    newIn7d: number
  }
  content: { courses: number; routesTemplate: number; checkpoints: number; photos: number }
  deeds: { total: number; pending: number; approved: number; rejected: number }
  checkins: { total: number; users: number }
  points: { total: number }
  recentPendingDeeds: { id: string; type: string; date: string; userName: string }[]
  recentUsers: { id: number; username: string; displayName: string; role: string; createdAt: string }[]
}

export interface AdminUserDetail {
  user: AdminUser
  pointLog: { at: string; source: string; value: number }[]
}

/**
 * 后台看到的「一次发送」。
 *
 * ⚠️ 它**不是一行消息**，而是按 batch_id 聚合出来的：给 100 个人发同一条通知，
 *    这里是 **1 条** AdminMessage（recipients = 100），不是 100 条。
 *    聚合在后端 admin.cjs 的 messageList 里做。
 */
export interface AdminMessage {
  batchId: string
  /** 'notice' = 管理员发的；'update' = 发版脚本自动广播的 */
  kind: string
  title: string
  body: string
  createdAt: string
  /** 这次发送送达了几个人（停用账号不计） */
  recipients: number
  /** 其中几个人已经读过 */
  readCount: number
  /** 发送时勾了「含新注册用户」：今后注册的人也会在注册那一刻收到一份 */
  toNewUsers: boolean
}

/** 列表查询参数。空串/undefined 一律当作「不筛」 */
export interface ListQuery {
  q?: string
  role?: string
  /** '' = 全部；'1' = 只看启用；'0' = 只看停用 */
  active?: string
  status?: string
  /** 只看某个班。**班级管理员传了也没用** —— 后端把范围写死在他自己的班 */
  classId?: string
  limit?: number
  offset?: number
}

/** 清空课表逐表清掉的行数。**积分不在这份清单里 —— 它原地不动** */
export interface ResetCounts {
  courses: number
  course_checks: number
  import_tasks: number
  import_task_items: number
}

/**
 * 「清空全体学生课表」要原样敲对的短语。
 *
 * ⚠️ 与后端 `api/admin.cjs` 的 `RESET_ALL_PHRASE` **必须一字不差** ——
 *    前端这道只是让管理员先看清自己在做什么，真正生效的是服务端那道校验。
 *    改这里就要同时改那边，否则界面上敲对了也会被 400 拒掉。
 */
export const RESET_ALL_PHRASE = '清空全体学生课表'

/**
 * 拼查询串。
 *
 * ⚠️ 只拼**白名单过的**字段，且一律 encodeURIComponent —— limit/offset 是数字，
 *    但 q 是用户输入的搜索词，直接拼进去会把 `&` `#` 带进 URL 里。
 *    后端那一侧也要独立防护（它自己校验 limit 是整数、转义 LIKE 的 % 和 _）。
 */
function qs(query: ListQuery): string {
  const sp = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === '' || v === null) continue
    sp.set(k, String(v))
  }
  const s = sp.toString()
  return s ? `?${s}` : ''
}

export const adminApi = {
  /**
   * 管理员登录。
   *
   * 走的是**同一个** /api/auth/login，只是多带一个 asAdmin ——
   * 后端据此在口令校验之后加一道 role 闸：拿学生账号走这条路会得到 403
   * 「这个账号不是管理员」，而且**不会**建会话。
   * 不新开 /api/auth/admin-login 的理由见后端 api/auth.cjs 的 login 注释。
   */
  login: (b: { username: string; password: string }) =>
    request<{ token: string; user: ApiUser }>('/api/auth/login', {
      method: 'POST',
      body: { ...b, asAdmin: true },
    }),

  stats: () => request<AdminStats>('/api/admin/stats'),

  users: (query: ListQuery = {}) => request<Paged<AdminUser>>(`/api/admin/users${qs(query)}`),
  user: (id: number) => request<AdminUserDetail>(`/api/admin/users/${id}`),

  /** 停用 / 启用。停用会连带把该账号的所有会话删掉（立刻踢下线） */
  setUserActive: (id: number, active: boolean) =>
    request<{ ok: true; active: boolean }>(`/api/admin/users/${id}/active`, {
      method: 'POST',
      body: { active },
    }),

  resetUserPassword: (id: number, password: string) =>
    request<{ ok: true }>(`/api/admin/users/${id}/password`, { method: 'POST', body: { password } }),

  /**
   * 设置 / 撤销**班级管理员**。
   *
   * ⚠️ 只有管理员能调 —— 班管不能任命别的班管（后端 requireAdmin 挡着，403）。
   * 升为班管要求这位同学**已经选好班级**（否则 400，因为「本班」是他全部权限的边界）。
   */
  setUserRole: (id: number, role: 'student' | 'classadmin') =>
    request<{ ok: true; role: string }>(`/api/admin/users/${id}/role`, {
      method: 'POST',
      body: { role },
    }),

  /**
   * 彻底删除账号。**不可逆。**
   *
   * ⚠️ 必须 POST 不能 DELETE：要带 confirm 做二次确认，而后端 app.cjs 的
   *    HAS_BODY 只含 POST/PATCH/PUT，DELETE 的请求体读不进来（confirm 会
   *    静默变成 undefined，确认形同虚设）。
   */
  removeUser: (id: number, confirm: string) =>
    request<{ ok: true }>(`/api/admin/users/${id}/delete`, { method: 'POST', body: { confirm } }),

  /**
   * 清空某个学生的课表：课程、打卡、课表导入记录一并清掉，**积分和账号都保留**。
   *
   * `confirm` 要等于目标的登录名（和 removeUser 同一档确认）。
   * 后端会挡下演示账号与管理员账号（403）。
   * ⚠️ 只清服务器上的数据 —— 开着「仅本机存储」的学生在人家手机上，这里清不到。
   */
  resetUserCourses: (id: number, confirm: string) =>
    request<{ ok: true; deleted: ResetCounts }>(`/api/admin/users/${id}/courses/reset`, {
      method: 'POST',
      body: { confirm },
    }),

  /**
   * 清空**全体学生**的课表。`confirm` 要**原样**等于 `RESET_ALL_PHRASE`
   * —— 字符串与后端 api/admin.cjs 里的常量必须一字不差（那边才是真正生效的那道）。
   * 管理员与演示账号不在范围内。
   */
  resetAllCourses: (confirm: string) =>
    request<{ ok: true; users: number; deleted: ResetCounts; total: number }>(
      '/api/admin/courses/reset-all',
      { method: 'POST', body: { confirm } },
    ),

  deeds: (query: ListQuery = {}) => request<Paged<AdminDeed>>(`/api/admin/deeds${qs(query)}`),

  /** 审核。status 只接受 已通过 / 未通过 —— 「待审核」不在白名单里（那是后门） */
  reviewDeed: (id: string, status: '已通过' | '未通过') =>
    request<AdminDeed>(`/api/admin/deeds/${id}/review`, { method: 'POST', body: { status } }),

  courses: (query: ListQuery = {}) => request<Paged<AdminCourse>>(`/api/admin/courses${qs(query)}`),
  removeCourse: (id: string) => request<{ ok: true }>(`/api/admin/courses/${id}`, { method: 'DELETE' }),

  photos: (query: ListQuery = {}) => request<Paged<AdminPhoto>>(`/api/admin/photos${qs(query)}`),
  /** 单张照片，**含 dataUrl**。列表不带图，管理员点「查看」才拉这一张 */
  photo: (id: string) => request<AdminPhoto & { dataUrl: string; keywords: string[] }>(`/api/admin/photos/${id}`),
  removePhoto: (id: string) => request<{ ok: true }>(`/api/admin/photos/${id}`, { method: 'DELETE' }),

  importTasks: (query: ListQuery = {}) =>
    request<Paged<AdminImportTask>>(`/api/admin/import-tasks${qs(query)}`),
  removeImportTask: (id: string) =>
    request<{ ok: true }>(`/api/admin/import-tasks/${id}`, { method: 'DELETE' }),

  /* ── 班级 ── */

  /** 班级列表（含每班人数与班管数）。几十个量级，后端一次给全，不分页 */
  classes: () => request<Paged<AdminClass>>('/api/admin/classes'),

  classCreate: (b: {
    gradeNo: number
    classNo: number
    college: string
    major?: string
    sortOrder?: number
  }) => request<{ ok: true; id: string }>('/api/admin/classes', { method: 'POST', body: b }),

  /** 只传要改的字段（PATCH 语义）。改学院/专业会连带同步班里同学的快照 */
  classPatch: (
    id: string,
    patch: Partial<{
      gradeNo: number
      classNo: number
      college: string
      major: string
      sortOrder: number
    }>,
  ) => request<{ ok: true }>(`/api/admin/classes/${id}`, { method: 'PATCH', body: patch }),

  /**
   * 删一个班。**不删学生** —— 班里的人变回「未选班级」；
   * 班管会被自动降回学生（否则留下一个不属于任何班的班管）。
   */
  classRemove: (id: string) =>
    request<{ ok: true; demoted: number }>(`/api/admin/classes/${id}`, { method: 'DELETE' }),

  routes: () => request<Paged<AdminRoute>>('/api/admin/routes'),

  /**
   * 改路线模板的**基础字段**。点位只读 —— 传 checkpoints 会被后端明确无视。
   * ⚠️ 改了 title 之后，老照片/老善举里的路线名快照不会跟着变，这是设计如此。
   */
  patchRoute: (
    id: string,
    patch: Partial<Pick<AdminRoute, 'title' | 'desc' | 'origin' | 'destination' | 'distanceKm' | 'sortOrder'>>,
  ) => request<AdminRoute>(`/api/admin/routes/${id}`, { method: 'PATCH', body: patch }),

  /* ── 站内信 ── */

  /** 已发送的列表。返回的是**聚合后的一次发送**，见 AdminMessage */
  messages: (query: ListQuery = {}) => request<Paged<AdminMessage>>(`/api/admin/messages${qs(query)}`),

  /**
   * 发一条站内信。
   *
   * `to: 'all'` 发给所有启用中的账号；`to: 'users'` 只发 userIds 里那几个。
   * `to: 'all-new'` 的**收件人和 'all' 完全一样**，只是多打一个标记 ——
   * 今后注册的人会在注册那一刻收到这一条（只补近 60 天内的，见后端 auth.cjs 的 register）。
   * `to: 'class'` 只发给一个班**启用中**的学生；管理员要带 classId，
   * 班管不带 —— 后端把收件班级写死成他自己的那个班。
   *
   * 后端是**写扩散**：一次发送在每个收件人那里各留一行（见后端 admin.cjs 的 messageSend）。
   */
  sendMessage: (b: {
    title: string
    body: string
    to: 'all' | 'all-new' | 'users' | 'class'
    userIds?: number[]
    classId?: string
  }) =>
    request<{ ok: true; batchId: string; recipients: number }>('/api/admin/messages', {
      method: 'POST',
      body: b,
    }),

  /** 撤回一整批 —— 所有收件人那边的这条消息一起消失。**不可逆** */
  removeMessage: (batchId: string) =>
    request<{ ok: true; n: number }>(`/api/admin/messages/${batchId}`, { method: 'DELETE' }),

  /** 寝室长看板：所有寝室 + 本周值日统计（不含照片） */
  dormList: () => request<{ items: AdminDorm[] }>('/api/admin/dorms'),
}
