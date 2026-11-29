import { create } from 'zustand'
import {
  DEFAULT_PALETTE,
  PRESETS,
  prepareBackground,
  solvePhoto,
  type BgPalette,
  type BgPresetId,
} from '../utils/background'
import { useGlassStore, type GlassTier } from './useGlassStore'
import { useToastStore } from './useToastStore'

/**
 * 用户自定义背景。
 *
 * 和 `useGlassStore` 是**正交**的两件事：那个决定「玻璃用哪一档质感」，这个决定
 * 「玻璃背后铺什么」。所以它**不参与** `data-glx` 的判断 —— 背景换成照片不会让
 * 玻璃多亮一分，玻璃掉了也不影响背景显示。两者唯一的交汇在这一个点上：照片模式下
 * 的底膜要按当前档位的基准来抬，所以下面订阅了 useGlassStore 的档位变化。
 *
 * ## 三层分工
 *
 *   store（本文件）   状态 + 持久化 + **算**出该用多少底色/底膜/浓度
 *   CSS 变量          `--bg-photo` / `--bg-veil` / `--glass-tint` —— 没有 WebGL2、
 *                     柔和档、上下文丢失时全靠它兜底
 *   engine            照片进 shader 做折射 —— 有 WebGL2 且非柔和档时走这条
 *
 * 两条路必须看到**同一张图、同一个浓度**，否则切档时会「跳」一下。所以有浓度被
 * 保底压低时，压低后的值同时写进 CSS 和 engine（都从下面的 `applied` 取）。
 */

export type BgKind = 'paper' | 'preset' | 'photo'

/** 浓度滑块的取值范围。下限不是 0 —— 拖到 0 等于关掉照片，不如直接选「宣纸原味」。 */
export const VEIL_MIN = 0.15
export const VEIL_MAX = 0.85
export const VEIL_DEFAULT = 0.45

/**
 * 三档的 CSS 底膜基准，对应 `index.css` 三档变量块里的 `--glass-tint`。
 *
 * ⚠️ 改 index.css 时要一起改。这和「档位名在 index.html / index.css / store 各有一份」
 *    是同一类约定。之所以不去 `getComputedStyle` 读：读到的会是**上一次 apply 写下的
 *    内联值**（内联特异性高于档位变量块），切档时会拿到照片模式自己写的那个数，
 *    越算越偏。一张写死的表反而是唯一稳的。
 */
const CSS_TINT_BASE: Record<GlassTier, number> = { vivid: 0.42, natural: 0.58, soft: 0.72 }

/** 同上，对应 `--glass-bar-tint`。导航层底下有内容穿过，基准本来就更高。 */
const BAR_TINT_BASE: Record<GlassTier, number> = { vivid: 0.6, natural: 0.74, soft: 0.88 }

const STORAGE_KEY = 'qf-bg'

/* ────────────────────────────── 状态 ────────────────────────────── */

/** 落盘的那份。刻意做小 —— 照片的 dataURL 是唯一的大头。 */
interface Snapshot {
  kind: BgKind
  presetId: BgPresetId | null
  /** 照片的 dataURL */
  src: string | null
  /** **用户设定**的浓度（不是生效值） */
  veil: number
  /** 照片平均色。存下来是为了 apply 能同步跑，不必每次都把图解码一遍 */
  mean: [number, number, number] | null
}

/**
 * 算好的一层，给引擎用。CSS 那一侧在 `writeCss` 里就地写掉了，不经过这里。
 */
export interface BgApplied {
  kind: BgKind
  src: string | null
  /** **实际生效**的浓度，可能被保底压到用户设定值以下 */
  veil: number
  /** 要在档位基准上额外抬的底膜量 */
  extraTint: number
  /** 当前调色板（预设换色走它） */
  palette: BgPalette
  /** text-muted 与玻璃的对比度。0 表示非照片模式，无意义 */
  contrast: number
  /** 内部用：CSS 两层的最终 alpha */
  cssTint: number
  barTint: number
}

const EMPTY: BgApplied = {
  kind: 'paper',
  src: null,
  veil: 0,
  extraTint: 0,
  palette: DEFAULT_PALETTE,
  contrast: 0,
  cssTint: 0,
  barTint: 0,
}

const clampVeil = (v: unknown): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : VEIL_DEFAULT
  return Math.min(VEIL_MAX, Math.max(VEIL_MIN, n))
}

/**
 * 从 store 里摘出要落盘的那五个字段。
 *
 * 不用 `{ ...get(), veil }` 偷懒：那样会把 `applied` 和几个 action 函数一起卷进
 * `Snapshot`，再被 `set()` 原样写回 state —— 不出错，但之后每次读 `Snapshot` 都得
 * 先排除掉一批不该在里面的东西，得不偿失。
 */
