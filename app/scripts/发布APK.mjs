/**
 * 把安卓安装包**和两份使用说明**复制进**网页版**的构建产物，让它们跟着 www/
 * 一起上线；顺手写一份 `latest.json` —— App 里那个「检查更新」读的就是它。
 *
 * 为什么落点是 dist/ 而不是 public/：
 *   public/ 会被原样复制进**两份**产物 —— dist/（网页版）和 dist-android/
 *   （安卓版）。后者经 `cap sync` 被打进 APK 自己，等于每个安装包里再塞一个
 *   12 MB 的安装包。dist/ 只有网页版这一条线，天然不会。
 *   ⚠️ `latest.json` 同理，**绝不能放 public/**，那会被打进 APK。
 *
 * 为什么不直接 scp 到服务器的 www/：
 *   `部署上传.mjs` 换代时是**整个目录改名换入**（mv www www.old-<时间戳>;
 *   mv www.new www），不是覆盖进原目录。手放进去的文件下次部署就跟着旧目录
 *   一起被挪走、然后被"只留最近 3 个"的清理逻辑删掉。走 dist/ 则每次都由
 *   那次 tar 自动带上，不存在"某次忘了传"这种状态。
 *
 * 由 package.json 的 **postbuild** 调用 —— 注意**不是** postbuild:android。
 * npm 的前后钩子按脚本名精确匹配，`npm run build:android` 不会触发 build 的
 * post 钩子，所以安卓产物里永远不会有它。
 *
 * ⚠️ 找不到 APK 时**只警告、不失败**：安卓那条线没打包过是正常情况（换台机器
 *    clone 下来只跑前端），不该连累一次纯前端构建。隔壁 准备OCR资源.mjs 是
 *   反过来的（缺了就 exit 1），因为那个缺了会让 OCR 在浏览器里神秘 404。
 *
 * ⚠️ 目标文件名固定用 ASCII，**不带版本号**：URL 永远不变，将来文件挪到 CDN
 *   也不用改前端。用户看到的文件名由前端 <a download> 属性决定（中文名不进
 *   URL，绕开百分号编码那一堆坑）。
 *
 * ── 为什么清单是静态 JSON 而不是一个后端路由 ──────────────────────────
 *   它和 APK 是同一处产出的附属物，结构上不可能漂移；而且 `/api/*` 的 handler
 *   内部都要鉴权，静态路径天然免登录。server.cjs 对非 /assets/ 路径发 no-cache，
 *   每次都会回源校验，不会拿到过期清单。后端和部署脚本零改动。
 *
 *   `file` **只存文件名不存 URL** —— 前端拿清单自身的目录去解析，哪天挪到
 *   子路径或 CDN 都不用改任何一行。
 *
 *   `size` 存**字节整数**，用来在下载时跟 Content-Length 对账、提前发现截断。
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP = join(dirname(fileURLToPath(import.meta.url)), '..')

/** 服务端上那个文件的真名。前端按清单里的 `file` 拼 URL，这里改一处就够 */
const APK_FILE = 'wanwei-student-schedule.apk'

