import { useState } from 'react'
import Sheet from '@/components/Sheet'
import { IconCheck } from '@/components/Icons'
import { useModeStore } from '@/data/mode'
import { switchToCloud, switchToLocal } from '@/data/switch'
import { useToastStore } from '@/store/useToastStore'

/**
 * 「数据存储方式」的选择弹层。
 *
 * 两步走：
 *   ① 挑云端还是本机；
 *   ② 若挑的是本机，**当场问一句**「要不要把服务器上的数据复制一份过来」——
 *      这是用户当面定下的行为，不是可省的确认框。切过去之后服务器就再也
 *      不会参与，这时候不复制，那份数据就真只能回云端才看得到了。
 *
 * 切回云端不问 —— 那边的数据一直在服务器上原封不动，没有可丢的东西。
 */

interface Props {
  onClose: () => void
}

export default function StoreModeSheet({ onClose }: Props) {
  const mode = useModeStore((s) => s.mode)
  const push = useToastStore((s) => s.push)

  const [step, setStep] = useState<'pick' | 'confirm'>('pick')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function run(fn: () => Promise<void>, done: string) {
    if (busy) return
    setBusy(true)
    setErr('')
    try {
      await fn()
      push(done)
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : '切换失败，请稍后重试')
      setBusy(false)
    }
  }

  return (
    <Sheet title="数据存储方式" onClose={onClose} busy={busy} dismissible={!busy}>
      {step === 'pick' ? (
        <div className="flex flex-col gap-2.5">
          <Option
            active={mode === 'cloud'}
            title="云端存储"
            desc="数据存在服务器上。换设备登录就看得到，卸载重装也不会丢。"
            disabled={busy || mode === 'cloud'}
            onClick={() =>
              void run(switchToCloud, '已切回云端存储，现在看到的是服务器上的数据')
            }
          />

          <Option
            active={mode === 'local'}
            title="仅本机存储"
            desc="课程、善举、照片只保存在这台设备上，一个字节都不发服务器。"
            disabled={busy || mode === 'local'}
            onClick={() => setStep('confirm')}
          />

          <p className="mt-1 text-[0.71875rem] leading-relaxed text-pale">
            两种方式都要登录。切换只是换一个存放数据的地方，账号本身不受影响。
          </p>
        </div>
      ) : (
        <div>
          <p className="text-[0.8125rem] leading-relaxed text-ink">
            要不要把服务器上现有的一份数据复制到这台设备？
          </p>

          <div className="mt-3 flex flex-col gap-2.5">
            <button
              type="button"
              className="btn-primary w-full"
              disabled={busy}
              onClick={() =>
                void run(
                  () => switchToLocal(true),
                  '已切到本地存储，服务器上的数据已复制一份过来',
                )
              }
            >
              复制服务器上的数据到本机
            </button>

            <button
              type="button"
              className="btn-ghost w-full"
              disabled={busy}
              onClick={() =>
                void run(() => switchToLocal(false), '已切到本地存储，从空白开始')
              }
            >
              从空白开始
            </button>

            <button
              type="button"
              className="mt-1 text-[0.78125rem] text-muted underline-offset-2 hover:underline"
              disabled={busy}
              onClick={() => setStep('pick')}
            >
              返回
            </button>
          </div>

          <p className="mt-4 text-[0.71875rem] leading-relaxed text-pale">
            「从空白开始」不会动服务器上的任何东西 —— 切回云端时它们原样还在。
            实践路线两种方式都会带过来，区别只在于打卡进度是否保留。
          </p>
        </div>
      )}

      {err && <p className="mt-3 text-[0.75rem] leading-relaxed text-cinnabar">{err}</p>}

      {busy && <p className="mt-3 text-[0.75rem] text-muted">正在切换，请稍候…</p>}
    </Sheet>
  )
}

function Option({
  active,
  title,
  desc,
  disabled,
  onClick,
}: {
  active: boolean
  title: string
  desc: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition ${
        active
          ? 'border-moss/50 bg-moss/[.06]'
          : 'border-line/70 bg-white/50 hover:bg-white disabled:opacity-60'
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="text-[0.84375rem] font-medium text-ink">{title}</span>
          {active && (
            <span className="rounded-full bg-moss/[.12] px-2 py-[1px] text-[0.65625rem] text-moss">
              当前
            </span>
          )}
        </span>
        <span className="mt-1 block text-[0.71875rem] leading-relaxed text-muted">{desc}</span>
      </span>
      <span
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
          active ? 'border-moss bg-moss text-white' : 'border-line'
        }`}
      >
        {active && <IconCheck className="h-3 w-3" />}
      </span>
    </button>
  )
}
