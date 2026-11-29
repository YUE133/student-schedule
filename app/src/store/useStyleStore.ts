import { create } from 'zustand'

/**
 * 界面风格的整套切换（2026-10 大版本）。
 *
 * 两套风格**同时在**，用户自己选：
 *
 *   - `classic`「经典」—— 现在线上这套：宣纸米白 + 竹绿 + 液态玻璃
 *   - `fresh`「清新」—— 新的一套：纯白卡片、更年轻的主色、去掉路线与善举
 *
 * ## 为什么是一层 data-style 而不是两套组件
 *
 * 换风格只改 `<html data-style="…">`，配色、圆角、玻璃的开关全由 CSS 变量和
 * 属性选择器接管（见 `styles/fresh.css`）。组件一个都不重渲染 —— 这和现有的
 * 「质感三档」「字号三档」是同一种做法，改一个属性整站一起变。
 *
 * 组件**确实要分叉**的地方只有两处，它们读的是 `style` 本身，不是 CSS：
 *   1. 底部 Tab 的项数（清新版没有「路线」「善举」）—— AppShell 的 tabsFor()
 *   2. 底部 Tab 的造型（清新版是实心白胶囊，经典版是玻璃胶囊）—— FreshTabBar
 *
 * ## 首屏
 *
 * `index.html` 里有一段**阻塞脚本**在样式表之前把 `data-style` 写上去。
 * 不这么做的话，选了清新版的用户每次冷启动都会先闪一帧经典版（宣纸色、玻璃卡），
 * 再跳成白色 —— 比不加这个功能还难受。
 *
 * ⚠️ 档位名在这里、`index.html` 的定档脚本、`styles/fresh.css` 的属性选择器
 *    三处各有一份，改要一起改（同 data-glass / data-bg / data-size 的约定）。
 */

export type UiStyle = 'classic' | 'fresh'

const STORAGE_KEY = 'qf-style'

/** 默认经典版。不加 `data-style` 属性时 CSS 走的也是经典版，两边一致。 */
const DEFAULT_STYLE: UiStyle = 'classic'

export const UI_STYLES: { value: UiStyle; label: string; desc: string }[] = [
  { value: 'classic', label: '经典', desc: '宣纸米白、竹绿点缀，卡片是液态玻璃' },
  { value: 'fresh', label: '清新', desc: '纯白卡片、青绿主色，更轻快，去掉路线和善举' },
]

function isStyle(v: unknown): v is UiStyle {
  return v === 'classic' || v === 'fresh'
}

/** localStorage 在隐私模式下会抛，读写一律包一层（照 useGlassStore 的惯例） */
function read(): UiStyle {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    return isStyle(v) ? v : DEFAULT_STYLE
  } catch {
    return DEFAULT_STYLE
  }
}

function write(style: UiStyle): void {
  try {
    localStorage.setItem(STORAGE_KEY, style)
  } catch {
    /* 存不了就算了，退化成「刷新回到经典版」 */
  }
}

/**
 * 把风格写到 `<html>` 上 —— CSS 整套变量全靠这个属性命中。
 *
 * ⚠️ 写的是**属性本身**，经典版也照写（`data-style="classic"`），不靠「属性不存在」
 *    来表达经典版。两个原因：
 *      1. 属性选择器只有写成 `[data-style]` 才命中，缺属性会让「经典」那一组规则
 *         悄悄失效，日后加规则时极难发现；
 *      2. 和 data-glass / data-tone 的既有写法保持一致，排查时一眼能看出当前档。
 */
export function applyStyle(style: UiStyle): void {
  document.documentElement.dataset.style = style
}

// 模块加载时对齐一次（正常路径上 index.html 已经写过了，这里是兜底）
applyStyle(read())

interface StyleState {
  style: UiStyle
  /**
   * 切换风格。
   *
   * ⚠️ 这里**只**改属性和存储，不做动画 —— 粒子消逝那一下是 UI 层的事
   *    （见 components/StyleSwitcher.tsx），换肤本身必须能在任何地方被调用。
   */
  setStyle: (style: UiStyle) => void
}

export const useStyleStore = create<StyleState>()((set) => ({
  style: read(),

  setStyle: (style) => {
    applyStyle(style)
    write(style)
    set({ style })
  },
}))

/** 给非 React 的地方读当前风格（比如 GlassCanvas 判断要不要停掉 WebGL）。 */
export function currentStyle(): UiStyle {
  return useStyleStore.getState().style
}
