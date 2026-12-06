import { useEffect, useRef, type CSSProperties } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useMessageStore } from '@/store/useMessageStore'
import UnreadBadge from './UnreadBadge'
import type { Tab } from './AppShell'

/**
 * 清新版的底部 Tab 栏。
 *
 * 和经典版的 `TabBar`（在 AppShell.tsx 里）是**两个独立实现**，不是参数化的同一个
 * 组件 —— 两者的结构差得太多：
 *
 *   经典版  玻璃胶囊（::before 玻璃）+ 半透明白的指示条
 *   清新版  实心白胶囊 + 主色淡染的指示条
 *
 * 两块指示条现在都是「两边半圆的长方形」，但材质和底色不同（透明白 vs 主色淡染），
 * 而且两套胶囊的玻璃 / 实心结构完全不同。硬塞进一个组件会得到一堆
 * `style === 'fresh' ? … : …`，不值得为了「只写一份」把风险摊到两套上。
 * 共用的是**数据**：TABS 数组和「当前第几格」的算法（见下面 activeIdx 的说明）。
 *
 * ## 为什么指示块用百分比定位
 *
 * 每格是 `flex-1`，宽度随屏幕变；写死 px 会在窄屏上串格。`left` 用
 * `(idx + 0.5) / n`，再 `translateX(-50%)` 把块的中心对到那一格的中心 ——
 * 和经典版指示条的 dropX 是同一套算法，两边切风格时指示器不会跳位。
 */
export default function FreshTabBar({ tabs }: { tabs: Tab[] }) {
  const unread = useMessageStore((s) => s.unread)
  const { pathname } = useLocation()

  const n = tabs.length

  /*
   * ⚠️ 判据必须和 NavLink 的 isActive 逐字一致（v6 默认 end={false}）：
   *    `pathname === to || pathname.startsWith(to + '/')`。
   *    两边分叉的表现是「字变色了，色块停在旁边那格」—— 不报错，只能靠肉眼发现。
   * ⚠️ 一个都没匹配上时退回第 0 格，不是不显示：一条没有指示器的 Tab 栏看着像坏了。
   */
  const activeIdx = Math.max(
    0,
    tabs.findIndex((t) => pathname === t.to || pathname.startsWith(t.to + '/')),
  )

  // 切换 Tab 时指示块做一次「缩 → 拉长 → 回弹」的水珠动画
  const thumbRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = thumbRef.current
    if (!el) return
    el.classList.remove('fresh-tabs__thumb--moving')
    void el.offsetWidth
    el.classList.add('fresh-tabs__thumb--moving')
    const timer = window.setTimeout(() => el.classList.remove('fresh-tabs__thumb--moving'), 500)
    return () => window.clearTimeout(timer)
  }, [activeIdx])

  /*
   * 跟随指尖：按住底栏拖动，水珠实时跟手，滑到哪格切哪格；
   * 拉伸和松手吸附的速度都跟手指滑动的快慢走。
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

  /** 指示块正常位置（和 JSX 里的 style 一致） */
  const thumbLeft = () => `calc(0.375rem + (100% - 0.75rem) * ${(activeIdx + 0.5) / n})`

  /**
   * 形变动画循环（和经典版同一套）：target 由速度和加速度算，
   * k 每帧向 target 逼近；停手 90ms 后 target 归零，水珠自己回圆。
   */
  const anim = useRef({ raf: 0, k: 0, target: 0, lastAt: 0, lastV: 0 })

  const startLoop = () => {
    const st = anim.current
    cancelAnimationFrame(st.raf)
    const loop = () => {
      const thumb = thumbRef.current
      if (!thumb) return
      if (performance.now() - st.lastAt > 90) st.target = 0
      st.k += (st.target - st.k) * 0.22
      if (Math.abs(st.k) < 0.002) st.k = 0
      thumb.style.transform = `translate(-50%, -50%) scaleX(${1 + st.k}) scaleY(${1 - st.k * 0.3})`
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
    const thumb = thumbRef.current
    if (!bar || !thumb) return

    const dx = e.clientX - d.startX
    if (!d.moved && Math.abs(dx) < 6) return
    d.moved = true

    const now = performance.now()
    const dt = Math.max(1, now - d.lastT)
    const v = Math.abs(e.clientX - d.lastX) / dt
    const a = (v - anim.current.lastV) / dt
    d.speed = d.speed * 0.65 + v * 0.35
    anim.current.lastV = v
    anim.current.lastAt = now
    d.lastX = e.clientX
    d.lastT = now

    const target = Math.min(Math.max(v * 0.55 + Math.max(a, 0) * 120, 0), 0.6)
    anim.current.target = target

    const rect = bar.getBoundingClientRect()
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))

    thumb.classList.remove('fresh-tabs__thumb--moving')
    thumb.style.transition = 'none'
    thumb.style.left = `${ratio * 100}%`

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
    const thumb = thumbRef.current
    if (!thumb) return
    const dur = d.speed > 0.8 ? 180 : d.speed > 0.3 ? 260 : 380
    thumb.style.transition = `left ${dur}ms cubic-bezier(0.22, 0.9, 0.3, 1), transform ${dur}ms cubic-bezier(0.22, 0.9, 0.3, 1)`
    // 清掉 inline left，交给容器上的 --thumb-left（React 已经更新到目标格）
    thumb.style.left = ''
    thumb.style.transform = ''
    window.setTimeout(() => {
      if (thumb) thumb.style.transition = ''
    }, dur + 60)
  }

  return (
    <nav
      className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 wide:hidden"
      style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 0.75rem)' }}
    >
      <div
        ref={barRef}
        className="fresh-tabs pointer-events-auto w-full max-w-md"
        style={
          {
            // 指示块的宽度按格数算，见 fresh.css 里 .fresh-tabs__thumb
            '--tab-count': n,
            // 指示块的水平位置（0.375rem 是胶囊左右内边距，见 fresh.css）
            '--thumb-left': thumbLeft(),
          } as CSSProperties
        }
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
          位置走容器上的 `--thumb-left` 变量，不用内联 style.left ——
          拖动时 JS 会写 inline left，React 每次切换重渲染若再写 style.left
          就会把跟手的位置重置掉（「拖到一半跳回去」就是它）。
        */}
        <span ref={thumbRef} className="fresh-tabs__thumb" aria-hidden="true" />

        {tabs.map(({ to, label, Icon, IconOn, emoji }) => (
          <NavLink
            key={to}
            to={to}
            // 切 Tab 不压历史，理由见经典版 TabBar 里 NavLink 上的注释
            replace
            // 点当前这一格时把页面滚回顶部。底下的页面可能已经滚了很远，
            // 再点一次 Tab 是「回到这一页的开头」最自然的手势
            onClick={(e) => {
              if (e.currentTarget.getAttribute('aria-current') === 'page') {
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }
            }}
            className={({ isActive }) =>
              [
                'tab-press relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[0.6875rem] transition-colors',
                isActive ? 'font-medium text-moss' : 'text-muted',
              ].join(' ')
            }
          >
            {({ isActive }) => (
              <>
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
                  {to === '/messages' && <UnreadBadge count={unread} />}
                </span>
                <span>{label}</span>
              </>
            )}
          </NavLink>
        ))}
      </div>
    </nav>
  )
}
