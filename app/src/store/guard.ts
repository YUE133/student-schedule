import { ApiError } from '@/api/http'
import { useToastStore } from './useToastStore'

/**
 * 包住一个「要写服务器」的动作。
 *
 * 失败时不把异常抛给页面 —— 页面里那几十个按钮都写成同步 onClick，
 * 逐个改成 async + catch 只会把噪声铺到 UI 代码里。这里统一：
 *   · 普通失败 → 弹一条提示条，返回 undefined
 *   · 401     → 不弹（http.ts 已经清 token 并退回登录页，弹了是重复）
 *   · 主动取消 → 不弹
 */
export async function guarded<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ApiError) {
      if (e.status !== 401) useToastStore.getState().push(e.message)
    } else {
      useToastStore.getState().push('操作没成功，请稍后重试')
      console.error(e)
    }
    return undefined
  }
}
