import { useRef, useState } from 'react'
import { IconCamera } from '@/components/Icons'
import { useBackgroundStore, VEIL_MAX, VEIL_MIN } from '@/store/useBackgroundStore'
import { PRESETS, type BgPresetId } from '@/utils/background'

/**
 * 「我的 → 背景壁纸」（网页版）与「设置 → 背景壁纸」（安卓壳）。
 *
 * 结构照抄「外观质感」那一节的手写按钮组，刻意不抽公共组件 —— 两处的交互其实
 * 不一样（这边多一个上传和一条滑块），硬抽出来的参数比两段 jsx 还长。
 *
 * ## ⚠️ 这里**不内置任何图片**，这是定下来的取舍
 *
 * 曾经考虑过内置一套程序化画的插画（人物 / 动物 / 景色 / 城市景观 / 城市地标 /
 * furry）。最后没做，走「用户自己从相册选」这一条 —— 见下面 `ART_KINDS` 的注释。
 * **要加内置背景的话，加在 `utils/background.ts` 的 `PRESETS` 里**（那是纯配色
 * 变体，零资源、天然落在色板里），不要在这个文件里塞图片数据。
 *
 * ## 为什么浓度滑块下面要显示对比度读数
 *
 * 照片模式有一套**自动保底**（`utils/background.ts` 的 `solvePhoto`）：照片太暗时
 * 会自动抬卡片底膜，抬到硬上限还不够就把浓度压回去。这套机制如果不可见，用户只会
 * 觉得「我明明拉到 85% 了，怎么看着不像」—— 所以这里把生效浓度和对比度一起报出来。
 * 保底是承诺，读数是对账。
 */

/** 宣纸原味 + 三个内置预设。`null` 就是回默认那档。 */
const PICKS: { id: BgPresetId | null; label: string }[] = [
  { id: null, label: '宣纸' },
  ...PRESETS.map((p) => ({ id: p.id, label: p.label })),
]

/**
 * 题材建议。
 *
 * ⚠️ 这**不是分类筛选，也不对应站内任何图片** —— 背景全靠用户从相册挑。这组
 *    标签唯一的用处是：点一下，告诉用户「这一类图该怎么选」。
 *
 *    之所以值得写：挑错的代价是实打实的，而且用户看不出来自己挑错了 ——
 *    太暗的图会被自动保底压低浓度（用户只会觉得「我明明拉到 85% 了」），
 *    主体在正中的图会被卡片和底部 Tab 栏整个压住（用户只会觉得「这图不好看」）。
 *    这些话说在前面，比事后再解释便宜。
 *
 * ⚠️ 六类是照着用户提的那份清单列的（人物 / 动物 / 景色 / 城市景观 /
 *    城市地标 / furry），别随手改名字 —— 用户是按这几个词找东西的。
 */
const ART_KINDS: { label: string; tip: string }[] = [
  { label: '人物', tip: '单人侧影或半身最好，人别站在正中间 —— 卡片和底部 Tab 栏会压住画面中心。' },
  { label: '动物', tip: '猫狗的侧影最省心，毛色浅的比深的好；主体同样避开正中。' },
  { label: '景色', tip: '远山、海面、草原这类大面积渐变的图最合适，画面越干净越好。' },
  { label: '城市景观', tip: '天际线、街道纵深都行。夜景挑灯多的，太暗的会被自动压低浓度。' },
  { label: '城市地标', tip: '地标放画面偏上或偏下、中间留白；正中的话会被卡片整个盖住。' },
  { label: 'furry', tip: '浅色或亮色的兽设插画效果最好；高饱和的大色块会盖过玻璃的折射。' },
]

