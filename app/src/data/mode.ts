import { create } from 'zustand'

/**
 * 数据存储方式：云端（默认）还是只存本机。
 *
 * 这是**用户可见**的一个开关（设置页里那一行），不是构建期常量 ——
 * 同一个安装包，用户可以随时来回切。
 *
 * 语义（用户当面确认过的两条）：
 *   · 本地模式下**仍然要登录**，只是课程/照片/善举/积分全部只写本机，
 *     一个字节都不发服务器；
 *   · 从云端切过来的那一刻会当场问一句「要不要把服务器上的数据复制一份」。
 *
 * ⚠️ 模式只影响**数据接口**（api/index.ts 那一层分流），不影响登录
 *    （/api/auth/* 照走网络）—— 不然本地模式就成了「不用登录的离线模式」，
 *    而用户明确要的是「仍然登录、数据只在本机」。
 */

const KEY = 'qf-store-mode'

export type StoreMode = 'cloud' | 'local'

function readStored(): StoreMode {
  try {
    return localStorage.getItem(KEY) === 'local' ? 'local' : 'cloud'
  } catch {
    // 隐私模式下 localStorage 会抛。退回云端 —— 那是有服务器兜底的那一边
    return 'cloud'
  }
}

interface ModeState {
  mode: StoreMode
  setMode: (m: StoreMode) => void
}

/**
 * 用 store 而不是裸函数，是为了让设置页那一条能订阅到变化
 * （切换后提示条要立刻出现，不能等下次进页面）。
 */
export const useModeStore = create<ModeState>()((set) => ({
  mode: readStored(),

  setMode: (m) => {
    try {
      localStorage.setItem(KEY, m)
    } catch {
      // 存不下就只影响本次会话：刷新后退回云端，数据不会丢（本地那份还在 IndexedDB）
    }
    set({ mode: m })
  },
}))

/** 非组件环境（api 分流）里读当前模式 */
export function isLocal(): boolean {
  return useModeStore.getState().mode === 'local'
}
