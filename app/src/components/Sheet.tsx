import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { IconX } from '@/components/Icons'
import { pushBackHandler } from '@/utils/back'

/**
 * 底部抽屉 / 居中弹窗 —— 全站唯一的弹层实现。
 *
 * ## 为什么必须 portal 到 document.body
 *
 * 这里不是「顺手用的 portal」，而是**修 bug 的那一步**，别去掉。
 *
 * 页面根节点都是 `<div className="animate-rise">`（每个页面第一层）。`.animate-rise`
 * 的动画动 `transform`，而**浏览器判定「谁是 fixed 后代的包含块」看的是「这个元素身上
 * 有没有 transform 动画在生效」，不是解析值** —— 所以即使动画已经结束、解析值是
 * `transform: none`，只要动画还挂在身上（`fill-mode: both` 让它永远处于填充态），
 * 这个 div 就一直是包含块。（Chromium 41344340 / Firefox Bug 1430884 的标题字面就是
 * 「即使动画值是 transform:none 也要成为包含块」。）
 *
 * 后果：弹层若作为普通子节点渲染在页面里，遮罩的 `fixed inset-0` 就变成「铺满那个
 * 页面根 div」而不是视口，`items-end` 变成「贴那个 div 的底」—— 抽屉比它高，顶部就
 * 溢出到屏幕外。桌面 Chrome 动画结束会退回 `transform: none` 所以看不出来，
 * 微信 WebView 里不退 —— 症状是「电脑上正常、手机微信里抽屉上半截被顶出屏幕」。
 *
 * portal 出去之后，这条链上不可能再有任何祖先成为包含块。
 *
 * ⚠️ 因此：**别再往 portal 外面包一层带 `z-index` / `isolation` / `transform` 的容器**，
 *    那等于把问题请回来。
 * ⚠️ 层级用 `z-50`：要压住外壳的 `z-30`（侧栏 / TabBar / 顶部导航），
 *    又要被 `ToastHost` 的 `z-[60]` 压住（`DeleteAccountSheet` 的内联红字刻意不走 toast，
 *    就是为了不被盖住 —— 别把这里提到 `z-[70]`，那条约定会破）。
 *
 * ## 高度为什么用 `max-h-full` 而不是 vh/dvh
 *
 * `fixed inset-0` 拿到的**本来就是可见视口**（本站底部 TabBar 贴底一直没出问题，
 * 就是同一个道理），遮罩加 `pt-6`（`sm:p-4` 覆盖）之后，卡片的 `max-h-full` 就等于
 * 「可见视口 − 24px」。数值上等于 `calc(100dvh - 1.5rem)`，但不依赖 `dvh`、
 * 不依赖 `env()`、不在 `calc()` 里嵌函数 —— `calc()` 里只要有一个函数不被支持，
 * **整条声明失效**，而微信 X5 内核正好横跨 `env()`(Chrome 69+) 与 `dvh`(Chrome 108+) 两个门槛。
 *
 * ⚠️ **别退回「先写 100vh 再写 100dvh」那种兜底写法**（`.min-h-app` 用的是那种，
 *    因为 min-height 没有百分比可依托）。`100vh` 兜底时卡片仍然可以高出可见区，
 *    正是这个组件要修的病 —— 等于把 bug 请回来。
 */
interface Props {
  /** 标题。⚠️ 用 ReactNode 不用 string —— 打卡问答那个「标题」是一句两行的题干 */
  title: ReactNode
  /** 标题上方的小眉标，如「导航到这里」。截断交给调用方，这里不加 truncate */
  subtitle?: ReactNode
  onClose: () => void
  /** 正文。超出高度时**只滚它**，标题栏与底栏不动 */
  children: ReactNode
  /**
   * 常驻底栏。
   *
   * ⚠️ **只放「不属于表单」的操作**。表单的提交按钮必须留在 `children` 里（也就是
   *    `<form>` 内部）—— 搬到这里会让按钮脱离 form，后果不只是 React 的 `onSubmit`
   *    没了：HTML 规范里「表单没有默认提交按钮」时，隐式提交只在字段数 ≤ 1 时才发生，
   *    所以重置密码那种两个输入框的表单，**桌面上回车会直接没反应**。
   *    靠 `form="id"` 关联回去也不行，Safari 对这个属性的支持一直不完整。
   */
  footer?: ReactNode
  /** 真时禁用 Esc / 点遮罩 / 关闭按钮（提交中、上传中） */
  busy?: boolean
  /**
   * 点遮罩是否关闭。**默认 false，要显式打开。**
   *
   * 默认 false 是刻意的：上传面板误触一下会把选好的照片、地点、说明全丢，答题面板
   * 会丢掉作答状态 —— 这类面板只能靠 X / 取消按钮关。
   *
   * ⚠️ 它只管**点遮罩**和**下拉手势**。X、Esc、安卓返回键属于用户明确表达
   *    「我要离开」，不受这个开关限制（提交中 `busy` 除外）。
   */
  dismissible?: boolean
}

