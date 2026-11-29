/* 线性图标集。统一 1.6 描边，与整体克制基调一致 */
import type { ReactNode } from 'react'

interface P {
  className?: string
}

function S({ className = 'h-5 w-5', children }: P & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export const IconCalendar = (p: P) => (
  <S {...p}>
    <rect x="3" y="5" width="18" height="16" rx="2.5" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </S>
)

export const IconRoute = (p: P) => (
  <S {...p}>
    <circle cx="6" cy="18" r="2.4" />
    <circle cx="18" cy="6" r="2.4" />
    <path d="M8.4 18h4.1a3.5 3.5 0 0 0 0-7h-1a3.5 3.5 0 0 1 0-7h4.1" />
  </S>
)

export const IconPhoto = (p: P) => (
  <S {...p}>
    <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
    <circle cx="8.5" cy="9.5" r="1.6" />
    <path d="m3.5 16.5 4.6-4.2a2 2 0 0 1 2.7-.1l3 2.7a2 2 0 0 0 2.7 0l1.9-1.6a2 2 0 0 1 2.7 0l1.4 1.2" />
  </S>
)

export const IconHeart = (p: P) => (
  <S {...p}>
    <path d="M12 20s-7-4.4-7-9.3A4.2 4.2 0 0 1 12 7.6a4.2 4.2 0 0 1 7 3.1C19 15.6 12 20 12 20Z" />
  </S>
)

export const IconUser = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="8.5" r="3.6" />
    <path d="M4.8 20a7.2 7.2 0 0 1 14.4 0" />
  </S>
)

export const IconChevronLeft = (p: P) => (
  <S {...p}>
    <path d="m15 5-7 7 7 7" />
  </S>
)

export const IconChevronRight = (p: P) => (
  <S {...p}>
    <path d="m9 5 7 7-7 7" />
  </S>
)

export const IconPlus = (p: P) => (
  <S {...p}>
    <path d="M12 5v14M5 12h14" />
  </S>
)

export const IconCamera = (p: P) => (
  <S {...p}>
    <path d="M4 8.5h2.6l1.4-2h8l1.4 2H20a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 20 19.5H4A1.5 1.5 0 0 1 2.5 18v-8A1.5 1.5 0 0 1 4 8.5Z" />
    <circle cx="12" cy="13.5" r="3.4" />
  </S>
)

export const IconCheck = (p: P) => (
  <S {...p}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </S>
)

export const IconScan = (p: P) => (
  <S {...p}>
    <path d="M3 8V5.5A2.5 2.5 0 0 1 5.5 3H8M16 3h2.5A2.5 2.5 0 0 1 21 5.5V8M21 16v2.5a2.5 2.5 0 0 1-2.5 2.5H16M8 21H5.5A2.5 2.5 0 0 1 3 18.5V16" />
    <path d="M3.5 12h17" />
  </S>
)

export const IconClock = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </S>
)

/** 铃铛。课程提醒那一行用 */
export const IconBell = (p: P) => (
  <S {...p}>
    <path d="M3.3 15.3A1 1 0 0 0 4 17h16a1 1 0 0 0 .7-1.7C19.4 14 18 12.5 18 8A6 6 0 0 0 6 8c0 4.5-1.4 6-2.7 7.3" />
    <path d="M10.3 21a2 2 0 0 0 3.4 0" />
  </S>
)

/** 信封。站内信（底部导航的「消息」格、我的页和后台的入口）用 */
export const IconMail = (p: P) => (
  <S {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2.5" />
    <path d="m3.8 6.6 7.1 5.3a2 2 0 0 0 2.2 0l7.1-5.3" />
  </S>
)

export const IconPin = (p: P) => (
  <S {...p}>
    <path d="M12 21s6-5.5 6-10.2A6 6 0 0 0 6 10.8C6 15.5 12 21 12 21Z" />
    <circle cx="12" cy="10.6" r="2.2" />
  </S>
)

export const IconMedal = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="14.5" r="5.5" />
    <path d="M8.5 9.4 6 3h12l-2.5 6.4" />
  </S>
)

export const IconX = (p: P) => (
  <S {...p}>
    <path d="M6 6l12 12M18 6 6 18" />
  </S>
)

