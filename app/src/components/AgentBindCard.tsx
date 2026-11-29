import { useEffect, useState } from 'react'
import { request } from '@/api/http'
import { useToastStore } from '@/store/useToastStore'

/**
 * 班级 AI 管家 · 6 位绑定码。
 *
 * 用户在「我的」页填**班级管家**的账号密码，本站后端在服务器内部转给
 * 127.0.0.1:8090 验一次，换回一个 6 位码。为什么不能自动认人：两套系统
 * 账号完全不互通（68 个清风号 vs 614 个管家号，登录名交集为 0），只能让
 * 用户显式提供管家账号。
 *
 * 安全：密码只跟着这一次请求走，不写 localStorage、不写日志、后端不落库。
 * 请求成功后立刻 setPassword('') 把它从内存里抹掉。
 */

interface BindResult {
  code: string
  expiresAt: string
  name: string
  role: string
  className: string | null
}

const ROLE_LABEL: Record<string, string> = {
  teacher: '教师',
  student: '学生',
  admin: '管理员',
}

export default function AgentBindCard() {
  const push = useToastStore((s) => s.push)

  const [login, setLogin] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<BindResult | null>(null)
  const [left, setLeft] = useState(0)

  // 倒计时按 expiresAt 算，而不是每次减一 —— 切后台再回来不会飘
  useEffect(() => {
    if (!result) return
    const tick = () => {
      const ms = new Date(result.expiresAt).getTime() - Date.now()
      setLeft(ms > 0 ? Math.floor(ms / 1000) : 0)
    }
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [result])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      const data = await request<BindResult>('/api/agent-bind/issue', {
        method: 'POST',
        body: { login: login.trim(), password },
      })
      setResult(data)
      // 密码用完立刻抹掉，别让它躺在组件状态里
      setPassword('')
      push('绑定码已生成', 'ok')
    } catch (err) {
      push(err instanceof Error ? err.message : '生成失败，请重试', 'err')
    } finally {
      setBusy(false)
    }
  }

  const copy = async () => {
    if (!result) return
    try {
      await navigator.clipboard.writeText(result.code)
      push('绑定码已复制', 'ok')
    } catch {
      push('复制失败，请长按数字手动复制', 'err')
    }
  }

  return (
    <section className="card mt-3 p-4">
      <h3 className="text-[0.8125rem] font-medium text-ink">班级 AI 管家 · 绑定码</h3>

      {result ? (
        <>
          <p className="mt-2 text-[0.71875rem] leading-relaxed text-muted">
            把这串数字发给智能体：绑定码 {result.code}
          </p>
          <div className="mt-3 text-center text-[2.5rem] font-semibold tabular-nums tracking-[0.2em] text-moss">
            {result.code}
          </div>
          <p className="mt-1 text-center text-[0.71875rem] text-muted">
            {left > 0
              ? `${Math.floor(left / 60)} 分 ${left % 60} 秒后失效`
              : '已失效，请重新生成'}
          </p>
          <p className="mt-2 text-center text-[0.71875rem] text-muted">
            {result.name} · {ROLE_LABEL[result.role] ?? result.role}
            {result.className ? ` · ${result.className}` : ''}
          </p>
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn-primary flex-1" onClick={copy} disabled={left <= 0}>
              复制
            </button>
            <button type="button" className="btn-ghost flex-1" onClick={() => setResult(null)}>
              重新生成
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={submit} className="mt-2 flex flex-col gap-3">
          <p className="text-[0.71875rem] leading-relaxed text-muted">
            在星辰智能体里查课表、看班级情况，需要一个 6 位绑定码。填
            <b className="text-ink">班级管家</b>的账号密码（不是本网站的），点一下就出码。
          </p>
          <label>
            <span className="label">班级管家账号</span>
            <input
              className="field"
              autoComplete="off"
              placeholder="学号 / 工号"
              value={login}
              onChange={(e) => setLogin(e.target.value)}
            />
          </label>
          <label>
            <span className="label">班级管家密码</span>
            <input
              className="field"
              type="password"
              autoComplete="off"
              placeholder="只用于换码，本站不保存"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="btn-primary w-full"
            disabled={busy || !login.trim() || !password}
          >
            {busy ? '生成中…' : '生成绑定码'}
          </button>
        </form>
      )}
    </section>
  )
}
