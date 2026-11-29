import { create } from 'zustand'

/**
 * 课表页的视图状态：看哪一周、哪一天、用哪种视图。
 *
 * ⚠️ 为什么不能留在 `CoursesPage` 的 `useState` 里：
 *    从日历 / 卡片里点进「课程详情」时，`CoursesPage` 会被卸载；按返回再挂载
 *    时组件状态全没了，于是**不管从哪个视图进去，回来都变成默认的课表视图**，
 *    用户刚翻到的周次也一起被重置。
 *
 *    这些状态和「页面是否挂载」无关，属于这次使用过程中的浏览位置，所以放进
 *    全局 store。只在内存里，不落 localStorage —— 刷新 / 重启应用回到默认视图
 *    是合理的，跨路由返回则必须保持原样。
 */

export type CoursesViewMode = 'board' | 'list' | 'card' | 'calendar'

interface CoursesViewState {
  mode: CoursesViewMode
  /** 正在看的周次；null = 还没手动翻过，跟随当前周（跨周时不会停在上一周） */
  week: number | null
  /** 单日 / 卡片视图选中的星期几（1–7）；null = 还没手动选过，由页面推断 */
  day: number | null
  setMode: (mode: CoursesViewMode) => void
  setWeek: (week: number) => void
  /** 传 null 表示「回到自动推断」；DayStrip 只会传 1–7 */
  setDay: (day: number | null) => void
}

export const useCoursesViewStore = create<CoursesViewState>()((set) => ({
  mode: 'board',
  week: null,
  day: null,

  setMode: (mode) => set({ mode }),

  setWeek: (week) => set({ week }),

  setDay: (day) => set({ day }),
}))
