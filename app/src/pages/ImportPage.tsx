import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Capacitor } from '@capacitor/core'
import PageHeader from '@/components/PageHeader'
import EmptyState from '@/components/EmptyState'
import CourseFields from '@/components/CourseFields'
import {
  IconArrowRight,
  IconCamera,
  IconCheck,
  IconDownload,
  IconEdit,
  IconList,
  IconRefresh,
  IconScan,
  IconSparkle,
  IconX,
} from '@/components/Icons'
import { useCourseStore } from '@/store/useCourseStore'
import { useToastStore } from '@/store/useToastStore'
import { useUserStore } from '@/store/useUserStore'
import type { CommitResult } from '@/api'
import type { ImportedCourse } from '@/types'
import { goBack, pushBackHandler } from '@/utils/back'
import { WEEK_NAMES, weekTypeLabel } from '@/utils/date'
import { findConflict, timingFilled } from '@/utils/conflict'
import { formatRangesCN } from '@/utils/weeks'
import { LOW_CONFIDENCE } from '@/mock/importDemo'
import { readAsDataURL } from '@/utils/image'
import {
  extractTimetable,
  extractTimetableFromImage,
  KIND_LABEL,
  safeFileName,
  sniffKind,
  type SniffedKind,
} from '@/utils/timetable'
import { demoTimetableImage } from '@/utils/timetable/sample'
import { timetableFileName, timetableXlsxBase64 } from '@/utils/timetable/exportExcel'
import { saveBase64File, XLSX_MIME } from '@/utils/saveFile'

type Step = 'pick' | 'running' | 'confirm' | 'done'

const STEPS: { k: Step; label: string }[] = [
  { k: 'pick', label: '选择文件' },
  { k: 'running', label: '智能识别' },
  { k: 'confirm', label: '核对确认' },
  { k: 'done', label: '导入完成' },
]

/**
 * 两个入口的 accept **必须分开写** —— 这正是不分开时的病根。
 *
 * 原先是一个 input 的 accept 里同时塞 `image/*` 和 `.xlsx/.pdf/.docx`。
 * 桌面浏览器还肯让你挑文件，但**手机浏览器看到 `image/*` 就把它当成「要图片」**：
 * 点下去只弹相册/相机，Excel、PDF、Word 一个都选不到。所以拆成两个按钮、两个
 * input，各自只声明自己那一类。
 *
 * 真正的类型判定仍然看文件头（sniffKind），accept 只为让选择框别拦着人。
 */
const IMAGE_ACCEPT = 'image/*'

/** ⚠️ 这里**绝不能**再出现 `image/*` —— 一混回去，手机上就只弹相册了 */
const DOC_ACCEPT = [
  '.xlsx',
  '.xls',
  '.pdf',
  '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
].join(',')

/** 这一轮识别用的文件。图片有 URL 能预览；文档只留文件名和类型 */
interface Source {
  kind: SniffedKind
  name: string
  url: string
}

const SAMPLE_IMAGE = { name: '示例课表.svg' }
const SAMPLE_DOCS: { label: string; name: string }[] = [
  { label: '示例 Excel', name: '示例课表.xlsx' },
  { label: '示例 Word', name: '示例课表.docx' },
  { label: '示例 PDF', name: '示例课表.pdf' },
]

/*
 * 走 BASE_URL（两种构建下都是 './'）而不是根绝对路径 —— 安卓版里页面在
 * Capacitor 的 `https://localhost/` 下，`./samples/…` 相对**文档**解析，结果正确。
 * （这里可以安全用相对路径：它只喂给主线程的 fetch，不像 ocr.ts 那三条会进 worker。）
 */
function sampleUrl(name: string): string {
  return import.meta.env.BASE_URL + 'samples/' + encodeURIComponent(name)
}

function kindLabel(kind?: SniffedKind): string {
  if (kind === 'image') return '图片'
  return (KIND_LABEL as Partial<Record<SniffedKind, string>>)[kind ?? 'unknown'] ?? '文件'
}

