import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import AgentBindCard from '@/components/AgentBindCard'
import BackgroundPicker from '@/components/BackgroundPicker'
import PageHeader from '@/components/PageHeader'
import StyleSwitcher from '@/components/StyleSwitcher'
import TypeSettings, { TIER_BTN, TIER_OFF, TIER_ON } from '@/components/TypeSettings'
import ProgressRing from '@/components/ProgressRing'
import {
  IconChevronRight,
  IconEdit,
  IconMail,
  IconMedal,
  IconRefresh,
  IconSettings,
  IconTrash,
} from '@/components/Icons'
import DeleteAccountSheet from '@/components/DeleteAccountSheet'
import EditProfileSheet from '@/components/EditProfileSheet'
import ResetCoursesSheet from '@/components/ResetCoursesSheet'
import { useModeStore } from '@/data/mode'
import { useCourseStore } from '@/store/useCourseStore'
import { useDeedStore } from '@/store/useDeedStore'
import { useMessageStore } from '@/store/useMessageStore'
import { usePhotoStore } from '@/store/usePhotoStore'
import { useRouteStore } from '@/store/useRouteStore'
import { useUserStore } from '@/store/useUserStore'
import { useToastStore } from '@/store/useToastStore'
import { GLASS_TIERS, useGlassStore } from '@/store/useGlassStore'
import { useStyleStore } from '@/store/useStyleStore'
import { clearAll, loadAll } from '@/store/bootstrap'
import { classLabelOf, classShortLabelOf } from '@/utils/classLabel'
import { LEVELS, POINT_RULES, levelOf, toNextLevel } from '@/utils/points'
import { fmtDateTime } from '@/utils/date'

