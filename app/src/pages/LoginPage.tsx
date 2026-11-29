import { useState, type FormEvent } from 'react'
import { Capacitor } from '@capacitor/core'
import { Navigate, useNavigate } from 'react-router-dom'
import { ApiError } from '@/api/http'
import { BRAND, LOGIN_SUBTITLE } from '@/brand'
import AppSignature from '@/components/AppSignature'
import ClassPicker, { type ClassSelection } from '@/components/ClassPicker'
import { IconArrowRight, IconChevronLeft, IconShield, IconSparkle } from '@/components/Icons'
import { enterApp } from '@/store/bootstrap'
import { useUserStore } from '@/store/useUserStore'

/**
 * 演示账号，预填好，评委现场一点就能进。
 *
 * ⚠️ 安卓壳（`Capacitor.isNativePlatform()`）里这套整个下架 —— 既不预填，
 *    也不渲染下面那张入口卡。网页版照旧保留：那才是演示时用的那一份。
 *    判据只取「是不是原生壳」，**不按屏幕宽度** —— 手机上用浏览器打开网站，
 *    看到的仍是网页版，仍然该有这些。
 *
 *    口令是明文写在这里的，两个构建都会把它带进包里。但它本来就躺在网页版
 *    可公开下载的 JS 里，抹掉不增加任何安全性，所以不做特殊处理。
 *
 *    ⚠️ 正因为口令是公开的，这个账号**必须是一个专用的一次性账号**（`demo`），
 *    不能是任何一个真人在用的号 —— 谁都能登进来改它的课表、删它的照片。
 *    后端 `config.demoUsername` 认的是同一个名字，两边要一致。
 */
const DEMO = { username: 'demo', password: 'demo123456' }

type Mode = 'login' | 'register'

