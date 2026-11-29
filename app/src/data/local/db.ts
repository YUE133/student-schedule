/**
 * 本地模式的数据仓 —— IndexedDB。
 *
 * **为什么不是 localStorage**：它只有 5 MB 左右的上限，而本地的照片是
 * base64 dataURL **字符串**（一张就 300 KB 起步），几张就能把配额撑爆 ——
 * 而且是写到某一张才失败，前面全白存。
 *
 * **为什么不是 zustand persist**：那是「把整个 store 序列化成一个 JSON 塞进
 * storage」，瓶颈和 localStorage 一模一样，而且每改一条要重写全量。
 *
 * 这一层刻意做得很薄：只提供「取全部 / 取一条 / 写一条 / 删一条 / 清空」，
 * 实体语义全在各调用方。项目里没有 ORM，也不需要。
 *
 * ⚠️ 这里**不存凭据**。token 仍在 localStorage（两个牌子共用一份，见
 *    brand.ts 的告诫），用户的姓名/角色另存一份在 meta 表里，只为本地模式
 *    断网启动时能进 App —— 那不是凭据，是名片。
 */
import { ApiError } from '@/api/http'

const DB_NAME = 'qingfeng-local'
const DB_VERSION = 1

/**
 * 本地数据**按登录名分库**：库名是 `qingfeng-local__<登录名>`。
 *
 * 为什么非要分开：云端的每一行都带 `user_id`，换账号登录天然只看得到自己的。
 * 本地这张表没有那个列 —— 不隔离的话，甲在这台手机上记的课程，乙登录进来
 * 会全看见，而且能删。加一个 `owner` 列到每条记录上、再给每处 list 加过滤，
 * 改动面比换个库名大得多，还容易漏一处。
 *
 * 登录名存在 localStorage（不是凭据，只是个库名后缀），因为**启动时必须先
 * 知道库名才读得到数据** —— 把它存进库里就成了先有鸡还是先有蛋。
 */
const OWNER_KEY = 'qf-local-owner'

function resolveDbName(): string {
  try {
    const owner = localStorage.getItem(OWNER_KEY)
    return owner ? `${DB_NAME}__${owner}` : DB_NAME
  } catch {
    return DB_NAME
  }
}

let dbName = resolveDbName()

/** 登录成功后调一次，把数据仓切到这个人名下。传 null 表示清掉绑定 */
export function bindOwner(username: string | null): void {
  try {
    if (username) localStorage.setItem(OWNER_KEY, username)
    else localStorage.removeItem(OWNER_KEY)
  } catch {
    // 存不了就退化成所有人共用一个库 —— 功能不受影响，只是多账号之间不隔离
  }
  const next = resolveDbName()
  if (next === dbName) return
  dbName = next
  dbPromise = null
}

/** 表名。别改成中文 —— 它们会写进用户的浏览器，改名等于清库 */
export const TABLE = {
  courses: 'courses',
  photos: 'photos',
  deeds: 'deeds',
  routes: 'routes',
  points: 'points',
  importTasks: 'importTasks',
  meta: 'meta',
} as const

export type TableName = (typeof TABLE)[keyof typeof TABLE]

/**
 * 每条记录都多带一个自增序号。
 *
 * 业务 id 是随机串（`lc-3f9a…`），而 IndexedDB 的 `getAll()` 按**主键顺序**
 * 返回 —— 直接用就是随机顺序，列表每次刷新都在换位。用序号显式排序才稳定。
 *
 * meta 表不用它（那张表的主键是字符串 key）。
 */
export interface Row {
  _seq: number
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new ApiError(0, '这台设备的浏览器不支持本地存储，请改用云端存储'))
      return
    }

    const req = indexedDB.open(dbName, DB_VERSION)

    // 只在「库不存在」或「版本变高」时触发。加新表就往 TABLE 里加一项，
    // 再把 DB_VERSION 加一 —— 老用户的库会自动补上缺的表，数据不动
    req.onupgradeneeded = () => {
      const db = req.result
      for (const name of Object.values(TABLE)) {
        if (db.objectStoreNames.contains(name)) continue
        db.createObjectStore(name, { keyPath: name === TABLE.meta ? 'key' : 'id' })
      }
    }

    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(new ApiError(0, '打不开本地数据库'))
    // 另一个标签页正开着旧版本的库。不处理的话 open 会一直卡住
    req.onblocked = () => reject(new ApiError(0, '本地数据库被其它页面占着，请关掉本应用的其它标签页后重试'))
  })

  // 打开失败别把坏 promise 缓存住，否则这一次会话再也恢复不了
  dbPromise.catch(() => {
    dbPromise = null
  })

  return dbPromise
}

