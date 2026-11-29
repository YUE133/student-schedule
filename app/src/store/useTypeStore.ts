import { create } from 'zustand'

/**
 * 阅读偏好：字号 / 字重 / 文字颜色。
 *
 * 三档都**不重渲染任何组件** —— 全站的字号写在 rem 里、颜色和字重写在 CSS 变量里
 * （见 `styles/index.css` 的 :root 与 data-tone / data-size / data-weight 三组规则），
 * 这里只做两件事：换掉 `<html>` 上的属性，存进 localStorage。
 *
 * ⚠️ 三组档位名在本文件、`styles/index.css` 的属性选择器、`index.html` 的首屏
 *    脚本**各有一份副本**，改要一起改（和 data-glass / data-bg 是同一个约定）。
 * ⚠️ 属性是**无条件写全**的：CSS 里那几条是 `html[data-size='sm']` 这种属性选择器，
 *    不写就等于没有这一档的概念，冷启动时首屏会先按默认档画一帧再跳。
 */

export type TypeSize = 'sm' | 'md' | 'lg'
export type TypeWeight = 'normal' | 'medium' | 'bold'
export type TypeTone = 'green' | 'black' | 'gray'

const SIZE_KEY = 'qf-size'
const WEIGHT_KEY = 'qf-weight'
const TONE_KEY = 'qf-tone'

/** 默认档 = 现在线上跑的那一套，所以「没存过」和「存过 standard」视觉完全一致 */
const DEFAULT_SIZE: TypeSize = 'md'
const DEFAULT_WEIGHT: TypeWeight = 'normal'
const DEFAULT_TONE: TypeTone = 'green'

/** 给设置页那三个分段控件用。三组都按「从小到大 / 从浅到深」排 */
export const TYPE_SIZES: { value: TypeSize; label: string }[] = [
  { value: 'sm', label: '小' },
  { value: 'md', label: '标准' },
  { value: 'lg', label: '大' },
]

export const TYPE_WEIGHTS: { value: TypeWeight; label: string }[] = [
  { value: 'normal', label: '常规' },
  { value: 'medium', label: '偏粗' },
  { value: 'bold', label: '更粗' },
]

/**
 * 文字颜色三档。
 *
 * ⚠️ `swatch` 是 `styles/index.css` 里 `--qf-ink` 的**第四份副本**（另外三份：
 *    index.css 的 :root 与 data-tone 三条规则）。它只给设置页那个色点用 ——
 *    没有它，用户得先点一下才能知道「墨黑」长什么样。改色值时这里要跟着改。
 */
const TONE_SWATCH: Record<TypeTone, string> = {
  green: '#1E2B27',
  black: '#141416',
  gray: '#3C4240',
}

export const TYPE_TONES: { value: TypeTone; label: string; desc: string; swatch: string }[] = [
  { value: 'green', label: '竹绿', desc: '近黑带一点墨绿，原来的样子', swatch: TONE_SWATCH.green },
  { value: 'black', label: '墨黑', desc: '更黑更中性，对比最强', swatch: TONE_SWATCH.black },
  { value: 'gray', label: '石灰', desc: '整体偏灰，看着最柔和', swatch: TONE_SWATCH.gray },
]

function oneOf<T extends string>(v: unknown, all: T[], fallback: T): T {
  return all.includes(v as T) ? (v as T) : fallback
}

/** localStorage 在隐私模式下会抛异常，读写一律包一层（照 useGlassStore 的惯例） */
function read<T extends string>(key: string, all: T[], fallback: T): T {
  try {
    return oneOf(localStorage.getItem(key), all, fallback)
  } catch {
    return fallback
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* 存不了就退化成「刷新回到默认档」 */
  }
}

function apply(patch: Partial<Record<'size' | 'weight' | 'tone', string>>): void {
  const root = document.documentElement
  if (patch.size) root.dataset.size = patch.size
  if (patch.weight) root.dataset.weight = patch.weight
  if (patch.tone) root.dataset.tone = patch.tone
}

interface TypeState {
  size: TypeSize
  weight: TypeWeight
  tone: TypeTone
  setSize: (v: TypeSize) => void
  setWeight: (v: TypeWeight) => void
  setTone: (v: TypeTone) => void
}

// 模块加载时先对齐一次。正常路径上 index.html 的首屏脚本已经写过了，这里是兜底
//（同 useGlassStore 的理由：那段脚本万一被拦掉，控件显示和实际效果就会对不上）
const initSize = read(SIZE_KEY, ['sm', 'md', 'lg'], DEFAULT_SIZE)
const initWeight = read(WEIGHT_KEY, ['normal', 'medium', 'bold'], DEFAULT_WEIGHT)
const initTone = read(TONE_KEY, ['green', 'black', 'gray'], DEFAULT_TONE)
apply({ size: initSize, weight: initWeight, tone: initTone })

export const useTypeStore = create<TypeState>()((set) => ({
  size: initSize,
  weight: initWeight,
  tone: initTone,

  setSize: (v) => {
    apply({ size: v })
    write(SIZE_KEY, v)
    set({ size: v })
  },
  setWeight: (v) => {
    apply({ weight: v })
    write(WEIGHT_KEY, v)
    set({ weight: v })
  },
  setTone: (v) => {
    apply({ tone: v })
    write(TONE_KEY, v)
    set({ tone: v })
  },
}))
