/**
 * glx 的挂载点。挂在整个路由之外（`App.tsx`），一个实例同时服务
 * `/login`、学生端 11 个页面和 `/admin/*`。
 *
 * 它负责把三个各自独立的部件缝在一起：
 *
 *   useGlassStore  ──档位──▶  GlassCanvas  ──setTier/resume──▶  engine（画）
 *                                 │
 *                                 └──collect/mark──▶  geometry（量 DOM）
 *
 * ## 两条硬规矩
 *
 * 1. **只在引擎真的跑起来之后才写 `data-glx='on'`。** 这个属性一写上，全站卡片的
 *    背景色就会变透明、blur 会被摘掉 —— 玻璃完全交给 canvas 画。要是写在 canvas
 *    出画之前，用户会看到一片「有边框没玻璃」的空壳。所以这里用 `resume()` 之后
 *    的下一帧（engine 的 rAF 回调注册在前，按注册顺序先执行）来写。
 *
 * 2. **引用计数而不是一次性标志。** StrictMode 会「挂载 → 卸载 → 再挂载」，
 *    用 `let started` 那种一次性标志会让第二次挂载跳过初始化；而第一次卸载时
 *    canvas 上的资源已经被拆了。这里两个方向都要能重来：refs 归零才停，
 *    回升就接着用 —— engine 实例跨这两次保留，shader 不会重编译。
 *
 * ## 第三件事：跟着 `.animate-rise` 跑
 *
 * 页面切换时 `.animate-rise` 会同时动 transform（translateY 6px）和 opacity，而
 * 卡片矩形是**含 transform** 量出来的。所以这边额外做两件事：采集时把当下的位移减掉
 * （`readRise().offset`），以及动画期间逐帧把真值喂给引擎（`pumpRise`），由
 * `animationstart` 事件触发。细节见下面 pumpRise 上方的说明。
 */

import { useEffect, useRef, useState } from 'react'
import { useBackgroundStore } from '../store/useBackgroundStore'
import { useGlassStore, type GlassTier } from '../store/useGlassStore'
import { useStyleStore } from '../store/useStyleStore'
import { createEngine, hasWebGL2, type GlxCard, type GlxEngine } from '../utils/glx/engine'
import { clearMarks, collectTargets, markTargets, readRise, watchLayout } from '../utils/glx/geometry'
import { loadImage } from '../utils/image'

/** `?glx=off` 的持久化键。优先级高于档位选择。 */
const FORCE_KEY = 'qf-glx-force'

/**
 * 读总开关。
 *
 * - `?glx=off` → 永久关掉（写进 localStorage），并返回 'off'
 * - `?glx=on`  → **清掉**之前的 off（而不是反过来强制开）。因为强制开会和
 *   「用户选了柔和档」直接打架，而人按下 `?glx=on` 想要的通常是「恢复默认」。
 * - 都没有 → 返回 localStorage 里的值
 *
 * localStorage 在隐私模式下会抛，照 `api/http.ts` 的惯例整个包住。
 */
function readForce(): 'on' | 'off' | null {
  try {
    const q = new URLSearchParams(window.location.search).get('glx')
    if (q === 'off') {
      localStorage.setItem(FORCE_KEY, 'off')
      return 'off'
    }
    if (q === 'on') {
      localStorage.removeItem(FORCE_KEY)
      return 'on'
    }
    return localStorage.getItem(FORCE_KEY) === 'off' ? 'off' : null
  } catch {
    return null
  }
}

/* ── 模块级单例。整个页面只有一个 canvas、一个 WebGL 上下文。 ── */

let engine: GlxEngine | null = null
let stopWatch: (() => void) | null = null
let unsubStore: (() => void) | null = null
let unsubBg: (() => void) | null = null
let unsubStyle: (() => void) | null = null
/** 监听器有没有挂上。和 engine 的生命周期分开 —— 见 attach() 里的说明。 */
let wired = false
let glxRaf = 0
/** 上下文丢失 / 编译失败之后置位，本页生命周期内不再重试 */
let failed = false

/** 把 canvas 的尺寸同步给引擎，再重新量一遍卡片。由 watchLayout 决定节奏。 */
let lastCollect = 0

function onLayoutDirty(): void {
  if (!engine) return
  const root = document.documentElement
  if (root.dataset.glxWant !== 'on') return
  // 清新版引擎是停着的，别为它白量一遍 DOM
  if (root.dataset.style === 'fresh') return
  // immediate 与 debounced 两条路径可能挤在同一帧，这里再兜一道
  const now = performance.now()
  if (now - lastCollect < 16) return
  lastCollect = now

  engine.resize(root.clientWidth, root.clientHeight, window.devicePixelRatio || 1)
  collect()
}

