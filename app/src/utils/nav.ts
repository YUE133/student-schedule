/**
 * 唤起外部地图 App。**零 Key、零 SDK、零网络请求** —— 只拼 URL。
 *
 * 为什么走 URI 唤起而不是嵌地图 SDK：
 *   1. 高德 JS API 2.0 自 2021-12 起强制安全密钥，还要配域名白名单，
 *      而我们线上是 `http://your-server.example.com:8082/`（IP + 端口，没有域名），
 *      白名单能不能过没有官方说法。URI 唤起不需要任何 Key。
 *   2. 站内定位在 HTTP 页面上被浏览器禁止（geolocation 要安全上下文），
 *      所以「从我的位置出发」这件事只能交给地图 App 自己做 ——
 *      高德 URI 的 `from` 留空就正好是这个语义。
 *
 * 坐标换算见 utils/geo.ts：库里存 WGS-84，这里按厂商转，**并且**在 URL 里
 * 显式声明用的是哪个坐标系。转换与声明必须成对出现，只做一样就是双重错误。
 */

import { gcj02ToBd09, haversine, wgs84ToGcj02, type LatLng } from './geo'

export type MapApp = 'amap' | 'baidu'

export interface NavTarget extends LatLng {
  name: string
}

/** 高德要求必填的调用方标识 */
const SRC_AMAP = 'qingfeng.runxiaoyuan'
/** 百度的 src，格式 `webapp.xxx` */
const SRC_BAIDU = 'webapp.qingfeng.runxiaoyuan'
/** 百度 direction 省略 origin 时必填，否则它不知道在哪个城市搜同名地点 */
const BAIDU_REGION = '牡丹江'

export const MAP_APPS: { id: MapApp; label: string }[] = [
  { id: 'amap', label: '高德地图' },
  { id: 'baidu', label: '百度地图' },
]

/**
 * mode 的枚举**两家不一样** —— 高德是 walk，百度是 walking。
 * 写成 if-else 迟早拼错，而且高德收到不认识的 mode 会**静默按驾车算**，
 * 用户收不到任何提示。所以显式建表。
 */
const MODE: Record<MapApp, Record<'walk' | 'car', string>> = {
  amap: { walk: 'walk', car: 'car' },
  baidu: { walk: 'walking', car: 'driving' },
}

/** 坐标一律 6 位小数（约 0.11 米，比任何地图的精度都高） */
const fmt = (n: number) => n.toFixed(6)

/**
 * 拼 query。逗号**不能**转义 —— 它是 URI API 里的坐标分隔符，
 * 用 URLSearchParams 会把 `,` 变成 `%2C`，所以这里手工拼，
 * 只对地点名做 encodeURIComponent。
 */
function query(parts: string[]): string {
  return parts.join('&')
}

/**
 * 唤起导航。
 *
 * `mode` 只在**确实知道从哪出发**时才传（比如「继续走下一站」，起点就是学生
 * 刚打完卡的那个点位）。单点「导航到这里」时我们不知道用户在哪，就不传 ——
 * 让地图 App 用它自己的默认出行方式，用户在 App 里一键就能改。
 * 猜一个 mode 反而会自信地猜错（16 公里的那一段按步行算）。
 */
export function buildNavUrl(app: MapApp, to: NavTarget, opts?: { mode?: 'walk' | 'car' }): string {
  const modeParam = opts?.mode ? `&mode=${MODE[app][opts.mode]}` : ''

  if (app === 'amap') {
    // 高德：坐标顺序 **经度在前**；coordinate=gaode 声明「我传的是 GCJ-02」；
    // from 省略 = 由 App 自己取当前位置（仅移动端生效）
    const g = wgs84ToGcj02(to)
    return (
      'https://uri.amap.com/navigation?' +
      query([
        `to=${fmt(g.lng)},${fmt(g.lat)},${encodeURIComponent(to.name)}`,
        `coordinate=gaode`,
        `callnative=1`,
        `src=${SRC_AMAP}`,
      ]) +
      modeParam
    )
  }

  // 百度：坐标顺序 **纬度在前**，与高德相反，这是最容易写反的地方；
  // coord_type=bd09ll 声明坐标系；origin 省略 + region 必填
  const b = gcj02ToBd09(wgs84ToGcj02(to))
  return (
    'https://api.map.baidu.com/direction?' +
    query([
      `destination=${fmt(b.lat)},${fmt(b.lng)}`,
      `region=${encodeURIComponent(BAIDU_REGION)}`,
      `coord_type=bd09ll`,
      `output=html`,
      `src=${SRC_BAIDU}`,
    ]) +
    modeParam
  )
}

