/**
 * 把 DOM 卡片的信息「翻译」成 WebGL 实例数据。
 *
 * 这里只做两件事：
 *   1. **量**：找出所有该被画成玻璃的卡片，记下它们的页面坐标矩形
 *   2. **标**：在那些元素上打 `data-glx-slab` / `data-glx-slab-keep`，
 *      让 CSS 把它们的背景色变透明（真正的玻璃交给 canvas 画）
 *
 * ## 顺序铁律：先全部读完，再开始写
 *
 * `getBoundingClientRect()` / `getComputedStyle()` 会强制浏览器把待处理的样式
 * 全部算完（forced synchronous layout）。如果读一个写一个，每张卡都触发一次重排，
 * 30 张卡就是 30 次。所以 collectTargets() 里**只有读**，markTargets() 里**只有写**，
 * 由调用方按这个顺序串起来。
 *
 * ## 为什么用页面坐标而不是视口坐标
 *
 * 卡片矩形的 y 一旦换算成「页面坐标」，滚动就变成只改一个 uniform 的事。
 * 滚动过程中我们**一次 getBoundingClientRect 都不调** —— 那是长列表卡死的头号原因。
 */

import { MAX_CARDS, type GlxCard } from './engine'

/**
 * 与 `app/src/utils/glass.ts:37` 的 HOST_SELECTOR 必须完全一致。
 * （那边没有导出，所以这里自持一份；两边一起改。）
 */
const HOST_SELECTOR = '.card, .glass'

/** 导航层的容器。落在这里面的元素交给 CSS 的 backdrop-filter，canvas 不管。 */
const NAV_SELECTOR = '.glass-bar, .glass-header'

/**
 * 已经有自己语义背景色的卡片（`bg-moss/[.04]` 之类）不该被透明化 ——
 * 它们要留着自己那层薄色，只把 blur 摘掉。
 *
 * 之所以匹配裸 `bg-` 而不是 `bg-moss` 这种具体色名：色名会变，前缀不会。
 * `hover:bg-white/75` 因为 `bg-` 前面是 `:` 而不匹配，会被归进普通 slab
 * 然后被透明规则盖掉 —— 这正是我们要的（悬停反馈由 border 变化提供）。
 */
const KEEP_RE = /(^|\s)bg-[a-zA-Z0-9-]/

export interface GlxTarget {
  el: HTMLElement
  card: GlxCard
}

/**
 * 祖先里有没有 fixed / sticky。
 *
 * ⚠️ 这条规则看着多余，其实是**最不能删的一条**：`ImportPage` 的吸底条
 * （`ImportPage.tsx:628`）是个 `sticky bottom-[74px]` 的 div，里面才是 `.card`，
 * 卡片自身是 `static`，规则②抓不到它。它的视口位置随滚动漂移，一旦按页面坐标
 * 记住就会越滚越偏。Sheet 里的卡片同理（遮罩是 `fixed inset-0`）—— 而 Sheet 面板
 * 本身是不透明宣纸色，里面卡片要是被透明化就变成「没有玻璃的淡色方块」。
 */
let ancestorCache = new WeakMap<Element, boolean>()

function hasFixedOrStickyAncestor(el: HTMLElement): boolean {
  const chain: HTMLElement[] = []
  let node = el.parentElement
  while (node) {
    const hit = ancestorCache.get(node)
    if (hit !== undefined) {
      for (let i = 0; i < chain.length; i++) ancestorCache.set(chain[i], hit)
      return hit
    }
    chain.push(node)
    const pos = getComputedStyle(node).position
    if (pos === 'fixed' || pos === 'sticky') {
      for (let i = 0; i < chain.length; i++) ancestorCache.set(chain[i], true)
      return true
    }
    node = node.parentElement
  }
  for (let i = 0; i < chain.length; i++) ancestorCache.set(chain[i], false)
  return false
}

/** 从 class 名折出一个稳定的 [0,1) 随机数，给镜面拉丝做个体差异。FNV-1a。 */
function hashClass(el: HTMLElement): number {
  const s = el.getAttribute('class') || ''
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return ((h >>> 0) % 1000) / 1000
}

