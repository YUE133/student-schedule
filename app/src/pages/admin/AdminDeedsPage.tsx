import { useState } from 'react'
import { adminApi, type AdminDeed } from '@/api/admin'
import PageHeader from '@/components/PageHeader'
import { IconCheck, IconClock, IconHeart, IconX } from '@/components/Icons'
import { guarded } from '@/store/guard'
import { useToastStore } from '@/store/useToastStore'
import { useAdminList, useDebounced } from './useAdminList'
import { ListMore, ListState, Segments } from './ui'

const STATUSES = [
  { k: '待审核', label: '待审核' },
  { k: '已通过', label: '已通过' },
  { k: '未通过', label: '未通过' },
  { k: '', label: '全部' },
]

/** 状态标签：色 + 字成对，绝不只靠颜色 */
function StatusTag({ status }: { status: string }) {
  if (status === '已通过') return <span className="tag bg-moss/10 text-moss">已通过</span>
  if (status === '未通过') return <span className="tag bg-ink/[.08] text-muted">未通过</span>
  return <span className="tag bg-cinnabar/10 text-cinnabar">待审核</span>
}

/** 后端给的是 MySQL 的 DATETIME 文本，掐到分钟就够看 */
function stamp(v: string | null): string {
  return v ? String(v).slice(0, 16).replace('T', ' ') : ''
}

export default function AdminDeedsPage() {
  // 默认只看待审核 —— 那是管理员进这一页唯一要动手的东西。
  // 后端另外按 `ORDER BY (status='待审核') DESC` 把待审核浮到最前，两层都做
  const [status, setStatus] = useState('待审核')
  const [qInput, setQInput] = useState('')
  const q = useDebounced(qInput)

  const list = useAdminList<AdminDeed>(adminApi.deeds, { status, q })

  /** 正在提交审核的那一条 id —— 只锁那一行的按钮，不锁整页 */
  const [busyId, setBusyId] = useState('')
  const push = useToastStore((s) => s.push)

  async function review(d: AdminDeed, next: '已通过' | '未通过') {
    if (busyId) return
    setBusyId(d.id)
    try {
      const done = await guarded(() => adminApi.reviewDeed(d.id, next))
      if (!done) return
      // ⚠️ 积分加给**善举的主人**（后端用 row.user_id，不是管理员自己的 id）。
      //    文案必须照着这个口径写，否则会让人以为这笔分记在了自己头上
      push(
        next === '已通过'
          ? `已通过「${d.type}」，为 ${d.userName} 计入 ${d.points} 分`
          : `已驳回「${d.type}」，不计分`,
        'ok',
      )
      await list.reload()
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className="animate-rise">
      <PageHeader
        title="善举审核"
        subtitle={
          list.loading
            ? '正在读取…'
            : `${status === '待审核' ? '待审核' : '共'} ${list.total} 条 · 通过后由系统给提交人计分，同一笔不会重复加`
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <Segments value={status} onChange={setStatus} options={STATUSES} />
        <input
          className="field max-w-[240px] flex-1"
          placeholder="搜提交人"
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
        />
      </div>

      <ListState
        list={list}
        emptyTitle={status === '待审核' ? '没有待审核的善举' : '这里还没有记录'}
        emptyDesc={
          status === '待审核'
            ? '同学们新提交的善举会出现在这里，通过后才会为他们计分。'
            : '换一个状态标签看看。'
        }
      >
        {(items) => (
          <>
            <ul className="mt-3 flex flex-col gap-2">
              {items.map((d) => {
                const pending = d.status === '待审核'
                return (
                  <li
                    key={d.id}
                    className={`card p-3.5 ${pending ? 'border-cinnabar/25 bg-cinnabar/[.03]' : ''}`}
                  >
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <IconHeart
                        className={`h-4 w-4 shrink-0 ${pending ? 'text-cinnabar' : 'text-moss'}`}
                      />
                      <span className="text-[0.84375rem] font-medium text-ink">{d.type}</span>
                      <StatusTag status={d.status} />
                      <span className="text-[0.75rem] tabular-nums text-moss">+{d.points} 分</span>
                      <span className="ml-auto text-[0.71875rem] text-muted">
                        {d.userName} @{d.username}
                      </span>
                    </div>

                    {/* date / place 是学生自己填的，可能为空 —— 用「—」占位而不是留白 */}
                    <div className="mt-1.5 flex flex-wrap gap-x-3 text-[0.71875rem] text-muted">
                      <span className="tabular-nums">{d.date || '—'}</span>
                      <span>{d.place || '—'}</span>
                      <span className="tabular-nums text-pale">提交于 {stamp(d.createdAt)}</span>
                    </div>

                    {d.description && (
                      <p className="mt-2 rounded-lg bg-paper/70 px-3 py-2 text-[0.78125rem] leading-relaxed text-ink">
                        {d.description}
                      </p>
                    )}

                    {pending ? (
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn-primary"
                          disabled={!!busyId}
                          onClick={() => review(d, '已通过')}
                        >
                          <IconCheck className="h-4 w-4" />
                          {busyId === d.id ? '处理中…' : `通过 · 计 ${d.points} 分`}
                        </button>
                        <button
                          type="button"
                          className="btn-ghost"
                          disabled={!!busyId}
                          onClick={() => review(d, '未通过')}
                        >
                          <IconX className="h-4 w-4" />
                          不通过
                        </button>
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.6875rem] text-pale">
                        <IconClock className="h-3.5 w-3.5 shrink-0" />
                        {/* 种子里灌的那几条历史数据 reviewed_by 是 NULL —— 显示
                            「—（历史数据）」而不是空白，空白会让人以为界面坏了 */}
                        {d.reviewedAt
                          ? `${stamp(d.reviewedAt)} 由 ${d.reviewerName ?? '—（历史数据）'} 审核`
                          : '这条记录没有留下审核时间（历史数据）'}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
            <ListMore list={list} />
          </>
        )}
      </ListState>
    </div>
  )
}
