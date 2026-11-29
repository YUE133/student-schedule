/**
 * glx 的离线测试台。**不属于产品**，只在 `npm run dev` 下用
 * http://localhost:5173/glx-test.html 打开。
 *
 * 为什么需要它：真实验证卡在登录上（本地后端 API 没起，接口 404，路由永远停在
 * `/login`，那个页面只有一张卡、还滚不动）。而 glx 最脆的两件事恰恰要有**多张卡的
 * 长页面**才测得到：
 *
 *   1. 几何同步 —— 滚动时 slab 会不会脱卡、`.animate-rise` 的 6px 补偿对不对
 *   2. 排除规则 —— sticky 顶栏 / fixed 底栏 / fixed 祖先里的卡 / 隐藏卡 / 小卡
 *
 * 所以这里手搭一份「像 AppShell 但不是 AppShell」的页面，把上面每一类各放一个，
 * 并且**渲染的是真的 `<GlassCanvas />`**（不是复刻一份接线）—— 测的就是产品代码。
 *
 * 另外右上角常驻一个探针，把 `data-glx` / 标记数 / `scrollY` 直接画在屏幕上，
 * 这样 CDP 截一张图就能同时看到「画面长什么样」和「状态对不对」。
 *
 * ⚠️ 它共用主应用的 `qf-glass` / `qf-glx-force` 两个 localStorage 键，所以在测试台
 *    切档会同步影响主应用。这是**故意**的（省一套键），不是 bug。
 */