/**
 * 采集范围放宽到「视口 ± 这么多屏」。
 *
 * ⚠️ 这个值**不能小**。滚动过程里我们一次都不重采（只改 `uScrollY` 这个 uniform），
 * 所以「现在屏幕上的卡」必须是**早就采过**的。原来这里是 80px，等价于「只采当前
 * 视口」—— 只要滚过一屏，新进视口的卡片就从没被采过，整屏都是「有边框没玻璃」的
 * 空壳（实测 `t2-scroll-765` 一张 slab 都不剩）。放宽到两屏之后，连续滚动两屏之
 * 内玻璃都不会断档；更远的由滚动空闲重采兜底。
 */
const VIEWPORT_SLOP_SCREENS = 2

/**
 * 采集当前可见、且该由 canvas 画玻璃的卡片。
 *
 * @param riseOff 当前 `.animate-rise` 的位移量（px），取自 `readRise().offset`。
 *                `getBoundingClientRect()` 是**含 transform** 的，路由刚切换时卡片
 *                实际被推低了 6px；不把它减掉，这个误差会被永久烘进页面坐标里，
 *                之后每帧再加回 `uRiseOffset` 就叠成了 12px。
 */
export function collectTargets(riseOff: number): GlxTarget[] {
  // 每次采集重建：class 变化可能让某个祖先从 static 变成 fixed，缓存不能跨采集活
  ancestorCache = new WeakMap()

  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight
  const scrollX = window.scrollX
  const scrollY = window.scrollY
  const out: GlxTarget[] = []

  const nodes = document.querySelectorAll<HTMLElement>(HOST_SELECTOR)
  for (let i = 0; i < nodes.length; i++) {
    if (out.length >= MAX_CARDS) break
    const el = nodes[i]

    /* ① 导航层 */
    if (el.closest(NAV_SELECTOR)) continue

    const cs = getComputedStyle(el)
    /* ② 自身在视口里钉住了 */
    if (cs.position === 'fixed' || cs.position === 'sticky') continue
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    /* ③ 祖先钉住了（见上面 hasFixedOrStickyAncestor 的说明） */
    if (hasFixedOrStickyAncestor(el)) continue
    /* ④ 压根不在布局流里 */
    if (el.offsetParent === null) continue

    const r = el.getBoundingClientRect()
    if (r.width < 40 || r.height < 24) continue
    /* ⑤ 视口外（放宽到 ±两屏，见 VIEWPORT_SLOP_SCREENS） */
    const slop = vh * VIEWPORT_SLOP_SCREENS
    if (r.bottom < -slop || r.top > vh + slop || r.right < -slop || r.left > vw + slop) {
      continue
    }

    const w = r.width
    const h = r.height
    const raw = parseFloat(cs.borderTopLeftRadius) || 12
    out.push({
      el,
      card: {
        x: r.left + scrollX,
        y: r.top + scrollY - riseOff,
        w,
        h,
        // 圆角给超过短边一半会让 SDF 退化成一个畸形的形状，这里夹住
        radius: Math.min(raw, Math.min(w, h) * 0.5),
        seed: hashClass(el),
      },
    })
  }

  return out
}

/* ── 上浮动画（.animate-rise）的实时状态 ───────────────────────────────── */

export interface RiseState {
  /** 当前 translateY 位移，px。动画结束后计算值是 `none` ⇒ 0 */
  offset: number
  /** 当前不透明度，动画结束后是 1 */
  alpha: number
}

/**
 * 只认页面根那一个。`Sheet.tsx:134` 的面板也带 `.animate-rise`，但它 portal 到
 * `document.body`，文档序排在 `#root` 之后，所以 querySelector 取到的仍是页面根。
 */
const RISE_SELECTOR = '.animate-rise'

/**
 * 从计算后的 transform 里抠出 ty。
 *
 * 走计算值而不是读 `animation` 的进度百分比：`getComputedStyle` 返回的是**动画当前
 * 值**（CSS 动画参与层叠），所以矩阵永远是当下这一帧的真值，缓动曲线怎么改都不用
 * 管。2D 是列主序 6 项（ty 在 [5]），3D 是 16 项（ty 在 [13]）。
 */
