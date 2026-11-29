import { useRef, useState } from 'react'
import { TIER_BTN, TIER_OFF, TIER_ON } from '@/components/TypeSettings'
import { UI_STYLES, useStyleStore, type UiStyle } from '@/store/useStyleStore'
import { playDissolve } from '@/utils/dissolve'

/**
 * 界面风格的切换卡（2026-10 大版本）。
 *
 * 两套风格同时存在，这里只是**入口**：
 *   - 安卓壳在设置页（SettingsPage）
 *   - 网页版在「我的」（ProfilePage）
 * 和「文字」「背景壁纸」是同一套做法 —— 但比它们多一件事：切换时有粒子过场，
 * 所以不能像 TypeSettings 那样点一下直接 `setSize`。
 *
 * ## 过场怎么接
 *
 * 点下去 → `playDissolve()` 先铺一层粒子，粒子最密的时候才真正 `setStyle()`。
 * 这里用一个 `busy` 锁住按钮：过场 900ms，期间连点会把两套切换叠在一起，
 * 最后停在哪个风格取决于哪一次回调更晚 —— 用户看到的是「点了没反应」或者
 * 「又弹回去了」。锁 1 秒，比兜底逻辑便宜得多。
 *
 * ⚠️ `busy` 只锁 UI，不动 store。store 的 setStyle 必须随时可调用
 *    （以后可能从别的地方切风格，比如首次启动引导）。
 */
export default function StyleSwitcher() {
  const style = useStyleStore((s) => s.style)
  const setStyle = useStyleStore((s) => s.setStyle)
  const [busy, setBusy] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  function choose(next: UiStyle) {
    if (next === style || busy) return
    setBusy(true)
    playDissolve(() => setStyle(next))

    /*
     * 解锁时间比粒子（900 + 220ms 兜底）稍短一点：粒子还在消散的最后一段，
     * 按钮已经可以再点了。再长用户会以为卡住了；再短就挡不住连点。
     */
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setBusy(false), 1000)
  }

  const current = UI_STYLES.find((s) => s.value === style)

  return (
    <section className="card mt-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-[0.8125rem] font-medium text-ink">界面风格</h3>
        <span className="text-[0.65625rem] text-pale">切换时会有一阵粒子散开</span>
      </div>

      <div className="mt-3 flex gap-1.5">
        {UI_STYLES.map((t) => {
          const on = style === t.value
          return (
            <button
              key={t.value}
              type="button"
              disabled={busy}
              onClick={() => choose(t.value)}
              aria-pressed={on}
              className={`${TIER_BTN} ${on ? TIER_ON : TIER_OFF} disabled:opacity-60`}
            >
              {t.label}
              {t.value === 'fresh' && !on && (
                <span className="ml-1 rounded-full bg-moss/10 px-1.5 py-px text-[0.5625rem] text-moss">
                  新版
                </span>
              )}
            </button>
          )
        })}
      </div>

      <p className="mt-2 text-[0.71875rem] leading-relaxed text-muted">
        {current?.desc}
        {' · '}
        两套风格随时可以切回来，这个选择只存在这台设备上。
      </p>
    </section>
  )
}
