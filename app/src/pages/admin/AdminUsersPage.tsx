import { useEffect, useState, type FormEvent } from 'react'
import { RESET_ALL_PHRASE, adminApi, type AdminClass, type AdminUser } from '@/api/admin'
import PageHeader from '@/components/PageHeader'
import { IconRefresh, IconShield, IconTrash } from '@/components/Icons'
import { guarded } from '@/store/guard'
import { useToastStore } from '@/store/useToastStore'
import { useUserStore } from '@/store/useUserStore'
import { classLabelOf, classShortLabelOf } from '@/utils/classLabel'
import { fmtDate } from '@/utils/date'
import { useAdminList, useDebounced } from './useAdminList'
import { ListMore, ListState, Segments, Sheet } from './ui'

const ROLES = [
  { k: '', label: '全部角色' },
  { k: 'student', label: '学生' },
  { k: 'classadmin', label: '班管' },
  { k: 'admin', label: '管理员' },
]

const ACTIVES = [
  { k: '', label: '全部状态' },
  { k: '1', label: '启用中' },
  { k: '0', label: '已停用' },
]

/** 行内「日期 注册 · 日期 最近登录」 */
function timeLine(u: AdminUser): string {
  const reg = fmtDate(new Date(u.createdAt)).slice(5)
  if (!u.lastLogin) return `${reg} 注册 · 从未登录`
  return `${reg} 注册 · ${fmtDate(new Date(u.lastLogin)).slice(5)} 最近登录`
}