function parseTranslateY(t: string): number {
  if (!t || t === 'none') return 0
  const i = t.indexOf('(')
  if (i < 0) return 0
  const parts = t.slice(i + 1, -1).split(',')
  const v = parts.length === 6 ? parts[5] : parts.length === 16 ? parts[13] : '0'
  return parseFloat(v) || 0
}

/**
 * 读 `.animate-rise` 的**当下**位移与不透明度。
 *
 * ⚠️ 这里原本是引擎自己按 260ms + cubic-bezier 算缓动，还配了 33 项 LUT。那套代码
 * 全是死码：触发它的 `beginRise()` **从来没有被调用过**（全仓只有声明与实现，没有
 * 调用点），于是 `riseStart` 恒为 -1、位移恒为 0 —— 而 `@keyframes rise` 是**同时**
 * 动 transform 和 opacity 的，结果就是每次路由切换的 260ms 里，玻璃块和卡片位移、
 * 透明度**双重错位**。
 *
 * 改成读 DOM 真值之后，缓动曲线、时长、甚至动画中途被取消（`animationcancel`）都
 * 自动跟上，不用再维护第二套数学模型。
 */
export function readRise(): RiseState {
  const el = document.querySelector<HTMLElement>(RISE_SELECTOR)
  if (!el) return { offset: 0, alpha: 1 }
  const cs = getComputedStyle(el)
  const a = parseFloat(cs.opacity)
  return { offset: parseTranslateY(cs.transform), alpha: Number.isFinite(a) ? a : 1 }
}

/**
 * 给采集到的元素打标记。**只在需要时写** —— attribute 写入会惊动
 * MutationObserver 之外的一切，能省则省（属性名不在 observer 的 filter 里，
 * 所以不会自激，但白写一遍也要走一遍样式失效）。
 *
 * ⚠️ 这个函数是**幂等的全量同步**，不是「只加不减」。漏掉后半段（摘掉本次没采到的
 * 旧标记）会留下一种很隐蔽的空壳：卡片背景已经被透明化，但引擎的实例数组里早
 * 没有它了 —— 一张透明的卡，背后什么也没有。所以标记集合必须与 `setCards`
 * 收到的实例集合**严格一致**，跟 `want`/`actual` 是同一条安全原则。
 */
export function markTargets(targets: readonly GlxTarget[]): void {
  const hits = new Set<Element>()

  for (let i = 0; i < targets.length; i++) {
    const el = targets[i].el
    hits.add(el)
    const keep = KEEP_RE.test(el.getAttribute('class') || '')
    if (keep) {
      if (el.hasAttribute('data-glx-slab-keep')) continue
      el.removeAttribute('data-glx-slab')
      el.setAttribute('data-glx-slab-keep', '')
    } else {
      if (el.hasAttribute('data-glx-slab')) continue
      el.removeAttribute('data-glx-slab-keep')
      el.setAttribute('data-glx-slab', '')
    }
  }

  const stale = document.querySelectorAll<HTMLElement>('[data-glx-slab], [data-glx-slab-keep]')
  for (let i = 0; i < stale.length; i++) {
    if (hits.has(stale[i])) continue
    stale[i].removeAttribute('data-glx-slab')
    stale[i].removeAttribute('data-glx-slab-keep')
  }
}

/** 摘掉**全部**标记。任何一条退出路径（切柔和档、上下文丢失、卸载）都必须调它。 */
export function clearMarks(): void {
  const marked = document.querySelectorAll<HTMLElement>('[data-glx-slab], [data-glx-slab-keep]')
  for (let i = 0; i < marked.length; i++) {
    marked[i].removeAttribute('data-glx-slab')
    marked[i].removeAttribute('data-glx-slab-keep')
  }
}

/** 采集去抖间隔。同一帧里连开三个 Sheet 也只采一次。 */
const DEBOUNCE_MS = 80

/**
 * 滚动停下来多久之后补采一次。
 *
 * 滚动**过程中**一次都不采（页面坐标没变，只改 `uScrollY`）。但采集范围终究是有限的
 * （视口 ± 两屏），一路滚下去总有新卡片没采过。所以滚动停止后再补一采 —— 那时候
 * 用户已经静止，多花 1–2ms 做一次同步布局没人看得出来；滚的时候则一帧都不多花。
 */
