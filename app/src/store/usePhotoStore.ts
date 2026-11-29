import { create } from 'zustand'
import { photoApi } from '@/api'
import type { Photo } from '@/types'
import { guarded } from './guard'
import { useUserStore } from './useUserStore'

interface PhotoState {
  photos: Photo[]
  loading: boolean

  load: () => Promise<void>
  clear: () => void
  addPhoto: (p: Omit<Photo, 'id'>) => Promise<Photo | null>
  /** 返回是否真的删掉了（失败时页面不要跳走） */
  removePhoto: (id: string) => Promise<boolean>
}

export const usePhotoStore = create<PhotoState>()((set) => ({
  photos: [],
  loading: false,

  load: async () => {
    set({ loading: true })
    await guarded(async () => set({ photos: await photoApi.list() }))
    set({ loading: false })
  },

  clear: () => set({ photos: [], loading: false }),

  addPhoto: async (p) =>
    (await guarded(async () => {
      const created = await photoApi.create(p)
      set((s) => ({ photos: [created, ...s.photos] }))
      await useUserStore.getState().refresh()
      return created
    })) ?? null,

  removePhoto: async (id) =>
    (await guarded(async () => {
      await photoApi.remove(id)
      set((s) => ({ photos: s.photos.filter((p) => p.id !== id) }))
      return true
    })) ?? false,
}))