/**
 * 备用：只在地图上标出点位，由用户自己点「到这去」。
 *
 * 百度的 `direction` 是否真能省略 `origin`，官方文档一处写可选、一处写必选，
 * 网上资料也互相打架。真机验证若确认 `origin` 必填，就把 NavSheet 里百度那个
 * 按钮换成这个 URL —— 只改一行，不动架构。标点不需要 origin，手机和 PC 都能用。
 */
export function buildMarkerUrl(app: MapApp, to: NavTarget): string {
  if (app === 'amap') {
    const g = wgs84ToGcj02(to)
    return (
      'https://uri.amap.com/marker?' +
      query([
        `position=${fmt(g.lng)},${fmt(g.lat)}`,
        `name=${encodeURIComponent(to.name)}`,
        `coordinate=gaode`,
        `callnative=1`,
        `src=${SRC_AMAP}`,
      ])
    )
  }
  const b = gcj02ToBd09(wgs84ToGcj02(to))
  return (
    'https://api.map.baidu.com/marker?' +
    query([
      `location=${fmt(b.lat)},${fmt(b.lng)}`,
      `title=${encodeURIComponent(to.name)}`,
      `coord_type=bd09ll`,
      `output=html`,
      `src=${SRC_BAIDU}`,
    ])
  )
}

/**
 * 按两点的直线距离选出行方式。
 *
 * **只用于「继续走下一站」** —— 那时起点是学生刚打完卡的点位，是我们确知的。
 * 3 公里是分界：r-01 院内三个展厅相距约 170 米（步行），
 * r-02 里 cp-0201→cp-0202 是 16 公里（必须驾车）。
 */
export function pickMode(from: NavTarget, to: NavTarget): 'walk' | 'car' {
  return haversine(from, to) < 3000 ? 'walk' : 'car'
}

/** 微信内置浏览器会拦截 App 唤起，遇到时要改走「复制坐标」 */
export function isWeChat(): boolean {
  return /MicroMessenger/i.test(navigator.userAgent)
}

/** 用来决定按钮副标题写「唤起 App 导航」还是「网页版地图」—— 别让用户点完觉得被骗 */
export function isTouchDevice(): boolean {
  return window.matchMedia('(pointer: coarse)').matches
}

/** 新标签页打开出站链接；弹窗被拦时退回当前页跳转 */
export function openExternal(url: string): void {
  const w = window.open(url, '_blank', 'noopener,noreferrer')
  if (!w) window.location.href = url
}

/**
 * 复制文本。**这里有个 HTTP 站点的硬坑。**
 *
 * `navigator.clipboard` 要安全上下文，线上是 `http://your-server.example.com:8082/`，
 * 所以它在线上**根本不存在** —— 必须退回 `document.execCommand('copy')`。
 * 判断顺序也有讲究：先问 `window.isSecureContext`，不能只判断 clipboard 在不在。
 */
export async function copyText(text: string): Promise<boolean> {
  if (window.isSecureContext && navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      /* 落到下面的兜底 */
    }
  }
  return legacyCopy(text)
}

function legacyCopy(text: string): boolean {
  const ta = document.createElement('textarea')
  ta.value = text
  ta.setAttribute('readonly', '')
  // 必须 position:fixed + 移出屏幕，**不能用 display:none / visibility:hidden** ——
  // 那样选不中，execCommand 会失败
  ta.style.position = 'fixed'
  ta.style.top = '0'
  ta.style.left = '-9999px'
  document.body.appendChild(ta)
  ta.select()
  ta.setSelectionRange(0, text.length) // iOS 必须
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(ta)
  return ok
}

/**
 * 给用户复制/长按选中的坐标文本：**GCJ-02**，`lat,lng`。
 *
 * 只给一组、用 GCJ-02，是因为国内地图 App 的搜索框认这个（也是它们长按取点
 * 给出的格式）。给两组坐标只会让人贴错。
 */
export function coordText(p: NavTarget): string {
  const g = wgs84ToGcj02(p)
  return `${g.lat.toFixed(6)},${g.lng.toFixed(6)}`
}
