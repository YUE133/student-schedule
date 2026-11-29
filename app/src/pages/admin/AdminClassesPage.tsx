import { useState } from 'react'
import { adminApi, type AdminClass } from '@/api/admin'
import PageHeader from '@/components/PageHeader'
import { IconEdit, IconPlus, IconTrash } from '@/components/Icons'
import { COLLEGE_NAMES, majorsOf } from '@/data/catalog'
import { guarded } from '@/store/guard'
import { useToastStore } from '@/store/useToastStore'
import { classLabelOf } from '@/utils/classLabel'
import { useAdminList } from './useAdminList'
import { ListState, Segments, Sheet } from './ui'

/**
 * 班级管理。
 *
 * 班级不是一段自由文本 —— 它是**班级管理员的权限边界**（`users.class_id` 外键），
 * 所以只能在这儿预建，学生从列表里选（注册页 / 个人资料页的 ClassPicker）。
 *
 * 班级的结构是「学院 + 专业 + 级数 + 班号」，**没有班级名**。
 * 唯一键是这四元组，不是拼出来的编号 —— 「25 级 1 班」和「2 级 51 班」拼出来
 * 都是 251，不同学院/专业也可以各有自己的「25 级 1 班」。
 *
 * ⚠️ 全校预建了两千多个班（41 专业 × 25/26 级 × 30 班），**不能一次平铺**：
 *    列表按「学院 → 专业」折叠成 `<details>`，展开哪个专业才渲染哪个专业的 60 行。
 *    学院筛选条来自静态目录，暂时没有班级的学院也能筛到（显示空状态）。
 */
