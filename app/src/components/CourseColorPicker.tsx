import { IconCheck } from './Icons'
import { COURSE_SWATCHES, autoCourseColor, colorGradient, AUTO_GRADIENT } from '@/utils/courseColor'
import type { CourseColor } from '@/types'

/**
 * 课程色块选择器。
 *
 * 「自动」= 不存颜色，按课程名哈希到四档之一（见 utils/courseColor.ts）。
 * 老课程和导入课程本来就没有 color 字段，天然落进自动档 —— 不需要一次性回填，
 * 用户也不会看到一门灰扑扑的课。
 *
 * 四个明确色档一旦选中就会落库，换设备也跟着走。
 * `value` 为 undefined / null 都表示自动，调用方不用区分这两种「没选」。
 */
export default function CourseColorPicker({
  title,
  value,
  onChange,
}: {
  /** 当前课程名，仅用于「自动」档的实时预览 */
  title: string
  value?: CourseColor | null
  /** 选「自动」时回传 undefined */
  onChange: (color: CourseColor | undefined) => void
}) {
  const current = value ?? null
  const autoKey = autoCourseColor(title)
  const autoGradient = colorGradient(autoKey, title)
  const autoLabel = COURSE_SWATCHES.find((s) => s.key === autoKey)?.label ?? '蓝'

  return (
    <div className="mt-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="label !mb-0">课程色块</span>
        <span className="text-[0.6875rem] text-muted">只影响课表里的颜色</span>
      </div>

      {/* 五档在 390px 宽的一行里放得下：每档 48+8 的内边距，加 4 个 8px 间隙 ≈ 312px */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Swatch
          label="自动"
          gradient={AUTO_GRADIENT}
          selected={current === null}
          hint={`按课程名自动分配，当前是「${autoLabel}」色`}
          onClick={() => onChange(undefined)}
        />
        {COURSE_SWATCHES.map((s) => (
          <Swatch
            key={s.key}
            label={s.label}
            gradient={colorGradient(s.key, title)}
            selected={current === s.key}
            hint={`${s.label}色渐变`}
            onClick={() => onChange(s.key)}
          />
        ))}
      </div>

      {/* 自动档给一个真实预览：用户改课程名时颜色可能跟着变，提前说清楚 */}
      <p className="mt-2 text-[0.6875rem] leading-relaxed text-pale">
        {current === null ? (
          <>
            「自动」会按课程名分配，这门课现在是
            <span className="mx-1 inline-block h-2.5 w-4 rounded-[3px] align-[-1px]" style={{ background: autoGradient }} />
            {autoLabel}色。想固定下来就点上面某一档。
          </>
        ) : (
          '这个颜色会同步到账号，换设备登录也保持一致。'
        )}
      </p>
    </div>
  )
}

function Swatch({
  label,
  gradient,
  selected,
  hint,
  onClick,
}: {
  label: string
  gradient: string
  selected: boolean
  hint: string
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      title={hint}
      className={`flex flex-col items-center gap-1 rounded-lg p-1 transition active:scale-95 ${
        selected ? 'bg-ink/[.06]' : 'hover:bg-ink/[.04]'
      }`}
    >
      <span
        className={`flex h-9 w-12 items-center justify-center rounded-lg border shadow-sm ${
          selected ? 'border-ink/35' : 'border-black/5'
        }`}
        style={{ background: gradient }}
      >
        {selected && <IconCheck className="h-4 w-4 text-white" />}
      </span>
      <span className={`text-[0.6875rem] ${selected ? 'font-medium text-ink' : 'text-muted'}`}>
        {label}
      </span>
    </button>
  )
}