export default function ProfilePage() {
  const nav = useNavigate()
  const name = useUserStore((s) => s.name)
  const username = useUserStore((s) => s.user?.username ?? '')
  const points = useUserStore((s) => s.points)
  const pointLog = useUserStore((s) => s.pointLog)
  const profile = useUserStore((s) => s.profile)
  const resetDemo = useUserStore((s) => s.resetDemo)
  const logout = useUserStore((s) => s.logout)
  const isDemo = useUserStore((s) => s.isDemo)
  const push = useToastStore((s) => s.push)
  const courses = useCourseStore((s) => s.courses)
  const routes = useRouteStore((s) => s.routes)
  const photos = usePhotoStore((s) => s.photos)
  const deeds = useDeedStore((s) => s.deeds)
  const tier = useGlassStore((s) => s.tier)
  const unread = useMessageStore((s) => s.unread)
  const setTier = useGlassStore((s) => s.setTier)
  const mode = useModeStore((s) => s.mode)
  /*
   * 清新版下面那张「外观质感」整块不显示：它是给液态玻璃调档的，
   * 而清新版根本没有玻璃 —— 留着只会让用户以为「调了没反应」。
   */
  const uiStyle = useStyleStore((s) => s.style)

  // 文字档（字号 / 字重 / 文字颜色）的读写都在 <TypeSettings /> 里面，这一页不碰

  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState(false)
  const [delOpen, setDelOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)

  const level = levelOf(points)
  const next = toNextLevel(points)
  const checkins = routes.reduce((n, r) => n + r.checkpoints.filter((c) => c.checkedIn).length, 0)
  const lianCourses = courses.filter((c) => c.category !== '专业课')

  /*
   * 原生壳与网页版在这一页分成了两套：
   *   网页版 —— 保持原样。退出登录、注销就在页面上（底部 Tab / 侧栏的「我的」进来）
   *   原生壳 —— 右上角一个齿轮进「设置」，那两件事都收进设置页（pages/SettingsPage）
   *             （下载入口也一并撤了：都在 App 里了，再放个「下载 App」的按钮很怪）
   */
  const isNative = Capacitor.isNativePlatform()

  const stats: [string, number, string][] = [
    ['廉洁课程', lianCourses.length, '门'],
    ['路线打卡', checkins, '次'],
    ['现场照片', photos.length, '张'],
    ['好人好事', deeds.length, '条'],
  ]

  const logs = showAll ? pointLog : pointLog.slice(0, 8)

  // [标签, 值, 是不是「还没填」]。没填的走浅色 —— 但它**不隐藏**：
  // 「这里能填什么」本身就是提示，藏起来人永远不知道有这一项。
  const profileRows: [string, string, boolean][] = [
    ['姓名', name, false],
    ['学号', profile.studentNo || '未填写', !profile.studentNo],
    [
      '班级',
      profile.gradeNo != null && profile.classNo != null
        ? `${profile.gradeNo} 级 ${profile.classNo} 班`
        : '未填写',
      profile.gradeNo == null || profile.classNo == null,
    ],
    ['学院', profile.college || '未填写', !profile.college],
    ['专业', profile.major || '未填写', !profile.major],
  ]

  // 班级或学号缺一个就提示一句。学校要按班发通知，这两样是分班管理的落点
  const profileIncomplete = !profile.classId || !profile.studentNo

  return (
    <div className="animate-rise">
      <PageHeader
        title="我的"
        subtitle="学 · 行 · 记 · 悟"
        action={
          isNative ? (
            <button
              type="button"
              onClick={() => nav('/settings')}
              aria-label="设置"
              className="-mr-1 flex h-9 w-9 items-center justify-center rounded-full text-muted transition hover:bg-white/80 hover:text-ink"
            >
              <IconSettings className="h-[19px] w-[19px]" />
            </button>
          ) : undefined
        }
      />

      {/* 寝室值日入口。和消息中心一样做成一张卡：值日是新模块，放这里比挤进
          底部 Tab 更合适（底部已经 6 格了）。 */}
      <button
        type="button"
        onClick={() => nav('/dorm')}
        className="card mb-3 flex w-full items-center gap-3 p-4 text-left transition hover:bg-white/70"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
          🧹
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.8125rem] text-ink">寝室值日</span>
          <span className="mt-0.5 block text-[0.71875rem] text-muted">和室友一起排班、签到、审核</span>
        </span>
        <span className="shrink-0 text-[1rem] text-pale">→</span>
      </button>

      {/* 消息中心入口。与底部 TabBar 上那个「消息」格并存（用户要的两个入口）——
          这里的优势是**能直接看到未读条数**，而 TabBar 那一格只有一个小红点。 */}
      <button
        type="button"
        onClick={() => nav('/messages')}
        className="card mb-3 flex w-full items-center gap-3 p-4 text-left transition hover:bg-white/70"
      >
        <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
          <IconMail className="h-[18px] w-[18px]" />
          {unread > 0 && (
            <span className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-cinnabar" />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.8125rem] text-ink">消息中心</span>
          <span className="mt-0.5 block text-[0.71875rem] text-muted">
            {unread > 0 ? `${unread} 条未读` : '版本更新和通知'}
          </span>
        </span>
        {unread > 0 && <span className="tag shrink-0 bg-cinnabar/10 text-cinnabar">{unread}</span>}
        <IconChevronRight className="h-[18px] w-[18px] shrink-0 text-pale" />
      </button>

      {/* 积分卡 */}
      <section className="card p-4 wide:p-5">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-moss text-[1.25rem] font-bold text-white">
            {name.slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[1rem] font-bold text-ink">{name}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              <p className="inline-flex items-center gap-1.5 text-[0.75rem] text-moss">
                <IconMedal className="h-4 w-4" />
                {level}
              </p>
              {/* 班级标识（分区标签的学生端那一半）。没分班的人这里什么都不显示 ——
                  挂一个「未分班」的灰标签等于把「你缺了点什么」摆在最显眼的地方，
                  而没分班是常态（学校还没建完班）。要不要补，去下面的个人资料看。 */}
              {profile.gradeNo != null && profile.classNo != null && (
                <span className="tag bg-moss/10 text-moss" title={classLabelOf(profile)}>
                  {classShortLabelOf(profile)}
                </span>
              )}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[1.5rem] font-bold leading-none tabular-nums text-ink">{points}</div>
            <div className="mt-1 text-[0.6875rem] text-muted">当前积分</div>
          </div>
        </div>

        {next && (
          <div className="mt-4 border-t border-line/60 pt-3.5">
            <div className="flex items-center gap-2.5">
              <ProgressRing
                value={next.progress}
                size={54}
                stroke={6}
                center={`${Math.round(next.progress * 100)}%`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[0.78125rem] text-ink">
                  再得 <span className="font-medium text-moss">{next.need}</span> 分升级为
                  「{next.next}」
                </p>
                <div className="mt-2 flex gap-1">
                  {LEVELS.map((l) => (
                    <span
                      key={l.name}
                      className={`h-1 flex-1 rounded-full ${
                        points >= l.min ? 'bg-moss' : 'bg-faint'
                      }`}
                    />
                  ))}
                </div>
                <div className="mt-1.5 flex justify-between text-[0.625rem] text-pale">
                  {LEVELS.map((l) => (
                    <span key={l.name}>{l.name}</span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 数据概览 */}
      <section className="mt-3 grid grid-cols-2 gap-2.5 wide:grid-cols-4">
        {stats.map(([label, value, unit]) => (
          <div key={label} className="card px-3.5 py-3">
            <div className="text-[0.71875rem] text-muted">{label}</div>
            <div className="mt-1.5 flex items-baseline gap-1">
              <span className="text-[1.25rem] font-bold leading-none tabular-nums text-ink">
                {value}
              </span>
              <span className="text-[0.6875rem] text-muted">{unit}</span>
            </div>
          </div>
        ))}
      </section>

      {/* 积分明细 */}
      <section className="card mt-3 overflow-hidden">
        <div className="flex items-center justify-between border-b border-line/60 px-4 py-3">
          <h3 className="text-[0.8125rem] font-medium text-ink">积分明细</h3>
          <span className="text-[0.6875rem] text-pale">共 {pointLog.length} 条</span>
        </div>

        {pointLog.length === 0 ? (
          <p className="px-4 py-8 text-center text-[0.78125rem] text-muted">
            还没有积分记录，去完成一门课程或走一条路线吧
          </p>
        ) : (
          <ul>
            {logs.map((l, i) => (
              <li
                key={`${l.at}-${i}`}
                className={`flex items-center gap-3 px-4 py-2.5 ${i % 2 === 1 ? 'bg-paper/50' : ''}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[0.78125rem] text-ink">{l.source}</p>
                  <p className="mt-0.5 text-[0.65625rem] text-muted">{fmtDateTime(l.at)}</p>
                </div>
                <span className="shrink-0 text-[0.8125rem] font-medium tabular-nums text-moss">
                  +{l.value}
                </span>
              </li>
            ))}
          </ul>
        )}

        {pointLog.length > 8 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="w-full border-t border-line/60 py-2.5 text-[0.75rem] text-muted transition hover:bg-white/60 hover:text-ink"
          >
            {showAll ? '收起' : `查看全部 ${pointLog.length} 条`}
          </button>
        )}
      </section>

      {/* 积分规则 */}
      <section className="card mt-3 p-4">
        <h3 className="text-[0.8125rem] font-medium text-ink">积分规则</h3>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 wide:grid-cols-4">
          {Object.entries(POINT_RULES).map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-2">
              <dt className="truncate text-[0.71875rem] text-muted">{v.label}</dt>
              <dd className="shrink-0 text-[0.75rem] font-medium tabular-nums text-moss">
                +{v.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* 班级 AI 管家 —— 在本站直接输管家账号密码换码，不再跳转（见 AgentBindCard 文件头） */}
      <AgentBindCard />

      {/* 界面风格 —— 经典 / 清新两套，切换时有粒子过场 */}
      <StyleSwitcher />

      {/*
        外观质感 —— 液态玻璃的三档（参照 vivo OriginOS 7 的写实 / 自然 / 柔和）。
        ⚠️ 只在**经典版**显示：清新版没有玻璃，调了也看不出任何区别。
      */}
      {uiStyle === 'classic' && (
        <section className="card mt-3 p-4">
          <h3 className="text-[0.8125rem] font-medium text-ink">外观质感</h3>
          <div className="mt-3 flex gap-1.5">
            {GLASS_TIERS.map((t) => {
              const on = tier === t.value
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTier(t.value)}
                  aria-pressed={on}
                  className={`${TIER_BTN} ${on ? TIER_ON : TIER_OFF}`}
                >
                  {t.label}
                </button>
              )
            })}
          </div>
          <p className="mt-2 text-[0.71875rem] leading-relaxed text-muted">
            {GLASS_TIERS.find((t) => t.value === tier)?.desc}
            {' · '}
            模糊与高光由这台设备实时运算，点一下立刻生效，下次打开还停在这一档。
          </p>
        </section>
      )}

      {/*
        文字 —— 字号 / 字重 / 文字颜色（改进建议一.1 / 一.2 / 一.3）。
        正文在 components/TypeSettings.tsx，安卓壳的设置页引的是同一个组件。
      */}
      <TypeSettings />

      {/* 背景壁纸 —— 自带一层「自动保底 + 浓度滑块」，见 utils/background.ts */}
      <BackgroundPicker />

      {/* 个人资料 —— 学号 / 班级 / 学院 / 专业。
          这是「分区标签」的学生端那一半：学生自己看得见属于哪个班、哪个学院，
          管理后台按班级分组的另一半才有对应的东西。 */}
      <section className="card mt-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-[0.8125rem] font-medium text-ink">个人资料</h3>
          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="flex shrink-0 items-center gap-1 text-[0.75rem] text-moss transition hover:text-moss/80"
          >
            <IconEdit className="h-3.5 w-3.5" />
            编辑
          </button>
        </div>

        <dl className="mt-3 flex flex-col gap-2 text-[0.78125rem]">
          {profileRows.map(([label, value, empty]) => (
            <div key={label} className="flex items-center justify-between gap-4">
              <dt className="shrink-0 text-muted">{label}</dt>
              <dd className={`truncate ${empty ? 'text-pale' : 'text-ink'}`}>{value}</dd>
            </div>
          ))}
        </dl>

        {profileIncomplete && (
          <p className="mt-2.5 border-t border-line/60 pt-2.5 text-[0.6875rem] leading-relaxed text-pale">
            补上班级和学号，班主任发本班通知的时候就能准确送到你这里。
          </p>
        )}
      </section>

      {/* 账号 */}
      <section className="card mt-3 p-4">
        <h3 className="text-[0.8125rem] font-medium text-ink">账号</h3>
        <dl className="mt-3 flex flex-col gap-2 text-[0.78125rem]">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">登录名</dt>
            <dd className="truncate text-ink">{username || '—'}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-muted">数据存储</dt>
            {/* 跟着设置页里那个开关走 —— 开着本地存储却还写着「服务器」就是骗人了 */}
            <dd className="text-ink">
              {mode === 'local' ? '本机 · 换设备看不到' : '服务器 · 换设备登录即可看到'}
            </dd>
          </div>
        </dl>
        {/* 原生壳里这枚按钮搬进了「设置」—— 一页上摆两个「退出登录」没必要 */}
        {!isNative && (
          <button
            type="button"
            className="btn-ghost mt-3 w-full text-cinnabar"
            onClick={async () => {
              if (!window.confirm('退出登录？退出后要重新登录才能看数据。')) return
              await logout()
              clearAll()
            }}
          >
            退出登录
          </button>
        )}
      </section>

      {/*
        下载客户端原来就是这里那张卡，现在搬去了底部 Tab（/download，
        见 pages/DownloadPage）—— 它是个独立的去处，埋在「我的」第二屏得往下翻才看得见。
      */}

      {/* 演示控制。安卓壳里整块下架 —— 发给同学装的包里不该有「一键清空我的数据」 */}
      {!isNative && (
        <section className="glass mt-3 flex flex-col gap-2 rounded-card border border-dashed border-line p-4">
          <p className="text-[0.71875rem] leading-relaxed text-muted">
            演示前想把数据恢复成初始样子，点下面这个按钮。只会重置你自己这份数据，不影响其他账号。
          </p>
          <button
            type="button"
            className="btn-ghost self-start text-cinnabar"
            disabled={busy}
            onClick={async () => {
              if (!window.confirm('恢复到初始演示数据？当前的所有操作都会清空。')) return
              setBusy(true)
              try {
                await resetDemo()
                await loadAll()
              } finally {
                setBusy(false)
              }
            }}
          >
            <IconRefresh className="h-4 w-4" />
            {busy ? '正在重置…' : '重置演示数据'}
          </button>
        </section>
      )}

      {/* 危险操作 —— 放全页最底部，符合惯例。原生壳里搬进了「设置」 */}
      {!isNative && (
        <section className="mt-3 flex flex-col gap-3 rounded-card border border-dashed border-cinnabar/30 bg-cinnabar/[.03] p-4">
          {/* 两块各自带自己的说明：混在一段文案底下会让人以为「重置课表」也是把账号删了 */}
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
      )}

      {/* ⚠️ 这里曾经写着「弹层就放在 animate-rise 这个 div 内部……线上工作正常」—— **那句话是错的**。
          放在页面根 div 里的弹层，遮罩会被这个带 transform 动画的 div 当成包含块，
          手机上表现为抽屉上半截被顶出屏幕。现在弹层自己 portal 到 document.body 了
          （见 components/Sheet.tsx），放在这一层只是「渲染位置」，与定位无关。
          ⚠️ 课程数用 courses.length（全部 15 门），**不是** lianCourses.length（4）：
          后者排掉了专业课，只用于上面那张「廉洁课程」统计卡，拿它当删除清单是漏的。 */}
      {resetOpen && <ResetCoursesSheet onClose={() => setResetOpen(false)} />}

      {editOpen && <EditProfileSheet onClose={() => setEditOpen(false)} />}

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
    </div>
  )
}
