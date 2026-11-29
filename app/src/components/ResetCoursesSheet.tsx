import { useState } from 'react'
import Sheet from '@/components/Sheet'
import { useModeStore } from '@/data/mode'
import { useCourseStore } from '@/store/useCourseStore'
import { useUserStore } from '@/store/useUserStore'
import { useToastStore } from '@/store/useToastStore'

/**
 * 重置课表 —— 学生自助的确认抽屉。
 *
 * ## 为什么用 Sheet 而不是 window.confirm
 *
 * 这件操作最要紧的一句是「**积分不收回**」，还要把「课程 N 门 · 打卡 N 次」列出来。
 * window.confirm 只有一行纯文本，装不下这些 —— 而恰恰是最在意积分的人，
 * 最可能因为不知道分会不会掉而不敢点。
 *
 * ## 为什么**不**敲字确认
 *
 * 破坏面分三档（分档原则写在 AdminContentPage 的 confirmDelete 注释里）：
 * 注销账号最重，敲登录名；删后台账号次之，也敲字；**清自己的课表最轻** ——
 * 数据是自己的、随时能重新导入、也不掉分，再让人敲一遍只会把「敲字」这个动作
 * 练成肌肉记忆，等真要删账号时反而麻木。所以这里是「说清后果 + 一次确认」。
 *
 * ⚠️ 调用方有两处：原生壳的 SettingsPage 和网页版的 ProfilePage —— 那两页是
 *    平行的两套壳子，共用这一个组件，**别在一处复制一份正文**。
 */
export default function ResetCoursesSheet({ onClose }: { onClose: () => void }) {
  const courses = useCourseStore((s) => s.courses)
  const resetCourses = useCourseStore((s) => s.resetCourses)
  const mode = useModeStore((s) => s.mode)
  const isDemo = useUserStore((s) => s.isDemo)
  const push = useToastStore((s) => s.push)
  const [busy, setBusy] = useState(false)

  // 打卡次数从课程行上的 checkedDates 现算 —— 云端的 GET /api/courses 也带这个字段，
  // 两个模式口径一致。⚠️ 这里**不含**路线打卡（那是另一条线，重置课表不动它）。
  const checkins = courses.reduce((n, c) => n + (c.checkedDates?.length ?? 0), 0)
  const empty = courses.length === 0

  async function submit() {
    if (busy || empty) return
    setBusy(true)
    // 先记下条数：await 之后 store 已经清空了，再读就是 0
    const n = courses.length
    const done = await resetCourses()
    if (done) {
      push(`已清空课表，共 ${n} 门课程。积分不受影响`, 'ok')
      onClose()
      return
    }
    // 失败原因已由 store 里的 guarded 弹过 toast，解锁按钮、留在抽屉里让用户重试即可
    setBusy(false)
  }

  return (
    <Sheet title="重置课表" onClose={onClose} busy={busy}>
      <div className="rounded-lg border border-cinnabar/30 bg-cinnabar/[.06] px-3.5 py-3 text-[0.75rem] leading-relaxed">
        <p className="font-medium text-cinnabar">课表会清成空白，一条课程都不剩，不能恢复。</p>
        <p className="mt-1.5 text-muted">
          课程、打卡记录、课表导入记录会一起清掉。
          <span className="font-medium text-ink">已经拿到的积分不会收回</span>
          ，等级、影集、善举也都不受影响。
        </p>
      </div>

      <div className="mt-3 rounded-lg border border-line/70 bg-white/50 px-3 py-2.5">
        <p className="text-[0.75rem] font-medium text-ink">本次会清掉</p>
        <p className="mt-1.5 text-[0.71875rem] tabular-nums text-muted">
          课程 {courses.length} 门 · 打卡 {checkins} 次 · 课表导入记录一并清掉
        </p>
        <p className="mt-2 border-t border-line/60 pt-2 text-[0.6875rem] leading-relaxed text-pale">
          {mode === 'local'
            ? '这些数据只存在这台设备上，清掉之后换设备也找不回。'
            : '只清你自己这一份，其他账号不受影响。'}
        </p>
      </div>

      {/* 演示账号的课表是演示动线的数据源。不拦着不让清（清了随时能恢复），
          但得告诉用户恢复入口在哪，免得以为演示就这么废了 */}
      {isDemo && (
        <p className="mt-3 text-[0.6875rem] leading-relaxed text-moss">
          这是演示账号。清空之后，可以用「我的」页的「重置演示数据」把演示课表装回来。
        </p>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          className="btn flex-1 bg-cinnabar text-white hover:bg-cinnabar/90"
          disabled={busy || empty}
          onClick={() => void submit()}
        >
          {busy ? '正在清空…' : empty ? '课表已经是空的' : '清空课表'}
        </button>
        <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>
          取消
        </button>
      </div>
    </Sheet>
  )
}
