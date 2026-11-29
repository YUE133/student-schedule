/**
 * 自写插件 `NativeFiles` 的 JS 面。
 *
 * 原生实现见 `android/app/src/main/java/com/wanwei/student/schedule/NativeFilesPlugin.java`，
 * 在 `MainActivity.onCreate` 里注册（**必须在 `super.onCreate()` 之前**，那里有说明）。
 *
 * ⚠️ **先 `filesAvailable()` 再调用**，不要拿 try/catch 当闸门 —— 和 `updater.ts` 里
 *    写的是同一个理由：网页版里没有这个类，`registerPlugin` 会返回一个 WebPlugin 的
 *    占位实现，调它的方法**不抛异常**，只在控制台 warn 一句再 reject
 *    "not implemented on web"。那样「网页版」这条完全正常的路径会变成一堆莫名其妙的失败。
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

export interface SaveArgs {
  fileName: string
  /** MIME 类型。xlsx 是 application/vnd.openxmlformats-officedocument.spreadsheetml.sheet */
  mime: string
  /**
   * 文件内容的 base64。
   *
   * ⚠️ 传 base64 而不是 Blob：JS ↔ Java 的插件桥只能过 Boolean/Integer/String/Map
   *    这几种，`Blob` 过不去。这是 `timetableXlsxBase64` 返回 base64 的原因。
   */
  base64: string
}

export interface SaveResult {
  /** 落盘后的 `content://` 地址 */
  uri: string
  /**
   * **最终**的文件名，未必等于传进去的那个 —— 下载目录里有同名文件时系统会自己
   * 加编号（`我的课表-20261009 (1).xlsx`），原生侧写完读回来告诉我们真实的名字。
   */
  name: string
}

interface NativeFilesPlugin {
  saveToDownloads(args: SaveArgs): Promise<SaveResult>
}

export const files = registerPlugin<NativeFilesPlugin>('NativeFiles')

/** 插件在不在。网页版（线上那份、`npm run dev`）永远是 false */
export function filesAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('NativeFiles')
}
