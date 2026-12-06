import type { ReactNode } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { BRAND } from '@/brand'
import {
  IconChevronLeft,
  IconGrid,
  IconHeart,
  IconList,
  IconMail,
  IconShield,
  IconUser,
} from '@/components/Icons'
import MessageDialog, { useStartupMessage } from '@/components/MessageDialog'
import { clearAll } from '@/store/bootstrap'
import { useUserStore } from '@/store/useUserStore'
import { classLabelOf, classShortLabelOf } from '@/utils/classLabel'

/**
 * 后台外壳。
 *
 * ⚠️ 这是**另写**的，不是把 AppShell 参数化 —— 那边 SideNav 把 TABS、积分、
 *    levelOf(points) 全写死了，要复用就得同时改 SideNav / TabBar / AppShell
 *    三处，而它正被 11 个学生端页面用着。风险不对等。
 *
 * 以下 30 来行 class 与 AppShell 有意重复，不抽公共组件：两边会各自演化
 * （后台是桌面优先的工具，学生端是手机优先的应用），抽出来只会变成
 * 一堆 `variant === 'admin' ? ... : ...` 的三元。
 */

/**
 * 后台导航。
 *
 * ⚠️ `adminOnly` 那一栏**必须和后端的鉴权对齐**：这些页对应的接口都还是
 *    `auth.requireAdmin`（善举审核、内容管理、数据总览、班级管理），
 *    而班级管理员是 `requireRole(req, "admin", "classadmin")`。
 *    给班管显示一个他点进去就吃 403 的入口，比不显示更糟 —— 那是「这个后台坏了」。
 *
 *    班管看得见的是「管本班学生 + 发本班通知」对应的那两页，也就是他的全部权限。
 */
const ADMIN_TABS = [
  { to: '/admin/overview', label: '数据总览', Icon: IconGrid, adminOnly: true },
  { to: '/admin/users', label: '用户管理', Icon: IconUser },
  // 班级管理要放「用户管理」旁边：分班、任命班管、按班筛人是同一件事的不同步骤，
  // 隔着两个菜单项会让人来回找
  { to: '/admin/classes', label: '班级管理', Icon: IconShield, adminOnly: true },
  { to: '/admin/deeds', label: '善举审核', Icon: IconHeart, adminOnly: true },
  { to: '/admin/content', label: '内容管理', Icon: IconList, adminOnly: true },
  { to: '/admin/dorms', label: '寝室看板', Icon: IconGrid, adminOnly: true },
  // 「站内信」放最后 —— 前面几个是「看数据、管人、审内容」的日常巡检，
  // 这个是有事才去一次的（发通知）。运维后台的惯例是把低频动作放末尾
  { to: '/admin/messages', label: '站内信', Icon: IconMail },
]

/** 当前身份能看到的导航项。admin 全看；班管只看没标 adminOnly 的那几个 */
function tabsFor(role: string | undefined) {
  return ADMIN_TABS.filter((t) => !t.adminOnly || role === 'admin')
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-cinnabar text-[0.9375rem] font-bold text-white">
        {BRAND.glyph}
      </span>
      <div className="leading-tight">
        <div className="text-[0.84375rem] font-bold text-ink">管理后台</div>
        <div className="text-[0.65625rem] text-muted">{BRAND.name}</div>
      </div>
    </div>
  )
}