/**
 * 一次「开事务 → 发请求 → 等结果」。
 *
 * ⚠️ 事务的创建和请求的发出必须**在同一个同步块里** —— IndexedDB 的事务在
 *    「没有挂起请求」时随时可能自动提交，中间插一个 await 就会拿到
 *    `TransactionInactiveError`。所以这里把两者都塞进 Promise 的执行器里。
 */
function run<T>(
  name: TableName,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction
        try {
          tx = db.transaction(name, mode)
        } catch (e) {
          reject(e instanceof Error ? e : new ApiError(0, '本地数据库不可用'))
          return
        }
        const req = fn(tx.objectStore(name))
        req.onsuccess = () => resolve(req.result as T)
        req.onerror = () => reject(req.error ?? new ApiError(0, '本地数据读写失败'))
        tx.onabort = () => reject(tx.error ?? new ApiError(0, '本地数据写入被中止'))
      }),
  )
}

export function getAll<T>(name: TableName): Promise<T[]> {
  return run<T[]>(name, 'readonly', (s) => s.getAll())
}

export function getOne<T>(name: TableName, key: IDBValidKey): Promise<T | undefined> {
  return run<T | undefined>(name, 'readonly', (s) => s.get(key))
}

export function putOne<T>(name: TableName, value: T): Promise<void> {
  return run<unknown>(name, 'readwrite', (s) => s.put(value as unknown as Record<string, unknown>)).then(
    () => undefined,
  )
}

export function deleteOne(name: TableName, key: IDBValidKey): Promise<void> {
  return run<unknown>(name, 'readwrite', (s) => s.delete(key)).then(() => undefined)
}

export function clearTable(name: TableName): Promise<void> {
  return run<unknown>(name, 'readwrite', (s) => s.clear()).then(() => undefined)
}

/** 自增序号。读和写在同一事务里，不会撞号 */
export function nextSeq(): Promise<number> {
  return openDb().then(
    (db) =>
      new Promise<number>((resolve, reject) => {
        const tx = db.transaction(TABLE.meta, 'readwrite')
        const store = tx.objectStore(TABLE.meta)
        // meta 表里 value 是 unknown（那张表也存用户名片）。
        // 只有这一处读它当数字用，就地窄化，不去动 MetaRow 的形状
        const req = store.get(META_SEQ) as IDBRequest<
          { key: string; value: number } | undefined
        >

        let value = 0
        req.onsuccess = () => {
          value = (req.result?.value ?? 0) + 1
          store.put({ key: META_SEQ, value } satisfies MetaRow)
        }
        req.onerror = () => reject(req.error ?? new ApiError(0, '本地数据读写失败'))
        tx.onabort = () => reject(tx.error ?? new ApiError(0, '本地数据写入被中止'))
        // 必须等事务真的提交再 resolve，否则 put 失败也没人知道
        tx.oncomplete = () => resolve(value)
      }),
  )
}

/* ── meta 表：一张字符串键的小储物柜 ── */

export const META_SEQ = 'seq'
/** 登录后写进来的用户名片（供本地模式离线启动）。**不是凭据** */
export const META_USER = 'user'
/**
 * 班级 / 学院 / 学号的**本机缓存**。
 *
 * 这三样始终是服务器上的数据（`PATCH /api/me` 永远走网络，见 api/index.ts），
 * 但「仅本机」模式下 summary 不打网络，所以这里留一份上次拿到的值，
 * 免得资料页在本机模式下永远是空的。
 */
export const META_PROFILE = 'profile'

export interface MetaRow {
  key: string
  value: unknown
}

export function readMeta<T>(key: string): Promise<T | undefined> {
  return getOne<MetaRow>(TABLE.meta, key).then((r) => r?.value as T | undefined)
}

export function writeMeta(key: string, value: unknown): Promise<void> {
  return putOne<MetaRow>(TABLE.meta, { key, value })
}

export function dropMeta(key: string): Promise<void> {
  return deleteOne(TABLE.meta, key)
}
