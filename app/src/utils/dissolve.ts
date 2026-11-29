/**
 * 「粒子消逝」—— 切换界面风格时的过场。
 *
 * 点下去之后，整屏散出一层细小的彩色粒子，向外飞散、缩小、淡出；粒子最密的
 * 那一刻（约 130ms）才真的把 `data-style` 换掉。用户看到的是「界面化成了粒子，
 * 粒子散了之后已经是另一套界面」，而不是硬切换。
 *
 * ## 为什么不是真的把界面拆散
 *
 * 真拆需要把当前 DOM 截图（html2canvas 之类），代价是几 MB 的依赖 + 一次全页
 * 光栅化，在一台跑着 WebView 的中端安卓机上会明显卡一下 —— 为了 800ms 的过场
 * 不值得。这里的做法是**用粒子把切换的瞬间盖住**：粒子从屏幕各点生成、正好覆盖
 * 视线，切换发生在粒子的中段，肉眼看到的是连续的。
 *
 * ## 几条约束
 *
 * - **不依赖任何库**，一个 canvas + 一次 rAF 循环，结束即移除。
 * - `prefers-reduced-motion: reduce` 时**直接切**，不画粒子（前庭功能敏感的用户
 *   会被满屏飞散的粒子弄晕）。
 * - 粒子颜色从当前主题的 CSS 变量里取，所以两套风格各自散出自己的颜色
 *   （经典版是竹绿 + 朱砂 + 墨色，清新版是青绿 + 红 + 墨色）。
 * - 同时只允许一个过场。连点两下风格不会叠出两张 canvas。
 */

/** 同时只保留一个过场 canvas */
let running: HTMLCanvasElement | null = null

/** 切换发生在粒子最密的时刻（ms） */
const SWITCH_AT = 130
/** 整段过场时长（ms） */
const DURATION = 900

/** 把 CSS 变量里的「R G B」读出来，拼成带 alpha 的颜色 */
function tokenColor(name: string, alpha: number): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  // 变量本身就是 "12 125 110" 这种三元组（见 index.css 的 :root）
  return raw ? `rgba(${raw.split(/\s+/).join(', ')}, ${alpha})` : `rgba(120, 130, 126, ${alpha})`
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  r: number
  color: string
  /** 0~1，越大越晚开始动，制造「一层层散开」的错落感 */
  delay: number
}

export function playDissolve(onSwitch: () => void): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    onSwitch()
    return
  }

  // 已经有一个在跑：直接切，别叠
  if (running) {
    onSwitch()
    return
  }

  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
    onSwitch()
    return
  }

  const w = window.innerWidth
  const h = window.innerHeight
  // 上限 2 就够 —— 粒子是 2~4px 的小点，3 倍屏看不出区别，只多烧一倍填充率
  const dpr = Math.min(window.devicePixelRatio || 1, 2)

  const canvas = document.createElement('canvas')
  canvas.className = 'qf-dissolve'
  canvas.width = Math.max(1, Math.round(w * dpr))
  canvas.height = Math.max(1, Math.round(h * dpr))
  canvas.style.width = `${w}px`
  canvas.style.height = `${h}px`
  document.body.appendChild(canvas)
  running = canvas

  const ctx = canvas.getContext('2d')
  if (!ctx) {
    canvas.remove()
    running = null
    onSwitch()
    return
  }
  ctx.scale(dpr, dpr)

  /*
   * 颜色取三份：
   *   主色（moss）—— 主轴，占一半以上
   *   点缀（cinnabar）—— 少量，提亮
   *   墨色（ink）—— 一小撮，压住整体，免得看着像彩色纸屑
   * alpha 给得低（0.18~0.5），叠起来才是「一层雾」而不是「一把亮片」。
   */
  const moss = tokenColor('--qf-moss', 0.45)
  const coral = tokenColor('--qf-cinnabar', 0.4)
  const ink = tokenColor('--qf-ink', 0.22)
  const palette = [moss, moss, moss, coral, ink]

  const count = Math.max(120, Math.min(240, Math.round(Math.sqrt(w * h) / 3.2)))
  const aspect = w / h
  const cols = Math.max(1, Math.round(Math.sqrt(count * aspect)))
  const rows = Math.max(1, Math.ceil(count / cols))
  const cellW = w / cols
  const cellH = h / rows
  const cx = w / 2
  const cy = h / 2

  const particles: Particle[] = []
  for (let i = 0; i < count; i++) {
    const col = i % cols
    const row = Math.floor(i / cols)
    // 抖动 ±40% 格宽，避免规则网格的「波点布」感
    const x = (col + 0.5) * cellW + (Math.random() - 0.5) * cellW * 0.8
    const y = (row + 0.5) * cellH + (Math.random() - 0.5) * cellH * 0.8
    const dx = x - cx
    const dy = y - cy
    particles.push({
      x,
      y,
      // 从屏幕中心向外飞（近中心的速度小，边缘快），再统一往上抬一点
      vx: dx * 0.55 + (Math.random() - 0.5) * 50,
      vy: dy * 0.55 - 30 - Math.random() * 60,
      r: 1.2 + Math.random() * 2.4,
      color: palette[Math.floor(Math.random() * palette.length)],
      delay: Math.random() * 0.22,
    })
  }

  const t0 = performance.now()
  let switched = false
  let raf = 0

  const end = () => {
    cancelAnimationFrame(raf)
    canvas.remove()
    if (running === canvas) running = null
    // 兜底：万一动画帧被系统掐了（切后台），切换本身不能丢
    if (!switched) {
      switched = true
      onSwitch()
    }
  }

  const tick = (now: number) => {
    const elapsed = now - t0

    if (!switched && elapsed >= SWITCH_AT) {
      switched = true
      onSwitch()
    }

    ctx.clearRect(0, 0, w, h)

    for (const p of particles) {
      const t = Math.min(1, Math.max(0, elapsed / DURATION - p.delay))
      if (t <= 0 || t >= 1) continue

      // ease-out：一开始飞得快，末尾慢慢停住
      const ease = 1 - (1 - t) * (1 - t)
      const x = p.x + (p.vx * ease * DURATION) / 1000
      const y = p.y + (p.vy * ease * DURATION) / 1000
      const radius = p.r * (1 - t * 0.75)

      if (radius <= 0.15) continue

      ctx.globalAlpha = 1 - t
      ctx.fillStyle = p.color
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, Math.PI * 2)
      ctx.fill()
    }

    ctx.globalAlpha = 1

    if (elapsed >= DURATION + 220) {
      end()
      return
    }
    raf = requestAnimationFrame(tick)
  }

  raf = requestAnimationFrame(tick)
}
