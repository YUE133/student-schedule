/**
 * 品牌文案的唯一出处。
 *
 * 同一套源码要出两个牌子：
 *   - 网页版「清风润校园」—— 线上那份，`VITE_BRAND` 不设时就是它
 *   - 安卓版「万维学生课程表」—— `VITE_BRAND=wanwei`，见 `.env.android`
 *
 * 两个牌子**只有文案不同**，业务逻辑、数据接口、样式全都一模一样。
 *
 * ⚠️ 这里只收**品牌**文案。「清风新芽」（等级名）、「清风广场」（地点）是业务内容，
 *    两个牌子共用同一套数据，别往这儿搬。
 * ⚠️ localStorage 的 `qf-glass` / `qf-bg` / `qf-glx-force` / `qf-token` /
 *    `qf-store-mode` / `qf-local-owner` / `qf-reminders` 同理不许动 ——
 *    两个牌子读写的是同一份用户数据，改键名等于把用户的设置、登录态和
 *    本地数据仓的绑定一起清空。（后三个的来历见 data/mode.ts、
 *    data/local/db.ts 与 store/useReminderStore.ts。）
 */

export interface Brand {
  /** 应用名（侧栏品牌、登录页大标题） */
  name: string
  /** 名字底下那行小字；**null 表示整行不渲染**（安卓版就不要） */
  subtitle: string | null
  /** 标语，侧栏底部那行 */
  tagline: string
  /** 头像方块里那个字 */
  glyph: string
  /** document.title */
  title: string
  /** meta[name=description] */
  description: string
}

const BRANDS = {
  qingfeng: {
    name: '清风润校园',
    subtitle: '廉洁教育课程表',
    tagline: '学 · 行 · 记 · 悟',
    glyph: '清',
    title: '清风润校园 · 廉洁教育课程表',
    description: '清风润校园 · 廉洁教育课程表 —— 学 · 行 · 记 · 悟',
  },
  wanwei: {
    name: '万维学生课程表',
    subtitle: null,
    tagline: '学 · 行 · 记 · 悟',
    glyph: '万',
    title: '万维学生课程表',
    description: '万维学生课程表 —— 学 · 行 · 记 · 悟',
  },
  student: {
    name: '学生课程表',
    subtitle: '课程 · 提醒 · 打卡',
    tagline: '学 · 行 · 记 · 悟',
    glyph: '课',
    title: '学生课程表',
    description: '学生课程表 —— 课程 · 提醒 · 打卡',
  },
} satisfies Record<string, Brand>

export type BrandKey = keyof typeof BRANDS

const KEY: BrandKey =
  import.meta.env.VITE_BRAND === 'wanwei'
    ? 'wanwei'
    : import.meta.env.VITE_BRAND === 'student'
      ? 'student'
      : 'qingfeng'

export const BRAND: Brand = BRANDS[KEY]

/**
 * 登录页大标题底下那行。网页版是「廉洁教育课程表 · 学 · 行 · 记 · 悟」，
 * 安卓版因为没有副标题，就只剩标语那句。
 */
export const LOGIN_SUBTITLE: string = [BRAND.subtitle, BRAND.tagline].filter(Boolean).join(' · ')
