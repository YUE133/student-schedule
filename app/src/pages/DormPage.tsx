import { useEffect, useState } from 'react'
import PageHeader from '@/components/PageHeader'
import Sheet from '@/components/Sheet'
import DormChatSheet from '@/components/DormChatSheet'
import DormConsoleSheet from '@/components/DormConsoleSheet'
import DormSwapSheet from '@/components/DormSwapSheet'
import { IconCheck, IconTrash } from '@/components/Icons'
import { useDormStore } from '@/store/useDormStore'
import { useToastStore } from '@/store/useToastStore'
import { useUserStore } from '@/store/useUserStore'
import { compress, readAsDataURL } from '@/utils/image'
import type { DutyCheck, Dorm } from '@/types'

/**
 * 寝室值日（P1）。
 *
 * 页面内部有三层状态，但只用一个路由 `/dorm`：
 *   ① 没加入 → 创建 / 加入
 *   ② 已加入 → 寝室面板（今日值日、本周排班、记录）
 *   ③ 弹层：签到、排班设置、审核
 *
 * 值日数据永远走云端 —— 「仅本机」模式下这里会提示切换，不复刻一套本地实现：
 * 寝室是多人协作，本地存一份既不能同步、也没有意义。
 */
const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']

export default function DormPage() {
  const dorm = useDormStore((s) => s.dorm)
  const loading = useDormStore((s) => s.loading)
  const load = useDormStore((s) => s.load)
  const myUserId = useUserStore((s) => s.user?.id ?? -1)
  const [checkinFor, setCheckinFor] = useState<DutyCheck | 'new' | null>(null)
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [reviewFor, setReviewFor] = useState<DutyCheck | null>(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [swapOpen, setSwapOpen] = useState(false)
  const [consoleOpen, setConsoleOpen] = useState(false)

  useEffect(() => {
    void load()
  }, [load])

  if (loading) {
    return (
      <div className="animate-rise">
        <PageHeader title="寝室值日" back="/profile" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">加载中…</p>
      </div>
    )
  }

  if (!dorm) return <JoinOrCreate />

  return (
    <div className="animate-rise">
      <PageHeader
        title={dorm.name}
        subtitle="寝室值日"
        back="/profile"
        action={
          <div className="-mr-1 flex items-center gap-1">
            {dorm.myRole === 'owner' && (
              <button
                type="button"
                onClick={() => setConsoleOpen(true)}
                className="flex h-9 items-center rounded-full px-2.5 text-[0.78125rem] text-muted transition hover:bg-white/80 hover:text-ink"
              >
                控制台
              </button>
            )}
            <button
              type="button"
              onClick={() => setScheduleOpen(true)}
              className="flex h-9 items-center rounded-full px-2.5 text-[0.78125rem] text-muted transition hover:bg-white/80 hover:text-ink"
            >
              排班
            </button>
          </div>
        }
      />

      <DormSummary dorm={dorm} />

      {/* 寝室群聊入口：放在寝室信息卡下面，做成和「我的」页消息中心同款卡片，
          不再是标题栏里那个不起眼的文字按钮 */}
      <button
        type="button"
        onClick={() => setChatOpen(true)}
        className="card mt-3 flex w-full items-center gap-3 p-4 text-left transition hover:bg-white/70"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-moss/10 text-[1.25rem]">
          💬
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.84375rem] font-medium text-ink">寝室群聊</span>
          <span className="mt-0.5 block text-[0.71875rem] text-muted">
            和室友说说话 · 文字和照片都能发
          </span>
        </span>
        <span className="shrink-0 text-[0.9375rem] text-pale">→</span>
      </button>

      <TodayCard
        dorm={dorm}
        myUserId={myUserId}
        onCheckin={(c) => setCheckinFor(c ?? 'new')}
        onReview={(c) => setReviewFor(c)}
        onSwap={() => setSwapOpen(true)}
      />
      <SwapInbox dorm={dorm} myUserId={myUserId} />
      <WeekTable dorm={dorm} />
      <RankSection dorm={dorm} myUserId={myUserId} />
      <WeekChecks dorm={dorm} onReview={(c) => setReviewFor(c)} onViewCheckin={(c) => setCheckinFor(c)} />
      <DangerZone dorm={dorm} />

      {checkinFor && (
        <CheckinSheet
          dorm={dorm}
          existing={checkinFor === 'new' ? null : checkinFor}
          onClose={() => setCheckinFor(null)}
        />
      )}
      {scheduleOpen && <ScheduleSheet dorm={dorm} onClose={() => setScheduleOpen(false)} />}
      {reviewFor && <ReviewSheet check={reviewFor} onClose={() => setReviewFor(null)} />}
      {consoleOpen && <DormConsoleSheet dorm={dorm} onClose={() => setConsoleOpen(false)} />}
      {chatOpen && <DormChatSheet dorm={dorm} myUserId={myUserId} onClose={() => setChatOpen(false)} />}
      {swapOpen && <DormSwapSheet dorm={dorm} myUserId={myUserId} onClose={() => setSwapOpen(false)} />}
    </div>
  )
}