/**
 * 量 → 标 → 交给引擎。顺序不能换：`collectTargets` 里全是读（getBoundingClientRect
 * 会强制同步布局），`markTargets` 里全是写。混着来的话每张卡都要重排一次。
 */
function collect(): void {
  if (!engine) return
  const targets = collectTargets(readRise().offset)
  markTargets(targets)
  const cards: GlxCard[] = []
  for (let i = 0; i < targets.length; i++) cards.push(targets[i].card)
  engine.setCards(cards)
}

/*
 * ══════════════════════════════════════════════════════════════════════════
 * 这里原本有 `onScrollActive`：滚动期间把卡片玻璃整体让给 CSS
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 它当初要治的病（**成因现在还成立，只是这个代价被接受了**）：
 *   卡片的玻璃是 canvas 在**主线程**上画的，每一帧读 `window.scrollY` 重画；而页面
 *   滚动跑在**合成器线程**上。合成器滚过去之后，主线程那一帧画的还是上一个位置，
 *   玻璃就整块拖在文字后面 —— 差值正好是「滚动速度 × 一帧」，一松手主线程追上来
 *   又自己贴回去。
 *
 * 换来的代价是：滑动的那一下玻璃只剩 CSS 的 `backdrop-filter`（模糊 + 提饱和 +
 * 白膜），**没有折射、没有菲涅尔、没有镜面高光**。产品上判定这笔买卖不划算 ——
 * 液态玻璃是这一版最核心的观感，宁可接受快甩时约一帧的拖影，也不要一滑就退化成
 * 一块普通毛玻璃。于是整条让位链路拆掉了：
 *   · 这个函数、
 *   · `engine.setSlabsVisible()`、
 *   · `geometry.ts` 里的 `onScrollActive` / `GLASS_HOLD_MS`、
 *   · `index.css` 里 `data-glx-scroll` 那三条规则。
 * 现在 slab 全程入画，`data-glx` 一写上就一直是 canvas 的真折射玻璃。
 *
 * ⚠️ **别再把它当成「性能开关」加回来。** 这不是性能问题：实测真 GPU 下 canvas
 *    开与关同为 6ms/帧、166.7fps。症结是两套渲染器之间的**结构性竞态** —— 只要
 *    玻璃画在主线程、文字滚在合成器，两者就不在同一条时间线上，压每帧开销永远
 *    救不回来。真要做到滚动中一帧都不差，只有把 canvas 搬进滚动内容里，那要求
 *    canvas 铺满整个文档高度（1440×9000 这种），超出多数安卓机的纹理上限。
 */

/* ── 自定义背景（照片 / 预设调色板）────────────────────────────────────── */

/** 已经解码好、正在喂给引擎的那张图。`src` 用来判重。 */
let bgSrc: string | null = null
let bgImg: HTMLImageElement | null = null
/**
 * 解码进行中。**不能省** —— 浓度滑块的每次 input 都会走到 pushBackdrop，
 * 而 `loadImage` 是异步的；没有这道闸，拖一次滑块会并发起十几个解码，
 * 每个回来都往 GPU 传一张 10MB 级的纹理。
 */
let bgLoading = false

/**
 * 把背景推给引擎。两件事，节奏完全不同：
 *
 *   - **调色板**（预设换色）：同步、便宜，每次都推，引擎那边只是换了三个 uniform
 *   - **照片**：要先解码，所以按 `src` 判重 —— 同一张图只解码 + 上传一次
 *
 * 引擎侧对同一张图也会自己去重（见 `engine.setBackdrop` 的注释），这里再挡一道
 * 是因为**解码**比上传更贵。
 *
 * ⚠️ 这个函数同时被「背景 store 变化」和「首屏 attach」调到，两条路都必须能跑：
 *    首屏那次 store 已经是最新值，不会再触发订阅，不主动推一次照片就永远上不去。
 */
function pushBackdrop(): void {
  if (!engine) return
  const a = useBackgroundStore.getState().applied
  engine.setPalette(a.kind === 'preset' ? a.palette : null)

  if (a.kind !== 'photo' || !a.src) {
    bgSrc = null
    bgImg = null
    engine.setBackdrop(null, 0, 0)
    return
  }

  // 图没变：只要把浓度和底膜这两个「滑块的产物」更新过去
  if (a.src === bgSrc && bgImg) {
    engine.setBackdrop(bgImg, a.veil, a.extraTint)
    return
  }
  if (bgLoading) return

  bgLoading = true
  const src = a.src
  void loadImage(src)
    .then((img) => {
      bgSrc = src
      bgImg = img
      const cur = useBackgroundStore.getState().applied
      engine?.setBackdrop(img, cur.veil, cur.extraTint)
    })
    .catch(() => {
      // 解不出来（存进去的 dataURL 被截断之类）就当没有背景 ——
      // 绝不因为一张图坏了把整条玻璃管线一起拖下水
      engine?.setBackdrop(null, 0, 0)
    })
    .finally(() => {
      bgLoading = false
      // 解码期间 src 又被换掉了，补一次（那时上面那道闸把它挡回去了）
      const cur = useBackgroundStore.getState().applied
      if (cur.kind === 'photo' && cur.src && cur.src !== bgSrc) pushBackdrop()
    })
}

