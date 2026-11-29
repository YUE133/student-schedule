import PageHeader from '@/components/PageHeader'
import { IconDownload } from '@/components/Icons'
import { ANDROID_APP, GUIDES } from '@/androidApp'

/**
 * 下载安卓客户端。
 *
 * 这张卡原来挂在「我的」页的第二屏（`ProfilePage` 的「安卓客户端」section），
 * 用户要求挪到底部 Tab —— 它是一个独立的去处，埋在个人页里得往下翻才看得见。
 *
 * ⚠️ 入口只在**网页版**。`AppShell` 的 TABS 里给它标了 `webOnly`，原生壳里
 *    底部 Tab 会把它过滤掉 —— 用户手上那个 App 就是它自己，没道理再放个「下载 App」。
 *
 * ⚠️ 图标是 `android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png` 的副本
 *    （`public/app-icon.png`，39 KB）。网页读不到 `mipmap/`，只能拷一份出来 ——
 *    这和批次里的「检查更新」页共用一个素材，别各拷各的。
 *    两个**别用**的近邻：`ic_launcher_foreground.png`（181 KB，透明前景，得另叠
 *    底色才是完整图标）、`res/drawable-v24/ic_launcher_foreground.xml`（那是
 *    Capacitor 模板留下的安卓机器人，API 26+ 上根本没被用到）。
 */
export default function DownloadPage() {
  return (
    <div className="animate-rise">
      <PageHeader title="下载客户端" subtitle="装到手机上，断网也能打开" />

      <section className="card p-5 wide:p-6">
        <div className="flex items-center gap-4">
          <img
            src={`${import.meta.env.BASE_URL}app-icon.png`}
            alt=""
            width={64}
            height={64}
            className="h-16 w-16 shrink-0 rounded-[18px] shadow-sm"
          />
          <div className="min-w-0">
            <h2 className="truncate text-[1rem] font-bold text-ink">{ANDROID_APP.name}</h2>
            <p className="mt-1 text-[0.75rem] text-muted">
              版本 {ANDROID_APP.version} · {ANDROID_APP.size}
            </p>
          </div>
        </div>

        <p className="mt-4 text-[0.78125rem] leading-relaxed text-muted">
          界面已经打进安装包，课表、善举、影集在本机就能看，断网也能打开。
          安装后桌面上的名字是「{ANDROID_APP.name}」。
        </p>

        {/*
          用 <a download> 而不是 utils/nav.ts 的 openExternal()：后者是给地图导航
          用的，弹窗被拦时它会把 window.location.href 指向目标 —— 在 HashRouter
          下等于把用户带离本站。下载交给浏览器原生处理最稳。
          注意 download 属性只在**同源**时生效，这里正好同源，所以保存下来的
          文件名可以写中文（URL 本身仍是纯 ASCII，见 scripts/发布APK.mjs）。
        */}
        <a
          className="btn-primary mt-4 w-full"
          href={ANDROID_APP.url}
          download={`${ANDROID_APP.name}-v${ANDROID_APP.version}.apk`}
        >
          <IconDownload className="h-4 w-4" />
          下载 Android 版
        </a>

        <p className="mt-2 text-center text-[0.71875rem] text-muted">
          需要 Android {ANDROID_APP.minAndroid} 及以上
        </p>
      </section>

      {/*
        使用说明。放在安装包下面而不是上面：先给要装的东西，再看说明书。
        两份都是 docx，用的还是 <a download> —— 见文件顶部关于「为什么不用
        openExternal()」的那段，理由一样（HashRouter 下会把用户带离本站）。
      */}
      <section className="card mt-4 p-5 wide:p-6">
        <h2 className="text-[0.9375rem] font-bold text-ink">使用说明</h2>
        <p className="mt-1 text-[0.75rem] text-muted">
          装上之后不知道从哪儿下手，先看这两份。Word 文档，手机和电脑都能打开。
        </p>

        <ul className="mt-3 space-y-2">
          {GUIDES.map((g) => (
            <li
              key={g.file}
              className="flex items-center gap-3 rounded-lg border border-line/70 px-3 py-2.5"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[0.8125rem] font-bold text-ink">{g.title}</p>
                <p className="mt-0.5 text-[0.71875rem] leading-relaxed text-muted">{g.desc}</p>
              </div>
              <a
                className="btn-ghost shrink-0"
                href={`${import.meta.env.BASE_URL}download/${g.file}`}
                download={g.saveAs}
              >
                <IconDownload className="h-3.5 w-3.5" />
                下载
              </a>
            </li>
          ))}
        </ul>
      </section>

      {/* 侧载必经的一步。写在下载按钮**下面**而不是上面 —— 先让人把包下下来，
          再解释那个提示是什么意思，比一上来就讲「未知来源」要顺 */}
      <p className="mt-3 px-1 text-[0.71875rem] leading-relaxed text-pale">
        第一次安装时系统可能提示「未知来源应用」，在设置里允许这一项就能继续。
        装好之后打开 App，用同一个账号登录，课表就跟着来了。
      </p>
    </div>
  )
}
