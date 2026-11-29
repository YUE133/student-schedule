import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  IconCalendar,
  IconCheck,
  IconChevronRight,
  IconRefresh,
  IconSparkle,
} from '@/components/Icons'
import {
  KIND_LABEL,
  LATEST_VERSION,
  compareVersion,
  scenesFor,
  type ReleaseKind,
  type ReleaseScene,
} from '@/data/releases'
import { pushBackHandler } from '@/utils/back'

/**
 * 每个版本首次启动的更新介绍。
 *
 * ## 什么时候出现
 *
 * 升级到新版本之后**第一次**打开时自动播一遍，跳过或看完都算「看过」，
 * 之后不再出现。判据是 localStorage 里的 `qf-tour`：值等于当前版本号就跳过。
 * 版本号沿用 2.x 的语义化编号，当前是 `2.8`。
 * 之前只给 2.0 大版本做，现在改成**每个版本都有** —— 场景从
 * `更新说明.json` 自动生成（见 data/releases.ts）。
 *
 * ⚠️ 用**构建产物里自带的最新版本号**而不是「App 安装版本变化」：网页版压根
 *    没有安装版本，而升级前的老用户手里是旧包、用的是网页版时也会更新到这里 ——
 *    用 `installed.versionName` 判断的话，这批人永远看不到。
 * ⚠️ 写 localStorage 时包 try/catch：隐私模式下会抛，不能因为存不上而把整个
 *    演示卡在屏幕上关不掉。
 *
 * ## 为什么是 CSS 画的假界面而不是一段视频
 *
 * 视频要么塞进 APK（几十 MB），要么在线拉（没网就白屏）。这里用 CSS 循环动画
 * 画的「假界面」：体积为零、离线可用、并且跟着当前主题取色 —— 经典版散出来
 * 是竹绿朱砂，清新版是青绿荧光红。
 *
 * ## 占屏
 *
 * 面板 92vw × 88dvh（手机上就是「九成页面」）。桌面端有 max-width 640 兜住，
 * 不然一张 1920 宽的演示卡会像幻灯片。
 */

const TOUR_KEY = 'qf-tour'

/** 每个场景停留多久（ms）。和 tour.css 里 `--tour-cycle` 的 4.6s 必须一致 */
const SCENE_MS = 4600

/** 是否该播。导出给 AppShell 在首帧就决定要不要挂载（避免先闪一下页面） */
export function shouldShowTour(): boolean {
  try {
    const seen = localStorage.getItem(TOUR_KEY)

    // 第一次打开：播
    if (!seen) return true

    // 手机上从 2.8 退回 2.4 的旧包时，不要拿旧包去演新版本的介绍
    const cmp = compareVersion(seen, LATEST_VERSION)
    return Number.isNaN(cmp) ? true : cmp < 0
  } catch {
    // 读不到就不播：宁可漏一次，也不要每次打开都被一个关不掉的过场挡住
    return false
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(TOUR_KEY, LATEST_VERSION)
  } catch {
    /* 存不上就下次再播一次，不影响功能 */
  }
}

/* ── 场景画面 ─────────────────────────────────────────────────────────── */

const WEEK_DAYS = ['一', '二', '三', '四', '五', '六', '日']
const WEEK_DATES = [19, 20, 21, 22, 23, 24, 25]
const WEEK_TIMES = ['08:00', '10:10', '13:20', '15:30', '18:00']
const WEEK_COLORS = ['blue', 'green', 'purple', 'orange'] as const
type WeekColor = (typeof WEEK_COLORS)[number]

/** 行-列 → 色块颜色。画一张一眼能认出来的周课表 */
const WEEK_SLOTS: Record<string, WeekColor> = {
  '0-0': 'blue',
  '0-2': 'green',
  '0-4': 'purple',
  '1-1': 'orange',
  '1-3': 'blue',
  '1-6': 'green',
  '2-2': 'purple',
  '2-4': 'orange',
  '2-5': 'blue',
  '3-0': 'green',
  '3-3': 'orange',
  '3-6': 'purple',
  '4-1': 'purple',
  '4-5': 'blue',
}

