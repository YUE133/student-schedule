import { useState } from 'react'
import EmptyState from '@/components/EmptyState'
import PageHeader from '@/components/PageHeader'
import { IconMail } from '@/components/Icons'
import { useMessageStore } from '@/store/useMessageStore'
import type { Message } from '@/types'

/**
 * 消息中心。
 *
 * 未读条数是**服务端**给的（`useMessageStore.unread`）；点开一条才标一条已读 ——
 * 刻意不做「进页面就全部标已读」：用户可能只想看新版本那条，群发的通知留着回头再看。
 * 想一次清完，右上角有「全部已读」。
 *
 * ⚠️ 这个页面**不在 PageHeader 上加 back**：它同时是底部 TabBar 的一个顶层页面
 *    （用户选了「两处都要」）。给一个顶层页配返回箭头，会让人以为它是某页的子页。
 *    从「我的」进来的用户，点底部 TabBar 的「我的」就回去了。
 */
export default function MessagesPage() {
  const items = useMessageStore((s) => s.items)
  const unread = useMessageStore((s) => s.unread)
  const markRead = useMessageStore((s) => s.markRead)
  const markAllRead = useMessageStore((s) => s.markAllRead)

  // 展开了哪几条。纯 UI 态，不落库 —— 重进页面全部收起，未读的那几条带红点
  const [open, setOpen] = useState<Set<number>>(new Set())

  function toggle(m: Message) {
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(m.id)) {
        next.delete(m.id)
      } else {
        next.add(m.id)
        void markRead(m.id) // 展开即已读
      }
      return next
    })
  }

  return (
    <div className="animate-rise">
      <PageHeader
        title="消息"
        subtitle={
          items.length ? `共 ${items.length} 条 · 未读 ${unread} 条` : '版本更新和通知都会出现在这里'
        }
        action={
          unread > 0 ? (
            <button type="button" className="btn-ghost" onClick={() => void markAllRead()}>
              全部已读
            </button>
          ) : undefined
        }
      />

      {items.length === 0 ? (
        <EmptyState title="还没有消息" desc="有新版本上线、或者老师发通知时，会出现在这里。" />
      ) : (
        <div className="flex flex-col gap-2.5">
          {items.map((m) => (
            <MessageCard key={m.id} m={m} expanded={open.has(m.id)} onToggle={() => toggle(m)} />
          ))}
        </div>
      )}

      <p className="mt-4 px-1 text-[0.71875rem] leading-relaxed text-pale">
        消息存在服务器上，换个设备登录也看得到；「仅本机」存储模式下同样能收到。
      </p>
    </div>
  )
}

function MessageCard({ m, expanded, onToggle }: { m: Message; expanded: boolean; onToggle: () => void }) {
  const isUnread = !m.readAt

  return (
    <article className="card overflow-hidden">
      {/* 整条标题行可点：点一下展开正文，同时标为已读 */}
      <button type="button" onClick={onToggle} className="flex w-full items-start gap-3 p-4 text-left">
        <span className="relative mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
          <IconMail className="h-[17px] w-[17px]" />
          {isUnread && (
            <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-cinnabar" />
          )}
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span
              className={`min-w-0 flex-1 truncate text-[0.84375rem] text-ink ${isUnread ? 'font-semibold' : ''}`}
            >
              {m.title}
            </span>
            {m.kind === 'update' && <span className="tag shrink-0 bg-moss/10 text-moss">版本更新</span>}
          </span>
          <span className="mt-1 block text-[0.71875rem] text-pale">{fmtAt(m.createdAt)}</span>
        </span>
      </button>

      {expanded && (
        <div className="border-t border-line/60 px-4 pb-4 pt-3">
          {/* 版本更新的正文是「更新说明」那几条，段间用空行隔开 —— pre-line 正好还原 */}
          <p className="whitespace-pre-line text-[0.78125rem] leading-relaxed text-muted">{m.body}</p>
        </div>
      )}
    </article>
  )
}

/** 'YYYY-MM-DD HH:mm'。消息不需要秒，也不需要「几分钟前」那种相对说法 */
function fmtAt(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