const SCROLL_IDLE_MS = 120

/**
 * 挂上所有「布局可能变了」的信号，变了就喊一声 onDirty。
 *
 * 三种节奏：
 *   - **路由变化**（hashchange / popstate）：下一帧就采，不能等 —— 页面正在
 *     上浮动效里，晚一帧采到的矩形就多偏一帧。
 *   - **其他一切**（内容增删、class 变化、窗口缩放、字体加载、DPR 变化）：
 *     去抖 80ms。这些动辄连着来十几下。
 *   - **滚动停止**：空闲 120ms 后补采一次。滚动中**不采**，见 SCROLL_IDLE_MS。
 *
 * ⚠️ 这里曾经还有第二个参数 `onScrollActive`（把「正在滚动」这个状态往外喊一声，
 *    用来把卡片玻璃临时让给 CSS）。**那条路已经整个拆掉**：现在滚动期间玻璃照旧由
 *    canvas 画真折射。原因见 GlassCanvas 里 `onScrollActive` 旧址上方的说明。
 *    于是这个滚动监听器**只剩补采**一个用途了。
 */
export function watchLayout(onDirty: () => void): () => void {
  let disposed = false
  let rafId = 0
  let timer = 0
  let scrollTimer = 0

  const immediate = () => {
    if (disposed || rafId) return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      if (!disposed) onDirty()
    })
  }

  const debounced = () => {
    if (disposed) return
    if (timer) clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = 0
      if (!disposed) onDirty()
    }, DEBOUNCE_MS)
  }

  const onScroll = () => {
    if (disposed) return
    if (scrollTimer) clearTimeout(scrollTimer)
    scrollTimer = window.setTimeout(() => {
      scrollTimer = 0
      if (!disposed) onDirty()
    }, SCROLL_IDLE_MS)
  }

  window.addEventListener('hashchange', immediate)
  window.addEventListener('popstate', immediate)
  window.addEventListener('resize', debounced)
  window.visualViewport?.addEventListener('resize', debounced)
  /* passive：滚动是我们最热的监听器，绝不能让它有机会阻塞滚动 */
  window.addEventListener('scroll', onScroll, { passive: true })

  const ro = new ResizeObserver(debounced)
  ro.observe(document.documentElement)

  /*
   * attributeFilter 里面 **class 必须留着**：RouteDetailPage.tsx:194-195 和
   * AdminDeedsPage.tsx:100 的语义色是条件拼 class 的，卡片在「有色 / 无色」
   * 之间切换时标记类型也得跟着从 slab 变成 slab-keep。
   */
  const mo = new MutationObserver(debounced)
  mo.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  })

  /* 字体加载完，文字宽度变了，卡片高度跟着变 */
  const fonts = document.fonts
  if (fonts) void fonts.ready.then(() => { if (!disposed) onDirty() })
  fonts?.addEventListener('loadingdone', debounced)

  /* DPR 变化（拖到外接屏、浏览器缩放）—— matchMedia 的查询串本身含 DPR，每次要重建 */
  let dprMq: MediaQueryList | null = null
  const onDprChange = () => {
    immediate()
    rearmDpr()
  }
  const rearmDpr = () => {
    if (dprMq) dprMq.removeEventListener('change', onDprChange)
    dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    dprMq.addEventListener('change', onDprChange)
  }
  rearmDpr()

  return () => {
    disposed = true
    if (rafId) cancelAnimationFrame(rafId)
    if (timer) clearTimeout(timer)
    if (scrollTimer) clearTimeout(scrollTimer)
    window.removeEventListener('hashchange', immediate)
    window.removeEventListener('popstate', immediate)
    window.removeEventListener('resize', debounced)
    window.visualViewport?.removeEventListener('resize', debounced)
    window.removeEventListener('scroll', onScroll)
    ro.disconnect()
    mo.disconnect()
    fonts?.removeEventListener('loadingdone', debounced)
    if (dprMq) dprMq.removeEventListener('change', onDprChange)
  }
}
