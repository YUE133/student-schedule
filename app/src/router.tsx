import { useEffect, useLayoutEffect, type ReactNode } from 'react'
import {
  createHashRouter,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
  useNavigationType,
} from 'react-router-dom'
import AppShell from '@/components/AppShell'
import AdminShell from '@/components/admin/AdminShell'
import Booting from '@/components/Booting'
import EmptyState from '@/components/EmptyState'
import { useUserStore } from '@/store/useUserStore'

/**
 * 登录闸门。
 *
 * `loading` 期间不放行 —— 刷新页面时先恢复会话、拉完数据再渲染，
 * 这样页面一出现就是有内容的，不会先闪一下空列表。
 */
function RequireAuth({ children }: { children: ReactNode }) {
  const status = useUserStore((s) => s.status)
  const role = useUserStore((s) => s.user?.role)

  if (status === 'guest') return <Navigate to="/login" replace />
  if (status === 'loading') return <Booting label="正在同步数据…" />
  // 管理员 / 班级管理员送去看后台。他们那张课表是空的，
  // 落在学生端只会让人以为数据丢了
  if (role === 'admin' || role === 'classadmin') return <Navigate to="/admin" replace />
  return <>{children}</>
}

/**
 * 后台闸门。**放两种人进来**：管理员，以及班级管理员。
 *
 * ⚠️ 三条判定的**顺序不能换**：loading 期间 user 还是 null，
 *    先判 role 会把一个真管理员直接弹到 /courses。
 *
 * ⚠️ 这只是「别让人误入」，**不是安全边界**。真正的拦截在后端 ——
 *    管理员的接口是 auth.requireAdmin()，班管的接口是 scopeOf()（它同时把
 *    「能碰哪些行」写死在自己的班上，见 api/admin.cjs 文件头）。
 *    绕过这里只要一行 curl。所以前端这里少写一道也不会出安全事，
 *    但也**绝不能**因为「前端拦过了」就不写后端那道。
 *
 * ⚠️ 学生访问 /admin 会拿到后端 403，不是 401 —— 401 会让 http.ts 清 token
 *    并把人踢下线，而学生只是误点了一下，没做错什么（见后端 auth.cjs 的注释）。
 */
function RequireStaff({ children }: { children: ReactNode }) {
  const status = useUserStore((s) => s.status)
  const role = useUserStore((s) => s.user?.role)

  if (status === 'guest') return <Navigate to="/login" replace />
  if (status === 'loading') return <Booting label="正在同步数据…" />
  if (role !== 'admin' && role !== 'classadmin') return <Navigate to="/courses" replace />
  return <>{children}</>
}

/**
 * 后台首页按身份分流。
 *
 * ⚠️ 班管不能落 `/admin/overview`：那一页的接口（/api/admin/stats）是
 *    admin-only，他进去只会看到一片 403。用户管理才是他的地盘。
 */
function AdminIndex() {
  const role = useUserStore((s) => s.user?.role)
  return <Navigate to={role === 'admin' ? '/admin/overview' : '/admin/users'} replace />
}

/*
 * 滚动位置的记忆表：`location.key` → 离开这一页时滚到了哪。
 *
 * 用 key 而不是 pathname：同一个路径可以在历史里出现多次（比如返回后再点进来），
 * 每次进来时希望停的位置可能不同；key 是 React Router 给**每一条历史记录**发的
 * 唯一编号，正好一一对应。
 */
const scrollMemory = new Map<string, number>()

/** 当前页的 key 和最后一次滚动位置。滚动监听随时把它俩更新成最新的 */
let liveKey: string | null = null
let liveY = 0

let restoreRaf = 0

/** 取消「返回后恢复滚动」的重试循环（用户已经自己动手滚了、或者换了页） */
function stopRestore(): void {
  if (restoreRaf) window.cancelAnimationFrame(restoreRaf)
  restoreRaf = 0
  window.removeEventListener('wheel', stopRestore)
  window.removeEventListener('touchstart', stopRestore)
  window.removeEventListener('keydown', stopRestore)
}

/**
 * 返回到上一页时把滚动位置放回去。
 *
 * 不能只 `scrollTo` 一次：列表页的内容常常是异步来的（接口、懒加载的图片），
 * 刚挂载时页面还不够高，浏览器会把滚动量**夹到当前最大高度**，等数据回来之后
 * 就停在半截。所以这里连着试若干帧，直到真的到位。用户一动手（滚轮 / 触摸 / 按键）
 * 立刻放手，不能和用户抢滚动条。
 */
