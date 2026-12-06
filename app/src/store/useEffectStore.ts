import { create } from 'zustand'

/**
 * 交互效果开关（OriginOS 7「光影美学」）。
 *
 * 目前只有一个开关：**点触光效** —— 按下按钮时从手指位置扩散一圈光晕。
 * 这是 OriginOS 7 官方发布会重点讲的效果（"点按和划动都有自然的光影回应"），
 * 但每个人口味不同，所以放进设置里可关。默认开启。
 *
 * 存 localStorage：纯本机偏好，不需要同步服务器。
 */
const KEY = 'qf-tap-effect'

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}

interface EffectState {
  /** 点触光效：按下按钮时扩散光晕 */
  tapEffect: boolean
  setTapEffect: (v: boolean) => void
}

export const useEffectStore = create<EffectState>()((set) => ({
  tapEffect: read(),
  setTapEffect: (v) => {
    try {
      localStorage.setItem(KEY, v ? '1' : '0')
    } catch {
      /* 存不了就只在本次生效 */
    }
    set({ tapEffect: v })
  },
}))
