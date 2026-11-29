import React from 'react'
import ReactDOM from 'react-dom/client'
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core'
import App from './App'
import { BRAND } from './brand'
import './styles/index.css'
// 清新版覆盖层。**必须排在 index.css 之后** —— 它没有 @layer，靠顺序压过
// 经典版的玻璃声明（详见文件头那段说明）
import './styles/fresh.css'
// 每个版本更新介绍的过场动画（FeatureTour）
import './styles/tour.css'

/*
 * 标题在**运行时**设，不用 index.html 的 %VITE_XXX% 占位符 ——
 * index.html 里带 % 的地方不止一处（SVG 滤镜的 x="-35%"），为一行看不见的标题
 * 去踩 Vite 的占位符替换不划算；而且安卓 WebView 压根不显示网页标题，
 * App 名走的是 strings.xml。网页版这里设的值和静态 title 一致，等于没改。
 */
document.title = BRAND.title
document.querySelector('meta[name="description"]')?.setAttribute('content', BRAND.description)

/*
 * 系统栏的明暗。**只有安卓 App 需要，网页版是空操作。**
 *
 * 服务端没法配这一项：Capacitor 8 的 SystemBars 默认按**系统深色模式**决定用浅色还是
 * 深色图标（`getStyleForTheme()` 读的是 uiMode）。这台 App 本体是宣纸米白的浅色界面，
 * 手机一开深色模式，状态栏就变成白图标配米白底 —— 直接看不见。
 * 所以启动时钉死成「浅色界面」那一档（深色图标），两个栏（状态栏 + 手势条）都算。
 *
 * ⚠️ 用 `isNativePlatform()` 兜住：SystemBars 是纯原生插件，网页里调它会抛异常。
 *    这样网页版连这一行的执行路径都进不去。
 */
if (Capacitor.isNativePlatform()) {
  SystemBars.setStyle({ style: SystemBarsStyle.Light }).catch(() => {
    /* 设不上就算了：颜色不对不影响功能，不值得为它把启动流程打断 */
  })
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
