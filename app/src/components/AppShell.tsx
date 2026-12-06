import { Capacitor } from '@capacitor/core'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type FC } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  IconCalendar,
  IconCalendarFilled,
  IconDownload,
  IconDownloadFilled,
  IconHeart,
  IconHeartFilled,
  IconMail,
  IconMailFilled,
  IconSettings,
  IconSparkle,
  IconUser,
  IconUserFilled,
} from './Icons'
import MessageDialog, { useStartupMessage } from './MessageDialog'
import FreshTabBar from './FreshTabBar'
import FeatureTour, { shouldShowTour } from './FeatureTour'
import { BRAND } from '@/brand'
import { clearAll } from '@/store/bootstrap'
import { useMessageStore } from '@/store/useMessageStore'
import { useStyleStore, type UiStyle } from '@/store/useStyleStore'
import { useUserStore } from '@/store/useUserStore'
import { initGlassLight } from '@/utils/glass'
import { levelOf } from '@/utils/points'

export interface Tab {
  to: string
  label: string
  Icon: FC<{ className?: string }>
  /**
   * **选中态**的图标。不填就沿用 `Icon`（线性版）。
   *
   * 只有底部 Tab 栏用得到它 —— 未选中线性、选中实心，是定下来的方案
   * （其它三种「全部实心 / 双色调 / 只加粗」都被否了）。
   * ⚠️ 桌面侧栏**不用** `IconOn`：那儿的选中态整行都有底色和颜色，
   *    再换成实心只是多一层强调，反而糊。
   */
  IconOn?: FC<{ className?: string }>
  /**
   * 用 emoji 代替 SVG 图标（填了就不渲染 Icon / IconOn）。
   *
   * 2026-12：用户要求 Tab 图标统一换成 emoji，值日用「和「我的」页那张卡一致的 🧹」。
   * 两套 Tab（经典 / 清新）和侧栏都读这个字段，换图标只改 TABS 一处。
   */
  emoji?: string
  /**
   * 只在**网页版**出现的 Tab。原生壳里过滤掉 —— App 里不该有「下载 App」的入口，
   * 用户手上拿着的那个就是。见下面的 tabsFor()。
   */
  webOnly?: boolean
}

/**
 * 底部 Tab 与桌面侧栏共用的一份导航表。
 *
 * 2026-12：把「路线」「影集」从导航里下掉（页面与路由保留，手输 hash 仍可进入），
 * 「值日」进 Tab。现在原生 **5 格**、网页 **6 格**（网页多一个「下载」）。
 * 标签仍取 **2 字** —— 底部胶囊容器 max-w-md、每项 flex-1，多一个字就会挤。
 * 顺带一提：指示条的位置和宽度就是靠这个数组的**长度**和**序号**算的
 * （见 TabBar 里的 activeIdx / dropX），往这儿加一项不用改别处。
 */
export const TABS: Tab[] = [
  { to: '/courses', label: '课程', Icon: IconCalendar, IconOn: IconCalendarFilled, emoji: '📅' },
  { to: '/dorm', label: '值日', Icon: IconSparkle, emoji: '🧹' },
  { to: '/deeds', label: '善举', Icon: IconHeart, IconOn: IconHeartFilled, emoji: '❤️' },
  { to: '/messages', label: '消息', Icon: IconMail, IconOn: IconMailFilled, emoji: '✉️' },
  { to: '/profile', label: '我的', Icon: IconUser, IconOn: IconUserFilled, emoji: '👤' },
  { to: '/settings', label: '设置', Icon: IconSettings, emoji: '⚙️' },
  { to: '/download', label: '下载', Icon: IconDownload, IconOn: IconDownloadFilled, emoji: '⬇️', webOnly: true },
]

/**
 * 清新版**不要**的功能。
 *
 * 用户拍板：「新风格去掉善举」。只做到**导航层** —— 页面与路由本身还在，
 * 手输 hash 或从旧链接进来照样能用。
 *
 * ⚠️ 用 `to` 精确匹配，不用 label：标签文案改过一次，路由才是稳定标识。
 */
const FRESH_HIDDEN = new Set(['/deeds'])

/**
 * 当前风格实际该显示哪些 Tab。底部 Tab 和桌面侧栏共用这一份。
 *
 * ⚠️ 侧栏 2026-10 起也走这个函数了：新风格要同时收掉侧栏里的「路线 / 善举」，
 *    只收底部、侧栏照旧的话，桌面用户会以为那两格是坏的。
 */
