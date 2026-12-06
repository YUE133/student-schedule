import { useEffect, useState } from 'react'
import { RouterProvider } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import { App as CapApp } from '@capacitor/app'
import Booting from './components/Booting'
import GlassCanvas from './components/GlassCanvas'
import PermissionGate from './components/PermissionGate'
import SplashGate from './components/SplashGate'
import ToastHost from './components/ToastHost'
import UpdateShowcase, { shouldShowShowcase } from './components/UpdateShowcase'
import { keepAliveAvailable, setKeepAliveVisible } from './native/keepAlive'
import { useEffectStore } from './store/useEffectStore'
import { router } from './router'
import { startUp } from './store/bootstrap'
import { useToastStore } from './store/useToastStore'
import { canGoBack, runBack } from './utils/back'

/** StrictMode 下 effect 会跑两遍，用个模块级开关挡掉重复的启动请求 */
let started = false

/**
 * OriginOS 7 点触光效：按下任何按钮 / .btn / role=button 时，从手指位置
 * 扩散一圈光晕。用**事件委托**挂在 document 上，整个应用只挂一次 ——
 * 逐个按钮加 onPointerDown 既改不完，也会被内联样式覆盖。
 *
 * 开关在设置页（useEffectStore.tapEffect），关掉后监听直接不注册。
 */
function useTapRipple() {
  const enabled = useEffectStore((s) => s.tapEffect)
  const level = useEffectStore((s) => s.motionLevel)
  const factor = level === 'strong' ? 1.6 : level === 'soft' ? 0.6 : 1

  // 光晕大小由 CSS 变量控制，强度档位只改这一个数
  useEffect(() => {
    document.documentElement.style.setProperty('--qf-motion-factor', String(factor))
  }, [factor])

  useEffect(() => {
    if (!enabled) return

    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      const el = t?.closest('button, .btn, [role="button"], .tab-press') as HTMLElement | null
      if (!el) return

      // 光晕用绝对定位，宿主必须是定位祖先；overflow 要裁成按钮的圆角
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative'
      el.style.overflow = 'hidden'

      const rect = el.getBoundingClientRect()
      const span = document.createElement('span')
      span.className = 'qf-ripple'
      span.style.left = `${e.clientX - rect.left}px`
      span.style.top = `${e.clientY - rect.top}px`
      el.appendChild(span)
      window.setTimeout(() => span.remove(), 620)
    }

    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [enabled])
}

/**
 * OriginOS 7 的「拖拽形变」：按住按钮往某个方向拖，按钮沿拖动方向拉伸
 * （像被手指拽住的软胶），松手弹性回弹。
 *
 * 和点触光效共用同一个开关（设置页的「点触光效」）。只作用于 `.btn` ——
 * 课表卡片、值日卡片有自己的滑动手势，全局套形变会和它们抢 transform。
 *
 * 形变算法：先把坐标系转到拖动方向，沿该方向 scaleX 拉长、垂直方向 scaleY
 * 压扁一点，再转回来。最大拉伸 12%、最大压扁 7%，离手后 450ms 弹性复位。
 */
function useDragElastic() {
  const enabled = useEffectStore((s) => s.tapEffect)
  const level = useEffectStore((s) => s.motionLevel)
  const factor = level === 'strong' ? 1.6 : level === 'soft' ? 0.6 : 1

  useEffect(() => {
    if (!enabled) return

    let active: { el: HTMLElement; sx: number; sy: number; id: number } | null = null
    let dragged = false

    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      const el = t?.closest('.btn') as HTMLElement | null
      if (!el) return
      active = { el, sx: e.clientX, sy: e.clientY, id: e.pointerId }
      dragged = false
      el.style.transition = 'none'
    }

    const onMove = (e: PointerEvent) => {
      if (!active || e.pointerId !== active.id) return
      const dx = e.clientX - active.sx
      const dy = e.clientY - active.sy
      const dist = Math.hypot(dx, dy)
      if (dist < 3) return
      // 超过 6px 就算「拖」——松手后吃掉这次 click，避免拖完直接跳页
      if (dist > 6) dragged = true

      const k = Math.min(dist * 0.002 * factor, 0.16 * factor)
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI
      active.el.style.transform =
        `rotate(${ang}deg) scaleX(${1 + k}) scaleY(${1 - k * 0.6}) rotate(${-ang}deg)`
    }

    const onUp = () => {
      if (!active) return
      const el = active.el
      el.style.transition = 'transform 0.45s cubic-bezier(0.2, 1.4, 0.3, 1)'
      el.style.transform = ''
      window.setTimeout(() => {
        if (el) el.style.transition = ''
      }, 500)
      active = null
      // click 在 pointerup 之后同步触发，50ms 后再清标记
      window.setTimeout(() => {
        dragged = false
      }, 50)
    }

    // 拖拽结束后吞掉 click：不吞的话松手会立刻触发按钮的跳转/提交
    const onClickCapture = (e: MouseEvent) => {
      if (!dragged) return
      e.preventDefault()
      e.stopPropagation()
      dragged = false
    }

    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointermove', onMove, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    document.addEventListener('click', onClickCapture, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointermove', onMove, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      document.removeEventListener('click', onClickCapture, true)
    }
  }, [enabled, factor])
}