export default function BackgroundPicker() {
  const kind = useBackgroundStore((s) => s.kind)
  const presetId = useBackgroundStore((s) => s.presetId)
  const src = useBackgroundStore((s) => s.src)
  const veil = useBackgroundStore((s) => s.veil)
  const applied = useBackgroundStore((s) => s.applied)
  const setPreset = useBackgroundStore((s) => s.setPreset)
  const setPhoto = useBackgroundStore((s) => s.setPhoto)
  const setVeil = useBackgroundStore((s) => s.setVeil)
  const clear = useBackgroundStore((s) => s.clear)

  const fileRef = useRef<HTMLInputElement>(null)

  /** 点开的题材建议。再点同一类收起 —— 六条建议全铺开会把这一节撑得很长 */
  const [tip, setTip] = useState<string | null>(null)

  const isPhoto = kind === 'photo' && !!src
  /** 保底有没有真的动手（生效浓度低于用户设定）。差 0.005 以内当作没有。 */
  const capped = applied.veil < veil - 0.005

  const desc = isPhoto
    ? '照片会透出一点纸色。玻璃的折射和色散都得靠它才看得出来。'
    : kind === 'preset'
      ? (PRESETS.find((p) => p.id === presetId)?.desc ?? '')
      : '默认的宣纸水墨，最克制。'

  return (
    <section className="card mt-3 p-4">
      <h3 className="text-[0.8125rem] font-medium text-ink">背景壁纸</h3>

      <div className="mt-3 grid grid-cols-4 gap-1.5">
        {PICKS.map((p) => {
          const on = p.id === null ? kind === 'paper' : kind === 'preset' && presetId === p.id
          return (
            <button
              key={p.id ?? 'paper'}
              type="button"
              onClick={() => setPreset(p.id)}
              aria-pressed={on}
              className={`rounded-lg border px-2 py-2 text-[0.78125rem] transition ${
                on
                  ? 'border-moss/35 bg-moss/10 font-medium text-moss'
                  : 'border-line/70 text-muted hover:border-moss/30 hover:text-ink'
              }`}
            >
              {p.label}
            </button>
          )
        })}
      </div>

      <p className="mt-2 text-[0.71875rem] leading-relaxed text-muted">{desc}</p>

      {/*
        自定义图片。**这是「个性化背景」唯一的那条路** —— 站里不内置图片，
        题材全靠用户自己挑，所以这里的引导不是装饰文案，是必需品。
      */}
      <div className="mt-3.5 border-t border-line/60 pt-3">
        <h4 className="text-[0.78125rem] font-medium text-ink">自定义图片</h4>
        <p className="mt-1 text-[0.71875rem] leading-relaxed text-muted">
          从相册选一张铺在玻璃后面。想看细节就先点一下题材，几条挑选建议：
        </p>

        <div className="mt-2 flex flex-wrap gap-1.5">
          {ART_KINDS.map((k) => {
            const on = tip === k.tip
            return (
              <button
                key={k.label}
                type="button"
                aria-pressed={on}
                onClick={() => setTip(on ? null : k.tip)}
                className={`rounded-full border px-2.5 py-1 text-[0.71875rem] transition ${
                  on
                    ? 'border-moss/35 bg-moss/10 font-medium text-moss'
                    : 'border-line/70 text-muted hover:border-moss/30 hover:text-ink'
                }`}
              >
                {k.label}
              </button>
            )
          })}
        </div>

        {tip && (
          <p className="mt-2 rounded-lg border border-moss/20 bg-moss/[.05] px-3 py-2 text-[0.71875rem] leading-relaxed text-muted">
            {tip}
          </p>
        )}

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            // 清空 value：不清的话「选同一个文件」不会再触发 change，用户会觉得按钮坏了
            e.target.value = ''
            if (f) void setPhoto(f)
          }}
        />
        <button
          type="button"
          className="btn-primary mt-2.5 w-full"
          onClick={() => fileRef.current?.click()}
        >
          <IconCamera className="h-4 w-4" />
          {isPhoto ? '更换图片' : '从相册选图片'}
        </button>

        {/* 这条是保底机制的**事前**说明。没它的话，用户拖到 85% 却看到 62%，
            只会以为滑块坏了 */}
        <p className="mt-2 text-[0.6875rem] leading-relaxed text-pale">
          浅色、明亮的图效果最好 —— 太暗的图会被自动压低浓度，用来保住文字对比度。
        </p>
      </div>

      {isPhoto && (
        <div className="mt-3">
          <div className="flex items-center gap-3">
            <img
              src={src}
              alt=""
              className="h-14 w-14 shrink-0 rounded-lg border border-line/70 object-cover"
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[0.71875rem] text-muted">背景浓度</span>
                <span className="text-[0.71875rem] tabular-nums text-muted">
                  {Math.round(applied.veil * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={VEIL_MIN}
                max={VEIL_MAX}
                step={0.01}
                value={veil}
                onChange={(e) => setVeil(Number(e.target.value))}
                aria-label="背景浓度"
                className="mt-1 w-full accent-moss"
              />
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-3">
            <span className="text-[0.71875rem] text-muted">
              正文对比度{' '}
              <span
                className={`tabular-nums ${applied.contrast >= 3 ? 'text-moss' : 'text-cinnabar'}`}
              >
                {applied.contrast.toFixed(1)}:1
              </span>
              {capped && '（为保清晰已自动降低浓度）'}
            </span>
            <button
              type="button"
              className="shrink-0 text-[0.71875rem] text-cinnabar"
              onClick={() => {
                if (window.confirm('移除自定义背景，回到宣纸原味？')) clear()
              }}
            >
              移除
            </button>
          </div>
        </div>
      )}

      <p className="mt-2 border-t border-line/60 pt-2 text-[0.71875rem] leading-relaxed text-muted">
        背景只保存在这台设备上，不会上传服务器；切到「柔和」档也照样显示，只是没有折射。
      </p>
    </section>
  )
}