export const IconArrowRight = (p: P) => (
  <S {...p}>
    <path d="M4.5 12h15M13.5 6l6 6-6 6" />
  </S>
)

export const IconTrash = (p: P) => (
  <S {...p}>
    <path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7" />
  </S>
)

export const IconEdit = (p: P) => (
  <S {...p}>
    <path d="M4 20h4L19.2 8.8a2 2 0 0 0 0-2.8l-1.2-1.2a2 2 0 0 0-2.8 0L4 16v4Z" />
    <path d="m13.5 6.5 4 4" />
  </S>
)

export const IconRefresh = (p: P) => (
  <S {...p}>
    <path d="M20 11a8 8 0 0 0-13.7-5.3L3 9" />
    <path d="M3 4v5h5" />
    <path d="M4 13a8 8 0 0 0 13.7 5.3L21 15" />
    <path d="M21 20v-5h-5" />
  </S>
)

export const IconShield = (p: P) => (
  <S {...p}>
    <path d="M12 3l7 3v5.5c0 4.4-3 8-7 9.5-4-1.5-7-5.1-7-9.5V6l7-3Z" />
    <path d="m9 12 2 2 4-4" />
  </S>
)

export const IconList = (p: P) => (
  <S {...p}>
    <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
  </S>
)

export const IconGrid = (p: P) => (
  <S {...p}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
  </S>
)

export const IconSparkle = (p: P) => (
  <S {...p}>
    <path d="M12 3.5 13.7 9l5.5 1.7-5.5 1.7L12 18l-1.7-5.6L4.8 10.7 10.3 9 12 3.5Z" />
  </S>
)

/** 导航箭头。点位卡片与路线级的「导航」入口用 */
export const IconNavigation = (p: P) => (
  <S {...p}>
    <path d="M3 11 22 2 13 21 11 13 3 11Z" />
  </S>
)

/** 复制坐标 —— 微信里唤起不了地图 App 时的兜底 */
export const IconCopy = (p: P) => (
  <S {...p}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </S>
)

/** 出站链接 */
export const IconExternal = (p: P) => (
  <S {...p}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </S>
)

/** 下载 —— 安卓安装包的入口。向下箭头落到一条底托上 */
export const IconDownload = (p: P) => (
  <S {...p}>
    <path d="M12 3v11" />
    <path d="m7.5 9.5 4.5 4.5 4.5-4.5" />
    <path d="M5 20h14" />
  </S>
)

/**
 * 齿轮 —— 设置入口（原生壳「我的」页右上角）。
 *
 * 用的是 Feather 的 settings 路径，笔画繁密，和这套 1.6 描边的其它图标放在一起
 * 是偏「重」的那一个。所以调用处给它**比其他图标略小的尺寸**（19px 而非 21px），
 * 免得它在页头里比标题还抢眼。
 */
export const IconSettings = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1Z" />
  </S>
)

/* ══════════════════════════════════════════════════════════════════════════
 * 实心图标（选中态专用）
 *
 * 只有底部 Tab 栏那 7 个做了实心版：未选中是线、选中是实心块面 —— 这是
 * 定下来的方案（另外三种方案是「全部实心」「双色调」「只加粗线条」）。
 * **只改 Tab 栏**，页面里其它图标一律维持线性，别顺手把它们也换了。
 *
 * ⚠️ 实心图标**没有描边**，视觉重量天然比同尺寸的线性图标大一圈。
 *    所以它们和线性版摆在同一格、同一尺寸时，选中态会明显「跳」出来 ——
 *    那正是要的效果，但也就意味着**别再额外给选中态加缩放或加粗**，
 *    会过头。
 * ⚠️ 需要「挖空」的地方全用 `fillRule="evenodd"` 写在**同一个 path** 里
 *    （多个子路径按奇偶交替填充）。分成多个 `<path>` 是挖不出洞的 ——
 *    它们各填各的，后者只会盖在前者上面。
 * ══════════════════════════════════════════════════════════════════════════ */

/** 实心图标的壳：只给 fill，不给 stroke（对照上面线性版的 S） */
function SF({ className = 'h-5 w-5', children }: P & { children: ReactNode }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      {children}
    </svg>
  )
}

