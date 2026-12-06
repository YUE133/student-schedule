import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { useNavigate } from 'react-router-dom'
import type { Course } from '@/types'
import { courseBlockStyle } from '@/utils/courseColor'
import { WEEK_NAMES, currentWeek, sessionDone } from '@/utils/date'
import { periodRange } from '@/utils/periods'
import {
  IconCalendar,
  IconCheck,
  IconChevronRight,
  IconClock,
  IconPin,
  IconUser,
} from './Icons'

/**
 * 课表「卡片模式」：当天的课叠成一摞，往**任意方向**滑一下就是打卡。
 *
 * 改进建议的原文是「当天课表改为单独卡片，可左右上下滑动完成课程打卡，
 * 全天打卡完成加入完成绘制动画，界面通过动画还原成普通样式」，四件事对应：
 *
 *   1. 单独卡片 —— 每节课一张大卡，叠成一摞（`pending.slice(i, i + STACK)`）
 *   2. 上滑打卡 —— 往上滑过阈值 = 这一节上完了。**方向有含义**，照 vivo
 *      OriginOS「随手清」那套手感：一个方向做掉、别的方向先放着。这里的映射是
 *        · 上滑     → 打卡（这一节上完了）
 *        · 左滑     → 看这一摞里的下一张（**只是翻看，不打卡**）
 *        · 右滑/下滑 → 去看当天的课表（卡片模式一次只看得见一节，
 *                      想看全天安排时不用先退出去再找）
 *      每条方向都会在**松手之前**把后果写在卡片上（`signal`），所以不用背口诀。
 *      取消打卡不在卡片模式里做 —— 回课表点小圆点，那里本来就是它的位置。
 *   ⚠️ 翻到的不是「第一张」而是「当前显示的那张」：`i` 是浏览位，上滑打卡打的
 *      就是屏幕上这一张。打完卡 `i` 归零 —— 那一节已经从 pending 里消失了，
 *      位置留着会让用户盯着 A 卡打出 B 的卡。
 *   3. 完成绘制动画 —— 当天能打的卡全打完，一条圆环 + 一个对勾自己「画」出来
 *   4. 还原成普通样式 —— 动画播完，整块淡出缩放，父组件切回课表视图
 *
 * ## 为什么拖动只写 DOM、不进 React 状态
 *
 * `pointermove` 一秒能来 60 次。每次都 `setState` 就等于每秒重建 60 次这棵子树
 * （卡片里有 SVG、有文字），中端手机上直接掉帧。这里跟手的那部分**直接改
 * `el.style.transform`**，React 状态里只留三个「跨越档位才会变」的值：
 * `signal`（none / check / list 三态，决定卡片上那条提示写什么）、
 * `busy`（正在提交）、`boom`（播完成动画）。
 *
 * ⚠️ 因此**不要给卡片传 `style` prop** —— React 一旦管理了 style 对象，
 *    就会在我们手写的 transform 上反复 diff、把它抹掉。
 *
 * ## 为什么卡片飞出去不用动画状态
 *
 * 打卡成功后 store 里的 `checkedDates` 变了，`pending` 派生出来就不再含这门课，
 * 卡片自然从这一摞里消失 —— 不需要「正在飞出」这种状态去记它。唯一的时序问题是
 * 「飞出的 CSS 过渡」和「React 卸载节点」谁先谁后，这里靠 `await onToggle`
 * 在服务端确认之后才让 store 更新，天然错开了。
 */

/** 拖动多远算一次手势。小于它松手 = 弹回原位 */
const THRESHOLD = 76

/** 一摞最多同时画几张。再往下压也看不见，白渲染 */
const STACK = 3

/** 飞出去的总位移（px）。固定长度、方向延续手指，所以怎么甩都飞得干净 */
const FLY = 560

/**
 * 这一下松手会做什么。**拖动过程中实时算**，卡片上那个提示条按它换文案。
 *
 *   none  还没够远 —— 松手弹回去
 *   check 往上滑够远了 —— 松手打卡
 *   next  往左滑够远了 —— 松手看这一摞里的下一张（不打卡）
 *   list  往右/下滑够远了 —— 松手去看当天的课表
 */
type Signal = 'none' | 'check' | 'next' | 'list'

/**
 * 判定一次位移落在哪个方向。**先认纵向朝上（打卡），再认横向朝左（翻下一张）**，
 * 剩下的（右滑、下滑、斜着滑）都归「看课表」—— 出口留一个就够，多认一种只是多一种记错的机会。
 *
 * ⚠️ 「横向为主」必须带 `Math.abs(dx) > Math.abs(dy)`：斜着往左上滑很常见，
 *    不判主次的话它会被当成翻页，而用户心里想的是打卡。
 */
