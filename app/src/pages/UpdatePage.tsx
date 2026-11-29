import { useEffect } from 'react'
import PageHeader from '@/components/PageHeader'
import { ANDROID_APP } from '@/androidApp'
import { updaterAvailable } from '@/native/updater'
import { useUpdateStore, type UpdatePhase } from '@/store/useUpdateStore'

/**
 * 检查更新。仿 OriginOS 系统更新页的**结构**：顶部一个大应用图标 + 应用名 +
 * 版本号，下面通栏一个大按钮，有新版时在按钮上方列更新说明。
 *
 * ⚠️ 配色**不照抄** OriginOS 那套蓝，一律用本工程的 token（card / btn-primary /
 *    text-ink / muted / 主色墨绿）。硬编码蓝会和全站风格打架，而且这个 App 的
 *    启动屏底色是深蓝紫 `#02071B`，跟蓝色主按钮根本不是一个体系。
 *
 * ⚠️ 状态全在 `useUpdateStore` 里，本页**不持有任何 useState** —— 下载跑在原生
 *    线程上，用户切走页面它照样在跑，页面自己的状态会连同组件一起丢失。
 *
 * ⚠️ 入口只在原生壳（设置页那一行）。网页版手输 hash 进来看到的是一句说明 ——
 *    路由本身不设闸门，没必要为它再挂一道。
 */
