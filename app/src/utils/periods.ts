/**
 * 作息时间表。
 *
 * 依据《各校区各教学楼作息时间（试运行）》—— 同一所学校，**在不同校区、不同教学楼
 * 上课的时刻是不一样的**，所以作息不是一张表，而是六套。选哪一套，看教室号里的楼栋码：
 * `3#201-202` 是三号教学楼，`T#301A` 是综合楼。
 *
 * 两节一档：1-2 / 3-4 / 5-6 / 7-8 / 9-10 节。节次编号仍然沿用 1~12 的**单节号**
 * （数据库 CHECK、后端校验、冲突检测都按单节号写死），这里只负责把节次换算成时刻。
 */

/** 两节一档的档位骨架（不含时刻）—— 六套作息的档位划分完全一致，只有时刻不同 */
export interface Slot {
  from: number
  to: number
}

/** 一个档位 + 它的起止时刻 */
export interface Band extends Slot {
  start: string
  end: string
}

export type BellId = 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6'

export interface BellSet {
  id: BellId
  label: string
  /** 恒为 5 个档 */
  bands: Band[]
}

/** 档位骨架。全站「两节一档」这件事只在这里定义一次 */
export const BANDS: Slot[] = [
  { from: 1, to: 2 },
  { from: 3, to: 4 },
  { from: 5, to: 6 },
  { from: 7, to: 8 },
  { from: 9, to: 10 },
]

/** `第 1-2 节` */
export function bandLabel(s: Slot): string {
  return `第 ${s.from}-${s.to} 节`
}

/** 第 n 档 → 它覆盖的节次区间。第 1 档 → [1,2]、第 2 档 → [3,4]… */
export function bandRange(n: number): [number, number] {
  return [n * 2 - 1, n * 2]
}

/** 第 period 节落在哪个档；11/12 节超出作息表 → null */
export function slotOf(period: number): Slot | null {
  return BANDS.find((s) => period >= s.from && period <= s.to) ?? null
}

function mk(id: BellId, label: string, times: [string, string][]): BellSet {
  return {
    id,
    label,
    bands: BANDS.map((s, i) => ({ ...s, start: times[i][0], end: times[i][1] })),
  }
}

/**
 * 六套作息。时刻逐条对齐《各校区各教学楼作息时间（试运行）》原文，不要凭感觉调。
 * ⚠️ 绥芬河的第 5 档是 17:00-18:30，比别家都早 —— 不是抄错。
 */
export const BELL_SETS: Record<BellId, BellSet> = {
  S1: mk('S1', '三号教学楼 / 新校区（北）', [
    ['08:00', '09:30'],
    ['10:10', '11:40'],
    ['13:20', '14:50'],
    ['15:30', '17:00'],
    ['18:00', '19:30'],
  ]),
  S2: mk('S2', '四号、五号教学楼 / 综合楼', [
    ['08:00', '09:30'],
    ['10:00', '11:30'],
    ['13:30', '15:00'],
    ['15:30', '17:00'],
    ['18:00', '19:30'],
  ]),
  S3: mk('S3', '东校区', [
    ['08:20', '09:50'],
    ['10:10', '11:40'],
    ['13:00', '14:30'],
    ['14:50', '16:20'],
    ['17:30', '19:00'],
  ]),
  S4: mk('S4', '穆棱校区', [
    ['08:30', '10:00'],
    ['10:20', '11:50'],
    ['13:30', '15:00'],
    ['15:10', '16:40'],
    ['17:30', '19:00'],
  ]),
  S5: mk('S5', '海林校区', [
    ['08:40', '10:10'],
    ['10:20', '11:50'],
    ['13:00', '14:30'],
    ['14:40', '16:10'],
    ['17:30', '19:00'],
  ]),
  S6: mk('S6', '绥芬河校区', [
    ['08:30', '10:00'],
    ['10:10', '11:40'],
    ['13:00', '14:30'],
    ['14:40', '16:10'],
    ['17:00', '18:30'],
  ]),
}

