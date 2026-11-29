import { Capacitor } from '@capacitor/core'
import { createWorker, OEM, PSM } from 'tesseract.js'
import type { OnStep, OcrWord } from './types'

/**
 * 端侧 OCR —— 图片**不出本机**，全在浏览器里用 wasm 跑。
 *
 * 这正是删掉「多模态大模型」那条路的原因：那条要把图片 POST 到服务端，
 * 与项目一贯的「原文件不上传，解析全在浏览器里做」相冲突。
 *
 * 三个运行时文件全部自托管在同源路径下，不碰任何 CDN（演示现场断网也能用）：
 *   /tesseract/worker.min.js                      worker 脚本
 *   /tesseract/tesseract-core-simd-lstm.wasm.js   wasm 内核（wasm 以 base64 内嵌其中）
 *   /tessdata/chi_sim.traineddata                 中文语言包（**不带 .gz**，见下）
 * 由 scripts/准备OCR资源.mjs 从 node_modules 准备到 public/，predev / prebuild 自动跑。
 *
 * ⚠️ `corePath` 钉死在某**一个具体文件**上，不是目录。给目录的话 tesseract 会按浏览器
 *    能力去挑 relaxedsimd / simd / 无 SIMD 三种之一 —— 那就得三种全带上（约 11.7 MB），
 *    而且挑中哪个我们控制不了，缺一个就是 404。钉死只要一份，代价是要求浏览器支持
 *    wasm SIMD（Chrome 91+ / Firefox 89+ / Safari 16.4+，2021 年以后的都行）。
 *
 * ⚠️ 语言包那个文件名是**跨平台唯一对不上的地方**，所以下面建 worker 时必须显式传
 *    `gzip: false`，否则**安卓版永远起不来**：
 *
 *    tesseract.js 是这么拼名字的（`worker-script/index.js:141`）——
 *      `${langPath}/${lang}.traineddata${gzip ? '.gz' : ''}`
 *    默认 `gzip: true`，也就是只要 `chi_sim.traineddata.gz`，**没有退回不带 .gz 的兜底**。
 *
 *    而安卓的打包链会把 assets 里的 `*.gz` **解压、去掉后缀**（AGP 资源合并的产物在
 *    `build/intermediates/assets/release/mergeReleaseAssets/` 就能看到，
 *    包里那份 2,471,033 B 的 `chi_sim.traineddata` 与本机解压结果 sha256 一字不差）。
 *    于是语言包明明一直躺在安装包里，WebView 却去要一个不存在的路径 → 404 → 而
 *    `createWorker` 里那句 `.catch(() => {})`（createWorker.js:243）把这次失败**吞了**，
 *    返回的 promise 既不 resolve 也不 reject —— 界面永远停在 38%，最后变成「启动超时」。
 *
 *    关掉 gzip 之后两个平台统一要 `chi_sim.traineddata`：安卓直接命中包里的文件，
 *    **这条路一个网络请求都没有，断网也能起引擎**；网页版由 server.cjs 现场 gzip
 *    （`.traineddata` 已写进 COMPRESSIBLE），过网体积和以前一模一样。
 *
 *    别把 `gzip: false` 当成可有可无的开关删掉 —— 它是这两个平台能共用同一份资源的前提。
 */

/**
 * 三条路径必须转成**绝对 URL**，不能写成 `'./tesseract/...'`。
 *
 * ⚠️ `corePath` / `langPath` 是在 **worker 内部**被 `importScripts` / `fetch` 用的
 *    （见 tesseract.js 的 `worker-script/browser/getCore.js`），相对路径的基准是
 *    worker 脚本自己 `…/tesseract/worker.min.js`，于是会拼成
 *    `…/tesseract/tesseract/tesseract-core-simd-lstm.wasm.js` —— 必然 404。
 *    绝对 URL 不吃这个亏，而且网页版（部署在域名根）和安卓版（Capacitor 的
 *    `https://localhost/`）解析结果一致。
 */
const ABS = (p: string) => new URL(p, document.baseURI).href

const WORKER_PATH = ABS('tesseract/worker.min.js')
const CORE_PATH = ABS('tesseract/tesseract-core-simd-lstm.wasm.js')
const LANG_PATH = ABS('tessdata')

type TessWorker = Awaited<ReturnType<typeof createWorker>>

