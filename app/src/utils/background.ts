/**
 * 用户自定义背景：色彩运算 + 照片预处理。
 *
 * 这个模块**不碰 store、不碰 DOM 结构**，只有纯函数加一次 32x32 的 2D canvas 采样。
 * 好处是它能被单独验证 —— 和 `glx-preview` 那套探针同源，数字对不上时能一眼看出
 * 是哪一层的错。
 *
 * ## 为什么需要「自动保底」，保的又是什么
 *
 * 卡片上的次要文字是 `.text-muted`（#7C877F），相对亮度 L≈0.231。要保住 WCAG AA
 * 的 3:1，卡片背后的**复合亮度**必须 ≥0.79。现状写实档的 `--glass-tint` 是 0.42 的白，
 * `index.css:215-218` 的注释自己写着「只有 3.1:1，勉强够」—— 它是铺在**纯纸色**上
 * 刚好够的。
 *
 * 照片什么亮度都有，铺上去就会击穿这条线。所以这里反解一个底膜 `tint`，并且在
 * 照片太暗、底膜顶到硬上限仍然不够时，**自动把浓度压回去**。这就是「自动保底 +
 * 用户滑块」里保底的那一半，滑块只负责在保底之上做减法不做加法。
 *
 * ## 两个必须守住的约定
 *
 * 1. **合成一律在 sRGB 空间做，不能在线性光里做。** 浏览器的 CSS 背景合成、canvas
 *    的 `drawImage`，全都在 gamma 编码后的空间里逐通道插值。用线性光算会和真实观感
 *    对不上 —— 而这里算出来的数是要直接写进 CSS 的。
 * 2. **纸色只有这一份。** `PAPER_RGB` 既是照片上面那层「宣纸纱」的颜色，也是 shader
 *    里 `uPaper` 的值。分两处写迟早会漂，漂了的表现是「柔和档和写实档的背景不是
 *    一个色」，肉眼极难定位。
 */

import { compress, loadImage, shrink } from './image'

/* ────────────────────────────── 色板 ────────────────────────────── */

/**
 * 与 `tailwind.config.js` 的 colors 一一对应，改色板要两边一起改。
 *
 * ⚠️ 这四个常量原来住在 `glx/engine.ts` 里。搬到这儿是因为 `PAPER_RGB` 现在有两个
 *    身份（shader 的 uPaper + 照片上面那层纱），必须和下面的算法共用同一个值。
 */
export const PAPER_RGB = [247 / 255, 245 / 255, 239 / 255]
export const INK_RGB = [30 / 255, 43 / 255, 39 / 255]
export const MOSS_RGB = [47 / 255, 107 / 255, 87 / 255]
export const CINNABAR_RGB = [181 / 255, 67 / 255, 47 / 255]

/* ────────────────────────────── 色彩运算 ────────────────────────────── */

/** sRGB 分量（0..1）→ 线性光。WCAG 2.x 的定义，分段常数逐字实现。 */
function lin(v: number): number {
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
}

/** sRGB 三通道（各 0..1）→ 相对亮度 */
export function relLuma(c: readonly number[]): number {
  return 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2])
}

/** WCAG 对比度。两个入参都是相对亮度。 */
export function contrast(l1: number, l2: number): number {
  const hi = Math.max(l1, l2)
  const lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}

/**
 * sRGB 逐通道 alpha 合成：`src` 以不透明度 `a` 盖在 `dst` 上。
 *
 * ⚠️ 刻意**不**转线性光，见文件顶部第 1 条约定。
 */
export function over(src: readonly number[], a: number, dst: readonly number[]): number[] {
  return [
    src[0] * a + dst[0] * (1 - a),
    src[1] * a + dst[1] * (1 - a),
    src[2] * a + dst[2] * (1 - a),
  ]
}

/** `#RRGGBB` → 三个 0..1 的通道 */
export function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/* ────────────────────────────── 保底反解 ────────────────────────────── */

const WHITE_RGB = [1, 1, 1]

/** `.text-muted` #7C877F 的相对亮度 —— 全站次要文字的保底对象。 */
const LUMA_MUTED = relLuma([0x7c / 255, 0x87 / 255, 0x7f / 255])

