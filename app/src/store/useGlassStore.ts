import { create } from 'zustand'

/**
 * 液态玻璃的质感档位（参照 vivo OriginOS 7 的三档：写实 / 自然 / 柔和）。
 *
 * 切档**不重渲染任何组件**：玻璃的所有参数都在 CSS 变量里
 * （`styles/index.css` 的三档变量块），这里只做两件事 ——
 *   1. 换掉 `<html data-glass="…">`，样式整组立刻切换
 *   2. 存进 localStorage，下次冷启动由 `index.html` 的内联脚本在首屏渲染前读回来
 *
 * ⚠️ 三个档位名在这里、`styles/index.css` 的三档变量块、`index.html` 的定档脚本
 *    各有一份副本，改要一起改。
 */

export type GlassTier = 'vivid' | 'natural' | 'soft'

const STORAGE_KEY = 'qf-glass'

/** 默认写实档（用户定的）。写成 :root 的默认值，所以「没这个属性」也是写实档。 */
const DEFAULT_TIER: GlassTier = 'vivid'

/** 给「我的 → 外观质感」那个三格分段控件用。顺序 = 从强到弱。 */
export const GLASS_TIERS: { value: GlassTier; label: string; desc: string }[] = [
  { value: 'vivid', label: '写实', desc: '通透、高光最亮' },
  { value: 'natural', label: '自然', desc: '磨砂乳白，日常耐看' },
  { value: 'soft', label: '柔和', desc: '最省电，不带高光' },
]

function isTier(v: unknown): v is GlassTier {
  return v === 'vivid' || v === 'natural' || v === 'soft'
}

/** localStorage 在隐私模式下会抛异常，读写一律包一层（照 api/http.ts 的惯例） */
function read(): GlassTier {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return isTier(v) ? v : DEFAULT_TIER
  } catch {
    return DEFAULT_TIER
  }
}

function write(tier: GlassTier): void {
  try {
    localStorage.setItem(STORAGE_KEY, tier)
  } catch {
    /* 存不了就算了，退化成「刷新回到默认档」 */
  }
}

/** 走 WebGL 玻璃的档位。柔和档整个不启动 canvas（回到纯 CSS 玻璃）。 */
const GLX_TIERS: GlassTier[] = ['vivid', 'natural']

/**
 * 把档位写到 <html> 上 —— CSS 的三档变量全靠这个属性命中。
 *
 * 同时写 `data-glx-want`：这是**期望**状态，只说明用户选了什么档，**不代表**
 * WebGL 真的跑起来了。真正生效的 `data-glx="on"` 由 `GlassCanvas` 在引擎画出
 * 第一帧之后才写。这两者分离是全案的安全底线 —— 中间任何一步失败（无 WebGL2、
 * shader 编译不过、上下文丢失），卡片都稳稳停在原来的 CSS 玻璃上，绝不会出现
 * 「背景已经透明了，但背后什么都没有」。
 *
 * ⚠️ CSS 只读 `data-glx`，任何时候都不要去读 want。
 */
function applyTier(tier: GlassTier): void {
  const root = document.documentElement
  root.dataset.glass = tier
  root.dataset.glxWant = GLX_TIERS.includes(tier) ? 'on' : 'off'
}

// 模块加载时先对齐一次。正常路径上 index.html 的内联脚本已经写过了，这里是
// 兜底：万一那段脚本被 CSP 拦掉（属性没写上、CSS 停在默认的写实档），
// 而 localStorage 里存的是「柔和」，控件显示和实际效果就会对不上。
const initial = read()
applyTier(initial)

interface GlassState {
  tier: GlassTier
  setTier: (tier: GlassTier) => void
}

export const useGlassStore = create<GlassState>()((set) => ({
  tier: initial,

  setTier: (tier) => {
    applyTier(tier)
    write(tier)
    set({ tier })
  },
}))
