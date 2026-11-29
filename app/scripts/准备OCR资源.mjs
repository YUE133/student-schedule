/**
 * 把端侧 OCR 需要的三个运行时文件从 node_modules 准备到 public/。
 *
 * 为什么要复制：tesseract.js 默认全部从 jsdelivr CDN 取 —— worker 脚本、wasm 内核、
 * 语言包。演示现场的网络未必通，国内访问 jsdelivr 也不稳，所以一律改成本站自托管
 * （同源、离线可用、部署时随 www/ 一起走）。
 *
 * 为什么正好是这三个：
 *   worker.min.js                      111 KB   worker 脚本
 *   tesseract-core-simd-lstm.wasm.js   3.9 MB   wasm 内核
 *   chi_sim.traineddata                2.5 MB   中文语言包（源文件是 .gz，这里解压落盘）
 *
 * ⚠️ 只复制 .wasm.js、**不复制**同目录的 .wasm：那个 .wasm.js 已经把 wasm 以 base64
 *    内嵌进去了（3.81 MB 的 base64 串），运行时不会再去找兄弟文件。多复制一份是白占 2.9 MB。
 *
 * ⚠️ 内核只挑 **simd-lstm** 这一种，并且在 ocr.ts 里把 corePath 钉死到这个文件。
 *    如果 corePath 给的是目录，tesseract 会按浏览器能力去挑 relaxedsimd / simd / 无 SIMD
 *    三种之一 —— 那就得三种全带上（约 11.7 MB），而且挑错就是 404。钉死更省更稳。
 *    代价：要求浏览器支持 wasm SIMD（Chrome 91+ / Firefox 89+ / Safari 16.4+，2021 年起的都行）。
 *
 * ── 语言包为什么必须解压后再落盘（而不是直接搬 .gz）─────────────────────
 *   安卓那条线上，名字会**被构建链改掉**：AGP 的资源合并会把 assets 里的 `*.gz`
 *   解压、并去掉 .gz 后缀。证据就在本项目的构建中间产物里 ——
 *     public/tessdata/chi_sim.traineddata.gz        1,718,768 B   （磁盘上）
 *     build/intermediates/assets/release/mergeReleaseAssets/.../chi_sim.traineddata
 *                                                   2,471,033 B   （进包前已是这个名字）
 *   APK 里也只剩 `assets/public/tessdata/chi_sim.traineddata`，一个 .gz 条目都没有。
 *
 *   而 tesseract.js 是这么拼文件名的（node_modules/tesseract.js/src/worker-script/
 *   index.js:141）：`${langPath}/${lang}.traineddata${gzip ? '.gz' : ''}` —— 默认
 *   gzip: true，也就是**只要 `chi_sim.traineddata.gz`**，没有「找不到就退回不带 .gz
 *   的名字」这条兜底。于是：包里明明躺着语言包，App 却永远 404；而 createWorker 里
 *   那句 `.catch(() => {})`（createWorker.js:243）把失败吞了，worker 的 promise 既不
 *   resolve 也不 reject —— 界面就永远停在「正在加载中文语言包…38%」。
 *
 *   所以统一成**不带 .gz 的那一个名字**：ocr.ts 传 `gzip: false` 去要它，安卓直接命中
 *   包里的文件、断网也能起引擎；网页版由 server.cjs 现场 gzip（`.traineddata` 已写进
 *   COMPRESSIBLE），**过网体积和以前一样是 1.7 MB**。APK 体积也不变 —— zip 自己会对
 *   这个条目做 deflate（2.47 MB → 1.72 MB），跟当初的 .gz 一模一样。
 *
 * 由 package.json 的 predev / prebuild / prebuild:android 自动调用，不用手动跑。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const APP = join(dirname(fileURLToPath(import.meta.url)), '..')
const MODULES = join(APP, 'node_modules')
const PUB = join(APP, 'public')

/** 原样复制：[源文件, 目标文件] */
const COPIES = [
  [
    join(MODULES, 'tesseract.js', 'dist', 'worker.min.js'),
    join(PUB, 'tesseract', 'worker.min.js'),
  ],
  [
    join(MODULES, 'tesseract.js-core', 'tesseract-core-simd-lstm.wasm.js'),
    join(PUB, 'tesseract', 'tesseract-core-simd-lstm.wasm.js'),
  ],
]

/** 解压后落盘：[源 .gz, 目标文件（不带 .gz）] */
const GUNZIPS = [
  [
    // best_int = 量化版 LSTM 模型，1.7 MB；同级目录下还有个 4.0.0/ 是 20 MB 的完整版
    join(MODULES, '@tesseract.js-data', 'chi_sim', '4.0.0_best_int', 'chi_sim.traineddata.gz'),
    join(PUB, 'tessdata', 'chi_sim.traineddata'),
  ],
]

/*
 * 早期版本把 .gz 直接搬进 public/，那个文件会跟着 vite 复制进**两份**产物。
 * 现在两份都不需要它了（网页版由 server.cjs 现场 gzip，安卓版包里本来就没有 .gz），
 * 留着反而有害：dist-android/tessdata/ 下会同时出现 .gz 和解压件，进包时两者都叫
 * chi_sim.traineddata，谁覆盖谁全看合并顺序。所以见到就删。
 */
const STALE = [join(PUB, 'tessdata', 'chi_sim.traineddata.gz')]

for (const p of STALE) {
  if (existsSync(p)) {
    rmSync(p)
    console.log(`[--]   删掉旧版本遗留的压缩件：public/${p.slice(PUB.length + 1)}`)
  }
}

/**
 * 依赖没装全就硬失败 —— 宁可在这儿停下，也不要留个半套资源让 OCR 在浏览器里
 * 神秘地 404（tesseract 那边失败是被吞掉的，连错误都看不见）。
 */
function mustExist(src) {
  if (existsSync(src)) return
  console.error(`[FAIL] 缺少依赖文件：${src}`)
  console.error('       先跑 npm install')
  process.exit(1)
}

const kb = (p) => Math.round(statSync(p).size / 1024)

let changed = 0
let skipped = 0

for (const [src, dest] of COPIES) {
  mustExist(src)
  // 体积相同就跳过 —— 这个脚本每次 dev/build 都会跑，不该每次都重写 5.7 MB
  if (existsSync(dest) && statSync(dest).size === statSync(src).size) {
    skipped++
    continue
  }
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, readFileSync(src))
  console.log(`[OK]   ${dest.slice(APP.length + 1)}  (${kb(dest)} KB)`)
  changed++
}

for (const [src, dest] of GUNZIPS) {
  mustExist(src)
  /*
   * 这次不能用「体积相等」当跳过条件 —— 源是压缩件、目标是解压件，两边本来就不同。
   * 改用 mtime：源比目标新才重做。npm 重装依赖会刷新源的 mtime，正好。
   */
  if (existsSync(dest) && statSync(dest).mtimeMs >= statSync(src).mtimeMs) {
    skipped++
    continue
  }
  const raw = gunzipSync(readFileSync(src))
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, raw)
  console.log(
    `[OK]   ${dest.slice(APP.length + 1)}  (${Math.round(raw.length / 1024)} KB，`
      + `由 ${src.slice(MODULES.length + 1)} 解压)`,
  )
  changed++
}

console.log(
  changed || skipped
    ? `[OK]   OCR 资源就绪：处理 ${changed} 个，已是最新 ${skipped} 个`
    : '[!]    没有任何 OCR 资源被处理',
)