/** 桌面端左侧栏 */
function SideNav() {
  const name = useUserStore((s) => s.name)
  const username = useUserStore((s) => s.user?.username ?? '')
  const role = useUserStore((s) => s.user?.role)
  const profile = useUserStore((s) => s.profile)
  const logout = useUserStore((s) => s.logout)
  const isAdmin = role === 'admin'

  async function onLogout() {
    if (!window.confirm('退出管理后台？')) return
    await logout()
    clearAll()
  }

  return (
    <aside className="fixed inset-y-0 left-0 z-30 hidden w-[220px] flex-col border-r border-line/70 bg-white/50 px-4 py-6 backdrop-blur wide:flex">
      <div className="mb-8 px-2">
        <Brand />
      </div>

      <nav className="flex flex-col gap-1">
        {tabsFor(role).map(({ to, label, Icon }) => (
          <NavLink
            key={to}
            to={to}
            // 后台菜单也是平行目的地：切页面不往返回历史里堆条目。
            // 否则在「用户管理」按返回，会一路倒着逛回刚才点过的几个后台页面
            replace
            className={({ isActive }) =>
              [
                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-[0.84375rem] transition',
                isActive
                  ? 'bg-moss/10 font-medium text-moss'
                  : 'text-muted hover:bg-white/70 hover:text-ink',
              ].join(' ')
            }
          >
            <Icon className="h-[18px] w-[18px]" />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="mt-auto rounded-card border border-line/60 bg-white/60 px-3.5 py-3">
        <div className="truncate text-[0.8125rem] font-medium text-ink">{name}</div>
        <div className="mt-1 flex flex-wrap items-center gap-1">
          <span className="tag bg-cinnabar/10 text-cinnabar">
            {isAdmin ? '管理员' : '班级管理员'}
          </span>
          {/* 班管的班级标识。这是「分区标签」在后台这一侧的落点 ——
              他管的就这一个班，写在这儿比翻到用户管理页去选筛选项直观 */}
          {!isAdmin && profile.gradeNo != null && profile.classNo != null && (
            <span className="tag bg-moss/10 text-moss" title={classLabelOf(profile)}>
              {classShortLabelOf(profile)}
            </span>
          )}
        </div>
        {username && <div className="mt-1 truncate text-[0.65625rem] text-pale">@{username}</div>}
        <button
          type="button"
          onClick={onLogout}
          className="mt-2.5 w-full rounded-md border border-line/70 py-1.5 text-[0.71875rem] text-muted transition hover:border-cinnabar/35 hover:text-cinnabar"
        >
          退出登录
        </button>
        <Link
          to="/courses"
          className="mt-2 flex w-full items-center justify-center gap-1 rounded-md py-1 text-[0.6875rem] text-pale transition hover:text-moss"
        >
          <IconChevronLeft className="h-3 w-3" />
          返回学生端
        </Link>
      </div>
    </aside>
  )
}

/**
 * 窄屏顶部导航条。
 *
 * ⚠️ 刻意**不复用学生端的底部 TabBar** —— 后台是桌面优先的工具，宽度不够时
 *    顶部一条可横向滚动的分段导航比四格 Tab 更省布局代码，也不会和
 *    手机浏览器的底部手势区打架。
 */
function TopNav() {
  const name = useUserStore((s) => s.name)
  const role = useUserStore((s) => s.user?.role)
  const logout = useUserStore((s) => s.logout)

  async function onLogout() {
    if (!window.confirm('退出管理后台？')) return
    await logout()
    clearAll()
  }

  return (
    <div className="sticky top-0 z-30 border-b border-line/70 bg-paper/95 backdrop-blur wide:hidden">
      <div className="flex items-center justify-between px-4 py-2.5">
        <Brand />
        <div className="flex items-center gap-2">
          <span className="max-w-[90px] truncate text-[0.71875rem] text-muted">{name}</span>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-md border border-line/70 px-2 py-1 text-[0.6875rem] text-muted"
          >
            退出
          </button>
        </div>
      </div>
      <nav className="flex gap-1 overflow-x-auto px-3 pb-2">
        {tabsFor(role).map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            // 同侧栏：平行目的地，不压返回历史
            replace
            className={({ isActive }) =>
              [
                'shrink-0 rounded-lg px-3 py-1.5 text-[0.78125rem] transition',
                isActive ? 'bg-moss/10 font-medium text-moss' : 'text-muted',
              ].join(' ')
            }
          >
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}

export default function AdminShell({ children }: { children: ReactNode }) {
  /* 站内信弹窗。后台也要弹 —— 版本更新是广播给所有账号的，管理员在后台
     一样该看见；接线和学生端共用一份（见 MessageDialog.tsx 的 useStartupMessage） */
  const { popup, ack } = useStartupMessage()

  return (
    // ⚠️ min-h-app 而不是 min-h-screen —— 后者是 100vh，移动端会比可见区域高出一截。
    //    理由写在 styles/index.css 的 .min-h-app 注释里
    <div className="min-h-app">
      <SideNav />
      <main className="wide:pl-[220px]">
        <TopNav />
        {/* pb-12 而不是学生端的 pb-24：后台没有底部 TabBar 要躲 */}
        <div className="mx-auto w-full max-w-[1200px] px-4 pb-12 pt-5 wide:px-9 wide:pt-9">
          {children}
        </div>
      </main>
      {/* Sheet 自己 portal 到 body，放这儿只是图上好读 */}
      {popup && <MessageDialog message={popup} onClose={ack} />}
    </div>
  )
}