export default function LoginPage() {
  const status = useUserStore((s) => s.status)
  const role = useUserStore((s) => s.user?.role)
  const login = useUserStore((s) => s.login)
  const register = useUserStore((s) => s.register)
  const logout = useUserStore((s) => s.logout)
  const nav = useNavigate()

  /** 安卓壳。这个文件里用它两处：不预填账号、不渲染演示账号卡（见上方 DEMO 的注释） */
  const isNative = Capacitor.isNativePlatform()

  const [mode, setMode] = useState<Mode>('login')
  /**
   * 是不是走的管理员入口。
   *
   * ⚠️ 刻意**不做成第三个 mode**：登录接口就一个 /api/auth/login，管理员这条
   *    只是多带一个 asAdmin、并且进去之后落 /admin —— 做成第三个 tab 会把
   *    这个 380px 宽的卡片挤爆（「注册新账号」五个字已经占满了）。
   */
  const [adminMode, setAdminMode] = useState(false)
  // 初值直接就定下来，而不是挂个 useEffect 事后擦掉 —— 安卓壳里连一帧都不该
  // 闪出演示账号
  const [username, setUsername] = useState(isNative ? '' : DEMO.username)
  const [displayName, setDisplayName] = useState('')
  const [password, setPassword] = useState(isNative ? '' : DEMO.password)
  /**
   * 注册时填的「学院 / 专业 / 班级 / 学号」—— **全是选填**。
   *
   * ⚠️ 不能做成必填。学院里还没建完班级的时候，卡在这一步等于不让人注册；
   *    这几样注册后在「我的 → 个人资料」里随时能补能改（后端 PATCH /api/me）。
   */
  const [classSel, setClassSel] = useState<ClassSelection>({
    classId: null,
    college: '',
    major: '',
    cls: null,
  })
  const [studentNo, setStudentNo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  // 已登录（比如刚提交完表单）就直接进应用。
  // ⚠️ 必须看 role：不然管理员刷新一次页面会被送进空荡荡的学生端，以为数据丢了
  if (status === 'ready') {
    return <Navigate to={role === 'admin' ? '/admin' : '/courses'} replace />
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setErr('')
    setBusy(true)
    try {
      if (mode === 'login') await login(username.trim(), password, adminMode)
      else {
        await register({
          username: username.trim(),
          displayName: displayName.trim(),
          password,
          classId: classSel.classId,
          studentNo: studentNo.trim(),
          // 选了班级就不送自填的学院/专业 —— 后端本来就以班级的为准，
          // 送一个会被忽略的值只会让人以为自己填的那个生效了
          college: classSel.classId ? '' : classSel.college,
          major: classSel.classId ? '' : classSel.major,
        })
      }

      // 管理员入口走同一个接口，权限由服务端的 role 决定。后端已经拒绝过非管理员了，
      // 这里是第二道：万一连的是老版本后端（没有那道闸），手上会留着一个学生会话。
      // 立刻退掉它 —— 否则页面进不去后台、也没报错，人就一路点到学生端去了。
      if (adminMode && useUserStore.getState().user?.role !== 'admin') {
        await logout()
        setErr('这个账号不是管理员，请使用管理员账号登录。')
        return
      }

      // 数据加载完才置 ready，页面出现时就是有内容的。
      // 注册完这一次会顺手讨一次通知权限（课程提醒要用）；登录不讨。
      await enterApp(mode !== 'login')
      nav(adminMode ? '/admin' : '/courses', { replace: true })
    } catch (e2) {
      setErr(e2 instanceof ApiError ? e2.message : '登录失败，请稍后重试')
    } finally {
      setBusy(false)
    }
  }

  /** 切进 / 切出管理员入口。进出都清空表单并清掉预填的演示账号 */
  function switchAdminMode(next: boolean) {
    setAdminMode(next)
    setErr('')
    setMode('login')
    setUsername('')
    setPassword('')
    setDisplayName('')
    resetProfileFields()
  }

  function switchMode(next: Mode) {
    setMode(next)
    setErr('')
    resetProfileFields()
    if (next === 'login') {
      setUsername(DEMO.username)
      setPassword(DEMO.password)
    } else {
      setUsername('')
      setPassword('')
    }
  }

  /**
   * 清掉班级 / 学号 / 学院。
   *
   * ⚠️ 两个切换函数都要调它。切到「登录」却不擦这几样的话，下次切回注册，
   *    表单里会留着上一轮填的班级 —— 在演示机上这就是「换了个人填，班级还是
   *    上一个的」，而这类错填不会报错，只会安静地进库。
   */
  function resetProfileFields() {
    setClassSel({ classId: null, college: '', major: '', cls: null })
    setStudentNo('')
  }

  const canSubmit =
    username.trim().length >= 3 && password.length >= 6 && (mode === 'login' || displayName.trim().length > 0)

  return (
    <div className="flex min-h-app items-center justify-center px-4 py-10">
      <div className="w-full max-w-[380px]">
        {/* 品牌。管理员模式下换个底色和副标题，一眼能看出「这是后台，不是学生端」 */}
        <div className="mb-6 flex flex-col items-center text-center">
          <span
            className={`flex h-12 w-12 items-center justify-center rounded-2xl text-[1.25rem] font-bold text-white ${
              adminMode ? 'bg-cinnabar' : 'bg-moss'
            }`}
          >
            {BRAND.glyph}
          </span>
          <h1 className="mt-3.5 text-[1.1875rem] font-bold text-ink">{BRAND.name}</h1>
          <p className="mt-1 text-[0.75rem] text-muted">
            {adminMode ? '管理后台 · 仅限管理员' : LOGIN_SUBTITLE}
          </p>
        </div>

        <div className="card p-5">
          {/* 管理员模式：整条切换栏换成一条提示。管理员没有「注册」这回事 */}
          {adminMode ? (
            <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-cinnabar/25 bg-cinnabar/[.06] px-3 py-2.5">
              <IconShield className="mt-0.5 h-4 w-4 shrink-0 text-cinnabar" />
              <div className="min-w-0 flex-1">
                <div className="text-[0.75rem] font-medium text-cinnabar">管理员登录</div>
                <div className="mt-0.5 text-[0.6875rem] leading-relaxed text-muted">
                  请使用管理员账号登录。
                </div>
              </div>
            </div>
          ) : (
            <div className="mb-4 flex rounded-lg bg-paper/70 p-1">
              {(
                [
                  ['login', '登录'],
                  ['register', '注册新账号'],
                ] as [Mode, string][]
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => switchMode(k)}
                  className={`flex-1 rounded-md py-1.5 text-[0.78125rem] transition ${
                    mode === k ? 'bg-white font-medium text-ink shadow-sm' : 'text-muted'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          <form onSubmit={submit} className="flex flex-col gap-3">
            <label>
              <span className="label">登录名</span>
              <input
                className="field"
                autoComplete="username"
                placeholder="字母、数字、下划线"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>

            {mode === 'register' && (
              <label>
                <span className="label">姓名</span>
                <input
                  className="field"
                  placeholder="显示在页面上，例如：张三"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </label>
            )}

            {/* 学院 / 专业 / 班级 / 学号。全是选填 —— 一个还没建完班级的学院
                不该把注册流程卡住，这几样之后在「我的 → 个人资料」里随时能补能改。
                放在密码之前：注册流程从「你是谁」到「怎么进来」，密码收尾。 */}
            {mode === 'register' && (
              <>
                <ClassPicker value={classSel} onChange={setClassSel} />

                <label>
                  <span className="label">学号（选填）</span>
                  <input
                    className="field"
                    placeholder="例如：2025001"
                    value={studentNo}
                    onChange={(e) => setStudentNo(e.target.value)}
                  />
                </label>
              </>
            )}

            <label>
              <span className="label">密码</span>
              <input
                className="field"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder="至少 6 位"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>

            {err && (
              <p className="rounded-lg border border-cinnabar/30 bg-cinnabar/10 px-3 py-2 text-[0.75rem] leading-relaxed text-cinnabar">
                {err}
              </p>
            )}

            <button
              type="submit"
              className={`mt-1 w-full ${adminMode ? 'btn bg-cinnabar text-white hover:bg-cinnabar/90' : 'btn-primary'}`}
              disabled={!canSubmit || busy}
            >
              {busy ? '处理中…' : adminMode ? '进入管理后台' : mode === 'login' ? '登录' : '注册并进入'}
              {!busy && <IconArrowRight className="h-4 w-4" />}
            </button>
          </form>

          {mode === 'register' && (
            <p className="mt-3 text-[0.6875rem] leading-relaxed text-pale">
              新账号是一张空白课表，可以从「导入课表」开始，也可以自己逐门录入。
            </p>
          )}
        </div>

        {/* 演示账号卡。管理员模式下、以及安卓壳里都藏起来 */}
        {!adminMode && !isNative && (
          <button
            type="button"
            className="mt-3 flex w-full items-start gap-2.5 rounded-card border border-dashed border-moss/30 bg-moss/[.04] px-3.5 py-3 text-left transition hover:border-moss/50"
            onClick={() => {
              switchMode('login')
              setUsername(DEMO.username)
              setPassword(DEMO.password)
            }}
          >
            <IconSparkle className="mt-0.5 h-4 w-4 shrink-0 text-moss" />
            <span className="min-w-0 flex-1">
              <span className="block text-[0.75rem] font-medium text-moss">使用演示账号</span>
              <span className="mt-0.5 block text-[0.71875rem] leading-relaxed text-muted">
                {DEMO.username} / {DEMO.password}（已预填，直接点登录即可）
              </span>
            </span>
          </button>
        )}

        {/* 管理员入口 / 返回。
            ⚠️ 这里**只写「管理员登录」四个字，不写账号是什么** ——
               这台站是公网可达的 HTTP 明文站，把账号写在这儿等于把门牌号
               贴在大门口。账号由使用者自己知道。 */}
        <button
          type="button"
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-card border border-dashed border-line px-3.5 py-2.5 text-[0.71875rem] text-muted transition hover:border-moss/40 hover:text-moss"
          onClick={() => switchAdminMode(!adminMode)}
        >
          {adminMode ? (
            <>
              <IconChevronLeft className="h-3.5 w-3.5" />
              返回学生登录
            </>
          ) : (
            <>
              <IconShield className="h-3.5 w-3.5" />
              管理员登录
              <IconArrowRight className="h-3.5 w-3.5" />
            </>
          )}
        </button>

        {!adminMode && (
          <p className="mt-4 flex items-start gap-2 px-1 text-[0.6875rem] leading-relaxed text-pale">
            <IconShield className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            数据保存在服务器上，换设备登录同一个账号就能看到。每位同学的数据互相隔离。
          </p>
        )}

        {/* 应用署名。网页版与安卓壳共用这一页，两边都会显示 */}
        <AppSignature className="mt-4 px-1 text-[0.625rem] text-muted" />
      </div>
    </div>
  )
}