/** 课程：实心日历。上半条是实心的（标题条），下半挖空成日期框 */
export const IconCalendarFilled = (p: P) => (
  <SF {...p}>
    <path
      fillRule="evenodd"
      d="M8 2.5a1 1 0 0 1 1 1V4h6V3.5a1 1 0 1 1 2 0V4h1.5A2.5 2.5 0 0 1 21 6.5v11A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5v-11A2.5 2.5 0 0 1 5.5 4H7V3.5a1 1 0 0 1 1-1ZM5 10h14v7.5a.5.5 0 0 1-.5.5h-13a.5.5 0 0 1-.5-.5V10Z"
    />
  </SF>
)

/** 路线：两个实心端点 + 一条粗连接带（描边进来的，所以显式 fill=none） */
export const IconRouteFilled = (p: P) => (
  <SF {...p}>
    <circle cx="6" cy="18" r="3.2" />
    <circle cx="18" cy="6" r="3.2" />
    <path
      d="M9.2 18h3.3a3.5 3.5 0 0 0 0-7h-1a3.5 3.5 0 0 1 0-7h3.3"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
    />
  </SF>
)

/** 影集：实心相框，中间横带挖空当「取景窗」，窗里留一个实心圆当日头 */
export const IconPhotoFilled = (p: P) => (
  <SF {...p}>
    <path
      fillRule="evenodd"
      d="M5.5 4A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20h13a2.5 2.5 0 0 0 2.5-2.5v-11A2.5 2.5 0 0 0 18.5 4h-13ZM4 8.5A1.5 1.5 0 0 1 5.5 7h13A1.5 1.5 0 0 1 20 8.5v6a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 14.5v-6ZM8.6 8.6a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z"
    />
  </SF>
)

/** 善举：实心心。最省事的一个 —— 一条闭合路径填满就完了 */
export const IconHeartFilled = (p: P) => (
  <SF {...p}>
    <path d="M12 20.6s-7.6-4.6-7.6-9.9a4.7 4.7 0 0 1 7.6-3.4 4.7 4.7 0 0 1 7.6 3.4c0 5.3-7.6 9.9-7.6 9.9Z" />
  </SF>
)

/** 消息：实心信封。挖掉的那块是信封的上盖折痕 */
export const IconMailFilled = (p: P) => (
  <SF {...p}>
    <path
      fillRule="evenodd"
      d="M4.5 5.5h15A2.5 2.5 0 0 1 22 8v8a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 2 16V8a2.5 2.5 0 0 1 2.5-2.5ZM4.7 7.3 12 12.1l7.3-4.8a1 1 0 0 0-1-.3H5.7a1 1 0 0 0-1 .3Z"
    />
  </SF>
)

/** 我的：实心人形（圆头 + 肩） */
export const IconUserFilled = (p: P) => (
  <SF {...p}>
    <circle cx="12" cy="8.4" r="4.2" />
    <path d="M12 14.3c-4.4 0-8 2.7-8 6.1 0 .9.7 1.6 1.5 1.6h13c.8 0 1.5-.7 1.5-1.6 0-3.4-3.6-6.1-8-6.1Z" />
  </SF>
)

/** 下载：实心箭头 + 底座 */
export const IconDownloadFilled = (p: P) => (
  <SF {...p}>
    <path d="M12 2.8a1.3 1.3 0 0 1 1.3 1.3v8l2.4-2.4a1.3 1.3 0 1 1 1.8 1.8l-4.6 4.6a1.3 1.3 0 0 1-1.8 0L6.5 11.5a1.3 1.3 0 1 1 1.8-1.8l2.4 2.4v-8A1.3 1.3 0 0 1 12 2.8Z" />
    <path d="M4 17.4a1.3 1.3 0 0 1 1.3 1.3v.2c0 .5.4.9.9.9h11.6c.5 0 .9-.4.9-.9v-.2a1.3 1.3 0 1 1 2.6 0v.2A3.5 3.5 0 0 1 17.8 22H6.2a3.5 3.5 0 0 1-3.5-3.1v-.2A1.3 1.3 0 0 1 4 17.4Z" />
  </SF>
)
