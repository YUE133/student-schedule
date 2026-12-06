import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import BackgroundPicker from '@/components/BackgroundPicker'
import PageHeader from '@/components/PageHeader'
import DeleteAccountSheet from '@/components/DeleteAccountSheet'
import EditProfileSheet from '@/components/EditProfileSheet'
import KeepAliveCard from '@/components/KeepAliveCard'
import ReminderHelpSheet from '@/components/ReminderHelpSheet'
import ResetCoursesSheet from '@/components/ResetCoursesSheet'
import StoreModeSheet from '@/components/StoreModeSheet'
import StyleSwitcher from '@/components/StyleSwitcher'
import Switch from '@/components/Switch'
import TypeSettings from '@/components/TypeSettings'
import {
  IconBell,
  IconChevronRight,
  IconEdit,
  IconRefresh,
  IconShield,
  IconTrash,
} from '@/components/Icons'
import { useModeStore } from '@/data/mode'
import { clearAll } from '@/store/bootstrap'
import { useCourseStore } from '@/store/useCourseStore'
import { useDeedStore } from '@/store/useDeedStore'
import { MOTION_LEVELS, useEffectStore } from '@/store/useEffectStore'
import { usePhotoStore } from '@/store/usePhotoStore'
import { LEAD_OPTIONS, useReminderStore } from '@/store/useReminderStore'
import { useRouteStore } from '@/store/useRouteStore'
import { useUpdateStore } from '@/store/useUpdateStore'
import { useUserStore } from '@/store/useUserStore'
import { useToastStore } from '@/store/useToastStore'
import { fmtReminderTime } from '@/utils/reminders'

/**
 * 设置。
 *
 * ⚠️ **只有原生壳进得来**（`ProfilePage` 页头那个齿轮）。网页版的「我的」保持原样：
 *    退出登录和注销本来就在页面上摆着，再套一层设置页只是多一次点击。
 *
 * 这里是「不该摆在个人页第二屏」的东西的收容所。目前五块：账号、应用、课程提醒、
 * 后台常驻、危险操作。
 */
