import { create } from 'zustand'
import { apkUrl, fetchManifest, isNewer, UpdateError, type UpdateManifest } from '@/api/update'
import { humanizeNativeError, updater, updaterAvailable, type InstalledInfo } from '@/native/updater'

/**
 * App 自更新的状态机。
 *
 * ⚠️ 状态放在**模块级 store** 而不是 `UpdatePage` 的 `useState` 里，理由只有一条
 *    但很硬：下载是在原生那条独立线程上跑的，用户切走页面（甚至切到别的 Tab）
 *    它照样在跑。`useState` 会随着组件卸载一起丢掉，回来时界面就变成"还没下载"
 *    —— 而 12 MB 其实已经下了一半。
 */
export type UpdatePhase =
  /** 还没查过 */
  | 'idle'
  | 'checking'
  /** 已是最新 */
  | 'latest'
  /** 有新版本，还没开始下 */
  | 'available'
  | 'downloading'
  /** 下好并校验通过，等用户点"立即安装" */
  | 'ready'
  /** 检查这一步就失败了（网络不通、清单读不出来、不在原生壳里） */
  | 'error'

interface UpdateState {
  phase: UpdatePhase
  manifest: UpdateManifest | null
  installed: InstalledInfo | null
  /** 有没有"安装未知应用"的权限。没权限就没必要先下 12 MB */
  canInstall: boolean
  /** 下载进度。total 优先用原生报的，取不到时用清单里的 size */
  received: number
  total: number
  /** 出错时给用户看的一句话 */
  error: string
  /** 上次检查完成的时间戳，0 表示还没查过 */
  checkedAt: number
  /** 已下好待安装的绝对路径 */
  path: string
  /** 正在等原生那边退出下载循环 */
  cancelling: boolean

  /** 只读一次本机版本（不联网）。设置页那行入口要显示「当前版本 x.y」 */
  loadInstalled: () => Promise<void>
  check: () => Promise<void>
  download: () => Promise<void>
  cancel: () => Promise<void>
  install: () => Promise<void>
  openPermissionSettings: () => Promise<void>
  refreshPermission: () => Promise<void>
}

function messageOf(e: unknown): string {
  // UpdateError 的文案是 api/update.ts 手写的，直接能用；原生抛的那些得先翻译
  return e instanceof UpdateError ? e.message : humanizeNativeError(e)
}

