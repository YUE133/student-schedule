import { useState } from 'react'
import { ApiError } from '@/api/http'
import { useUserStore } from '@/store/useUserStore'
import Sheet from '@/components/Sheet'

/**
 * 注销账号的二次确认弹层。
 *
 * 为什么不复用现成的东西：项目里 5 处危险操作全是原生 `window.confirm`，
 * 而这里要**输密码**，`window.confirm` 做不到，只能自建。
 *
 * 壳子是共用的 `Sheet`（`@/components/Sheet`），本文件只管内容与 `submit` 逻辑。
 * 两处是刻意的：
 *   1. **允许点遮罩关闭**（`dismissible`）—— 全站只有这一个这么做。别处不开是因为
 *      误触会丢数据（上传面板丢掉选好的照片、答题面板丢掉作答状态），而这个弹层
 *      点了只是取消，取消比误注销安全。
 *   2. 错误用输入框下方的内联红字，**不用 toast** —— 贴着出错的输入框，
 *      不打断操作，也不会被 z-[60] 的 ToastHost 盖住。
 */

interface Props {
  onClose: () => void
  /** 「将被永久删除」清单。全部来自 ProfilePage 已有的 store，不需要新接口 */
  summary: { courses: number; checkins: number; photos: number; deeds: number; points: number }
}

export default function DeleteAccountSheet({ onClose, summary }: Props) {
  const deleteAccount = useUserStore((s) => s.deleteAccount)
  const [pwd, setPwd] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  const rows: [string, string][] = [
    ['课程', `${summary.courses} 门`],
    ['打卡记录', `${summary.checkins} 次`],
    ['影集照片', `${summary.photos} 张`],
    ['好人好事', `${summary.deeds} 条`],
    ['积分', `${summary.points} 分（含全部积分明细）`],
  ]

  async function submit() {
    if (busy || !pwd) return
    setBusy(true)
    setErr('')
    try {
      await deleteAccount(pwd)
      // 成功**不复位 busy**：store 已置 guest，RequireAuth 紧接着就把整个 AppShell
      // 连带本弹层一起卸载、跳到登录页。按钮停在「正在注销…」正好挡住连点。
    } catch (e) {
      // 失败时账号还在、人也还登录着，必须留在本页把原因说清楚。
      // 后端对「密码错」回的是 400 而不是 401 —— 401 会被 http.ts 当成会话过期，
      // 清 token 把人踢回登录页并弹一句「登录已过期」，那才是真的误导。
      setErr(e instanceof ApiError ? e.message : '注销失败，请稍后重试')
      setBusy(false)
    }
  }

  return (
    // ⚠️ `<form>` 挪进正文了 —— 面板本身不再是 form（`Sheet` 是共用的三段式壳）。
    //    portal 只换 DOM 位置、不动 React 树，所以 onSubmit 与输入框的 autoFocus 照常。
    //    提交按钮留在 form 内部、**没有**搬进 `Sheet` 的 footer：搬出去会让原生回车
    //    提交失效（理由写在 Sheet.tsx 的 footer 注释上）。
    <Sheet title="注销账号" onClose={onClose} busy={busy} dismissible>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <p className="rounded-lg border border-cinnabar/30 bg-cinnabar/10 px-3 py-2 text-[0.75rem] leading-relaxed text-cinnabar">
          这是<span className="font-semibold">永久删除</span>
          ，没有回收站、不能撤销、也找不回来。下面这些会立刻从服务器上消失。
        </p>

        <div className="mt-3.5 rounded-lg border border-line/70 bg-white/50 px-3 py-2.5">
          <p className="text-[0.75rem] font-medium text-ink">将被永久删除</p>
          <dl className="mt-1.5 flex flex-col gap-1">
            {rows.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3">
                <dt className="text-[0.71875rem] text-muted">{k}</dt>
                <dd className="text-[0.71875rem] font-medium text-ink">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 border-t border-line/60 pt-2 text-[0.6875rem] leading-relaxed text-muted">
            账号本身也一并删除，登录名会被释放 —— 别人可以再用它注册。
          </p>
        </div>

        <label className="label mt-4" htmlFor="del-account-pwd">
          输入你的登录密码确认
        </label>
        <input
          id="del-account-pwd"
          type="password"
          className="field"
          value={pwd}
          autoFocus
          disabled={busy}
          autoComplete="current-password"
          placeholder="密码"
          onChange={(e) => {
            setPwd(e.target.value)
            // 用户一开始改输入就撤掉上一次的报错，别让红字一直在那儿吓人
            if (err) setErr('')
          }}
        />

        {err && <p className="mt-2 text-[0.75rem] leading-relaxed text-cinnabar">{err}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn-ghost" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            className="btn-ghost text-cinnabar"
            disabled={busy || !pwd.trim()}
          >
            {busy ? '正在注销…' : '确认注销'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
