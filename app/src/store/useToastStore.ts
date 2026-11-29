import { create } from 'zustand'

/**
 * 极简提示条。
 *
 * 接后端之后每个写操作都可能失败（断网、会话过期、服务重启），
 * 但页面里没有统一的报错位置。与其在十几个 onClick 里各写一遍 catch，
 * 不如让 store 把失败信息丢进这里，由 AppShell 统一渲染。
 */
export interface Toast {
  id: number
  text: string
  /**
   * `ok` / `err` 是写操作的结果；`info` 是中性提示（如「再按一次退出应用」）。
   * 三者的区别只落在 ToastHost 的配色和图标上。
   */
  kind: 'ok' | 'err' | 'info'
}

interface ToastState {
  items: Toast[]
  push: (text: string, kind?: Toast['kind']) => void
  drop: (id: number) => void
}

let seq = 0

export const useToastStore = create<ToastState>()((set) => ({
  items: [],

  push: (text, kind = 'err') => {
    const id = (seq += 1)
    set((s) => ({ items: [...s.items, { id, text, kind }] }))
    window.setTimeout(
      () => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
      4200,
    )
  },

  drop: (id) => set((s) => ({ items: s.items.filter((t) => t.id !== id) })),
}))
