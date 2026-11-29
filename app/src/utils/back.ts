/**
 * 「返回」的优先级栈 —— 给安卓实体返回键 / 手势返回用。
 *
 * 安卓的返回键在 Capacitor 里是一条全局事件（`@capacitor/app` 的 `backButton`），
 * 它**不属于任何 React 组件**。所以要有一个和组件树无关的地方记「此刻谁最该
 * 被返回键关掉」，否则就只能把「有没有弹层」一路透传到 App —— 十几个调用方，
 * 漏一个就是「返回键把整页退掉、弹层还留在屏幕上」。
 *
 * ## 规则
 *
 * 后进先出。最上面那个 handler 返回 `true` 表示「这一下被我吃掉了」，调用方
 * （App.tsx）就不再退页面；返回 `false` 或栈为空，才轮到路由历史。
 *
 * ⚠️ handler 必须是**同步**的，不能返回 Promise：返回键的事件回调没有地方等它，
 *    异步的话「先判断再退页」之间会插进一次路由跳转。
 * ⚠️ 只有「弹层」这类**覆盖在页面之上**的东西才该入栈。普通的组件不要凑热闹 ——
 *    一个常驻的 handler 会让返回键在整个应用里彻底失灵，而且极难查。
 */
import type { NavigateFunction } from 'react-router-dom'

type BackHandler = () => boolean

const stack: BackHandler[] = []

/**
 * 压入一个返回处理器，返回注销函数。
 *
 * 注销用 `lastIndexOf` 而不是 `indexOf`：同一个函数引用可能被压入两次
 * （StrictMode 的「挂载→卸载→再挂载」，或者两个一模一样的弹层），
 * 先摘掉的必须是本次压进去的那一个。
 */
export function pushBackHandler(fn: BackHandler): () => void {
  stack.push(fn)
  return () => {
    const i = stack.lastIndexOf(fn)
    if (i >= 0) stack.splice(i, 1)
  }
}

/** 让栈顶处理一次返回。返回 true = 已消费，不要再退页面。 */
export function runBack(): boolean {
  const fn = stack[stack.length - 1]
  return fn ? fn() : false
}

/**
 * 当前在应用内已经压了多少页。
 *
 * 判据是 React Router 写进 `history.state.idx` 的历史深度（v6 每次 push +1，
 * replace 不动）。不能用 `history.length`：它数的是整个 WebView 的历史，包含
 * 站外跳转和刷新留下的条目，会在首页误判成「还有上一页」。
 *
 * 取不到（用户直接打开的链接、浏览器把 state 清掉了）时一律当成 0。
 */
export function appHistoryDepth(): number {
  const idx = (window.history.state as { idx?: unknown } | null)?.idx
  return typeof idx === 'number' && idx > 0 ? idx : 0
}

/**
 * 「可返回楼层」。低于它的历史条目属于**上一个登录会话**，不能再退回去。
 *
 * 浏览器历史没法截断：退出登录时处于第 2 层，登录页就把第 2 层 replace 掉，
 * 但第 0、1 层还在。不设这道闸的话，在登录页按返回会退到退出前的页面，
 * 已登录状态甚至能一路把旧页面翻出来 —— 主流 App 在退出登录时都会清空返回栈。
 *
 * 做法是记住退出时的深度当「地板」，只有比它更深（本次登录后新压的页面）
 * 才允许返回。模块级变量即可：它跟着这次 JS 运行，刷新后自然归零。
 */
let floor = 0

/** 退出登录 / 会话过期时调用：把当前深度设为新的返回底线 */
export function resetBackStack(): void {
  floor = appHistoryDepth()
}

/** 是否还有**本次会话内**的上一页可以退 */
export function canGoBack(): boolean {
  return appHistoryDepth() > floor
}

/**
 * 「返回上一页」的统一入口 —— 页面左上角的返回箭头、各表单的「取消」都走这里。
 *
 * 规则和安卓的实体返回键、以及市面上绝大多数 App 一致：
 *
 *   1. **有应用内上一页就退回去**（`nav(-1)`），而不是跳到写死的父页面。
 *      用户从「我的」点进设置、又从消息里点进同一张设置页，按返回应该回到
 *      **他来时的那一页**，而不是永远回「我的」。
 *   2. 没有上一页（直接打开 / 刷新 / 深链进来）才用 `fallback` 兜底，
 *      并且用 `replace` —— 兜底页不该在历史里再压一层，否则按两次返回
 *      会在两个页面之间来回跳。
 *
 * ⚠️ **不要**在调用处直接写 `nav(路径)` 当返回用：那是 push，会在历史里
 *    留下「列表 → 详情 → 列表」这种环，实体返回键按一下又回到详情。
 * ⚠️ 删除类操作（课程、照片被删掉之后）也走这里：退回列表的同时把那张
 *    已经不存在的详情页从历史里摘出去。
 */
export function goBack(nav: NavigateFunction, fallback?: string): void {
  if (canGoBack()) {
    nav(-1)
    return
  }
  if (fallback) nav(fallback, { replace: true })
}