export const useUpdateStore = create<UpdateState>()((set, get) => ({
  phase: 'idle',
  manifest: null,
  installed: null,
  canInstall: false,
  received: 0,
  total: 0,
  error: '',
  checkedAt: 0,
  path: '',
  cancelling: false,

  loadInstalled: async () => {
    if (!updaterAvailable() || get().installed) return
    try {
      set({ installed: await updater.getInstalledInfo() })
    } catch {
      /* 读不到就不显示版本号，不值得为它弹一句错 */
    }
  },

  check: async () => {
    const { phase } = get()
    // 下载中不查 —— 这时候把 phase 改成 checking，进度条就没了
    if (phase === 'checking' || phase === 'downloading') return

    if (!updaterAvailable()) {
      set({ phase: 'error', error: '当前环境不支持应用内更新' })
      return
    }

    set({ phase: 'checking', error: '' })
    try {
      const installed = await updater.getInstalledInfo()
      const manifest = await fetchManifest()

      if (!isNewer(manifest, installed.versionCode)) {
        set({
          phase: 'latest',
          manifest,
          installed,
          checkedAt: Date.now(),
          received: 0,
          total: 0,
          path: '',
          cancelling: false,
        })
        return
      }

      const canInstall = (await updater.canInstall()).granted
      /*
       * 上次下好了却没装成 —— 用户在系统安装器里按了返回键就会这样。
       * 这时包还在 cacheDir 里躺着，不能让他从头再下 12 MB。
       * 只比体积：包在下载完成那一刻已经验过一次 SHA-256 了。
       */
      const pending = await updater.getPendingPackage({
        fileName: manifest.file,
        size: manifest.size,
      })

      set({
        manifest,
        installed,
        canInstall,
        checkedAt: Date.now(),
        phase: pending.path ? 'ready' : 'available',
        path: pending.path ?? '',
        received: pending.path ? manifest.size : 0,
        total: manifest.size,
        cancelling: false,
      })
    } catch (e) {
      set({ phase: 'error', error: messageOf(e), checkedAt: Date.now() })
    }
  },

  download: async () => {
    const { manifest, phase, canInstall } = get()
    if (!manifest || phase === 'downloading') return
    if (!canInstall) {
      // 界面上这个按钮这时候写的是"去设置授权"，走到这儿说明状态没跟上，补查一次
      void get().refreshPermission()
      return
    }

    set({ phase: 'downloading', received: 0, total: manifest.size, error: '', path: '', cancelling: false })
    try {
      const res = await updater.download({
        url: apkUrl(manifest.file),
        fileName: manifest.file,
        sha256: manifest.sha256,
        size: manifest.size,
      })

      if (res.cancelled) {
        set({ phase: 'available', received: 0, total: 0, cancelling: false })
        return
      }
      set({
        phase: 'ready',
        path: res.path ?? '',
        received: manifest.size,
        total: manifest.size,
        cancelling: false,
      })
    } catch (e) {
      // 回 available 而不是 error —— 这时候能做的事就是再点一次「下载更新」，
      // 按钮文案本来就对，不必再切一套
      set({ phase: 'available', error: humanizeNativeError(e), received: 0, total: 0, cancelling: false })
    }
  },

  /**
   * 取消下载。
   *
   * ⚠️ 这里**不立刻**把 phase 改回 available。真正的退出发生在原生那个下载循环的
   *    下一次检查，之后 download() 的 promise 才 resolve `{cancelled:true}` 并在这里
   *    的 download() 里收尾。提前改状态会有个真 bug：用户立刻再点一次"下载更新"，
   *    新的一次会把原生那个 `cancelRequested` 标志清成 false，而**上一次的循环
   *    可能还在读它** —— 于是旧线程又接着下了。
   *    实际延迟只有毫秒级（socket 里还有数据在流，read 不会卡满超时）。
   */
  cancel: async () => {
    if (get().phase !== 'downloading') return
    set({ cancelling: true })
    try {
      await updater.cancelDownload()
    } catch {
      /* 通知不到也无所谓，让它下完就是了 */
    }
  },

  install: async () => {
    const { path, phase } = get()
    if (phase !== 'ready' || !path) return
    try {
      await updater.install({ path })
    } catch (e) {
      // 包被系统的缓存清理删掉了是最常见的一种。退回"可下载"，让他重来一遍
      set({ phase: 'available', error: humanizeNativeError(e), path: '', received: 0, total: 0 })
    }
  },

  openPermissionSettings: async () => {
    try {
      await updater.openInstallPermissionSettings()
    } catch (e) {
      set({ error: humanizeNativeError(e) })
    }
  },

  refreshPermission: async () => {
    if (!updaterAvailable()) return
    try {
      set({ canInstall: (await updater.canInstall()).granted })
    } catch {
      /* 查不到就保持原样，别把一次探查失败摆到界面上 */
    }
  },
}))

/*
 * 原生那边每下够 256 KB 就推一次进度。挂在模块级，只挂一次 —— 下载是跨页面存活的，
 * 监听器也必须跟着一起活。
 */
if (updaterAvailable()) {
  void updater.addListener('progress', (e) => {
    // 只在下载中接收：如果用户已经取消或下载已经结束，这条是迟到的，忽略掉，
    // 免得把已经切走的界面又拽回 "downloading"
    if (useUpdateStore.getState().phase !== 'downloading') return
    useUpdateStore.setState({ received: e.received, total: e.total })
  })

  /*
   * 从系统的"安装未知应用"页面返回时复查一次开关。
   * 用 visibilitychange 而不是 Capacitor 的 App 插件 —— 为这一件事再引一个
   * 依赖不划算，而页面重新可见正好就是这个时机。
   */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return
    const s = useUpdateStore.getState()
    if (s.phase === 'available' && !s.canInstall) void s.refreshPermission()
  })
}
