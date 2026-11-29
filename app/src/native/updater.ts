/**
 * 自更新插件 `NativeUpdater` 的 JS 面。
 *
 * 原生实现见 `android/app/src/main/java/com/wanwei/student/schedule/NativeUpdaterPlugin.java`，
 * 在 `MainActivity.onCreate` 里注册（**必须在 `super.onCreate()` 之前**，那里有说明）。
 *
 * ⚠️ **先 `updaterAvailable()` 再调用**，不要拿 try/catch 当闸门。网页版里根本没有
 *    这个类，`registerPlugin` 会返回一个 WebPlugin 的占位实现：调它的方法不抛异常，
 *    只 console.warn 并 reject 一个 "not implemented on web"。那样「网页版」这条
 *    完全正常的路径会变成一堆莫名其妙的失败。
 */
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export interface InstalledInfo {
  versionName: string
  versionCode: number
}

export interface ProgressEvent {
  received: number
  total: number
}

export interface DownloadArgs {
  url: string
  fileName: string
  sha256: string
  /** 字节数。原生侧拿它和 Content-Length 对账、下载完再核一遍长度 */
  size: number
}

export interface DownloadResult {
  /** 下好并校验通过的绝对路径（取消时为 undefined） */
  path?: string
  cancelled?: boolean
}

interface NativeUpdaterPlugin {
  getInstalledInfo(): Promise<InstalledInfo>
  canInstall(): Promise<{ granted: boolean }>
  openInstallPermissionSettings(): Promise<void>
  download(args: DownloadArgs): Promise<DownloadResult>
  cancelDownload(): Promise<void>
  /** 上次下好还没装的包在不在。不存在时返回的对象里没有 path 这个键 */
  getPendingPackage(args: { fileName: string; size: number }): Promise<{ path?: string }>
  install(args: { path: string }): Promise<void>
  addListener(
    eventName: 'progress',
    fn: (e: ProgressEvent) => void,
  ): Promise<PluginListenerHandle>
}

export const updater = registerPlugin<NativeUpdaterPlugin>('NativeUpdater')

/** 插件在不在。网页版（线上那份、`npm run dev`）永远是 false */
export function updaterAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeUpdater')
}

/**
 * 把插件抛出来的原生错误转成能给用户看的一句话。
 *
 * Capacitor 传过来的 message 原文形如
 * `Error: ...\n    at ...`，而且经常是英文，直接摆到界面上太糙。
 * 认不出来的就统一兜一句 —— 安装这条路出问题时，用户能做的动作只有"重试"。
 */
export function humanizeNativeError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  if (/ENOENT|no such file|not exist/i.test(raw)) return '安装包不见了，请重新下载'
  if (/Failed to find configured root/i.test(raw)) return '安装包所在的目录没有配置好'
  if (/ENOSPC|no space/i.test(raw)) return '手机存储空间不够了，清一点空间再试'
  if (/timeout|timed out/i.test(raw)) return '下载超时，请检查网络后重试'
  return '这一步没成功，请稍后重试'
}
