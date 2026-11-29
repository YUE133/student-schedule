import type { ReactNode } from 'react'
import Sheet from '@/components/Sheet'
import { IconCheck, IconExternal } from '@/components/Icons'
import { remindersAvailable } from '@/native/reminders'
import { useReminderStore } from '@/store/useReminderStore'
import { useToastStore } from '@/store/useToastStore'

/** 常见几家的入口路径。写的是「从设置页怎么走」，不写具体版本的界面名字 */
const BRANDS: [string, string][] = [
  ['vivo / iQOO', '设置 → 电池 → 后台耗电管理 → 允许；自启动在「i 管家 → 应用管理 → 权限管理 → 自启动」'],
  ['小米 / 红米', '设置 → 应用设置 → 本应用 → 自启动打开；省电策略 → 无限制'],
  ['华为 / 荣耀', '设置 → 应用 → 应用启动管理 → 本应用改成「手动管理」，三项都打开'],
  ['OPPO / 一加 / realme', '设置 → 应用管理 → 本应用 → 耗电管理 → 允许完全后台行为'],
  ['三星 / 其他安卓', '设置 → 应用 → 本应用 → 电池 → 不受限制；自启动没有这个开关的系统可以跳过第 2 步'],
]

/**
 * 「提醒不响？」的排查引导。
 *
 * 从设置页那行「提醒不响？检查自启动和后台耗电管理」进来。存在的理由：提醒排上了
 * 却一声不吭，**九成不是我们的 bug，而是系统把这台应用管住了** —— 通知权限、
 * 自启动、后台耗电管理三道闸，任何一道关着，闹钟都会在响之前被清掉。用户拿到手
 * 只会看到「说好的提醒没来」，所以得有一页把这三道闸一次讲清、并且一步能跳过去。
 *
 * ## 只做「讲清楚 + 跳到应用设置页」，不做厂商私有深链
 *
 * Android 没有「自启动」这个标准设置页，各家的入口名字、位置、甚至有没有都不一样；
 * 想直达只能猜厂商私有 Activity，猜错就是一次什么都没发生的点击。这里给的是
 * **每条路怎么走**的文字 + 一个一定打得开的落点（本应用的应用详情页，
 * `openAppSettings()`，线上那版 App 已经在用它），猜不中厂商的那点收益不值得
 * 换一个「按了没反应」的按钮。
 *
 * ⚠️ 最后一步「发一条测试提醒」不是装饰：它走的是**和正式提醒完全一样的路径**
 *    （闹钟 → 广播 → 通知，见 NativeRemindersPlugin 的 notifyTest），10 秒后
 *    真弹出来才算全通。前面几项让用户自己判断「开没开」，都不如这一下自证。
 * ⚠️ 网页版三个按钮全是空动作（`remindersAvailable()` 为 false，store 直接返回），
 *    所以这里明写一句「只对手机 App 有效」—— 按了没反应又不解释，比没有这页更糟。
 */
