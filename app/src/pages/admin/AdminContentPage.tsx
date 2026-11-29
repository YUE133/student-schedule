import { useEffect, useState, type FormEvent } from 'react'
import {
  adminApi,
  type AdminCourse,
  type AdminImportTask,
  type AdminPhoto,
  type AdminRoute,
} from '@/api/admin'
import PageHeader from '@/components/PageHeader'
import { IconEdit, IconPin, IconRoute, IconShield, IconTrash } from '@/components/Icons'
import { guarded } from '@/store/guard'
import { useToastStore } from '@/store/useToastStore'
import { useAdminList, useDebounced } from './useAdminList'
import { ListMore, ListState, Note, Segments, Sheet } from './ui'

type Tab = 'courses' | 'photos' | 'imports' | 'routes'

const TABS = [
  { k: 'courses', label: '课程' },
  { k: 'photos', label: '影集' },
  { k: 'imports', label: '导入记录' },
  { k: 'routes', label: '路线模板' },
]

/** 后端给的是 MySQL 的 DATETIME 文本，掐到分钟就够看 */
function stamp(v: string | null): string {
  return v ? String(v).slice(0, 16).replace('T', ' ') : '—'
}

/**
 * base64 文本长度 → 人能读的体积。
 *
 * ⚠️ 后端给的是 `CHAR_LENGTH(data_url)`，也就是 **base64 文本的字符数**，
 *    比真实图片字节数大 4/3。不换算的话每张图都会显示得比实际大三分之一。
 */