function WeekArt() {
  return (
    <div className="tour-week" aria-hidden="true">
      <div className="tour-week__head">
        <span className="tour-week__corner">时间</span>
        {WEEK_DAYS.map((day, i) => (
          <span key={day} className={`tour-week__day ${i === 0 ? 'is-today' : ''}`}>
            <i>{day}</i>
            <b>{WEEK_DATES[i]}</b>
          </span>
        ))}
      </div>

      {WEEK_TIMES.map((time, row) => (
        <div className="tour-week__row" key={time}>
          <span className="tour-week__time">{time}</span>
          {WEEK_DAYS.map((day, col) => {
            const color = WEEK_SLOTS[`${row}-${col}`]
            return (
              <span
                key={`${day}-${col}`}
                className={`tour-week__cell ${col === 0 ? 'is-today' : ''}`}
              >
                {color && (
                  <i
                    className={`tour-week__block tour-week__block--${color}`}
                    /* 按格子顺序错峰出现，像课表被一格格填满 */
                    style={{ animationDelay: `${0.08 + (row * 7 + col) * 0.035}s` }}
                  />
                )}
              </span>
            )
          })}
        </div>
      ))}

      <span className="tour-week__hint">长按色块 · 确认上完</span>
    </div>
  )
}

function PressArt() {
  return (
    <div className="tour-press" aria-hidden="true">
      <div className="tour-press__card">
        <span className="tour-press__tag">08:00 · 1-2 节</span>
        <strong>高等数学</strong>
        <span className="tour-press__sub">教三 201 · 张老师</span>
        <span className="tour-press__hint">按住不放</span>
      </div>

      <span className="tour-press__ripple" />

      <span className="tour-press__tap">
        <svg viewBox="0 0 64 64" className="tour-press__ring">
          <circle className="tour-press__ring-track" cx="32" cy="32" r="26" />
          <circle className="tour-press__ring-fill" cx="32" cy="32" r="26" />
        </svg>
        <span className="tour-press__done">
          <IconCheck className="h-3.5 w-3.5" />
        </span>
      </span>
    </div>
  )
}

const PALETTE: Array<[WeekColor, string]> = [
  ['blue', '蓝'],
  ['green', '绿'],
  ['purple', '紫'],
  ['orange', '橙'],
]

function PaletteArt() {
  return (
    <div className="tour-palette" aria-hidden="true">
      <div className="tour-palette__preview">
        {PALETTE.map(([color]) => (
          <span key={color} className={`tour-palette__card tour-palette__card--${color}`}>
            <i />
            <b>专业课</b>
            <em>教三 201 · 张老师</em>
          </span>
        ))}
      </div>

      <div className="tour-palette__swatches">
        {PALETTE.map(([color, label]) => (
          <span key={color} className={`tour-palette__swatch tour-palette__swatch--${color}`}>
            <em>{label}</em>
          </span>
        ))}
      </div>
    </div>
  )
}

const NOTE_META: Record<
  ReleaseKind,
  { icon: ReactNode; chipA: string; chipB: string }
> = {
  new: {
    icon: <IconSparkle className="h-6 w-6" />,
    chipA: '新功能',
    chipB: '已上线',
  },
  fix: {
    icon: <IconRefresh className="h-6 w-6" />,
    chipA: '更稳了',
    chipB: '已修好',
  },
  tune: {
    icon: <IconCalendar className="h-6 w-6" />,
    chipA: '细节调整',
    chipB: '更顺手',
  },
  info: {
    icon: <IconCheck className="h-6 w-6" />,
    chipA: '小提示',
    chipB: '看一眼',
  },
}

function NoteArt({ kind }: { kind: ReleaseKind }) {
  const meta = NOTE_META[kind]
  return (
    <div className={`tour-note tour-note--${kind}`} aria-hidden="true">
      <span className="tour-note__halo" />
      <span className="tour-note__core">{meta.icon}</span>
      <span className="tour-note__chip tour-note__chip--a">{meta.chipA}</span>
      <span className="tour-note__chip tour-note__chip--b">{meta.chipB}</span>
    </div>
  )
}

