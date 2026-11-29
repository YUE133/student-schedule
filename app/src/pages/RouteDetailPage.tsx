import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import PageHeader from '@/components/PageHeader'
import RouteMap from '@/components/RouteMap'
import NavSheet from '@/components/NavSheet'
import Sheet from '@/components/Sheet'
import {
  IconCheck,
  IconClock,
  IconNavigation,
  IconPin,
  IconSparkle,
} from '@/components/Icons'
import { useRouteStore } from '@/store/useRouteStore'
import type { Checkpoint } from '@/types'
import { fmtDateTime } from '@/utils/date'
import { POINT_RULES } from '@/utils/points'

function timeLabel(iso?: string): string {
  if (!iso) return ''
  return fmtDateTime(iso).slice(5)
}

/**
 * 带真实坐标的点位。
 * 写成类型谓词而不是普通布尔函数 —— 否则 filter/find 之后 `lat` 仍是
 * `number | undefined`，拼导航 URL 时过不了类型检查。
 */
type Located = Checkpoint & { lat: number; lng: number }
const isLocated = (c: Checkpoint): c is Located => c.lat !== undefined && c.lng !== undefined

export default function RouteDetailPage() {
  const { id = '' } = useParams()
  const route = useRouteStore((s) => s.routes.find((r) => r.id === id))
  const checkIn = useRouteStore((s) => s.checkIn)

  const [active, setActive] = useState('')
  const [quizFor, setQuizFor] = useState<Checkpoint | null>(null)
  const [chosen, setChosen] = useState<number | null>(null)
  const [wrong, setWrong] = useState(false)
  const [justDone, setJustDone] = useState('')
  // 导航弹层。navFrom 只在「继续走下一站」时给 —— 那时起点是刚打完卡的点位
  const [navFor, setNavFor] = useState<Checkpoint | null>(null)
  const [navFrom, setNavFrom] = useState<Checkpoint | undefined>(undefined)

  if (!route) {
    return (
      <div className="animate-rise">
        <PageHeader title="路线不存在" back="/routes" />
        <p className="card py-12 text-center text-[0.8125rem] text-muted">该路线可能已被删除</p>
      </div>
    )
  }

  const total = route.checkpoints.length
  const done = route.checkpoints.filter((c) => c.checkedIn).length
  const complete = done === total && total > 0

  // 按顺序排好，导航要用「下一站」和「上一站」的概念
  const ordered = [...route.checkpoints].sort((a, b) => a.order - b.order)
  const located = ordered.filter(isLocated)

  // 下一站 = 还没打卡、且带坐标的最近一个点位
  const nextStop = located.find((c) => !c.checkedIn)
  // 走完了就从头再走；没走完又没有可导航的点位，则整条入口不渲染
  const navStop = nextStop ?? (complete ? located[0] : undefined)
  // 刚打完卡的最后一个点位 —— 学生此刻十有八九就在那儿，用它当起点选出行方式
  const doneLocated = located.filter((c) => c.checkedIn)
  const lastDone = doneLocated.length ? doneLocated[doneLocated.length - 1] : undefined

  // 当前在地图上选中的点位（用于地图下方那行快捷导航）
  const activeCp = route.checkpoints.find((c) => c.id === active)

  const openQuiz = (cp: Checkpoint) => {
    setNavFor(null)
    setQuizFor(cp)
    setChosen(null)
    setWrong(false)
  }

  /** 打开导航弹层。和问答弹层互斥，避免两个遮罩叠在一起 */
  const openNav = (cp: Checkpoint, from?: Checkpoint) => {
    setQuizFor(null)
    setNavFrom(from)
    setNavFor(cp)
  }

  const choose = async (i: number) => {
    if (!quizFor || chosen !== null) return
    setChosen(i)
    if (i === quizFor.quiz.answerIndex) {
      // 答案由服务端再判一次，分也在那边结算（答错/重复打卡都不会给分）
      const r = await checkIn(route.id, quizFor.id, i)
      setJustDone(quizFor.id)
      window.setTimeout(() => {
        setQuizFor(null)
        setChosen(null)
        setJustDone('')
        if (r?.routeDone) setActive(route.checkpoints[route.checkpoints.length - 1]?.id ?? '')
      }, 1100)
    } else {
      setWrong(true)
    }
  }

  return (
    <div className="animate-rise">
      <PageHeader title={route.title} subtitle={route.desc} back="/routes" />

      {/* 概览 */}
      <section className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[0.75rem] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <IconPin className="h-4 w-4" />
          {route.origin} → {route.destination}
        </span>
        <span>全程约 {route.distanceKm} 公里</span>
        <span className="inline-flex items-center gap-1.5">
          <IconCheck className="h-4 w-4" />
          {done} / {total} 个点位已打卡
        </span>
      </section>

      {/* 路线级导航入口。用 btn-ghost 而不是 btn-primary —— 主行动是「打卡」，
          导航不能抢视觉权重。没有带坐标的点位就整条不渲染。 */}
      {navStop && (
        <div className="mb-3">
          <button
            type="button"
            onClick={() => openNav(navStop, complete ? undefined : lastDone)}
            className="btn-ghost w-full border-moss/30 text-moss"
          >
            <IconNavigation className="h-4 w-4" />
            {complete
              ? `再走一遍 · 从「${navStop.name}」开始`
              : `导航到下一站 · ${navStop.name}`}
          </button>
          <p className="mt-1.5 text-[0.6875rem] leading-relaxed text-muted">
            手机上会唤起高德或百度地图；这条路线是参观路线，到了门口就能打卡。
          </p>
        </div>
      )}

      <div className="grid gap-3 wide:grid-cols-[1.15fr_1fr] wide:items-start">
        {/* 地图 */}
        <section>
          <RouteMap
            checkpoints={route.checkpoints}
            activeId={active || quizFor?.id}
            onSelect={setActive}
          />

          {/* 在示意地图上点一个点，顺手就能导航过去 —— 这条动线最实用 */}
          {activeCp && isLocated(activeCp) && (
            <button
              type="button"
              onClick={() => openNav(activeCp)}
              className="btn-ghost mt-2 w-full border-moss/30 text-moss"
            >
              <IconNavigation className="h-4 w-4" />
              {activeCp.name} · 导航到这里
            </button>
          )}

          {done > 0 && (
            <Link
              to={`/routes/${route.id}/playback`}
              className="btn-ghost mt-2 w-full border-moss/30 text-moss"
            >
              <IconSparkle className="h-4 w-4" />
              回看这条路 · 已记录 {done} 个点位
            </Link>
          )}
        </section>

        {/* 点位列表 */}
        <section className="flex flex-col gap-2">
          {complete && (
            <div className="rounded-card border border-moss/30 bg-moss/[.06] px-4 py-3">
              <p className="text-[0.8125rem] font-medium text-moss">这条路线已经走完了</p>
              <p className="mt-1 text-[0.71875rem] leading-relaxed text-muted">
                可以再走一遍，也可以换一条路线。
              </p>
            </div>
          )}

          {[...route.checkpoints]
            .sort((a, b) => a.order - b.order)
            .map((cp) => {
              const isActive = cp.id === active
              return (
                <div
                  key={cp.id}
                  onClick={() => setActive(cp.id)}
                  className={`card cursor-pointer p-3.5 transition ${
                    isActive ? 'border-moss/40 bg-moss/[.04]' : ''
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border-2 text-[0.71875rem] font-bold ${
                        cp.checkedIn
                          ? 'border-moss bg-moss text-white'
                          : 'border-line bg-white text-muted'
                      }`}
                    >
                      {cp.checkedIn ? '✓' : cp.order}
                    </span>

                    <div className="min-w-0 flex-1">
                      <h3 className="truncate text-[0.84375rem] font-medium text-ink">{cp.name}</h3>
                      {cp.checkedIn && cp.checkedAt ? (
                        <p className="mt-0.5 inline-flex items-center gap-1 text-[0.6875rem] text-muted">
                          <IconClock className="h-3 w-3" />
                          已打卡 · {timeLabel(cp.checkedAt)}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-[0.6875rem] text-muted">
                          到达后打卡 · 答对问题得 {POINT_RULES.checkin.value + POINT_RULES.quiz.value} 分
                        </p>
                      )}
                    </div>

                    {!cp.checkedIn && (
                      <button
                        type="button"
                        className="btn-primary !px-3 !py-1.5 shrink-0 text-[0.75rem]"
                        onClick={(e) => {
                          e.stopPropagation()
                          openQuiz(cp)
                        }}
                      >
                        打卡
                      </button>
                    )}
                  </div>

                  {/* 导航入口放第二行 —— 手机上「点位名 + 打卡按钮」同排已经很挤。
                      没采到坐标的点位整行不渲染：隐藏比禁用安全，禁用一个按钮
                      会诱导用户去点，然后困惑于为什么没反应。 */}
                  {isLocated(cp) && (
                    <div className="mt-2.5 flex items-center gap-2 border-t border-line/50 pt-2.5">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          openNav(cp)
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-white/60 px-2.5 py-1 text-[0.71875rem] text-ink transition hover:border-moss/40 hover:text-moss"
                      >
                        <IconNavigation className="h-3.5 w-3.5" />
                        导航到这里
                      </button>
                      {cp.coordSource === 'estimated' && (
                        <span
                          className="tag bg-faint text-muted"
                          title="该坐标按地名推定，与实地可能有偏差"
                          aria-label="该坐标按地名推定，与实地可能有偏差"
                        >
                          推定
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
        </section>
      </div>

      {/* ── 导航弹层（选高德 / 百度）── */}
      <NavSheet
        target={navFor}
        from={navFrom}
        onClose={() => {
          setNavFor(null)
          setNavFrom(undefined)
        }}
      />

      {/* ── 点位问答弹层 ── */}
      {quizFor && (
        <Sheet
          subtitle={`${quizFor.name} · 打卡问答`}
          title={quizFor.quiz.question}
          onClose={() => setQuizFor(null)}
        >
          <ul className="flex flex-col gap-2">
            {quizFor.quiz.options.map((opt, i) => {
              const isAnswer = i === quizFor.quiz.answerIndex
              const picked = chosen === i
              const state = chosen === null ? 'idle' : picked ? (isAnswer ? 'right' : 'wrong') : isAnswer && wrong ? 'right' : 'dim'
              return (
                <li key={opt}>
                  <button
                    type="button"
                    disabled={chosen !== null}
                    onClick={() => choose(i)}
                    className={`w-full rounded-lg border px-3.5 py-2.5 text-left text-[0.8125rem] transition ${
                      state === 'right'
                        ? 'border-moss bg-moss/10 text-moss'
                        : state === 'wrong'
                          ? 'border-cinnabar bg-cinnabar/10 text-cinnabar'
                          : state === 'dim'
                            ? 'border-line/60 bg-white/40 text-pale'
                            : 'border-line/70 bg-white/60 text-ink hover:border-moss/40'
                    }`}
                  >
                    <span className="mr-2 text-[0.71875rem] text-muted">
                      {String.fromCharCode(65 + i)}
                    </span>
                    {opt}
                  </button>
                </li>
              )
            })}
          </ul>

          {wrong && chosen !== null && (
            <p className="mt-3 text-[0.75rem] text-cinnabar">
              答错了，正确答案已标出。看过解析再试一次。
            </p>
          )}

          {justDone === quizFor.id && (
            <p className="mt-3 inline-flex items-center gap-1.5 text-[0.78125rem] text-moss">
              <IconCheck className="h-4 w-4" />
              打卡成功，已记录到实践档案
            </p>
          )}
        </Sheet>
      )}
    </div>
  )
}