/** 楼栋码 → 作息。来源：作息时间文件末尾的「楼宇及教室编号情况说明」 */
const CODE_TO_BELL: Record<string, BellId> = {
  '3': 'S1', // 西校区 三号教学楼
  '4': 'S2', // 西校区 四号教学楼
  '5': 'S2', // 西校区 五号教学楼（含艺体楼）
  T: 'S2', // 西校区 综合楼（图书馆）
  X: 'S1', // 新校区（北校区）—— 与三号教学楼时刻完全相同
  W: 'S3', // 东校区
  GJ: 'S4', // 穆棱校区 高教楼
  SX: 'S4', // 穆棱校区 实训楼
  H: 'S5', // 海林校区
  J: 'S6', // 绥芬河校区 教学楼
  Z: 'S6', // 绥芬河校区 综合楼
}

/**
 * 中文楼名 → 作息。给**没有楼栋码**的写法兜底（比如种子数据里的「综合楼 A305」）。
 *
 * 只收能在作息文件的编号说明里对上号的名字。「综合楼」是唯一一个既有中文名
 * 又有楼栋码（T#）的，所以这条是确凿的。
 */
const NAME_TO_BELL: [RegExp, BellId][] = [
  [/三号教学楼|3号教学楼/, 'S1'],
  [/四号教学楼|4号教学楼/, 'S2'],
  [/五号教学楼|5号教学楼|艺体楼/, 'S2'],
  [/综合楼|图书馆/, 'S2'],
  [/新校区|北校区/, 'S1'],
  [/东校区/, 'S3'],
  [/穆棱|高教楼|实训楼/, 'S4'],
  [/海林/, 'S5'],
  [/绥芬河|合班教室|阶梯教室/, 'S6'],
]

/**
 * 认不出教学楼时用的作息。
 *
 * 选三号教学楼，因为它是唯一一套**同时覆盖两个校区**的（新校区北与它时刻完全相同），
 * 其余五套都只在各自校区成立 —— 猜错的话，选 S1 的偏差最小。
 *
 * ⚠️ 已知的有意失真：种子数据里的「文科楼 / 理科楼 / 外语楼 / 计算机楼 / 体育馆」
 *    在作息文件的编号说明里没有对应条目（那是演示时造的名字），一律落到 S1。
 *    等校方给出这几栋楼的归属再补 NAME_TO_BELL。
 */
export const DEFAULT_BELL: BellId = 'S1'

/**
 * 从教室号里认作息。
 *
 * 先试楼栋码：正则的 `[A-Za-z]{1,2}` 是贪心的且排在 `\d` 前面，所以 `SX#312`
 * 会先匹配到 `SX` 而不是 `X` —— 顺序不能反。
 */
export function bellOf(place: string): BellSet {
  const t = (place || '').trim()

  const code = /^([A-Za-z]{1,2}|\d)\s*[#＃]/.exec(t)
  if (code) {
    const hit = CODE_TO_BELL[code[1].toUpperCase()]
    if (hit) return BELL_SETS[hit]
  }

  for (const [re, id] of NAME_TO_BELL) {
    if (re.test(t)) return BELL_SETS[id]
  }

  return BELL_SETS[DEFAULT_BELL]
}

/** 第 period 节在 place 这栋楼的哪个档（含时刻）；11/12 节 → null */
export function bandOf(period: number, place: string): Band | null {
  const slot = slotOf(period)
  if (!slot) return null
  return bellOf(place).bands.find((b) => b.from === slot.from) ?? null
}

/**
 * 第 period 节的上课时刻。取不到（11/12 节）返回 `''` ——
 * **宁可空着，也不给一个错的时刻**。
 */
export function periodStart(period: number, place: string): string {
  return bandOf(period, place)?.start ?? ''
}

/** 第 period 节的下课时刻。取不到返回 `''` */
export function periodEnd(period: number, place: string): string {
  return bandOf(period, place)?.end ?? ''
}

/**
 * `08:00 — 09:30`。
 *
 * ⚠️ `place` 是**必传**的，不是可选 —— 可选参数会留下「忘了传就静默按 S1 算」的路，
 * 而这一版修的正是「同一门课在不同页面显示不同时间」。必传能让 tsc 把调用点全点出来。
 */
export function periodRange(a: number, b: number, place: string): string {
  const s = periodStart(a, place)
  const e = periodEnd(b, place)
  if (!s || !e) return ''
  return `${s} — ${e}`
}
