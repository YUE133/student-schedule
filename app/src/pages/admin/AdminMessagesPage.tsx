import { useEffect, useState, type FormEvent } from 'react'
import { adminApi, type AdminMessage, type AdminUser } from '@/api/admin'
import ClassPicker, { type ClassSelection } from '@/components/ClassPicker'
import PageHeader from '@/components/PageHeader'
import { IconMail, IconTrash, IconX } from '@/components/Icons'
import { guarded } from '@/store/guard'
import { useToastStore } from '@/store/useToastStore'
import { classLabelOf } from '@/utils/classLabel'
import { useUserStore } from '@/store/useUserStore'
import { useAdminList, useDebounced } from './useAdminList'
import { ListMore, ListState, Note, Segments } from './ui'

/** 一次发送的收件人口径 */
type SendTo = 'all' | 'all-new' | 'users' | 'class'

/**
 * 站内信。
 *
 * 上半发信、下半已发送 —— 一页两件事，因为「发完就想看看发出去没有」是同一个动作
 * 的两半，拆成两个 Tab 会让人发完还得自己切过去。这一点与「内容管理」那四个 Tab
 * 不同：那边是四类互不相干的只读清单，这边是一条完整的操作链。
 *
 * ⚠️ 下半列的是**一次发送**，不是一行消息。给 100 个人发同一条通知，
 *    数据库里是 100 行（fan-out，见后端 admin.cjs 的 messageSend），
 *    这里由后端按 batch_id 聚合回 1 条（recipients = 100）。
 *    所以别拿「列表里几条」去核对「库里几行」—— 对不上是正常的。
 */
