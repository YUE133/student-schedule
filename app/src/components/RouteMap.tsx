import type { Checkpoint } from '@/types'

interface Props {
  checkpoints: Checkpoint[]
  activeId?: string
  onSelect?: (id: string) => void
}

/**
 * 示意地图。
 * 原型阶段不接商业地图 SDK —— 零网络依赖、无 Key、风格可控，
 * 答辩现场也不存在加载失败的风险。真实版本再换成矢量路网瓦片。
 */
export default function RouteMap({ checkpoints, activeId, onSelect }: Props) {
  const ordered = [...checkpoints].sort((a, b) => a.order - b.order)
  const line = ordered.map((c) => `${c.x * 100},${c.y * 100}`).join(' ')

  return (
    <div
      className="relative aspect-[4/3] w-full overflow-hidden rounded-card border border-line/70 wide:aspect-[16/10]"
      style={{
        backgroundColor: '#EDF1EC',
        backgroundImage:
          'linear-gradient(rgba(47,107,87,.055) 1px, transparent 1px),' +
          'linear-gradient(90deg, rgba(47,107,87,.055) 1px, transparent 1px),' +
          'radial-gradient(circle at 72% 28%, rgba(47,107,87,.07), transparent 52%)',
        backgroundSize: '28px 28px, 28px 28px, 100% 100%',
      }}
    >
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <polyline
          points={line}
          fill="none"
          stroke="#2F6B57"
          strokeWidth="1.1"
          strokeOpacity=".45"
          strokeDasharray="3 2.2"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {ordered.map((c) => {
        const active = c.id === activeId
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onSelect?.(c.id)}
            style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
            className="absolute -translate-x-1/2 -translate-y-1/2 focus:outline-none"
          >
            <span className="relative flex flex-col items-center">
              {active && (
                <span className="absolute top-0 h-7 w-7 animate-ripple rounded-full bg-moss/45" />
              )}
              <span
                className={`relative flex h-7 w-7 items-center justify-center rounded-full border-2 text-[0.6875rem] font-bold shadow-sm transition ${
                  c.checkedIn
                    ? 'border-moss bg-moss text-white'
                    : active
                      ? 'border-moss bg-white text-moss'
                      : 'border-line bg-white text-muted'
                }`}
              >
                {c.checkedIn ? '✓' : c.order}
              </span>
              <span
                className={`mt-1 whitespace-nowrap rounded px-1.5 py-[2px] text-[0.625rem] leading-none ${
                  active ? 'bg-ink/80 text-white' : 'bg-white/85 text-ink'
                }`}
              >
                {c.name}
              </span>
            </span>
          </button>
        )
      })}

      <span className="absolute bottom-2 right-2.5 rounded bg-white/75 px-1.5 py-[3px] text-[0.625rem] text-muted">
        示意地图 · 非实际比例
      </span>
    </div>
  )
}