export default function AdminUsersPage() {
  /**
   * 自己是谁。这一页**两种身份共用**：
   *   admin      —— 全校，能停用 / 删除 / 任命班管
   *   classadmin —— 只看得到自己班，能改密码和清课表，**不能**停用 / 删除
   *                 （后端 scopeOf() 是真正的边界，这里只是不摆出他做了会 403 的按钮）
   */
  const myRole = useUserStore((s) => s.user?.role)
  const isAdmin = myRole === 'admin'

  const [qInput, setQInput] = useState('')
  const q = useDebounced(qInput)
  const [role, setRole] = useState('')
  const [active, setActive] = useState('')
  /** 按班级筛（分区标签的后台那一半）。班管看不到这个段控 —— 范围写死在他自己的班 */
  const [classId, setClassId] = useState('')
  const [classes, setClasses] = useState<AdminClass[]>([])

  /**
   * 班级清单，只为了画「按班级筛」那个段控。
   *
   * ⚠️ `/api/admin/classes` 是 **admin-only**，班管调它会吃 403 —— 所以按身份跳过，
   *    而不是让他发一个注定失败的请求（那会在页面上弹一条莫名其妙的提示条）。
   */
  useEffect(() => {
    if (!isAdmin) return
    void (async () => {
      const done = await guarded(() => adminApi.classes())
      if (done) setClasses(done.items)
    })()
  }, [isAdmin])

  const list = useAdminList<AdminUser>(adminApi.users, { q, role, active, classId })

  /**
   * 班级筛选项。
   *
   * ⚠️ 全校有两千多个班（41 专业 × 25/26 级 × 30 班），**不能全塞进段控**。
   *    只列「班里有人的班」—— 筛选的目的是找学生，空班筛出来也是空列表；
   *    当前选中的班即使恰好没人也要保留，否则筛选条自己会跳走。
   */
  const classFilterItems = classes.filter((c) => c.members > 0 || c.id === classId)

  /** 设为 / 取消班级管理员。**只有管理员能做**（后端 requireAdmin 挡着） */
  async function toggleClassAdmin(u: AdminUser) {
    const next = u.role === 'classadmin' ? 'student' : 'classadmin'
    const done = await guarded(() => adminApi.setUserRole(u.id, next))
    if (!done) return
    push(
      next === 'classadmin'
        ? `已把 ${u.displayName} 设为本班管理员，他能管本班学生和发本班通知`
        : `已取消 ${u.displayName} 的班级管理员`,
      'ok',
    )
    await list.reload()
  }

  /** 正在重置密码的账号 */
  const [pwdFor, setPwdFor] = useState<AdminUser | null>(null)
  /** 正在删除的账号。**不可逆** */
  const [delFor, setDelFor] = useState<AdminUser | null>(null)
  /** 正在清空课表的账号。**不可逆，但不动账号也不动积分** */
  const [resetFor, setResetFor] = useState<AdminUser | null>(null)
  /** 「清空全体学生课表」抽屉 */
  const [resetAllOpen, setResetAllOpen] = useState(false)

  const push = useToastStore((s) => s.push)

  async function toggleActive(u: AdminUser) {
    const done = await guarded(() => adminApi.setUserActive(u.id, !u.active))
    if (!done) return
    push(
      done.active
        ? `已启用 ${u.displayName}，该账号可以重新登录了`
        : `已停用 ${u.displayName}，他在所有设备上的登录已作废`,
      'ok',
    )
    await list.reload()
  }

  return (
    <div className="animate-rise">
      <PageHeader
        title="用户管理"
        subtitle={
          list.loading
            ? '正在读取…'
            : isAdmin
              ? `${q || role || active || classId ? '筛出' : '共'} ${list.total} 个账号 · 停用会立刻把该账号踢下线`
              : `${q || role || active ? '筛出' : '本班共'} ${list.total} 个账号 · 只看得到你管的那个班`
        }
      />

      {/* ── 筛选栏 ── */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="field max-w-[240px] flex-1"
          placeholder="搜登录名或姓名"
          value={qInput}
          onChange={(e) => setQInput(e.target.value)}
        />
        <Segments value={role} onChange={setRole} options={ROLES} />
        <Segments value={active} onChange={setActive} options={ACTIVES} />
        {/*
          按班级筛（分区标签）。只在真有班级时出现 —— 一个还没建班的学校看到
          一条只有「全部班级」的段控，只会以为是坏了。
          ⚠️ 班管看不到它：他的范围已经被后端写死在自己的班上，再给一个筛选条
             会让人以为能筛出别的班的人（筛了也没用，返回的还是本班）。
        */}
        {isAdmin && classFilterItems.length > 0 && (
          <select
            className="field max-w-[320px]"
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            aria-label="按班级筛选"
          >
            <option value="">全部班级</option>
            {classFilterItems.map((c) => (
              <option key={c.id} value={c.id}>
                {classLabelOf(c)}（{c.members} 人）
              </option>
            ))}
          </select>
        )}
        {/*
          一键清空全体学生课表 —— 这是后台最重的一次写操作（一次动全校学生），
          所以单独放在筛选栏右端：不跟「停用 / 改密码」那些日常按钮混在一起。
          班管看不到它：那是全校范围的动作，而在他的账号上「全体」只等于他一个班，
          点下去性质和「清空某个学生的课表」一样，却起着一个吓人的名字。
          ⚠️ 刻意**放在 ListState 外面**：塞进列表里的话，筛选无结果或加载中
          这一条就跟着消失了 —— 恰恰是那种「列表是空的，是不是该清一下」
          的时候最需要它在那儿。确认量见 ResetAllCoursesSheet（敲固定短语）。
        */}
        {isAdmin && (
          <button
            type="button"
            className="btn-ghost ml-auto text-cinnabar"
            onClick={() => setResetAllOpen(true)}
          >
            <IconRefresh className="h-3.5 w-3.5" />
            清空全体学生课表
          </button>
        )}
      </div>

      <ListState
        list={list}
        emptyTitle={q || role || active || classId ? '没有符合条件的账号' : '还没有账号'}
        emptyDesc={q ? `没有匹配「${q}」的登录名或姓名。` : undefined}
      >
        {(items) => (
          <>
            <ul className="mt-3 flex flex-col gap-2">
              {items.map((u) => (
                <li key={u.id} className="card p-3.5">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="text-[0.84375rem] font-medium text-ink">{u.displayName}</span>
                    <span className="text-[0.71875rem] text-muted">@{u.username}</span>
                    {/* 状态一律「色 + 字」成对出现 —— 不能只靠颜色区分 */}
                    {/* 班级标识（分区标签）。没分班的人显示成灰的「未选班级」而
                        不是留白 —— 后台最常干的事就是找「谁还没分班」 */}
                    {u.gradeNo != null && u.classNo != null ? (
                      <>
                        <span className="tag bg-moss/10 text-moss" title={classLabelOf(u)}>
                          {classShortLabelOf(u)}
                        </span>
                        {/* 同一级班号在多个学院/专业都有，专业单独标出来才不会认错人 */}
                        {(u.college || u.major) && (
                          <span className="text-[0.6875rem] text-pale">
                            {[u.college, u.major].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </>
                    ) : (
                      <>
                        <span className="tag bg-paper text-pale">未选班级</span>
                        {(u.college || u.major) && (
                          <span className="text-[0.6875rem] text-pale">
                            {[u.college, u.major].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </>
                    )}
                    {u.role === 'classadmin' && (
                      <span className="tag bg-cinnabar/10 text-cinnabar">班管</span>
                    )}
                    {u.role === 'admin' && (
                      <span className="tag bg-cinnabar/10 text-cinnabar">管理员</span>
                    )}
                    {u.active ? (
                      <span className="tag bg-moss/10 text-moss">启用中</span>
                    ) : (
                      <span className="tag bg-cinnabar/10 text-cinnabar">已停用</span>
                    )}
                    <span className="ml-auto text-[0.6875rem] tabular-nums text-pale">{timeLine(u)}</span>
                  </div>

                  <div className="mt-1.5 text-[0.71875rem] tabular-nums text-muted">
                    {u.studentNo && <span className="mr-2.5">学号 {u.studentNo}</span>}
                    课程 {u.courses} · 影集 {u.photos} · 善举 {u.deeds} · 打卡 {u.checkins} · 积分{' '}
                    {u.points}
                  </div>

                  {u.role === 'admin' ? (
                    // 后端 targetUser() 会对所有针对 admin 的写操作 403。这里把理由
                    // 直接写在行内，比让人点一下再吃一条报错好
                    <p className="mt-2.5 flex items-start gap-2 rounded-lg bg-paper/70 px-2.5 py-2 text-[0.6875rem] leading-relaxed text-muted">
                      <IconShield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cinnabar" />
                      <span className="min-w-0 flex-1">
                        管理员账号不能在后台停用、改密码或删除。要重置口令，请在服务器上执行{' '}
                        <code className="font-mono">node db/建库.mjs --reset-admin</code>。
                      </span>
                    </p>
                  ) : (
                    /*
                     * 按钮按身份分档。班管是「管本班学生 + 发本班通知」，落到这一行
                     * 就是**能管课表和密码，不能停用 / 删除**（用户定的边界）。
                     * 后端 scopeOf() 与 targetUser() 是真边界，这里只是不摆出
                     * 他点下去必然吃 403 的按钮。
                     */
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {isAdmin && (
                        <button type="button" className="btn-ghost" onClick={() => toggleActive(u)}>
                          <IconRefresh className="h-3.5 w-3.5" />
                          {u.active ? '停用' : '启用'}
                        </button>
                      )}
                      <button type="button" className="btn-ghost" onClick={() => setPwdFor(u)}>
                        重置密码
                      </button>
                      <button
                        type="button"
                        className="btn-ghost text-cinnabar"
                        onClick={() => setResetFor(u)}
                      >
                        <IconRefresh className="h-3.5 w-3.5" />
                        清空课表
                      </button>
                      {/*
                        ⚠️ 班管必须**先有班级**才任命得上：他的全部权限范围就是
                           `users.class_id`，没有班级意味着「本班」是空集 ——
                           他会看到一个空的后台，还以为是自己账号坏了。
                           后端也会 400，这里先拦一道把话说清楚。
                      */}
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn-ghost"
                          disabled={u.role !== 'classadmin' && !u.classId}
                          title={
                            u.role !== 'classadmin' && !u.classId
                              ? '这位同学还没选班级，先给他分班再任命'
                              : undefined
                          }
                          onClick={() => toggleClassAdmin(u)}
                        >
                          <IconShield className="h-3.5 w-3.5" />
                          {u.role === 'classadmin' ? '取消班管' : '设为班管'}
                        </button>
                      )}
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn-ghost text-cinnabar"
                          onClick={() => setDelFor(u)}
                        >
                          <IconTrash className="h-3.5 w-3.5" />
                          删除
                        </button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
            <ListMore list={list} unit="个账号" />
          </>
        )}
      </ListState>

      {pwdFor && (
        <PasswordSheet
          target={pwdFor}
          onClose={() => setPwdFor(null)}
          onDone={async () => {
            setPwdFor(null)
            await list.reload()
          }}
        />
      )}

      {delFor && (
        <DeleteSheet
          target={delFor}
          onClose={() => setDelFor(null)}
          onDone={async () => {
            setDelFor(null)
            await list.reload()
          }}
        />
      )}

      {resetFor && (
        <ResetUserCoursesSheet
          target={resetFor}
          onClose={() => setResetFor(null)}
          onDone={async () => {
            setResetFor(null)
            await list.reload()
          }}
        />
      )}

      {resetAllOpen && (
        <ResetAllCoursesSheet onClose={() => setResetAllOpen(false)} onDone={list.reload} />
      )}
    </div>
  )
}

/** 重置密码 */
function PasswordSheet({
  target,
  onClose,
  onDone,
}: {
  target: AdminUser
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const [pwd, setPwd] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const push = useToastStore((s) => s.push)

  const mismatch = again.length > 0 && pwd !== again
  const canSubmit = pwd.length >= 6 && pwd === again && !busy

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    try {
      const done = await guarded(() => adminApi.resetUserPassword(target.id, pwd))
      if (!done) return
      push(`已重置 ${target.displayName} 的密码，他的登录会话已全部作废`, 'ok')
      await onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="重置密码" onClose={onClose}>
      <p className="mb-3 text-[0.75rem] leading-relaxed text-muted">
        给 <span className="font-medium text-ink">{target.displayName}</span>（@{target.username}）
        设一个新密码。旧密码会被覆盖、无法找回，他在其他设备上的登录会立刻失效。
      </p>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <label>
          <span className="label">新密码</span>
          <input
            className="field"
            type="password"
            autoComplete="new-password"
            placeholder="至少 6 位"
            value={pwd}
            onChange={(e) => setPwd(e.target.value)}
          />
        </label>
        <label>
          <span className="label">再输一遍</span>
          <input
            className="field"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
          {mismatch && (
            <span className="mt-1 block text-[0.6875rem] text-cinnabar">两次输入不一致</span>
          )}
        </label>
        <p className="text-[0.6875rem] leading-relaxed text-pale">
          密码以 scrypt 哈希入库，服务器上不留明文，也不记进日志。请当面告知本人，别写在群里。
        </p>
        <div className="mt-1 flex gap-2">
          <button type="submit" className="btn-primary flex-1" disabled={!canSubmit}>
            {busy ? '处理中…' : '确认重置'}
          </button>
          <button type="button" className="btn-ghost" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Sheet>
  )
}

/** 删除账号。要敲一遍登录名才放行 */
function DeleteSheet({
  target,
  onClose,
  onDone,
}: {
  target: AdminUser
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const push = useToastStore((s) => s.push)

  /** 后端也是这么比的（大小写不敏感）。这里先拦一道省一次白跑，但**不算数** */
  const ok = text.trim().toLowerCase() === target.username.toLowerCase()

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ok || busy) return
    setBusy(true)
    try {
      const done = await guarded(() => adminApi.removeUser(target.id, text.trim()))
      if (!done) return
      push(`已删除账号 ${target.displayName}（@${target.username}）`, 'ok')
      await onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="删除账号" onClose={onClose}>
      <div className="rounded-lg border border-cinnabar/30 bg-cinnabar/[.06] px-3.5 py-3 text-[0.75rem] leading-relaxed">
        <p className="font-medium text-cinnabar">这一步不可恢复。</p>
        <p className="mt-1.5 text-muted">
          删除后，该账号的课程、影集照片、善举、打卡记录、导入记录会一并从服务器移除，
          积分明细也会清掉。已发出的积分不转给任何人。
        </p>
      </div>

      <div className="mt-3 text-[0.75rem] leading-relaxed text-muted">
        <p>
          账号：<span className="font-medium text-ink">{target.displayName}</span>（@
          {target.username}）
        </p>
        <p className="mt-1 tabular-nums">
          要删掉的有：课程 {target.courses} 门 · 影集 {target.photos} 张 · 善举 {target.deeds} 条 ·
          打卡 {target.checkins} 次
        </p>
      </div>

      <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
        <label>
          <span className="label">请输入登录名 {target.username} 以确认</span>
          <input
            className="field"
            autoComplete="off"
            placeholder={target.username}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="flex gap-2">
          <button
            type="submit"
            className="btn flex-1 bg-cinnabar text-white hover:bg-cinnabar/90"
            disabled={!ok || busy}
          >
            {busy ? '删除中…' : '永久删除'}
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
 * 清空某个学生的课表。
 *
 * 与 DeleteSheet 同一档确认（敲一遍登录名）—— 两者都是「不可逆地动别人的数据」。
 * 但正文必须把「**不会**没的东西」讲清楚：这只是清课表，账号、积分、影集、善举
 * 全都还在。管理员最怕的就是「点错了会不会把人删了」。
 */
function ResetUserCoursesSheet({
  target,
  onClose,
  onDone,
}: {
  target: AdminUser
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const push = useToastStore((s) => s.push)

  /** 后端也是这么比的（大小写不敏感）。这里先拦一道省一次白跑，但**不算数** */
  const ok = text.trim().toLowerCase() === target.username.toLowerCase()
  const empty = target.courses === 0

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ok || busy || empty) return
    setBusy(true)
    try {
      const done = await guarded(() => adminApi.resetUserCourses(target.id, text.trim()))
      if (!done) return
      push(`已清空 ${target.displayName} 的课表（${done.deleted.courses} 门课程），积分保留`, 'ok')
      await onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="清空这个学生的课表" onClose={onClose} busy={busy}>
      <div className="rounded-lg border border-cinnabar/30 bg-cinnabar/[.06] px-3.5 py-3 text-[0.75rem] leading-relaxed">
        <p className="font-medium text-cinnabar">不可恢复。</p>
        <p className="mt-1.5 text-muted">
          该学生的课程、按天打卡、课表导入记录会一并清掉。
          <span className="font-medium text-ink">积分保留</span>
          ，账号、影集、善举都不受影响 —— 这不是删账号。
        </p>
      </div>

      <div className="mt-3 text-[0.75rem] leading-relaxed text-muted">
        <p>
          对象：<span className="font-medium text-ink">{target.displayName}</span>（@
          {target.username}）
        </p>
        <p className="mt-1 tabular-nums">现有课程 {target.courses} 门</p>
        {/* ⚠️ 这里刻意**不列**行内那个「打卡 N 次」：那是**路线**打卡
            （user_checkpoint_checkins），清课表根本不动它。列进来会让人以为
            那些打卡也要没 —— 与 DeleteSheet 的口径不同（删账号确实会连它一起删） */}
        <p className="mt-1.5 text-[0.6875rem] leading-relaxed text-pale">
          路线打卡、积分、影集、善举都不在清理范围内。
        </p>
      </div>

      {/* ⚠️ 诚实性要求：本机模式的数据在人家手机上，后台碰不到 */}
      <p className="mt-3 rounded-lg border border-line/70 bg-white/50 px-3 py-2.5 text-[0.6875rem] leading-relaxed text-pale">
        如果他开着「仅本机存储」，课表存在他自己的手机上，这里清不到 ——
        需要他在 App 的「设置 → 重置课表」里自己清。
      </p>

      <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
        <label>
          <span className="label">请输入登录名 {target.username} 以确认</span>
          <input
            className="field"
            autoComplete="off"
            placeholder={target.username}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="flex gap-2">
          <button
            type="submit"
            className="btn flex-1 bg-cinnabar text-white hover:bg-cinnabar/90"
            disabled={!ok || busy || empty}
          >
            {busy ? '清空中…' : empty ? '该账号没有课程' : '清空课表'}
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
 * 清空**全体学生**课表 —— 后台破坏面最大的一次操作。
 *
 * 所以确认量也最高：要**原样敲对固定短语**（不是敲用户名，这里没有单一对象可敲）。
 * 短语取自 `@/api/admin` 的 RESET_ALL_PHRASE，与后端 api/admin.cjs 的常量
 * 必须一字不差 —— 前端这道只是让人看清自己在做什么，真正生效的是服务端那道。
 */
function ResetAllCoursesSheet({
  onClose,
  onDone,
}: {
  onClose: () => void
  onDone: () => Promise<void>
}) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const push = useToastStore((s) => s.push)

  const ok = text.trim() === RESET_ALL_PHRASE

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!ok || busy) return
    setBusy(true)
    try {
      // 传的是常量本身，不是输入框里的 text —— 用户可能多打了空格，
      // 那属于「前端放行、后端拒」的情况，不如一律以后端认的那串为准
      const done = await guarded(() => adminApi.resetAllCourses(RESET_ALL_PHRASE))
      if (!done) return
      push(`已清空 ${done.users} 个学生的课表（共 ${done.deleted.courses} 门课程），积分保留`, 'ok')
      await onDone()
      onClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet title="清空全体学生课表" onClose={onClose} busy={busy}>
      <div className="rounded-lg border border-cinnabar/30 bg-cinnabar/[.06] px-3.5 py-3 text-[0.75rem] leading-relaxed">
        <p className="font-medium text-cinnabar">这一步会动到全校学生，不可恢复。</p>
        <p className="mt-1.5 text-muted">
          所有学生的课程、按天打卡、课表导入记录会一并清空。
          <span className="font-medium text-ink">积分一律保留</span>
          —— 账号、影集、善举也都不受影响。
        </p>
      </div>

      <ul className="mt-3 flex list-disc flex-col gap-1.5 pl-4 text-[0.71875rem] leading-relaxed text-muted">
        <li>
          <span className="font-medium text-ink">不含管理员，也不含演示账号</span>
          —— 保证后台不会被自己清空、演示随时可用。
        </li>
        <li>已停用的账号也在范围内（停用只是不能登录，数据还在）。</li>
      </ul>

      {/* ⚠️ 诚实性要求：本机模式的数据在人家手机上，后台既碰不到、也无从知道是谁 */}
      <p className="mt-3 rounded-lg border border-line/70 bg-white/50 px-3 py-2.5 text-[0.6875rem] leading-relaxed text-pale">
        只清得到存在服务器上的课表。开着「仅本机存储」的同学，数据在他们自己的
        手机上，服务器碰不到、也不知道有哪些人是这种情况 —— 那部分需要他们各自
        在 App 的「设置 → 重置课表」里清。
      </p>

      <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
        <label>
          <span className="label">请输入「{RESET_ALL_PHRASE}」以确认</span>
          <input
            className="field"
            autoComplete="off"
            placeholder={RESET_ALL_PHRASE}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <div className="flex gap-2">
          <button
            type="submit"
            className="btn flex-1 bg-cinnabar text-white hover:bg-cinnabar/90"
            disabled={!ok || busy}
          >
            {busy ? '清空中…' : '清空全体学生课表'}
          </button>
          <button type="button" className="btn-ghost" onClick={onClose}>
            取消
          </button>
        </div>
      </form>
    </Sheet>
  )
}
