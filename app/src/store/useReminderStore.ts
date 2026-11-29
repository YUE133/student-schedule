import { create } from 'zustand'
import { reminders, remindersAvailable } from '@/native/reminders'
import { buildReminders, nextReminder, type Reminder } from '@/utils/reminders'
import { useCourseStore } from './useCourseStore'

/**
 * 课程提醒的开关、提前量，以及「什么时候把提醒重新排一遍」。
 *
 * 三条设计上的取舍：
 *
 * 1. **`sync()` 是唯一的出口。** 任何改动（开关、提前量、课表）最后都汇到它，
 *    它负责「先算出这批提醒 → 整体替换掉原生侧已排的」。没有第二处调原生 `sync`，
 *    也就不会出现「改了课表但只排了一半」。
 *
 * 2. **排提醒的窗口是滚动重排的**，不是一次性排满整学期：每次进 App、每次课表变动，
 *    就把「从现在起 14 天」重排一遍。所以这个窗口只需要盖住「一段时间没打开 App」，
 *    不需要盖住整学期。见 `utils/reminders.ts` 的 `HORIZON_DAYS`。
 *
 * 3. **默认开**（用户定的），但通知权限**只在注册完账号那一刻自动要一次**
 *    （`pages/LoginPage.tsx` 那行 `enterApp(true)`）。登录、恢复会话都不主动弹系统框。
 *    之后用户想用这个功能，到设置页把开关打开时再要一次；已经被拒过的，就在那张卡里
 *    留一条「去开启」，不再反复弹框。
 */

export type ReminderPermission = 'granted' | 'denied' | 'unknown'

const STORAGE_KEY = 'qf-reminders'

/** 提前量档位（分钟）。用户要的是「自定义」，但这几档够用且手机上一点就换 */
export const LEAD_OPTIONS = [5, 10, 15, 20, 30, 45, 60]

export const DEFAULT_LEAD = 20

interface Prefs {
  on: boolean
  lead: number
  /** 通知权限问过没有。只问一次 —— 反复弹系统框比没有提醒更烦人 */
  asked: boolean
}

const DEFAULT_PREFS: Prefs = { on: true, lead: DEFAULT_LEAD, asked: false }

/** localStorage 在隐私模式下会抛异常，读写一律包一层（照 useGlassStore.ts 的惯例） */
function read(): Prefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    const v = JSON.parse(raw) as Partial<Prefs>
    return {
      on: typeof v.on === 'boolean' ? v.on : DEFAULT_PREFS.on,
      lead: LEAD_OPTIONS.includes(v.lead as number) ? (v.lead as number) : DEFAULT_PREFS.lead,
      asked: v.asked === true,
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function write(p: Prefs): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p))
  } catch {
    /* 存不了就算了，退化成「下次冷启动回到默认」 */
  }
}

const initial = read()

interface ReminderState {
  on: boolean
  lead: number
  asked: boolean
  permission: ReminderPermission
  /** 下一次提醒。设置页那行预览用；关闭或排不出时是 null */
  next: Reminder | null

  setOn: (on: boolean) => void
  setLead: (lead: number) => void
  /** 重算 + 整体替换原生侧排的提醒 */
  sync: () => Promise<void>
  /** 取消全部。退出登录 / 清空数据时用 */
  cancelAll: () => Promise<void>
  refreshPermission: () => Promise<void>
  /** 立刻向系统申请一次通知权限。用户在设置里打开开关时用 —— 那一刻主动权在他手上 */
  askPermission: () => Promise<void>
  /** 没问过才申请。注册完账号后自动要的那一次用它 */
  askPermissionOnce: () => Promise<void>
  openNotificationSettings: () => Promise<void>
  openAppSettings: () => Promise<void>
  notifyTest: () => Promise<void>
}

