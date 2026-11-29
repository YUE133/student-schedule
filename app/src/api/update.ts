/**
 * 版本清单。
 *
 * 取的是构建时和 APK 一起落到 `dist/download/latest.json` 的那份静态文件
 * （见 `scripts/发布APK.mjs`）——**免登录**，后端不需要为它加任何路由。
 *
 * ⚠️ **刻意不复用 `api/http.ts` 的 `request()`**。那条路会带上 `Authorization`
 *    头、把失败塞进全局的 `ApiError` 通道、401 还会顺手清 token 把人踢下线。
 *    这里读的是一个静态文件：它 404 只意味着「还没发布过安装包」，不该和
 *    「业务接口挂了」混成一个东西，更不该因为读不到清单就把人登出。
 *
 * ⚠️ 地址**必须是绝对的**。安卓壳里页面源是 `https://localhost`，`import.meta.env.BASE_URL`
 *    是 `'./'`，拼出来的 `/download/...` 会打到 WebView 自己身上、必然 404
 *    —— `androidApp.ts` 里那个 `ANDROID_APP.url` 就是这么坏的，只能给网页版用。
 *    这里用烤进产物的 `VITE_API_BASE`（安卓版是 `http://your-server.example.com:8082`）。
 *
 * ⚠️ 原生壳里必须走 CapacitorHttp，不能直接 fetch：从 `https://localhost` 请求
 *    `http://your-server.example.com:8082` 既跨域又明文，两条都被 WebView 拦。理由和
 *    `http.ts` 顶部那段完全一样。
 */
import { Capacitor, CapacitorHttp } from '@capacitor/core'

/** 网页版没有 VITE_API_BASE（同源），退回页面自己的 origin */
const BASE =
  (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '') || window.location.origin

const NATIVE = Capacitor.isNativePlatform()

export interface UpdateManifest {
  versionName: string
  versionCode: number
  /** 只有文件名，没有路径 —— 相对清单自己的目录解析 */
  file: string
  /** 字节数。用来和 Content-Length 对账，提前发现截断 */
  size: number
  sha256: string
  notes: string[]
  /** 需要的 Android 大版本号（12 而不是 API 31）。解析不出来时是 null */
  minAndroid: number | null
  mandatory: boolean
  publishedAt: string
}

export type UpdateErrorCode = 'network' | 'missing' | 'broken'

export class UpdateError extends Error {
  readonly code: UpdateErrorCode
  constructor(code: UpdateErrorCode, message: string) {
    super(message)
    this.name = 'UpdateError'
    this.code = code
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^﻿/, '').trim())
  } catch {
    throw new UpdateError('broken', '版本信息读不出来，请稍后再试')
  }
}

async function getJson(url: string): Promise<unknown> {
  if (NATIVE) {
    let res: { status: number; data: unknown }
    try {
      res = await CapacitorHttp.get({ url, connectTimeout: 15000, readTimeout: 30000 })
    } catch {
      throw new UpdateError('network', '连不上服务器，请检查网络后重试')
    }
    if (res.status === 404) throw new UpdateError('missing', '服务器上还没有可更新的版本')
    if (res.status < 200 || res.status >= 300) {
      throw new UpdateError('network', `服务器返回了 ${res.status}，请稍后再试`)
    }
    // content-type 是 json 时原生已经解好了；否则回的是字符串
    return typeof res.data === 'string' ? parseJson(res.data) : res.data
  }

  let res: Response
  try {
    res = await fetch(url, { cache: 'no-store' })
  } catch {
    throw new UpdateError('network', '连不上服务器，请检查网络后重试')
  }
  if (res.status === 404) throw new UpdateError('missing', '服务器上还没有可更新的版本')
  if (!res.ok) throw new UpdateError('network', `服务器返回了 ${res.status}，请稍后再试`)
  return parseJson(await res.text())
}

/** 清单上的字段缺一个都不能拿去做「下载整个包然后校验」这件事，逐个确认 */
function validate(raw: unknown): UpdateManifest {
  const o = raw as Record<string, unknown> | null
  const str = (k: string) => (typeof o?.[k] === 'string' ? (o[k] as string) : '')
  const num = (k: string) => (typeof o?.[k] === 'number' ? (o[k] as number) : NaN)

  const versionName = str('versionName')
  const file = str('file')
  const sha256 = str('sha256')
  const versionCode = num('versionCode')
  const size = num('size')

  if (!versionName || !file || !sha256 || !Number.isFinite(versionCode) || !Number.isFinite(size)) {
    throw new UpdateError('broken', '版本信息不完整，请稍后再试')
  }

  return {
    versionName,
    versionCode,
    file,
    size,
    sha256,
    notes: Array.isArray(o?.notes) ? (o.notes as unknown[]).filter((s): s is string => typeof s === 'string') : [],
    minAndroid: typeof o?.minAndroid === 'number' ? o.minAndroid : null,
    mandatory: o?.mandatory === true,
    publishedAt: str('publishedAt'),
  }
}

/** 读清单。任何失败都抛 UpdateError，调用方按 code 决定文案 */
export async function fetchManifest(): Promise<UpdateManifest> {
  return validate(await getJson(`${BASE}/download/latest.json`))
}

/** 安装包的绝对地址。file 来自清单，所以挪目录 / 上 CDN 都不用改这里 */
export function apkUrl(file: string): string {
  return `${BASE}/download/${file}`
}

/** 本机版本是不是低于清单上的版本。比的是 versionCode —— 系统的安装器也只认它 */
export function isNewer(manifest: UpdateManifest, installedVersionCode: number): boolean {
  return manifest.versionCode > installedVersionCode
}
