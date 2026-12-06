/* 数据模型定义 —— 与《项目需求文档》6.3 节一致 */

/**
 * 课程类别的完整取值。类型从数组派生，于是前端这边只有一个真相源
 * （「添加课程」和「编辑课程」两个表单共用它，不再各写一份字面量）。
 *
 * ⚠️ 必须与后端 `src/api/courses.cjs` 的 `CATEGORIES` 一字不差 —— 那边是
 *    `pick()` 的白名单，多一个「前端能选、后端不认」的值，用户点保存就吃 400。
 */
export const CATEGORIES = ['理论', '案例', '实践', '微党课', '专业课'] as const
export type Category = (typeof CATEGORIES)[number]

/**
 * 课程色块配色。**与后端 `api/courses.cjs` 的 `COURSE_COLORS` 一字不差** ——
 * 那边是 `pick()` 的白名单，多一个前端能选、后端不认的值，保存就吃 400。
 *
 * 四组颜色直接取自官网介绍页的手机课表示意图：
 *   蓝 #3d7dff→#2f5fd0 · 绿 #4fb58a→#2f8a66
 *   紫 #8b6cff→#6a4bd6 · 橙 #d08a4a→#a8682f
 */
export const COURSE_COLORS = ['blue', 'green', 'purple', 'orange'] as const
export type CourseColor = (typeof COURSE_COLORS)[number]

export type WeekType = 'all' | 'odd' | 'even'

/**
 * 一段连续的周次，闭区间 `[起, 止]`。
 *
 * 一门课的周次是**若干段**（`WeekRange[]`），不是一对起止周 ——
 * 教务课表里 `1-8,10(周)` 这种写法很常见（第 9 周不上）。
 * 工具函数都在 `utils/weeks.ts`，与后端 `src/schedule.cjs` 镜像。
 */
export type WeekRange = [number, number]

/** 课程时间：一次性活动 或 每周重复（导入的课均为周期性） */
export type Schedule =
  | { kind: 'once'; startAt: string; endAt: string }
  | {
      kind: 'weekly'
      weekday: number // 1~7
      startPeriod: number
      endPeriod: number
      /**
       * ⚠️ 线上接口**还带着** `startWeek` / `endWeek`（= 本字段的外框），
       * 那是给标签页里可能还跑着的旧 bundle 留的。这里刻意不声明它们 ——
       * 前端新代码一律以 `weekRanges` 为准，声明了反而会有人顺手去读。
       */
      weekRanges: WeekRange[]
      weekType: WeekType
    }

export interface Course {
  id: string
  title: string
  teacher: string
  place: string
  category: Category
  /**
   * 课表色块配色。`undefined` / `null` = 还没手选，按课程名自动分配
   * （见 utils/courseColor.ts）。导入的课、升级前的老数据都走自动那一路，
   * 不需要回填数据库。
   */
  color?: CourseColor | null
  /**
   * 本学期停课（「本学期不再上」）。课程数据保留、课表里灰色显示，
   * 不参与课前提醒、不能打卡；详情页可一键恢复。
   */
  suspended?: boolean
  source: 'manual' | 'imported'
  schedule: Schedule
  note?: string
  /** 已完成 / 已签到。**只服务一次性课程**（库里对 weekly 恒为 NULL） */
  done?: boolean
  /**
   * 手工「确认上完」的日期列表，'YYYY-MM-DD'。按 (课程, 那一天) 记账，
   * 明天/下周这门课自动回到未完成。只有 weekly 有内容，once 恒为 []。
   */
  checkedDates?: string[]
  /** 该课程是否已关联一条实践路线 */
  routeId?: string
}

/* ── 路线 ── */
export interface Quiz {
  question: string
  options: string[]
  answerIndex: number
}

export interface Checkpoint {
  id: string
  name: string
  order: number
  /** 示意地图上的相对坐标 0~1 */
  x: number
  y: number
  quiz: Quiz
  checkedIn: boolean
  checkedAt?: string
  /**
   * 真实经纬度，坐标系固定 WGS-84（国际标准真值）。
   * 唤起地图 App 前由 utils/geo.ts 按厂商换算成 GCJ-02 / BD-09。
   * 服务端没采到坐标时**整个字段不出现** —— UI 应据此隐藏导航入口，而不是渲染一个禁用的按钮。
   */
  lat?: number
  lng?: number
  /** osm = 开放数据查证；estimated = 按地名推定，待校准；manual = 现场校准过 */
  coordSource?: 'osm' | 'estimated' | 'manual'
  /** 给用户看的一句话，说清这个坐标是怎么来的 */
  coordNote?: string
}

export interface Route {
  id: string
  title: string
  desc: string
  origin: string
  destination: string
  distanceKm: number
  isTemplate: boolean
  checkpoints: Checkpoint[]
}

