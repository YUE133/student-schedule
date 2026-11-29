import { useEffect, useMemo } from 'react'
import type { ClassInfo } from '@/api'
import { IconRefresh } from '@/components/Icons'
import { COLLEGE_NAMES, majorsOf } from '@/data/catalog'
import { useClassStore } from '@/store/useClassStore'

/**
 * 学院 → 专业 → 班级 三级选择器。注册页、「我的 → 个人资料」、
 * 后台「发通知 → 发给某个班」共用。
 *
 * ⚠️ **班级只能从后台预建的班级里选，不能手填**。班级不是一段自由文本 ——
 *    它是班级管理员的权限边界（`users.class_id` 外键），手填的话「本班」
 *    就成了一个谁都能编出来的字符串，那条边界立刻失效。
 *
 * ⚠️ 学院/专业下拉来自**静态目录** `data/catalog.ts`，断网、仅本机模式、
 *    班级接口 500 时照样能选。班级列表才依赖 `/api/classes`。
 *
 * ⚠️ 不选学院/专业时**不渲染 2460 个班级** —— 只渲染所选专业下的 30 个。
 *    旧版下拉把全校班级一次铺出来，两千多个 option 在手机上明显卡顿。
 *
 * ⚠️ 改学院/专业会**自动清空已选班级**（转专业时本来就该重新选班）。
 *    选了班级之后学院/专业并不锁死，只是会在旁边提示这一点。
 */

export interface ClassSelection {
  classId: string | null
  college: string
  major: string
  /** 选中的班级对象；没选 / 列表里找不到时是 null */
  cls: ClassInfo | null
}

interface Props {
  value: ClassSelection
  onChange: (next: ClassSelection) => void
  disabled?: boolean
  /** 「不选班级」那一项的说法。注册页劝人「之后再补」，资料页直接写「未选班级」 */
  emptyLabel?: string
  /**
   * 班级列表还没加载出来 / 已选班级不在列表里时，用来显示当前班级的说明，
   * 例如「25 级 1 班」。没有它时只提示列表不可用。
   */
  fallbackClassLabel?: string
}

