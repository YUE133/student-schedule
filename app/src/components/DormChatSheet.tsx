import { useEffect, useRef, useState } from 'react'
import Sheet from '@/components/Sheet'
import { dormApi } from '@/api/dorm'
import { useToastStore } from '@/store/useToastStore'
import { compress, readAsDataURL } from '@/utils/image'
import type { Dorm, DormMessage } from '@/types'

/**
 * 寝室群聊（P2）。
 *
 * 用轮询而不是 WebSocket：后端是原生 http 单进程，没有长连接基建；群聊量很小，
 * 5 秒拉一次增量足够，断线也不会留下「假在线」状态。拉取带 `after`（最后一条的
 * createdAt），只取增量，不会每次把 100 条全拉回来。
 *
 * 消息在**周报生成后由服务端清空**，所以这里不做本地持久化：关掉页面就等于
 * 「这次看到的」，和服务端口径一致。
 */
export default function DormChatSheet({
  dorm,
  myUserId,
  onClose,
}: {
  dorm: Dorm
  myUserId: number
  onClose: () => void
}) {
  const [messages, setMessages] = useState<DormMessage[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const listRef = useRef<HTMLDivElement>(null)
  const lastAt = useRef('')

  useEffect(() => {
    let alive = true
    const pull = async (initial: boolean) => {
      try {
        const r = await dormApi.listMessages(dorm.id, initial ? undefined : lastAt.current || undefined)
        if (!alive || !r.messages.length) return
        lastAt.current = r.messages[r.messages.length - 1].createdAt
        // ⚠️ 按 id 去重，不能只靠 createdAt 游标：MySQL DATETIME 是秒级精度，
        //    同一秒里的多条消息用 `created_at > lastAt` 过滤会漏（或被时区格式坑到
        //    把旧消息带回来），表现为「发一条消息后每隔几秒冒出一堆一模一样的」。
        //    游标只负责「尽量少拉」，去重负责「绝不重复」。
        setMessages((prev) => {
          if (initial) return r.messages
          const seen = new Set(prev.map((m) => m.id))
          const add = r.messages.filter((m) => !seen.has(m.id))
          return add.length ? [...prev, ...add] : prev
        })
      } catch {
        /* 轮询失败静默，下一次再试 */
      } finally {
        if (alive) setLoading(false)
      }
    }
    void pull(true)
    const t = window.setInterval(() => void pull(false), 5000)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [dorm.id])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages])

  const send = async (kind: 'text' | 'photo', body: string) => {
    setBusy(true)
    try {
      const r = await dormApi.sendMessage(dorm.id, kind, body)
      setMessages(r.messages)
      lastAt.current = r.messages[r.messages.length - 1]?.createdAt ?? ''
      setText('')
    } catch {
      useToastStore.getState().push('发送失败')
    } finally {
      setBusy(false)
    }
  }

  const sendPhoto = async (files: FileList | null) => {
    if (!files || !files[0]) return
    const f = files[0]
    const body = f.size > 2 * 1024 * 1024 ? await compress(f, 1600, 0.8) : await readAsDataURL(f)
    await send('photo', body)
  }

  return (
    <Sheet
      title="寝室群聊"
      subtitle={`${dorm.name} · 消息保留到本周日`}
      onClose={onClose}
      dismissible
      busy={busy}
    >
      <div ref={listRef} className="max-h-[45vh] space-y-2 overflow-y-auto pr-1">
        {loading ? (
          <p className="py-8 text-center text-[0.75rem] text-muted">加载中…</p>
        ) : messages.length === 0 ? (
          <p className="py-8 text-center text-[0.75rem] text-muted">还没有消息，说点什么吧</p>
        ) : (
          messages.map((m) => {
            const mine = m.userId === myUserId
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] rounded-xl px-3 py-2 ${mine ? 'bg-moss text-white' : 'bg-white/80 text-ink'}`}
                >
                  {!mine && <p className="mb-0.5 text-[0.625rem] opacity-70">{m.name}</p>}
                  {m.kind === 'photo' ? (
                    <img src={m.body} alt="" className="max-h-48 rounded-lg" />
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-[0.78125rem]">{m.body}</p>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>

      <div className="mt-3 flex items-center gap-2">
        <label className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-line/70 text-muted">
          +
          <input type="file" accept="image/*" className="hidden" onChange={(e) => void sendPhoto(e.target.files)} />
        </label>
        <input
          className="field flex-1"
          maxLength={500}
          placeholder="说点什么…"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button
          type="button"
          className="btn-primary shrink-0 px-4"
          disabled={busy || !text.trim()}
          onClick={() => void send('text', text.trim())}
        >
          发送
        </button>
      </div>
    </Sheet>
  )
}
