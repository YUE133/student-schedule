import { useState } from 'react'
import { ApiError } from '@/api/http'
import ClassPicker, { type ClassSelection } from '@/components/ClassPicker'
import Sheet from '@/components/Sheet'
import { useUserStore } from '@/store/useUserStore'

/**
 * 编辑个人资料：姓名 / 学号 / 学院 / 专业 / 班级。
 *
 * 壳子是共用的 `Sheet`，本文件只管内容与提交逻辑（同 DeleteAccountSheet）。
 *
 * ⚠️ **姓名是唯一必填项**。班级和学院都可能「还没有」—— 学校还没建班、转专业中、
 *    新生还没分班。把这些做成必填等于把人锁死在资料页外面，而这三样本来就是
 *    注册时可跳过的。
 *
 * ⚠️ **学院/专业跟着班级走**。选了班级，值取班级的学院和专业（后端也是
 *    这么存的：选班级时忽略客户端送来的 college/major）。三级选择器里改学院
 *    或专业会清空已选班级，所以不存在「改了却保存回去」的错觉。
 */

interface Props {
  onClose: () => void
}

export default function EditProfileSheet({ onClose }: Props) {
  const profile = useUserStore((s) => s.profile)
  const name = useUserStore((s) => s.name)
  const updateProfile = useUserStore((s) => s.updateProfile)

  const [displayName, setDisplayName] = useState(name)
  const [studentNo, setStudentNo] = useState(profile.studentNo)
  const [classSel, setClassSel] = useState<ClassSelection>({
    classId: profile.classId,
    college: profile.college,
    major: profile.major,
    cls: null,
  })
  /** 班级列表还没加载出来时，用资料里的级数/班号兜一个能看的说明 */
  const fallbackClassLabel =
    classSel.classId &&
    classSel.classId === profile.classId &&
    profile.gradeNo != null &&
    profile.classNo != null
      ? `${profile.gradeNo} 级 ${profile.classNo} 班`
      : ''

  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const canSubmit = displayName.trim().length > 0 && !busy

  async function submit() {
    if (!canSubmit) return
    setBusy(true)
    setErr('')
    try {
      await updateProfile({
        displayName: displayName.trim(),
        studentNo: studentNo.trim(),
        classId: classSel.classId,
        // 选了班级就不送自填的学院/专业 —— 后端本来就以班级的为准
        college: classSel.classId ? '' : classSel.college,
        major: classSel.classId ? '' : classSel.major,
      })
      onClose()
    } catch (e) {
      // 学号撞车（409）这类错误要贴着表单显示，不能弹个 toast 就走 ——
      // 人还得留在这一页改。所以不用 guarded()，自己接住。
      setErr(e instanceof ApiError ? e.message : '保存失败，请稍后重试')
      setBusy(false)
    }
  }

  return (
    <Sheet title="个人资料" subtitle="班级与学院用于分班管理" onClose={onClose} busy={busy} dismissible>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-col gap-3"
      >
        <label>
          <span className="label">姓名</span>
          <input
            className="field"
            value={displayName}
            disabled={busy}
            placeholder="显示在页面上，例如：张三"
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </label>

        <label>
          <span className="label">学号</span>
          <input
            className="field"
            value={studentNo}
            disabled={busy}
            placeholder="例如：2025001"
            onChange={(e) => setStudentNo(e.target.value)}
          />
        </label>

        <ClassPicker
          value={classSel}
          disabled={busy}
          emptyLabel="未选班级"
          fallbackClassLabel={fallbackClassLabel}
          onChange={setClassSel}
        />

        {err && <p className="text-[0.75rem] leading-relaxed text-cinnabar">{err}</p>}

        <div className="mt-1 flex justify-end gap-2">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button type="submit" className="btn-primary" disabled={!canSubmit}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