function signalOf(dx: number, dy: number): Signal {
  if (Math.hypot(dx, dy) < THRESHOLD) return 'none'
  if (dy < 0 && Math.abs(dy) > Math.abs(dx)) return 'check'
  if (dx < 0 && Math.abs(dx) > Math.abs(dy)) return 'next'
  return 'list'
}

/** 一行时间摘要。和 CourseItem 里那条同口径，但那边的行更窄，没复用 */
function whenText(c: Course): string {
  const s = c.schedule
  if (s.kind === 'once') {
    const d = new Date(s.startAt)
    const e = new Date(s.endAt)
    const hm = (x: Date) => x.toTimeString().slice(0, 5)
    return `${hm(d)} — ${hm(e)}`
  }
  return `第 ${s.startPeriod}—${s.endPeriod} 节 · ${periodRange(
    s.startPeriod,
    s.endPeriod,
    c.place,
  )}`
}

/**
 * 全天完成的那张脸：圆环先自己画出来，对勾跟着画，文字最后浮上来。
 *
 * ⚠️ 圆环的起点旋转写成 SVG 的 `transform` 属性、**不能**给整个 `<svg>` 挂
 *    `-rotate-90`：那会把对勾一起转 90°。
 */
function FinishFace({ count }: { count: number }) {
  return (
    <div className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-card bg-white/75 backdrop-blur-sm">
      <svg viewBox="0 0 120 120" className="h-28 w-28 text-moss" aria-hidden="true">
        {/* 底环：一直在，给描出来的那一圈当参照，不然中途看着像个歪的括号 */}
        <circle
          cx="60"
          cy="60"
          r="46"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          className="opacity-20"
        />
        <circle
          cx="60"
          cy="60"
          r="46"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          transform="rotate(-90 60 60)"
          className="deck-drawn-ring"
          /* 2πr ≈ 289，写成 300 保证首尾不露缝 */
          style={{ strokeDasharray: 300, strokeDashoffset: 300 }}
        />
        <path
          d="M40 62 54 76 82 44"
          fill="none"
          stroke="currentColor"
          strokeWidth="5.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="deck-drawn-tick"
          /* 这条折线长约 62，取 70 */
          style={{ strokeDasharray: 70, strokeDashoffset: 70 }}
        />
      </svg>
      <p className="deck-pop mt-4 text-[0.9375rem] font-medium text-ink">今天全部上完</p>
      <p className="deck-pop mt-1 text-[0.75rem] text-muted">{count} 节课 · 一节没漏</p>
    </div>
  )
}

/**
 * 「进来的时候就已经全打完了」——静态表扬，不播动画。
 *
 * 和表扬动画的区别是**有没有见证那一下**：动画是给「刚滑完最后一张」的人看的，
 * 每次进卡片模式都重播一遍只会招人烦。
 */
function StaticDone({ count, onBack }: { count: number; onBack: () => void }) {
  return (
    <div className="card mt-3 flex flex-col items-center gap-3 py-12">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-moss/12 text-moss">
        <IconCheck className="h-7 w-7" />
      </span>
      <div className="text-center">
        <p className="text-[0.875rem] font-medium text-ink">今天已经全部上完</p>
        <p className="mt-1 text-[0.75rem] text-muted">{count} 节课 · 一节没漏</p>
      </div>
      <button type="button" className="btn-ghost" onClick={onBack}>
        回到课表
      </button>
    </div>
  )
}