/* ── 图片 ── */
export interface Photo {
  id: string
  dataUrl: string
  caption: string
  keywords: string[]
  routeId?: string
  routeTitle?: string
  checkpointId?: string
  takenAt: string
  placeName: string
  watermarked: boolean
}

/* ── 好人好事 ── */
export type DeedType = '助人为乐' | '拾金不昧' | '志愿服务' | '廉洁自律' | '其他'
export type DeedStatus = '待审核' | '已通过' | '未通过'

export interface Deed {
  id: string
  date: string
  place: string
  type: DeedType
  description: string
  relatedCourseId?: string
  relatedCourseTitle?: string
  relatedRouteId?: string
  relatedRouteTitle?: string
  witness?: string
  photoId?: string
  points: number
  status: DeedStatus
}

/* ── 用户 ── */
export type Level = '清风新芽' | '廉洁青苗' | '清廉先锋'

export interface PointLog {
  at: string
  source: string
  value: number
}

/* ── 课表导入 ── */
export type ImportStatus = '待识别' | '识别中' | '待确认' | '已导入' | '失败'

/**
 * 待确认条目，确认后才转为 Course。
 *
 * ⚠️ 这个对象**本身就是请求体** —— `useCourseStore` 把用户核对的条目原样 POST 给
 *    `/api/import-tasks`，中间没有 DTO 映射层。改字段名等于改接口契约。
 */
export interface ImportedCourse {
  tempId: string
  title: string
  teacher: string
  place: string
  weekday: number
  startPeriod: number
  endPeriod: number
  weekRanges: WeekRange[]
  weekType: WeekType
  /** 0~1，低置信度在预览页高亮 */
  confidence: number
  selected: boolean
  /** 与之冲突的已有课程 id */
  conflictWith?: string
}

export interface ImportTask {
  id: string
  createdAt: string
  imageName: string
  status: ImportStatus
  items: ImportedCourse[]
}

/* ── 站内信 ── */

/**
 * 消息种类：
 *   · `notice` —— 管理员在后台写的通知
 *   · `update` —— 发版脚本自动广播的版本更新（正文就是「更新说明」那几条）
 */
export type MessageKind = 'notice' | 'update'

/**
 * 一条站内信。
 *
 * ⚠️ 这是**服务器产生**的数据，不参与「仅本机」分流 —— 见 src/api/index.ts 的 messageApi。
 *
 * ⚠️ `id` 是 number（后端 messages.id 是自增 BIGINT，serialize 已经转过来了），
 *    别拿它套 Course.id 那套 `'c-abcdef1234'` 的字符串习惯。
 */
export interface Message {
  id: number
  kind: MessageKind
  title: string
  body: string
  createdAt: string
  /** null = 未读。**这是唯一的判据**，没有单独的 isRead 布尔 */
  readAt: string | null
}

/* ── 寝室值日 ── */

export type DormRole = 'owner' | 'member'

export interface DormMember {
  userId: number
  name: string
  role: DormRole
  joinedAt: string
}

export interface DutySchedule {
  id: string
  /** 1=周一 … 7=周日 */
  weekday: number
  userId: number
}

export type DutyStatus = 'pending' | 'approved' | 'rejected'

export interface DutyCheck {
  id: string
  userId: number
  /** 'YYYY-MM-DD' */
  date: string
  status: DutyStatus
  /** 审核合格时的 1~5 星；待审核 / 不合格为 null */
  star: number | null
  /** 不合格评语 */
  comment: string | null
  reviewedBy: number | null
  reviewedAt: string | null
  /** 补签 */
  makeup: boolean
  /** 有没有照片。照片本体单独拉，避免列表带上几十 MB 的 base64 */
  hasPhotos: boolean
  createdAt: string
}

export type SwapKind = 'cover' | 'swap'
export type SwapStatus = 'pending' | 'accepted' | 'declined' | 'cancelled'

export interface DutySwap {
  id: string
  fromUser: number
  toUser: number
  fromDate: string
  toDate: string | null
  kind: SwapKind
  status: SwapStatus
  createdAt: string
  respondedAt: string | null
}

export interface DutyRankRow {
  userId: number
  stars: number
  approved: number
}

export interface DormMessage {
  id: string
  userId: number
  name: string
  kind: 'text' | 'photo'
  body: string
  createdAt: string
}

export interface Dorm {
  id: string
  name: string
  inviteCode: string
  ownerId: number
  myRole: DormRole
  /** 今天 'YYYY-MM-DD' */
  today: string
  /** 今天值日的 userId 列表（已算上换值日） */
  todayDuty: number[]
  members: DormMember[]
  schedules: DutySchedule[]
  /** 本周（周一~周日）的值日记录 */
  checks: DutyCheck[]
  /** 入队中的换值日申请（pending / accepted） */
  swaps: DutySwap[]
  /** 本寝室星数排行 */
  rank: DutyRankRow[]
}
