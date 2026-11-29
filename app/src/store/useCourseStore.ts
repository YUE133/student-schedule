import { create } from 'zustand'
import { courseApi, importApi, type CommitResult } from '@/api'
import type { Course, ImportStatus, ImportTask, ImportedCourse } from '@/types'
import { findConflict, timingFilled } from '@/utils/conflict'
import { guarded } from './guard'
import { useUserStore } from './useUserStore'

/** 本地草稿用的短 id（导入任务在提交前不落库，所以还得前端生成） */
export const uid = () => Math.random().toString(36).slice(2, 10)

interface CourseState {
  courses: Course[]
  importTasks: ImportTask[]
  loading: boolean

  load: () => Promise<void>
  clear: () => void
  /** 重置课表：清空课程、打卡与导入记录（积分保留）。返回是否真的清成功了 */
  resetCourses: () => Promise<boolean>

  addCourse: (c: Omit<Course, 'id'>) => Promise<Course | null>
  /** 返回是否真的改成功了（失败时编辑页不要跳走，提示条已经说明原因了） */
  updateCourse: (id: string, patch: Partial<Course>) => Promise<boolean>
  /** 返回是否真的删掉了（失败时页面不要跳走） */
  removeCourse: (id: string) => Promise<boolean>
  saveNote: (id: string, note: string) => Promise<void>
  toggleDone: (id: string) => Promise<void>
  /**
   * 「确认上完」这一次课（date 是 'YYYY-MM-DD' 的课次日期）。
   * 返回这次到底成没成 —— 卡片模式靠它决定那张卡「飞出去」还是「弹回来」。
   */
  checkIn: (id: string, date: string) => Promise<boolean>
  /** 取消这一次打卡。返回值同上 */
  cancelCheckIn: (id: string, date: string) => Promise<boolean>

  /* ── 课表导入 ──
     识别阶段的任务只是**本地草稿**：用户随时可能放弃，没必要在服务端留下
     一堆半截任务。一直到 commitImport 才 POST 建任务并立即提交。 */
  createImportTask: (imageName: string) => string
  setImportItems: (id: string, items: ImportedCourse[]) => void
  patchImportItem: (taskId: string, tempId: string, patch: Partial<ImportedCourse>) => void
  /** 提交导入：建任务 + 转成真课程，返回导入结果（含被跳过的冲突条目） */
  commitImport: (taskId: string) => Promise<CommitResult | null>
  dropImportTask: (id: string) => void
}