function humanSize(b64Len: number): string {
  const bytes = (b64Len * 3) / 4
  if (bytes >= 1024 * 1024) return `约 ${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `约 ${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * 删除前的确认。
 *
 * ⚠️ 用户管理那边删账号走的是「敲一遍登录名」的抽屉，这里用 window.confirm
 *    是**有意降低一档**：单条课程/照片/导入记录删错了，本人重新录一次就能补回来；
 *    账号删错则是整个学生的全部数据没了、且不可逆。两处的破坏面差一个量级，
 *    确认的重量也该差一档 —— 全都做成敲字确认只会让人麻木地照敲。
 *    （window.confirm 也是本仓库既有的做法，见 AppShell 的退出登录。）
 */
function confirmDelete(what: string, detail: string): boolean {
  return window.confirm(`确定删除${what}吗？\n\n${detail}\n\n这一步不可恢复。`)
}

export default function AdminContentPage() {
  const [tab, setTab] = useState<Tab>('courses')

  return (
    <div className="animate-rise">
      <PageHeader title="内容管理" subtitle="全站学生产生的课程、影集、导入记录与路线模板" />

      <Segments value={tab} onChange={(v) => setTab(v as Tab)} options={TABS} />

      {/* 四个面板各自成组件：hook 写在面板内部，所以只有当前这一个会发请求。
          写成四个 useAdminList 摆在页面顶部的话，一进页面就是四发查询 */}
      <div className="mt-3">
        {tab === 'courses' && <CoursesPanel />}
        {tab === 'photos' && <PhotosPanel />}
        {tab === 'imports' && <ImportsPanel />}
        {tab === 'routes' && <RoutesPanel />}
      </div>
    </div>
  )
}

// ── 课程 ─────────────────────────────────────────────────────

function CoursesPanel() {
  const [qInput, setQInput] = useState('')
  const q = useDebounced(qInput)
  const list = useAdminList<AdminCourse>(adminApi.courses, { q })
  const push = useToastStore((s) => s.push)

  async function remove(c: AdminCourse) {
    if (
      !confirmDelete(
        `「${c.title}」`,
        `${c.userName}（@${c.username}）的这门课会被移除。\n已发出的积分不回收 —— 积分的口径是「当时做过就记上」。`,
      )
    )
      return
    const done = await guarded(() => adminApi.removeCourse(c.id))
    if (!done) return
    push(`已下架「${c.title}」`, 'ok')
    await list.reload()
  }

  return (
    <>
      <input
        className="field max-w-[300px]"
        placeholder="搜课程名、登录名或姓名"
        value={qInput}
        onChange={(e) => setQInput(e.target.value)}
      />

      <ListState
        list={list}
        emptyTitle={q ? '没有符合条件的课程' : '还没有课程'}
        emptyDesc={q ? `没有匹配「${q}」的课程。` : undefined}
      >
        {(items) => (
          <>
            <ul className="mt-3 flex flex-col gap-2">
              {items.map((c) => (
                <li key={c.id} className="card flex flex-wrap items-start gap-3 p-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="text-[0.84375rem] font-medium text-ink">{c.title}</span>
                      <span className="tag bg-line/50 text-muted">{c.category}</span>
                      {c.source === 'imported' && (
                        <span className="tag bg-moss/10 text-moss">导入</span>
                      )}
                    </div>
                    <div className="mt-1 text-[0.71875rem] tabular-nums text-muted">{c.when}</div>
                    <div className="mt-0.5 text-[0.71875rem] text-muted">
                      {c.teacher || '—'} · {c.place || '—'}
                    </div>
                    <div className="mt-1 text-[0.6875rem] text-pale">
                      {c.userName} @{c.username} · {stamp(c.createdAt)} 录入
                      {c.routeId && ' · 已关联实践路线'}
                    </div>
                  </div>
                  <button type="button" className="btn-ghost shrink-0 text-cinnabar" onClick={() => remove(c)}>
                    <IconTrash className="h-3.5 w-3.5" />
                    下架
                  </button>
                </li>
              ))}
            </ul>
            <ListMore list={list} unit="门课" />
          </>
        )}
      </ListState>
    </>
  )
}

// ── 影集 ─────────────────────────────────────────────────────

function PhotosPanel() {
  const list = useAdminList<AdminPhoto>(adminApi.photos, {})
  const [viewId, setViewId] = useState('')
  const push = useToastStore((s) => s.push)

  async function remove(p: AdminPhoto) {
    if (
      !confirmDelete(
        '这张照片',
        `${p.userName}（@${p.username}）的「${p.caption}」会被删除。\n照片本体存在服务器上，删掉无法找回。`,
      )
    )
      return
    const done = await guarded(() => adminApi.removePhoto(p.id))
    if (!done) return
    push('已删除这张照片', 'ok')
    await list.reload()
  }

  return (
    <>
      <Note icon={<IconShield className="h-3.5 w-3.5 text-moss" />}>
        列表只读元信息，<strong className="font-medium text-ink">不加载图片本体</strong>
        —— 全站照片若是把 base64 一起查出来，几十张就是几十 MB，这台服务器扛不住。
        要看图点「查看」，一次只拉一张。
      </Note>

      <ListState
        list={list}
        emptyTitle="还没有照片"
        emptyDesc="同学们上传的现场照片会出现在这里。"
      >
        {(items) => (
          <>
            <ul className="mt-3 flex flex-col gap-2">
              {items.map((p) => (
                <li key={p.id} className="card flex flex-wrap items-start gap-3 p-3.5">
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-[0.8125rem] leading-relaxed text-ink">
                      {p.caption}
                    </div>
                    <div className="mt-1 text-[0.71875rem] text-muted">
                      {p.placeName || '—'} · {stamp(p.takenAt)}
                      {p.watermarked && ' · 已加水印'}
                    </div>
                    <div className="mt-0.5 text-[0.71875rem] text-muted">
                      {p.userName} @{p.username}
                      {p.routeTitle && ` · ${p.routeTitle}`}
                    </div>
                    <div className="mt-1 text-[0.6875rem] tabular-nums text-pale">
                      图片体积 {humanSize(p.bytes)}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <button type="button" className="btn-ghost" onClick={() => setViewId(p.id)}>
                      查看
                    </button>
                    <button
                      type="button"
                      className="btn-ghost text-cinnabar"
                      onClick={() => remove(p)}
                    >
                      <IconTrash className="h-3.5 w-3.5" />
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            <ListMore list={list} unit="张照片" />
          </>
        )}
      </ListState>

      {viewId && <PhotoSheet id={viewId} onClose={() => setViewId('')} />}
    </>
  )
}

/** 单张照片。点开才拉，一次一张 —— 见 PhotosPanel 上面那段 */
function PhotoSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const [photo, setPhoto] = useState<(AdminPhoto & { dataUrl: string; keywords: string[] }) | null>(
    null,
  )
  const [err, setErr] = useState('')

  // 拉取必须放在 effect 里，不能直接在渲染里调 —— 渲染期发请求在 StrictMode 下会发两次，
  // 而且 setState 会触发重渲染 → 又发一次，很容易写成死循环。
  // 这张图只拉一次，所以依赖数组是 [id]
  useEffect(() => {
    let alive = true
    adminApi
      .photo(id)
      .then((p) => {
        if (alive) setPhoto(p)
      })
      .catch((e) => {
        if (alive) setErr(e instanceof Error ? e.message : '读取失败')
      })
    return () => {
      alive = false
    }
  }, [id])

  return (
    <Sheet
      title="照片详情"
      onClose={onClose}
      // 「关闭」不是表单操作，所以放 footer —— 长图 + 一长串元信息时，不用滚到底才够得着。
      footer={
        <button type="button" className="btn-ghost w-full" onClick={onClose}>
          关闭
        </button>
      }
    >
      {err ? (
        <p className="text-[0.75rem] text-cinnabar">{err}</p>
      ) : !photo ? (
        <p className="py-8 text-center text-[0.75rem] text-muted">正在读取照片…</p>
      ) : (
        <>
          <img
            src={photo.dataUrl}
            alt={photo.caption}
            className="block w-full rounded-lg border border-line/70"
          />
          <div className="mt-3 flex flex-col gap-1.5 text-[0.75rem] leading-relaxed">
            <div className="text-ink">{photo.caption}</div>
            <div className="text-muted">
              {photo.placeName || '—'} · {stamp(photo.takenAt)}
            </div>
            <div className="text-muted">
              上传者：{photo.userName} @{photo.username}
            </div>
            {photo.routeTitle && <div className="text-muted">关联路线：{photo.routeTitle}</div>}
            {photo.keywords.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {photo.keywords.map((k) => (
                  <span key={k} className="tag bg-moss/10 text-moss">
                    {k}
                  </span>
                ))}
              </div>
            )}
            <div className="mt-1 text-[0.6875rem] tabular-nums text-pale">
              图片体积 {humanSize(photo.bytes)}
            </div>
          </div>
        </>
      )}
    </Sheet>
  )
}

// ── 导入记录 ─────────────────────────────────────────────────

function ImportsPanel() {
  const list = useAdminList<AdminImportTask>(adminApi.importTasks, {})
  const push = useToastStore((s) => s.push)

  async function remove(t: AdminImportTask) {
    if (
      !confirmDelete(
        '这条导入记录',
        `${t.userName}（@${t.username}）导入「${t.fileName}」时识别出的 ${t.itemCount} 条结果会被删除。\n` +
          '注意：这只是识别记录，已经确认入库的课程不受影响 —— 要下架那些课请到「课程」标签页。',
      )
    )
      return
    const done = await guarded(() => adminApi.removeImportTask(t.id))
    if (!done) return
    push('已删除这条导入记录', 'ok')
    await list.reload()
  }

  return (
    <ListState
      list={list}
      emptyTitle="还没有导入记录"
      emptyDesc="同学们用「导入课表」识别过的文件会留下记录，在这里可以清理。"
    >
      {(items) => (
        <>
          <ul className="mt-3 flex flex-col gap-2">
            {items.map((t) => (
              <li key={t.id} className="card flex flex-wrap items-center gap-3 p-3.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[0.8125rem] text-ink">{t.fileName || '（没有文件名）'}</div>
                  <div className="mt-1 text-[0.71875rem] text-muted">
                    {t.userName} @{t.username} · 识别出 {t.itemCount} 条 · {stamp(t.createdAt)}
                  </div>
                  <div className="mt-1 text-[0.6875rem] text-pale">
                    状态 {t.status}
                    {t.itemCount === 0 && ' · 一条都没认出来'}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-ghost shrink-0 text-cinnabar"
                  onClick={() => remove(t)}
                >
                  <IconTrash className="h-3.5 w-3.5" />
                  删除记录
                </button>
              </li>
            ))}
          </ul>
          <ListMore list={list} unit="条记录" />
        </>
      )}
    </ListState>
  )
}

// ── 路线模板 ─────────────────────────────────────────────────

function RoutesPanel() {
  const list = useAdminList<AdminRoute>(adminApi.routes, {})
  const [editing, setEditing] = useState('')

  return (
    <>
      <Note icon={<IconRoute className="h-3.5 w-3.5 text-moss" />}>
        路线模板可以改标题、简介、起终点、里程和排序；
        <strong className="font-medium text-ink">路线上的点位是只读的</strong>。
        另外这里<strong className="font-medium text-ink">没有删除入口</strong>
        ，是有意的：删掉一条路线会连带删掉它的点位，再连带抹掉学生们的打卡记录
        （而积分不回收，账与数据当场对不上），而且 routes 表没有创建接口，删了就再也建不回来。
      </Note>
      <Note icon={<IconShield className="h-3.5 w-3.5 text-cinnabar" />}>
        改了标题之后，
        <strong className="font-medium text-ink">
          老的影集照片和善举记录里存的路线名不会跟着变
        </strong>
        —— 那是当时的快照，设计如此，不是改漏了。
      </Note>

      <ListState list={list} emptyTitle="还没有路线模板">
        {(items) => (
          <ul className="mt-3 flex flex-col gap-2">
            {items.map((r) => (
              <li key={r.id} className="card p-3.5">
                {editing === r.id ? (
                  <RouteForm
                    route={r}
                    onCancel={() => setEditing('')}
                    onSaved={async () => {
                      setEditing('')
                      await list.reload()
                    }}
                  />
                ) : (
                  <RouteView route={r} onEdit={() => setEditing(r.id)} />
                )}
              </li>
            ))}
          </ul>
        )}
      </ListState>
    </>
  )
}

function RouteView({ route: r, onEdit }: { route: AdminRoute; onEdit: () => void }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="text-[0.84375rem] font-medium text-ink">{r.title}</span>
        {r.isTemplate && <span className="tag bg-moss/10 text-moss">全局模板</span>}
        <span className="text-[0.71875rem] tabular-nums text-muted">
          {r.origin} → {r.destination} · {r.distanceKm} 公里 · 排序 {r.sortOrder}
        </span>
        <button type="button" className="btn-ghost ml-auto shrink-0" onClick={onEdit}>
          <IconEdit className="h-3.5 w-3.5" />
          编辑基础信息
        </button>
      </div>

      {r.desc && <p className="mt-1.5 text-[0.75rem] leading-relaxed text-muted">{r.desc}</p>}

      <div className="mt-2 flex flex-wrap gap-x-3 text-[0.6875rem] tabular-nums text-pale">
        <span>
          影响面：{r.checkinCount} 人打过卡 · {r.linkedCourses} 门课 · {r.linkedPhotos} 张照片
        </span>
      </div>

      <div className="mt-2.5 rounded-lg bg-paper/70 px-3 py-2.5">
        <div className="text-[0.71875rem] font-medium text-muted">
          点位 {r.checkpointCount} 个（只读）
        </div>
        <ol className="mt-1.5 flex flex-col gap-1">
          {r.checkpoints.map((cp) => (
            <li key={cp.id} className="flex items-start gap-2 text-[0.75rem] text-ink">
              <IconPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-moss" />
              <span className="min-w-0 flex-1">
                {cp.order}. {cp.name}
                <span className="ml-1.5 text-[0.65625rem] text-pale">
                  {cp.coordSource === 'manual'
                    ? '坐标已校准'
                    : cp.coordSource === 'osm'
                      ? '坐标来自公开数据'
                      : '坐标推定'}
                </span>
              </span>
              <span className="shrink-0 text-[0.65625rem] tabular-nums text-pale">
                {/* lat / lng 是两列独立的可空字段，只有一个为 null 也要算「无坐标」 */}
                {cp.lat === null || cp.lng === null
                  ? '无坐标'
                  : `${cp.lat.toFixed(4)}, ${cp.lng.toFixed(4)}`}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </>
  )
}

/**
 * 改基础字段。
 *
 * ⚠️ **只提交这六个字段**，点位不在其中（后端也会明确无视传进去的 checkpoints）。
 *    六个字段全量提交，不做「只发改动的」—— 后端是「给了才改」的语义，
 *    全量提交等于每次都用表单里的值覆盖一遍，语义简单、不会漏字段。
 */
function RouteForm({
  route: r,
  onCancel,
  onSaved,
}: {
  route: AdminRoute
  onCancel: () => void
  onSaved: () => Promise<void>
}) {
  const [title, setTitle] = useState(r.title)
  const [desc, setDesc] = useState(r.desc)
  const [origin, setOrigin] = useState(r.origin)
  const [destination, setDestination] = useState(r.destination)
  const [distanceKm, setDistanceKm] = useState(String(r.distanceKm))
  const [sortOrder, setSortOrder] = useState(String(r.sortOrder))
  const [busy, setBusy] = useState(false)
  const push = useToastStore((s) => s.push)

  // ⚠️ `Number('')` 是 0 不是 NaN —— 不清空判断的话，把里程框清空会被当成「改成 0 公里」，
  //    把排序框清空会被当成「排序改成 0」。两个空串都必须单独判
  const distance = Number(distanceKm)
  const order = Number(sortOrder)
  const badDistance =
    distanceKm.trim() === '' || !Number.isFinite(distance) || distance < 0 || distance > 10000
  const badOrder = sortOrder.trim() === '' || !Number.isInteger(order)

  const canSubmit =
    title.trim().length > 0 &&
    // 先拦一道，省一次白跑。后端照样会校验，而且以它为准
    !badDistance &&
    !badOrder &&
    !busy

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    try {
      const done = await guarded(() =>
        adminApi.patchRoute(r.id, {
          title: title.trim(),
          desc: desc.trim(),
          origin: origin.trim(),
          destination: destination.trim(),
          distanceKm: distance,
          sortOrder: order,
        }),
      )
      if (!done) return
      push(`已保存「${title.trim()}」`, 'ok')
      await onSaved()
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="text-[0.75rem] text-muted">
        编辑基础信息 · 点位 {r.checkpointCount} 个保持不变
      </div>

      <label>
        <span className="label">标题</span>
        <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>

      <label>
        <span className="label">简介</span>
        <textarea
          className="field min-h-[72px] resize-y leading-relaxed"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">起点</span>
          <input className="field" value={origin} onChange={(e) => setOrigin(e.target.value)} />
        </label>
        <label>
          <span className="label">终点</span>
          <input
            className="field"
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label>
          <span className="label">里程（公里）</span>
          <input
            className="field tabular-nums"
            inputMode="decimal"
            value={distanceKm}
            onChange={(e) => setDistanceKm(e.target.value)}
          />
          {distanceKm !== '' && badDistance && (
            <span className="mt-1 block text-[0.6875rem] text-cinnabar">里程要是 0 以上、10000 以内的数字</span>
          )}
        </label>
        <label>
          <span className="label">排序（小的在前）</span>
          <input
            className="field tabular-nums"
            inputMode="numeric"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value)}
          />
          {sortOrder !== '' && badOrder && (
            <span className="mt-1 block text-[0.6875rem] text-cinnabar">排序要是整数</span>
          )}
        </label>
      </div>

      <p className="text-[0.6875rem] leading-relaxed text-pale">
        保存后，学生端刷新就能看到新标题。已经存下来的照片/善举里的路线名是当时的快照，不会变。
      </p>

      <div className="flex gap-2">
        <button type="submit" className="btn-primary flex-1" disabled={!canSubmit}>
          {busy ? '保存中…' : '保存'}
        </button>
        <button type="button" className="btn-ghost" onClick={onCancel}>
          取消
        </button>
      </div>
    </form>
  )
}