let workerPromise: Promise<TessWorker> | null = null

/**
 * 建 worker 与单次识别的超时。
 *
 * ⚠️ **没有超时，这条路会永久挂住。** tesseract.js 的 createWorker 内部是
 *    `loadInternal().then(loadLanguage).then(initialize).then(resolve).catch(() => {})`
 *    —— 那个空 catch 把 loadLanguage 的失败**吞掉了**，返回的 promise 既不 resolve
 *    也不 reject。于是 `await getWorker()` 无限等下去，UI 停在最后一个进度值上，
 *    **连错误都弹不出来**（用户看到的就是卡在「正在加载中文语言包…38%」）。
 *    所以只能靠超时把「永远在等」变成「明确失败」。
 *
 * 180 秒是给**首次**加载的，只挡这一条路：worker 建好之后 `workerPromise` 就一直是
 * 兑现状态，后续识别走的是 RECOGNIZE_TIMEOUT_MS。三个文件里内核 3.9MB 是大头，
 * 网页版还得加上语言包 1.7MB —— 手机流量下 18 KB/s 那种网速要 90 秒以上，
 * 60 秒会把它误判成卡死。安卓版这条路**根本不走网络**（三个文件都在包里的 assets），
 * 只有 wasm 实例化和 2.5MB 写进虚拟文件系统，几秒的事。
 */
const WORKER_TIMEOUT_MS = 180_000
const RECOGNIZE_TIMEOUT_MS = 60_000

/**
 * 超时/卡死的统一说法。要能指导下一步，不能只说「失败了」。
 *
 * ⚠️ 两个平台的原因不一样，别把「网络太慢」按到安卓头上 —— 安卓版的语言包和内核
 *    都在安装包里，这条路一次网络请求都没有，让人去查网速是纯粹的误导。
 */
const TIMEOUT_HINT = Capacitor.isNativePlatform()
  ? '（可能是这台手机的内存不够跑识别内核，或系统 WebView 版本过旧）'
  : '（可能是网络太慢，或这台设备的内存不够跑识别内核）'

/**
 * 当前这次识别的进度回调。
 *
 * worker 是复用的（重新建一个要重新加载 3.9MB 内核 + 2.5MB 语言包，不能每次识别都建），
 * 而 logger 是**建 worker 时固定下来的**，所以只能靠这个可变槽位把进度转出去。
 */
let progressSink: OnStep | undefined

/**
 * tesseract 的阶段名 → 中文说明 + 该阶段在总进度里占的区间。
 *
 * 权重是照实际耗时拍的：内核 3.9MB、语言包 1.7MB 是主要等待，识别本身反而快。
 */
const STAGE: Record<string, { text: string; from: number; to: number }> = {
  'loading tesseract core': { text: '正在加载识别内核…', from: 2, to: 30 },
  'initializing tesseract': { text: '正在启动识别内核…', from: 30, to: 38 },
  /*
   * ⚠️ 这一段**没有中间进度**。worker 内部是一整个 fetch 取 chi_sim.traineddata 的
   *    （安卓版是 WebView 的本地资源请求），而 fetch 默认不上报下载进度，所以
   *    0 → 1 之间是哑的 —— 「慢」和「死」在界面上长得一模一样。文案里点明
   *    「首次较慢」，好过让人对着不动的 38% 猜。
   */
  'loading language traineddata': { text: '正在加载中文语言包…（首次较慢，请稍候）', from: 38, to: 58 },
  'initializing api': { text: '正在初始化引擎…', from: 58, to: 62 },
  'recognizing text': { text: '正在逐行识别文字…', from: 62, to: 100 },
}

function handleLog(m: { status: string; progress: number }): void {
  if (!progressSink) return
  const s = STAGE[m.status]
  if (!s) return
  const p = Math.max(0, Math.min(1, Number(m.progress) || 0))
  progressSink(s.text, Math.round(s.from + (s.to - s.from) * p))
}

/** 给一个可能永不 settle 的 promise 套上超时 */
function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