/** 保底目标：复合亮度 ≥0.82，对 text-muted 约 3.1:1（AA 门槛是 3:1，留一线余量）。 */
const TARGET_LUMA = 0.82

/** 底膜白不透明度的硬上限。再高卡片就成一块死白，玻璃感全没了。 */
const TINT_MAX = 0.9

export interface PhotoSolve {
  /** 卡片底膜的白 alpha（已按保底抬高） */
  tint: number
  /** **实际生效**的照片浓度 —— 底膜顶到上限仍不够亮时，会低于用户设定的值 */
  veil: number
  /** 这组值下 `text-muted` 与其后方玻璃的对比度，直接拿去显示给用户看 */
  contrast: number
}

/**
 * 反解照片模式下的底膜与浓度。
 *
 * 背景的构成和 WebGL 那边 `mix(col, mix(photo, uPaper, 0.12), uVeil)` 一一对应，
 * 只是这里把「宣纸纱」简化成一层纯色（两端都是近似，取的是同一个浓度系数）：
 *
 *     bg  = 照片 over (纸色, 1-veil)     ← 照片被 (1-veil) 的纸色纱罩住
 *     see = 白   over (bg,   tint)       ← 卡片底膜
 *
 * @param mean    照片的平均色（sRGB 各通道 0..1），来自 `prepareBackground`
 * @param veil    用户设定的浓度
 * @param cssBase 当前档位原本的 `--glass-tint` alpha。底膜只抬不降 —— 照片比纸暗
 *                时才需要它，比纸亮时沿用小得多的档位基准，玻璃感才留得住。
 *
 * ⚠️ **三档解出来的 `tint` 常常是同一个数，这不是 bug。** 保底解的是「复合亮度
 *    够不够」，解出来的绝对白膜量本来就与档位无关；`cssBase` 只在这条底线**比它
 *    更低**时才改写结果。所以照片越暗三档越趋同（读数上表现为 `extra` 各不相同、
 *    但 `tint` 一样），照片越亮三档越分明。语义是对的：**安全时保留档位性格，
 *    不安全时一律按底线来**。要判断有没有真的重算，看 `extra` 而不是 `tint`。
 */
export function solvePhoto(mean: readonly number[], veil: number, cssBase: number): PhotoSolve {
  /** 给定浓度，反解出「刚好够亮」的底膜（下限是档位基准，上限是死白） */
  const filmFor = (v: number): number => {
    const bg = over(PAPER_RGB, 1 - v, mean)
    let lo = 0
    let hi = 1
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) * 0.5
      if (relLuma(over(WHITE_RGB, mid, bg)) >= TARGET_LUMA) hi = mid
      else lo = mid
    }
    return Math.min(TINT_MAX, Math.max(cssBase, hi))
  }

  let v = veil
  let tint = filmFor(v)

  if (tint >= TINT_MAX - 1e-3) {
    /*
     * 底膜顶到上限还是不够亮 —— 说明照片本身太暗（比如夜景），靠加白已经救不回来，
     * 再加卡片就成一张不透光的白纸。这时只能把浓度压回去，二分找「底膜刚好够用」
     * 的最大浓度。`filmFor` 对 v 单调递增，所以二分成立。
     */
    let lo = 0
    let hi = v
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) * 0.5
      if (filmFor(mid) >= TINT_MAX - 1e-3) hi = mid
      else lo = mid
    }
    v = lo
    tint = filmFor(v)
  }

  const bg = over(PAPER_RGB, 1 - v, mean)
  return {
    tint,
    veil: v,
    contrast: contrast(relLuma(over(WHITE_RGB, tint, bg)), LUMA_MUTED),
  }
}

/* ────────────────────────────── 照片预处理 ────────────────────────────── */

export interface PreparedBackground {
  /** 压缩后的 dataURL —— WebGL 和 CSS 两条路都用它 */
  src: string
  /** 32x32 采样的平均色（sRGB 各通道 0..1），只用于算底膜，不参与渲染 */
  mean: [number, number, number]
  /** 原图宽高比。这里算好存下来，省得每次重算底膜都要把图解码一遍 */
  aspect: number
}

/** localStorage 里单张图的字符数上限。总配额约 5MB，留足余量给别的键。 */
const MAX_CHARS = 1_400_000

