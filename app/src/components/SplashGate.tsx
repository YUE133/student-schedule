import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { SplashScreen } from '@capacitor/splash-screen'
import { BRAND } from '@/brand'
import AppSignature from './AppSignature'

/**
 * 应用内启动闪屏 —— **只在安卓原生壳显示**，网页版直接渲染 null。
 *
 * 为什么不用系统启动屏直接写字：Android 12+ 的 SplashScreen API 只接受
 * 「背景色 + 一张图标」，没有放自定义文案的位置；硬要写只能改原生布局，
 * 还会在不同厂商 ROM 上表现不一致。所以这里让系统闪屏只负责第一帧过渡，
 * 并在本组件完成第一次绘制后**手动**调用 `SplashScreen.hide()` 收掉它
 * （capacitor.config.ts 里 launchAutoHide: false）。两屏底色相同，切换时无缝，
 * 也不会在 JS 尚未挂载时露出窗口的纸色底。
 *
 * 时序：
 *   0ms      挂载并完成首帧绘制，收掉系统闪屏，本覆盖层接管
 *   1200ms   开始淡出（450ms）
 *   1650ms   卸载，恢复正常交互
 *
 * ⚠️ 覆盖层不参与任何启动逻辑：`startUp()` 在 App.tsx 里并行执行，
 *    这里只是挡住视线，不会拖慢登录态恢复或数据请求。
 * ⚠️ 淡出阶段加 pointer-events-none，让用户在最后 450ms 就能点到下面的界面，
 *    不必等它彻底消失。
 */
const NATIVE = Capacitor.isNativePlatform()

/** 与 capacitor.config.ts 的 SPLASH_BG、原生 styles.xml 的 splashBackground 保持一致 */
const SPLASH_BG = '#02071B'

const HOLD_MS = 1200
const FADE_MS = 450

export default function SplashGate() {
  const [fading, setFading] = useState(false)
  const [done, setDone] = useState(!NATIVE)

  useEffect(() => {
    if (!NATIVE) return

    /*
     * 到了这里，应用内闪屏已经渲染出第一帧（useEffect 在绘制之后执行），
     * 可以安全地把系统闪屏收掉。两屏底色都是 SPLASH_BG，用户看不到接缝。
     *
     * ⚠️ `hide()` 必须整段包 try/catch：它在插件不可用 / 原生桥异常时可能
     *    **同步抛错**，而 `.catch()` 只能接 Promise 的 rejection。同步异常会
     *    直接中断这个 effect —— 下面的定时器一个都不会设置，`done` 永远是
     *    false，应用就永久停在启动屏上（症状：深紫色背景 + logo 不消失）。
     *    这是 2026-12 在 vivo 真机上踩到的坑，别把 try/catch 去掉。
     */
    /*
     * ⚠️ `hide()` 必须**多次重试**。真机（vivo / Android 12+）上第一次调用发生在
     *    Bridge 刚初始化、SplashScreen 插件还没完全就绪的那一瞬间，会静默失败
     *    （Promise reject 被 catch 吞掉）。失败的后果是**原生启动屏一直盖在
     *    WebView 上面**——页面其实已经渲染好了，用户却只看到一块深紫色。
     *    2026-12 在 vivo 真机上就是这个问题：手动调一次 hide 立刻恢复正常。
     *
     *    所以：挂载时调一次，300ms / 900ms 再各补一次，启动动画结束（done）时
     *    最后再调一次。多点重试的成本是几个空调用，收益是绝不再卡启动屏。
     */
    const hideSplash = () => {
      try {
        void SplashScreen.hide().catch(() => {})
      } catch {
        /* 收不掉系统闪屏最多多停一会儿，绝不能连累后面的启动流程 */
      }
    }
    hideSplash()
    const retry1 = window.setTimeout(hideSplash, 300)
    const retry2 = window.setTimeout(hideSplash, 900)

    // StrictMode 下 effect 会跑两遍：两套定时器都会被清掉重排，最终时长不变
    const fadeTimer = window.setTimeout(() => setFading(true), HOLD_MS)
    const doneTimer = window.setTimeout(() => {
      setDone(true)
      hideSplash()
    }, HOLD_MS + FADE_MS)
    return () => {
      window.clearTimeout(retry1)
      window.clearTimeout(retry2)
      window.clearTimeout(fadeTimer)
      window.clearTimeout(doneTimer)
    }
  }, [])

  if (done) return null

  return (
    <div
      /* aria-hidden：这不是可操作内容，App 名与署名在登录页已经可读，
         没必要让读屏软件在每次启动时再念一遍 */
      aria-hidden="true"
      className={`fixed inset-0 z-[100] flex select-none flex-col transition-opacity motion-reduce:transition-none ${
        fading ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
      style={{
        backgroundColor: SPLASH_BG,
        transitionDuration: `${FADE_MS}ms`,
      }}
    >
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-8">
        <img
          src={`${import.meta.env.BASE_URL}app-icon.png`}
          alt=""
          width={84}
          height={84}
          className="h-[84px] w-[84px] rounded-[22px] border border-white/10 shadow-[0_0_70px_-14px_rgba(61,125,255,.65)]"
        />
        <div className="text-center">
          <p className="text-[1.25rem] font-bold tracking-[0.04em] text-white">{BRAND.name}</p>
          <p className="mt-1.5 text-[0.75rem] tracking-[0.2em] text-white/50">{BRAND.tagline}</p>
        </div>
      </div>

      {/* 底部签名。`env(safe-area-inset-bottom)` 让全面屏手势条不压字 */}
      <div className="px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
        <AppSignature className="text-[0.625rem] text-white/55" />
      </div>
    </div>
  )
}