function buildWorker(): Promise<TessWorker> {
  const p: Promise<TessWorker> = createWorker('chi_sim', OEM.LSTM_ONLY, {
    workerPath: WORKER_PATH,
    corePath: CORE_PATH,
    langPath: LANG_PATH,
    logger: handleLog,
    // 见文件顶部那条 ⚠️ —— 不加这一条，安卓版必卡在 38%
    gzip: false,
  })
    .then(async (w) => {
      /*
       * 已经超时/被放弃之后才姗姗来迟的 worker：没人会用它了，就地了断。
       * 不这么做的话它会一直挂在后台占着一个线程和几 MB 内存 —— 而调用方
       * 早就收到超时错误了，谁也拿不到这个 worker 的引用去释放它。
       */
      if (workerPromise !== p) {
        void w.terminate().catch(() => {})
        throw new Error(`识别引擎启动超时${TIMEOUT_HINT}`)
      }
      // PSM 11 = 稀疏文字。课表里的字是散落在格子里的，不是一段连续正文，
      // 这个模式能把角角落落都找出来；默认的 AUTO 会把表格当成几栏正文切开
      await w.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
      return w
    })
    .catch((e) => {
      // 建失败就把坏 promise 清掉，否则一次网络抖动会让本次会话永远用不了 OCR
      if (workerPromise === p) workerPromise = null
      throw e
    })
  return p
}

async function getWorker(): Promise<TessWorker> {
  if (!workerPromise) workerPromise = buildWorker()
  const p = workerPromise

  try {
    return await withTimeout(p, WORKER_TIMEOUT_MS, `识别引擎启动超时（等了 ${WORKER_TIMEOUT_MS / 1000} 秒）${TIMEOUT_HINT}`)
  } catch (e) {
    /*
     * 丢掉这个坏 promise —— 它可能永远不 settle，留着的话下次进来还是它，
     * 于是整个会话都用不了 OCR，刷新页面才能恢复。
     * 迟到的 worker 由 buildWorker 里的 `workerPromise !== p` 自己收拾。
     */
    if (workerPromise === p) workerPromise = null
    throw e
  }
}

/** 把 tesseract 的块/段/行/词四层结构压平成一串带坐标的词 */
function flatten(words: OcrWord[], page: { blocks?: unknown }): OcrWord[] {
  const blocks = (page.blocks ?? []) as {
    paragraphs?: {
      lines?: { words?: { text?: string; confidence?: number; bbox?: OcrWord }[] }[]
    }[]
  }[]

  for (const block of blocks) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        for (const w of line.words ?? []) {
          const b = w.bbox
          const text = (w.text ?? '').trim()
          if (!b || !text) continue
          words.push({
            text,
            x0: b.x0,
            y0: b.y0,
            x1: b.x1,
            y1: b.y1,
            conf: typeof w.confidence === 'number' ? w.confidence : 0,
          })
        }
      }
    }
  }
  return words
}

/**
 * 识别一张图，返回带坐标的词块。
 *
 * `image` 必须是**位图**的 dataURL —— SVG 不行，见 image.ts 的 toBitmap()。
 */
export async function recognizeWords(image: string, onStep?: OnStep): Promise<OcrWord[]> {
  progressSink = onStep
  try {
    const worker = await getWorker()
    // output 只要 blocks：text 那份是没坐标的纯文本，用不上，白传
    const { data } = await withTimeout(
      worker.recognize(image, {}, { blocks: true, text: false }),
      RECOGNIZE_TIMEOUT_MS,
      `识别超时（超过 ${RECOGNIZE_TIMEOUT_MS / 1000} 秒）${TIMEOUT_HINT}`,
    )
    return flatten([], data)
  } finally {
    progressSink = undefined
  }
}

/**
 * 释放 worker。只在真要腾内存时用 —— 平时复用就行。
 *
 * ⚠️ 这里**自己也必须带超时**：`p` 完全可能永远不 settle（见 WORKER_TIMEOUT_MS 的注释），
 *    裸 `await (await p).terminate()` 会把调用方一起拖住 —— 于是「超时后清理现场」
 *    这个动作本身又变成了新的挂起点。terminate 也一样不保证会回来，同样套一层。
 */
export async function disposeOcr(): Promise<void> {
  const p = workerPromise
  workerPromise = null // 先清空：迟到的 worker 看到 workerPromise !== p 会自行了断
  if (!p) return
  try {
    const w = await withTimeout(p, 3_000, 'dispose timeout')
    await withTimeout(w.terminate(), 3_000, 'terminate timeout')
  } catch {
    // 已经死了就算了
  }
}
