/**
 * 坐标系换算。纯算术，零依赖、零网络、零失败路径。
 *
 * 三种坐标系必须分清，混用就是稳定偏移几百米：
 *
 *   WGS-84   国际标准真值。GPS、OpenStreetMap、维基百科给的都是它。
 *            ← **数据库里存的、这个项目唯一的真值**
 *   GCJ-02   俗称「火星坐标」。国测局加密偏移，高德 / 腾讯 / 谷歌中国用。
 *   BD-09    百度在 GCJ-02 上又叠了一层偏移，只有百度用。
 *
 * 所以：库里存 WGS-84，唤起地图前现场换算 —— 高德走 wgs84ToGcj02，
 * 百度走 wgs84ToGcj02 → gcj02ToBd09。换算与「向地图声明坐标系」必须成对出现，
 * 只做一样就是双重错误。
 *
 * 免责：GCJ-02 的加偏算法是**公开的逆向成果**（eviltransform 一系），
 * 不是官方发布，误差在米级，不保证与官方实现逐位一致。
 * 对本用途（把学生送到场馆门口）绰绰有余 —— 该担心的是坐标系不统一
 * 造成的几百米系统性偏移，不是米级随机误差。
 *
 * 实测（牡丹江，见 __geoSelfTest）：WGS→GCJ 偏约 600 米；GCJ→BD-09 再偏约 820 米
 * （**这个数注定很大** —— 百度那两个固定常量 0.006° 纬度 + 0.0065° 经度本身就
 * 折合 667 米 + 515 米，两者正交即 845 米，所以 BD-09 的偏移不可能小）；
 * 加上第一段，WGS-84 到 BD-09 总共偏约 1.4 公里。迭代反解往返残差 0.00000 米。
 */

export interface LatLng {
  lat: number
  lng: number
}

/* ── 克拉索夫斯基椭球参数 ── */
const A = 6378245.0
const EE = 0.00669342162296594323
/** BD-09 极坐标旋转用的常数 */
const X_PI = (Math.PI * 3000.0) / 180.0
/** 地球平均半径（米），IUGG 推荐值 */
const R_EARTH = 6371008.8

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0
  ret +=
    ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0
  return ret
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0
  ret +=
    ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) /
    3.0
  return ret
}

/**
 * 境外（含港澳台部分区域）不做偏移 —— 加偏算法只在中国大陆有效，
 * 硬套会把东京、首尔这些地方也挪走。两个换算函数的入口都要先问它。
 */
export function outOfChina(lat: number, lng: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271
}

/** WGS-84 → GCJ-02（给高德、腾讯用） */
export function wgs84ToGcj02(p: LatLng): LatLng {
  if (outOfChina(p.lat, p.lng)) return { lat: p.lat, lng: p.lng }

  let dLat = transformLat(p.lng - 105.0, p.lat - 35.0)
  let dLng = transformLng(p.lng - 105.0, p.lat - 35.0)

  const radLat = (p.lat / 180.0) * Math.PI
  let magic = Math.sin(radLat)
  magic = 1 - EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)

  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * Math.PI)
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * Math.PI)

  return { lat: p.lat + dLat, lng: p.lng + dLng }
}

/**
 * GCJ-02 → WGS-84（反解）。
 *
 * 加偏没有官方逆函数，只能迭代逼近：拿当前猜测正算一次，用差量修正，反复几轮。
 * 5 轮后残差在 1e-9 度以下（远小于 1 毫米），比网上常见的一步近似稳得多。
 *
 * 注意用 for 循环而不是 reduceRight / Array.prototype.at —— tsconfig 的 target 是
 * ES2020，没有 at()。
 */
export function gcj02ToWgs84(p: LatLng): LatLng {
  if (outOfChina(p.lat, p.lng)) return { lat: p.lat, lng: p.lng }

  let wgs: LatLng = { lat: p.lat, lng: p.lng }
  for (let i = 0; i < 5; i += 1) {
    const guess = wgs84ToGcj02(wgs)
    wgs = { lat: wgs.lat + (p.lat - guess.lat), lng: wgs.lng + (p.lng - guess.lng) }
  }
  return wgs
}

/** GCJ-02 → BD-09（给百度用，必须先有 GCJ-02） */
export function gcj02ToBd09(p: LatLng): LatLng {
  if (outOfChina(p.lat, p.lng)) return { lat: p.lat, lng: p.lng }

  const z = Math.sqrt(p.lng * p.lng + p.lat * p.lat) + 0.00002 * Math.sin(p.lat * X_PI)
  const theta = Math.atan2(p.lat, p.lng) + 0.000003 * Math.cos(p.lng * X_PI)
  return { lat: z * Math.sin(theta) + 0.006, lng: z * Math.cos(theta) + 0.0065 }
}

