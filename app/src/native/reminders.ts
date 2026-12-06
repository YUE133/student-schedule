/**
 * 课程提醒插件 `NativeReminders` 的 JS 面。
 *
 * 原生实现见 `android/app/src/main/java/com/wanwei/student/schedule/NativeRemindersPlugin.java`，
 * 在 `MainActivity.onCreate` 里注册（**必须在 `super.onCreate()` 之前**，那里有说明）。
 *
 * ⚠️ **先 `remindersAvailable()` 再调用**，不要拿 try/catch 当闸门。网页版里根本没有
 *    这个类，`registerPlugin` 会返回一个 WebPlugin 的占位实现：调它的方法不抛异常，
 *    只 console.warn 并 reject 一个 "not implemented on web"。那样「网页版」这条
 *    完全正常的路径会变成一堆莫名其妙的失败。
 *
 * 这一层刻意**不认识 `Course` / `Reminder`** —— 它只认下面这个线上格式。课表怎么换算成
 * 时刻是 `utils/reminders.ts` 的事，原生侧和这里都不需要跟着一起变。
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

/** 一条待排的提醒。`at` 是绝对时刻（epoch ms） */
export interface ReminderItem {
  at: number
  title: string
  body: string
}

export interface ReminderPermission {
  /** 通知总开关（Android 13+ 是运行时权限 POST_NOTIFICATIONS，13 以下系统里默认开） */
  notifications: boolean
  /**
   * 能不能排精确闹钟。Android 12 上由系统设置里的「闹钟和提醒」控制；
   * 本项目同时声明了 `USE_EXACT_ALARM`（13+ 安装即授予）和
   * `SCHEDULE_EXACT_ALARM`（12 默认授予），所以正常路径上一直是 true。
   */
  exact: boolean
}

/** 启动自检用：比 ReminderPermission 多一项电池优化状态 */
export interface SystemStatus {
  notifications: boolean
  exact: boolean
  /** true = 仍在电池优化限制里（闹钟可能被系统清掉），需要引导用户去关 */
  batteryOptimized: boolean
}

interface NativeRemindersPlugin {
  /** 用这一批**整体替换**已排的全部提醒：先取消旧的，再按 items 逐条重排 */
  sync(args: { items: ReminderItem[] }): Promise<void>
  cancelAll(): Promise<void>
  getPermission(): Promise<ReminderPermission>
  requestNotificationPermission(): Promise<{ granted: boolean }>
  /** 直达本应用的通知设置页（权限被拒后引导用户去开） */
  openNotificationSettings(): Promise<void>
  /** 本应用的系统详情页 —— vivo/OriginOS 的「自启动」「后台运行」在那儿 */
  openAppSettings(): Promise<void>
  /** 启动自检：通知 / 精确闹钟 / 电池优化 */
  getSystemStatus(): Promise<SystemStatus>
  /** 弹系统对话框请求「忽略电池优化」 */
  requestIgnoreBatteryOptimizations(): Promise<void>
  /** 排一条 10 秒后的提醒，让用户当场看到效果 */
  notifyTest(): Promise<void>
}

export const reminders = registerPlugin<NativeRemindersPlugin>('NativeReminders')

/** 插件在不在。网页版（线上那份、`npm run dev`）永远是 false */
export function remindersAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeReminders')
}
