/**
 * 把一段文件内容交到用户手上。目前唯一的用处是核对页的「导出 Excel」。
 *
 * 分两条路：
 *   · 安卓（带 `NativeFiles` 插件的 APK）→ 原生写进系统「下载」目录，返回真实文件名；
 *   · 网页版 → blob + `<a download>`，就是普通的浏览器下载。
 *
 * ⚠️ **安卓上不能只靠 blob**。Capacitor 的 WebView 默认没挂 DownloadListener，
 *    `<a download href="blob:…">` 点了经常**什么反应都没有** —— 而且它不报错，
 *    用户会以为是导出失败还是文件找不到，说不清。所以安卓上只要插件在就走原生。
 *
 * ⚠️ **但也绝不静默丢数据**。插件不在（用户装的是 1.6 以前的 APK）时仍旧退回 blob
 *    —— 有些机型的 WebView 确实能存下来，一刀切地报错会把本来能成的事判死。
 *    只是结果里要带 `uncertain`，界面据此把话说清楚，不让用户以为一定存成功了。
 */
import { Capacitor } from '@capacitor/core'
import { files, filesAvailable } from '@/native/files'

/** `.xlsx` 的 MIME，MediaStore 靠它决定给什么图标、点开时用哪个应用 */
export const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

export interface SaveOutcome {
  /** 给用户看的一句话，直接摆到界面上 */
  message: string
  /** 真的存下了吗。为 true 时界面用"待确认"的语气显示 */
  uncertain: boolean
}

/**
 * `base64` 的内容存成 `fileName`。
 *
 * 失败会抛（带一句能看懂的话），调用方负责显示 —— 导出失败必须让用户知道，
 * 不能吞掉。
 */
export async function saveBase64File(
  fileName: string,
  mime: string,
  base64: string,
): Promise<SaveOutcome> {
  if (filesAvailable()) {
    let saved
    try {
      saved = await files.saveToDownloads({ fileName, mime, base64 })
    } catch (e) {
      // 原生抛过来的是一串带堆栈的英文壳子，剥成一句能看懂的话再往上抛
      throw new Error(nativeSaveMessage(e))
    }
    // 下载目录里有同名文件时系统会自己编号，名字以**原生读回来的**为准
    const renamed = saved.name && saved.name !== fileName
    return {
      message: renamed
        ? `已存到「下载」：${saved.name}（已有同名文件，这个是新的那个）`
        : `已存到「下载」：${saved.name}`,
      uncertain: false,
    }
  }

  saveViaBlob(fileName, mime, base64)

  if (Capacitor.isNativePlatform()) {
    return {
      message: '已交给浏览器保存。若在「下载」里没找到，请把 App 更新到最新版后再试一次',
      uncertain: true,
    }
  }
  return { message: `已开始下载：${fileName}`, uncertain: false }
}

/**
 * 原生抛回来的错误 → 一句给用户看的话。
 *
 * Capacitor 传过来的 message 是 `Error: 保存失败：…\n    at …` 这样的原文，
 * 堆栈和 `Error:` 前缀都得剥掉。原生那句本来就是我们自己拼的中文（`save()` 里
 * `throw new IllegalStateException("系统没有给出保存位置…")`），留它；认不出中文
 * 的（比如某次改动的漏网之鱼）就兜一句 —— 这条路出问题时用户能做的只有重试。
 */
function nativeSaveMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  const first = raw
    .split('\n')[0]
    .replace(/^Error:\s*/, '')
    // 原生那句自带"保存失败："前缀，界面外面还会再套一层「导出失败：」，去重
    .replace(/^保存失败：/, '')
    .trim()
  return /[一-龥]/.test(first) ? first : '没能存进「下载」目录，请稍后重试'
}

/**
 * 网页版的下载：把 blob 挂到一个临时 `<a download>` 上点一下。
 *
 * ⚠️ **不能点完立刻 `revokeObjectURL`**。下载是异步发起的，地址一撤，
 *    浏览器可能还没来得及把数据读走 —— 表现为"下载了个 0 字节的文件"。
 *    这里隔 10 秒再撤，够慢网络启动了。
 */
function saveViaBlob(fileName: string, mime: string, base64: string): void {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)

  const url = URL.createObjectURL(new Blob([bytes], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
