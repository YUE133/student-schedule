import type { CapacitorConfig } from '@capacitor/cli'

/*
 * 安卓壳的配置。**只有 `cap` 系列命令读这个文件**，网页构建完全不受影响。
 *
 * 关于品牌：这里写死的「万维学生课程表」只决定**系统看到的 App 名**
 * （桌面图标下面的字、设置里的应用名）。页面内部的标题走 src/brand.ts，
 * 由 VITE_BRAND 在构建时选。两处都得对，但走的是两条路。
 */

/** 图标实测出来的深蓝紫（见 plans/calm-inventing-hanrahan.md）。启动屏和状态栏都用它 */
const SPLASH_BG = '#02071B'

const config: CapacitorConfig = {
  appId: 'com.wanwei.student.schedule',
  appName: '万维学生课程表',

  /*
   * 指向 dist-android/（`npm run build:android` 的产物）而不是 dist/。
   *
   * 两份产物必须分开：dist/ 里品牌是「清风润校园」、VITE_API_BASE 是空的，
   * 哪天顺手跑一次 `npm run build` 再 `cap sync`，打进 APK 的就是网页版那套 ——
   * 名字、接口地址全错，而且不报错。`npm run cap:sync` 会把两件事绑在一起做。
   */
  webDir: 'dist-android',

  /*
   * 本地服务器用 https 源（Capacitor 的默认值，这里显式写出来不是废话）：
   * localStorage 是按 origin 隔离的，换 scheme 等于换 origin ——
   * 用户存的玻璃档位、背景图、token 会全部消失。写死在这儿，免得以后被「顺手改一下」。
   *
   * ⚠️ 源是 `https://localhost` 意味着所有 http:// 的接口调用都是**跨域 + 混合内容**，
   *    所以接口一律走 CapacitorHttp 原生请求 —— 见 src/api/http.ts 顶部那段说明。
   */
  androidScheme: 'https',

  plugins: {
    /*
     * 启动屏。API 31+ 上真正生效的是 android/app/src/main/res/values/styles.xml 里的
     * `windowSplashScreenBackground`，这里的 backgroundColor 是给低版本的兜底 ——
     * **两处要一致**，改色记得一起改。
     *
     * 图标本身自带同色系的深蓝紫底，所以看起来是「logo 浮在自己的底色上」，
     * 而不是深色底上贴一个白方块。
     */
    SplashScreen: {
      backgroundColor: SPLASH_BG,
      /*
       * **不自动收系统闪屏**，交给 src/components/SplashGate.tsx 在应用内闪屏
       * 完成第一帧渲染后调用 `SplashScreen.hide()`。
       *
       * 原因：Android 12+ 的系统启动屏只能放「背景色 + 图标」，写不了 App 名和署名。
       * 如果按固定时长自动收（比如 300ms），JS 还没挂载时窗口会露出
       * AppTheme.NoActionBar 的纸色底，闪一下米白再跳回深蓝；留 1200ms 又会让
       * 「系统闪屏 + 应用闪屏」串成两秒多。手动收口既没有空档，也不用猜启动耗时。
       */
      launchAutoHide: false,
      /*
       * 必须 > 0。插件在 launchShowDuration === 0 时会直接跳过 showOnLaunch()，
       * 连带不调用 installSplashScreen() —— postSplashScreenTheme 不生效，
       * Activity 会一直停在启动主题上，状态栏和窗口底色都不对。
       * autoHide 为 false 时这个数字不负责隐藏，真正的收口在 SplashGate
       * 首帧渲染后调用 SplashScreen.hide()；这里沿用原来的 1200。
       */
      launchShowDuration: 1200,
      // 不开转圈：启动屏是一整块深色 + 一个居中 logo，加 spinner 反而显得卡
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
      splashFullScreen: true,
      splashImmersive: true,
    },
  },

  /*
   * 关于「明文 HTTP」：
   *
   * 界面资源全在 APK 里（https://localhost），接口走原生 OkHttp，页面里没有任何
   * http:// 子资源（照片在接口里就是以 data: URL 传的），所以**不需要**开
   * allowMixedContent —— 那是让 WebView 放行混合内容的一刀切开关，能不开就不开。
   *
   * 但操作系统那一层仍要放行：原生请求打的是 http://your-server.example.com:8082，Android 9+
   * 默认禁止明文。白名单在 android/app/src/main/res/xml/network_security_config.xml，
   * 只放这一个 IP，将来后端上了 HTTPS 把它删掉即可。
   */
}

export default config