/* ── 未加入 ───────────────────────────────────────────────── */

function JoinOrCreate() {
  const create = useDormStore((s) => s.create)
  const join = useDormStore((s) => s.join)
  const [tab, setTab] = useState<'join' | 'create'>('join')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    try {
      if (tab === 'join') await join(code.trim())
      else await create(name.trim())
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="animate-rise">
      <PageHeader title="寝室值日" subtitle="和室友一起排班、签到、审核" back="/profile" />

      <div className="card p-4">
        <div className="mb-4 grid grid-cols-2 gap-2">
          {(['join', 'create'] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k)}
              className={`rounded-xl border py-2 text-[0.8125rem] transition ${
                tab === k ? 'border-moss/60 bg-moss/[.06] text-ink' : 'border-line/70 text-muted'
              }`}
            >
              {k === 'join' ? '加入寝室' : '创建寝室'}
            </button>
          ))}
        </div>

        {tab === 'join' ? (
          <>
            <label className="block text-[0.75rem] text-muted">寝室长给你的 6 位邀请码</label>
            <input
              className="field mt-1.5 text-center text-[1rem] font-semibold tracking-[0.3em] uppercase"
              maxLength={6}
              placeholder="ABCDEF"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
            />
          </>
        ) : (
          <>
            <label className="block text-[0.75rem] text-muted">给寝室起个名字</label>
            <input
              className="field mt-1.5"
              maxLength={20}
              placeholder="如：3#201"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="mt-2 text-[0.6875rem] leading-relaxed text-pale">
              创建后你就是寝室长，可以把邀请码发给室友。
            </p>
          </>
        )}

        <button
          type="button"
          className="btn-primary mt-4 w-full"
          disabled={busy || (tab === 'join' ? code.trim().length !== 6 : !name.trim())}
          onClick={() => void submit()}
        >
          {tab === 'join' ? '加入' : '创建'}
        </button>
      </div>
    </div>
  )
}

/* ── 寝室概要 ─────────────────────────────────────────────── */

function DormSummary({ dorm }: { dorm: Dorm }) {
  const toast = useToastStore((s) => s.push)
  const owner = dorm.members.find((m) => m.userId === dorm.ownerId)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(dorm.inviteCode)
      toast('邀请码已复制', 'ok')
    } catch {
      toast(`邀请码：${dorm.inviteCode}`)
    }
  }

  return (
    <section className="card p-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[0.71875rem] text-muted">寝室长</p>
          <p className="mt-0.5 text-[0.875rem] font-medium text-ink">
            {owner?.name ?? '—'}
            {dorm.myRole === 'owner' && <span className="ml-1 text-[0.6875rem] text-moss">（我）</span>}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void copy()}
          className="rounded-xl border border-line/70 px-3 py-2 text-left transition hover:border-moss/40"
        >
          <p className="text-[0.6875rem] text-muted">邀请码（点击复制）</p>
          <p className="mt-0.5 text-[0.875rem] font-bold tracking-[0.2em] text-ink">{dorm.inviteCode}</p>
        </button>
      </div>
      <p className="mt-3 text-[0.71875rem] text-muted">
        {dorm.members.length} 位成员 · {dorm.schedules.length} 条排班
      </p>
    </section>
  )
}