function brief(it: ImportedCourse): string {
  // 多段课显示成「第 1—8、10 周」，而不是外框的「第 1—10 周」——
  // 后者会把不上课的第 9 周也算进去，用户在核对页就看不出来了
  const week = `${formatRangesCN(it.weekRanges)} · ${weekTypeLabel(it.weekType)}`

  // 节次被清空时（图片降级那条路上很常见）别显示成「第 0—0 节」这种看不懂的东西
  if (!timingFilled(it)) return `周${WEEK_NAMES[it.weekday - 1]} · 时间待填 · ${week}`

  return `周${WEEK_NAMES[it.weekday - 1]} · 第 ${it.startPeriod}—${it.endPeriod} 节 · ${week}`
}

export default function ImportPage() {
  const nav = useNavigate()
  const isNative = Capacitor.isNativePlatform()
  const courses = useCourseStore((s) => s.courses)
  const importTasks = useCourseStore((s) => s.importTasks)
  const createImportTask = useCourseStore((s) => s.createImportTask)
  const setImportItems = useCourseStore((s) => s.setImportItems)
  const patchImportItem = useCourseStore((s) => s.patchImportItem)
  const commitImport = useCourseStore((s) => s.commitImport)
  const dropImportTask = useCourseStore((s) => s.dropImportTask)
  const points = useUserStore((s) => s.points)

  const [step, setStep] = useState<Step>('pick')
  const [source, setSource] = useState<Source | null>(null)
  const [taskId, setTaskId] = useState('')
  const [pct, setPct] = useState(0)
  const [tip, setTip] = useState('')
  const [count, setCount] = useState(0)
  /** 落库那一刻又被服务端查出来的冲突条目（打开确认页之后课表可能又变过） */
  const [skipped, setSkipped] = useState<CommitResult['skipped']>([])
  /** 用户明知冲突仍选择导入、已入库并存的条目 */
  const [forced, setForced] = useState<CommitResult['forced']>([])
  /** 用户对冲突条目选择了「不上」的，压根没提交 */
  const [declined, setDeclined] = useState<ImportedCourse[]>([])
  /** 提交成功那一刻才发现的新冲突，用户没见过，一律没导入 */
  const [notes, setNotes] = useState<string[]>([])
  /**
   * 这批条目是**降级**解析出来的：图片里认不出「周一…周日」表头，星期按列的位置猜的。
   *
   * 只存在于图片那条路（文档导入恒为 false）。核对页拿它把每一条都标红 ——
   * 这时候 `confidence` 说的是「文字认得多准」，跟「位置猜得对不对」是两回事。
   */
  const [degraded, setDegraded] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState('')
  /** 正在导出 Excel。导出要等 xlsx 那个 2MB 的包下载完，期间按钮要挡住重复点击 */
  const [exporting, setExporting] = useState(false)
  /**
   * 导出的结果（存到哪了、叫什么名字）。
   *
   * 不用转瞬即逝的 toast：用户看完提示要转身去文件管理器找文件，提示得留在屏幕上。
   * 也**不能默默成功** —— 安卓的 WebView 存不进「下载」时是不报错的。
   */
  const [exportTip, setExportTip] = useState<{ text: string; uncertain: boolean } | null>(null)
  /**
   * 图片和文档各一个 input。
   *
   * 不复用同一个 input 再临时改 accept —— 改 accept 是 setState，浏览器会在
   * 重渲染前就执行 click()，拿到的还是旧的 accept。
   */
  const imgRef = useRef<HTMLInputElement>(null)
  const docRef = useRef<HTMLInputElement>(null)

  const task = importTasks.find((t) => t.id === taskId)
  const items = task?.items ?? []
  const picked = items.filter((i) => i.selected)
  const conflicts = items.filter((i) => i.conflictWith)
  /** 冲突条目里用户选择「照上」的那些 —— 提交时会点名让后端放行 */
  const keptClash = picked.filter((i) => i.conflictWith)
  /**
   * 勾了但时间还没填完的条数。
   *
   * 后端 `imports.cjs` 的 `validateItem` 对星期/节次是**整批硬校验** —— 只要有一条
   * 不合格，整个 POST 报 400，用户撞上的是一个看不懂的错。所以得在这儿拦住。
   */
  const unfilled = picked.filter((i) => !timingFilled(i)).length

  function onStep(text: string, percent: number) {
    setTip(text)
    setPct(percent)
  }

  /**
   * 把**已勾选**的条目导出成一份 `.xlsx`。
   *
   * 导的是 `picked` 而不是全部 `items`：用户取消勾选的那些本来就打算不要，
   * 导进去还得在 Excel 里再删一遍。
   *
   * ⚠️ **不能默默成功**：安卓的 WebView 存不进系统「下载」时是不报错的（见
   *    saveFile.ts 的说明）。所以不论成败都要在界面上留一句 —— 成功时说清存到
   *    哪儿了、叫什么名字，用户照着去文件管理器找。
   */
  async function onExport() {
    if (exporting || picked.length === 0) return
    setExporting(true)
    setExportTip(null)
    try {
      // `xlsx` 是动态 import 的：这 2MB 只在真点了导出时才下载
      const base64 = await timetableXlsxBase64(picked)
      const out = await saveBase64File(timetableFileName(), XLSX_MIME, base64)
      setExportTip({ text: out.message, uncertain: out.uncertain })
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      setExportTip({
        text: msg ? `导出失败：${msg}` : '导出失败，请稍后重试',
        uncertain: true,
      })
    } finally {
      setExporting(false)
    }
  }

  /**
   * 开始新一轮识别前的收尾。
   *
   * 上一次的编辑态、条数、提示、错误都得清干净 —— 换个文件还带着上一轮的东西，
   * 用户会以为新文件识别出了旧课程。
   */
  function beginTask(src: Source): string {
    if (taskId) dropImportTask(taskId)
    setTaskId('')
    setSource(src)
    setStep('running')
    setPct(0)
    setTip('')
    setNotes([])
    setDegraded(false)
    setError('')
    setEditing('')
    setExportTip(null)
    setCount(0)
    setSkipped([])
    setForced([])
    setDeclined([])
    setBusy(false)
    const id = createImportTask(src.name)
    setTaskId(id)
    return id
  }

  /**
   * 图片：走端侧 OCR。识别全程在浏览器里，图片不出这台设备。
   *
   * 和下面的 runDoc 一样：失败要退回选文件那一步让人当场换一张，不能卡在「识别中」。
   */
  async function runImage(url: string, name: string) {
    const id = beginTask({ kind: 'image', name, url })
    try {
      const parsed = await extractTimetableFromImage(url, onStep)
      setNotes(parsed.notes)
      setDegraded(parsed.degraded ?? false)
      setImportItems(id, parsed.items)
      setStep('confirm')
    } catch (e) {
      dropImportTask(id)
      setTaskId('')
      setStep('pick')
      throw e
    }
  }

  /** 文档：先把文件按格式还原成一张网格，再走同一套课程解析 */
  async function runDoc(f: File, kind: SniffedKind) {
    const name = safeFileName(f.name, '课表文件')
    const id = beginTask({ kind, name, url: '' })
    try {
      const parsed = await extractTimetable(f, onStep)
      setNotes(parsed.notes)
      setImportItems(id, parsed.items)
      setStep('confirm')
    } catch (e) {
      // 解析不了就退回选文件那一步，让用户看得见原因、当场换一个文件
      dropImportTask(id)
      setTaskId('')
      setStep('pick')
      throw e
    }
  }

  async function onFile(f: File | undefined) {
    if (!f) return
    setError('')
    try {
      const kind = await sniffKind(f)
      if (kind === 'image') {
        /*
         * 图片**不做 JPEG 压缩**。压缩是有损的，块效应会啃掉小字的笔画，而这条路的
         * 瓶颈恰恰是「字太小认不出来」。改用原始字节（无损），尺寸交给
         * timetable/image.ts 的 toBitmap 统一处理 —— 那边负责放大到 MIN_EDGE、
         * 缩小到 MAX_EDGE，并输出 PNG。
         * 文档那边本来就不压（一压就废）。
         */
        await runImage(await readAsDataURL(f), safeFileName(f.name, '课表图片'))
        return
      }
      await runDoc(f, kind)
    } catch (e) {
      setStep('pick')
      setError(e instanceof Error ? e.message : '这个文件读不出来，换一个试试。')
    }
  }

  async function useSample(name: string) {
    setError('')
    try {
      const res = await fetch(sampleUrl(name))
      if (!res.ok) throw new Error(`示例文件没能加载（HTTP ${res.status}）`)
      await onFile(new File([await res.blob()], name))
    } catch (e) {
      setError(e instanceof Error ? e.message : '示例文件没能加载，可以直接上传自己的课表。')
    }
  }

  /** 示例图片走的是真 OCR，会失败 —— 不能直接调 runImage，那样抛出来没人接，界面毫无反应 */
  async function useSampleImage() {
    setError('')
    try {
      await runImage(demoTimetableImage(), SAMPLE_IMAGE.name)
    } catch (e) {
      setError(e instanceof Error ? e.message : '示例图片没能识别出来，可以直接上传自己的课表。')
    }
  }

  /*
   * 导入是**页面内的三步流程**（选文件 → 核对 → 完成），返回要按步骤退，
   * 不能整页跳走 —— 这是市面上多步表单的通用行为：
   *
   *   核对页   → 退回「选文件」，已经建好的临时任务一起丢掉（和「重新识别」同一动作）
   *   识别中   → 只提示一下。端侧 OCR 没有中止接口，这时离开，识别结果会落在
   *              一个已经卸载的页面上；识别失败本身会自动退回选文件
   *   其余     → 正常退回上一页 / 根页面（交给 App 的路由返回）
   *
   * 页头的返回箭头和安卓实体返回键**共用 onBack 这一份实现**，两条路不能分叉。
   */
  const toast = useToastStore((s) => s.push)
  const backToPick = () => {
    if (taskId) dropImportTask(taskId)
    setTaskId('')
    setStep('pick')
  }
  const onBack = () => {
    if (step === 'running') {
      toast('正在识别，请稍候', 'info')
      return
    }
    if (step === 'confirm') {
      backToPick()
      return
    }
    goBack(nav, '/courses')
  }
  const latestOnBack = useRef(onBack)
  latestOnBack.current = onBack

  useEffect(() => {
    // 只有这两步会吃掉返回键；选文件 / 完成页不注册，交给路由正常后退
    if (step !== 'running' && step !== 'confirm') return
    return pushBackHandler(() => {
      latestOnBack.current()
      return true
    })
  }, [step])

  const stepIndex = STEPS.findIndex((s) => s.k === step)

  return (
    <div className="animate-rise">
      <PageHeader
        title="导入课表"
        subtitle="上传截图或教务系统导出的文件，自动识别课程与时间"
        back="/courses"
        onBack={onBack}
      />

      {/* 步骤条 */}
      <ol className="mb-4 flex items-center gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s.k} className="flex flex-1 items-center gap-1.5">
            <div className="flex flex-1 flex-col gap-1.5">
              <span
                className={`h-[3px] w-full rounded-full transition-colors ${
                  i <= stepIndex ? 'bg-moss' : 'bg-line/60'
                }`}
              />
              <span
                className={`text-[0.6875rem] ${i <= stepIndex ? 'text-moss' : 'text-pale'}`}
              >
                {s.label}
              </span>
            </div>
          </li>
        ))}
      </ol>

      {/* 出错就明说，别只弹一个转瞬即逝的提示 */}
      {error && (
        <section className="card mb-3 border-cinnabar/35 p-3.5">
          <div className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-cinnabar/10 text-[0.75rem] font-medium text-cinnabar">
              !
            </span>
            <p className="min-w-0 flex-1 text-[0.75rem] leading-relaxed text-ink">{error}</p>
            <button
              type="button"
              aria-label="关闭"
              onClick={() => setError('')}
              className="shrink-0 rounded-md p-1 text-muted transition hover:bg-white hover:text-ink"
            >
              <IconX className="h-4 w-4" />
            </button>
          </div>
        </section>
      )}

      {/* ── 1 选文件 ── */}
      {step === 'pick' && (
        <>
          <section className="card p-4">
            {/* 两个入口分开，各自只声明自己那一类文件 —— 合在一起时手机上只弹相册，
                选不到 Excel / PDF / Word。见 IMAGE_ACCEPT / DOC_ACCEPT 的注释。 */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => imgRef.current?.click()}
                className="flex flex-col items-center rounded-lg border border-dashed border-line bg-paper/40 px-4 py-7 transition hover:border-moss/40 hover:bg-moss/[.03]"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-moss/10 text-moss">
                  <IconCamera className="h-5 w-5" />
                </span>
                <span className="mt-2.5 text-[0.84375rem] font-medium text-ink">拍照 / 选图片</span>
                <span className="mt-1 text-center text-[0.71875rem] leading-relaxed text-muted">
                  课表截图，交给识别引擎
                </span>
              </button>

              <button
                type="button"
                onClick={() => docRef.current?.click()}
                className="flex flex-col items-center rounded-lg border border-dashed border-line bg-paper/40 px-4 py-7 transition hover:border-moss/40 hover:bg-moss/[.03]"
              >
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-moss/10 text-moss">
                  <IconList className="h-5 w-5" />
                </span>
                <span className="mt-2.5 text-[0.84375rem] font-medium text-ink">选文档</span>
                <span className="mt-1 text-center text-[0.71875rem] leading-relaxed text-muted">
                  Excel / PDF / Word，按表格结构解析
                </span>
              </button>
            </div>

            <input
              ref={imgRef}
              type="file"
              accept={IMAGE_ACCEPT}
              className="hidden"
              onChange={(e) => {
                onFile(e.target.files?.[0])
                // 清空 value，否则连着选同一个文件不会再触发 change
                e.target.value = ''
              }}
            />
            <input
              ref={docRef}
              type="file"
              accept={DOC_ACCEPT}
              className="hidden"
              onChange={(e) => {
                onFile(e.target.files?.[0])
                e.target.value = ''
              }}
            />

            <div className="mt-4 flex items-center gap-2">
              <span className="text-[0.71875rem] text-pale">没有文件？用示例试试</span>
              <span className="h-px flex-1 bg-line/60" />
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="btn-ghost !px-3 !py-2 text-[0.75rem]"
                onClick={useSampleImage}
              >
                <IconSparkle className="h-3.5 w-3.5" />
                示例图片
              </button>
              {SAMPLE_DOCS.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  className="btn-ghost !px-3 !py-2 text-[0.75rem]"
                  onClick={() => useSample(s.name)}
                >
                  <IconList className="h-3.5 w-3.5" />
                  {s.label}
                </button>
              ))}
            </div>
          </section>

          <section className="card mt-3 p-4">
            <h3 className="text-[0.8125rem] font-medium text-ink">图片识别：端侧 OCR</h3>
            <p className="mt-1 text-[0.71875rem] leading-relaxed text-muted">
              图片用浏览器本地的中文 OCR 识别，<span className="text-pale">不联网、图片不出这台设备。</span>
              Excel / PDF / Word 则是按文档自身的表格结构解析的，不走 OCR。
            </p>
            {/* ⚠️ 两个平台的说法**必须分开**。安卓版的识别内核和语言包全在安装包里
                （assets/public/tesseract + tessdata），这条路一次网络请求都没有 ——
                对它说「要先下载 5.7MB」是纯粹的错误信息，会把人往查网速的路上带 */}
            <p className="mt-1.5 text-[0.6875rem] leading-relaxed text-pale">
              {isNative
                ? '识别内核和中文语言包都随安装包一起装在本机，断网也能识别；第一次要花几秒把它读进内存，之后就快了。'
                : '第一次识别要先取约 3.2MB 的识别内核与中文语言包（过网时已是压缩体积），会慢一些；之后浏览器会缓存它们，再打开页面只是问一句「变了没有」。'}
            </p>
          </section>

          <p className="mt-3 px-1 text-[0.6875rem] leading-relaxed text-pale">
            当前所有文件都在浏览器里解析，原文件不会上传到服务器。
          </p>
        </>
      )}

      {/* ── 2 识别中 ── */}
      {step === 'running' && (
        <section className="card overflow-hidden p-4">
          {source?.url ? (
            <div className="relative overflow-hidden rounded-lg border border-line/70">
              <img src={source.url} alt="课表" className="block w-full" />
              <span className="pointer-events-none absolute inset-x-0 h-[2px] animate-scan bg-moss/70 shadow-[0_0_12px_rgba(47,107,87,.7)]" />
              <span className="pointer-events-none absolute inset-0 bg-moss/[.03]" />
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-lg border border-line/70 bg-paper/40 p-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-moss/10 text-moss">
                <IconList className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.8125rem] font-medium text-ink">
                  {source?.name}
                </span>
                <span className="mt-0.5 block text-[0.71875rem] text-muted">
                  {kindLabel(source?.kind)} · 按文档结构解析
                </span>
              </span>
            </div>
          )}

          <div className="mt-4">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-faint">
              <div
                className="h-full rounded-full bg-moss transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between text-[0.75rem]">
              <span className="text-ink">{tip || '正在准备…'}</span>
              <span className="tabular-nums text-muted">{pct}%</span>
            </div>
          </div>
        </section>
      )}

      {/* ── 3 核对确认 ── */}
      {step === 'confirm' && (
        <>
          <section className="card p-4">
            <div className="flex items-start gap-3">
              {source?.url ? (
                <img
                  src={source.url}
                  alt="课表"
                  className="h-[74px] w-[74px] shrink-0 rounded-lg border border-line/70 object-cover"
                />
              ) : (
                <span className="flex h-[74px] w-[74px] shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-line/70 bg-paper/60 text-muted">
                  <IconList className="h-5 w-5" />
                  <span className="px-1 text-center text-[0.65625rem] leading-tight">
                    {kindLabel(source?.kind)}
                  </span>
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-[0.84375rem] font-medium text-ink">
                  识别到 {items.length} 门课程
                </p>
                <p className="mt-1 text-[0.71875rem] leading-relaxed text-muted">
                  请逐条核对后再导入。识别结果仅供参考，最终以教务系统为准。
                </p>
                {conflicts.length > 0 && (
                  <p className="mt-1.5 text-[0.71875rem] leading-relaxed text-cinnabar">
                    其中 {conflicts.length} 条与现有课程时间冲突，默认不上；
                    确定要上的请勾选它们。
                  </p>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 text-[0.75rem]"
                onClick={() =>
                  items.forEach((i) => patchImportItem(taskId, i.tempId, { selected: true }))
                }
              >
                全选
              </button>
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 text-[0.75rem]"
                onClick={() =>
                  items.forEach((i) => patchImportItem(taskId, i.tempId, { selected: false }))
                }
              >
                全不选
              </button>
              <button
                type="button"
                className="btn-ghost !px-3 !py-1.5 text-[0.75rem]"
                onClick={() => {
                  dropImportTask(taskId)
                  setTaskId('')
                  setStep('pick')
                }}
              >
                <IconRefresh className="h-3.5 w-3.5" />
                重新识别
              </button>
            </div>
          </section>

          {notes.length > 0 && (
            <section className="card mt-3 p-3.5">
              <h3 className="text-[0.78125rem] font-medium text-ink">解析说明</h3>
              <ul className="mt-1.5 flex flex-col gap-1">
                {notes.map((n) => (
                  <li key={n} className="text-[0.71875rem] leading-relaxed text-muted">
                    · {n}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <ul className="mt-3 flex flex-col gap-2">
            {items.map((it) => {
              // 降级（星期按位置猜的）跟低置信度走同一套红色高亮：两者都是
              // 「这条得自己看一眼」的意思，样式没必要写两遍
              const low = degraded || it.confidence < LOW_CONFIDENCE
              const clash = it.conflictWith
                ? courses.find((c) => c.id === it.conflictWith)
                : undefined
              return (
                <li
                  key={it.tempId}
                  className={`card overflow-hidden ${
                    it.conflictWith ? 'border-cinnabar/35' : low ? 'border-moss/30' : ''
                  }`}
                >
                  <div className="flex items-start gap-3 p-3.5">
                    <button
                      type="button"
                      aria-label={it.selected ? '取消选择' : '选择'}
                      onClick={() =>
                        patchImportItem(taskId, it.tempId, { selected: !it.selected })
                      }
                      className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border transition ${
                        it.selected
                          ? 'border-moss bg-moss text-white'
                          : 'border-line bg-white'
                      }`}
                    >
                      {it.selected && <IconCheck className="h-3 w-3" />}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="min-w-0 flex-1 truncate text-[0.84375rem] font-medium text-ink">
                          {it.title}
                        </span>
                        <span
                          className={`tag shrink-0 ${
                            low ? 'bg-cinnabar/10 text-cinnabar' : 'bg-moss/10 text-moss'
                          }`}
                        >
                          {Math.round(it.confidence * 100)}%
                        </span>
                      </div>
                      <p className="mt-1 text-[0.71875rem] leading-relaxed text-muted">
                        {brief(it)}
                      </p>
                      <p className="mt-0.5 text-[0.71875rem] text-muted">
                        {it.place}
                        {it.teacher && ` · ${it.teacher}`}
                      </p>

                      {low && (
                        <p className="mt-1.5 text-[0.6875rem] text-cinnabar">
                          {degraded
                            ? '星期是按列的左右顺序推测的，不是认出来的，务必核对'
                            : '置信度偏低，建议核对后再导入'}
                        </p>
                      )}
                      {clash && (
                        <div className="mt-1.5 rounded-md bg-cinnabar/[.06] px-2.5 py-2">
                          <p className="text-[0.6875rem] leading-relaxed text-cinnabar">
                            与已有课程「{clash.title}」时间重叠
                          </p>
                          <p className="mt-0.5 text-[0.6875rem] leading-relaxed text-muted">
                            {it.selected
                              ? '你选了「照上」：导入后两门并存'
                              : '默认不上。如果这门确实要上，勾选它就照常导入'}
                          </p>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      aria-label="编辑"
                      onClick={() =>
                        setEditing(editing === it.tempId ? '' : it.tempId)
                      }
                      className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-white hover:text-ink"
                    >
                      {editing === it.tempId ? (
                        <IconX className="h-4 w-4" />
                      ) : (
                        <IconEdit className="h-4 w-4" />
                      )}
                    </button>
                  </div>

                  {editing === it.tempId && (
                    <ItemEditor
                      item={it}
                      onChange={(patch) => {
                        const nextItem = { ...it, ...patch }
                        const hit = findConflict(courses, nextItem)
                        patchImportItem(taskId, it.tempId, {
                          ...patch,
                          conflictWith: hit?.id,
                        })
                      }}
                    />
                  )}
                </li>
              )
            })}
          </ul>

          {/* 导出的结果就地说明。放在吸底条**正上方**是有意的 —— 按钮在屏幕底部，
              提示摆到列表顶上的话，用户点完根本看不见。 */}
          {exportTip && (
            <section
              className={`card mb-3 p-3.5 ${exportTip.uncertain ? 'border-cinnabar/35' : 'border-moss/35'}`}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[0.75rem] font-medium ${
                    exportTip.uncertain
                      ? 'bg-cinnabar/10 text-cinnabar'
                      : 'bg-moss/10 text-moss'
                  }`}
                >
                  {exportTip.uncertain ? '!' : <IconCheck className="h-3 w-3" />}
                </span>
                <p className="min-w-0 flex-1 text-[0.75rem] leading-relaxed text-ink">
                  {exportTip.text}
                </p>
                <button
                  type="button"
                  aria-label="关闭"
                  onClick={() => setExportTip(null)}
                  className="shrink-0 rounded-md p-1 text-muted transition hover:bg-white hover:text-ink"
                >
                  <IconX className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          <div className="sticky bottom-[74px] z-20 mt-4 wide:bottom-4">
            {/* 吸底的确认条，内容会从它底下滚过去 —— 正是玻璃最该在的地方。
                `bg-paper/95 backdrop-blur` 整对删掉：.card 现在自带模糊，
                而 95% 不透明的底会让模糊完全看不出来（utilities 层还会盖掉
                .card 的 tint）。 */}
            <div className="card flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1 text-[0.75rem] text-muted">
                已选 <span className="font-medium text-ink">{picked.length}</span> 条
                {unfilled > 0 && (
                  <span className="text-cinnabar"> · 其中 {unfilled} 条还缺时间</span>
                )}
                {conflicts.length > 0 && (
                  <span className="text-cinnabar">
                    {' · '}
                    {conflicts.length} 条冲突
                    {keptClash.length > 0 && `，${keptClash.length} 条将并存`}
                  </span>
                )}
              </div>
              {/* 次要按钮，压在"确认导入"左边。手机上这一行本来就紧，所以 px 收窄一档 */}
              <button
                type="button"
                className="btn-ghost shrink-0 px-3"
                disabled={picked.length === 0 || exporting}
                onClick={onExport}
              >
                <IconDownload className="h-4 w-4" />
                {exporting ? '导出中…' : '导出 Excel'}
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={picked.length === 0 || unfilled > 0 || busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    // 先记下用户主动放弃的冲突条目，提交完就看不到勾选状态了
                    setDeclined(items.filter((i) => i.conflictWith && !i.selected))
                    const r = await commitImport(taskId)
                    if (!r) return // 失败时提示条已弹出，留在这一页让用户重试
                    setCount(r.imported)
                    setSkipped(r.skipped)
                    setForced(r.forced)
                    setStep('done')
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                {busy
                  ? '导入中…'
                  : unfilled > 0
                    ? `⚠ 还有 ${unfilled} 条没填完，先补上`
                    : '确认导入'}
              </button>
            </div>
          </div>
        </>
      )}

      {/* ── 4 完成 ── */}
      {step === 'done' && (
        <EmptyState
          title={`已导入 ${count} 门课程`}
          desc="回到课表就能看到它们了。之后可以随时重新导入覆盖。"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" className="btn-primary" onClick={() => goBack(nav, '/courses')}>
                查看课表
                <IconArrowRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => {
                  setTaskId('')
                  setSource(null)
                  setSkipped([])
                  setForced([])
                  setDeclined([])
                  setNotes([])
                  setStep('pick')
                }}
              >
                <IconScan className="h-4 w-4" />
                再导一次
              </button>
            </div>
          }
        />
      )}

      {/* 冲突条目怎么处理了 —— 逐类交代清楚，别让用户自己猜 */}
      {step === 'done' && (forced.length + declined.length + skipped.length > 0) && (
        <section className="card mt-3 p-4">
          <h3 className="text-[0.8125rem] font-medium text-ink">时间冲突的处理结果</h3>
          <ul className="mt-2 flex flex-col gap-2.5 text-[0.71875rem] leading-relaxed">
            {forced.length > 0 && (
              <li className="text-muted">
                <span className="text-ink">{forced.length} 条按你的选择照常导入了</span>
                <br />「{forced.map((f) => f.title).join('」「')}」与已有课程并存，
                课表里会看到时间重叠的两门。
              </li>
            )}
            {declined.length > 0 && (
              <li className="text-muted">
                <span className="text-ink">{declined.length} 条你选了「不上」，没有导入</span>
                <br />「{declined.map((d) => d.title).join('」「')}」。
                以后想上了，重新识别一次再勾上即可。
              </li>
            )}
            {skipped.length > 0 && (
              <li className="text-cinnabar">
                <span className="text-cinnabar">
                  {skipped.length} 条在提交那一刻才和别的课撞上，没有导入
                </span>
                <br />
                {skipped.map((s) => `「${s.title}」与「${s.conflictWith}」时间重叠`).join('；')}。
                这些冲突是打开核对页之后才出现的，你没见过，所以没有替你决定。
              </li>
            )}
          </ul>
        </section>
      )}

      {step === 'done' && (
        <p className="mt-3 text-center text-[0.75rem] text-muted">当前修为 {points} 分</p>
      )}
    </div>
  )
}

/**
 * 单条识别结果的编辑表单。
 *
 * 字段本身走 `CourseFields`（和「手动添加课程」共用一份定义）。
 * 这里只负责包一层导入页自己的底色。
 *
 * 📌 比之前**多了一个「授课教师」输入框** —— 之前只能看不能改，而教师名一旦解析错，
 *    提交后就再也改不了（后端的 PATCH 不收 teacher），只能删了重建。
 */
function ItemEditor({
  item,
  onChange,
}: {
  item: ImportedCourse
  onChange: (patch: Partial<ImportedCourse>) => void
}) {
  return (
    <div className="border-t border-line/60 bg-paper/50 px-3.5 py-3">
      <CourseFields value={item} onChange={onChange} />
    </div>
  )
}
