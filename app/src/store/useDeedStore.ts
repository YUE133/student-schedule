import { create } from 'zustand'
import { deedApi } from '@/api'
import type { Deed } from '@/types'
import { guarded } from './guard'

interface DeedState {
  deeds: Deed[]
  loading: boolean

  load: () => Promise<void>
  clear: () => void
  /** 提交善举：进待审核，此时不计积分。审核在管理后台完成 */
  submitDeed: (d: Omit<Deed, 'id' | 'points' | 'status'>) => Promise<Deed | null>
}

export const useDeedStore = create<DeedState>()((set) => ({
  deeds: [],
  loading: false,

  load: async () => {
    set({ loading: true })
    await guarded(async () => set({ deeds: await deedApi.list() }))
    set({ loading: false })
  },

  clear: () => set({ deeds: [], loading: false }),

  submitDeed: async (d) =>
    (await guarded(async () => {
      const created = await deedApi.create(d)
      set((s) => ({ deeds: [created, ...s.deeds] }))
      return created
    })) ?? null,
}))
