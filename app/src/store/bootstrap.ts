/**
 * 启动编排。
 *
 * 单独放一个模块，是为了让依赖保持单向：useUserStore → api，
 * 而「登录成功后要顺手加载另外四个模块」这种跨 store 的事放在这里做。
 */
import { getToken, setUnauthorizedHandler } from '@/api/http'
import {
  clearKeepAliveMessageNotification,
  syncKeepAliveSession,
} from '@/native/keepAlive'
import { resetBackStack } from '@/utils/back'
import { useCourseStore } from './useCourseStore'
import { useDeedStore } from './useDeedStore'
import { useMessageStore } from './useMessageStore'
import { usePhotoStore } from './usePhotoStore'
import { useReminderStore } from './useReminderStore'
import { useRouteStore } from './useRouteStore'
import { useToastStore } from './useToastStore'
import { useUserStore } from './useUserStore'

/** 拉齐除「我的」之外的数据（「我的」在恢复会话时已经拿过了） */
export async function loadAll(): Promise<void> {
  await Promise.all([
    useCourseStore.getState().load(),
    useRouteStore.getState().load(),
    usePhotoStore.getState().load(),
    useDeedStore.getState().load(),
    // 站内信：拉不到只是没有红点，它的 load() 自己吞错误（见 useMessageStore）
    useMessageStore.getState().load(),
  ])
}

/** 清空所有本地数据（退出登录、会话失效时用），不动服务器 */
export function clearAll(): void {
  useCourseStore.getState().clear()
  useRouteStore.getState().clear()
  usePhotoStore.getState().clear()
  useDeedStore.getState().clear()
  useMessageStore.getState().clear()
  // 课表都没了，还留着一堆闹钟会按旧课表响。原生那边是异步的，不等它。
  void useReminderStore.getState().cancelAll()
  // 退出登录：常驻服务手里的 token 也要作废，否则它还会拉上一个账号的消息
  syncKeepAliveSession('')
  clearKeepAliveMessageNotification()
}

/**
 * 进应用：四个模块的数据都到位了才把 status 置为 ready。
 * 这样路由那边放行时，页面一出现就是有数据的，不会先闪一下空列表。
 *
 * `justRegistered` —— 刚注册完账号。**只有这一种情况才顺手讨一次通知权限**
 * （用户原话：「注册账号后自动索要一次」）。登录和恢复会话都不弹系统框，
 * 之后用户想用提醒，到设置页把开关打开时会再要一次。
 */
export async function enterApp(justRegistered = false): Promise<void> {
  await loadAll()

  /*
   * 课程提醒在这里起步：课表刚拉到，`sync()` 把「从现在起 14 天」的提醒整体重排
   * 一遍。这就是「每次打开 App 往后顺延」的那个挂点 —— 之前排的窗口末尾会自动接上。
   * 不 await：原生那边是异步的，不该卡住整个启动流程。
   */
  void useReminderStore.getState().sync()
  if (justRegistered) void useReminderStore.getState().askPermissionOnce()

  /*
   * 常驻服务要拿到 token 才能替我们在后台拉站内信。放在这里而不是 login()：
   * 登录、注册、刷新页面恢复会话，三条路最后都走 enterApp，而且此时 token
   * 一定已经在 localStorage 里了。（网页版这个函数内部会直接跳过。）
   */
  syncKeepAliveSession(getToken())

  useUserStore.setState({ status: 'ready' })
}

/** 启动：有 token 就恢复会话，恢复成功再加载数据 */
export async function startUp(): Promise<void> {
  if (await useUserStore.getState().bootstrap()) await enterApp()
}

/**
 * 会话失效的统一出口 —— http.ts 拿到 401 时调这里。
 * 注册写在这个模块而不是 useUserStore 里，同样是上面说的单向依赖。
 */
setUnauthorizedHandler(() => {
  clearAll()
  useUserStore.setState({ status: 'guest', user: null, name: '', points: 0, pointLog: [] })
  // 和主动退出登录一样清空返回栈：会话过期后按返回，不该还能翻出刚才那些页面
  resetBackStack()
  useToastStore.getState().push('登录已过期，请重新登录')
})
