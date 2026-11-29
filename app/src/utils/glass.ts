/**
 * 液态玻璃的「跟随高光」（参照 vivo OriginOS 7 的**点触光感**）。
 *
 * 玻璃的底色和模糊全在 CSS 里（`styles/index.css` 的 `.card, .glass`），
 * 这个文件只干一件事：**实时**把指针位置写进宿主的 `--mx` / `--my`，
 * 并切换 `--lit`（0 → 1 亮起）。两者都是 CSS 自定义属性，配合 background-image
 * 里的 radial-gradient，就是那团跟着手指跑的光斑。
 *
 * 几条不能动的设计约束，改之前先读：
 *
 * 1. **不走 React state。** 每帧 setState 会让几十张卡全部重渲染，必掉帧。
 *    这里直接 `el.style.setProperty`，只脏一张卡的样式。
 * 2. **事件委托，只挂一次。** 全站一页几十张卡，给每张卡各挂 pointerdown
 *    是几十个监听器 + 几十次闭包分配。统一挂在 document 上，用 closest() 找宿主。
 * 3. **rAF 节流。** pointermove 在高刷屏上一秒能来 200 次，写样式得并到帧里。
 * 4. **rect 必须缓存。** `getBoundingClientRect()` 会强制同步布局（forced reflow），
 *    在 pointermove 里每次调 = 每帧一次全页重排，长列表滚动直接卡死。
 *    只在**换宿主**和**滚动过**之后量一次（那时才可能失效）。
 * 5. **滚动期间挂起。** 滚动时位置一直在变，缓存作废、算出来的高光也是错的；
 *    干脆停 120ms 不干活，滚完重新量一次。
 * 6. **pointercancel 必须处理。** iOS 上「按住卡片然后滑动触发滚动」发的是
 *    pointercancel 而不是 pointerup —— 不管的话那团光会一直亮着不灭。
 * 7. 所有监听都带 `{ passive: true }`，否则会和滚动抢主线程。
 * 8. `prefers-reduced-motion: reduce` → 整段不挂，连监听都不装。
 *
 * CSS 那边靠 `@property --lit` 把 --lit 注册成 <number> 才能过渡（亮灭有个 0.4s
 * 的淡入淡出）；老内核忽略 @property 时只是变成瞬时亮灭，功能不受影响。
 */

/**
 * 高光的宿主。
 * ⚠️ 改这里必须同步改 `styles/index.css` 里消费 `--mx` / `--my` / `--lit`
 *    的那条规则（`.card, .glass` 的 background-image）。
 * ⚠️ 千万**不能**写成 `[data-glass]` —— 那个属性挂在 <html> 上（是档位开关），
 *    会第一眼就匹配到 documentElement，把整页当成一张大卡片。
 */
const HOST_SELECTOR = '.card, .glass'

/** --lit 的取值。CSS 里它是 <number>，配合 --glass-light 算光斑的 alpha */
const LIT_ON = '1'
const LIT_OFF = '0'

/** 滚动停多久才算「停了」（ms）。太短会在惯性滚动中途反复作废缓存。 */
const SCROLL_IDLE_MS = 120

/** 柔和档的 --glass-light 是 0，光斑算出来恒为全透明，写进去纯属白触发重绘 */
function lightEnabled(): boolean {
  return document.documentElement.dataset.glass !== 'soft'
}

function hostOf(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? (target.closest(HOST_SELECTOR) as HTMLElement | null) : null
}

/**
 * 挂上跟随高光。返回卸载函数（直接丢给 useEffect 的返回值即可）。
 * 在 AppShell 里挂一次，学生端所有页面共用。
 */