/** 两点球面距离（米）。用来决定「步行还是驾车」以及自检 */
export function haversine(a: LatLng, b: LatLng): number {
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLng = ((b.lng - a.lng) * Math.PI) / 180
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return 2 * R_EARTH * Math.asin(Math.sqrt(h))
}

/* ── 自检 ──
 *
 * 偏移算法抄错了在本站里**看不出来**（没有 Key，站内没有底图可对照），
 * 所以只能靠量级断言卡：漏转 → 0 米；抄错 → 几百公里；境外点没排除 → 非 0。
 *
 * 在浏览器控制台跑 `__geo()` 即可（DEV 下自动挂上）。
 */
export interface GeoCheck {
  name: string
  pass: boolean
  detail: string
}

export function __geoSelfTest(): GeoCheck[] {
  const rows: GeoCheck[] = []
  const push = (name: string, pass: boolean, detail: string) => rows.push({ name, pass, detail })

  // 牡丹江的一处真实点位（杨子荣烈士陵园，OSM 查证）
  const ref: LatLng = { lat: 44.56578, lng: 129.40632 }

  // ① 境外点必须原样返回。**三个函数都要问** —— 每个函数各自调用 outOfChina，
  //    只测 wgs84ToGcj02 的话，gcj02ToBd09 里漏掉那行不会被发现（东京会被
  //    硬套公式挪走，而东京塔挪几百米没人看得出来）。
  const tokyo: LatLng = { lat: 35.68, lng: 139.76 }
  const same = (p: LatLng) => p.lat === tokyo.lat && p.lng === tokyo.lng
  const tGcj = wgs84ToGcj02(tokyo)
  const tBd = gcj02ToBd09(tokyo)
  push(
    '境外点不偏移（东京，wgs84ToGcj02）',
    same(tGcj),
    `${tGcj.lat}, ${tGcj.lng}`,
  )
  push('境外点不偏移（东京，gcj02ToBd09）', same(tBd), `${tBd.lat}, ${tBd.lng}`)

  // ② 迭代反解往返应回到原点（残差 < 1 米）
  const back = gcj02ToWgs84(wgs84ToGcj02(ref))
  const err = haversine(back, ref)
  push('往返残差 < 1 米', err < 1, `${err.toFixed(5)} 米`)

  // ③ 加偏量必须是几百米这个量级 —— 0 米说明漏转，几万米说明公式抄错
  const gcj = wgs84ToGcj02(ref)
  const off = haversine(gcj, ref)
  push('加偏量在 200~900 米', off >= 200 && off <= 900, `${off.toFixed(1)} 米`)

  // ④ BD-09 比 GCJ-02 多出来的量，直接对上百度那两个常量来卡 ——
  //    这里**不卡「偏移在 X~Y 米」那种凭感觉定的量级**：BD-09 的偏移由
  //    固定常量 0.006°(纬度) + 0.0065°(经度) 主导（667 米 + 515 米，正交 845 米），
  //    所以它注定在 820 米上下，写成「100~800 米」反而是个错的界。
  //    改成卡分量，能抓出：常量漏加、atan2 参数写反（会偏到几千公里外）、
  //    整个函数没生效。剩下的极坐标旋转扰动约 ±45 米（≈0.0004°），故留 ±0.001 余量。
  const bd = gcj02ToBd09(gcj)
  const dLat = bd.lat - gcj.lat
  const dLng = bd.lng - gcj.lng
  const near = (v: number, target: number) => Math.abs(v - target) <= 0.001
  push(
    'BD-09 纬度分量 ≈ +0.006°',
    near(dLat, 0.006),
    `Δlat = ${dLat.toFixed(6)}（应为 +0.006）`,
  )
  push(
    'BD-09 经度分量 ≈ +0.0065°',
    near(dLng, 0.0065),
    `Δlng = ${dLng.toFixed(6)}（应为 +0.0065）`,
  )

  // ⑤ 牡丹江到北京约 1200 公里，haversine 不能差一个数量级
  const beijing: LatLng = { lat: 39.9042, lng: 116.4074 }
  const km = haversine(ref, beijing) / 1000
  push('haversine 量级对（牡丹江→北京 1000~1400 km）', km > 1000 && km < 1400, `${km.toFixed(0)} km`)

  return rows
}

// DEV 下挂到 window，方便现场拿手机对照校准。生产构建会被摇掉。
if (import.meta.env.DEV) {
  ;(window as unknown as Record<string, unknown>).__geo = __geoSelfTest
}