export const useCourseStore = create<CourseState>()((set, get) => ({
  courses: [],
  importTasks: [],
  loading: false,

  load: async () => {
    set({ loading: true })
    await guarded(async () => set({ courses: await courseApi.list() }))
    set({ loading: false })
  },

  clear: () => set({ courses: [], importTasks: [], loading: false }),

  /**
   * 重置课表 —— 课程、打卡、导入记录一并清掉，**积分保留**。
   *
   * ⚠️ **不能复用上面的 clear()**：那个只清内存，课程还在服务器/本机库里，
   *    刷新一下课表就全回来了（退出登录时才该用它）。
   *    正确顺序是**先落库**（courseApi.reset），成功之后才清内存。
   * ⚠️ 不调 useUserStore.refresh()：积分一行没动，没有要拉回来的东西
   *    （对比 saveNote / toggleDone —— 那两处会加分，所以必须 refresh）。
   * ⚠️ 提醒 store 订阅了 courses，清空后会自动防抖重排闹钟，这里不用管。
   */
  resetCourses: async () =>
    (await guarded(async () => {
      await courseApi.reset()
      set({ courses: [], importTasks: [] })
      return true
    })) ?? false,

  addCourse: async (c) =>
    (await guarded(async () => {
      const created = await courseApi.create(c)
      set((s) => ({ courses: [created, ...s.courses] }))
      return created
    })) ?? null,

  updateCourse: async (id, patch) =>
    (await guarded(async () => {
      const next = await courseApi.patch(id, patch)
      set((s) => ({ courses: s.courses.map((c) => (c.id === id ? next : c)) }))
      return true
    })) ?? false,

  removeCourse: async (id) =>
    (await guarded(async () => {
      await courseApi.remove(id)
      set((s) => ({ courses: s.courses.filter((c) => c.id !== id) }))
      return true
    })) ?? false,

  saveNote: (id, note) =>
    guarded(async () => {
      const next = await courseApi.patch(id, { note })
      set((s) => ({ courses: s.courses.map((c) => (c.id === id ? next : c)) }))
      // 笔记和积分的加减都在服务端那一次 PATCH 里做完了，这里只是把新的分拉回来
      await useUserStore.getState().refresh()
    }),

  toggleDone: (id) =>
    guarded(async () => {
      const cur = get().courses.find((c) => c.id === id)
      if (!cur) return
      const next = await courseApi.patch(id, { done: !cur.done })
      set((s) => ({ courses: s.courses.map((c) => (c.id === id ? next : c)) }))
      await useUserStore.getState().refresh()
    }),

  // 打卡**不发积分**，所以刻意不调 useUserStore.refresh() —— 没有要拉回来的东西。
  // 用返回的整个 Course 覆盖本地（checkedDates 就在里面）。
  // 失败由 guarded 弹 toast、不抛异常，页面**不要**自己乐观翻转状态。
  //
  // ⚠️ 返回的布尔值 = 「这次成没成」。`guarded` 成功时原样透传回调的返回值，
  //    失败时给 undefined，所以 `?? false` 就是成败。卡片模式（CourseDeck）
  //    拿它决定卡片是飞出还是弹回 —— 这里报错了却当成成功，用户会以为打上了卡，
  //    而服务端什么都没有。
  checkIn: async (id, date) =>
    (await guarded(async () => {
      const next = await courseApi.checkIn(id, date)
      set((s) => ({ courses: s.courses.map((c) => (c.id === id ? next : c)) }))
      return true
    })) ?? false,

  cancelCheckIn: async (id, date) =>
    (await guarded(async () => {
      const next = await courseApi.cancelCheckIn(id, date)
      set((s) => ({ courses: s.courses.map((c) => (c.id === id ? next : c)) }))
      return true
    })) ?? false,

  createImportTask: (imageName) => {
    const task: ImportTask = {
      id: 'it-' + uid(),
      createdAt: new Date().toISOString(),
      imageName,
      status: '识别中',
      items: [],
    }
    set((s) => ({ importTasks: [task, ...s.importTasks] }))
    return task.id
  },

  setImportItems: (id, items) => {
    const courses = get().courses
    const marked = items.map((it) => {
      const hit = findConflict(courses, it)
      // 时间冲突的**默认不勾选**：默认就是「这门不上，跳过」。
      // 到底上不上交给用户判断（辅修/重修/同名不同班都可能是有意撞的），
      // 用户想上就去核对页亲手勾上 —— 勾选本身即「我知道撞了，照上」
      return hit ? { ...it, conflictWith: hit.id, selected: false } : it
    })
    set((s) => ({
      importTasks: s.importTasks.map((t) =>
        t.id === id ? { ...t, items: marked, status: '待确认' as ImportStatus } : t,
      ),
    }))
  },

  patchImportItem: (taskId, tempId, patch) =>
    set((s) => ({
      importTasks: s.importTasks.map((t) =>
        t.id === taskId
          ? { ...t, items: t.items.map((it) => (it.tempId === tempId ? { ...it, ...patch } : it)) }
          : t,
      ),
    })),

  commitImport: async (taskId) =>
    (await guarded(async () => {
      const task = get().importTasks.find((t) => t.id === taskId)
      if (!task) return null
      const picked = task.items.filter((it) => it.selected)
      if (!picked.length) return null

      // 还有没填完时间的就整个不发。核对页那道闸已经挡住用户了，这一道防的是以后
      // 有人从别处调它 —— 后端 `imports.cjs` 对星期/节次是整批硬校验，一条不合规
      // 整个请求 400，那种错给用户看没有任何意义
      if (picked.some((it) => !timingFilled(it))) return null

      const created = await importApi.create({
        imageName: task.imageName,
        status: '待确认',
        items: picked,
      })
      // 勾选了的冲突条目 = 用户已经确认「照上」，点名放行；没勾的压根不会发上来
      const forceTempIds = picked.filter((it) => it.conflictWith).map((it) => it.tempId)
      const result = await importApi.commit(created.id, forceTempIds)

      set((s) => ({
        courses: [...result.courses, ...s.courses],
        importTasks: s.importTasks.map((t) =>
          t.id === taskId ? { ...t, status: '已导入' as ImportStatus } : t,
        ),
      }))
      return result
    })) ?? null,

  dropImportTask: (id) =>
    set((s) => ({ importTasks: s.importTasks.filter((t) => t.id !== id) })),
}))
