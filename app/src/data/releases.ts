/**
 * 版本更新介绍的数据源。
 *
 * 版本号继续沿用 2.x 的语义化编号，这一次是 `2.8`。
 *
 * 以后每次发版只需要做两件事：
 *   1. 在 `更新说明.json` 顶部加一组说明，键用这一版的版本号（2.8 → 2.9）；
 *   2. 发版时把 Android 的 versionName / versionCode 一起递增。
 *
 * 本文件从更新说明里自动推导「最新版本」和这一版的演示场景，**不再手写版本号**。
 * 这样每个版本都会像 2.0 大版本一样，在升级后第一次打开时播一段过场；
 * `FeatureTour` 只负责把场景演出来，不需要为每一版改代码。
 *
 * 写说明时建议用「新增：一句话概括 —— 细节」的格式：
 * 破折号之前会变成大字标题，破折号之后的整段会作为正文。
 * 没有破折号时，会在第一个句号 / 逗号处断开。
 */
import rawNotes from '../../更新说明.json'

export type ReleaseKind = 'new' | 'fix' | 'tune' | 'info'

/** 过场里能演的四种画面。以后加新版说明时，靠关键词自动挑一种 */
export type TourArt = 'week' | 'press' | 'palette' | 'note'

export interface ReleaseScene {
  /** 同一版里唯一。用于 React key */
  key: string
  kind: ReleaseKind
  title: string
  detail: string
  art: TourArt
}

type Notes = Record<string, string[]>
const NOTES = rawNotes as Notes

const KIND_PREFIXES: Array<[string, ReleaseKind]> = [
  ['新增', 'new'],
  ['修复', 'fix'],
  ['调整', 'tune'],
  ['说明', 'info'],
]

const KIND_LABEL: Record<ReleaseKind, string> = {
  new: '新增',
  fix: '修复',
  tune: '调整',
  info: '说明',
}

/** 一版最多演几条。演示总共 4~5 条就够，太多会变成念更新日志 */
const MAX_SCENES = 5

/** 比较 `2.8` / `2.8.1` 这种版本号。格式不认识时返回 NaN */
export function compareVersion(a: string, b: string): number {
  const pa = a.split('.').map((s) => Number.parseInt(s, 10))
  const pb = b.split('.').map((s) => Number.parseInt(s, 10))
  const n = Math.max(pa.length, pb.length)

  for (let i = 0; i < n; i += 1) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.NaN
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

/**
 * 当前这一版。**从更新说明的键里取最大的那个**，不再维护第二份版本号。
 *
 * ⚠️ 这就意味着「往 更新说明.json 里加一版」等于「宣告新版本上线」。
 *    本地还没准备发版时不要提前加键，否则本地开发会看到还没上线的介绍。
 */
export const LATEST_VERSION = (() => {
  const versions = Object.keys(NOTES).filter((v) => Number.isFinite(compareVersion(v, '0')))
  versions.sort(compareVersion)
  return versions[versions.length - 1] ?? '1.0'
})()

/** 说明开头的「新增：」「修复：」…… 既是分类，也是过场里的标签 */
function kindOf(raw: string): { kind: ReleaseKind; body: string } {
  const body = raw.trim()
  for (const [prefix, kind] of KIND_PREFIXES) {
    if (body.startsWith(prefix)) {
      return { kind, body: body.slice(prefix.length).replace(/^[：:]\s*/, '') }
    }
  }
  return { kind: 'info', body }
}

/**
 * 从一条更新说明里拆出「大字标题」和「正文」。
 *
 * 标题只取破折号 / 第一个句读之前的部分，否则一条一百多字的说明会整段挤成标题。
 * 正文保留剩下的细节；没有细节时只显示标题，界面上不会出现两遍一样的话。
 */
function parseNote(raw: string, index: number): ReleaseScene {
  const { kind, body } = kindOf(raw)

  let cut = body.indexOf('——')
  if (cut <= 0) {
    const m = body.match(/^(.{6,34}?)[，。；]/)
    if (m) cut = m[1].length
  }

  let title = cut > 0 ? body.slice(0, cut).trim() : body
  let detail = cut > 0 ? body.slice(cut).replace(/^[—\s]+/, '').trim() : ''

  // 太长的标题在手机上一行放不下，33 个字足够读出这一条在说什么。
  // 没有破折号时标题就是整段，截断后把完整说明放回正文，别把后半句弄丢。
  if (title.length > 34) {
    if (!detail) detail = body
    title = `${title.slice(0, 33).trimEnd()}…`
  }
  detail = detail.replace(/^[，。；、,.;]\s*/, '')
  if (detail.length < 6) detail = ''

  return {
    key: `${index}-${kind}`,
    kind,
    title,
    detail,
    art: pickArt(kind, body),
  }
}

/**
 * 挑一个画面。只是关键词映射 —— 没命中就用通用的「图标 + 漂浮标签」。
 *
 * 顺序不能乱：一条「日历里长按色块」的说明同时含三个关键词。
 * 先认长按；再认「周课表 / 整页周」这种明确说法（色块那条也会提到日历，
 * 不能让它抢走）；然后才是色块；最后才是泛指的「课表 / 日历」。
 */
function pickArt(kind: ReleaseKind, body: string): TourArt {
  if (kind !== 'info') {
    if (/长按|按住/.test(body)) return 'press'
    if (/周课表|整页周/.test(body)) return 'week'
    if (/色块|颜色|配色/.test(body)) return 'palette'
    if (/日历|课程表/.test(body)) return 'week'
  }
  return 'note'
}

/** 取某一版的演示场景。没有说明时给一条兜底，保证过场不会空白 */
export function scenesFor(version: string): ReleaseScene[] {
  const notes = NOTES[version] ?? []

  if (notes.length === 0) {
    return [
      {
        key: 'fallback',
        kind: 'info',
        title: `已更新到 ${version}`,
        detail: '这一版带来了一些改进，具体变化可以在「设置 → 检查更新」里看到。',
        art: 'note',
      },
    ]
  }

  return notes.slice(0, MAX_SCENES).map(parseNote)
}

export { KIND_LABEL }
