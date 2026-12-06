/**
 * 「消息」那一格右上角的未读徽标：红底 + 数字。
 *
 * 2026-12 用户改的口径：要显示**未读条数**，不是纯红点。几条硬要求：
 *   · 不要太小也不要太大 —— 高 15px，数字 9px，和 21px 的图标比例合适
 *   · 数字不溢出 —— `min-w` 兜住个位数，`99+` 封顶；`px` 随位数撑开
 *   · 不紧挨边缘 —— 用 `-top-1.5 / -right-2` 往外挪，与图标之间留出缝隙
 *   · 数字再长也不换行、不挤压图标 —— `whitespace-nowrap` + 绝对定位
 *
 * 单独成文件而不是塞在 AppShell 里：经典 TabBar、桌面侧栏、清新版 TabBar
 * 三处都要用，放在 AppShell 再让 FreshTabBar 反向 import 会形成循环依赖。
 *
 * 定位靠外面那层 `relative` 容器，调用方要把图标包进 `<span className="relative">`。
 */
export default function UnreadBadge({ count }: { count: number }) {
  if (!count) return null
  const text = count > 99 ? '99+' : String(count)
  return (
    <span
      aria-label={`${count} 条未读`}
      className="absolute -right-2 -top-1.5 flex h-[15px] min-w-[15px] items-center justify-center whitespace-nowrap rounded-full bg-cinnabar px-[3px] text-[9px] font-semibold leading-none text-white shadow-sm"
    >
      {text}
    </span>
  )
}