const SRC = join(APP, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
const OUT_DIR = join(APP, 'dist', 'download')
const DEST = join(OUT_DIR, APK_FILE)
const MANIFEST = join(OUT_DIR, 'latest.json')

const GRADLE = join(APP, 'android', 'app', 'build.gradle')
const VARIABLES = join(APP, 'android', 'variables.gradle')
/** 更新说明。可选文件，格式见下面 notesFor() */
const NOTES = join(APP, '更新说明.json')

/* ── 使用说明：两份 docx，从**项目根目录**拷进 dist/download/ ─────────────
   和 APK 同一个套路：服务端文件名同样是纯 ASCII、不带版本号，用户看到的名字
   由前端 <a download> 属性决定（中文不进 URL）。

   ⚠️ 这一步刻意放在下面那个 APK 检查**之前**：说明文档不依赖安卓构建，
      「这台机器没打过包」不该连带把它们也跳过。

   ⚠️ 源头是项目根目录，不是 app/ —— 两份文档是给整个项目写的，
      生成脚本（生成App使用说明.py / 生成App使用说明-精简版.py）也在那儿。 */
const ROOT = join(APP, '..')

const GUIDES = [
  {
    src: '万维学生课程表-使用说明.docx',
    dest: 'user-guide.docx',
    by: '生成App使用说明.py',
  },
  {
    src: '万维学生课程表-使用说明（精简版）.docx',
    dest: 'user-guide-lite.docx',
    by: '生成App使用说明-精简版.py',
  },
]

mkdirSync(OUT_DIR, { recursive: true })

for (const g of GUIDES) {
  const from = join(ROOT, g.src)
  if (!existsSync(from)) {
    console.warn(`[!]    没找到使用说明，跳过这一项：${g.src}`)
    console.warn(`       要出这一份，先跑 PYTHONIOENCODING=utf-8 python ${g.by}`)
    continue
  }
  // mtime 守卫，和下面 APK 那条同源：改了生成脚本却没重新生成，传上去的
  // 还是旧文档 —— 而这件事在页面上看不出来（文件在、也能下载，只是内容旧）。
  if (statSync(join(ROOT, g.by)).mtimeMs > statSync(from).mtimeMs) {
    console.warn(`[!]    ${g.by} 比 ${g.src} 新 —— 这份文档可能是旧的`)
    console.warn(`       跑一次 PYTHONIOENCODING=utf-8 python ${g.by} 再构建`)
  }
  const to = join(OUT_DIR, g.dest)
  copyFileSync(from, to)
  console.log(
    `[OK]   使用说明已并入网页产物：dist/download/${g.dest}  (${(statSync(to).size / 1024).toFixed(1)} KB)`,
  )
}

if (!existsSync(SRC)) {
  console.warn(`[!]    没找到安卓安装包，跳过这一项：${SRC.slice(APP.length + 1)}`)
  console.warn('       要发布新版的话，先双击 app/安卓打包.bat 打一次包')
  process.exit(0)
}

mkdirSync(OUT_DIR, { recursive: true })
copyFileSync(SRC, DEST)

const bytes = statSync(DEST).size
const mb = (bytes / 1024 / 1024).toFixed(1)
// 算一次 SHA-256（12 MB 约几十毫秒）。App 下载完要拿它校验整包完整，
// 部署后也要拿它核对线上那份没被截断，所以这里直接打出来，省得回头手动算。
const sha = createHash('sha256').update(readFileSync(DEST)).digest('hex')

console.log(`[OK]   APK 已并入网页产物：dist/download/${APK_FILE}  (${mb} MB)`)
console.log(`       sha256 ${sha}`)

/* ── 版本号：从 build.gradle 解析，不在这里手写第二份 ──────────────────
   ⚠️ 手写一份的下场是「清单宣告 1.1、实际包是 1.0」—— 用户下完装完还是旧版，
      于是**永远循环提示更新**，而且这个状态在现场看不出来（每次都"更新成功"）。 */
function gradleVersion() {
  const src = readFileSync(GRADLE, 'utf8')
  const code = /\bversionCode\s+(\d+)/.exec(src)
  const name = /\bversionName\s+["']([^"']+)["']/.exec(src)
  if (!code || !name) {
    // 解析不出来就**不要**写一份瞎猜的清单 —— 那比没有清单更坏
    console.error('[X]    app/build.gradle 里读不到 versionCode / versionName，本次不生成 latest.json')
    return null
  }
  return { versionCode: Number(code[1]), versionName: name[1] }
}

const version = gradleVersion()
if (!version) process.exit(0)

/* ── mtime 守卫 ─────────────────────────────────────────────────────
   改了 build.gradle 却没重打包 → 清单说的是新版本，APK 还是旧的。
   这是上面那条"永远循环提示更新"的孪生坑，且**最难发现**（次次都"更新成功"）。
   代价只有一行 stat，值得。 */
if (statSync(SRC).mtimeMs < statSync(GRADLE).mtimeMs) {
  console.warn('[!]    app-release.apk 比 android/app/build.gradle 旧')
  console.warn(`       清单会宣告 ${version.versionName}（${version.versionCode}），但包里可能还是上一版`)
  console.warn('       要发布新版的话，先双击 app/安卓打包.bat 重新打一次包')
}

/* ── minSdk → Android 版本号 ────────────────────────────────────────
   清单里给用户看的是「Android 10」而不是 API 29。这张表到 API 36 为止，
   再往后 Android 不再一年一个整数版本号，届时得换一套写法。
   ⚠️ 表里查不到的 API 会返回 null 并**原样写进 latest.json**（下面 ?? null），
      今天没人消费这个字段，所以少一档不会立刻出事 —— 但下次谁用就踩。
      2026-10-11 minSdk 从 31 降到 29 时补了 26–29 这一截就是为了这个。 */
const ANDROID_OF_API = {
  26: 8,
  27: 8.1,
  28: 9,
  29: 10,
  30: 11,
  31: 12,
  32: 12,
  33: 13,
  34: 14,
  35: 15,
  36: 16,
}

function minAndroid() {
  const src = readFileSync(VARIABLES, 'utf8')
  const api = Number(/minSdkVersion\s*=?\s*(\d+)/.exec(src)?.[1])
  return ANDROID_OF_API[api] ?? null
}

/* ── 更新说明 ───────────────────────────────────────────────────────
   `app/更新说明.json`，键是 versionName：
     { "1.0": ["首版"], "1.1": ["课程信息可以自己改了", "识别课表的两个毛病修好了"] }
   是个可选文件：没有、没这个版本、格式不对 —— 一律当「这次没写说明」处理，
   不报错也不编。App 那边 notes 为空就整块不渲染。 */
function notesFor(name) {
  if (!existsSync(NOTES)) return []
  try {
    const data = JSON.parse(readFileSync(NOTES, 'utf8'))
    const list = data?.[name]
    return Array.isArray(list) ? list.filter((s) => typeof s === 'string' && s.trim()) : []
  } catch {
    console.warn('[!]    更新说明.json 不是合法 JSON，本次按"没有说明"处理')
    return []
  }
}

const notes = notesFor(version.versionName)

const manifest = {
  ...version,
  file: APK_FILE,
  size: bytes,
  sha256: sha,
  notes,
  minAndroid: minAndroid(),
  // 强制更新。现在一律 false —— 后端还没有"低于某版本不许用"的诉求，
  // 留这个字段是免得将来加时前端还得跟着改一次类型。
  mandatory: false,
  publishedAt: new Date().toISOString(),
}

writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n', 'utf8')

console.log(`[OK]   版本清单：dist/download/latest.json  (v${version.versionName} build ${version.versionCode})`)
console.log(`       更新说明 ${notes.length} 条${notes.length ? '' : '（app/更新说明.json 里没有这个版本，App 上整块不显示）'}`)
