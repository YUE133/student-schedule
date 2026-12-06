/**
 * 寝室值日接口（P1）。
 *
 * 与课程/善举不同，**值日永远走云端**：数据属于整个寝室，不是某个人本机的一份。
 * 所以这里不接「仅本机」分流 —— 本机模式下调用会直接得到后端 401/网络错误，
 * 由页面提示「值日需要切换到云端模式」。
 */
import { request } from './http'
import type { Dorm } from '@/types'

export interface ScheduleItem {
  weekday: number
  userId: number
}

export const dormApi = {
  /** 我的寝室；没加入返回 null */
  me: () => request<Dorm | null>('/api/dorm/me'),

  create: (name: string) =>
    request<Dorm>('/api/dorm', { method: 'POST', body: { name } }),

  join: (code: string) =>
    request<Dorm>('/api/dorm/join', { method: 'POST', body: { code } }),

  detail: (id: string) => request<Dorm>(`/api/dorm/${id}`),

  leave: (id: string) =>
    request<{ ok: boolean; dissolved?: boolean }>(`/api/dorm/${id}/leave`, { method: 'POST' }),

  removeMember: (id: string, userId: number) =>
    request<{ ok: boolean }>(`/api/dorm/${id}/members/remove`, {
      method: 'POST',
      body: { userId },
    }),

  /** 整批替换排班 */
  schedule: (id: string, items: ScheduleItem[]) =>
    request<Dorm>(`/api/dorm/${id}/schedule`, { method: 'PATCH', body: { items } }),

  /** 签到：photos 是 base64 dataURL，1~3 张 */
  checkin: (id: string, date: string, photos: string[]) =>
    request<Dorm>(`/api/dorm/${id}/checkin`, { method: 'POST', body: { date, photos } }),

  review: (
    id: string,
    body: { checkinId: string; approved: boolean; star?: number; comment?: string },
  ) => request<Dorm>(`/api/dorm/${id}/review`, { method: 'POST', body }),

  /** 照片单独取，避免列表带大字段 */
  photos: (id: string, checkinId: string) =>
    request<{ photos: string[] }>(`/api/dorm/${id}/checkins/${checkinId}/photos`),
}