/* ── 上浮跟帧（.animate-rise）──────────────────────────────────────────── */

/**
 * 跟帧的兜底时限（ms）。`rise` 只有 260ms，给到 900ms 是「动画早该结束了」的意思。
 *
 * ⚠️ 用**时间**而不是帧数：帧数上限在高刷屏上会提前触发（240Hz 下 40 帧只有 167ms，
 * 动画还在跑就把 uniform 钉回 0 —— 玻璃块会当着用户的面跳 6px）。时间下限没这个毛病。
 */
const RISE_GUARD_MS = 900

let riseRaf = 0
let riseT0 = 0

/**
 * 逐帧把 `.animate-rise` 的真实位移/不透明度喂给引擎。
 *
 * 为什么不用 `animationend` 收尾：快速连点路由时动画会被 `animationcancel` 掉，
 * 那时 `end` 永远不来，`uRiseOffset` 就永久卡在非零值上（卡片整体错位 6px，且再也
 * 回不来）。所以主判据是**读到归位**（offset < 0.02 且 alpha > 0.999），时限只是
 * 第二道保险 —— 两个条件各自独立成立，谁也堵不住谁。
 */
function pumpRise(): void {
  if (!engine) {
    riseRaf = 0
    return
  }
  const r = readRise()
  engine.setRise(r.offset, r.alpha)

  if ((r.offset < 0.02 && r.alpha > 0.999) || performance.now() - riseT0 > RISE_GUARD_MS) {
    riseRaf = 0
    // 收尾钉死，不留亚像素残差在 uniform 里
    engine.setRise(0, 1)
    return
  }
  riseRaf = requestAnimationFrame(pumpRise)
}

function startRise(): void {
  if (!engine) return
  riseT0 = performance.now()
  if (riseRaf) return // 已经跟在后面了，重置时限即可
  riseRaf = requestAnimationFrame(pumpRise)
}

/**
 * `animationstart` 会冒泡，所以挂在 document 上收一次就够。
 *
 * 只管 `animationName === 'rise'`（`@keyframes rise` 是无前缀的，Chromium / WebKit
 * 报的都是这个名字）。`Sheet.tsx` 的面板也带 `.animate-rise`，会一起触发 —— 无害，
 * `readRise()` 读的是页面根那个元素。
 */
function onAnimationStart(e: AnimationEvent): void {
  if (e.animationName !== 'rise') return
  startRise()
}

/** 上下文丢失等致命失败。退回 CSS 玻璃，本页不再重试。 */
function onFatal(reason: string): void {
  failed = true
  console.warn('[glx] disabled:', reason)
  clearMarks()
  if (glxRaf) {
    cancelAnimationFrame(glxRaf)
    glxRaf = 0
  }
  if (riseRaf) {
    cancelAnimationFrame(riseRaf)
    riseRaf = 0
  }
  document.documentElement.dataset.glx = 'off'
}

/**
 * 按档位启停。这是**唯一**写 `data-glx` 的地方。
 */
function applyGlx(tier: GlassTier): void {
  const root = document.documentElement

  /*
   * `failed` 这半个条件不能省：上下文丢了之后 engine 实例还在（只是 rAF 停了），
   * 少了它，用户下一次切档就会把一副已经死掉的引擎 resume 起来，还写上
   * `data-glx='on'` —— 卡片立刻变透明，而 canvas 什么也画不出来。
   */
  if (!engine || failed) {
    root.dataset.glx = 'off'
    return
  }

  /*
   * 清新版**整个不走 WebGL 玻璃**。
   *
   * 那不是它的设计语言：清新版要的是实心白卡 + 平铺底色，玻璃与水波正是它要
   * 去掉的东西。停引擎而不是只把 canvas 藏起来 —— 藏起来照样每帧出一幅画面，
   * 白烧 GPU，而清新版本来就是「更轻快」的那一套。
   *
   * 读 `data-style` 而不是订阅 store 的值：这个函数同时被 attach（首屏）和
   * 切档 / 切风格两条订阅调用，属性是唯一一份真相，不会出现「store 已经是 fresh
   * 但首屏 attach 时读到的还是旧值」。
   */
  const fresh = root.dataset.style === 'fresh'

  if (tier === 'soft' || fresh) {
    // 摘标记和淡出 canvas 同时发生：卡片 0.28s 变回 CSS 玻璃、canvas 0.28s 淡出，
    // 两个方向都盖住了，不存在「既没 canvas 玻璃也没 DOM 玻璃」的中间态。
    clearMarks()
    engine.pause()
    root.dataset.glx = 'off'
    if (glxRaf) {
      cancelAnimationFrame(glxRaf)
      glxRaf = 0
    }
    return
  }

  engine.setTier(tier)
  engine.resize(root.clientWidth, root.clientHeight, window.devicePixelRatio || 1)
  engine.resume()
  collect()

  // 等 engine 的下一帧画完再放开 CSS。engine 的 rAF 回调注册在 resume() 里，
  // 早于下面这个，同一帧内按注册顺序先跑 —— 所以这一帧结束时画面已经在了。
  if (glxRaf) cancelAnimationFrame(glxRaf)
  glxRaf = requestAnimationFrame(() => {
    glxRaf = 0
    if (engine && root.dataset.glxWant === 'on') root.dataset.glx = 'on'
  })
}