export default function CourseDeck({
  courses,
  date,
  weekday,
  checkable,
  onToggle,
  onDismiss,
}: {
  /** 这一天的全部课程（调用方已按开始时刻排好） */
  courses: Course[]
  /** 这一天的 `'YYYY-MM-DD'` */
  date: string
  /** 1~7，只在卡片上写「周三」用 */
  weekday: number
  /** 这一天整体能不能打卡（本周 && 不晚于今天）。false 时整摞只读 */
  checkable: boolean
  /** 打卡 / 取消打卡。**返回是否真的成功了** —— 卡片飞不飞全看它 */
  onToggle: (c: Course, date: string) => Promise<boolean>
  /** 完成动画 + 淡出播完，由父组件切回普通视图 */
  onDismiss: () => void
}) {
  const nav = useNavigate()

  /** 一节课能不能打卡：这一天整体可打，且它是周期性课程。
   *  once 课的完成状态走详情页那个按钮，后端对 once 的打卡请求也是 400 */
  const tickable = (c: Course) => checkable && c.schedule.kind === 'weekly'

  const total = courses.filter(tickable).length
  const pending = courses.filter((c) => tickable(c) && !sessionDone(c, date))
  const allDone = total > 0 && pending.length === 0

  const topRef = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; y: number } | null>(null)
  const off = useRef({ dx: 0, dy: 0 })
  const dragged = useRef(false)

  const [signal, setSignal] = useState<Signal>('none')
  const [busy, setBusy] = useState(false)
  const [boom, setBoom] = useState(false)
  const [shut, setShut] = useState(false)

  /**
   * 浏览位：现在看的是这一摞里的第几张。左滑 +1（到头就停），打卡成功后归零。
   *
   * ⚠️ 渲染时还要再夹一次（`i`）—— 打卡让 pending 变短的那一帧，idx 可能已经
   *    越界了。只靠 setIdx 夹，中间那一帧会读到 undefined（卡片直接空白）。
   */
  const [idx, setIdx] = useState(0)
  const i = Math.min(idx, Math.max(0, pending.length - 1))

  useEffect(() => {
    setIdx((v) => (v >= pending.length ? Math.max(0, pending.length - 1) : v))
  }, [pending.length])

  /** 进来之后有没有见过「还有没打的课」。见过才值得庆祝，见 StaticDone 的说明 */
  const everHad = useRef(false)
  const announced = useRef(false)

  /* 父组件每次渲染都会传新的 onDismiss（inline 箭头函数），写进依赖里会让
     完成动画的定时器每次都被清掉。存进 ref，effect 只认值与长度 */
  const dismiss = useRef(onDismiss)
  useEffect(() => {
    dismiss.current = onDismiss
  }, [onDismiss])

  /*
   * 全天完成的判定。
   *
   * ⚠️ 必须是 `useLayoutEffect`：改成 useEffect 的话，最后一张卡片滑走的那一帧
   *    会先 paint 出「空的一摞」，下一帧才盖上动画 —— 肉眼看得见闪一下。
   *    layout effect 在 paint 之前同步跑，setBoom 当场重渲染，接得上。
   * ⚠️ 本组件由父组件用 `key={date}` 挂载，切天会整块重来，所以这三个 ref
   *    不用自己处理「换了一天」的情况。
   */
  useLayoutEffect(() => {
    if (pending.length > 0) {
      everHad.current = true
      return
    }
    if (total === 0 || announced.current) return
    announced.current = true
    // 一进来就全完成：只摆静态那一眼，不庆祝
    if (!everHad.current) return

    setBoom(true)
    /* 时间轴（和 index.css 里那几条 animation-delay 对齐）：
       0     圆环开始画
       0.68s 对勾开始画，1.1s 画完
       0.95s 文字浮上来
       1.95s 整块淡出
       2.50s 交还给父组件                                            */
    const a = window.setTimeout(() => setShut(true), 1950)
    const b = window.setTimeout(() => dismiss.current(), 2500)
    return () => {
      window.clearTimeout(a)
      window.clearTimeout(b)
    }
  }, [total, pending.length])

  /* ── 手势 ── 三个 handler 都直接写 DOM，不经过 React 状态（见文件头） ── */

  function onDown(e: ReactPointerEvent<HTMLDivElement>) {
    /* 卡片右下角那个「看详情」是个真按钮，点它不该启动手势 ——
       不拦的话，pointerup 里会再 nav 一次，用户点一下多出一条历史记录。
       拦在 pointerdown 上而不是给按钮加 onClick 的 stopPropagation：
       pointerdown 早就冒泡到卡片了，那时候再停已经晚了。 */
    if ((e.target as HTMLElement).closest('button')) return
    if (busy || boom || !pending.length) return
    // 捕获指针：手指滑出卡片范围之后仍然收得到 move/up，不然松手事件会丢
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = { x: e.clientX, y: e.clientY }
    off.current = { dx: 0, dy: 0 }
    dragged.current = false
    // 跟手期间必须关掉过渡，否则 transform 会被动画拖着走、糊成一团
    const el = topRef.current
    if (el) el.style.transition = 'none'
  }

  function onMove(e: ReactPointerEvent<HTMLDivElement>) {
    const s = start.current
    const el = topRef.current
    if (!s || !el) return

    const dx = e.clientX - s.x
    const dy = e.clientY - s.y
    off.current = { dx, dy }
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragged.current = true

    // 越拖越歪一点，手感上像捏着卡片的一角
    el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.035}deg)`

    // 只在「换了一个方向档」时 setState，中途那一堆 move 一次都不进 React
    const next = signalOf(dx, dy)
    setSignal((s) => (s === next ? s : next))
  }

  function rewind() {
    const el = topRef.current
    start.current = null
    setSignal('none')
    if (!el) return
    el.style.transition = ''
    el.style.transform = ''
  }

  async function onUp(c: Course) {
    const el = topRef.current
    if (!start.current || !el) return

    const { dx, dy } = off.current
    const what = signalOf(dx, dy)

    if (what === 'none') {
      rewind()
      // 几乎没动 = 用户是想看详情，不是想打卡
      if (!dragged.current) nav(`/courses/${c.id}`)
      return
    }

    /* 往左滑：翻到这一摞里的下一张。**不打卡**，只是看 —— 一屏只放得下一节，
       想知道后面还有几节、都是什么，不用先退出去再进来。
       到最后一张就没得翻了，当没滑过（弹回去）。
       ⚠️ 清掉手写在**旧顶卡**上的 transform 要赶在 setIdx 之前：setState 之后
          React 一提交，topRef 就指向新那张了，旧节点的手写样式再没人认领
          （它会退成下面那张卡的位置，挂着一段偏移就是歪的）。 */
    if (what === 'next') {
      if (i >= pending.length - 1) {
        rewind()
        return
      }
      start.current = null
      setSignal('none')
      if (el) {
        el.style.transition = ''
        el.style.opacity = ''
        el.style.transform = ''
      }
      setIdx(i + 1)
      return
    }

    /* 往右 / 下滑：不打卡，去看当天的课表。
       不 rewind —— 卡片马上就要随整块一起被卸载，弹回去只是白演一帧 */
    if (what === 'list') {
      start.current = null
      setSignal('none')
      onDismiss()
      return
    }

    start.current = null
    setSignal('none')
    setBusy(true)

    // 顺着手指的方向飞出去，长度固定，所以轻轻一甩也飞得干净
    const len = Math.hypot(dx, dy) || 1
    const k = FLY / len
    el.style.transition = 'transform .34s cubic-bezier(.22,.61,.36,1), opacity .34s'
    el.style.transform = `translate(${dx * k}px, ${dy * k}px) rotate(${dx * 0.05}deg)`
    el.style.opacity = '0'

    const ok = await onToggle(c, date)
    if (!ok) {
      /* 没打成（后端拒绝 / 断网）。这张卡还在 pending 里 —— store 没变，
         飞回来就是了。失败原因由 store 的 guarded 弹 toast，这里不重复说 */
      rewind()
    } else {
      /* 打完了的那一节从 pending 里消失，后面的整体前移 —— 位置留着会让
         用户盯着 A 卡打出 B 的卡，一律回到第一张（接下来那一节） */
      setIdx(0)
    }
    /* 成了就什么都不用做：store 里 checkedDates 一更新，pending 就不再含它，
       这个 DOM 节点跟着被卸载。上面手写的 style 全留在那个孤儿节点上，无副作用 */
    setBusy(false)
  }

  /* ── 不能打卡的两种情形 ── */

  if (!checkable) {
    return (
      <section className="card mt-3 py-12 text-center">
        <p className="text-[0.8125rem] text-muted">
          打卡只在当周进行，翻回第 {currentWeek()} 周就能给这一天的课打卡。
        </p>
      </section>
    )
  }

  if (total === 0) {
    return (
      <section className="card mt-3 py-12 text-center">
        <p className="text-[0.8125rem] text-muted">
          {courses.length === 0
            ? `周${WEEK_NAMES[weekday - 1]}没有课程`
            : '这一天没有需要打卡的课'}
        </p>
      </section>
    )
  }

  if (allDone && !boom) {
    return <StaticDone count={total} onBack={onDismiss} />
  }

  return (
    /* 整块淡出。scale 用 Tailwind 的任意值写法，和 opacity 一起过渡 */
    <div className={`transition duration-500 ${shut ? 'scale-[.97] opacity-0' : ''}`}>
      <div className="deck-stage relative mx-auto mt-3 w-full max-w-[26rem]">
        {/*
          ⚠️ z-index 用 `STACK - depth`，**不能**靠 DOM 顺序 —— 数组是从上往下
             （第一张在最前），而卡片是绝对定位的，DOM 里排后面的会盖住前面的。
        */}
        {pending.slice(i, i + STACK).map((c, depth) => {
          const top = depth === 0
          return (
            <div
              key={c.id}
              ref={top ? topRef : undefined}
              data-depth={depth}
              style={{ zIndex: STACK - depth }}
              /* ⚠️ 这里**故意不用 `.glass` / `.card`**（它们都带 backdrop-filter）：
                 拖动时每帧都在改 transform，backdrop-filter 的宿主每帧重新栅格化，
                 手机上直接掉帧 —— 和 CourseItem 里把 active 反馈从 scale 改成
                 brightness 是同一个理由。改用一层厚一点的白底顶上。
                 touch-none：这一块上**不滚页面**。上下滑也是打卡手势的一部分，
                 留着原生滚动就会「想打卡结果把页面滚走了」 */
              className={`deck-card absolute inset-0 flex touch-none select-none flex-col overflow-hidden rounded-card border border-line/70 bg-white/90 p-5 shadow-[0_10px_30px_-12px_rgba(30,43,39,.28)] ${
                c.suspended ? 'opacity-60' : ''
              }`}
              onPointerDown={top ? onDown : undefined}
              onPointerMove={top ? onMove : undefined}
              onPointerUp={top ? () => void onUp(c) : undefined}
              onPointerCancel={top ? rewind : undefined}
            >
              {/* 课程色：顶边一条 + 类别标签。卡片模式一屏一张，颜色比列表更需要
                  一眼认出来，但整张卡铺渐变会和滑动手势的提示条抢注意力 */}
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-0 h-1"
                style={courseBlockStyle(c)}
              />
              <div className="flex items-center gap-2">
                <span className="tag text-white" style={courseBlockStyle(c)}>
                  {c.category}
                </span>
                <span className="text-[0.71875rem] text-pale">
                  周{WEEK_NAMES[weekday - 1]}
                </span>
                {/* 松手之前就把后果写出来：上滑打卡、左滑翻下一张、右/下滑看课表。
                    只在 signal 换档时重渲染 —— 跟手那一堆 pointermove 不碰 React。
                    ⚠️ 已经在最后一张时，「翻下一张」是真的做不到了，提示条得说实话，
                       否则用户会以为卡住了、反复往左滑 */}
                <span
                  className={`ml-auto inline-flex items-center gap-1 text-[0.71875rem] transition-opacity duration-150 ${
                    signal === 'none' ? 'opacity-0' : 'opacity-100'
                  } ${signal === 'list' ? 'text-muted' : signal === 'next' ? 'text-ink' : 'text-moss'}`}
                >
                  {signal === 'list' ? (
                    <>
                      <IconCalendar className="h-3.5 w-3.5" />
                      松手看当天课表
                    </>
                  ) : signal === 'next' ? (
                    <>
                      <IconChevronRight className="h-3.5 w-3.5" />
                      {i >= pending.length - 1 ? '已经是最后一节' : '松手看下一节'}
                    </>
                  ) : (
                    <>
                      <IconCheck className="h-3.5 w-3.5" />
                      松手确认
                    </>
                  )}
                </span>
              </div>

              <h3 className="mt-4 text-[1.375rem] font-semibold leading-snug text-ink">
                {c.title}
              </h3>
              {c.teacher && (
                <p className="mt-1.5 inline-flex items-center gap-1.5 text-[0.8125rem] text-muted">
                  <IconUser className="h-4 w-4" />
                  {c.teacher}
                </p>
              )}

              <div className="mt-5 flex flex-col gap-2 text-[0.8125rem] text-muted">
                <span className="inline-flex items-center gap-2">
                  <IconClock className="h-4 w-4 shrink-0" />
                  {whenText(c)}
                </span>
                <span className="inline-flex items-center gap-2">
                  <IconPin className="h-4 w-4 shrink-0" />
                  {c.place}
                </span>
              </div>

              {c.note && (
                <p className="mt-3 line-clamp-2 rounded-lg bg-white/60 px-3 py-2 text-[0.75rem] leading-relaxed text-muted">
                  {c.note}
                </p>
              )}

              <div className="mt-auto flex items-center justify-between border-t border-line/60 pt-3">
                {/* 手势没法用键盘触发，这一格是这条路上的无障碍出口 */}
                <button
                  type="button"
                  className="inline-flex items-center gap-0.5 text-[0.75rem] text-muted"
                  onClick={() => nav(`/courses/${c.id}`)}
                >
                  看详情
                  <IconChevronRight className="h-3.5 w-3.5" />
                </button>
                <span className="text-[0.71875rem] text-pale">
                  上滑打卡 · 左滑下一节 · 右滑或下滑看课表
                </span>
              </div>
            </div>
          )
        })}

        {boom && <FinishFace count={total} />}
      </div>

      {/* 一摞的进度。卡片本身会把「还剩几张」演出来，但数字更省心 */}
      <p className="mt-3 text-center text-[0.75rem] text-muted">
        还剩 <span className="tabular-nums text-ink">{pending.length}</span> 节 · 今天共{' '}
        {total} 节
      </p>
    </div>
  )
}