/* ── 今日值日 ─────────────────────────────────────────────── */

function TodayCard({
  dorm,
  myUserId,
  onCheckin,
  onReview,
  onSwap,
}: {
  dorm: Dorm
  myUserId: number
  onCheckin: (c?: DutyCheck) => void
  onReview: (c: DutyCheck) => void
  onSwap: () => void
}) {
  const todayChecks = dorm.checks.filter((c) => c.date === dorm.today)
  const names = dorm.todayDuty.map(
    (id) => dorm.members.find((m) => m.userId === id)?.name ?? `#${id}`,
  )
  const iAmOnDuty = dorm.todayDuty.includes(myUserId)
  const myCheck = todayChecks.find((c) => c.userId === myUserId)

  const hint =
    myCheck?.status === 'pending'
      ? '已提交，等寝室长审核'
      : myCheck?.status === 'approved'
        ? `已合格 · ${'★'.repeat(myCheck.star ?? 0)}`
        : myCheck?.status === 'rejected'
          ? '不合格，调整后重新提交'
          : '还没签到'

  return (
    <section className="card mt-3 p-4">
      <p className="text-[0.71875rem] text-muted">今天（{dorm.today}）值日</p>
      <p className="mt-1 text-[1rem] font-bold text-ink">
        {names.length ? names.join('、') : '今天没有排班'}
      </p>

      {todayChecks.length > 0 && (
        <div className="mt-2.5 space-y-1.5">
          {todayChecks.map((c) => (
            <CheckLine key={c.id} check={c} dorm={dorm} onReview={() => onReview(c)} />
          ))}
        </div>
      )}

      {iAmOnDuty ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={myCheck ? 'btn-ghost' : 'btn-primary'}
            onClick={() => onCheckin(myCheck)}
          >
            <IconCheck className="h-4 w-4" />
            {myCheck?.status === 'rejected' ? '重新提交' : myCheck ? '查看记录' : '我来签到'}
          </button>
          <span className="text-[0.6875rem] text-pale">{hint}</span>
        </div>
      ) : (
        <p className="mt-3 text-[0.6875rem] text-pale">今天不用你值日</p>
      )}

      {iAmOnDuty && (
        <button
          type="button"
          className="btn-ghost mt-3 w-full justify-center py-2 text-[0.78125rem]"
          onClick={onSwap}
        >
          🔄 今天来不了？申请换人值日
        </button>
      )}
    </section>
  )
}

/* ── 换值日收件箱 ─────────────────────────────────────────── */

