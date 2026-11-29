/**
 * 「后台常驻」插件 `NativeKeepAlive` 的 JS 面。
 *
 * 原生实现见 `android/app/src/main/java/com/wanwei/student/schedule/NativeKeepAlivePlugin.java`
 * 与 `KeepAliveService.java`。
 *
 * 这个功能**只在安卓客户端里有**。网页版既没有前台服务这个概念，也不存在
 * 「被系统清掉」的问题，所以 `keepAliveAvailable()` 永远是 false，调用方据此
 * 整块不渲染（不要拿 try/catch 当闸门，理由同 `native/reminders.ts` 开头那段）。
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

export interface KeepAliveState {
  /** 用户开关的状态（存在 SharedPreferences 里，卸载前一直有效） */
  enabled: boolean
  /** 前台服务此刻是否真的活着。开关开着但 App 被系统清理过时会是 false */
  running: boolean
  /** 系统有没有把本应用从「电池优化」里放出来。没放出来时，厂商清理更容易得手 */
  ignoringBattery: boolean
}

interface NativeKeepAlivePlugin {
  getState(): Promise<KeepAliveState>
  setEnabled(args: { enabled: boolean }): Promise<KeepAliveState>
  /**
   * 拉起系统对话框，让用户允许本应用忽略电池优化。
   * 返回时会重新读一次状态，但用户可能还没点 —— 页面回到前台后再查一遍更稳。
   */
  requestIgnoreBattery(): Promise<KeepAliveState>
  /**
   * 把会话凭据交给后台常驻服务，它才能在 App 被清掉后继续拉站内信。
   * `token` 传空串 = 退出登录，服务会停止轮询并撤掉新消息通知。
   */
  syncSession(args: { token: string; apiBase: string }): Promise<void>
  /** 汇报前后台。前台时不弹新消息通知，切到后台时立刻检查一次 */
  setAppVisible(args: { visible: boolean }): Promise<void>
  /** 消息读掉了，把通知栏里那条也收走 */
  clearMessageNotification(): Promise<void>
}

export const keepAlive = registerPlugin<NativeKeepAlivePlugin>('NativeKeepAlive')

/** 插件在不在。网页版（线上那份、`npm run dev`）永远是 false */
export function keepAliveAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeKeepAlive')
}

/**
 * 接口根地址。安卓产物由 `.env.android` 提供**绝对 URL**（见该文件里的说明），
 * 这里原样交给原生侧，轮询时自己拼 `/api/messages`。
 */
const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '')

/**
 * 把当前会话同步给常驻服务。登录 / 恢复会话后调用；`token` 传空串表示退出。
 *
 * 这几个调用**全部不抛**：常驻是增强功能，失败顶多是没有后台消息提醒，
 * 不该影响登录、退出这些主流程。网页版直接跳过。
 */
export function syncKeepAliveSession(token: string): void {
  if (!keepAliveAvailable()) return
  void keepAlive.syncSession({ token, apiBase: API_BASE }).catch(() => {})
}

/** 汇报 App 是否在前台。切到后台时原生侧会立刻查一次消息 */
export function setKeepAliveVisible(visible: boolean): void {
  if (!keepAliveAvailable()) return
  void keepAlive.setAppVisible({ visible }).catch(() => {})
}

/** 消息读掉了 / 退出登录：把通知栏里的新消息通知收走 */
export function clearKeepAliveMessageNotification(): void {
  if (!keepAliveAvailable()) return
  void keepAlive.clearMessageNotification().catch(() => {})
}