const snap = (s: Snapshot): Snapshot => ({
  kind: s.kind,
  presetId: s.presetId,
  src: s.src,
  veil: s.veil,
  mean: s.mean,
})

/* ────────────────────────────── 持久化 ────────────────────────────── */

/**
 * localStorage 在隐私模式下会抛，读一律包一层（照 `api/http.ts` 的惯例）。
 * 更要紧的是**校验**：这份数据是用户可改的，还得防住「上一版写进去的旧结构」——
 * 任何一项对不上就退回宣纸原味，绝不半信半疑地用一个残缺状态。
 */
function read(): Snapshot {
  const fallback: Snapshot = { kind: 'paper', presetId: null, src: null, veil: VEIL_DEFAULT, mean: null }
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return fallback
    const o = JSON.parse(raw) as Partial<Snapshot>
    if (o.kind === 'photo' && typeof o.src === 'string' && o.src && Array.isArray(o.mean) && o.mean.length === 3) {
      return { ...fallback, kind: 'photo', src: o.src, mean: o.mean as [number, number, number], veil: clampVeil(o.veil) }
    }
    if (o.kind === 'preset' && PRESETS.some((p) => p.id === o.presetId)) {
      return { ...fallback, kind: 'preset', presetId: o.presetId as BgPresetId }
    }
    return fallback
  } catch {
    return fallback
  }
}

/** @returns 有没有真的写进去。照片撑爆配额时是 false —— 调用方要据此提示用户。 */
function write(s: Snapshot): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s))
    return true
  } catch {
    return false
  }
}

let veilWriteTimer: ReturnType<typeof setTimeout> | undefined

/**
 * 浓度滑块的写盘**防抖**。
 *
 * `<input type="range">` 的每次 `input` 事件都会走到 `setVeil`，而落盘要把整张
 * 照片的 dataURL（约 300KB）序列化一遍再写进 localStorage —— 每拖一格做一次，
 * 滑块会明显发涩。别的动作（上传、移除、换预设）都是一次性的，直接写。
 */
function writeVeilLater(s: Snapshot): void {
  if (veilWriteTimer !== undefined) clearTimeout(veilWriteTimer)
  veilWriteTimer = setTimeout(() => {
    veilWriteTimer = undefined
    write(s)
  }, 400)
}

/* ────────────────────────────── 推导 + 落 CSS ────────────────────────────── */

/**
 * 从快照推出生效值。**唯一**会调 `solvePhoto` 的地方 —— 让 CSS 和 engine 都从
 * 同一个 `BgApplied` 取值，就不会出现「柔和档看到的浓度和写实档不一样」。
 */
function derive(s: Snapshot): BgApplied {
  const tier = useGlassStore.getState().tier

  if (s.kind === 'preset') {
    const p = PRESETS.find((x) => x.id === s.presetId)
    return { ...EMPTY, kind: 'preset', palette: p ?? DEFAULT_PALETTE }
  }

  if (s.kind === 'photo' && s.src && s.mean) {
    const base = CSS_TINT_BASE[tier]
    const solved = solvePhoto(s.mean, s.veil, base)
    const extra = solved.tint - base
    return {
      kind: 'photo',
      src: s.src,
      veil: solved.veil,
      extraTint: extra,
      palette: DEFAULT_PALETTE,
      contrast: solved.contrast,
      cssTint: solved.tint,
      barTint: Math.min(0.96, BAR_TINT_BASE[tier] + extra),
    }
  }

  return EMPTY
}

/** 当前已经写进 `--bg-photo` 的那个 dataURL。用来跳过重复的大字符串写入。 */
let cssSrc: string | null = null

/**
 * 把结果写进 `<html>` 的内联样式。CSS 侧全靠这几个变量。
 *
 * ⚠️ `--glass-tint` / `--glass-bar-tint` 是**内联**的，特异性高于 `index.css` 里
 *    三档变量块。所以离开照片模式时**必须 `removeProperty`** 把它们还回去 ——
 *    否则用户切到写实/自然档时，底膜会永久停在照片模式算出来的那个值上，
 *    而界面上找不到任何地方能把它改回来。
 */