export default function ReminderHelpSheet({ onClose }: { onClose: () => void }) {
  const permission = useReminderStore((s) => s.permission)
  const refreshPermission = useReminderStore((s) => s.refreshPermission)
  const openNotificationSettings = useReminderStore((s) => s.openNotificationSettings)
  const openAppSettings = useReminderStore((s) => s.openAppSettings)
  const notifyTest = useReminderStore((s) => s.notifyTest)
  const push = useToastStore((s) => s.push)

  const native = remindersAvailable()

  return (
    <Sheet
      title="提醒不响？照这几步查"
      subtitle="通知权限 · 自启动 · 后台耗电管理"
      onClose={onClose}
      dismissible
      footer={
        <div className="flex flex-col gap-2">
          <button
            type="button"
            className="btn-primary w-full"
            onClick={() => void openAppSettings()}
          >
            <IconExternal className="h-4 w-4" />
            打开本应用的设置页
          </button>
          <button
            type="button"
            className="btn-ghost w-full"
            onClick={() => {
              void notifyTest()
              // 不等通知真的弹出来（那是 10 秒后的事），当场先给个「排上了」的回执
              push('10 秒后会弹一条测试提醒，看到它说明全通了')
            }}
          >
            发一条测试提醒
          </button>
        </div>
      }
    >
      <p className="text-[0.78125rem] leading-relaxed text-muted">
        提醒是手机系统按点弹的。下面三项里只要有一项没放开，闹钟就会在响之前
        被系统清掉——时间对、内容对，就是不响。
      </p>

      {!native && (
        <p className="mt-3 rounded-lg border border-line/70 bg-white/60 px-3 py-2.5 text-[0.71875rem] leading-relaxed text-muted">
          你在用网页版。这三项是手机系统的开关，只有装了 App 才用得上——网页版关掉
          浏览器就没有提醒了。
        </p>
      )}

      <div className="mt-4 flex flex-col gap-4">
        <Step n="1" title="允许通知">
          {permission === 'granted' ? (
            <p className="flex items-center gap-1.5 text-moss">
              <IconCheck className="h-3.5 w-3.5" />
              已经打开了，这一项没问题。
            </p>
          ) : (
            <>
              <p>
                通知总开关关着的话，提醒连系统门都进不去。系统会在你打开「课程提醒」
                开关时问一次，允许之后就不会再问——所以拒过一次的话，得自己到设置里开。
              </p>
              <button
                type="button"
                className="mt-2 text-moss underline-offset-2 hover:underline"
                onClick={() => {
                  void openNotificationSettings()
                  // 用户可能就在系统页里放行后直接返回，回来时复查一次状态
                  void refreshPermission()
                }}
              >
                去打开通知权限
              </button>
            </>
          )}
        </Step>

        <Step n="2" title="打开「自启动」">
          <p>
            让本应用自己能启动。手机重启、或者系统清后台之后，闹钟要靠它自己重新排上。
            关着的话，重启一次提醒就再也不响了，直到你手动打开 App。
          </p>
        </Step>

        <Step n="3" title="把「后台耗电管理」放开">
          <p>
            把本应用设成「无限制 / 允许后台高耗电 / 允许完全后台行为」。省电策略一旦
            盯上它，App 会被冻在后台——排好的闹钟跟着一起冻住，到点不响。
          </p>
        </Step>
      </div>

      {/* 各家的入口名字差得远，与其让用户自己在设置里翻，不如直接把话说到位 */}
      <div className="mt-4 rounded-xl border border-line/70 bg-white/50 p-3.5">
        <p className="text-[0.78125rem] font-medium text-ink">不同手机在哪儿找</p>
        <dl className="mt-2 flex flex-col gap-1.5 text-[0.71875rem] leading-relaxed text-muted">
          {BRANDS.map(([brand, path]) => (
            <div key={brand} className="flex gap-2">
              <dt className="w-[6.5rem] shrink-0 text-ink">{brand}</dt>
              <dd className="min-w-0 flex-1">{path}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2.5 text-[0.6875rem] leading-relaxed text-pale">
          找不到也别纠结，第 2、3 步那两个开关常年躲在上面这几条路里；实在没有，
          先做第 4 步验一下，能弹出来就说明已经是通的。
        </p>
      </div>

      <div className="mt-4 flex flex-col gap-4">
        <Step n="4" title="锁一下后台（可选，但很管用）">
          <p>
            打开最近任务（多任务键或从底部上划停住），在本应用的卡片上长按或下拉，
            点「锁定」。锁住之后，一键清理不会再把它顺手清掉。
          </p>
        </Step>
        <Step n="5" title="当场验一下">
          <p>
            点下面那个「发一条测试提醒」，10 秒后应该会弹出一条通知。弹出来了，
            就说明这几项都通了；没弹，再回头看看第 1 步。
          </p>
        </Step>
      </div>

      <p className="mt-4 text-[0.6875rem] leading-relaxed text-pale">
        都通了还是偶尔不响？多半是当天那次被系统的省电策略临时压住了——第二天照常。
      </p>
    </Sheet>
  )
}

/** 一步：序号 + 一句标题 + 正文 */
function Step({ n, title, children }: { n: string; title: string; children: ReactNode }) {
  return (
    <div className="flex gap-3">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-moss/10 text-[0.65625rem] font-medium text-moss">
        {n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[0.8125rem] text-ink">{title}</p>
        <div className="mt-1 text-[0.71875rem] leading-relaxed text-muted">{children}</div>
      </div>
    </div>
  )
}