function restoreScroll(y: number): void {
  stopRestore()
  // 先同步放一次：页面刚挂载时高度往往还够，这一下就能到位，不会先闪一帧顶部
  window.scrollTo(0, y)
  if (y <= 0) return

  let frames = 0
  const tick = () => {
    restoreRaf = 0
    window.scrollTo(0, y)
    // 最多追 60 帧（约 1 秒）：数据还没回来就先停在能到的位置，下次回来再恢复
    if (++frames >= 60 || Math.abs(window.scrollY - y) <= 1) {
      stopRestore()
      return
    }
    restoreRaf = window.requestAnimationFrame(tick)
  }
  restoreRaf = window.requestAnimationFrame(tick)

  window.addEventListener('wheel', stopRestore, { passive: true })
  window.addEventListener('touchstart', stopRestore, { passive: true })
  window.addEventListener('keydown', stopRestore)
}

/**
 * 换页时的滚动位置 —— 按市面主流 App 的三条规则：
 *
 *   1. **进入新页面**（点链接 / 点按钮 / 切 Tab）→ 回到顶部。滚动容器就是
 *      window（AppShell 只是一个 min-h-screen 的 div，没有内层 overflow-y-auto），
 *      React Router 从不主动复位；不复位的话「在影集列表往下翻 → 点进照片详情」
 *      会直接停在详情页中间。
 *   2. **返回上一页** → 恢复到离开时的位置。列表页翻到第 20 张照片、点进去、
 *      再返回，应该还在第 20 张，而不是被扔回顶部重新找。
 *   3. 刷新页面 → 从顶部开始。浏览器的自动恢复会按历史记录把滚动量还原回来，
 *      和我们的规则 1 抢，所以统一关掉（`scrollRestoration = 'manual'`）。
 */