export default function ClassPicker({
  value,
  onChange,
  disabled,
  emptyLabel = '暂不选择（之后可在「我的」里补）',
  fallbackClassLabel,
}: Props) {
  const items = useClassStore((s) => s.items)
  const storeColleges = useClassStore((s) => s.colleges)
  const storeMajors = useClassStore((s) => s.majors)
  const status = useClassStore((s) => s.status)
  const error = useClassStore((s) => s.error)
  const load = useClassStore((s) => s.load)

  useEffect(() => {
    void load()
  }, [load])

  const selectedClass = useMemo(
    () => (value.classId ? items.find((c) => c.id === value.classId) ?? null : null),
    [items, value.classId],
  )

  // 有班级对象时以班级为准（快照可能因为旧缓存而不一致）
  const college = selectedClass?.college ?? value.college
  const major = selectedClass ? selectedClass.major : value.major

  /** 某个学院下的专业：静态目录 + 后端补的历史值，去重 */
  const majorsFor = useMemo(
    () => (col: string) => {
      const out: string[] = []
      const seen = new Set<string>()
      const push = (m: string) => {
        if (m && !seen.has(m)) {
          seen.add(m)
          out.push(m)
        }
      }
      majorsOf(col).forEach(push)
      for (const m of storeMajors) {
        if (m.college === col) push(m.name)
      }
      return out
    },
    [storeMajors],
  )

  const collegeOptions = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    const push = (c: string) => {
      if (c && !seen.has(c)) {
        seen.add(c)
        out.push(c)
      }
    }
    COLLEGE_NAMES.forEach(push)
    storeColleges.forEach(push)
    push(value.college)
    if (selectedClass) push(selectedClass.college)
    return out
  }, [storeColleges, value.college, selectedClass])

  const majorOptions = useMemo(() => {
    const out = majorsFor(college)
    // 当前值是目录外的历史专业（学校改名 / 手工填过）也要留在下拉里
    for (const m of [value.major, selectedClass?.major ?? '']) {
      if (m && !out.includes(m)) out.push(m)
    }
    return out
  }, [majorsFor, college, value.major, selectedClass])

  /** 这个学院下有没有「专业为空」的历史班级（旧数据 / 继续教育学院） */
  const hasEmptyMajorClasses = useMemo(
    () => items.some((c) => c.college === college && !c.major),
    [items, college],
  )

  const classOptions = useMemo(() => {
    if (!college) return []
    return items.filter((c) => c.college === college && c.major === major)
  }, [items, college, major])

  /** 按级数分组（25 级 / 26 级），下拉里用 optgroup 分开 */
  const grades = useMemo(() => {
    const map = new Map<number, ClassInfo[]>()
    for (const c of classOptions) {
      const list = map.get(c.gradeNo)
      if (list) list.push(c)
      else map.set(c.gradeNo, [c])
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0])
  }, [classOptions])

  const missingClass = Boolean(value.classId) && !selectedClass && status === 'ready'
  const currentLabel = selectedClass
    ? `${selectedClass.gradeNo} 级 ${selectedClass.classNo} 班`
    : fallbackClassLabel || ''

  function pickCollege(next: string) {
    // 专业跟着学院走：旧专业属于新学院就保留，否则清空（空专业本来就不用选）
    const allowed = majorsFor(next)
    const nextMajor = major && allowed.includes(major) ? major : ''
    onChange({ classId: null, college: next, major: nextMajor, cls: null })
  }

  function pickMajor(next: string) {
    // 转专业 = 原来那个班不再作数
    onChange({ classId: null, college, major: next, cls: null })
  }

  function pickClass(id: string) {
    if (!id) {
      onChange({ classId: null, college, major, cls: null })
      return
    }
    const cls = items.find((c) => c.id === id) ?? null
    onChange(
      cls
        ? { classId: cls.id, college: cls.college, major: cls.major, cls }
        : { classId: id, college, major, cls: null },
    )
  }

  const notes = 'rounded-lg border border-dashed border-line px-3 py-2 text-[0.71875rem] leading-relaxed text-muted'

  return (
    <div className="flex flex-col gap-3">
      <div>
        <span className="label">学院</span>
        <select
          className="field"
          value={college}
          disabled={disabled}
          onChange={(e) => pickCollege(e.target.value)}
        >
          <option value="">请选择学院</option>
          {collegeOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div>
        <span className="label">专业</span>
        {!college ? (
          <div className={notes}>请先选择学院</div>
        ) : majorOptions.length === 0 ? (
          <div className={notes}>
            {hasEmptyMajorClasses ? '该学院不设专业，直接选择班级即可。' : '该学院暂未设置专业。'}
          </div>
        ) : (
          <select
            className="field"
            value={major}
            disabled={disabled}
            onChange={(e) => pickMajor(e.target.value)}
          >
            <option value="">
              {hasEmptyMajorClasses ? '未设置专业（历史数据）' : '请选择专业'}
            </option>
            {majorOptions.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        )}
      </div>

      <div>
        <span className="label">班级</span>

        {status === 'error' ? (
          <>
            {value.classId && currentLabel && (
              <div className="mb-1.5 text-[0.71875rem] text-muted">当前班级：{currentLabel}</div>
            )}
            <div className="flex items-start gap-2 rounded-lg border border-dashed border-line px-3 py-2">
              <span className="min-w-0 flex-1 text-[0.71875rem] leading-relaxed text-muted">
                {error}
              </span>
              <button
                type="button"
                className="flex shrink-0 items-center gap-1 text-[0.71875rem] text-moss"
                disabled={disabled}
                onClick={() => void load()}
              >
                <IconRefresh className="h-3.5 w-3.5" />
                重试
              </button>
            </div>
          </>
        ) : status !== 'ready' ? (
          <div className={notes}>正在读取班级…</div>
        ) : !college ? (
          <div className={notes}>请先选择学院</div>
        ) : majorOptions.length > 0 && !major && !hasEmptyMajorClasses ? (
          <div className={notes}>请先选择专业</div>
        ) : classOptions.length === 0 && !missingClass ? (
          <div className={notes}>这个学院 / 专业下还没有班级，可以先跳过。</div>
        ) : (
          <select
            className="field"
            value={value.classId ?? ''}
            disabled={disabled}
            onChange={(e) => pickClass(e.target.value)}
          >
            <option value="">{emptyLabel}</option>
            {missingClass && value.classId && (
              <option value={value.classId}>
                原班级已不存在{currentLabel ? `（${currentLabel}）` : ''}
              </option>
            )}
            {grades.map(([gradeNo, list]) => (
              <optgroup key={gradeNo} label={`${gradeNo} 级`}>
                {list.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.gradeNo} 级 {c.classNo} 班
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}

        {value.classId && (
          <span className="mt-1 block text-[0.6875rem] leading-relaxed text-pale">
            改学院或专业会清空已选班级，需要重新选择。
          </span>
        )}
      </div>
    </div>
  )
}