function writeCss(s: Snapshot, a: BgApplied): void {
  const root = document.documentElement
  const st = root.style
  root.dataset.bg = s.kind

  const preset = s.kind === 'preset' ? PRESETS.find((p) => p.id === s.presetId) : undefined
  st.setProperty('--bg-base', preset ? preset.paperCss : 'transparent')

  if (a.kind === 'photo' && a.src) {
    /*
     * ⚠️ 只在**换了图**的时候才重写 --bg-photo。这个值是整个 dataURL（约 300KB），
     *    而拖浓度滑块会高频走到这里 —— 每帧让浏览器去解析、比较一个 300KB 的字符串
     *    是实打实的开销，滑块会发涩。其余几个变量都是几个字节，随便写。
     */
    if (a.src !== cssSrc) {
      // dataURL 的字符集（base64 + `data:image/jpeg;base64,` 前缀）不含引号和括号，包一层引号即可
      st.setProperty('--bg-photo', `url("${a.src}")`)
      cssSrc = a.src
    }
    // toFixed(3)：这些是浮点算出来的，不收一下会写进 `0.77583932` 这种值 ——
    // 不影响渲染，但 DOM 里看着像有 bug，排查时会白白多花时间
    st.setProperty('--bg-veil', (1 - a.veil).toFixed(3))
    st.setProperty('--glass-tint', `rgba(255, 255, 255, ${a.cssTint.toFixed(3)})`)
    st.setProperty('--glass-bar-tint', `rgba(247, 245, 239, ${a.barTint.toFixed(3)})`)
  } else {
    if (cssSrc !== null) {
      st.removeProperty('--bg-photo')
      cssSrc = null
    }
    st.removeProperty('--bg-veil')
    st.removeProperty('--glass-tint')
    st.removeProperty('--glass-bar-tint')
  }
}

/* ────────────────────────────── store ────────────────────────────── */

interface BgState extends Snapshot {
  /** 算好的、给引擎和 UI 用的那一层 */
  applied: BgApplied
  /** null = 回到「宣纸原味」 */
  setPreset: (id: BgPresetId | null) => void
  /** 失败会自行 toast，不会 reject —— 调用方 `void setPhoto(f)` 即可 */
  setPhoto: (file: File) => Promise<boolean>
  setVeil: (v: number) => void
  clear: () => void
}

const initial = read()

export const useBackgroundStore = create<BgState>()((set, get) => {
  /** 一次性把「写 CSS + 更新 state」做完，任何入口都走它 */
  const commit = (next: Snapshot): void => {
    const applied = derive(next)
    writeCss(next, applied)
    set({ ...next, applied })
  }

  return {
    ...initial,
    applied: derive(initial),

    setPreset: (id) => {
      const next: Snapshot = id
        ? { kind: 'preset', presetId: id, src: null, veil: VEIL_DEFAULT, mean: null }
        : { kind: 'paper', presetId: null, src: null, veil: VEIL_DEFAULT, mean: null }
      commit(next)
      write(next)
    },

    setPhoto: async (file) => {
      try {
        const prepared = await prepareBackground(file)
        const next: Snapshot = {
          kind: 'photo',
          presetId: null,
          src: prepared.src,
          veil: VEIL_DEFAULT,
          mean: prepared.mean,
        }
        commit(next)
        /*
         * 写盘失败（配额满）不回滚 —— 本次会话里照片照常显示，只是刷新就没了。
         * 这时候提示要说清楚，否则用户会以为「设好了」，下次打开发现变回宣纸。
         */
        if (!write(next)) useToastStore.getState().push('浏览器存储空间不足，这张背景刷新后会丢失')
        return true
      } catch (e) {
        useToastStore.getState().push(e instanceof Error ? e.message : '图片处理失败')
        return false
      }
    },

    setVeil: (v) => {
      const next: Snapshot = { ...snap(get()), veil: clampVeil(v) }
      commit(next)
      writeVeilLater(next)
    },

    clear: () => {
      const next: Snapshot = { kind: 'paper', presetId: null, src: null, veil: VEIL_DEFAULT, mean: null }
      commit(next)
      // 清干净：照片的 dataURL 占了绝大部分体积，留着会一直压着配额
      try {
        localStorage.removeItem(STORAGE_KEY)
      } catch {
        /* 清不掉就算了，下次 read() 会拿到 'paper' 那份 */
      }
    },
  }
})

/** 模块加载时先对齐一次 —— `index.html` 的内联脚本已经写过一遍（首屏不闪），这里是兜底 */
writeCss(initial, derive(initial))

/*
 * 档位变了要重算底膜。挂在模块级而不是组件里：背景的 CSS 变量和 GlassCanvas 的
 * 挂载/卸载无关，跟着组件的生命周期走会在 StrictMode 的双挂载里被拆掉一次。
 *
 * ⚠️ 这里会再 `set` 一次 state（`applied` 变了），从而触发 GlassCanvas 那边的背景
 *    订阅去重推给 engine。两条订阅串起来是**故意**的：档位 → 底膜 → engine，
 *    链路上只有一个地方算 `solvePhoto`。
 */
useGlassStore.subscribe(() => {
  const next = snap(useBackgroundStore.getState())
  const applied = derive(next)
  writeCss(next, applied)
  useBackgroundStore.setState({ applied })
})