function ScrollToTop() {
  const location = useLocation()
  const navigationType = useNavigationType()

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual'
  }, [])

  // 随时记住当前页滚到了哪。用模块级变量而不是 state：滚动事件每帧都会来，
  // 进 state 会让整棵树重渲染；这里只需要「离开时能读到最新值」
  useEffect(() => {
    const onScroll = () => {
      if (liveKey === location.key) liveY = window.scrollY
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [location.key])

  // 用 layoutEffect 而不是 effect：在浏览器绘制之前就处理好，否则会先闪一下
  // 旧页面的位置或页面顶部，再跳过去。
  useLayoutEffect(() => {
    const key = location.key

    // 先把**上一条历史记录**最后停在哪存下来，再决定这一页怎么滚
    if (liveKey && liveKey !== key) scrollMemory.set(liveKey, liveY)
    liveKey = key

    // POP = 浏览器的前进 / 后退（安卓实体返回键走的也是这条）
    if (navigationType === 'POP') {
      const y = scrollMemory.get(key) ?? 0
      liveY = y
      restoreScroll(y)
      return
    }

    // PUSH / REPLACE = 主动进入一个新页面（含切 Tab）。Tab 用的是 replace，
    // 所以切 Tab 也落在这条：一律回顶部，而不是带着上一个 Tab 的滚动量进来
    stopRestore()
    window.scrollTo(0, 0)
    liveY = 0
  }, [location.key, navigationType])

  return <Outlet />
}

function Layout() {
  return (
    <RequireAuth>
      <AppShell>
        <Outlet />
      </AppShell>
    </RequireAuth>
  )
}

/**
 * 后台布局。
 *
 * ⚠️ 用的是**另写**的 AdminShell，不是 AppShell —— AppShell 的 SideNav 把 TABS、
 *    积分、levelOf(points) 全写死了，要参数化得同时动 SideNav / TabBar / AppShell
 *    三处，而它正被 11 个跑得好好的学生端页面用着。风险不对等。
 */
function AdminLayout() {
  return (
    <RequireStaff>
      <AdminShell>
        <Outlet />
      </AdminShell>
    </RequireStaff>
  )
}

function NotFound() {
  const nav = useNavigate()
  return (
    <EmptyState
      title="这个页面不存在"
      desc="链接可能已经失效，回到课表继续。"
      action={
        <button
          type="button"
          className="btn-primary"
          // replace：这个 404 页是走错链接留下的，不该再留在历史里 ——
          // 否则在课表页按返回又回到「页面不存在」
          onClick={() => nav('/courses', { replace: true })}
        >
          回到课表
        </button>
      }
    />
  )
}

/**
 * 用 hash 路由：打包后丢到任意静态目录都能打开，
 * 不依赖服务端做 history fallback —— 演示现场少一个出错的可能。
 *
 * 页面组件全部走动态 import，按路由分包；导航时旧页面保留到新页面就绪，
 * 不会出现白屏。
 *
 * 最外面那层是**不带路径**的，只为了挂 ScrollToTop，不参与路径匹配 ——
 * 这样 /login 和登录后的页面都归它管，不用在两个地方各写一遍。
 */
export const router = createHashRouter([
  {
    element: <ScrollToTop />,
    children: [
      {
        path: '/login',
        lazy: async () => ({ Component: (await import('@/pages/LoginPage')).default }),
      },
      {
        // 管理后台。与 `/` 平级（不是 `/` 的子路由），这样它不会继承 RequireAuth
        // 那条「管理员弹回 /admin」的规则 —— 否则 /admin 自己会被弹给自己，死循环。
        //
        // ⚠️ `/` 底下有个 `{ path: '*', element: <NotFound /> }`，理论上会把
        //    /admin/xxx 吃掉。React Router v6 按路径**评分**排序，静态段得分高于
        //    `*`，所以静态的 /admin/overview 会赢 —— 但这是「点一下就知道」的事，
        //    部署后**必须手点一遍四个路由**，别靠推理。
        path: '/admin',
        element: <AdminLayout />,
        children: [
          { index: true, element: <AdminIndex /> },
          {
            path: 'overview',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminOverviewPage')).default }),
          },
          {
            path: 'users',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminUsersPage')).default }),
          },
          {
            path: 'classes',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminClassesPage')).default }),
          },
          {
            path: 'deeds',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminDeedsPage')).default }),
          },
          {
            path: 'content',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminContentPage')).default }),
          },
          {
            path: 'messages',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminMessagesPage')).default }),
          },
          {
            path: 'dorms',
            lazy: async () => ({ Component: (await import('@/pages/admin/AdminDormsPage')).default }),
          },
        ],
      },
      {
        path: '/',
        element: <Layout />,
        children: [
          { index: true, element: <Navigate to="/courses" replace /> },

          {
            path: 'courses',
            lazy: async () => ({ Component: (await import('@/pages/CoursesPage')).default }),
          },
          {
            path: 'courses/import',
            lazy: async () => ({ Component: (await import('@/pages/ImportPage')).default }),
          },
          {
            // ⚠️ 必须排在 `courses/:id` **前面**：React Router 虽按静态段评分排序，
            //    但两条都命中时静态的会赢 —— 顺序写反了在这个版本里也不会出错，
            //    可真要换成别的版本就成了「新增课程」打开一门 id 叫 new 的课
            path: 'courses/new',
            lazy: async () => ({ Component: (await import('@/pages/CourseNewPage')).default }),
          },
          {
            // 编辑课程。同一个坑：排 `courses/:id` 前面。它比 `:id` 多一段，
            // 评分本来就更高 —— 两道保险都上
            path: 'courses/:id/edit',
            lazy: async () => ({ Component: (await import('@/pages/CourseEditPage')).default }),
          },
          {
            path: 'courses/:id',
            lazy: async () => ({ Component: (await import('@/pages/CourseDetailPage')).default }),
          },

          {
            path: 'dorm',
            lazy: async () => ({ Component: (await import('@/pages/DormPage')).default }),
          },

          {
            path: 'routes',
            lazy: async () => ({ Component: (await import('@/pages/RoutesPage')).default }),
          },
          {
            path: 'routes/:id',
            lazy: async () => ({ Component: (await import('@/pages/RouteDetailPage')).default }),
          },
          {
            path: 'routes/:id/playback',
            lazy: async () => ({ Component: (await import('@/pages/PlaybackPage')).default }),
          },

          {
            path: 'photos',
            lazy: async () => ({ Component: (await import('@/pages/PhotosPage')).default }),
          },
          {
            path: 'photos/:id',
            lazy: async () => ({ Component: (await import('@/pages/PhotoDetailPage')).default }),
          },

          {
            path: 'deeds',
            lazy: async () => ({ Component: (await import('@/pages/DeedsPage')).default }),
          },
          {
            path: 'deeds/new',
            lazy: async () => ({ Component: (await import('@/pages/DeedNewPage')).default }),
          },

          {
            // 消息中心。两个入口：底部 TabBar 的「消息」格，以及「我的」页里那行入口
            path: 'messages',
            lazy: async () => ({ Component: (await import('@/pages/MessagesPage')).default }),
          },

          {
            path: 'profile',
            lazy: async () => ({ Component: (await import('@/pages/ProfilePage')).default }),
          },
          {
            // 设置。入口是原生壳「我的」页右上角的齿轮，但路由不设闸门 ——
            // 网页版手输 hash 进来看到的是一张能用的设置页，没必要拦。
            path: 'settings',
            lazy: async () => ({ Component: (await import('@/pages/SettingsPage')).default }),
          },
          {
            // 检查更新。整页而不是设置页里的一张卡 —— OriginOS 那张更新页就是
            // 大图标 + 版本 + 更新日志 + 一个大按钮的整页形态，塞进卡片太高了。
            // 页不在原生壳里时自己会显示一句说明，所以这里同样不设闸门。
            path: 'settings/update',
            lazy: async () => ({ Component: (await import('@/pages/UpdatePage')).default }),
          },
          {
            // 「下载客户端」。底部 Tab 里那一项只在网页版渲染（TABS 的 webOnly），
            // 但路由本身不设闸门 —— 原生壳里手输 hash 进来无非是看到一张
            // 「下载自己」的页，不值得为它再挂一道 RequireWeb。
            path: 'download',
            lazy: async () => ({ Component: (await import('@/pages/DownloadPage')).default }),
          },

          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
])
