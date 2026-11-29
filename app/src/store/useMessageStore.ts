/**
 * 站内信。
 *
 * ⚠️ `load()` **自己吞掉错误**，绝不外抛 —— 它要进 bootstrap.ts 的 loadAll()
 *    那个 Promise.all，抛了会让 enterApp 卡在 <Booting>（status 永远到不了 'ready'）。
 *    拉不到消息顶多是没有红点，不该让整个 App 起不来。
 *
 * ⚠️ 也**刻意不调 guarded()**：那个会弹提示条，而启动时网络抖一下就弹一条
 *    「连不上服务器」太吵；真连不上，课程/路线那几个接口已经会弹了。
 *
 * ⚠️ 不用 persist 中间件（全仓没人用）。消息本来就在服务器上，重开 App 重新拉。
 */
import { create } from 'zustand'
import { messageApi } from '@/api'
import { clearKeepAliveMessageNotification } from '@/native/keepAlive'
import type { Message } from '@/types'

interface MessageState {
  items: Message[]
  /** 未读条数。**直接采用服务端给的数**，不是 items 里现数的（列表可能被截断） */
  unread: number

  load: () => Promise<void>
  markRead: (id: number) => Promise<void>
  markAllRead: () => Promise<void>
  clear: () => void
}

export const useMessageStore = create<MessageState>()((set, get) => ({
  items: [],
  unread: 0,

  load: async () => {
    try {
      const r = await messageApi.list()
      set({ items: r.items, unread: r.unread })
      // 已经没有未读：通知栏里那条（如果有）也该走了
      if (!r.unread) clearKeepAliveMessageNotification()
    } catch {
      set({ items: [], unread: 0 })
    }
  },

  /**
   * 标记一条已读：先改本地（红点立刻消失），再发请求，失败整体回滚。
   *
   * 不用 guarded() —— 需要它的返回值来判断成败（它失败时返回 undefined），
   * 而这里要的是「错了就把状态倒回去」。
   */
  markRead: async (id) => {
    const prev = get().items
    const target = prev.find((m) => m.id === id)
    if (!target || target.readAt) return // 没有这条 / 本来就已读：不发请求，也不动状态

    const unread = prev.filter((m) => !m.readAt && m.id !== id).length
    set({
      items: prev.map((m) => (m.id === id ? { ...m, readAt: new Date().toISOString() } : m)),
      unread,
    })
    // 还有没读的就留着通知（那是汇总，撤了剩下的就不会再提醒了）
    if (!unread) clearKeepAliveMessageNotification()
    try {
      await messageApi.markRead(id)
    } catch {
      set({ items: prev, unread: prev.filter((m) => !m.readAt).length })
    }
  },

  markAllRead: async () => {
    const prev = get().items
    if (!get().unread) return

    const now = new Date().toISOString()
    set({ items: prev.map((m) => (m.readAt ? m : { ...m, readAt: now })), unread: 0 })
    clearKeepAliveMessageNotification()
    try {
      await messageApi.markAllRead()
    } catch {
      set({ items: prev, unread: prev.filter((m) => !m.readAt).length })
    }
  },

  clear: () => set({ items: [], unread: 0 }),
}))
