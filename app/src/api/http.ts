/**
 * 接口请求封装。
 *
 * 地址用相对路径 `/api/...`：线上页面和 API 同源同端口（8082），
 * 开发时由 vite.config.ts 里的 server.proxy 转发到线上，两边都不用改代码。
 * 想指到别处就设 VITE_API_BASE。
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core'

const BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '')

/*
 * 安卓版必须把接口交给**原生 HTTP**，否则一个请求都发不出去。
 *
 * APK 里页面由 Capacitor 的本地服务器提供，源是 `https://localhost`，
 * 而 API 在 `http://your-server.example.com:8082` —— 对 WebView 来说这既**跨域**又
 * **明文混合内容**，两条都被拦。而且后端**不返回任何 CORS 头、OPTIONS 直接
 * 405**（curl 实测），所以「让后端配一下」这条路本来也走不通。
 *
 * CapacitorHttp 把请求交给原生那层去发：同源策略和混合内容限制**都不适用**，
 * 后端一个字节都不用改，也不用放开一刀切的 usesCleartextTraffic。
 * （域名白名单仍要配 —— 那是操作系统层的事，见 network_security_config.xml。）
 *
 * ⚠️ 实现是 `HttpURLConnection`，**不是 OkHttp** —— Capacitor 8 的安卓端没有引
 *    okhttp 依赖（`capacitor/build.gradle` 里翻得到）。这只影响"能不能自己设
 *    User-Agent / 拦截器"这类细节，绕开那两道墙的结论一个字都不变。
 *    老注释里写的"原生 OkHttp"是 Capacitor 早期版本的事，已经过时了。
 *
 * ⚠️ 只在原生平台走这条分支：网页版（含 `npm run dev` 的 vite proxy）保持
 *    原来的 fetch，行为一个字都不变。
 * ⚠️ **不要**图省事去开配置里的 `plugins.CapacitorHttp.enabled` —— 那是把
 *    `window.fetch` **全局劫持**，会连 tesseract 取 wasm / 语言包的请求一起吞掉。
 *    那些打在 `https://localhost/tesseract/...`，是 WebView 内部地址，
 *    原生 OkHttp 根本不知道它是什么。这里全程只动这一个文件。
 */
const NATIVE = Capacitor.isNativePlatform()

const TOKEN_KEY = 'qf-token'

/** localStorage 在隐私模式下会抛异常，读写一律包一层 */
export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? ''
  } catch {
    return ''
  }
}

export function setToken(token: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
    else localStorage.removeItem(TOKEN_KEY)
  } catch {
    /* 存不了就算了，退化成「刷新即需重新登录」 */
  }
}

/** 接口错误。status 用来区分 401（该重新登录）和普通业务错误（提示原文） */
export class ApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/**
 * 会话失效时的回调。
 * 由 store/bootstrap.ts 注册，这样 http 这一层不用反向依赖任何 store。
 */
let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  onUnauthorized = fn
}

interface Options {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  body?: unknown
}

export async function request<T>(path: string, opts: Options = {}): Promise<T> {
  const { method = 'GET', body } = opts

  const headers: Record<string, string> = {}
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  let status: number
  let data: unknown
  try {
    if (NATIVE) {
      const res = await CapacitorHttp.request({
        url: BASE + path,
        method,
        headers,
        // 传对象而不是 JSON 字符串：原生侧会按 Content-Type 序列化。
        // 自己 stringify 再交给它，个别版本会当成「字符串正文」再包一层引号。
        data: body,
        // 上传照片是几 MB 的 base64 塞在 JSON 里，默认超时对国内这台机器偏紧
        connectTimeout: 20000,
        readTimeout: 120000,
      })
      status = res.status
      // content-type 是 json 时原生已经解好了；否则回的是字符串
      data = typeof res.data === 'string' ? parseBody(res.data) : res.data
    } else {
      const res = await fetch(BASE + path, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      status = res.status
      data = parseBody(await res.text())
    }
  } catch {
    // 只在网络层失败时抛异常（断网、DNS 不通、被中途掐断、明文被拦）
    throw new ApiError(0, '连不上服务器，请检查网络后重试')
  }

  if (status < 200 || status >= 300) {
    // 401 = 会话过期或被踢下线：清掉本地 token 并通知上层退回登录页
    if (status === 401) {
      setToken('')
      onUnauthorized?.()
    }
    throw new ApiError(status, serverMessage(data, status))
  }

  return data as T
}

/** 后端不一定真的回 JSON（网关 502 塞过 HTML 错误页），解析不了就原样留着 */
function parseBody(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** 后端统一回 `{ error: '……' }`，兜底给一句人话 */
function serverMessage(data: unknown, status: number): string {
  if (data && typeof data === 'object' && 'error' in data) {
    const msg = String((data as { error: unknown }).error || '').trim()
    if (msg) return msg
  }
  if (status === 404) return '接口不存在，请确认服务版本'
  if (status === 413) return '文件太大了，换一张小一点的图片'
  return `请求失败（${status}）`
}
