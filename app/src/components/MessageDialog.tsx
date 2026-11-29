import { useEffect, useState } from 'react'
import Sheet from '@/components/Sheet'
import { useMessageStore } from '@/store/useMessageStore'
import { useUserStore } from '@/store/useUserStore'
import type { Message } from '@/types'
import { fmtDateTime } from '@/utils/date'

/**
 * 这次启动里，「欢迎弹窗」已经认领给谁了。null = 还没弹过。
 *
 * ⚠️ 用**模块级**变量，不用 useState / useRef —— 那两样都随组件重挂而重置。
 *    外壳一旦重挂（路由改造、HMR、原生壳重建 WebView），上一条通知已经按过
 *    「我知道了」，重置后就会接着弹下一条，看着像「切个页面就冒一条通知」。
 * ⚠️ 存的是**用户 id**不是布尔值：一台机器上 A 退出、B 登录（教室电脑是常态），
 *    B 得看到自己的那条。同一个账号重登不重弹 —— 那一趟他已经看过了。
 * ⚠️ 放在这个模块里、由两个外壳共用（学生端 AppShell / 后台 AdminShell）：
 *    两个外壳各自记一份的话，学生端弹过的，后台还会再弹一次。
 */
let greetedUser: number | null = null

/**
 * 启动弹窗的接线。**两个外壳都要挂**（学生端和后台是两套壳子，一路进一个）。
 *
 * 时机刚刚好 —— 两个外壳的闸门都只在 `status === 'ready'` 时放行，
 * 而 ready 要等 `enterApp()` 里的 `loadAll()`（含 `messages.load()`）跑完
 * （router.tsx 的两个 Require*、bootstrap.ts:48-59，管理员登录也走这里面：
 * LoginPage.tsx:108）。所以这个 effect 第一次跑时 `items` 已经是全的：
 * 不用等、也不用在这儿再 load 一次。
 *
 * `items` 按 id 倒序（后端 ORDER BY id DESC），**第一条未读就是最新的那条**，
 * 正好对上「只弹最新的一条」。
 */
export function useStartupMessage(): { popup: Message | null; ack: () => void } {
  const items = useMessageStore((s) => s.items)
  const markRead = useMessageStore((s) => s.markRead)
  const uid = useUserStore((s) => s.user?.id)
  const [popup, setPopup] = useState<Message | null>(null)

  useEffect(() => {
    if (uid == null || greetedUser === uid) return
    // 一条未读都没有也要记上：否则这一趟里管理员正好来一条，会当场弹出来打断人
    greetedUser = uid
    const m = items.find((x) => !x.readAt)
    if (m) setPopup(m)
  }, [items, uid])

  return {
    popup,
    /**
     * 「我知道了」＝ 已读。红点随之消失，下次启动也不再弹这一条。
     * 标记失败（断网）也让弹窗关掉、这一趟不再弹：它挡着整页 UI，比一次没记上的已读更碍事。
     */
    ack: () => {
      if (popup) void markRead(popup.id)
      setPopup(null)
    },
  }
}

/**
 * 启动时的站内信弹窗。
 *
 * 打开 App / 网页时，只要还有未读，就把**最新那一条**摆到脸前 —— 站内信不该
 * 躺在消息中心的红点后面等人自己来翻。正文照搬全文、不做摘要：这条弹窗存在的
 * 理由就是「不点进去也知道说了什么」。
 *
 * ## 只弹一条、弹过就算读过
 *
 * 规格是「只弹最新的一条」+「按我知道了算已读」，所以这里是**单条**弹窗：
 * 不排队、不挂「还有 N 条未读」的尾巴。这一条消化掉，红点少一个；下次打开
 * 再弹下一条。想一次清完，消息中心右上角有「全部已读」。
 *
 * ⚠️ 弹层复用 `Sheet`（全站唯一的弹层实现）而**不自写**一个 fixed 遮罩：
 *    每个页面根节点都带 `.animate-rise`（transform 动画挂着不摘），自写的
 *    modal 会被那个 div 捕获成包含块，手机上遮罩铺不满屏。详见 Sheet.tsx 文件头。
 * ⚠️ `dismissible` 保持默认的 false —— 点遮罩不关。关它的路是「我知道了」和
 *    右上角那个 X，两个都是「我确认收到了」，语义一致。
 */
export default function MessageDialog({
  message,
  onClose,
}: {
  message: Message
  onClose: () => void
}) {
  return (
    <Sheet
      title={message.title}
      subtitle={message.kind === 'update' ? '版本更新' : '通知'}
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary w-full" onClick={onClose}>
          我知道了
        </button>
      }
    >
      <p className="text-[0.71875rem] text-pale">{fmtDateTime(message.createdAt)}</p>
      {/* 版本更新的正文是「更新说明」那几条，段间用空行隔开 —— pre-line 正好还原 */}
      <p className="mt-2.5 whitespace-pre-line text-[0.8125rem] leading-relaxed text-muted">
        {message.body}
      </p>
    </Sheet>
  )
}
