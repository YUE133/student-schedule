import { useEffect, useState, type ReactNode } from 'react'
import { Capacitor } from '@capacitor/core'
import { reminders, remindersAvailable, type SystemStatus } from '@/native/reminders'
import { BRAND } from '@/brand'

/**
 * 启动权限引导（只在安卓原生壳）。
 *
 * 用户口径（2026-12）：
 *   · 进入应用前先索要权限，**不能跳过**
 *   · 不给就明确告诉「涉及到的功能可能无法使用」
 *   · 老用户按**未开启的权限动态调整** —— 已开的项不出现
 *   · 新版本上线先自检
 *
 * 实现：
 *   · 每次启动都查一次真实状态（通知 / 精确闹钟 / 电池优化）；查询不到的
 *     「自启动」作为引导项，由用户看完说明确认。
 *   · 只有未开启的项才会出现在列表里；一项都没有 = 直接放行，不打扰。
 *   · 每项必须点「去开启」或「暂不开启」才能继续，没有一键跳过 —— 但用户在
 *     系统弹窗里拒绝是系统层面的选择，这时按「暂不开启」处理并提示后果。
 *   · `GATE_VERSION` 每次大版本更新 +1；版本变了就清空上一次的确认记录，
 *     重新自检（新功能可能依赖新权限）。
 */

const NATIVE = Capacitor.isNativePlatform()
const GATE_VERSION = 1
const KEY_VER = 'qf-perm-gate-v'
const KEY_ACK = 'qf-perm-gate-ack'

type Ack = Record<string, boolean>

function readAck(): Ack {
  try {
    if (localStorage.getItem(KEY_VER) !== String(GATE_VERSION)) return {}
    return JSON.parse(localStorage.getItem(KEY_ACK) ?? '{}') as Ack
  } catch {
    return {}
  }
}

function saveAck(ack: Ack) {
  try {
    localStorage.setItem(KEY_VER, String(GATE_VERSION))
    localStorage.setItem(KEY_ACK, JSON.stringify(ack))
  } catch {
    /* 存不了就每次启动都问一遍，不至于不能用 */
  }
}

interface Item {
  key: string
  title: string
  desc: string
  action: string
  /** 点「去开启」做的事 */
  run: () => Promise<void>
}

export default function PermissionGate({ children }: { children: ReactNode }) {
  const enabled = NATIVE && remindersAvailable()
  const [status, setStatus] = useState<SystemStatus | null>(null)
  const [ack, setAck] = useState<Ack>(readAck)
  const [loaded, setLoaded] = useState(!enabled)
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    const s = await reminders.getSystemStatus().catch(() => null)
    if (s) setStatus(s)
  }

  useEffect(() => {
    if (!enabled) return
    void refresh().finally(() => setLoaded(true))
    // 从系统设置页返回时再查一次，用户可能刚刚在那边开了权限
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [enabled])

  if (!enabled) return <>{children}</>
  if (!loaded) {
    return (
      <div className="fixed inset-0 z-[90] flex items-center justify-center bg-paper text-[0.8125rem] text-muted">
        正在检查权限…
      </div>
    )
  }

  const items: Item[] = []
  if (status && !status.notifications) {
    items.push({
      key: 'notifications',
      title: '通知权限',
      desc: '课程提醒、值日提醒、审核结果都靠它弹出来。不开就收不到任何提醒。',
      action: '允许通知',
      run: async () => {
        await reminders.requestNotificationPermission().catch(() => {})
        await refresh()
      },
    })
  }
  if (status && !status.exact) {
    items.push({
      key: 'exact',
      title: '精确闹钟',
      desc: '系统设置里的「闹钟和提醒」被关掉了，提醒可能不准点。请到系统设置里打开。',
      action: '去系统设置',
      run: async () => {
        await reminders.openAppSettings().catch(() => {})
      },
    })
  }
  if (status && status.batteryOptimized) {
    items.push({
      key: 'battery',
      title: '后台运行（电池优化）',
      desc: '系统可能在息屏后清掉提醒。把本应用加入「不受电池优化限制」更稳。',
      action: '去关闭电池优化',
      run: async () => {
        await reminders.requestIgnoreBatteryOptimizations().catch(() => {})
      },
    })
  }
  // 自启动查不到状态，作为引导项；确认过一次就不再出现
  if (!ack.autostart) {
    items.push({
      key: 'autostart',
      title: '自启动 / 后台常驻',
      desc: '部分手机（vivo、小米等）需要手动允许自启动，否则重启后收不到提醒。',
      action: '去应用设置',
      run: async () => {
        await reminders.openAppSettings().catch(() => {})
      },
    })
  }

  const pending = items.filter((it) => !ack[it.key])

  if (pending.length === 0) {
    saveAck(ack)
    return <>{children}</>
  }

  const handle = async (it: Item, skip: boolean) => {
    setBusy(true)
    try {
      if (!skip) await it.run()
      // 「去开启」之后系统状态可能已经变了，重新查一次再决定是否还留着这一项
      if (!skip && (it.key === 'notifications' || it.key === 'battery' || it.key === 'exact')) {
        await refresh()
      }
      setAck((prev) => {
        const next = { ...prev, [it.key]: true }
        saveAck(next)
        return next
      })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-paper">
      <div className="flex flex-1 flex-col overflow-y-auto px-6 pb-6 pt-16">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-6 flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-moss text-[1.25rem] font-bold text-white">
              {BRAND.glyph}
            </span>
            <div>
              <p className="text-[1rem] font-bold text-ink">{BRAND.name}</p>
              <p className="text-[0.71875rem] text-muted">开始前，先把提醒相关的权限开好</p>
            </div>
          </div>

          <p className="mb-5 text-[0.75rem] leading-relaxed text-muted">
            下面这些权限只用于课程提醒、值日提醒和审核通知。不开也能用，但
            <span className="text-cinnabar">涉及到的提醒功能可能无法使用</span>。
          </p>

          <div className="space-y-3">
            {pending.map((it, i) => (
              <section
                key={it.key}
                className={`card p-4 ${i === 0 ? '' : 'opacity-60'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[0.8125rem] font-medium text-ink">
                      {i + 1}. {it.title}
                    </p>
                    <p className="mt-1 text-[0.71875rem] leading-relaxed text-muted">{it.desc}</p>
                  </div>
                </div>
                {i === 0 && (
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      className="btn-primary flex-1"
                      disabled={busy}
                      onClick={() => void handle(it, false)}
                    >
                      {it.action}
                    </button>
                    <button
                      type="button"
                      className="btn-ghost flex-1"
                      disabled={busy}
                      onClick={() => void handle(it, true)}
                    >
                      暂不开启
                    </button>
                  </div>
                )}
              </section>
            ))}
          </div>

          <p className="mt-5 text-center text-[0.6875rem] text-pale">
            还剩 {pending.length} 项 · 全部处理完才能继续
          </p>
        </div>
      </div>
    </div>
  )
}
