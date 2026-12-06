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
const KEY_LEVEL = 'qf-motion-level'

export type MotionLevel = 'soft' | 'normal' | 'strong'

/** 三档动效强度。系数同时作用于光晕大小和拖拽拉伸幅度 */
export const MOTION_LEVELS: { value: MotionLevel; label: string; desc: string }[] = [
  { value: 'soft', label: '柔和', desc: '幅度小，更克制' },
  { value: 'normal', label: '自然', desc: '默认' },
  { value: 'strong', label: '明显', desc: '拉伸和光晕更大' },
]

function read(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}

function readLevel(): MotionLevel {
  try {
    const v = localStorage.getItem(KEY_LEVEL)
    return v === 'soft' || v === 'strong' ? v : 'normal'
  } catch {
    return 'normal'
  }
}

interface EffectState {
  /** 点触光效 / 拖拽形变的总开关 */
  tapEffect: boolean
  setTapEffect: (v: boolean) => void
  /** 动效强度：柔和 / 自然 / 明显 */
  motionLevel: MotionLevel
  setMotionLevel: (v: MotionLevel) => void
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
  motionLevel: readLevel(),
  setMotionLevel: (v) => {
    try {
      localStorage.setItem(KEY_LEVEL, v)
    } catch {
      /* 同上 */
    }
    set({ motionLevel: v })
  },
}))