function attach(cv: HTMLCanvasElement): void {
  if (!engine && !failed) {
    engine = createEngine(cv, onFatal)
    if (!engine) {
      failed = true
      return
    }
  }
  if (!engine) return

  /*
   * ⚠️ 监听器挂在 `wired` 上、**不能**并进上面那个 `if (!engine)` 块里。
   *
   * engine 实例是跨 attach/detach 复用的（StrictMode 的「挂载→卸载→再挂载」
   * 不该让 shader 重编译一遍），但监听器必须每次重建 —— 因为 detach 会把它们
   * 全拆掉。并进 engine 的初始化块里的话，第二次 attach 会直接跳过重建，
   * 于是页面内容变了没人重采、用户切档没人响应。
   *
   * 这个 bug 的表现极具迷惑性：首屏 RouterProvider 还停在 <Booting />（DOM 里
   * 一张卡都没有），那一次 collect() 采到 0 张是**对的**，之后就再也不补采 ——
   * 界面看起来完全正常，只是永远没有玻璃，也不报任何错。
   */
  if (!wired) {
    wired = true
    stopWatch = watchLayout(onLayoutDirty)
    unsubStore = useGlassStore.subscribe((s) => applyGlx(s.tier))
    /*
     * 切风格也要重算一次启停。**不能指望档位那条订阅**：从经典切到清新时档位
     * 一点没变，store 不会发通知，引擎会继续画，而清新版的 CSS 已经把卡片改成
     * 实心白了 —— 表现是「背景还在动，卡片却变成了不透明的白块」，比纯 CSS 难看。
     */
    unsubStyle = useStyleStore.subscribe(() => applyGlx(useGlassStore.getState().tier))
    /*
     * 自定义背景**不参与** `applyGlx` 的判断 —— 换背景不会让玻璃多亮一分，
     * 两者正交（见 useBackgroundStore 的说明）。所以它是**另一条**订阅。
     */
    unsubBg = useBackgroundStore.subscribe(pushBackdrop)
    document.addEventListener('animationstart', onAnimationStart)
  }

  applyGlx(useGlassStore.getState().tier)
  pushBackdrop()
}

function detach(): void {
  wired = false
  if (stopWatch) {
    stopWatch()
    stopWatch = null
  }
  if (unsubStore) {
    unsubStore()
    unsubStore = null
  }
  if (unsubBg) {
    unsubBg()
    unsubBg = null
  }
  if (unsubStyle) {
    unsubStyle()
    unsubStyle = null
  }
  if (glxRaf) {
    cancelAnimationFrame(glxRaf)
    glxRaf = 0
  }
  if (riseRaf) {
    cancelAnimationFrame(riseRaf)
    riseRaf = 0
  }
  document.removeEventListener('animationstart', onAnimationStart)
  engine?.setRise(0, 1)
  clearMarks()
  engine?.pause()
  document.documentElement.dataset.glx = 'off'
}

let refs = 0

export default function GlassCanvas() {
  // 惰性求值：hasWebGL2() 有缓存，readForce() 可能写一次 localStorage，都只跑一次
  const [enabled] = useState(() => readForce() !== 'off' && hasWebGL2())
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const cv = ref.current
    if (!cv || failed) return
    refs++
    if (refs === 1) attach(cv)
    return () => {
      refs--
      if (refs <= 0) {
        refs = 0
        detach()
      }
    }
  }, [])

  if (!enabled) return null

  /*
   * `glx-canvas` 给的是 position:fixed / inset:0 / z-index:-1 / pointer-events:none，
   * 透明度由 `html[data-glx='on']` 驱动 —— 这样「淡入淡出」是纯 CSS 的，
   * 不需要 React state，也就不需要为它多渲染一帧。
   *
   * #root 是 z-index:auto 的普通 div，不构成层叠上下文，所以负 z-index 的 fixed
   * 后代仍然参与根层叠上下文，会画在所有流内内容下面、视口背景上面。
   */
  return <canvas ref={ref} className="glx-canvas" aria-hidden="true" />
}