export function initGlassLight(): () => void {
  const noop = () => {}
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  if (reduced.matches) return noop

  // 鼠标（能 hover）走「划过即亮、离开即灭」；触屏走「按下点亮、松手熄灭」，
  // 也就是 OriginOS 7 的那个点触光感。
  const canHover = window.matchMedia('(hover: hover)').matches

  let host: HTMLElement | null = null
  /** 宿主的视口矩形。null = 缓存已作废，下次要用时重量。 */
  let rect: DOMRect | null = null
  let frame = 0
  let pending: { x: number; y: number } | null = null
  let scrolling = 0
  let suspended = false

  function setHost(next: HTMLElement | null) {
    if (next === host) return
    // 换宿主先把上一个熄灭，否则一屏会同时亮着好几团光
    if (host) host.style.setProperty('--lit', LIT_OFF)
    host = next
    rect = null
  }

  /** 把视口坐标换算成宿主内的百分比，写进 --mx / --my */
  function apply(x: number, y: number) {
    if (!host) return
    if (!rect) rect = host.getBoundingClientRect()
    const w = rect.width || 1
    const h = rect.height || 1
    host.style.setProperty('--mx', (((x - rect.left) / w) * 100).toFixed(1) + '%')
    host.style.setProperty('--my', (((y - rect.top) / h) * 100).toFixed(1) + '%')
  }

  function schedule(x: number, y: number) {
    pending = { x, y }
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      const p = pending
      pending = null
      if (p) apply(p.x, p.y)
    })
  }

  function markScrolling() {
    suspended = true
    rect = null // 页面动了，缓存的位置全不对了；等滚动停了重量一次
    if (scrolling) window.clearTimeout(scrolling)
    scrolling = window.setTimeout(() => {
      suspended = false
      scrolling = 0
    }, SCROLL_IDLE_MS)
  }

  function onDown(e: PointerEvent) {
    if (!lightEnabled()) return
    const el = hostOf(e.target)
    if (!el) return
    setHost(el)
    el.style.setProperty('--lit', LIT_ON)
    rect = null // setHost 之后 rect 已经是 null，这里再置一次是为了同宿主重复按下
    apply(e.clientX, e.clientY)
  }

  function onMove(e: PointerEvent) {
    if (!lightEnabled()) return

    if (canHover) {
      const el = hostOf(e.target)
      if (el !== host) {
        setHost(el)
        if (el) el.style.setProperty('--lit', LIT_ON)
      }
      if (!el || suspended) return
      schedule(e.clientX, e.clientY)
      return
    }

    // 触屏：指针事件默认被隐式捕获到按下时那个元素，e.target 不会变，
    // 所以只看 host 在不在，不看 target。
    if (!host || suspended) return
    schedule(e.clientX, e.clientY)
  }

  function onUp(e: PointerEvent) {
    // 鼠标松手不算「离开」，光该继续亮着（跟随模式靠 pointerout 收尾）。
    // 注意判的是 pointerType 而不是 canHover —— 带触摸屏的笔记本两者都为真，
    // 用 canHover 判会让「手指按住再松开」收不了尾，光一直亮着。
    if (e.pointerType === 'mouse') return
    setHost(null)
  }

  function onOut(e: PointerEvent) {
    // relatedTarget 为空 = 指针离开了整个窗口，不是元素之间互相切换
    if (!e.relatedTarget) setHost(null)
  }

  function onBlur() {
    setHost(null)
  }

  document.addEventListener('pointerdown', onDown, { passive: true })
  document.addEventListener('pointermove', onMove, { passive: true })
  // pointerup / pointercancel / pointerout 都不能只挂在自己身上：
  // 手指很可能在别处松开（尤其 cancel），必须听全局
  document.addEventListener('pointerup', onUp, { passive: true })
  document.addEventListener('pointercancel', onUp, { passive: true })
  document.addEventListener('pointerout', onOut, { passive: true })
  window.addEventListener('blur', onBlur)
  window.addEventListener('scroll', markScrolling, { passive: true, capture: true })

  return () => {
    document.removeEventListener('pointerdown', onDown)
    document.removeEventListener('pointermove', onMove)
    document.removeEventListener('pointerup', onUp)
    document.removeEventListener('pointercancel', onUp)
    document.removeEventListener('pointerout', onOut)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('scroll', markScrolling, true)
    if (frame) cancelAnimationFrame(frame)
    if (scrolling) window.clearTimeout(scrolling)
    if (host) host.style.setProperty('--lit', LIT_OFF)
    host = null
    rect = null
    pending = null
  }
}
