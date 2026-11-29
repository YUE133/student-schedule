/**
 * 备份安卓签名密钥。
 *
 * ## 为什么非有不可
 *
 * App 一旦装到别人手机上，就只有这把 keystore 能给它签升级包。密钥丢了 =
 * 所有已安装的副本全部成为孤儿：用户只能卸载重装，数据全没。而它只是一个
 * **2.7 KB** 的文件，躺在**一块盘的一个目录**里。
 *
 * ## 为什么每次构建都跑，但很少真的复制
 *
 * 密钥本身不会变。「每次构建再拷一份」只会堆出一摞一模一样的目录。所以这里做的是
 * 真正有用的那件事：**算现有密钥的哈希，检查有没有一份哈希相同的备份**。
 *   密钥没变  → 打一行字就退出，磁盘上一个字节都不多。
 *   换 / 轮转 → 新建一个带时间戳的目录。
 * 旧目录只在**超过 KEEP 份**时才删，所以轮转之后旧密钥的备份还在 —— 那些还没
 * 升级的用户仍然签得动。
 *
 * ## 存在哪儿
 *
 *   源：  %USERPROFILE%\.claude\android-keys\
 *   目标：%USERPROFILE%\.claude\android-keys\备份\<时间戳>\
 *
 * ⚠️ **只存本机是用户明确选的**（在「OneDrive / 只存本机 / 自己拷 U 盘」里选的
 *    第二项）。所以这个脚本一个网络请求都不发 —— 别自作主张往云盘同步。
 *    代价要说清楚：本机备份只防误删，**防不了硬盘坏、电脑丢**。
 *
 * ## 什么时候跑、失败了怎么办
 *
 * 挂在 package.json 的 `prebuild:android` 上（排在 `准备OCR资源.mjs` 后面），于是
 * `npm run build:android` 和 `安卓打包.bat` 两条路都自动带上。
 *
 * ⚠️ 它 `exit(1)` 是**故意**让构建停下来的：密钥目录没了的时候，两步之后的
 *    gradle 也一定签不出包，只是会烂在后面吐一句听不懂的话。早点炸、炸得直白，
 *    比让人对着 gradle 的报错找半天强。所以调用方用 `&&` 串是**对的**。
 *
 * 用法：node scripts/备份密钥.mjs
 * ⚠️ stdout **只用 ASCII**：这条路会从 .bat 里走到，而中文 Windows 控制台是 GBK，
 *    输出中文会变成乱码（`发布APK.mjs` 同一条约定）。
 */

import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const KEYS_DIR = join(homedir(), '.claude', 'android-keys')
const BACKUP_ROOT = join(KEYS_DIR, '备份')

/** 保留最近几份。一把密钥一份，留这么多是给「手滑删了再补」留余地。 */
const KEEP = 10

/** 不备份自己。正常不会命中（本脚本在 app/scripts 下），防的是有人把它挪进密钥目录。 */
const SKIP = new Set(['备份密钥.mjs'])

const sha256 = (p) => createHash('sha256').update(readFileSync(p)).digest('hex')

function stamp() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  )
}

/** 一个目录里的密钥文件（排序后，排除本脚本）。排序是为了让指纹稳定。 */
const keyFilesIn = (dir) =>
  readdirSync(dir)
    .filter((n) => !SKIP.has(n) && statSync(join(dir, n)).isFile())
    .sort()

if (!existsSync(KEYS_DIR)) {
  console.warn(`[!]    no keys directory at ${KEYS_DIR} -- cannot back the signing key up`)
  process.exit(1)
}

const files = keyFilesIn(KEYS_DIR)
if (files.length === 0) {
  console.warn(`[!]    no key files in ${KEYS_DIR} -- nothing to back up`)
  process.exit(1)
}

/*
 * 指纹取**所有**密钥文件的 (文件名, 哈希) 拼起来再哈希一次 —— 顺序稳定，于是
 * 「内容没变」必然推出「指纹没变」。轮转密钥、或往目录里添一个文件，指纹都会变。
 */
