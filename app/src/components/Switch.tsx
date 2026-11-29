/**
 * 开关。
 *
 * ⚠️ 项目里此前没有开关 —— 布尔值一律用 `aria-pressed` 按钮组（见 `ProfilePage`
 *    的分段控件）。但设置项的开关用「开 / 关」两个文字按钮不合习惯，所以这里
 *    补一个最小的。**只此一处用途**；别拿它去替已有的分段控件。
 *
 * 用 `role="switch"` + `aria-checked` 而不是 checkbox：读屏会念「开关，已打开」。
 */
interface Props {
  checked: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  /** 开关自己不带文字，无障碍标签从调用方传进来 */
  label: string
}

export default function Switch({ checked, onChange, disabled = false, label }: Props) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition ${
        checked ? 'bg-moss' : 'bg-line'
      } ${disabled ? 'opacity-40' : ''}`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${
          checked ? 'left-[22px]' : 'left-0.5'
        }`}
      />
    </button>
  )
}
