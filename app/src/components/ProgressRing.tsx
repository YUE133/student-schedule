interface Props {
  /** 0 ~ 1 */
  value: number
  size?: number
  stroke?: number
  /** 环中央主文字 */
  center?: string
  /** 环中央副文字 */
  sub?: string
  color?: string
}

export default function ProgressRing({
  value,
  size = 104,
  stroke = 9,
  center,
  sub,
  color = '#2F6B57',
}: Props) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const pct = Math.max(0, Math.min(1, value))

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#E9E4D8"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          style={{ transition: 'stroke-dashoffset .7s cubic-bezier(.22,.8,.3,1)' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        {center && (
          <span className="text-[1.3125rem] font-bold leading-none text-ink">{center}</span>
        )}
        {sub && <span className="mt-1 text-[0.65625rem] text-muted">{sub}</span>}
      </div>
    </div>
  )
}
