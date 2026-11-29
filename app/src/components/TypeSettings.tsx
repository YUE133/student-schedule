import { TYPE_SIZES, TYPE_TONES, TYPE_WEIGHTS, useTypeStore } from '@/store/useTypeStore'

/**
 * 档位按钮的共用样式。
 *
 * ⚠️ 放在这个文件里、而不是各自页面里：**「外观质感」和「文字」两个区块用的是
 *    同一套按钮视觉**，各写一遍的话，改一处颜色就得记得改另一处。
 *    ProfilePage 里的「外观质感」（玻璃三档）也从这里 import。
 */
export const TIER_BTN = 'flex-1 rounded-lg border px-2 py-2 text-[0.78125rem] transition'
export const TIER_ON = 'border-moss/35 bg-moss/10 font-medium text-moss'
export const TIER_OFF = 'border-line/70 text-muted hover:border-moss/30 hover:text-ink'

/**
 * 文字偏好：字号 / 字重 / 文字颜色。
 *
 * ⚠️ 这三档**不在 React 里生效**：点下去只改 `<html>` 上的 `data-size` /
 *    `data-weight` / `data-tone`，全站的字号是 rem、颜色和字重是 CSS 变量
 *    （见 `styles/index.css` 顶部三段）。所以整站立刻变，且不触发任何重渲染。
 * ⚠️ 是纯本机偏好（localStorage 的 `qf-size` 等），**不跟账号走** ——
 *    换设备要重设。和「外观质感」「背景壁纸」同性质。
 *
 * 网页版挂在 ProfilePage（「我的」），安卓壳挂在 SettingsPage（设置）。
 * 两处都引这一个组件 —— 两边各写一份的话，加一档就得记得改两处。
 */
export default function TypeSettings() {
  const size = useTypeStore((s) => s.size)
  const weight = useTypeStore((s) => s.weight)
  const tone = useTypeStore((s) => s.tone)
  const setSize = useTypeStore((s) => s.setSize)
  const setWeight = useTypeStore((s) => s.setWeight)
  const setTone = useTypeStore((s) => s.setTone)

  return (
    <section className="card mt-3 p-4">
      <h3 className="text-[0.8125rem] font-medium text-ink">文字</h3>

      <p className="label mt-3">字号</p>
      <div className="flex gap-1.5">
        {TYPE_SIZES.map((t) => {
          const on = size === t.value
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => setSize(t.value)}
              aria-pressed={on}
              className={`${TIER_BTN} ${on ? TIER_ON : TIER_OFF}`}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      <p className="label mt-3.5">字重</p>
      <div className="flex gap-1.5">
        {TYPE_WEIGHTS.map((t) => {
          const on = weight === t.value
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => setWeight(t.value)}
              aria-pressed={on}
              className={`${TIER_BTN} ${on ? TIER_ON : TIER_OFF}`}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      <p className="label mt-3.5">文字颜色</p>
      <div className="flex gap-1.5">
        {TYPE_TONES.map((t) => {
          const on = tone === t.value
          return (
            <button
              key={t.value}
              type="button"
              onClick={() => setTone(t.value)}
              aria-pressed={on}
              className={`${TIER_BTN} flex items-center justify-center gap-1.5 ${
                on ? TIER_ON : TIER_OFF
              }`}
            >
              {/* 色点取的是各档 ink 的值，不点也能先比一眼 */}
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: t.swatch }}
              />
              {t.label}
            </button>
          )
        })}
      </div>

      <p className="mt-2 text-[0.71875rem] leading-relaxed text-muted">
        {TYPE_TONES.find((t) => t.value === tone)?.desc}
        {' · '}
        字号只走 ±9%：根字号会带着间距一起缩放，再大固定宽度的侧栏和登录卡就放不下了。
      </p>
    </section>
  )
}