/**
 * 当前打开着的弹层，后打开的在末尾。
 *
 * 层数一般只有 0 或 1，但 RouteDetailPage 的「路线」和「打卡问答」是两个独立
 * state，可以同时为真。Esc 的 keydown 是挂在 window 上的，**每一层都会收到** ——
 * 不做这道判定的话，一次 Esc 会把上下两层同时关掉。
 */
const openSheets: HTMLElement[] = []

export default function Sheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
  busy = false,
  dismissible = false,
}: Props) {
  // ⚠️ Esc 与滚动锁这两个 hook 必须留在本组件内部。调用方里有带 early return 的
  //    （NavSheet.tsx 的 `if (!target || !to) return null`），搬进去会破 hooks 顺序。
  const panelRef = useRef<HTMLDivElement>(null)

  // 入栈 / 出栈：Esc 只让最上面那层响应。用 DOM 元素而不是自增 id —— 挂载顺序
  // 就是打开顺序，两个同内容的弹层也不会撞号
  useEffect(() => {
    const el = panelRef.current
    if (!el) return
    openSheets.push(el)
    return () => {
      const i = openSheets.lastIndexOf(el)
      if (i >= 0) openSheets.splice(i, 1)
    }
  }, [])

  // Esc 和右上角的 X 同样是一回事：桌面端按 Esc 关弹窗是通用习惯。
  // `dismissible` 只控制点遮罩 / 下拉手势（那两下容易误触、可能丢表单内容），
  // 不控制用户明确按下的 Esc 或安卓返回键。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return
      // 只关最上面那层；下面那层的 keydown 监听也会收到同一次事件，必须放行
      if (openSheets[openSheets.length - 1] !== panelRef.current) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  /*
   * 安卓返回键 / 全面屏手势返回。
   *
   * 弹层开着的时候，返回键应该先关弹层，**不是**把底下那一页退掉。以前没有这条：
   * 在「打卡问答」这种面板里按返回，直接退到了上一个页面，而面板还浮在新页面上
   * —— 状态全乱。
   *
   * 关闭条件和右上角的 X **完全一致**：`busy` 时（提交中、上传中）关闭按钮是
   * disabled，返回键也只吃掉这一下、不关；其余弹层一律关掉。这样两种关闭方式
   * 不会给出两套语义。`dismissible` 只管点遮罩和下拉手势，不参与返回判定 ——
   * 抽屉里填了一半的表单，误触遮罩会丢内容，但用户明确按了返回键就是想离开。
   *
   * ⚠️ 不论关不关，**一律返回 true**（吃掉这一下）。busy 时被返回键退掉页面会更糟：
   *    用户会以为「退出去了」，其实只是页面变了、请求还在飞。
   * ⚠️ 用 ref 存最新的 props，effect 依赖数组留空 —— 否则每次父组件重渲染都会
   *    「注销 + 重新压栈」，两个弹层叠着的时候会把**下面的**那个顶上来。
   */
  const latest = useRef({ onClose, busy })
  useEffect(() => {
    latest.current = { onClose, busy }
  })
  useEffect(
    () =>
      pushBackHandler(() => {
        const s = latest.current
        if (!s.busy) s.onClose()
        return true
      }),
    [],
  )

  useEffect(() => {
    const html = document.documentElement
    const prev = {
      htmlOverflow: html.style.overflow,
      bodyOverflow: document.body.style.overflow,
      htmlPaddingRight: html.style.paddingRight,
    }
    // ⚠️ html 与 body 都要设：视口的 overflow 取自根元素 html，只有 html 是 visible
    //    时才回退到 body —— 只设 body 是「设了还能拖」的经典原因。
    const gap = window.innerWidth - html.clientWidth
    html.style.overflow = 'hidden'
    document.body.style.overflow = 'hidden'
    // ⚠️ index.css 里 `::-webkit-scrollbar { width: 8px }` 是**占布局**的，锁上之后
    //    滚动条消失、桌面端整页会右移一截，补回来。（手机上没有可见滚动条，gap 为 0）
    if (gap > 0) html.style.paddingRight = `${gap}px`
    // ⚠️ 还原「原值」而不是硬写 ''：两个弹层可以同时为真（RouteDetailPage 的 navFor
    //    与 quizFor 是两个独立 state），StrictMode 也会双挂载 —— 硬写 '' 会把还没
    //    卸载的那个弹层的锁提前放掉。
    return () => {
      html.style.overflow = prev.htmlOverflow
      document.body.style.overflow = prev.bodyOverflow
      html.style.paddingRight = prev.htmlPaddingRight
    }
  }, [])

  /*
   * 下拉关闭（只有 `dismissible` 的弹层有）。
   *
   * 手机上的抽屉，手指从标题栏往下拉就该关掉 —— 这是系统级的肌肉记忆，
   * 缺了它用户会先拉一下发现没反应，再去找 X。
   *
   * 实现上刻意**只认标题栏**：正文区自己会滚，从正文起手往下拉到底是滚还是关，
   * 没有好办法判断（iOS 那套「滚到顶再下拉」要吃掉整个滚动上下文）。标题栏
   * 本来就不滚，是唯一没有歧义的区域。
   *
   * ⚠️ 标题栏上要挂 `touch-action: none`（见下面 JSX），否则移动端浏览器会把这
   *    一下当成滚动，`touchmove` 根本不会连续派发 —— 表现是「拉一下弹一下就没了」。
   * ⚠️ 跟手阶段只写 `style.transform`，不进 React state（同 CourseDeck 的做法）。
   *    每帧 setState 在低端机上会掉帧，而这里要的是跟手。
   */
  const dragStart = useRef<{ y: number; at: number } | null>(null)
  const dragDy = useRef(0)
  const snapTimer = useRef<number | undefined>(undefined)

  const onDragStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    if (!dismissible || busy) return
    dragStart.current = { y: e.touches[0].clientY, at: performance.now() }
    dragDy.current = 0
  }

  const onDragMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    const s = dragStart.current
    if (!s) return
    // 只跟「往下」：往上拉是误触，直接当成 0，别让面板浮起来
    const dy = Math.max(0, e.touches[0].clientY - s.y)
    dragDy.current = dy
    const el = panelRef.current
    if (!el) return
    el.style.transition = 'none'
    el.style.transform = dy > 0 ? `translateY(${dy}px)` : ''
  }

  const onDragEnd = () => {
    const s = dragStart.current
    if (!s) return
    dragStart.current = null

    const el = panelRef.current
    const elapsed = Math.max(1, performance.now() - s.at)
    const velocity = dragDy.current / elapsed // px/ms
    // 拉过 96px，或者甩得够快（>0.55 px/ms），都算「要关」
    const close = dragDy.current > 96 || velocity > 0.55

    if (el) {
      el.style.transition = 'transform 0.22s ease'
      el.style.transform = ''
      // 复位动画结束后把 inline transition 摘掉，别和 `.animate-rise` 抢
      window.clearTimeout(snapTimer.current)
      snapTimer.current = window.setTimeout(() => {
        if (panelRef.current) panelRef.current.style.transition = ''
      }, 240)
    }

    dragDy.current = 0
    if (close) onClose()
  }

  useEffect(() => () => window.clearTimeout(snapTimer.current), [])

  const onBackdrop = (e: ReactMouseEvent<HTMLDivElement>) => {
    // ① 判 target 是不是遮罩本身。click 的 target 是 mousedown 与 mouseup 两个 target
    //    的**最近公共祖先** —— 手指在正文里按下、滑一下、在遮罩上抬起，click 的 target
    //    直接就是遮罩。靠面板 stopPropagation 挡不住这种情况，症状是「滑长正文把抽屉滑没」。
    if (dismissible && !busy && e.target === e.currentTarget) onClose()
    // ② 这行**独立存在**，和上面那个 if 不能合并。React 的事件沿 **React 树**冒泡，
    //    **不沿 DOM 树** —— portal 到 document.body 之后，NavSheet 里点「高德」照样会
    //    冒泡到 RouteDetailPage 的点位卡片上，把示意地图的高亮点改掉。
    e.stopPropagation()
  }

  return createPortal(
    <div
      onClick={onBackdrop}
      className="fixed inset-0 z-50 flex items-end justify-center bg-ink/35 pt-6 backdrop-blur-sm sm:items-center sm:p-4"
    >
      <div
        ref={panelRef}
        className="animate-rise flex max-h-full w-full max-w-md flex-col overflow-hidden rounded-t-2xl border border-line/70 bg-paper sm:rounded-card"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        {/* 标题栏。shrink-0 + 正文独立滚动 ⇒ 内容再长标题也不会被滚走 */}
        <div
          className="flex shrink-0 items-start justify-between gap-3 p-5 pb-3"
          // 下拉关闭的手势区。touch-action:none 的理由见 onDragStart 上方那段
          style={dismissible && !busy ? { touchAction: 'none' } : undefined}
          onTouchStart={onDragStart}
          onTouchMove={onDragMove}
          onTouchEnd={onDragEnd}
          onTouchCancel={onDragEnd}
        >
          <div className="min-w-0 flex-1">
            {subtitle && <p className="mb-1 text-[0.71875rem] text-moss">{subtitle}</p>}
            <h2 className="text-[0.9375rem] font-bold leading-relaxed text-ink">{title}</h2>
          </div>
          <button
            type="button"
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
            className="-mr-1 -mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted transition hover:bg-white hover:text-ink disabled:opacity-40"
          >
            <IconX className="h-4 w-4" />
          </button>
        </div>

        {/* min-h-0 是 flex 子项能真正滚动的前提，别删 */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5">{children}</div>

        {footer && <div className="shrink-0 border-t border-line/70 p-5 pt-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}
