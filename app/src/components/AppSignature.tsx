/**
 * 应用署名。
 *
 * 文案由使用者本人指定，姓名公开为「岳X辰」（不写全名）。两处使用：
 *   - 启动闪屏底部（仅安卓原生壳，见 SplashGate.tsx）
 *   - 登录页底部（网页版与安卓壳共用）
 *
 * ⚠️ 文字**照原文保留**，包括方括号、空格和 `deep seek V4.1 flash` 的写法。
 *    这里只负责排版，不做文案改写；改字之前先确认本人是否要改。
 * ⚠️ 颜色由调用方通过 className 传入：登录页是米白底上的浅灰，闪屏是深色底上的
 *    半透明白，两处对比度要求不一样，不能在这里写死。
 */
export const APP_SIGNATURE =
  '此应用为[牡丹江大学] [信息与电气工程学院] [计应266班][岳X辰][使用deep seek V4.1 flash模型制作]'

interface Props {
  className?: string
}

export default function AppSignature({ className = '' }: Props) {
  return (
    /* `break-words`：窄屏下长串方括号内容能正常折行，不会把登录卡片撑出横向滚动条 */
    <p className={`text-center leading-relaxed break-words ${className}`}>{APP_SIGNATURE}</p>
  )
}
