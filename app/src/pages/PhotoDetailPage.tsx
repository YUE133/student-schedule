import { Link, useNavigate, useParams } from 'react-router-dom'
import PageHeader from '@/components/PageHeader'
import { IconArrowRight, IconClock, IconPin, IconRoute, IconShield, IconTrash } from '@/components/Icons'
import { usePhotoStore } from '@/store/usePhotoStore'
import { goBack } from '@/utils/back'
import { fmtDateTime } from '@/utils/date'

export default function PhotoDetailPage() {
  const { id = '' } = useParams()
  const nav = useNavigate()
  const photo = usePhotoStore((s) => s.photos.find((p) => p.id === id))
  const removePhoto = usePhotoStore((s) => s.removePhoto)

  if (!photo) {
    return (
      <div className="animate-rise">
        <PageHeader title="照片不存在" back="/photos" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">这张照片可能已被删除</p>
      </div>
    )
  }

  return (
    <div className="animate-rise">
      <PageHeader title="照片详情" back="/photos" />

      <div className="grid gap-3 wide:grid-cols-[1.4fr_1fr] wide:items-start">
        <section className="overflow-hidden rounded-card border border-line/70 bg-white/60">
          <img src={photo.dataUrl} alt={photo.caption} className="block w-full" />
        </section>

        <section className="flex flex-col gap-3">
          <div className="card p-4">
            <p className="text-[0.875rem] font-medium leading-relaxed text-ink">{photo.caption}</p>

            {photo.keywords.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {photo.keywords.map((k) => (
                  <span key={k} className="tag bg-moss/10 text-moss">
                    {k}
                  </span>
                ))}
              </div>
            )}

            <dl className="mt-3.5 flex flex-col gap-2 border-t border-line/60 pt-3 text-[0.75rem]">
              <div className="flex items-center gap-2 text-muted">
                <IconClock className="h-4 w-4 shrink-0" />
                <span className="text-ink">{fmtDateTime(photo.takenAt)}</span>
              </div>
              <div className="flex items-center gap-2 text-muted">
                <IconPin className="h-4 w-4 shrink-0" />
                <span className="text-ink">{photo.placeName}</span>
              </div>
              {photo.watermarked && (
                <div className="flex items-center gap-2 text-muted">
                  <IconShield className="h-4 w-4 shrink-0" />
                  <span>已加注时间地点水印</span>
                </div>
              )}
            </dl>
          </div>

          {photo.routeId && (
            <Link
              to={`/routes/${photo.routeId}`}
              className="card flex items-center gap-3 border-moss/25 bg-moss/[.04] p-3.5 transition hover:border-moss/45"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-moss/12 text-moss">
                <IconRoute className="h-[18px] w-[18px]" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[0.6875rem] text-moss">关联实践路线</p>
                <p className="mt-0.5 truncate text-[0.8125rem] font-medium text-ink">
                  {photo.routeTitle}
                </p>
              </div>
              <IconArrowRight className="h-4 w-4 shrink-0 text-moss/60" />
            </Link>
          )}

          <button
            type="button"
            className="btn-ghost text-cinnabar"
            onClick={async () => {
              if (!window.confirm('确定删除这张照片？')) return
              if (await removePhoto(photo.id)) goBack(nav, '/photos')
            }}
          >
            <IconTrash className="h-4 w-4" />
            删除照片
          </button>
        </section>
      </div>
    </div>
  )
}