export default function UpdatePage() {
  const available = updaterAvailable()

  const phase = useUpdateStore((s) => s.phase)
  const manifest = useUpdateStore((s) => s.manifest)
  const installed = useUpdateStore((s) => s.installed)
  const canInstall = useUpdateStore((s) => s.canInstall)
  const received = useUpdateStore((s) => s.received)
  const total = useUpdateStore((s) => s.total)
  const error = useUpdateStore((s) => s.error)
  const checkedAt = useUpdateStore((s) => s.checkedAt)
  const cancelling = useUpdateStore((s) => s.cancelling)

  const check = useUpdateStore((s) => s.check)
  const download = useUpdateStore((s) => s.download)
  const cancel = useUpdateStore((s) => s.cancel)
  const install = useUpdateStore((s) => s.install)
  const openPermissionSettings = useUpdateStore((s) => s.openPermissionSettings)
  const loadInstalled = useUpdateStore((s) => s.loadInstalled)

  // 进页面自动查一次。**只在 idle 时** —— 用户查完切走再回来，直接看他上次的结果，
  // 不必每进一次就发一次请求
  useEffect(() => {
    if (!available) return
    void loadInstalled()
    if (useUpdateStore.getState().phase === 'idle') void check()
  }, [available, check, loadInstalled])

  if (!available) {
    return (
      <div className="animate-rise">
        <PageHeader title="检查更新" back="/settings" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">
          应用内更新只在手机上装的 App 里可用
        </p>
      </div>
    )
  }

  const busy = phase === 'checking'
  const downloading = phase === 'downloading'
  const hasUpdate = phase === 'available' || phase === 'ready'

  const onPrimary = () => {
    switch (phase) {
      case 'idle':
      case 'latest':
      case 'error':
        void check()
        break
      case 'available':
        if (canInstall) void download()
        else void openPermissionSettings()
        break
      case 'ready':
        void install()
        break
    }
  }

  const label: Record<UpdatePhase, string> = {
    idle: '检查更新',
    checking: '正在检查…',
    latest: '重新检查',
    available: canInstall ? '下载更新' : '去设置授权',
    downloading: '',
    ready: '立即安装',
    error: '重试',
  }

  const pct = total > 0 ? Math.min(100, (received / total) * 100) : 0

  return (
    <div className="animate-rise">
      <PageHeader title="检查更新" back="/settings" />

      <section className="card p-5 wide:p-6">
        {/* 大图标 + 名字 + 版本。图标和「下载客户端」页共用同一个素材 */}
        <div className="flex flex-col items-center text-center">
          <img
            src={`${import.meta.env.BASE_URL}app-icon.png`}
            alt=""
            width={64}
            height={64}
            className="h-16 w-16 rounded-[18px] shadow-sm"
          />
          <h2 className="mt-3 text-[1rem] font-bold text-ink">{ANDROID_APP.name}</h2>
          <p className="mt-1 text-[0.75rem] text-muted">
            当前版本 {installed?.versionName ?? '—'}
          </p>
        </div>

        {/* 更新说明。没写说明（notes 为空）时整块不渲染 */}
        {hasUpdate && manifest && manifest.notes.length > 0 && (
          <div className="mt-4 rounded-lg bg-paper/70 p-3.5">
            <p className="text-[0.75rem] font-medium text-ink">新版本 {manifest.versionName}</p>
            <ul className="mt-2 flex flex-col gap-1.5">
              {manifest.notes.map((n) => (
                <li key={n} className="flex gap-2 text-[0.71875rem] leading-relaxed text-muted">
                  <span className="shrink-0 text-moss">·</span>
                  <span className="min-w-0">{n}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* 进度条占着大按钮的位置 —— 下载中不该还能再点一次 */}
        {downloading ? (
          <div className="mt-4">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-line/50">
              <div
                className="h-full rounded-full bg-moss transition-[width] duration-200"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[0.71875rem] text-muted">
              <span className="tabular-nums">
                {mb(received)} / {mb(total)}
              </span>
              <button
                type="button"
                className="text-moss disabled:text-pale"
                disabled={cancelling}
                onClick={() => void cancel()}
              >
                {cancelling ? '正在取消…' : '取消'}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="btn-primary mt-4 w-full"
            disabled={busy}
            onClick={onPrimary}
          >
            {label[phase]}
          </button>
        )}

        <StatusLine
          phase={phase}
          versionName={manifest?.versionName ?? ''}
          size={manifest?.size ?? 0}
          checkedAt={checkedAt}
          canInstall={canInstall}
        />

        {/* error 有两种来源：检查失败（phase 就是 error），
            和下载失败（退回 available 但把原因带过来了） */}
        {error && (
          <p className="mt-2 text-center text-[0.71875rem] leading-relaxed text-cinnabar">{error}</p>
        )}
      </section>

      {/* 装完 App 会被系统关掉 —— 提前说清楚，免得被当成闪退 */}
      <p className="mt-3 px-1 text-[0.71875rem] leading-relaxed text-pale">
        安装过程中系统会问一次「是否允许安装未知应用」，允许即可。
        装完之后 App 会自动关闭，重新打开就是新版本了 —— 这是正常的。
      </p>
      {hasUpdate && (
        <p className="mt-2 px-1 text-[0.71875rem] leading-relaxed text-pale">
          从这一版起才有自动更新。装上前需要手动装一次，
          之后的新版本都能在这里一键搞定。
        </p>
      )}
    </div>
  )
}

/** 大按钮底下那行状态说明。没有可说的就什么都不渲染 */
function StatusLine({
  phase,
  versionName,
  size,
  checkedAt,
  canInstall,
}: {
  phase: UpdatePhase
  versionName: string
  size: number
  checkedAt: number
  canInstall: boolean
}) {
  if (phase === 'latest') {
    return (
      <p className="mt-2 text-center text-[0.71875rem] text-muted">
        已是最新版本{checkedAt ? ` · ${hhmm(checkedAt)} 检查` : ''}
      </p>
    )
  }
  if (phase === 'available') {
    return (
      <p className="mt-2 text-center text-[0.71875rem] leading-relaxed text-muted">
        {canInstall
          ? `新版本 ${versionName} · ${mb(size)}`
          : '需要先允许「安装未知应用」，点上面的按钮去设置里打开'}
      </p>
    )
  }
  if (phase === 'ready') {
    return (
      <p className="mt-2 text-center text-[0.71875rem] leading-relaxed text-muted">
        下载完成 · {mb(size)}，点「立即安装」唤起系统安装器
      </p>
    )
  }
  if (phase === 'checking') {
    return <p className="mt-2 text-center text-[0.71875rem] text-muted">正在连接服务器…</p>
  }
  return null
}

function mb(bytes: number): string {
  if (!bytes) return '0 MB'
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function hhmm(ts: number): string {
  const d = new Date(ts)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getHours())}:${p(d.getMinutes())}`
}