export const useReminderStore = create<ReminderState>()((set, get) => ({
  on: initial.on,
  lead: initial.lead,
  asked: initial.asked,
  permission: 'unknown',
  next: null,

  setOn: (on) => {
    write({ on, lead: get().lead, asked: get().asked })
    set({ on })
    void get().sync()
    // 「打开提醒」这个动作本身就是用户在用行动说「我要用这个功能」——
    // 此刻要权限是全场最自然的一次，比在启动时堵他一下好得多。关掉时不碰权限。
    if (on) void get().askPermission()
  },

  setLead: (lead) => {
    write({ on: get().on, lead, asked: get().asked })
    set({ lead })
    void get().sync()
  },

  sync: async () => {
    const { on, lead } = get()
    const courses = useCourseStore.getState().courses

    // ⚠️ `next` 和插件可用性无关 —— 网页版也要能算出来。`npm run dev` 里靠它
    //    核对整套换算是正确的，真机上它才是设置页那行预览。
    set({ next: on ? nextReminder(courses, lead) : null })

    if (!remindersAvailable()) return
    try {
      if (!on) {
        await reminders.cancelAll()
        return
      }
      await reminders.sync({ items: buildReminders(courses, lead) })
    } catch {
      // 排不上不是用户此刻要处理的事（多半是权限没了），下次进 App 会再试一遍。
      // 别为它弹一句错 —— 用户在设置页能看到权限状态。
    }
  },

  cancelAll: async () => {
    set({ next: null })
    if (!remindersAvailable()) return
    try {
      await reminders.cancelAll()
    } catch {
      /* 同上 */
    }
  },

  refreshPermission: async () => {
    if (!remindersAvailable()) return
    try {
      const p = await reminders.getPermission()
      set({ permission: p.notifications ? 'granted' : 'denied' })
    } catch {
      /* 查不到就保持原样，别把一次探查失败摆到界面上 */
    }
  },

  askPermission: async () => {
    if (!remindersAvailable()) return

    // 先读真实状态 —— 用户可能已经在系统设置里放行了，那就别再弹一次框
    try {
      const p = await reminders.getPermission()
      set({ permission: p.notifications ? 'granted' : 'denied' })
      if (p.notifications) return
    } catch {
      /* 查不到也照样往下走，大不了多问一次 */
    }

    try {
      const r = await reminders.requestNotificationPermission()
      set({ permission: r.granted ? 'granted' : 'denied' })
    } catch {
      await get().refreshPermission()
    }
  },

  askPermissionOnce: async () => {
    if (!remindersAvailable()) return

    // 问过就只复查状态，不再弹系统框
    if (get().asked) {
      await get().refreshPermission()
      return
    }

    // ⚠️ 先落标记、再弹框。系统框要等用户点，中间可能过很久；标记后置的话，
    //    这期间任何一次重新进入都会再弹一个框出来。
    write({ on: get().on, lead: get().lead, asked: true })
    set({ asked: true })

    await get().askPermission()
  },

  openNotificationSettings: async () => {
    if (!remindersAvailable()) return
    try {
      await reminders.openNotificationSettings()
    } catch {
      /* 打不开就算了，用户自己能到系统设置里找 */
    }
  },

  openAppSettings: async () => {
    if (!remindersAvailable()) return
    try {
      await reminders.openAppSettings()
    } catch {
      /* 同上 */
    }
  },

  notifyTest: async () => {
    if (!remindersAvailable()) return
    try {
      await reminders.notifyTest()
    } catch {
      /* 同上 */
    }
  },
}))

/*
 * 课表一变就重排。
 *
 * ⚠️ 挂在**模块级的一个订阅**上，而不是在 `useCourseStore` 的每个动作里各写一句。
 *    那边有七个会改 courses 的动作（addCourse / updateCourse / removeCourse /
 *    commitImport / checkIn / cancelCheckIn / toggleDone），逐个去加一定会漏，
 *    而漏掉的那个就变成「改完课表提醒还是旧的」这种查起来很烦的 bug。
 *
 * 防抖 500ms：导入一次课表会连着改好几回，没必要每改一门就整体重排一次原生闹钟。
 * 顺带，登录时 courses 从 `[]` 变成拉回来的列表、退出登录时变回 `[]`，
 * 也都被这一个订阅盖住了。
 */
let timer: number | undefined

function scheduleSync(): void {
  window.clearTimeout(timer)
  timer = window.setTimeout(() => void useReminderStore.getState().sync(), 500)
}

useCourseStore.subscribe((s, prev) => {
  if (s.courses !== prev.courses) scheduleSync()
})