function SwapInbox({ dorm, myUserId }: { dorm: Dorm; myUserId: number }) {
  const respondSwap = useDormStore((s) => s.respondSwap)
  const nameOf = (id: number) => dorm.members.find((m) => m.userId === id)?.name ?? `#${id}`
  const mine = dorm.swaps.filter((s) => s.toUser === myUserId && s.status === 'pending')
  if (!mine.length) return null

  return (
    <section className="card mt-3 border-cinnabar/30 p-4">
      <p className="text-[0.75rem] font-medium text-cinnabar">有人想和你换值日</p>
      <div className="mt-2 space-y-2">
        {mine.map((s) => (
          <div key={s.id} className="rounded-xl border border-line/70 p-3">
            <p className="text-[0.75rem] leading-relaxed text-ink">
              {nameOf(s.fromUser)} 想把 <b>{s.fromDate.slice(5)}</b> 的值日
              {s.kind === 'cover' ? '交给你' : `和你换 ${s.toDate?.slice(5) ?? ''}`}
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" className="btn-primary flex-1 py-1.5 text-[0.71875rem]" onClick={() => void respondSwap(s.id, true)}>
                接受
              </button>
              <button type="button" className="btn-ghost flex-1 py-1.5 text-[0.71875rem]" onClick={() => void respondSwap(s.id, false)}>
                拒绝
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

/* ── 排行 ─────────────────────────────────────────────────── */

function RankSection({ dorm, myUserId }: { dorm: Dorm; myUserId: number }) {
  const nameOf = (id: number) => dorm.members.find((m) => m.userId === id)?.name ?? `#${id}`
  const rows = [...dorm.rank].sort((a, b) => b.stars - a.stars)
  return (
    <section className="card mt-3 overflow-hidden">
      <h3 className="border-b border-line/60 px-4 py-3 text-[0.8125rem] font-medium text-ink">
        值日排行 · 按星数
      </h3>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-[0.75rem] text-muted">还没有人拿到星星</p>
      ) : (
        <ol>
          {rows.map((r, i) => (
            <li
              key={r.userId}
              className={`flex items-center gap-3 px-4 py-2.5 text-[0.78125rem] ${i % 2 ? 'bg-paper/50' : ''}`}
            >
              <span className="w-6 shrink-0 text-muted">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate text-ink">
                {nameOf(r.userId)}
                {r.userId === myUserId && <span className="ml-1 text-[0.6875rem] text-moss">（我）</span>}
              </span>
              <span className="shrink-0 text-amber-500">{'★'.repeat(Math.min(r.stars, 8))}</span>
              <span className="w-10 shrink-0 text-right text-[0.71875rem] text-muted">{r.stars} 星</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/* ── 本周排班 ─────────────────────────────────────────────── */

function WeekTable({ dorm }: { dorm: Dorm }) {
  const nameOf = (id: number) => dorm.members.find((m) => m.userId === id)?.name ?? `#${id}`
  return (
    <section className="card mt-3 overflow-hidden">
      <h3 className="border-b border-line/60 px-4 py-3 text-[0.8125rem] font-medium text-ink">本周排班</h3>
      <dl>
        {WEEKDAYS.map((label, i) => {
          const ids = dorm.schedules.filter((s) => s.weekday === i + 1).map((s) => s.userId)
          return (
            <div key={label} className={`flex gap-4 px-4 py-2.5 text-[0.78125rem] ${i % 2 ? 'bg-paper/50' : ''}`}>
              <dt className="w-14 shrink-0 text-muted">{label}</dt>
              <dd className="min-w-0 flex-1 text-ink">{ids.length ? ids.map(nameOf).join('、') : '—'}</dd>
            </div>
          )
        })}
      </dl>
    </section>
  )
}

/* ── 本周记录 ─────────────────────────────────────────────── */

function WeekChecks({
  dorm,
  onReview,
  onViewCheckin,
}: {
  dorm: Dorm
  onReview: (c: DutyCheck) => void
  onViewCheckin: (c: DutyCheck) => void
}) {
  const nameOf = (id: number) => dorm.members.find((m) => m.userId === id)?.name ?? `#${id}`
  const isOwner = dorm.myRole === 'owner'

  return (
    <section className="card mt-3 overflow-hidden">
      <h3 className="border-b border-line/60 px-4 py-3 text-[0.8125rem] font-medium text-ink">本周记录</h3>
      {dorm.checks.length === 0 ? (
        <p className="px-4 py-8 text-center text-[0.75rem] text-muted">这周还没有签到记录</p>
      ) : (
        <ul>
          {dorm.checks.map((c) => (
            <li key={c.id} className="flex items-center gap-3 border-b border-line/40 px-4 py-3 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="text-[0.8125rem] text-ink">
                  {c.date.slice(5)} · {nameOf(c.userId)}
                  {c.makeup && <span className="ml-1 text-[0.625rem] text-pale">补签</span>}
                </p>
                <CheckLine check={c} dorm={dorm} onReview={() => onReview(c)} />
              </div>
              <div className="flex shrink-0 gap-2">
                {c.hasPhotos && (
                  <button
                    type="button"
                    className="text-[0.71875rem] text-moss"
                    onClick={() => onViewCheckin(c)}
                  >
                    看照片
                  </button>
                )}
                {isOwner && c.status === 'pending' && (
                  <button
                    type="button"
                    className="text-[0.71875rem] text-cinnabar"
                    onClick={() => onReview(c)}
                  >
                    审核
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function CheckLine({ check, dorm, onReview }: { check: DutyCheck; dorm: Dorm; onReview: () => void }) {
  const isOwner = dorm.myRole === 'owner'
  const nameOf = (id: number) => dorm.members.find((m) => m.userId === id)?.name ?? `#${id}`
  if (check.status === 'approved') {
    return (
      <p className="text-[0.71875rem] text-moss">
        已合格 · {'★'.repeat(check.star ?? 0)}
        {check.reviewedBy && <span className="ml-1 text-pale">（{nameOf(check.reviewedBy)} 审核）</span>}
      </p>
    )
  }
  if (check.status === 'rejected') {
    return (
      <p className="text-[0.71875rem] text-cinnabar">
        不合格：{check.comment}
        {isOwner && (
          <button type="button" className="ml-2 underline" onClick={onReview}>
            重新审核
          </button>
        )}
      </p>
    )
  }
  return <p className="text-[0.71875rem] text-muted">待审核</p>
}

/* ── 危险区 ───────────────────────────────────────────────── */

function DangerZone({ dorm }: { dorm: Dorm }) {
  const leave = useDormStore((s) => s.leave)
  const removeMember = useDormStore((s) => s.removeMember)
  const isOwner = dorm.myRole === 'owner'

  return (
    <section className="mt-3 flex flex-wrap gap-2">
      {isOwner &&
        dorm.members
          .filter((m) => m.userId !== dorm.ownerId)
          .map((m) => (
            <button
              key={m.userId}
              type="button"
              className="btn-ghost text-cinnabar"
              onClick={() => {
                if (window.confirm(`把「${m.name}」移出寝室？`)) void removeMember(m.userId)
              }}
            >
              <IconTrash className="h-4 w-4" />
              移除 {m.name}
            </button>
          ))}
      <button
        type="button"
        className="btn-ghost text-cinnabar"
        onClick={() => {
          if (window.confirm(isOwner ? '退出后寝室会自动解散（如果只剩你一人）' : '确定退出这个寝室？'))
            void leave()
        }}
      >
        退出寝室
      </button>
    </section>
  )
}

/* ── 弹层：签到 ───────────────────────────────────────────── */

const PHOTO_MAX = 3
const COMPRESS_OVER = 2 * 1024 * 1024

function CheckinSheet({
  dorm,
  existing,
  onClose,
}: {
  dorm: Dorm
  existing: DutyCheck | null
  onClose: () => void
}) {
  const checkin = useDormStore((s) => s.checkin)
  const toast = useToastStore((s) => s.push)
  const [photos, setPhotos] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [loadingPhotos, setLoadingPhotos] = useState(false)
  /** 已提交且不是被驳回 → 只读：只能看照片，不能再提交 */
  const viewOnly = Boolean(existing && existing.status !== 'rejected')

  // 已有记录时先把照片拉回来（重新提交/看照片都从这里进）
  useEffect(() => {
    if (!existing?.hasPhotos) return
    let alive = true
    setLoadingPhotos(true)
    import('@/api/dorm').then(({ dormApi }) =>
      dormApi
        .photos(dorm.id, existing.id)
        .then((r) => {
          if (alive) setPhotos(r.photos.slice(0, PHOTO_MAX))
        })
        .catch(() => {})
        .finally(() => alive && setLoadingPhotos(false)),
    )
    return () => {
      alive = false
    }
  }, [dorm.id, existing])

  const pick = async (files: FileList | null) => {
    if (!files) return
    const room = PHOTO_MAX - photos.length
    if (room <= 0) {
      toast(`最多 ${PHOTO_MAX} 张照片`)
      return
    }
    const list = Array.from(files).slice(0, room)
    const next: string[] = []
    for (const f of list) {
      // 超过 2MB 先压缩到 1600px / 80%，否则直接读原图
      next.push(f.size > COMPRESS_OVER ? await compress(f, 1600, 0.8) : await readAsDataURL(f))
    }
    setPhotos((p) => [...p, ...next])
  }

  const submit = async () => {
    if (photos.length === 0) {
      toast('请至少上传 1 张照片')
      return
    }
    setBusy(true)
    try {
      if (await checkin(existing?.date ?? dorm.today, photos)) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title={existing ? '查看 / 重新提交' : '值日签到'}
      subtitle={`${dorm.today} · 最多 ${PHOTO_MAX} 张照片`}
      onClose={onClose}
      dismissible
      busy={busy}
      footer={
        <div className="flex gap-2">
          <button
            type="button"
            className={`${viewOnly ? 'btn-primary' : 'btn-ghost'} flex-1`}
            onClick={onClose}
            disabled={busy}
          >
            关闭
          </button>
          {!viewOnly && (
            <button
              type="button"
              className="btn-primary flex-1"
              onClick={() => void submit()}
              disabled={busy || photos.length === 0}
            >
              {existing?.status === 'rejected' ? '重新提交' : '提交'}
            </button>
          )}
        </div>
      }
    >
      {existing?.status === 'rejected' && (
        <p className="mb-3 rounded-xl border border-cinnabar/40 bg-cinnabar/[.05] p-3 text-[0.75rem] text-cinnabar">
          上次不合格：{existing.comment}。调整后重新提交即可。
        </p>
      )}

      <div className="grid grid-cols-3 gap-2">
        {photos.map((p, i) => (
          <div key={i} className="relative aspect-square overflow-hidden rounded-xl border border-line/70">
            <img src={p} alt="" className="h-full w-full object-cover" />
            {!viewOnly && (
              <button
                type="button"
                aria-label="删除照片"
                onClick={() => setPhotos((list) => list.filter((_, j) => j !== i))}
                className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-ink/60 text-white"
              >
                ×
              </button>
            )}
          </div>
        ))}
        {!viewOnly && photos.length < PHOTO_MAX && (
          <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-[0.6875rem] text-muted">
            <span className="text-[1.25rem] leading-none">+</span>
            添加照片
            <input
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => void pick(e.target.files)}
            />
          </label>
        )}
      </div>
      {loadingPhotos && <p className="mt-2 text-[0.6875rem] text-pale">正在加载照片…</p>}
      <p className="mt-3 text-[0.6875rem] leading-relaxed text-pale">
        照片会保留到本周日 23:59，之后自动清理。超过 2MB 的照片会自动压缩。
      </p>
    </Sheet>
  )
}

/* ── 弹层：排班 ───────────────────────────────────────────── */

function ScheduleSheet({ dorm, onClose }: { dorm: Dorm; onClose: () => void }) {
  const saveSchedule = useDormStore((s) => s.saveSchedule)
  const [selected, setSelected] = useState<Record<number, Set<number>>>(() => {
    const map: Record<number, Set<number>> = {}
    for (let d = 1; d <= 7; d++) map[d] = new Set()
    for (const s of dorm.schedules) map[s.weekday]?.add(s.userId)
    return map
  })
  const [busy, setBusy] = useState(false)

  const toggle = (weekday: number, userId: number) => {
    setSelected((prev) => {
      const next = { ...prev, [weekday]: new Set(prev[weekday]) }
      if (next[weekday].has(userId)) next[weekday].delete(userId)
      else next[weekday].add(userId)
      return next
    })
  }

  const submit = async () => {
    const items: { weekday: number; userId: number }[] = []
    for (let d = 1; d <= 7; d++) for (const uid of selected[d]) items.push({ weekday: d, userId: uid })
    setBusy(true)
    try {
      if (await saveSchedule(items)) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title="设置每周排班"
      subtitle="每个星期几点选谁值日，可以多选"
      onClose={onClose}
      dismissible
      busy={busy}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn-ghost flex-1" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn-primary flex-1" onClick={() => void submit()} disabled={busy}>
            保存
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {WEEKDAYS.map((label, i) => {
          const weekday = i + 1
          return (
            <div key={label}>
              <p className="mb-1.5 text-[0.75rem] font-medium text-ink">{label}</p>
              <div className="flex flex-wrap gap-1.5">
                {dorm.members.map((m) => {
                  const on = selected[weekday]?.has(m.userId)
                  return (
                    <button
                      key={m.userId}
                      type="button"
                      onClick={() => toggle(weekday, m.userId)}
                      className={`rounded-full border px-3 py-1 text-[0.71875rem] transition ${
                        on ? 'border-moss bg-moss text-white' : 'border-line/70 text-muted'
                      }`}
                    >
                      {m.name}
                      {m.role === 'owner' && '（长）'}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </Sheet>
  )
}

/* ── 弹层：审核 ───────────────────────────────────────────── */

function ReviewSheet({ check, onClose }: { check: DutyCheck; onClose: () => void }) {
  const review = useDormStore((s) => s.review)
  const dorm = useDormStore((s) => s.dorm)
  const [star, setStar] = useState(5)
  const [comment, setComment] = useState('')
  const [approved, setApproved] = useState(true)
  const [busy, setBusy] = useState(false)

  if (!dorm) return null

  const submit = async () => {
    setBusy(true)
    try {
      const ok = approved
        ? await review({ checkinId: check.id, approved: true, star })
        : await review({ checkinId: check.id, approved: false, comment: comment.trim() })
      if (ok) onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title="审核值日"
      subtitle={`${check.date} · ${dorm.members.find((m) => m.userId === check.userId)?.name ?? ''}`}
      onClose={onClose}
      dismissible
      busy={busy}
      footer={
        <div className="flex gap-2">
          <button type="button" className="btn-ghost flex-1" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="button"
            className="btn-primary flex-1"
            onClick={() => void submit()}
            disabled={busy || (!approved && !comment.trim())}
          >
            提交
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setApproved(true)}
          className={`rounded-xl border py-2 text-[0.8125rem] ${approved ? 'border-moss bg-moss text-white' : 'border-line/70 text-muted'}`}
        >
          合格
        </button>
        <button
          type="button"
          onClick={() => setApproved(false)}
          className={`rounded-xl border py-2 text-[0.8125rem] ${!approved ? 'border-cinnabar bg-cinnabar text-white' : 'border-line/70 text-muted'}`}
        >
          不合格
        </button>
      </div>

      {approved ? (
        <div className="mt-4">
          <p className="mb-2 text-[0.75rem] text-muted">打星</p>
          <div className="flex gap-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setStar(n)}
                className={`text-[1.5rem] leading-none ${n <= star ? 'text-amber-500' : 'text-line'}`}
                aria-label={`${n} 星`}
              >
                ★
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <p className="mb-2 text-[0.75rem] text-muted">写一句评语，告诉室友哪里没做好</p>
          <textarea
            className="field min-h-[100px]"
            maxLength={500}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="例如：桌面有灰，垃圾没倒"
          />
        </div>
      )}
    </Sheet>
  )
}