export function tabsFor(style: UiStyle): Tab[] {
  return TABS.filter((t) => {
    if (style === 'fresh' && FRESH_HIDDEN.has(t.to)) return false
    if (t.webOnly && Capacitor.isNativePlatform()) return false
    return true
  })
}

import UnreadBadge from './UnreadBadge'

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-moss text-[0.9375rem] font-bold text-white">
        {BRAND.glyph}
      </span>
      <div className="leading-tight">
        <div className="text-[0.875rem] font-bold text-ink">{BRAND.name}</div>
        {/* 副标题为 null 的牌子（安卓版）整行不渲染 */}
        {!compact && BRAND.subtitle && (
          <div className="text-[0.65625rem] text-muted">{BRAND.subtitle}</div>
        )}
      </div>
    </div>
  )
}

/** 桌面端左侧栏 */
function SideNav({ tabs }: { tabs: Tab[] }) {
  const name = useUserStore((s) => s.name)
  const unread = useMessageStore((s) => s.unread)
  const points = useUserStore((s) => s.points)
  const username = useUserStore((s) => s.user?.username ?? '')
  const logout = useUserStore((s) => s.logout)

  async function onLogout() {
    if (!window.confirm('退出登录？退出后这台设备上要重新登录才能看数据。')) return
    await logout()
    clearAll()
  }

  return (
    // glass-bar 而不是 glass：侧栏是 fixed 导航层，要糊的是从底下滚过去的 DOM，
    // WebGL canvas 看不到那些内容。换成 glass-bar 后它同时脱离了 .card/.glass
    // 的折射集合（GLX 那条「.glass 一律摘 blur」的无层规则会把它误伤）。
    <aside className="glass-bar fixed inset-y-0 left-0 z-30 hidden w-[220px] flex-col border-r border-line/70 px-4 py-6 wide:flex">
      {/* 品牌区就是「回首页」，和 Tab 一样是平行目的地，不往历史里压条目 */}
      <NavLink to="/courses" replace className="mb-8 block px-2">
        <Brand />
      </NavLink>

      <nav className="flex flex-col gap-1">
        {tabs.map(({ to, label, Icon, emoji }) => (
          <NavLink
            key={to}
            to={to}
            // 切 Tab 用 replace：底部导航是「平行目的地」，不是一级一级的页面。
            // push 的话历史会变成「课程 → 影集 → 消息 …」，在「消息」根页按返回
            // 会一路倒着逛回刚才那几个 Tab；replace 之后在任何一个 Tab 根页按
            // 返回都是退出 App，和主流安卓应用一致（见 utils/back.ts 的说明）。
            replace
            className={({ isActive }) =>
              [
                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-[0.84375rem] transition',
                isActive
                  ? 'bg-moss/10 font-medium text-moss'
                  : 'text-muted hover:bg-white/70 hover:text-ink',
              ].join(' ')
            }
          >
            <span className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center">
              {emoji ? (
                <span className="text-[0.95rem] leading-none" aria-hidden="true">
                  {emoji}
                </span>
              ) : (
                <Icon className="h-[18px] w-[18px]" />
              )}
              <UnreadBadge count={to === '/messages' ? unread : 0} />
            </span>
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto rounded-card border border-line/60 bg-white/60 px-3.5 py-3">
        <div className="truncate text-[0.8125rem] font-medium text-ink">{name}</div>
        <div className="mt-0.5 text-[0.71875rem] text-muted">
          {levelOf(points)} · {points} 分
        </div>
        {username && (
          <div className="mt-0.5 truncate text-[0.65625rem] text-pale">@{username}</div>
        )}
        <button
          type="button"
          onClick={onLogout}
          className="mt-2.5 w-full rounded-md border border-line/70 py-1.5 text-[0.71875rem] text-muted transition hover:border-cinnabar/35 hover:text-cinnabar"
        >
          退出登录
        </button>
      </div>

      <div className="mt-3 px-1 text-[0.65625rem] leading-relaxed text-pale">{BRAND.tagline}</div>
    </aside>
  )
}

/** 移动端底部 Tab 栏（经典版） */
function TabBar({ tabs }: { tabs: Tab[] }) {
  const unread = useMessageStore((s) => s.unread)
  const { pathname } = useLocation()

  /*
   * 形状：**两端半圆的悬浮胶囊**。
   *   `rounded-full` → radius = 栏高一半，正是「半圆」；
   *   `max-w-md` + `px-3` → 左右各离屏幕边 12px，胶囊两端才真的看得见圆；
   *   `pb = 安全区 + 12px` → 底边浮起来，让它读起来是「浮在内容上」而不是钉死。
   *
   * ⚠️ 外层 nav 自己**一点可见部分都没有**，必须 pointer-events-none：
   *    做成悬浮之后它的两侧和下方都是透明的，事件不摘掉那两块就会挡住底下的内容
   *    （以前铺满整条底边，不存在这个问题）。胶囊自己再 pointer-events-auto 收回来。
   *
   * ⚠️ 圆角必须落在胶囊**自己**身上、宽度也由自己限制，不能靠外层：
   *    外层的宽度是满屏的，圆角画在满屏的框上两端就在屏幕外，看不出是半圆。
   */
  const n = tabs.length

  /**
   * 选中项落在第几格。指示条靠它定位。
   *
   * ⚠️ 判据必须和 NavLink 的 isActive **逐字一致**（v6 默认 `end={false}`，也就是
   *    `pathname === to || pathname.startsWith(to + '/')`）。两边分叉的表现是
   *    「文字选中了，指示条停在旁边那格」—— 不报错、不崩，只能靠肉眼发现。
   * ⚠️ 一个都没匹配上（页面不属于任何 Tab）时退回第 0 格，**不是不显示指示条**：
   *    一条没有指示条的 Tab 栏看着像坏了。
   */
  const activeIdx = Math.max(
    0,
    tabs.findIndex((t) => pathname === t.to || pathname.startsWith(t.to + '/')),
  )

  /** 指示条中心的位置。用百分比，省得知道胶囊有多宽 */
  const dropX = `${((activeIdx + 0.5) * 100) / n}%`

  /*
   * 切换 Tab 时给指示条加一次「拉伸」动画（缩 → 拉长 → 回弹），模拟水珠滑动。
   * 每次 activeIdx 变化都先移除再强制重排，否则连续切换只有第一次能触发。
   */
  const dropRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = dropRef.current
    if (!el) return
    el.classList.remove('tab-drop--moving')
    void el.offsetWidth
    el.classList.add('tab-drop--moving')
    const timer = window.setTimeout(() => el.classList.remove('tab-drop--moving'), 500)
    return () => window.clearTimeout(timer)
  }, [activeIdx])

  /*
   * 跟随指尖：按住 Tab 栏拖动时，水珠实时跟手；滑到哪一格就切到哪一格。
   * 松手后吞掉这次 click，避免又把按下的那一格再切一次。
   */
  const nav = useNavigate()
  const barRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    id: number
    startX: number
    moved: boolean
    lastX: number
    lastT: number
    speed: number
  } | null>(null)
  const suppressClick = useRef(false)
  /**
   * 形变动画循环。
   *   target  —— 目标拉伸量，由**速度和加速度**算出
   *   k       —— 当前拉伸量，每帧向 target 逼近（弹簧回弹的感觉）
   *   lastAt  —— 最近一次手指移动的时刻；超过 90ms 没动就把 target 归零
   *
   * 所以：猛加速 → target 变大 → 水珠被拉长；一停手 → target 归零 →
   * 水珠自己缩回圆形；减速 → 加速度为负，不参与拉伸，自然回收。
   */
  const anim = useRef({ raf: 0, k: 0, target: 0, lastAt: 0, lastV: 0 })

  const startLoop = () => {
    const st = anim.current
    cancelAnimationFrame(st.raf)
    const loop = () => {
      const drop = dropRef.current
      if (!drop) return
      // 停手超过 90ms：目标归零，水珠回弹
      if (performance.now() - st.lastAt > 90) st.target = 0
      st.k += (st.target - st.k) * 0.22
      if (Math.abs(st.k) < 0.002) st.k = 0
      drop.style.transform = `translateX(-50%) scaleX(${1 + st.k}) scaleY(${1 - st.k * 0.3})`
      st.raf = requestAnimationFrame(loop)
    }
    st.raf = requestAnimationFrame(loop)
  }

  const stopLoop = () => {
    cancelAnimationFrame(anim.current.raf)
    anim.current.raf = 0
  }

  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = {
      id: e.pointerId,
      startX: e.clientX,
      moved: false,
      lastX: e.clientX,
      lastT: performance.now(),
      speed: 0,
    }
    anim.current.k = 0
    anim.current.target = 0
    anim.current.lastAt = performance.now()
    anim.current.lastV = 0
    // 捕获指针：手指滑出底栏也继续收到 move/up，不会中途丢事件
    barRef.current?.setPointerCapture?.(e.pointerId)
    startLoop()
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current
    if (!d || d.id !== e.pointerId) return
    const bar = barRef.current
    const drop = dropRef.current
    if (!bar || !drop) return

    const dx = e.clientX - d.startX
    if (!d.moved && Math.abs(dx) < 6) return
    d.moved = true

    // 速度 + 加速度（都取绝对值，方向不影响拉伸量）
    const now = performance.now()
    const dt = Math.max(1, now - d.lastT)
    const v = Math.abs(e.clientX - d.lastX) / dt
    const a = (v - anim.current.lastV) / dt
    d.speed = d.speed * 0.65 + v * 0.35
    anim.current.lastV = v
    anim.current.lastAt = now
    d.lastX = e.clientX
    d.lastT = now

    // 目标拉伸：速度贡献为主，**正向加速度**额外加成；减速不加成（自然回收）
    const target = Math.min(Math.max(v * 0.55 + Math.max(a, 0) * 120, 0), 0.6)
    anim.current.target = target

    const rect = bar.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))

    // left 跟手；transform 由动画循环统一更新
    drop.classList.remove('tab-drop--moving')
    drop.style.transition = 'none'
    drop.style.left = `${ratio * 100}%`

    // 滑到哪格切哪格
    const idx = Math.min(tabs.length - 1, Math.max(0, Math.floor(ratio * tabs.length)))
    const targetTab = tabs[idx]
    if (targetTab && targetTab.to !== tabs[activeIdx]?.to) nav(targetTab.to)
  }

  const endDrag = () => {
    const d = dragRef.current
    if (!d) return
    dragRef.current = null
    if (d.moved) suppressClick.current = true

    stopLoop()
    const drop = dropRef.current
    if (!drop) return
    // 松手吸附的速度也跟手速走：快滑 → 180ms 干脆吸附；慢滑 → 380ms 柔和归位
    const dur = d.speed > 0.8 ? 180 : d.speed > 0.3 ? 260 : 380
    drop.style.transition = `left ${dur}ms cubic-bezier(0.22, 0.9, 0.3, 1), transform ${dur}ms cubic-bezier(0.22, 0.9, 0.3, 1)`
    drop.style.left = ''
    drop.style.transform = ''
    window.setTimeout(() => {
      if (drop) drop.style.transition = ''
    }, dur + 60)
  }

  return (
    <nav
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 wide:hidden"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}
    >
      {/*
        ⚠️ 这里**故意不挂 `.glass-bar`**。玻璃住在 `.tab-capsule::before` 上，
           指示条要压在玻璃**上面**；backdrop-filter 落在元素上的话，整个元素范围
           都会被糊，指示条也就跟着一起糊了。详见 index.css 里 .tab-capsule 那一节。
        ⚠️ 别把 `bg-paper/95` 之类的底加回来（utilities 层会盖过 .tab-capsule），
           也别加 `shadow-*` 工具类（会把胶囊的外阴影整个替掉）。
      */}
      <div
        ref={barRef}
        className="tab-capsule pointer-events-auto flex w-full max-w-md"
        style={{ '--drop-x': dropX, '--tab-count': n } as CSSProperties}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClickCapture={(e) => {
          if (suppressClick.current) {
            e.preventDefault()
            e.stopPropagation()
            suppressClick.current = false
          }
        }}
      >
        {/*
          指示条。**唯一**的选中指示器 —— 四个 NavLink 只负责变色和字重。
          形状是「两边是半圆的长方形」，宽度靠 --tab-count 算（原生四格、网页七格）。

          ⚠️ 它必须排在 NavLink 前面（同层叠里靠 DOM 顺序分先后，谁在后面谁在上）。
        */}
        <span ref={dropRef} className="tab-drop" aria-hidden="true" />

        {tabs.map(({ to, label, Icon, IconOn, emoji }) => (
          <NavLink
            key={to}
            to={to}
            // 切 Tab 用 replace，理由见侧栏 NavLink 上面那段：底部 Tab 是平行目的地，
            // 不该在历史里堆成一条「逛过的 Tab」链
            replace
            // 点当前这一格 = 回到这一页的开头。底部导航的惯例，清新版那边也有一份
            onClick={(e) => {
              if (e.currentTarget.getAttribute('aria-current') === 'page') {
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }
            }}
            className={({ isActive }) =>
              [
                'tab-press flex flex-1 flex-col items-center gap-1 pb-2 pt-2.5 text-[0.65625rem] transition',
                isActive ? 'text-moss' : 'text-pale',
              ].join(' ')
            }
          >
            {({ isActive }) => (
              <>
                {/* 未选中态原来还叠了个 opacity-80。颜色已经调暗过一次，
                    再降透明度等于把对比度又还回去（见 index.css 里
                    `html[data-glass] .glass-bar .text-pale` 那段），索性去掉。
                    现在选中 / 未选中靠三样区分：颜色、字重，以及**线性换实心**
                    （指示条已经把「选中」这件事指出来了，图标再换实心是第二道）。 */}
                <span className="relative flex h-[21px] w-[21px] items-center justify-center">
                  {emoji ? (
                    <span className="text-[1.1rem] leading-none" aria-hidden="true">
                      {emoji}
                    </span>
                  ) : isActive && IconOn ? (
                    <IconOn className="h-[21px] w-[21px]" />
                  ) : (
                    <Icon className="h-[21px] w-[21px]" />
                  )}
                  <UnreadBadge count={to === '/messages' ? unread : 0} />
                </span>
                <span className={isActive ? 'font-medium' : ''}>{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}

export default function AppShell({ children }: { children: ReactNode }) {
  /*
   * 液态玻璃的「跟随高光」。监听是**事件委托**到 document 上的，整个应用里
   * 只需要挂这一次；换页时组件不重挂，光斑照样跟着指针走。
   * 传回的函数负责摘监听、取消 rAF 定时器、把最后亮着的那张卡熄灭。
   *
   * ⚠️ 这个 useEffect 属于 AppShell（学生端外壳）。后台 AdminShell 不走这里，
   *    所以后台卡片没有跟随高光 —— 那是有意的，见 index.css 里 .app-shell 的说明。
   */
  useEffect(() => initGlassLight(), [])

  /* 站内信弹窗（「进应用就把最新那条摆到脸上」）。两个外壳共用同一份接线，
     理由和时机都写在 MessageDialog.tsx 那个 useStartupMessage 上 */
  const { popup, ack } = useStartupMessage()

  /*
   * 界面风格。这一层只影响**导航项的数量**（清新版没有路线 / 善举）和
   * **底部 Tab 的造型**；配色、圆角、玻璃一律由 CSS 按 <html data-style> 接管，
   * 页面组件一个都不重渲染。
   */
  const style = useStyleStore((s) => s.style)
  const tabs = tabsFor(style)

  /*
   * 清新版的页面下边距比经典版大一点：它的 Tab 栏是实心白胶囊，卡片贴太近会
   * 显得顶在一起（经典版的玻璃本身有留白感）。pb-28 = 112px，够 68px 的胶囊
   * + 12px 悬浮 + 安全区。
   */
  const mainPad = style === 'fresh' ? 'pb-28' : 'pb-24'

  /*
   * 每个版本首次启动的更新介绍。惰性初始化里读 localStorage —— 首帧就决定挂不挂，
   * 不能放在 effect 里，否则用户会先看到一帧页面再被过场盖住。
   * 「看过」的标记由 FeatureTour 自己写（跳过和看完都算）。
   */
  const [tourOpen, setTourOpen] = useState(() => shouldShowTour())

  return (
    <div className="app-shell min-h-app">
      <SideNav tabs={tabs} />
      <main className="wide:pl-[220px]">
        <div
          className={`mx-auto w-full max-w-[1200px] px-4 pt-5 wide:px-9 wide:pb-12 wide:pt-9 ${mainPad}`}
        >
          {children}
        </div>
      </main>
      {style === 'fresh' ? <FreshTabBar tabs={tabs} /> : <TabBar tabs={tabs} />}
      {/*
        站内信弹窗。Sheet 自己 portal 到 body，放这儿只是图上好读。
        ⚠️ 演示过场开着的时候**不能**弹：两者都盖在页面之上，站内信会被压在
           过场底下（过场是 z-80），用户看不到却在返回时发现红点没了。
           演示关掉之后 `tourOpen` 变 false，这一块自然补上。
      */}
      {popup && !tourOpen && <MessageDialog message={popup} onClose={ack} />}

      {/* 版本更新介绍。z-index 比站内信（Sheet 的 z-50）和 Toast（z-60）都高 */}
      {tourOpen && <FeatureTour onDone={() => setTourOpen(false)} />}
    </div>
  )
}