const hashes = files.map((n) => [n, sha256(join(KEYS_DIR, n))])
const fingerprint = createHash('sha256')
  .update(hashes.map(([n, h]) => `${n}:${h}`).join('\n'))
  .digest('hex')

mkdirSync(BACKUP_ROOT, { recursive: true })

/** 已有的备份目录名。名字是时间戳，所以字典序就是时间序。 */
const listBackups = () =>
  readdirSync(BACKUP_ROOT, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()

/**
 * 看看某一份备份是不是就是现在这套密钥。
 *
 * 优先读目录里的 manifest.json。**没有清单也算数** —— 手工拷出来的备份本来就没有
 * 清单，直接把它当外人、再拷一份一模一样的，只会白多一个目录。所以没清单时把
 * 目录里的文件现算一遍哈希，对得上就认，顺手把清单补上（`adopt`）。
 *
 * 返回 null = 不是同一套密钥。
 */
function matchExisting(name) {
  const dir = join(BACKUP_ROOT, name)
  const mf = join(dir, 'manifest.json')

  if (existsSync(mf)) {
    try {
      const m = JSON.parse(readFileSync(mf, 'utf8'))
      if (typeof m.fingerprint === 'string') {
        return m.fingerprint === fingerprint ? { adopt: false } : null
      }
    } catch {
      /* 清单坏了，往下走现算那条路 */
    }
  }

  const present = keyFilesIn(dir)
  if (present.length !== files.length) return null
  for (const [n, h] of hashes) {
    if (!present.includes(n) || sha256(join(dir, n)) !== h) return null
  }
  return { adopt: true }
}

const manifest = () =>
  JSON.stringify({ backedUpAt: new Date().toISOString(), source: KEYS_DIR, fingerprint, files: hashes }, null, 2) + '\n'

/**
 * 只留最近 KEEP 份，**但永远不动 `keep` 这一个**。
 *
 * 为什么非要把它排除掉：`keep` 是刚判定「这套密钥的备份就在这儿」的那一份，而它
 * 完全可能是最老的一份（密钥很久没换 = 那份备份很老）。按时间裁剪会把它删掉，
 * 于是本轮刚说完「备份在」，下一轮又找不到、重拷一份新的 —— 每跑一次换一个目录，
 * 越删越多。
 *
 * 这条**两条路都要走**，不能只挂在「新建」那条上：那样「密钥没变」这条最常走的路上
 * 目录只进不出，KEEP 就成了摆设。
 */
function prune(keep) {
  const others = listBackups().filter((n) => n !== keep)
  const excess = others.length - Math.max(0, KEEP - 1)
  for (const name of others.slice(0, Math.max(0, excess))) {
    rmSync(join(BACKUP_ROOT, name), { recursive: true, force: true })
    console.log(`       pruned old backup ${name}`)
  }
}

for (const name of listBackups()) {
  const hit = matchExisting(name)
  if (!hit) continue
  if (hit.adopt) {
    writeFileSync(join(BACKUP_ROOT, name, 'manifest.json'), manifest())
    console.log(`[OK]   signing key already backed up -> backups/${name}/  (took it over, wrote a manifest)`)
  } else {
    console.log(`[OK]   signing key already backed up -> backups/${name}/  (${files.length} files, unchanged)`)
  }
  prune(name)
  process.exit(0)
}

const dirName = stamp()
const dir = join(BACKUP_ROOT, dirName)
mkdirSync(dir, { recursive: true })
for (const n of files) copyFileSync(join(KEYS_DIR, n), join(dir, n))
writeFileSync(join(dir, 'manifest.json'), manifest())

console.log(`[OK]   signing key backed up -> ${dir}`)
/*
 * ⚠️ 只打印 `.jks` 的哈希。口令说明文件虽然也不是密钥本身，但把它的哈希写进日志
 *    没有任何用处，而「口令相关的东西不进日志」是一条便宜的纪律。
 */
for (const [n, h] of hashes) {
  if (n.toLowerCase().endsWith('.jks')) console.log(`       ${n}  sha256 ${h}`)
}

prune(dirName)
