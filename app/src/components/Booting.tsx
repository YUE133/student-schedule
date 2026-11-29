import { BRAND } from '@/brand'

/** 全屏过渡界面：分包加载、恢复会话、拉数据时用 */
export default function Booting({ label = '正在打开…' }: { label?: string }) {
  return (
    <div className="flex min-h-app items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-moss text-[1.0625rem] font-bold text-white">
          {BRAND.glyph}
        </span>
        <span className="text-[0.75rem] text-muted">{label}</span>
      </div>
    </div>
  )
}
