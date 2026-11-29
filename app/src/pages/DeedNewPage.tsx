import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import PageHeader from '@/components/PageHeader'
import { IconCheck } from '@/components/Icons'
import { useModeStore } from '@/data/mode'
import { useCourseStore } from '@/store/useCourseStore'
import { useDeedStore } from '@/store/useDeedStore'
import { useRouteStore } from '@/store/useRouteStore'
import type { DeedType } from '@/types'
import { goBack } from '@/utils/back'
import { fmtDate } from '@/utils/date'
import { POINT_RULES } from '@/utils/points'

const TYPES: DeedType[] = ['助人为乐', '拾金不昧', '志愿服务', '廉洁自律', '其他']

export default function DeedNewPage() {
  const nav = useNavigate()
  const submitDeed = useDeedStore((s) => s.submitDeed)
  const courses = useCourseStore((s) => s.courses)
  const routes = useRouteStore((s) => s.routes)
  const mode = useModeStore((s) => s.mode)

  const [date, setDate] = useState(fmtDate(new Date()))
  const [place, setPlace] = useState('')
  const [type, setType] = useState<DeedType>('助人为乐')
  const [desc, setDesc] = useState('')
  const [courseId, setCourseId] = useState('')
  const [routeId, setRouteId] = useState('')
  const [witness, setWitness] = useState('')
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)

  const canSubmit = place.trim().length > 0 && desc.trim().length >= 10

  async function submit() {
    if (!canSubmit || busy) return
    setBusy(true)
    try {
      const course = courses.find((c) => c.id === courseId)
      const route = routes.find((r) => r.id === routeId)
      const created = await submitDeed({
        date,
        place: place.trim(),
        type,
        description: desc.trim(),
        relatedCourseId: course?.id,
        relatedCourseTitle: course?.title,
        relatedRouteId: route?.id,
        relatedRouteTitle: route?.title,
        witness: witness.trim() || undefined,
      })
      // 提交失败时不要跳到「已提交」，提示条已经说明原因
      if (created) setDone(true)
    } finally {
      setBusy(false)
    }
  }

  if (done) {
    return (
      <div className="animate-rise">
        <PageHeader title="已提交" back="/deeds" />
        <div className="flex flex-col items-center rounded-card border border-moss/25 bg-moss/[.05] px-6 py-12 text-center">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-moss text-white">
            <IconCheck className="h-6 w-6" />
          </span>
          {/* 本地存储直接通过并计分，没有可等的审核 —— 文案跟着模式走 */}
          <p className="mt-4 text-[0.9375rem] font-medium text-ink">
            {mode === 'local' ? '记录已保存' : '记录已提交，等待审核'}
          </p>
          <p className="mt-2 max-w-xs text-[0.78125rem] leading-relaxed text-muted">
            {mode === 'local'
              ? `已计入 ${POINT_RULES.deed.value} 分，记录只保存在这台设备上。`
              : `审核通过后计入 ${POINT_RULES.deed.value} 分。可以在「好人好事」里查看进度。`}
          </p>
          <div className="mt-5 flex gap-2">
            <button type="button" className="btn-primary" onClick={() => goBack(nav, '/deeds')}>
              查看记录
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setDone(false)
                setPlace('')
                setDesc('')
                setWitness('')
              }}
            >
              再记一件
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="animate-rise">
      <PageHeader title="记录一件好事" subtitle="写清楚时间、地点和经过" back="/deeds" />

      <div className="card flex flex-col gap-3.5 p-4">
        <label>
          <span className="label">事情类型</span>
          <div className="flex flex-wrap gap-2">
            {TYPES.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setType(t)}
                className={`rounded-lg border px-3 py-1.5 text-[0.78125rem] transition ${
                  type === t
                    ? 'border-moss/40 bg-moss/10 font-medium text-moss'
                    : 'border-line/70 bg-white/60 text-muted hover:border-line'
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">日期</span>
            <input
              type="date"
              className="field"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label>
            <span className="label">地点</span>
            <input
              className="field"
              placeholder="例如：图书馆三楼自习区"
              value={place}
              onChange={(e) => setPlace(e.target.value)}
            />
          </label>
        </div>

        <label>
          <span className="label">
            经过（不少于 10 个字）
            <span className="ml-2 font-normal text-pale">{desc.trim().length} 字</span>
          </span>
          <textarea
            className="field min-h-[132px] resize-y leading-relaxed"
            placeholder="发生了什么？当时是怎么想的、怎么做的、结果如何？"
            value={desc}
            onChange={(e) => setDesc(e.target.value)}
          />
        </label>

        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className="label">关联课程（可选）</span>
            <select
              className="field"
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
            >
              <option value="">不关联</option>
              {courses
                .filter((c) => c.category !== '专业课')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
            </select>
          </label>
          <label>
            <span className="label">关联路线（可选）</span>
            <select className="field" value={routeId} onChange={(e) => setRouteId(e.target.value)}>
              <option value="">不关联</option>
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label>
          <span className="label">见证人（可选）</span>
          <input
            className="field"
            placeholder="当时在场的人，便于核实"
            value={witness}
            onChange={(e) => setWitness(e.target.value)}
          />
        </label>
      </div>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className="btn-primary flex-1"
          disabled={!canSubmit || busy}
          onClick={() => void submit()}
        >
          {busy ? '提交中…' : '提交审核'}
        </button>
        <button type="button" className="btn-ghost" onClick={() => goBack(nav, '/deeds')}>
          取消
        </button>
      </div>
      {!canSubmit && (
        <p className="mt-2 px-1 text-[0.6875rem] text-pale">
          填写地点，并把经过写到 10 个字以上，就可以提交了。
        </p>
      )}
    </div>
  )
}