export default function AdminMessagesPage() {
  /**
   * 自己是谁。这一页两种身份共用：
   *   admin      —— 四个收件人口径（全体 / 全体含新注册 / 某个班 / 指定用户）
   *   classadmin —— **只有「发给本班学生」一条**，且班级写死在他自己那个班
   *                 （后端 messageSend 拒绝非 admin 传 classId，见 api/admin.cjs）
   */
  const myRole = useUserStore((s) => s.user?.role)
  const profile = useUserStore((s) => s.profile)
  const isAdmin = myRole === 'admin'
  const myClassLabel =
    profile.gradeNo != null && profile.classNo != null
      ? `${profile.gradeNo} 级 ${profile.classNo} 班`
      : ''

  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  // 'all' 与 'all-new' 的收件人今天完全一样，差别只在「今后注册的人要不要也收到」——
  // 所以默认仍是 'all'（今天的行为），想覆盖将来的人再主动切过去。
  // 班管的初值直接落在 'class'：那是他这一页唯一能用的口径。
  const [to, setTo] = useState<SendTo>(isAdmin ? 'all' : 'class')
  /** 管理员选「某个班」时选中的班级。班管不用它 —— 后端把他的班写死了 */
  const [classSel, setClassSel] = useState<ClassSelection>({
    classId: null,
    college: '',
    major: '',
    cls: null,
  })
  const classId = classSel.classId
  const [classLabel, setClassLabel] = useState('')
  const [picked, setPicked] = useState<AdminUser[]>([])
  const [busy, setBusy] = useState(false)

  const push = useToastStore((s) => s.push)
  const list = useAdminList<AdminMessage>(adminApi.messages)

  /**
   * 全体发送前的确认里要报一个具体人数，所以这里单独取一次总览。
   *
   * 取不到就退化成不写数字（确认框照样弹）—— 这个数字只是让人知道这一下发给多大一片，
   * 不是发送逻辑的一部分，拿不到不该挡住发信。
   * ⚠️ `users.disabled` 是停用数，后端只发给 `is_active = 1` 的账号，所以要减掉。
   * ⚠️ 还有一条：`/api/admin/stats` 是 **admin-only**，班管调它只会吃 403 —— 按身份跳过。
   *    那个数字只给「全体」那档用，而班管根本没有那一档。
   */
  const [activeCount, setActiveCount] = useState<number | null>(null)
  useEffect(() => {
    if (!isAdmin) return
    let alive = true
    adminApi
      .stats()
      .then((s) => {
        if (alive) setActiveCount(Math.max(0, s.users.total - s.users.disabled))
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [isAdmin])

  /** 收件人口径。班管只有一条（本班），管理员四条 */
  const toOptions = isAdmin
    ? [
        { k: 'all', label: '全体用户（不含新用户）' },
        { k: 'all-new', label: '全体用户（含新注册）' },
        { k: 'class', label: '某个班级' },
        { k: 'users', label: '指定用户' },
      ]
    : [{ k: 'class', label: `本班学生（${myClassLabel || '未分班'}）` }]

  /** 选「某个班」时到底发给哪个班：管理员看他选的，班管看自己那个 */
  const classReady = isAdmin ? Boolean(classId) : Boolean(profile.classId)

  function toggle(u: AdminUser) {
    setPicked((prev) => (prev.some((p) => p.id === u.id) ? prev.filter((p) => p.id !== u.id) : [...prev, u]))
  }

  const canSubmit =
    title.trim().length > 0 &&
    body.trim().length > 0 &&
    (to !== 'users' || picked.length > 0) &&
    (to !== 'class' || classReady) &&
    !busy

  const sendLabel =
    to === 'users'
      ? `发送给 ${picked.length} 位用户`
      : to === 'all-new'
        ? '发送给全体用户（含新注册）'
        : to === 'class'
          ? isAdmin
            ? classReady
              ? `发送给 ${classLabel}`
              : '先选一个班级'
            : `发送给本班学生（${myClassLabel || '未分班'}）`
          : '发送给全体用户'

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!canSubmit) return

    const t = title.trim()
    const text = body.trim()

    if (to === 'all' || to === 'all-new') {
      const n = activeCount === null ? '' : `（${activeCount} 位）`
      // 全体发送是这一页破坏面最大的动作：撤不撤回得了另说，第一下就发错人会很难看。
      // 指定用户那档不弹确认 —— 勾了谁看得见，再拦一道只会让人麻木地点「确定」
      //（同 AdminUsersPage 删账号 vs AdminContentPage 删单条的两档分量，见那边的注释）
      //
      // 「含新注册用户」必须在这里说清：它的收件人**今天**和「不含」一模一样，差别要等到
      // 以后有人注册时才显形。不说的话，管理员会以为这两个选项发出去的东西没两样。
      const extra = to === 'all-new' ? '\n今后新注册的用户也会在注册时收到这一条。' : ''
      if (
        !window.confirm(
          `这条消息会发给全部在用账号${n}。${extra}\n\n停用的账号收不到；发出去之后每个人都会看到。确定发送？`,
        )
      )
        return
    } else if (to === 'class') {
      // 发给一个班也是一批人。这里报出**是哪个班** —— 管理员选错了班、
      // 或者班管不知道自己那个班叫什么，都在这一步看清
      const who = isAdmin ? classLabel : myClassLabel
      if (
        !window.confirm(
          `这条消息会发给「${who}」里所有启用中的学生。\n\n停用的账号收不到；发出去之后每个人都会看到。确定发送？`,
        )
      )
        return
    }

    setBusy(true)
    try {
      const done = await guarded(() =>
        adminApi.sendMessage({
          title: t,
          body: text,
          to,
          userIds: to === 'users' ? picked.map((p) => p.id) : undefined,
          // ⚠️ 只有管理员传 classId。班管传了会被后端拒（他那条路径上收件班级
          //    写死成自己的班）—— 传一个必然被忽略的值只会让两边行为对不上
          classId: to === 'class' && isAdmin ? (classId ?? undefined) : undefined,
        }),
      )
      if (!done) return
      // recipients 由后端算（它自己过滤掉停用账号），**不要**拿 picked.length 去报数 ——
      // 中间有人被停用的话，两个数就对不上了
      push(`已发送给 ${done.recipients} 位用户`, 'ok')
      setTitle('')
      setBody('')
      setPicked([])
      await list.reload()
    } finally {
      setBusy(false)
    }
  }

  async function remove(m: AdminMessage) {
    if (
      !window.confirm(
        `撤回「${m.title}」？\n\n${m.recipients} 位用户那边的这条消息会一起消失，已经读过的人也找不回来了。\n这一步不可恢复。`,
      )
    )
      return
    const done = await guarded(() => adminApi.removeMessage(m.batchId))
    if (!done) return
    push(`已撤回「${m.title}」`, 'ok')
    await list.reload()
  }

  return (
    <div className="animate-rise">
      <PageHeader
        title="站内信"
        subtitle={
          list.loading
            ? '正在读取…'
            : isAdmin
              ? `已发送 ${list.total} 次 · 用「我的 → 消息中心」能看到收件效果`
              : `已发送 ${list.total} 次 · 只列你自己发出去的那些`
        }
      />

      {/* ── 发送 ── */}
      <section className="card p-4">
        <h3 className="flex items-center gap-2 text-[0.8125rem] font-medium text-ink">
          <IconMail className="h-4 w-4 text-moss" />
          发一条消息
        </h3>

        <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
          <label>
            <span className="label">标题</span>
            <input
              className="field"
              value={title}
              maxLength={120}
              placeholder="例如：本周廉洁主题班会通知"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>

          <label>
            <span className="label">正文</span>
            <textarea
              className="field min-h-[72px] resize-y leading-relaxed"
              value={body}
              maxLength={2000}
              placeholder="写在这里的内容会原样出现在学生的消息中心里，换行也会保留。"
              onChange={(e) => setBody(e.target.value)}
            />
          </label>

          <div>
            <span className="label">收件人</span>
            {/* 几段标签都比较长，Segments 本身是 overflow-x-auto + shrink-0，窄屏横向滚动 */}
            <Segments value={to} onChange={(v) => setTo(v as SendTo)} options={toOptions} />
          </div>

          {/*
            选「某个班」才挂这一块。
            · 管理员：从全校班级里挑一个（ClassPicker 走公开的 /api/classes）
            · 班管：不给选择器 —— 他的收件班级是后端写死的，摆一个能选的下拉
              会让人以为能发给别的班
          */}
          {to === 'class' &&
            (isAdmin ? (
              <div>
                <span className="label">发给哪个班</span>
                <ClassPicker
                  value={classSel}
                  emptyLabel="请选择班级"
                  onChange={(sel) => {
                    setClassSel(sel)
                    setClassLabel(sel.cls ? classLabelOf(sel.cls) : '')
                  }}
                />
              </div>
            ) : (
              <p className="rounded-lg border border-line/70 bg-white/50 px-3 py-2.5 text-[0.71875rem] leading-relaxed text-muted">
                只会发给
                <span className="font-medium text-ink">
                  {myClassLabel ? ` ${myClassLabel} ` : '你所在的班（尚未分班）'}
                </span>
                里启用中的学生。班级由管理员设定，这里不能改。
              </p>
            ))}

          {/* 选「指定用户」才挂这块 —— 搜索框的 hook 在里面，不选就不发那次查询 */}
          {to === 'users' && (
            <>
              <RecipientPicker picked={picked} onToggle={toggle} />

              {picked.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[0.6875rem] text-muted">已选 {picked.length} 人（点一下移除）：</span>
                  {/* 逐个列出来，不走「已选 12 人」那种只报数字的写法 —— 勾错人时
                      要能一眼看出是哪个错的，而不是把整张列表翻回去找 */}
                  {picked.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggle(u)}
                      className="tag cursor-pointer gap-1 bg-moss/10 text-moss"
                    >
                      {u.displayName}
                      <IconX className="h-3 w-3" />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="flex gap-2">
            <button type="submit" className="btn-primary" disabled={!canSubmit}>
              {busy ? '发送中…' : sendLabel}
            </button>
          </div>

          <p className="text-[0.6875rem] leading-relaxed text-pale">
            消息存在服务器上，学生登录后在「消息中心」里读；未读时底部导航那一格和「我的」页都会亮一个红点。
            停用的账号收不到。选「含新注册」的话，今后注册的人也会在注册那一刻收到这一条。
          </p>
        </form>
      </section>

      {/* ── 已发送 ── */}
      <h3 className="mt-5 text-[0.8125rem] font-medium text-ink">已发送</h3>

      <div className="mt-2">
        <ListState list={list} emptyTitle="还没有发过消息" emptyDesc="发出去之后这里会按次数列出来。">
          {(items) => (
            <>
              <ul className="flex flex-col gap-2">
                {items.map((m) => (
                  <li key={m.batchId} className="card flex flex-wrap items-start gap-3 p-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="text-[0.84375rem] font-medium text-ink">{m.title}</span>
                        {/* 版本广播是部署脚本自动发的（db/广播新版本.mjs），不是管理员写的 ——
                            分开标出来，免得以为是同事群里谁发的 */}
                        {m.kind === 'update' ? (
                          <span className="tag bg-moss/10 text-moss">版本广播</span>
                        ) : (
                          // 班管在「已发送」里只看得到自己发的那些（后端按 sender_id 过滤），
                          // 所以对他写「管理员发送」是错的
                          <span className="tag bg-line/50 text-muted">
                            {isAdmin ? '管理员发送' : '你发送的'}
                          </span>
                        )}
                        {/* 标了「含新注册用户」的那一批 —— 这条以后还会自动补给新注册的人，
                            和普通通知不是一个生命周期（撤回了它也一样不再补，见 remove） */}
                        {m.toNewUsers && <span className="tag bg-moss/10 text-moss">含新用户</span>}
                      </div>
                      <div className="line-clamp-2 whitespace-pre-line text-[0.75rem] leading-relaxed text-muted">
                        {m.body}
                      </div>
                      <div className="mt-1.5 text-[0.6875rem] tabular-nums text-pale">
                        {stamp(m.createdAt)} · 送达 {m.recipients} 人 · 已读 {m.readCount}/
                        {m.recipients}
                      </div>
                    </div>

                    <button type="button" className="btn-ghost" onClick={() => remove(m)}>
                      <IconTrash className="h-3.5 w-3.5" />
                      撤回
                    </button>
                  </li>
                ))}
              </ul>
              <ListMore list={list} unit="次" />
            </>
          )}
        </ListState>
      </div>

      <Note icon={<IconMail className="h-3.5 w-3.5" />}>
        每次发布新版，部署脚本会自动给全体在用账号广播一条「已更新到 x.y」，内容取自
        <code className="mx-1 font-mono">更新说明.json</code>
        里那个版本的那几条 —— 这里不需要手动发。同一个版本重复广播只会留下一条（按版本号去重），
        所以上面不会出现两条一模一样的「已更新到 x.y」。
      </Note>

      <Note icon={<IconMail className="h-3.5 w-3.5" />}>
        收件人里的「全体用户（含新注册）」比「不含新用户」多一层意思：这条消息会一直留着标记，
        今后注册的账号在**注册那一刻**自动收到一份（未读，时间显示的是这条当初发出的日期）。
        只补**近 60 天内**发出的 —— 再往前的不补，免得半年前的旧通知跟着每个新账号冒出来。
        发出去之后撤回，连「今后还要补发」这件事一起取消。
      </Note>
    </div>
  )
}

/**
 * 指定收件人的选择器。
 *
 * ⚠️ 自己成组件而不是写在页面里：它的 useAdminList 挂在组件内部，只有切到
 *    「指定用户」时才会发那一发查询（同 AdminContentPage 四个面板各成一个组件的理由）。
 *    写在页面顶层的话，一进页面就是一次全站用户查询 —— 而你多半只是想发个全体通知。
 */
function RecipientPicker({
  picked,
  onToggle,
}: {
  picked: AdminUser[]
  onToggle: (u: AdminUser) => void
}) {
  const [qInput, setQInput] = useState('')
  const q = useDebounced(qInput)

  // 只看启用中的账号：停用的后端会过滤掉，列出来只会让人勾了没反应
  const list = useAdminList<AdminUser>(adminApi.users, { q, active: '1' })
  const pickedIds = new Set(picked.map((u) => u.id))

  return (
    <>
      <input
        className="field"
        placeholder="搜登录名或姓名"
        value={qInput}
        onChange={(e) => setQInput(e.target.value)}
      />

      <ListState
        list={list}
        emptyTitle={q ? '没有匹配的账号' : '还没有账号'}
        emptyDesc={q ? `没有匹配「${q}」的登录名或姓名。` : undefined}
      >
        {(items) => (
          <>
            {/* 列表自己滚，页面不跟着变长 —— 账号多了之后不滚的话，
                下面那半「已发送」会被推到屏幕外 */}
            <ul className="flex max-h-[220px] flex-col gap-1 overflow-y-auto rounded-lg border border-line/60 bg-white/50 p-1.5">
              {items.map((u) => {
                const on = pickedIds.has(u.id)
                return (
                  <li key={u.id}>
                    <label
                      className={`flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-[0.78125rem] transition ${
                        on ? 'bg-moss/10 text-moss' : 'text-ink hover:bg-white/70'
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-3.5 w-3.5 shrink-0 accent-moss"
                        checked={on}
                        onChange={() => onToggle(u)}
                      />
                      <span className="min-w-0 flex-1 truncate">{u.displayName}</span>
                      <span className="shrink-0 text-[0.6875rem] text-muted">@{u.username}</span>
                    </label>
                  </li>
                )
              })}
            </ul>
            <ListMore list={list} unit="个账号" />
          </>
        )}
      </ListState>
    </>
  )
}

/** 后端给的是 MySQL 的 DATETIME 文本，掐到分钟就够看（同 AdminContentPage 的 stamp） */
function stamp(v: string | null): string {
  return v ? String(v).slice(0, 16).replace('T', ' ') : '—'
}
