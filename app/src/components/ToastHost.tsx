import { useToastStore } from '@/store/useToastStore'
import { IconCheck, IconX } from './Icons'

/**
 * 全局提示条。写服务器失败时由 store/guard.ts 推进来，
 * 点一下可以提前关掉，不点也会自己消失。
 */
export default function ToastHost() {
  const items = useToastStore((s) => s.items)
  const drop = useToastStore((s) => s.drop)

  if (!items.length) return null

  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-4">
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          onClick={() => drop(t.id)}
          className={`pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-card border px-3.5 py-2.5 text-left text-[0.78125rem] shadow-sm backdrop-blur ${
            t.kind === 'ok'
              ? 'border-moss/30 bg-moss/10 text-moss'
              : t.kind === 'info'
                ? // 中性提示：不借用「成功 / 失败」的语义色，否则「再按一次退出」
                  // 会顶着一个红叉或绿勾，读起来像出错了
                  'border-line bg-white/90 text-ink'
                : 'border-cinnabar/30 bg-cinnabar/10 text-cinnabar'
          }`}
        >
          {/* info 不配图标：它是纯文字告知，配任何一个图标都会多带一层语义 */}
          {t.kind === 'ok' ? (
            <IconCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : t.kind === 'err' ? (
            <IconX className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : null}
          <span className="min-w-0 flex-1 leading-relaxed">{t.text}</span>
        </button>
      ))}
    </div>
  )
}
