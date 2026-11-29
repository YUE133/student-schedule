import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import EmptyState from '@/components/EmptyState'
import PageHeader from '@/components/PageHeader'
import Sheet from '@/components/Sheet'
import { IconCamera, IconPlus } from '@/components/Icons'
import { usePhotoStore } from '@/store/usePhotoStore'
import { useRouteStore } from '@/store/useRouteStore'
import { compress, shrink, watermark } from '@/utils/image'
import { demoPhoto } from '@/utils/placeholder'
import { fmtDate } from '@/utils/date'

export default function PhotosPage() {
  const photos = usePhotoStore((s) => s.photos)
  const addPhoto = usePhotoStore((s) => s.addPhoto)
  const routes = useRouteStore((s) => s.routes)

  const [open, setOpen] = useState(false)
  const [raw, setRaw] = useState('')
  const [caption, setCaption] = useState('')
  const [place, setPlace] = useState('')
  const [keywords, setKeywords] = useState('')
  const [routeId, setRouteId] = useState('')
  const [checkpointId, setCheckpointId] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const linkedRoute = routes.find((r) => r.id === routeId)

  const reset = () => {
    setRaw('')
    setCaption('')
    setPlace('')
    setKeywords('')
    setRouteId('')
    setCheckpointId('')
  }

  async function pick(f: File | undefined) {
    if (!f) return
    const url = await compress(f, 1920, 0.85)
    setRaw(url)
  }

  async function useSample() {
    const heads = ['清风广场', '廉政教育展厅', '警钟长鸣厅']
    const head = heads[photos.length % heads.length]
    setRaw(await shrink(demoPhoto(photos.length % 4, head), 1200, 0.9))
    if (!place) setPlace(head)
  }

  async function save() {
    if (!raw) return
    setBusy(true)
    try {
      const finalPlace = place.trim() || '未填写地点'
      const stamped = await watermark(raw, finalPlace)
      const created = await addPhoto({
        dataUrl: stamped,
        caption: caption.trim() || '（未填写说明）',
        keywords: keywords
          .split(/[,，\s]+/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 6),
        routeId: linkedRoute?.id,
        routeTitle: linkedRoute?.title,
        // 关联到具体点位，「回看这条路」的时间轴里才会出现这张照片
        checkpointId: checkpointId || undefined,
        takenAt: new Date().toISOString(),
        placeName: finalPlace,
        watermarked: true,
      })
      // 上传失败时提示条已经弹出来了，面板留着让用户重试
      if (!created) return
      setOpen(false)
      reset()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="animate-rise">
      <PageHeader
        title="廉洁影集"
        subtitle={`${photos.length} 张现场记录 · 保存时自动加注时间地点`}
        action={
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              reset()
              setOpen(true)
            }}
          >
            <IconPlus className="h-4 w-4" />
            上传
          </button>
        }
      />

      {photos.length === 0 ? (
        <EmptyState
          title="影集还是空的"
          desc="参加廉洁教育活动时拍下的照片，会自动带上时间与地点，成为实践记录的一部分。"
        />
      ) : (
        <div className="grid grid-cols-2 gap-2.5 wide:grid-cols-4">
          {photos.map((p) => (
            /* 手写卡片第二处：`.glass` 取代 bg-white/65（原因同 CourseItem）。
               这张卡 `overflow-hidden` —— 玻璃那两条 inset 亮线会被里面的照片
               盖住，没关系，留着是为了「没照片时」观感一致。
               ⚠️ 内层那个 `relative` 的图片框是角标（地点标签）的包含块，
                  和这张卡加不加 backdrop-filter 无关，别删。 */
            <Link
              key={p.id}
              to={`/photos/${p.id}`}
              className="glass group overflow-hidden rounded-card border border-line/70 transition hover:border-moss/30"
            >
              <div className="relative aspect-[4/3] overflow-hidden">
                <img
                  src={p.dataUrl}
                  alt={p.caption}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
                />
                {p.routeTitle && (
                  <span className="absolute left-1.5 top-1.5 max-w-[90%] truncate rounded bg-ink/55 px-1.5 py-[3px] text-[0.625rem] text-white backdrop-blur-sm">
                    {p.routeTitle}
                  </span>
                )}
              </div>
              <div className="p-2.5">
                <p className="line-clamp-2 text-[0.75rem] leading-relaxed text-ink">{p.caption}</p>
                <p className="mt-1.5 text-[0.65625rem] text-muted">
                  {p.placeName} · {fmtDate(new Date(p.takenAt)).slice(5)}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}

      {/* ── 上传面板 ── */}
      {open && (
        <Sheet
          title="上传现场照片"
          onClose={() => setOpen(false)}
          busy={busy}
          // 保存 / 取消放 footer 而不是正文末尾 —— 这张表单很长，放正文里一滚按钮就跟着走了。
          // 它们是 `type="button"` + onClick、**不在 `<form>` 里**，所以可以这么放；
          // 表单内的提交按钮必须留在正文里（理由写在 Sheet.tsx 的 footer 注释上）。
          footer={
            <div className="flex gap-2">
              <button
                type="button"
                className="btn-primary flex-1"
                disabled={!raw || busy}
                onClick={save}
              >
                {busy ? '处理中…' : '保存到影集'}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>
                取消
              </button>
            </div>
          }
        >
          {/* 选图 / 预览 */}
          {raw ? (
            <div className="relative overflow-hidden rounded-lg border border-line/70">
              <img src={raw} alt="待上传" className="block w-full" />
              <button
                type="button"
                onClick={() => setRaw('')}
                className="absolute right-2 top-2 rounded-md bg-ink/60 px-2 py-1 text-[0.6875rem] text-white backdrop-blur-sm"
              >
                重新选择
              </button>
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="glass flex w-full flex-col items-center rounded-lg border border-dashed border-line px-4 py-8 transition hover:border-moss/40"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-moss/10 text-moss">
                  <IconCamera className="h-5 w-5" />
                </span>
                <span className="mt-2.5 text-[0.84375rem] font-medium text-ink">选择照片</span>
                <span className="mt-1 text-[0.71875rem] text-muted">会自动压缩到 1920px 以内</span>
              </button>
              <button type="button" className="btn-ghost mt-2 w-full" onClick={useSample}>
                使用示例照片（演示用）
              </button>
            </>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => pick(e.target.files?.[0])}
          />

          {/* 表单 */}
          <div className="mt-4 flex flex-col gap-3">
            <label>
              <span className="label">拍摄地点</span>
              <input
                className="field"
                placeholder="例如：市廉洁教育基地 清风广场"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
              />
            </label>

            <label>
              <span className="label">一句话说明</span>
              <textarea
                className="field min-h-[72px] resize-y leading-relaxed"
                placeholder="这张照片记下了什么？"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
              />
            </label>

            <label>
              <span className="label">关键词（用空格或逗号分隔，最多 6 个）</span>
              <input
                className="field"
                placeholder="榜样 家风 警示"
                value={keywords}
                onChange={(e) => setKeywords(e.target.value)}
              />
            </label>

            <label>
              <span className="label">关联实践路线（可选）</span>
              <select
                className="field"
                value={routeId}
                onChange={(e) => {
                  setRouteId(e.target.value)
                  setCheckpointId('')
                }}
              >
                <option value="">不关联</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </label>

            {linkedRoute && (
              <label>
                <span className="label">对着哪个点位拍的（可选）</span>
                <select
                  className="field"
                  value={checkpointId}
                  onChange={(e) => setCheckpointId(e.target.value)}
                >
                  <option value="">不指定</option>
                  {linkedRoute.checkpoints.map((cp) => (
                    <option key={cp.id} value={cp.id}>
                      {cp.order}. {cp.name}
                    </option>
                  ))}
                </select>
                <span className="mt-1 block text-[0.6875rem] leading-relaxed text-pale">
                  指定点位后，这张照片会出现在那条路线的「回看这条路」时间轴里。
                </span>
              </label>
            )}
          </div>

          <p className="mt-3 text-[0.6875rem] leading-relaxed text-pale">
            保存时会自动在右下角烧录「时间 · 地点」水印，照片上传到服务器保存。
          </p>
        </Sheet>
      )}
    </div>
  )
}
