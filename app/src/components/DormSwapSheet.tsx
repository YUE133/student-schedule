import { useState } from 'react'
import Sheet from '@/components/Sheet'
import { useDormStore } from '@/store/useDormStore'
import { useToastStore } from '@/store/useToastStore'
import type { Dorm } from '@/types'

/**
 * 换值日（P2）。
 *
 * 两种：代班（对方替我）/ 互换（交换两天的值日）。规则：
 *   · 不需要寝室长审批，对方同意即生效（服务端只记一条待回复）
 *   · 每人每周只能发起 1 次（服务端按 YEARWEEK 校验，这里不重复卡）
 *   · 只影响选中的那几天，不改每周排班
 */
function fmtDay(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 本周某星期几对应的日期（以 today 所在周的周一为基准） */
function weekDate(weekday: number, base: string) {
  const d = new Date(`${base}T00:00:00`)
  const day = d.getDay() || 7
  const monday = new Date(d)
  monday.setDate(d.getDate() - (day - 1))
  const target = new Date(monday)
  target.setDate(monday.getDate() + weekday - 1)
  return fmtDay(target)
}

export default function DormSwapSheet({
  dorm,
  myUserId,
  onClose,
}: {
  dorm: Dorm
  myUserId: number
  onClose: () => void
}) {
  const createSwap = useDormStore((s) => s.createSwap)
  const toast = useToastStore((s) => s.push)
  const others = dorm.members.filter((m) => m.userId !== myUserId)

  const myDates = dorm.schedules
    .filter((s) => s.userId === myUserId)
    .map((s) => weekDate(s.weekday, dorm.today))
    .filter((d) => d >= dorm.today)

  const [fromDate, setFromDate] = useState(myDates[0] ?? dorm.today)
  const [toUser, setToUser] = useState(others[0]?.userId ?? 0)
  const [kind, setKind] = useState<'cover' | 'swap'>('cover')
  const [toDate, setToDate] = useState('')
  const [busy, setBusy] = useState(false)

  const theirDates = dorm.schedules
    .filter((s) => s.userId === toUser)
    .map((s) => weekDate(s.weekday, dorm.today))
    .filter((d) => d >= dorm.today)

  const submit = async () => {
    if (!toUser) {
      toast('先选一个人')
      return
    }
    if (kind === 'swap' && !toDate) {
      toast('选一个互换的日期')
      return
    }
    setBusy(true)
    try {
      const ok = await createSwap({
        toUserId: toUser,
        kind,
        fromDate,
        toDate: kind === 'swap' ? toDate : undefined,
      })
      if (ok) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title="换值日"
      subtitle="不需要寝室长审批，对方同意就生效；每周只能发起 1 次"
      onClose={onClose}
      dismissible
      busy={busy}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn-ghost flex-1" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn-primary flex-1" onClick={() => void submit()} disabled={busy}>
            发送申请
          </button>
        </div>
      }
    >
      <p className="text-[0.75rem] text-muted">我的值日：</p>
      <select className="field mt-1" value={fromDate} onChange={(e) => setFromDate(e.target.value)}>
        {myDates.length === 0 && <option value={dorm.today}>本周没有排班</option>}
        {myDates.map((d) => (
          <option key={d} value={d}>
            {d.slice(5)}
          </option>
        ))}
      </select>

      <p className="mt-3 text-[0.75rem] text-muted">交给：</p>
      <div className="mt-1 flex flex-wrap gap-1.5">
        {others.map((m) => (
          <button
            key={m.userId}
            type="button"
            onClick={() => {
              setToUser(m.userId)
              setToDate('')
            }}
            className={`rounded-full border px-3 py-1 text-[0.71875rem] ${
              toUser === m.userId ? 'border-moss bg-moss text-white' : 'border-line/70 text-muted'
            }`}
          >
            {m.name}
          </button>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setKind('cover')}
          className={`rounded-xl border py-2 text-[0.78125rem] ${
            kind === 'cover' ? 'border-moss bg-moss/10 text-ink' : 'border-line/70 text-muted'
          }`}
        >
          代班（对方替我）
        </button>
        <button
          type="button"
          onClick={() => setKind('swap')}
          className={`rounded-xl border py-2 text-[0.78125rem] ${
            kind === 'swap' ? 'border-moss bg-moss/10 text-ink' : 'border-line/70 text-muted'
          }`}
        >
          互换（我们换日期）
        </button>
      </div>

      {kind === 'swap' && (
        <>
          <p className="mt-3 text-[0.75rem] text-muted">换他的哪一天：</p>
          <select className="field mt-1" value={toDate} onChange={(e) => setToDate(e.target.value)}>
            <option value="">请选择</option>
            {theirDates.map((d) => (
              <option key={d} value={d}>
                {d.slice(5)}
              </option>
            ))}
          </select>
        </>
      )}
    </Sheet>
  )
}