export default function SettingsPage() {
  const nav = useNavigate()

  const username = useUserStore((s) => s.user?.username ?? '')
  const profile = useUserStore((s) => s.profile)
  const points = useUserStore((s) => s.points)
  const logout = useUserStore((s) => s.logout)
  const isDemo = useUserStore((s) => s.isDemo)
  const push = useToastStore((s) => s.push)

  const appVersion = useUpdateStore((s) => s.installed?.versionName ?? '')
  const loadInstalled = useUpdateStore((s) => s.loadInstalled)

  const tapEffect = useEffectStore((s) => s.tapEffect)
  const setTapEffect = useEffectStore((s) => s.setTapEffect)
  const motionLevel = useEffectStore((s) => s.motionLevel)
  const setMotionLevel = useEffectStore((s) => s.setMotionLevel)

  const remindOn = useReminderStore((s) => s.on)
  const remindLead = useReminderStore((s) => s.lead)
  const remindNext = useReminderStore((s) => s.next)
  const permission = useReminderStore((s) => s.permission)
  const setRemindOn = useReminderStore((s) => s.setOn)
  const setRemindLead = useReminderStore((s) => s.setLead)
  const refreshPermission = useReminderStore((s) => s.refreshPermission)
  const openNotificationSettings = useReminderStore((s) => s.openNotificationSettings)

  // 只读本机版本，不联网 —— 这一行要显示「当前版本 x.y」，进设置页就得有
  useEffect(() => {
    void loadInstalled()
  }, [loadInstalled])

  // 通知权限可能被用户在系统设置里改过（也可能刚在系统页里放行后返回），进页面复查一次
  useEffect(() => {
    void refreshPermission()
  }, [refreshPermission])

  const courses = useCourseStore((s) => s.courses)
  const routes = useRouteStore((s) => s.routes)
  const photos = usePhotoStore((s) => s.photos)
  const deeds = useDeedStore((s) => s.deeds)

  const [delOpen, setDelOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [modeOpen, setModeOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const mode = useModeStore((s) => s.mode)

  const checkins = routes.reduce((n, r) => n + r.checkpoints.filter((c) => c.checkedIn).length, 0)

  return (
    <div className="animate-rise">
      <PageHeader title="设置" back="/profile" />

      <section className="card p-4">
        <h3 className="text-[0.8125rem] font-medium text-ink">账号</h3>
        <dl className="mt-3 flex flex-col gap-2 text-[0.78125rem]">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">登录名</dt>
            <dd className="truncate text-ink">{username || '—'}</dd>
          </div>
          {/* 学号 / 班级 / 学院 / 专业。和网页版的「我的」是同一份数据、同一个弹层 */}
          <div className="flex items-center justify-between gap-4">
            <dt className="shrink-0 text-muted">学号</dt>
            <dd className={`truncate ${profile.studentNo ? 'text-ink' : 'text-pale'}`}>
              {profile.studentNo || '未填写'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="shrink-0 text-muted">班级</dt>
            <dd className={`truncate ${profile.gradeNo != null ? 'text-ink' : 'text-pale'}`}>
              {profile.gradeNo != null && profile.classNo != null
                ? `${profile.gradeNo} 级 ${profile.classNo} 班`
                : '未填写'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="shrink-0 text-muted">学院</dt>
            <dd className={`truncate ${profile.college ? 'text-ink' : 'text-pale'}`}>
              {profile.college || '未填写'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="shrink-0 text-muted">专业</dt>
            <dd className={`truncate ${profile.major ? 'text-ink' : 'text-pale'}`}>
              {profile.major || '未填写'}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">当前积分</dt>
            <dd className="tabular-nums text-ink">{points} 分</dd>
          </div>
        </dl>
        <button type="button" className="btn-ghost mt-3 w-full" onClick={() => setEditOpen(true)}>
          <IconEdit className="h-4 w-4" />
          编辑个人资料
        </button>
        <button
          type="button"
          className="btn-ghost mt-2 w-full text-cinnabar"
          onClick={async () => {
            if (!window.confirm('退出登录？退出后要重新登录才能看数据。')) return
            await logout()
            clearAll()
          }}
        >
          退出登录
        </button>
      </section>

      {/* 应用。检查更新那一行点进去是整页的 UpdatePage（仿 OriginOS 的形态） */}
      <section className="card mt-3 overflow-hidden">
        <button
          type="button"
          onClick={() => nav('/settings/update')}
          className="flex w-full items-center gap-3 border-b border-line/60 px-4 py-3 text-left transition hover:bg-paper/60"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
            <IconRefresh className="h-[18px] w-[18px]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[0.8125rem] text-ink">检查更新</span>
            <span className="mt-0.5 block text-[0.71875rem] text-muted">
              {appVersion ? `当前版本 ${appVersion}` : '看看有没有新版本'}
            </span>
          </span>
          <IconChevronRight className="h-4 w-4 shrink-0 text-pale" />
        </button>

        <button
          type="button"
          onClick={() => setModeOpen(true)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-paper/60"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
            <IconShield className="h-[18px] w-[18px]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[0.8125rem] text-ink">数据存储方式</span>
            <span className="mt-0.5 block text-[0.71875rem] text-muted">
              {mode === 'local' ? '仅本机 · 不上传服务器' : '云端 · 换设备登录也能看到'}
            </span>
          </span>
          <IconChevronRight className="h-4 w-4 shrink-0 text-pale" />
        </button>

        {/*
          ⚠️ 这条提示条是**常驻**的（用户明确要求「切换后下面弹出提示信息」）。
             做成一次性 toast 的话，用户过两天回来就忘了自己开着本地存储，
             然后惊讶于「换手机怎么什么都没有了」。放在这一行正下方，
             进设置页就能看见。
        */}
        {mode === 'local' && (
          <div className="border-t border-line/60 bg-moss/[.05] px-4 py-3">
            <p className="text-[0.71875rem] leading-relaxed text-muted">
              <span className="font-medium text-ink">本地存储已开启：</span>
              课程、善举、照片只保存在这台设备上，不会上传服务器。卸载应用或清除本机数据都会丢失，
              换设备登录也看不到。好人好事在本机提交后直接计入积分 ——
              本机没有管理员审核这一环。
            </p>
          </div>
        )}
      </section>

      {modeOpen && <StoreModeSheet onClose={() => setModeOpen(false)} />}

      {editOpen && <EditProfileSheet onClose={() => setEditOpen(false)} />}

      {/*
        界面风格（经典 / 清新）。和网页版「我的」页那一块是**同一个组件**
        （components/StyleSwitcher.tsx），两处引一份 —— 否则加一档就得改两处。
        切换时有粒子过场，所以它自己管 busy，不跟下面的文字档共用交互。
      */}
      <StyleSwitcher />

      {/*
        文字档。和「我的」页那一块用的是**同一个组件**（components/TypeSettings.tsx）。
        改进建议一.1 / 一.2 / 一.3 是给 App 提的，所以在设置页也留一个入口 ——
        用户从「我的」翻到这里、或者从这儿翻回去，都能改。

        ⚠️ 「我的」（ProfilePage）在原生壳和网页版是**同一页**（AppShell 的 TABS 里
           `/profile` 两边都有），它上面本来就挂着这三档。这里再挂一份是有意的冗余：
           设置页是齿轮进去的独立一页，用户找「文字大小」时未必会想到去「我的」翻。
      */}
      <TypeSettings />

      {/*
        背景壁纸。同上，组件共用（components/BackgroundPicker.tsx），含上传、
        预设、浓度滑块和题材建议。两个入口指向同一份状态，改哪边都立刻生效。

        ⚠️ 「外观质感」（玻璃的写实 / 自然 / 柔和三档）不重复放在这里 ——
           它在「我的」页（ProfilePage）上，而那一页原生壳同样能进（见上），
           App 用户够得着，不必再放第三份。
      */}
      <BackgroundPicker />

      {/* 交互效果：OriginOS 7「光影美学」的点触光效，可自由开关 */}
      <section className="card mt-3 p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-[1rem]">
            ✨
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[0.8125rem] text-ink">交互动效</span>
            <span className="mt-0.5 block text-[0.71875rem] text-muted">
              {tapEffect ? '按下有光晕，拖动按钮会沿拖动方向拉伸' : '已关闭，按下只有缩放反馈'}
            </span>
          </span>
          <Switch checked={tapEffect} onChange={setTapEffect} label="交互动效" />
        </div>

        <div
          className={`mt-3.5 border-t border-line/60 pt-3 ${
            tapEffect ? '' : 'pointer-events-none opacity-40'
          }`}
        >
          <p className="label">动效强度</p>
          <div className="flex flex-wrap gap-2">
            {MOTION_LEVELS.map((m) => (
              <button
                key={m.value}
                type="button"
                onClick={() => setMotionLevel(m.value)}
                className={`rounded-full border px-3 py-1.5 text-[0.75rem] transition ${
                  motionLevel === m.value
                    ? 'border-moss bg-moss text-white'
                    : 'border-line/70 text-muted'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[0.6875rem] leading-relaxed text-pale">
            影响按下光晕的大小，以及按住按钮拖动时的拉伸幅度。
          </p>
        </div>
      </section>

      {/*
        课程提醒。开关和提前量都在这张卡里**直接可控**，不再套一层子页面 ——
        设置项就两个，点进去再点出来只是白折腾。（对比：检查更新是整页，
        因为那边有版本、体积、更新日志、进度条，内容撑得起一页。）
      */}
      <section className="card mt-3 p-4">
        <div className="flex items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
            <IconBell className="h-[18px] w-[18px]" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[0.8125rem] text-ink">课程提醒</span>
            <span className="mt-0.5 block text-[0.71875rem] text-muted">
              {remindOn ? '每节课开始前提醒你' : '已关闭，不会响'}
            </span>
          </span>
          <Switch checked={remindOn} onChange={setRemindOn} label="课程提醒" />
        </div>

        <div className={`mt-3.5 border-t border-line/60 pt-3 ${remindOn ? '' : 'opacity-40'}`}>
          <p className="label">提前多久</p>
          <div className="flex flex-wrap gap-2">
            {LEAD_OPTIONS.map((m) => (
              <button
                key={m}
                type="button"
                disabled={!remindOn}
                onClick={() => setRemindLead(m)}
                className={`rounded-lg border px-3 py-1.5 text-[0.78125rem] transition ${
                  remindLead === m
                    ? 'border-moss/40 bg-moss/10 font-medium text-moss'
                    : 'border-line/70 bg-white/60 text-muted hover:border-line'
                }`}
              >
                {m} 分钟
              </button>
            ))}
          </div>
        </div>

        {/*
          这一行同时是功能的自我证明 —— 用户能看见「下一次到底什么时候响」，
          不用等到第二天早上才发现没排上。
        */}
        {remindOn && (
          <p className="mt-3 border-t border-line/60 pt-3 text-[0.71875rem] text-muted">
            {remindNext ? (
              <>
                下一次提醒：<span className="text-ink">{fmtReminderTime(remindNext.at)}</span> ·{' '}
                {remindNext.courseTitle}
              </>
            ) : (
              '最近 14 天里没有可提醒的课'
            )}
          </p>
        )}

        {remindOn && permission === 'denied' && (
          <div className="mt-3 flex items-start gap-2.5 rounded-lg border border-cinnabar/25 bg-cinnabar/[.04] px-3 py-2.5">
            <p className="min-w-0 flex-1 text-[0.71875rem] leading-relaxed text-muted">
              <span className="font-medium text-ink">通知权限没有打开</span>
              ，提醒不会弹出来。
            </p>
            <button
              type="button"
              className="shrink-0 text-[0.71875rem] font-medium text-moss"
              onClick={() => void openNotificationSettings()}
            >
              去开启
            </button>
          </div>
        )}

        {/*
          ⚠️ 这一行**不是可选的**。vivo / OriginOS 的「自启动」「后台耗电管理」管控
          会在我们代码全对的情况下把闹钟清掉，用户需要一个自己能走过去的地方。
          点开是那个五步引导（ReminderHelpSheet）—— 不是直接跳系统页：跳过去之后
          「该点哪一项」才是真正难的地方，光把他丢到设置页等于没帮上忙。
        */}
        <button
          type="button"
          onClick={() => setHelpOpen(true)}
          className="mt-3 flex w-full items-center justify-between gap-3 border-t border-line/60 pt-3 text-left"
        >
          <span className="text-[0.71875rem] text-muted">提醒不响？检查自启动和后台耗电管理</span>
          <IconChevronRight className="h-4 w-4 shrink-0 text-pale" />
        </button>
      </section>

      {/*
        后台常驻。只在安卓客户端里出现（组件自己判 keepAliveAvailable()）。
        和上面那张课程提醒卡是上下级关系，但**不自动跟随**它的开关：
        用户可能想一直开着常驻、只是暂时关掉提醒，反过来的情况也存在。
      */}
      <KeepAliveCard />

      {/* 危险操作 —— 放整页最底部，符合惯例。
          两块各自带自己的说明：混在一段文案底下会让人以为「重置课表」也是把账号删了 */}
      <section className="mt-3 flex flex-col gap-3 rounded-card border border-dashed border-cinnabar/30 bg-cinnabar/[.03] p-4">
        <div className="flex flex-col gap-2">
          <p className="text-[0.71875rem] leading-relaxed text-muted">
            重置课表会把课程、打卡和课表导入记录一起清空，已经拿到的积分保留，不能恢复。
          </p>
          <button
            type="button"
            className="btn-ghost self-start text-cinnabar"
            onClick={() => setResetOpen(true)}
          >
            <IconRefresh className="h-4 w-4" />
            重置课表
          </button>
        </div>

        <div className="flex flex-col gap-2 border-t border-line/60 pt-3">
          <p className="text-[0.71875rem] leading-relaxed text-muted">
            注销后账号和里面的全部数据会从服务器永久删除，无法恢复。
          </p>
          <button
            type="button"
            className="btn-ghost self-start text-cinnabar"
            onClick={() => {
              // 演示账号受保护。前端先拦一道，免得让人输完密码才吃到后端的 403；
              // 后端那一层照样在，这只是不让用户白跑一趟。
              if (isDemo) {
                push('演示账号不开放注销')
                return
              }
              setDelOpen(true)
            }}
          >
            <IconTrash className="h-4 w-4" />
            注销账号
          </button>
        </div>
      </section>

      {/*
        ⚠️ 课程数用 courses.length（全部），**不是**排掉专业课的那个数 ——
           删除清单上少算课程，用户会以为数据没删干净。ProfilePage 里那张
           「廉洁课程」统计卡才用排掉专业课的口径，两处不是一回事。
      */}
      {resetOpen && <ResetCoursesSheet onClose={() => setResetOpen(false)} />}

      {delOpen && (
        <DeleteAccountSheet
          onClose={() => setDelOpen(false)}
          summary={{
            courses: courses.length,
            checkins,
            photos: photos.length,
            deeds: deeds.length,
            points,
          }}
        />
      )}

      {helpOpen && <ReminderHelpSheet onClose={() => setHelpOpen(false)} />}
    </div>
  )
}