/**
 * 文件 → 可直接落盘的背景。
 *
 * 两级压缩：先 1600px/0.82（手机直出 4~8MB → 约 300KB），仍然超限就退到
 * 1280px/0.75；再超就抛错让调用方 toast —— 宁可让用户换一张，也不要把
 * localStorage 撑爆（撑爆的表现是**整个应用的其它设置一起丢**）。
 */
export async function prepareBackground(file: File): Promise<PreparedBackground> {
  let src = await compress(file, 1600, 0.82)
  if (src.length > MAX_CHARS) src = await shrink(src, 1280, 0.75)
  if (src.length > MAX_CHARS) throw new Error('图片太大，换一张小一点的再试')

  const img = await loadImage(src)
  const aspect = img.width > 0 && img.height > 0 ? img.width / img.height : 1

  const N = 32
  const cv = document.createElement('canvas')
  cv.width = N
  cv.height = N
  const ctx = cv.getContext('2d', { willReadFrequently: true })
  // 拿不到 2D 上下文就退回纸色当均值 —— 等于不抬底膜，是最保守的退化方向
  if (!ctx) return { src, mean: [...PAPER_RGB] as [number, number, number], aspect }

  // 缩成正方形会把宽高比压扁，这里只要平均色，无所谓
  ctx.drawImage(img, 0, 0, N, N)
  const d = ctx.getImageData(0, 0, N, N).data
  let r = 0
  let g = 0
  let b = 0
  for (let i = 0; i < d.length; i += 4) {
    r += d[i]
    g += d[i + 1]
    b += d[i + 2]
  }
  const n = d.length / 4
  return { src, mean: [r / n / 255, g / n / 255, b / n / 255], aspect }
}

/* ────────────────────────────── 内置预设 ────────────────────────────── */

export type BgPresetId = 'cyan' | 'cinnabar' | 'lotus'

/**
 * 一份调色板。字段直接喂给 `BG_FRAG` 的三个颜色 uniform，所以用 `Float32List`。
 */
export interface BgPalette {
  /** 宣纸底色 → uPaper */
  paper: Float32List
  /** 主色斑（青）→ uMoss */
  moss: Float32List
  /** 次色斑（朱）→ uCinnabar */
  cinnabar: Float32List
}

export interface BgPreset extends BgPalette {
  id: BgPresetId
  label: string
  /** 同一份底色的 CSS 写法 —— 柔和档 / 无 WebGL2 时 `.bg-photo` 用它兜底 */
  paperCss: string
  desc: string
}

/**
 * 预设 = 纯程序化的配色变体，**完全不碰照片那条分支**，只换三个颜色 uniform。
 *
 * 这么做有三个白捡的好处：零资源、天然落在既有色板里、天然在需求文档 4.1 那条
 * 「避免高饱和色块」的 8% 对比预算之内 —— 所以它**不需要** veil / tint 那套保底机制，
 * 也就零风险。
 *
 * 三个色都是「纸色 + 一点点倾向」，不是饱和色。改动时守住这条。
 */
export const PRESETS: BgPreset[] = [
  {
    id: 'cyan',
    label: '淡青',
    paperCss: '#F2F5F3',
    moss: hexToRgb('#2F6B57'),
    cinnabar: hexToRgb('#7C8C84'), // 朱色往青灰压，整体偏冷
    paper: hexToRgb('#F2F5F3'),
    desc: '底色偏冷，青雾更显',
  },
  {
    id: 'cinnabar',
    label: '淡朱',
    paperCss: '#F8F3EF',
    moss: hexToRgb('#6B7A5F'), // 青斑往暖里压
    cinnabar: hexToRgb('#B5432F'),
    paper: hexToRgb('#F8F3EF'),
    desc: '底色微暖，朱砂更透',
  },
  {
    id: 'lotus',
    label: '藕荷',
    paperCss: '#F6F2F5',
    moss: hexToRgb('#5F5A78'),
    cinnabar: hexToRgb('#A8557A'),
    paper: hexToRgb('#F6F2F5'),
    desc: '底色泛紫，清淡里带一点艳',
  },
]

/** 默认调色板 = 现在的宣纸，也就是「宣纸原味」那一档。 */
export const DEFAULT_PALETTE: BgPalette = {
  paper: PAPER_RGB,
  moss: MOSS_RGB,
  cinnabar: CINNABAR_RGB,
}
