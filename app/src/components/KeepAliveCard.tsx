import { useCallback, useEffect, useState } from 'react'
import { IconShield } from '@/components/Icons'
import Switch from '@/components/Switch'
import { keepAlive, keepAliveAvailable, type KeepAliveState } from '@/native/keepAlive'
import { useToastStore } from '@/store/useToastStore'

/**
 * 「后台常驻」开关。**只在安卓客户端里渲染** —— 网页版没有前台服务，
 * 也不存在被系统清后台这回事，整块不出现。
 *
 * 开关一打开，App 会挂一个安静的前台通知常驻后台：课程提醒不容易被手机厂商的
 * 后台清理顺手带走，站内信也能在 App 被清掉后继续提醒（每几分钟检查一次）。
 * 关掉之后系统随时可以结束它。
 *
 * 旁边那颗「允许后台不受限」是另一半：前台服务能提高存活率，但只有系统把本应用
 * 从电池优化里放出来，国产 ROM 的深度清理才会真正绕开它。这一项在系统页里改，
 * 所以用户从系统页回来时要重新查一遍（见下面的 visibilitychange）。
 */
export default function KeepAliveCard() {
  const push = useToastStore((s) => s.push)
  const [state, setState] = useState<KeepAliveState | null>(null)
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setState(await keepAlive.getState())
    } catch {
      // 插件报错就当作不可用，整块收起来，不在设置页留一个点了没反应的开关
      setState(null)
    }
  }, [])

  useEffect(() => {
    if (!keepAliveAvailable()) return
    void refresh()
  }, [refresh])

  // 用户去系统页允许了电池优化再回来 —— 页面重新可见时把状态对齐
  useEffect(() => {
    if (!keepAliveAvailable()) return
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [refresh])

  if (!keepAliveAvailable() || !state) return null

  const toggle = async (next: boolean) => {
    setBusy(true)
    try {
      const s = await keepAlive.setEnabled({ enabled: next })
      setState(s)
      push(
        next
          ? '已开启后台常驻。课程提醒和新消息都会更可靠，可在设置里关闭'
          : '已关闭后台常驻',
        'ok',
      )
    } catch {
      push('设置失败，请再试一次')
    } finally {
      setBusy(false)
    }
  }

  const allowBattery = async () => {
    try {
      const s = await keepAlive.requestIgnoreBattery()
      setState(s)
    } catch {
      push('打不开系统的电池设置，请手动在设置里允许后台运行')
    }
  }

  return (
    <section className="card mt-3 p-4">
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
          <IconShield className="h-[18px] w-[18px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.8125rem] text-ink">后台常驻</span>
          <span className="mt-0.5 block text-[0.71875rem] text-muted">
            {state.enabled
              ? state.running
                ? '正在后台守候，课程提醒和新消息更不容易被清掉'
                : '已开启，刚才被系统结束了 —— 下次打开 App 会自动恢复'
              : '未开启，系统可能随时结束 App'}
          </span>
        </span>
        <Switch checked={state.enabled} onChange={(v) => void toggle(v)} disabled={busy} label="后台常驻" />
      </div>

      {state.enabled && (
        <p className="mt-3 border-t border-line/60 pt-3 text-[0.71875rem] leading-relaxed text-muted">
          开启后通知栏会有一条安静的「正在后台运行」，这是安卓要求的、也是它生效的标志。
          App 被清掉后也会每几分钟替你查一次站内信，有新消息就提醒。
          不想常驻了，关掉这个开关或者点通知上的「关闭常驻」都行。
        </p>
      )}

      {state.enabled && !state.ignoringBattery && (
        <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-cinnabar/25 bg-cinnabar/[.04] px-3 py-2.5">
          <p className="min-w-0 flex-1 text-[0.71875rem] leading-relaxed text-muted">
            <span className="font-medium text-ink">系统还在限制后台</span>
            ，厂商的清理可能连这个服务一起结束。允许它不受电池优化限制，常驻才算真的稳。
          </p>
          <button
            type="button"
            className="shrink-0 text-[0.71875rem] font-medium text-moss"
            onClick={() => void allowBattery()}
          >
            去允许
          </button>
        </div>
      )}
    </section>
  )
}
