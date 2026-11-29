import { create } from 'zustand'
import { classApi, type ClassInfo } from '@/api'
import { ApiError } from '@/api/http'
import { isLocal } from '@/data/mode'

/**
 * 班级清单（只读），登录页与「我的 → 个人资料」共用。
 *
 * ⚠️ 做成 store 而不是各页面各拉一次：班级是**几十行、全校一样**的静态数据，
 *    两处各发一个请求没有意义。`load()` 是幂等的 —— 已经拿到就不再发。
 *
 * ⚠️ 这份数据**在登录之前**就要用（注册页要给人列班级），所以它走的接口
 *    故意不鉴权（见后端 api/classes.cjs 的文件头）。
 *
 * ⚠️ **仅本机模式拿不到**：`classApi.list` 永远走网络（本机库里没有班级表，
 *    班级是全校共享的、不该按设备各存一份）。所以 isLocal 时直接进 error，
 *    让调用方退化成「先跳过，之后再补」——而不是挂着一个转不出来的圈。
 */

interface ClassState {
  items: ClassInfo[]
  /** 去重后的学院名，有序。目录学院在前、历史值在后 */
  colleges: string[]
  /**
   * 后端给的 (学院, 专业) 对（目录 + 历史值）。
   *
   * ⚠️ 下拉选项本身用静态目录 `data/catalog.ts` —— 断网 / 仅本机模式下
   *    也要能选学院和专业。这里保存后端的版本，是为了把历史值也补进选项。
   */
  majors: { college: string; name: string }[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** 拿失败的原因，给调用方显示。仅本机模式下是固定那句「本机模式没有班级列表」 */
  error: string
  load: () => Promise<void>
}

export const useClassStore = create<ClassState>()((set, get) => ({
  items: [],
  colleges: [],
  majors: [],
  status: 'idle',
  error: '',

  load: async () => {
    const { status } = get()
    // 正在拿 / 已经拿到 —— 都不重发。失败过的**要能重试**，所以 error 不在拦截之列
    if (status === 'loading' || status === 'ready') return

    if (isLocal()) {
      set({ status: 'error', error: '开了「仅本机存储」时拿不到班级列表，可以先跳过，之后再补。' })
      return
    }

    set({ status: 'loading', error: '' })
    try {
      const r = await classApi.list()
      set({
        items: r.items,
        colleges: r.colleges,
        majors: Array.isArray(r.majors) ? r.majors : [],
        status: 'ready',
        error: '',
      })
    } catch (e) {
      set({
        status: 'error',
        error: e instanceof ApiError ? e.message : '班级列表没拿到，可以先跳过，之后再补。',
      })
    }
  },
}))
