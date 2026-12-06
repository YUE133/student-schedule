import { create } from 'zustand'
import { dormApi, type ScheduleItem } from '@/api/dorm'
import type { Dorm } from '@/types'
import { guarded } from './guard'

/**
 * 寝室值日。
 *
 * 所有写操作成功后都用后端返回的**整个 Dorm** 覆盖本地 —— 和课程那边的
 * 「PATCH 返回整个 Course」是同一条约定：成员、排班、记录都在同一个对象里，
 * 局部改一个字段很容易和服务器上的真实状态漂移。
 */
interface DormState {
  dorm: Dorm | null
  loading: boolean

  load: () => Promise<void>
  clear: () => void

  create: (name: string) => Promise<boolean>
  join: (code: string) => Promise<boolean>
  leave: () => Promise<boolean>
  removeMember: (userId: number) => Promise<boolean>
  saveSchedule: (items: ScheduleItem[]) => Promise<boolean>
  checkin: (date: string, photos: string[]) => Promise<boolean>
  review: (body: {
    checkinId: string
    approved: boolean
    star?: number
    comment?: string
  }) => Promise<boolean>

  createSwap: (body: {
    toUserId: number
    kind: 'cover' | 'swap'
    fromDate: string
    toDate?: string
  }) => Promise<boolean>
  respondSwap: (swapId: string, accept: boolean) => Promise<boolean>
}

export const useDormStore = create<DormState>()((set, get) => ({
  dorm: null,
  loading: false,

  load: async () => {
    set({ loading: true })
    const d = await guarded(() => dormApi.me())
    if (d !== undefined) set({ dorm: d })
    set({ loading: false })
  },

  clear: () => set({ dorm: null, loading: false }),

  create: async (name) => {
    const d = await guarded(() => dormApi.create(name))
    if (!d) return false
    set({ dorm: d })
    return true
  },

  join: async (code) => {
    const d = await guarded(() => dormApi.join(code))
    if (!d) return false
    set({ dorm: d })
    return true
  },

  leave: async () => {
    const cur = get().dorm
    if (!cur) return false
    const r = await guarded(() => dormApi.leave(cur.id))
    if (!r) return false
    set({ dorm: null })
    return true
  },

  removeMember: async (userId) => {
    const cur = get().dorm
    if (!cur) return false
    const d = await guarded(() => dormApi.removeMember(cur.id, userId))
    if (!d) return false
    // 移除接口返回 { ok } 而不是整个 Dorm，这里重新拉一次
    const fresh = await guarded(() => dormApi.detail(cur.id))
    if (fresh) set({ dorm: fresh })
    return true
  },

  saveSchedule: async (items) => {
    const cur = get().dorm
    if (!cur) return false
    const d = await guarded(() => dormApi.schedule(cur.id, items))
    if (!d) return false
    set({ dorm: d })
    return true
  },

  checkin: async (date, photos) => {
    const cur = get().dorm
    if (!cur) return false
    const d = await guarded(() => dormApi.checkin(cur.id, date, photos))
    if (!d) return false
    set({ dorm: d })
    return true
  },

  review: async (body) => {
    const cur = get().dorm
    if (!cur) return false
    const d = await guarded(() => dormApi.review(cur.id, body))
    if (!d) return false
    set({ dorm: d })
    return true
  },

  createSwap: async (body) => {
    const cur = get().dorm
    if (!cur) return false
    const d = await guarded(() => dormApi.createSwap(cur.id, body))
    if (!d) return false
    set({ dorm: d })
    return true
  },

  respondSwap: async (swapId, accept) => {
    const cur = get().dorm
    if (!cur) return false
    const d = await guarded(() => dormApi.respondSwap(cur.id, swapId, accept))
    if (!d) return false
    set({ dorm: d })
    return true
  },
}))