export default function App() {
  useTapRipple()
  useDragElastic()
  /** 新版本第一次打开：先播更新演示（仅安卓端，看完或跳过后记版本） */
  const [showcase, setShowcase] = useState(shouldShowShowcase)
  useEffect(() => {
    if (started) return
    started = true
    // 有 token 就恢复会话并把各模块数据拉齐，没有就落回登录页
    void startUp()
  }, [])

  /*
   * 安卓实体返回键 / 全面屏手势返回。
   *
   * 以前整站**没有**这条监听：Capacitor 在没有 `backButton` 监听时的默认行为是
   * 直接 finish Activity —— 也就是在「消息 → 详情」的任何一层按返回，App 当场退出，
   * 而不是退回上一页。这条把默认行为接过来，按优先级处理：
   *
   *   ① 有覆盖层（Sheet、首次功能演示）→ 交给它关掉（见 pushBackHandler）
   *   ② 应用内还有历史 → 退一页
   *   ③ 已经在根页面 → 连按两次才退出（第一次只提示）
   *
   * ② 的判据是 React Router 写进 `history.state.idx` 的**历史深度**（v6 的
   * hash history 每次 push 都把它 +1，replace 不动）。不能用 `history.length`：
   * 它数的是整个 WebView 的历史，包含站外跳转和刷新留下的条目，会在首页误判成
   * 「还有上一页」，按一下就退到了一个空白页。
   *
   * ⚠️ 不监听浏览器的 `popstate`：网页版的返回由浏览器自己管，这里再插一手会和
   *    浏览器历史打架。`isNativePlatform()` 兜住整段，网页版一行都不执行。
   */
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return

    let handle: { remove: () => Promise<void> } | undefined
    let cancelled = false

    // 上一次「在根页面按返回」的时刻。用时间戳而不是布尔量：中间隔了很久的
    // 两次返回应该各算各的，布尔量会让第二次（可能已经是几分钟后）直接退出。
    let lastRootBackAt = 0
    const EXIT_WINDOW = 2000

    // 只要中间发生过跳转（点了链接、切了 Tab、开了新页面），「刚才按过一次返回」
    // 就作废，回到根页面时要重新提示一次。
    // ⚠️ 这里订阅 router，而不是监听 `hashchange`：hash 路由的 push / replace
    //    走的是 history.pushState，**不会**触发 hashchange。
    const unsubscribe = router.subscribe(() => {
      lastRootBackAt = 0
    })

    void CapApp.addListener('backButton', () => {
      // ① 覆盖层优先。没有覆盖层时 runBack() 是 false，落到下面
      if (runBack()) return

      // ② 本次登录后还有历史 → 退一页。用 history.back() 而不是 navigate(-1)：
      //    这里在 React 组件之外，走的必须是浏览器自己的历史，才能和
      //    网页版 / 浏览器前进后退保持同一套顺序。
      //    canGoBack() 会挡住「上一个登录会话」留下的历史（见 utils/back.ts）
      if (canGoBack()) {
        window.history.back()
        return
      }

      // ③ 根页面。第一次只提示，2 秒内再按一次才退出。
      //    这里用 exitApp 而不是 history.back()：后者在根页面上什么也不做，
      //    用户按返回键会以为「卡住了」
      const now = Date.now()
      if (now - lastRootBackAt < EXIT_WINDOW) {
        void CapApp.exitApp()
        return
      }
      lastRootBackAt = now
      useToastStore.getState().push('再按一次退出应用', 'info')
    }).then((h) => {
      if (cancelled) void h.remove()
      else handle = h
    })

    return () => {
      cancelled = true
      unsubscribe()
      void handle?.remove()
    }
  }, [])

  /*
   * 前后台状态告诉「后台常驻」服务。
   *
   * 前台时不弹新消息通知 —— 用户就在应用里，再弹一条横幅是重复；
   * 切到后台时原生侧会立刻检查一次，把这段时间里没读的消息提醒出来。
   * 网页版没有这个插件，整段直接跳过（见 native/keepAlive.ts）。
   */
  useEffect(() => {
    if (!keepAliveAvailable()) return

    let handle: { remove: () => Promise<void> } | undefined
    let cancelled = false

    const report = () => setKeepAliveVisible(document.visibilityState === 'visible')
    report()
    document.addEventListener('visibilitychange', report)

    // 用事件里的 isActive 而不是再读 document.visibilityState：切后台的那一下
    // WebView 的可见性未必已经更新，按事件给的结论报更准
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      setKeepAliveVisible(isActive)
    }).then((h) => {
      if (cancelled) void h.remove()
      else handle = h
    })

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', report)
      void handle?.remove()
    }
  }, [])

  /*
   * GlassCanvas 放在 RouterProvider **外面**，所以它拿不到 useLocation ——
   * 路由信号走 hashchange/popstate，见 utils/glx/geometry.ts 的 watchLayout。
   *
   * 渲染成 #root 的第一个子节点、且在页面根的 `.animate-rise` 之外：
   * canvas 是 position:fixed + z-index:-1，一旦被塞进任何带 transform 的祖先
   * 里，fixed 的包含块就会变成那个祖先而不是视口，整个背景会跟着页面动。
   */
  return (
    <PermissionGate>
      <GlassCanvas />
      {/* 安卓原生壳的启动闪屏。网页版内部会直接返回 null，这里不用再判断平台 */}
      <SplashGate />
      <RouterProvider router={router} fallbackElement={<Booting />} />
      {/*
        Toast 放在最外层，而不是学生端 / 后台两个外壳里各挂一份。
        登录页、首次启动的空白期没有外壳，那些时候的提示（最典型的是首页
        「再按一次退出应用」）原本会落进一个没人渲染的 store，用户看屏幕
        毫无反应。它自己的 z-[60] 保证压在弹层和演示之上。
      */}
      <ToastHost />
      {showcase && <UpdateShowcase onClose={() => setShowcase(false)} />}
    </PermissionGate>
  )
}
