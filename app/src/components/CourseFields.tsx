import { useMemo } from 'react'
import type { WeekRange, WeekType } from '@/types'
import { WEEK_NAMES } from '@/utils/date'
import { countWeeks, formatRangesCN, normalizeRanges } from '@/utils/weeks'

/**
 * 一门**周期性课程**的字段表单。
 *
 * 两处在用：课表导入的逐条核对（`ImportPage` 的 ItemEditor），和手动添加课程
 * （`CourseNewPage`）。抽出来是为了让「节次 1~12 的上下限、周次下拉的范围、
 * 星期的中文写法」只有一处定义 —— 两边各写一份，前端边界迟早和后端校验对不上。
 *
 * ⚠️ 这里**不含**「课程类别」：导入那条路没有类别（由后端给默认值），
 *    手动添加那条路自己要选。它由调用方各自渲染，不塞进来。
 */
export interface CourseFieldValue {
  title: string
  teacher: string
  place: string
  weekday: number
  startPeriod: number
  endPeriod: number
  /** 上课周次，**若干段** —— `1-8,10` 这种跳周的课表写法很常见 */
  weekRanges: WeekRange[]
  weekType: WeekType
}

/** 学期最多算到第 20 周。DB 的 CHECK 放到 30，但界面上给到 20 就够了 */
const MAX_WEEK = 20

export default function CourseFields({
  value,
  onChange,
}: {
  value: CourseFieldValue
  onChange: (patch: Partial<CourseFieldValue>) => void
}) {
  const weeks = useMemo(() => Array.from({ length: MAX_WEEK }, (_, i) => i + 1), [])

  /**
   * 改一段的两头。
   *
   * **联动推**而不是让用户先看到非法状态：起周超过止周就把止周一起推上去，
   * 反之亦然。所以「止 >= 起」这个不变量在编辑期间一直成立，
   * 调用方不必再校验一遍。
   */
  function setRange(i: number, start: number, end: number) {
    onChange({ weekRanges: value.weekRanges.map((r, j) => (j === i ? [start, end] : r)) })
  }

  /** 新段接在最后一段**之后、空一周** —— 紧挨着会被 normalizeRanges 合并掉 */
  function addRange() {
    const norm = normalizeRanges(value.weekRanges)
    const last = norm[norm.length - 1]
    const from = last ? Math.min(last[1] + 2, MAX_WEEK) : 1
    onChange({ weekRanges: [...value.weekRanges, [from, from]] })
  }

  function removeRange(i: number) {
    onChange({ weekRanges: value.weekRanges.filter((_, j) => j !== i) })
  }

  return (
    <div className="grid grid-cols-2 gap-3">
      <label className="col-span-2">
        <span className="label">课程名称</span>
        <input
          className="field"
          value={value.title}
          onChange={(e) => onChange({ title: e.target.value })}
        />
      </label>
      <label className="col-span-2">
        <span className="label">授课教师</span>
        <input
          className="field"
          value={value.teacher}
          onChange={(e) => onChange({ teacher: e.target.value })}
        />
      </label>
      <label className="col-span-2">
        <span className="label">上课地点</span>
        <input
          className="field"
          placeholder="例如：3#201-202、综合楼 A305"
          value={value.place}
          onChange={(e) => onChange({ place: e.target.value })}
        />
      </label>
      <label>
        <span className="label">星期</span>
        <select
          className="field"
          value={value.weekday}
          onChange={(e) => onChange({ weekday: Number(e.target.value) })}
        >
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            <option key={d} value={d}>
              周{WEEK_NAMES[d - 1]}
            </option>
          ))}
        </select>
      </label>
      <label>
        <span className="label">单双周</span>
        <select
          className="field"
          value={value.weekType}
          onChange={(e) => onChange({ weekType: e.target.value as WeekType })}
        >
          <option value="all">每周</option>
          <option value="odd">单周</option>
          <option value="even">双周</option>
        </select>
      </label>
      {/*
        节次的 `|| ''`：清空输入框时 `Number('')` 是 0，直接用 0 当 value 的话
        框里会挂着一个「0」等用户去删。0 只在这一种情况下出现（手动添加/编辑那两条路
        的值恒 ≥1），核对页拿它当「还没填」的标记，见 utils/conflict.ts 的 timingFilled。
      */}
      <label>
        <span className="label">起始节次</span>
        <input
          type="number"
          min={1}
          max={12}
          className="field"
          value={value.startPeriod || ''}
          onChange={(e) => onChange({ startPeriod: Number(e.target.value) })}
        />
      </label>
      <label>
        <span className="label">结束节次</span>
        <input
          type="number"
          min={1}
          max={12}
          className="field"
          value={value.endPeriod || ''}
          onChange={(e) => onChange({ endPeriod: Number(e.target.value) })}
        />
      </label>

      {/*
        周次是**多段**的：`1-8,10(周)`（第 9 周不上）这种课表写法很常见，
        单区间存不下，硬压成 `1-10` 会把不上课的第 9 周也算成有课。
        多段时每段后面给一个删除按钮；只有一段时不给，免得删成空的。
      */}
      <div className="col-span-2">
        <span className="label">上课周次</span>
        <div className="space-y-2">
          {value.weekRanges.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <select
                className="field flex-1"
                value={r[0]}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  setRange(i, v, Math.max(v, r[1]))
                }}
              >
                {weeks.map((w) => (
                  <option key={w} value={w}>
                    第 {w} 周
                  </option>
                ))}
              </select>
              <span className="shrink-0 text-[0.75rem] text-muted">至</span>
              <select
                className="field flex-1"
                value={r[1]}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  setRange(i, Math.min(r[0], v), v)
                }}
              >
                {weeks.map((w) => (
                  <option key={w} value={w}>
                    第 {w} 周
                  </option>
                ))}
              </select>
              {value.weekRanges.length > 1 ? (
                <button
                  type="button"
                  onClick={() => removeRange(i)}
                  className="shrink-0 rounded-md border border-line/70 px-2 py-1 text-[0.75rem] leading-none text-muted transition hover:border-red-300 hover:text-red-500"
                  title="删除这一段"
                  aria-label={`删除第 ${r[0]}—${r[1]} 周这一段`}
                >
                  ✕
                </button>
              ) : (
                // 占位，保证单个段时下拉也不被拉长
                <span className="w-[26px] shrink-0" />
              )}
            </div>
          ))}
        </div>

        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={addRange}
            className="rounded-lg border border-dashed border-line/70 px-3 py-1.5 text-[0.75rem] text-muted transition hover:border-moss/50 hover:text-moss"
          >
            ＋ 再加一段
          </button>
          {/* 实时摘要：用户不用自己在脑子里把几段并起来算一共上几周 */}
          <span className="text-[0.71875rem] text-muted">
            共 {countWeeks(value.weekRanges, value.weekType)} 周：
            {formatRangesCN(value.weekRanges)}
          </span>
        </div>
      </div>
    </div>
  )
}
