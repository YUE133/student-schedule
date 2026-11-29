import { useState } from 'react'
import { IconCopy, IconExternal, IconNavigation } from '@/components/Icons'
import Sheet from '@/components/Sheet'
import type { Checkpoint } from '@/types'
import {
  MAP_APPS,
  buildNavUrl,
  coordText,
  copyText,
  isTouchDevice,
  isWeChat,
  openExternal,
  pickMode,
  type NavTarget,
} from '@/utils/nav'

interface Props {
  /** null = 不显示 */
  target: Checkpoint | null
  /**
   * 出发地。**只有「继续走下一站」才传** —— 那时起点是学生刚打完卡的点位，
   * 是我们确知的，可以据此选步行还是驾车。单点「导航到这里」不知道用户在哪，
   * 就不传，让地图 App 用它的默认出行方式（用户在 App 里一键能改）。
   */
  from?: Checkpoint
  onClose: () => void
}

function toTarget(cp: Checkpoint): NavTarget | null {
  if (cp.lat === undefined || cp.lng === undefined) return null
  return { name: cp.name, lat: cp.lat, lng: cp.lng }
}

export default function NavSheet({ target, from, onClose }: Props) {
  const [copied, setCopied] = useState<'idle' | 'ok' | 'fail'>('idle')

  // 父组件按 lat === undefined 隐藏了入口，这里只是兜底 —— 绝不渲染一个
  // 会跳到错误地点的按钮。
  const to = target ? toTarget(target) : null
  if (!target || !to) return null

  const touch = isTouchDevice()
  const wechat = isWeChat()
  const estimated = target.coordSource === 'estimated'
  const text = coordText(to)

  const go = (app: (typeof MAP_APPS)[number]['id']) => {
    const start = from ? toTarget(from) : null
    openExternal(buildNavUrl(app, to, { mode: start ? pickMode(start, to) : undefined }))
  }

  const doCopy = async () => {
    setCopied((await copyText(text)) ? 'ok' : 'fail')
  }

  return (
    // ⚠️ 点位卡片自己有点击处理器（RouteDetailPage 的 setActive），而 **React 的事件沿
    //    React 树冒泡、不沿 DOM 树** —— 所以 `Sheet` portal 到 document.body 之后，
    //    在这里点「高德」**照样**会冒到那张卡片上，把示意地图的高亮点改掉。
    //    挡住它是 `Sheet` 遮罩上那句**无条件**的 stopPropagation，不是本文件的职责。
    //
    // ⚠️ 这个组件在 `if (!target || !to) return null`（见上）之后只剩一个 return，
    //    **不要往本文件里加 hook** —— early return 在前，加了会破 hooks 顺序。
    //    Esc 与滚动锁都写在 `Sheet` 内部。
    <Sheet
      subtitle="导航到这里"
      title={<span className="block truncate">{target.name}</span>}
      onClose={onClose}
    >
      {wechat && (
        <p className="rounded-lg border border-cinnabar/25 bg-cinnabar/[.06] px-3 py-2 text-[0.71875rem] leading-relaxed text-cinnabar">
          微信内置浏览器会拦住地图 App 的唤起。请点下面的「复制坐标」，到地图 App
          里粘贴搜索；或点右上角「···」选「在浏览器打开」。
        </p>
      )}

      {/* 两家都给，让用户自己选 */}
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        {MAP_APPS.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => go(m.id)}
            className="card flex flex-col items-center gap-1 px-3 py-3.5 transition hover:border-moss/40 hover:bg-white"
          >
            <IconNavigation className="h-5 w-5 text-moss" />
            <span className="text-[0.8125rem] font-medium text-ink">{m.label}</span>
            <span className="text-[0.65625rem] text-muted">
              {touch ? '唤起 App 导航' : '网页版地图'}
            </span>
          </button>
        ))}
      </div>

      {/* 微信里把复制提到第一位 —— 那条路才走得通 */}
      <button
        type="button"
        onClick={doCopy}
        className={`${wechat ? 'btn-primary' : 'btn-ghost'} mt-3 w-full`}
      >
        <IconCopy className="h-4 w-4" />
        复制坐标
      </button>

      {copied !== 'idle' && (
        <p className={`mt-2 text-[0.71875rem] ${copied === 'ok' ? 'text-moss' : 'text-cinnabar'}`}>
          {copied === 'ok'
            ? '已复制，粘贴到地图 App 的搜索框即可'
            : '复制失败，请长按下面的坐标手动复制'}
        </p>
      )}

      {/* 坐标明文始终展示：execCommand 也可能失败，而「长按选中」是任何环境
          都有的原生能力，这是微信 + HTTP 双约束下的最终兜底 */}
      <div className="mt-3 rounded-lg border border-line/70 bg-white/60 px-3 py-2">
        <p className="text-[0.65625rem] text-muted">坐标 · 高德百度通用，可直接搜索</p>
        <p className="mt-0.5 select-all font-mono text-[0.78125rem] text-ink">{text}</p>
      </div>

      {estimated && (
        <p className="mt-3 text-[0.6875rem] leading-relaxed text-muted">
          这个点位是按地名在牡丹江市区推定的，与实地可能有偏差。
          {target.coordNote ? `（${target.coordNote}）` : ''}
        </p>
      )}

      <p className="mt-2 flex items-start gap-1 text-[0.6875rem] leading-relaxed text-pale">
        <IconExternal className="mt-[1px] h-3 w-3 shrink-0" />
        导航按真实经纬度，与站内那张示意地图上的位置无关。
      </p>
    </Sheet>
  )
}