export default function AdminClassesPage() {
  const list = useAdminList<AdminClass>(adminApi.classes)

  /** 学院筛选（分区标签）。空串 = 全部 */
  const [college, setCollege] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [editFor, setEditFor] = useState<AdminClass | null>(null)
  const [delFor, setDelFor] = useState<AdminClass | null>(null)

  // 筛选条用静态目录的 10 个学院（库里暂时一个班都没有的学院也要能筛到），
  // 后面再补上历史数据里出现过的、目录之外的学院名
  const extraColleges = [...new Set(list.items.map((c) => c.college))]
    .filter((c) => !COLLEGE_NAMES.includes(c))
    .sort((a, b) => a.localeCompare(b, 'zh-CN'))
  const colleges = [...COLLEGE_NAMES, ...extraColleges]
  const options = [{ k: '', label: '全部学院' }, ...colleges.map((c) => ({ k: c, label: c }))]

  const shown = college ? list.items.filter((c) => c.college === college) : list.items

  // 学院 → 专业分组。专业用 Map 的插入序（后端已按学院/专业/级班排好），
  // 空专业归到「未设置专业」一档
  const groups: { college: string; majors: { major: string; items: AdminClass[] }[] }[] = []
  for (const col of colleges) {
    const collegeItems = shown.filter((x) => x.college === col)
    if (collegeItems.length === 0) continue
    const majorMap = new Map<string, AdminClass[]>()
    for (const c of collegeItems) {
      const key = c.major || ''
      const arr = majorMap.get(key)
      if (arr) arr.push(c)
      else majorMap.set(key, [c])
    }
    groups.push({
      college: col,
      majors: [...majorMap.entries()].map(([major, items]) => ({ major, items })),
    })
  }

  return (
    <div className="animate-rise">
      <PageHeader
        title="班级管理"
        subtitle={
          list.loading
            ? '正在读取…'
            : `${college ? `筛出 ${shown.length}` : `共 ${list.total}`} 个班级 · 学生注册时从这里选`
        }
      />

      {/* ── 筛选栏（分区标签） ── */}
      <div className="flex flex-wrap items-center gap-2">
        <Segments value={college} onChange={setCollege} options={options} />
        <button
          type="button"
          className="btn-ghost ml-auto"
          onClick={() => setCreateOpen(true)}
        >
          <IconPlus className="h-3.5 w-3.5" />
          新建班级
        </button>
      </div>

      <ListState
        list={list}
        emptyTitle={college ? '这个学院下还没有班级' : '还没有班级'}
        emptyDesc="新建之后，学生就能在注册页和个人资料里选到它。"
      >
        {() =>
          groups.length === 0 ? (
            <div className="mt-4 rounded-card border border-dashed border-line px-4 py-6 text-center text-[0.75rem] text-muted">
              这个学院下还没有班级。
            </div>
          ) : (
            <div className="mt-4 flex flex-col gap-4">
              {groups.map((g) => (
                <section key={g.college}>
                  {/* 组标题只在「全部学院」时显示 —— 筛了某一个学院之后，
                      这一行和上面的段控说的是同一件事 */}
                  {!college && (
                    <h2 className="mb-2 flex items-baseline gap-2">
                      <span className="text-[0.8125rem] font-medium text-ink">{g.college}</span>
                      <span className="text-[0.6875rem] text-pale">
                        {g.majors.reduce((n, m) => n + m.items.length, 0)} 个班
                      </span>
                    </h2>
                  )}
                  <div className="flex flex-col gap-2">
                    {g.majors.map((m) => (
                      <details key={m.major || '(none)'} className="card overflow-hidden">
                        <summary className="flex cursor-pointer select-none items-baseline gap-2 px-3.5 py-3">
                          <span className="text-[0.8125rem] font-medium text-ink">
                            {m.major || '未设置专业'}
                          </span>
                          <span className="ml-auto text-[0.6875rem] tabular-nums text-pale">
                            {m.items.length} 个班
                          </span>
                        </summary>
                        <ul className="flex flex-col gap-2 px-3 pb-3">
                          {m.items.map((c) => (
                            <ClassRow
                              key={c.id}
                              cls={c}
                              onEdit={() => setEditFor(c)}
                              onRemove={() => setDelFor(c)}
                            />
                          ))}
                        </ul>
                      </details>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )
        }
      </ListState>

      {createOpen && <ClassSheet onClose={() => setCreateOpen(false)} onDone={list.reload} />}

      {editFor && (
        <ClassSheet target={editFor} onClose={() => setEditFor(null)} onDone={list.reload} />
      )}

      {delFor && (
        <RemoveClassSheet
          target={delFor}
          onClose={() => setDelFor(null)}
          onDone={async () => {
            setDelFor(null)
            await list.reload()
          }}
        />
      )}
    </div>
  )
}

/** 一个班级。所在学院/专业由外层的分组标题交代，这里只显示级班号 */
function ClassRow({
  cls,
  onEdit,
  onRemove,
}: {
  cls: AdminClass
  onEdit: () => void
  onRemove: () => void
}) {
  return (
    <li className="rounded-lg border border-line/70 bg-white/50 p-2.5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="text-[0.84375rem] font-medium text-ink">
          {cls.gradeNo} 级 {cls.classNo} 班
        </span>
        <span className="tag bg-paper text-muted">编号 {cls.code}</span>
        <span className="ml-auto text-[0.6875rem] tabular-nums text-pale">
          {cls.members} 名学生 · {cls.admins} 位班管
        </span>
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn-ghost" onClick={onEdit}>
          <IconEdit className="h-3.5 w-3.5" />
          编辑
        </button>
        <button type="button" className="btn-ghost text-cinnabar" onClick={onRemove}>
          <IconTrash className="h-3.5 w-3.5" />
          删除
        </button>
      </div>
    </li>
  )
}

/**
 * 新建 / 编辑班级。同一个表单：`target` 有值就是编辑。
 *
 * ⚠️ 级数与班号都按 **1~100 的整数**校验，前后端各一道（后端 api/admin.cjs 的
 *    gradeNoOf）。范围写死在这里是因为 users.class_id 指向它、而班级编号的
 *    拼接规则（级数 + 班号）只有在一位/两位数下才不会歧义 —— 这是当初
 *    定下来的结构，不是随便挑的上限。
 *
 * ⚠️ 学院/专业：学院来自静态目录（外加目标班级的历史值），专业随学院过滤。
 *    学院有专业时专业必填；继续教育学院没有专业，留空即可。
 */
function ClassSheet({
  target,
  onClose,
  onDone,
}: {
  target?: AdminClass
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const [gradeNo, setGradeNo] = useState(target ? String(target.gradeNo) : '')
  const [classNo, setClassNo] = useState(target ? String(target.classNo) : '')
  const [college, setCollege] = useState(target?.college ?? '')
  const [major, setMajor] = useState(target?.major ?? '')
  const [busy, setBusy] = useState(false)
  const push = useToastStore((s) => s.push)

  // 目录学院 + 目标班级的历史学院（学校改名前的旧值，编辑时要能原样保留）
  const collegeOptions = [...COLLEGE_NAMES]
  if (college && !collegeOptions.includes(college)) collegeOptions.push(college)

  // 专业：目录 + 目标班级的历史专业
  const majorOptions = college ? [...majorsOf(college)] : []
  if (major && !majorOptions.includes(major)) majorOptions.push(major)

  const g = Number(gradeNo)
  const c = Number(classNo)
  const gOk = Number.isInteger(g) && g >= 1 && g <= 100
  const cOk = Number.isInteger(c) && c >= 1 && c <= 100
  // 学院有专业时专业必填；没有专业的学院（继续教育学院）留空即可
  const majorOk = majorOptions.length === 0 || major.trim().length > 0
  const canSubmit = gOk && cOk && college.trim().length > 0 && majorOk && !busy

  function pickCollege(next: string) {
    setCollege(next)
    // 专业跟着学院走：旧专业不属于新学院就清空
    if (major && !majorsOf(next).includes(major)) setMajor('')
  }

  async function submit() {
    if (!canSubmit) return
    setBusy(true)
    try {
      const body = {
        gradeNo: g,
        classNo: c,
        college: college.trim(),
        major: majorOptions.length === 0 ? '' : major.trim(),
      }
      const done = target
        ? await guarded(() => adminApi.classPatch(target.id, body))
        : await guarded(() => adminApi.classCreate(body))
      if (!done) return
      const label = classLabelOf({ college: body.college, major: body.major, gradeNo: g, classNo: c })
      push(
        target ? `已更新 ${label}` : `已新建 ${label}，学生现在可以在注册页选到它了`,
        'ok',
      )
      await onDone()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      title={target ? '编辑班级' : '新建班级'}
      subtitle={target ? classLabelOf(target) : undefined}
      onClose={onClose}
      busy={busy}
      dismissible
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="flex flex-col gap-3"
      >
        <div>
          <span className="label">所属学院</span>
          <select
            className="field"
            value={college}
            disabled={busy}
            onChange={(e) => pickCollege(e.target.value)}
          >
            <option value="">请选择学院</option>
            {collegeOptions.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </div>

        <div>
          <span className="label">所属专业</span>
          {!college ? (
            <div className="rounded-lg border border-dashed border-line px-3 py-2 text-[0.71875rem] text-muted">
              请先选择学院
            </div>
          ) : majorOptions.length === 0 ? (
            <div className="rounded-lg border border-dashed border-line px-3 py-2 text-[0.71875rem] text-muted">
              该学院不设专业，不用选择。
            </div>
          ) : (
            <select
              className="field"
              value={major}
              disabled={busy}
              onChange={(e) => setMajor(e.target.value)}
            >
              <option value="">请选择专业</option>
              {majorOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          )}
        </div>

        {/*
          ⚠️ 两个输入框都用 type="number" + 1~100，而不是「一个框让人填 251」——
             251 反解不唯一（2 级 51 班也是 251），让人手填迟早会填出歧义的号。
        */}
        <label>
          <span className="label">级数</span>
          <input
            className="field"
            type="number"
            min={1}
            max={100}
            inputMode="numeric"
            placeholder="例如：25"
            value={gradeNo}
            disabled={busy}
            onChange={(e) => setGradeNo(e.target.value)}
          />
          <span className="mt-1 block text-[0.6875rem] text-pale">1~100 的整数，例如 25 表示 25 级</span>
        </label>

        <label>
          <span className="label">班号</span>
          <input
            className="field"
            type="number"
            min={1}
            max={100}
            inputMode="numeric"
            placeholder="例如：1"
            value={classNo}
            disabled={busy}
            onChange={(e) => setClassNo(e.target.value)}
          />
          <span className="mt-1 block text-[0.6875rem] text-pale">1~100 的整数</span>
        </label>

        {gOk && cOk && college && (
          <p className="rounded-lg border border-line/70 bg-white/50 px-3 py-2 text-[0.71875rem] text-muted">
            这个班的编号是{' '}
            <span className="font-medium tabular-nums text-ink">
              {g}
              {c}
            </span>
            。学生在注册页看到的是「{g} 级 {c} 班」。
          </p>
        )}

        <div className="mt-1 flex gap-2">
          <button type="submit" className="btn-primary flex-1" disabled={!canSubmit}>
            {busy ? '保存中…' : target ? '保存' : '新建'}
          </button>
          <button type="button" className="btn-ghost" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Sheet>
  )
}

/**
 * 删班级。
 *
 * ⚠️ **不删学生** —— 班里的人变回「未选班级」。正文必须写清这一点：
 *    管理员看到「删除 … · 25 级 1 班，15 名学生」时，第一反应是
 *    「会不会把这 15 个人删了」。
 *
 * 不敲字确认（对比删账号 / 清空课表）：这一步的破坏面是「学生的班级填回空白」，
 * 不是数据毁灭，而且改错了随时能把班建回来、把学生重新选上。
 */
function RemoveClassSheet({
  target,
  onClose,
  onDone,
}: {
  target: AdminClass
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const push = useToastStore((s) => s.push)
  const label = classLabelOf(target)

  async function submit() {
    if (busy) return
    setBusy(true)
    try {
      const done = await guarded(() => adminApi.classRemove(target.id))
      if (!done) return
      push(
        done.demoted > 0
          ? `已删除 ${label}，${done.demoted} 位班管已降回学生`
          : `已删除 ${label}`,
        'ok',
      )
      await onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="删除班级" onClose={onClose} busy={busy} dismissible>
      <div className="rounded-lg border border-cinnabar/30 bg-cinnabar/[.06] px-3.5 py-3 text-[0.75rem] leading-relaxed">
        <p className="font-medium text-cinnabar">学生不会被删除。</p>
        <p className="mt-1.5 text-muted">
          班里的 {target.members} 名学生只会变回「未选班级」，账号、课程、积分一切照旧。
          之后可以重新建班、让他们自己选回去。
        </p>
      </div>

      <p className="mt-3 text-[0.75rem] font-medium text-ink">{label}</p>

      <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-4 text-[0.71875rem] leading-relaxed text-muted">
        <li>
          这个班的{' '}
          <span className="font-medium text-ink">{target.admins} 位班级管理员会被降回学生</span>
          —— 否则会留下一个「不属于任何班」的班管，权限范围是空的。
        </li>
        <li>删除后这个班号会被释放，可以再建一个同学院、同专业、同级数班号的班。</li>
      </ul>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
        className="mt-4 flex gap-2"
      >
        <button
          type="submit"
          className="btn flex-1 bg-cinnabar text-white hover:bg-cinnabar/90"
          disabled={busy}
        >
          {busy ? '删除中…' : '删除这个班'}
        </button>
        <button type="button" className="btn-ghost" onClick={onClose}>
          取消
        </button>
      </form>
    </Sheet>
  )
}
