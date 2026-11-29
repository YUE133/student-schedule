import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '@/api/http'
import type { ListQuery, Paged } from '@/api/admin'

/**
 * 后台列表的取数 hook（首次加载 / 换筛选条件 / 加载更多 / 改完重取）。
 *
 * ⚠️ 为什么后台**不建 zustand store**：现有那四个 store 是「**我的**数据」语义，
 *    由 enterApp() 一次性装满；后台是「跨用户 + 带搜索 + 随时刷新」，
 *    硬塞进去要么让 bootstrap 多拉四份没人看的数据，要么让页面和 store 抢 state。
 *
 * 调用方**不用**传 limit/offset —— 这里统一按 pageSize 递增，页面上只管筛选条件。
 *
 * ⚠️ `query` 每次渲染都是新对象（调用方写的是字面量），直接进依赖数组就是死循环。
 *    所以序列化成 key 再比对 —— 值没变就不重取。
 */
export interface AdminList<T> {
  items: T[]
  total: number
  /** 首次加载 / 换条件后的整页加载。此时列表位置显示占位 */
  loading: boolean
  loadingMore: boolean
  /** 取数失败的一句话。有值时页面显示 EmptyState 而不是空列表 */
  error: string
  hasMore: boolean
  reload: () => Promise<void>
  loadMore: () => Promise<void>
}

export function useAdminList<T>(
  fetcher: (q: ListQuery) => Promise<Paged<T>>,
  query: ListQuery = {},
  pageSize = 20,
): AdminList<T> {
  // fetcher 是页内写的箭头函数，每次渲染都是新的 —— 放 ref 里，不进依赖数组
  const fetcherRef = useRef(fetcher)
  fetcherRef.current = fetcher
  const queryRef = useRef(query)
  queryRef.current = query

  const key = JSON.stringify(query)

  const [items, setItems] = useState<T[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')

  /**
   * 竞态守卫。
   *
   * 搜索框每敲一个字就发一次请求，返回顺序**不保证**（服务器那边的耗时不一样）。
   * 只认最后一次发出的那个序号，晚到的旧响应直接丢掉 —— 否则会出现
   * 「框里写着 zhang，列表里是上一个词的结果」。
   */
  const seq = useRef(0)

  const load = useCallback(
    async (offset: number, append: boolean) => {
      const mine = (seq.current += 1)
      if (append) setLoadingMore(true)
      else setLoading(true)
      setError('')

      try {
        const res = await fetcherRef.current({ ...queryRef.current, limit: pageSize, offset })
        if (mine !== seq.current) return
        if (append) setItems((prev) => [...prev, ...res.items])
        else setItems(res.items)
        setTotal(res.total)
      } catch (e) {
        if (mine !== seq.current) return
        setError(e instanceof ApiError ? e.message : '读取失败，请稍后重试')
        if (!append) {
          setItems([])
          setTotal(0)
        }
      } finally {
        if (mine === seq.current) {
          setLoading(false)
          setLoadingMore(false)
        }
      }
    },
    // key 进来是为了让「筛选条件变了就重取」由 load 的引用变化驱动，
    // 不必在 useEffect 里再列一遍（那样 lint 会要求把 load 也列上）
    [key, pageSize],
  )

  useEffect(() => {
    void load(0, false)
  }, [load])

  const reload = useCallback(() => load(0, false), [load])
  const loadMore = useCallback(() => load(items.length, true), [load, items.length])

  return {
    items,
    total,
    loading,
    loadingMore,
    error,
    hasMore: items.length < total,
    reload,
    loadMore,
  }
}

/**
 * 输入框防抖。
 *
 * ⚠️ 不防抖的话「demo」四个字母会打出四次全表 LIKE 查询，而这台机器只有 1.6G 内存。
 */
export function useDebounced<T>(value: T, ms = 300): T {
  const [out, setOut] = useState(value)
  useEffect(() => {
    const t = window.setTimeout(() => setOut(value), ms)
    return () => window.clearTimeout(t)
  }, [value, ms])
  return out
}
