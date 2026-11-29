import { create } from 'zustand'
import { routeApi, type CheckinResult } from '@/api'
import type { Route } from '@/types'
import { guarded } from './guard'
import { useUserStore } from './useUserStore'

interface RouteState {
  routes: Route[]
  loading: boolean

  load: () => Promise<void>
  clear: () => void
  /** 打卡。答对才有效，返回服务端的判定（含本次得了多少分、是否走完整条路线） */
  checkIn: (
    routeId: string,
    checkpointId: string,
    answerIndex: number,
  ) => Promise<CheckinResult | null>
}

export const useRouteStore = create<RouteState>()((set, get) => ({
  routes: [],
  loading: false,

  load: async () => {
    set({ loading: true })
    await guarded(async () => set({ routes: await routeApi.list() }))
    set({ loading: false })
  },

  clear: () => set({ routes: [], loading: false }),

  checkIn: async (routeId, checkpointId, answerIndex) =>
    (await guarded(async () => {
      const cp = get()
        .routes.find((r) => r.id === routeId)
        ?.checkpoints.find((c) => c.id === checkpointId)
      // 已经打过卡就不再请求，也避免页面上出现「又打了一次」的错觉
      if (!cp || cp.checkedIn) return null

      const result = await routeApi.checkIn(routeId, checkpointId, answerIndex)
      if (!result.correct) return result

      // 打卡分 / 答对分 / 整条路线奖励都由服务端结算，这里把路线和积分拉回来
      const [routes] = await Promise.all([
        routeApi.list(),
        useUserStore.getState().refresh(),
      ])
      set({ routes })
      return result
    })) ?? null,
}))
