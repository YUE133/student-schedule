import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { LATEST_VERSION } from '@/data/releases'

/**
 * 新版本首次打开时的「更新公告 + 视觉引导演示」（4.7）。
 *
 * 演示本体是 `public/update-showcase.html` —— 一份独立的 HTML：
 *   · App 里用全屏 iframe 打开，看完/跳过时由页面 postMessage 通知关闭
 *   · 官网直接把同一份文件部署到 /update/ 下
 * 这样「真实界面演示 + 视觉引导」只写一遍，两边不会漂移。
 *
 * 出现条件：**安卓原生端** + 本机记录的版本号不是当前版本。
 * 网页版不弹 —— 用户随手打开网页看课表，不该每次都先看一段更新介绍。
 */
const KEY = 'qf-showcase-version'
/** 跟随构建产物里的最新版本号：每次发版都会重新播放一次 */
const SHOWCASE_VERSION = LATEST_VERSION

export function shouldShowShowcase(): boolean {
  if (!Capacitor.isNativePlatform()) return false
  try {
    return localStorage.getItem(KEY) !== SHOWCASE_VERSION
  } catch {
    return false
  }
}

export default function UpdateShowcase({ onClose }: { onClose: () => void }) {
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data && e.data.type === 'qf-showcase-close') {
        close()
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function close() {
    try {
      localStorage.setItem(KEY, SHOWCASE_VERSION)
    } catch {
      /* 存不了下次再播一次，不影响使用 */
    }
    setClosing(true)
    window.setTimeout(onClose, 220)
  }

  return (
    <div
      className={`fixed inset-0 z-[150] overflow-hidden bg-[#070b16] transition-opacity duration-200 ${
        closing ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <iframe
        src={`${import.meta.env.BASE_URL}update-showcase.html`}
        className="h-full w-full border-0"
        title="本次更新演示"
      />
    </div>
  )
}