import { StrictMode, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/index.css'
import GlassCanvas from './components/GlassCanvas'
import { useBackgroundStore } from './store/useBackgroundStore'
import { GLASS_TIERS, useGlassStore } from './store/useGlassStore'

/* ── 右上角探针 ───────────────────────────────────────────── */

interface ProbeState {
  glx: string
  want: string
  glass: string
  slabs: number
  keeps: number
  total: number
  scroll: number
  /* 上浮动画的实时读数（与 geometry.readRise 同源，都读计算样式） */
  rise: string
  riseAlpha: string
}

function Probe() {
  const [s, setS] = useState<ProbeState>({
    glx: '-',
    want: '-',
    glass: '-',
    slabs: 0,
    keeps: 0,
    total: 0,
    scroll: 0,
    rise: '-',
    riseAlpha: '-',
  })

  // 200ms 而不是 rAF：每帧 setState 会让 React 一直在渲染，反而干扰帧率观察
  useEffect(() => {
    const read = () => {
      const root = document.documentElement
      const riseEl = document.querySelector('.animate-rise')
      const cs = riseEl ? getComputedStyle(riseEl) : null
      setS({
        glx: root.dataset.glx || '-',
        want: root.dataset.glxWant || '-',
        glass: root.dataset.glass || '-',
        slabs: document.querySelectorAll('[data-glx-slab]').length,
        keeps: document.querySelectorAll('[data-glx-slab-keep]').length,
        total: document.querySelectorAll('.card, .glass').length,
        scroll: Math.round(window.scrollY),
        rise: (cs?.transform || '').replace(/matrix\(|\)/g, '') || 'none',
        riseAlpha: cs?.opacity ?? '-',
      })
    }
    read()
    const id = window.setInterval(read, 200)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div className="probe fixed top-1 right-1 z-40 rounded bg-ink/85 px-2 py-1 font-mono text-[0.625rem] leading-[1.35] text-white">
      <div>glx={s.glx} want={s.want} glass={s.glass}</div>
      <div>
        slab={s.slabs} keep={s.keeps} / all={s.total}
      </div>
      <div>scroll={s.scroll}</div>
      <div>rise[{s.rise}] a={s.riseAlpha}</div>
    </div>
  )
}

/* ── 页面构件 ─────────────────────────────────────────────── */

function Title({ children, tone = 'ink' }: { children: ReactNode; tone?: 'ink' | 'muted' }) {
  return (
    <div
      className={
        (tone === 'ink' ? 'text-ink' : 'text-muted') +
        ' mb-2 mt-6 px-1 text-[0.75rem] font-medium tracking-wide'
      }
    >
      {children}
    </div>
  )
}

/**
 * 普通卡。`extra` 用来注入语义色 / hover 类，验证逐卡标记的正则。
 *
 * `data-expect` 是给 CDP 驱动看的**期望结果**（slab / keep / none），这样验证是
 * 机器比对而不是人肉数数。它不在 MutationObserver 的 attributeFilter 里，
 * 所以写它不会惊动重采。
 */
function Card({
  label,
  sub,
  extra = '',
  pad = 'p-5',
  box,
  expect = 'slab',
}: {
  label: string
  sub?: string
  extra?: string
  pad?: string
  box?: { w: number; h: number }
  expect?: 'slab' | 'keep' | 'none'
}) {
  return (
    <div
      data-expect={expect}
      className={`card ${pad} ${extra}`}
      style={box ? { width: box.w, height: box.h } : undefined}
    >
      <div className="text-[0.875rem] font-medium text-ink">{label}</div>
      {sub !== undefined && (
        <div className="mt-1 text-[0.78125rem] leading-relaxed text-muted">{sub}</div>
      )}
    </div>
  )
}

const SUB = '这是 text-muted #7C877F 的正文，用来实测玻璃上的对比度还够不够看。'

/* ── 档位切换 ─────────────────────────────────────────────── */

function TierSwitch() {
  const tier = useGlassStore((s) => s.tier)
  return (
    <div className="flex gap-2 px-1">
      {GLASS_TIERS.map((t) => (
        <button
          key={t.value}
          data-tier={t.value}
          onClick={() => useGlassStore.getState().setTier(t.value)}
          className={
            'btn flex-1 ' +
            (tier === t.value ? 'bg-moss text-white' : 'border border-line bg-white/60 text-ink')
          }
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

/* ── 背景壁纸 ─────────────────────────────────────────────── */

/**
 * 造一张**合成照片**走完全真实的 `setPhoto` 链路（canvas → blob → File → 压缩 →
 * 存盘 → 落 CSS → 推引擎），全程不依赖任何图片文件。
 *
 * 为什么是彩条 + 暗带：这正是宣纸最缺的三样东西 —— 高频、高对比、**有色相**。
 * `refract_probe.mjs` 量过，宣纸上的色散恒等于零（中性灰，R/G/B 局域梯度相同），
 * 而这三种结构一上来色散立刻成立。所以这张图同时也是「折射到底值不值得做」的判据。
 */
function BgSwitch() {
  const [busy, setBusy] = useState(false)
  const kind = useBackgroundStore((s) => s.kind)
  const applied = useBackgroundStore((s) => s.applied)

  const make = async () => {
    setBusy(true)
    try {
      const cv = document.createElement('canvas')
      cv.width = 900
      cv.height = 600
      const ctx = cv.getContext('2d')
      if (!ctx) return
      // 竖直彩条：每 6px 一根，周期落在折射偏移（~18px）同一个量级
      for (let x = 0; x < cv.width; x += 6) {
        ctx.fillStyle = `hsl(${Math.round((x / cv.width) * 300)} 85% 55%)`
        ctx.fillRect(x, 0, 3, cv.height)
      }
      // 横向暗带：给纵向一个强对比的台阶，色散的通道差全靠它显形
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)'
      for (let y = 0; y < cv.height; y += 40) ctx.fillRect(0, y, cv.width, 20)

      const blob = await new Promise<Blob | null>((r) => cv.toBlob(r, 'image/png'))
      if (!blob) return
      await useBackgroundStore.getState().setPhoto(new File([blob], 'probe.png', { type: 'image/png' }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="px-1 pt-2">
      <div className="flex gap-2">
        <button
          data-photo-make
          disabled={busy}
          onClick={() => void make()}
          className="btn flex-1 bg-moss text-white disabled:opacity-60"
        >
          {busy ? '处理中…' : '装合成照片'}
        </button>
        <button
          data-photo-clear
          onClick={() => useBackgroundStore.getState().clear()}
          className="btn flex-1 border border-line bg-white/60 text-ink"
        >
          清除背景
        </button>
      </div>
      {/* 给 CDP 驱动读的实时读数，和右上角那个探针一个路子 */}
      <div data-bgprobe className="mt-1 font-mono text-[0.625rem] leading-[1.35] text-muted">
        bg={kind} veil={applied.veil.toFixed(2)} extra={applied.extraTint.toFixed(2)} cr=
        {applied.contrast.toFixed(1)}
      </div>
    </div>
  )
}

/* ── 页面 ─────────────────────────────────────────────────── */

function TestApp() {
  /*
   * 重播上浮：改 key 让整个 `.animate-rise` 子树重建。
   *
   * 这比真实的路由切换还要重（整棵子树销毁重建），但触发路径是**同一条**：
   * 挂载带 `.animate-rise` 的元素 → `animationstart` → pumpRise 逐帧跟，
   * 同时 MutationObserver 去抖 80ms 后补采一次。要测的就是这条链。
   */
  const [runId, setRunId] = useState(0)

  return (
    <div className="app-shell min-h-app pb-28">
      {/* sticky 顶栏：.glass-header 走 CSS backdrop-filter，应被采集器排除 */}
      <header className="glass-header sticky top-0 z-20 px-4 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[0.875rem] font-medium text-ink">sticky 顶栏</span>
          <span className="text-[0.6875rem] text-muted">.glass-header · 应排除</span>
        </div>
      </header>

      <Probe />

      <main className="mx-auto max-w-[560px] px-4">
        <div className="animate-rise" key={runId}>
          <Title>质感档</Title>
          <TierSwitch />

          <Title>背景壁纸</Title>
          <BgSwitch />

          <div className="px-1 pt-2">
            <button
              data-replay
              onClick={() => setRunId((n) => n + 1)}
              className="btn w-full border border-line bg-white/60 text-ink"
            >
              重播上浮动画（重建 .animate-rise 子树）
            </button>
          </div>

          <Title>① 普通卡 · 应标 [data-glx-slab]（背景透明）</Title>
          <div className="space-y-3">
            <Card label="普通卡 A" sub={SUB} />
            <Card label="普通卡 B" sub={SUB} />
            <Card label="hover:bg-white/75" sub="正则不该把它当语义色（bg- 前面是冒号）" extra="hover:bg-white/75" />
          </div>

          <Title>② 语义色卡 · 应标 [data-glx-slab-keep]（保留底色，只去 blur）</Title>
          <div className="space-y-3">
            <Card label="bg-moss/[.04]" sub="青色调玻璃" extra="bg-moss/[.04]" expect="keep" />
            <Card
              label="bg-cinnabar/[.03]"
              sub="朱砂调玻璃"
              extra="bg-cinnabar/[.03]"
              expect="keep"
            />
          </div>

          <Title>③ .glass · 非 .card 的手写卡片，同样应被标记</Title>
          <div className="glass p-5" data-expect="slab">
            <div className="text-[0.875rem] font-medium text-ink">.glass 卡</div>
            <div className="mt-1 text-[0.78125rem] text-muted">{SUB}</div>
          </div>

          <Title>④ 应被排除：固定/粘性祖先、隐藏、过小</Title>
          <div className="space-y-3">
            <div className="sticky bottom-[96px] z-10">
              <Card label="sticky 祖先里的卡" sub="应排除（页面坐标会随滚动漂移）" expect="none" />
            </div>
            <div style={{ display: 'none' }}>
              <Card label="display:none 的卡" sub="应排除" expect="none" />
            </div>
            <div style={{ visibility: 'hidden' }}>
              <Card label="visibility:hidden 的卡" sub="应排除" expect="none" />
            </div>
            <Card label="30×20 的小卡" pad="p-0" box={{ w: 30, h: 20 }} expect="none" />
          </div>

          <Title>⑤ 撑高页面 · 下面的卡要滚进视口才该被标记</Title>
          <div className="space-y-3">
            <Card label="滚动卡 1" sub={SUB} />
            <Card label="滚动卡 2" sub={SUB} />
            <Card label="滚动卡 3" sub={SUB} />
            <Card label="滚动卡 4" sub={SUB} />
            <Card label="滚动卡 5" sub={SUB} />
            <Card label="滚动卡 6" sub={SUB} />
            <Card label="滚动卡 7 · 页面最底" sub="滚到底时它该在 slab 里，scroll 值也该对得上" />
          </div>
        </div>
      </main>

      {/* fixed 底栏：.glass-bar 走 CSS backdrop-filter，应被排除 */}
      <nav className="glass-bar fixed inset-x-0 bottom-0 z-30 px-4 py-3">
        <div className="flex items-center justify-between text-[0.75rem]">
          <span className="font-medium text-ink">fixed 底栏</span>
          <span className="text-muted">.glass-bar · 应排除</span>
        </div>
      </nav>

      {/* fixed 祖先里的卡：只有「祖先 fixed」这条规则抓得到它 */}
      <div className="fixed inset-x-0 bottom-[58px] z-20 px-4">
        <Card label="fixed 祖先里的卡" sub="应排除" extra="shadow-lg" expect="none" />
      </div>
    </div>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('找不到 #root')

// ?strict=0 用来关掉 StrictMode：对比「双挂载」与「单挂载」两条路径有没有差别
const strict = new URLSearchParams(location.search).get('strict') !== '0'

createRoot(root).render(
  strict ? (
    <StrictMode>
      <GlassCanvas />
      <TestApp />
    </StrictMode>
  ) : (
    <>
      <GlassCanvas />
      <TestApp />
    </>
  ),
)