function SceneArt({ scene }: { scene: ReleaseScene }) {
  switch (scene.art) {
    case 'week':
      return <WeekArt />
    case 'press':
      return <PressArt />
    case 'palette':
      return <PaletteArt />
    default:
      return <NoteArt kind={scene.kind} />
  }
}

/* ── 过场本体 ─────────────────────────────────────────────────────────── */

export default function FeatureTour({ onDone }: { onDone: () => void }) {
  const scenes = useMemo(() => scenesFor(LATEST_VERSION), [])
  const [i, setI] = useState(0)
  const idx = Math.min(i, scenes.length - 1)
  const scene = scenes[idx]
  const timer = useRef<number | undefined>(undefined)

  const finish = () => {
    markSeen()
    onDone()
  }

  /*
   * 安卓返回键 / 全面屏手势返回 = 「跳过」。
   *
   * 演示层盖住了整个应用，但它**不是** Sheet（自绘的全屏面板），不注册这条的话，
   * 返回键会穿透到路由：首次打开 App 的用户按一下返回，人就从演示里退出去，
   * 演示还留在屏幕上 —— 和 2.0 之前「弹层挡不住返回键」是同一个病。
   *
   * ⚠️ 用 ref 拿最新的 finish，effect 只压一次栈。否则每次自动翻页（每 4.6s
   *    一次 setState）都会注销重压，正好在那一刻按返回就会漏过去。
   */
  const latestFinish = useRef(finish)
  latestFinish.current = finish
  useEffect(() => {
    const unregister = pushBackHandler(() => {
      latestFinish.current()
      return true
    })
    // 桌面端没有返回键，Esc 就是它的「返回」：演示是可跳过的，关掉即可
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latestFinish.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      unregister()
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  /*
   * 自动往下走。每次切场景都重排定时器 —— 手点「下一条」之后，
   * 计时也从头开始，不会出现「刚点完就被自动翻走」。
   *
   * ⚠️ 定时器用 ref 存、卸载时清掉：StrictMode 的挂载→卸载→再挂载会留下
   *    一个孤儿定时器，它会在组件已经关掉之后再调一次 onDone。
   */
  useEffect(() => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (idx >= scenes.length - 1) finish()
      else setI(idx + 1)
    }, SCENE_MS)
    return () => window.clearTimeout(timer.current)
    // scenes 是 useMemo 的稳定数组；真正决定进度的只有 idx
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idx, scenes.length])

  const next = () => {
    if (idx >= scenes.length - 1) finish()
    else setI(idx + 1)
  }

  return (
    <div
      className="tour-mask"
      role="dialog"
      aria-modal="true"
      aria-label={`版本 ${LATEST_VERSION} 更新介绍`}
    >
      <div className="tour-panel">
        <div className="tour-head">
          <span className="tour-badge">新版 {LATEST_VERSION}</span>
          <button type="button" className="tour-skip" onClick={finish}>
            跳过
          </button>
        </div>

        <div className="tour-progress">
          {/* key = idx：每次换场景重挂一次，进度条从头走 */}
          <span key={idx} className="tour-progress__bar" />
        </div>

        <div className="tour-stage">
          <div key={`art-${scene.key}`} className="tour-art">
            <SceneArt scene={scene} />
          </div>
          <div key={`copy-${scene.key}`} className="tour-copy">
            <span className={`tour-kind tour-kind--${scene.kind}`}>
              {KIND_LABEL[scene.kind]}
            </span>
            <h2>{scene.title}</h2>
            {scene.detail && <p>{scene.detail}</p>}
          </div>
        </div>

        <div className="tour-foot">
          <div className="tour-dots">
            {scenes.map((s, k) => (
              <button
                key={s.key}
                type="button"
                className={`tour-dot ${k === idx ? 'tour-dot--on' : ''}`}
                aria-label={`第 ${k + 1} 条：${s.title}`}
                aria-current={k === idx ? 'step' : undefined}
                onClick={() => setI(k)}
              />
            ))}
          </div>
          <button type="button" className="tour-next" onClick={next}>
            {idx >= scenes.length - 1 ? '开始使用' : '下一条'}
            <IconChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )
}
