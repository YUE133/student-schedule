import { Link } from 'react-router-dom'
import EmptyState from '@/components/EmptyState'
import PageHeader from '@/components/PageHeader'
import { IconArrowRight, IconPlus, IconShield } from '@/components/Icons'
import { useModeStore } from '@/data/mode'
import { useDeedStore } from '@/store/useDeedStore'
import type { Deed, DeedStatus, DeedType } from '@/types'
import { POINT_RULES } from '@/utils/points'

const TYPE_STYLE: Record<DeedType, string> = {
  助人为乐: 'bg-moss/10 text-moss',
  拾金不昧: 'bg-moss/10 text-moss',
  志愿服务: 'bg-moss/10 text-moss',
  廉洁自律: 'bg-cinnabar/10 text-cinnabar',
  其他: 'bg-line/50 text-muted',
}

const STATUS_STYLE: Record<DeedStatus, string> = {
  待审核: 'bg-ink/[.07] text-ink',
  已通过: 'bg-moss/12 text-moss',
  未通过: 'bg-cinnabar/10 text-cinnabar',
}

function DeedCard({ deed }: { deed: Deed }) {
  return (
    <article className="card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`tag ${TYPE_STYLE[deed.type]}`}>{deed.type}</span>
        <span className={`tag ${STATUS_STYLE[deed.status]}`}>{deed.status}</span>
        <span className="text-[0.6875rem] text-muted">
          {deed.date} · {deed.place}
        </span>
      </div>

      <p className="mt-2.5 text-[0.8125rem] leading-relaxed text-ink">{deed.description}</p>

      {(deed.relatedCourseTitle || deed.relatedRouteTitle || deed.witness) && (
        <p className="mt-2 text-[0.71875rem] leading-relaxed text-muted">
          {deed.relatedCourseTitle && <>关联课程：{deed.relatedCourseTitle}　</>}
          {deed.relatedRouteTitle && <>关联路线：{deed.relatedRouteTitle}　</>}
          {deed.witness && <>见证人：{deed.witness}</>}
        </p>
      )}

      {/* ⚠️ 这里原来有个「模拟审核通过」按钮（学生自己给自己盖通过、拿 20 分）。
          已按需求整个去掉，审核只在管理后台做 —— 学生端连调它的 api 方法都没有了。 */}
      <div className="mt-3 border-t border-line/60 pt-2.5">
        <span className="text-[0.71875rem] text-muted">
          {deed.status === '已通过'
            ? `已计入 ${deed.points} 分`
            : deed.status === '待审核'
              ? `等待管理员审核，通过后计 ${deed.points} 分`
              : `未通过，不计分`}
        </span>
      </div>
    </article>
  )
}

export default function DeedsPage() {
  const deeds = useDeedStore((s) => s.deeds)
  const mode = useModeStore((s) => s.mode)

  const passed = deeds.filter((d) => d.status === '已通过').length
  const pending = deeds.filter((d) => d.status === '待审核').length

  return (
    <div className="animate-rise">
      <PageHeader
        title="好人好事"
        subtitle={`累计记录 ${deeds.length} 条 · 已通过 ${passed} 条${
          pending ? ` · 待审核 ${pending} 条` : ''
        }`}
        action={
          <Link to="/deeds/new" className="btn-primary">
            <IconPlus className="h-4 w-4" />
            记录
          </Link>
        }
      />

      {deeds.length === 0 ? (
        <EmptyState
          title="还没有记录"
          desc="把做过的一件小事记下来。事情不用大，写清楚时间、地点和经过就好。"
          action={
            <Link to="/deeds/new" className="btn-primary">
              记录第一件
              <IconArrowRight className="h-4 w-4" />
            </Link>
          }
        />
      ) : (
        <div className="flex flex-col gap-3">
          {deeds.map((d) => (
            <DeedCard key={d.id} deed={d} />
          ))}
        </div>
      )}

      <div className="mt-4 flex items-start gap-2.5 rounded-card border border-line/70 bg-white/50 px-3.5 py-3">
        <IconShield className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
        <p className="text-[0.6875rem] leading-relaxed text-muted">
          {/* 本地存储没有管理员可审，提交即计分 —— 这句说明必须跟着模式走，
              不然用户会一直等一个永远不会到来的「审核通过」 */}
          {mode === 'local'
            ? `当前是「仅本机存储」，记录直接计入积分（每条 ${POINT_RULES.deed.value} 分），且只保存在这台设备上。记录应当真实。`
            : `提交后由管理员在管理后台审核（学生端不能自行审核），通过后计入积分（每条 ${POINT_RULES.deed.value} 分）。记录应当真实，弄虚作假一经发现将撤销全部积分。`}
        </p>
      </div>
    </div>
  )
}
