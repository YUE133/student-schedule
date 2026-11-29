/**
 * 内置示例课表图片（SVG）。
 *
 * 演示时不必现场找文件，点「示例图片」就走一遍真的端侧 OCR。
 *
 * ⚠️ 这张图**不是随便画的**：它是那条演示动线的数据源。图上写什么，OCR 就认什么，
 *    所以课名、教师、周次、地点都是照着「要有 2 处时间冲突、1 门单周、1 门后 8 周、
 *    1 条低置信度」这个剧本摆的。改图上的任何一格，都等于改演示剧本。
 *
 * 三处刻意的设计：
 *   1. **矢量、尺寸大（2200×1520）、字号 30px**。图片是 SVG，浏览器天然画得很清晰，
 *      不必像手机照片那样担心模糊 —— 给 tesseract 一个最好的输入条件。
 *   2. 每格固定**四行**：课程名 / 教师 / 周次[节次] / 地点。这个顺序是 cell.ts 里
 *      parseBlock 认得的排版，行序换了它就认不出教师和地点。
 *   3. 「概率论与数理统计习题」的周次写成 **1,3,5,7,9,11,13,15(周)** 这种离散列表。
 *      它一石二鸟：逗号列表 → parseBlock 扣 0.2 分 → 置信度 0.79，正好落在
 *      LOW_CONFIDENCE(0.8) 之下，演示「低置信度标红的人工复核」；而全是奇数 →
 *      周次类型推断为「单周」，演示单双周规则。
 */

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五']
const BANDS = ['第 1-2 节', '第 3-4 节', '第 5-6 节', '第 7-8 节']

/** [课程名, 教师, 周次[节次], 地点]，键是 `行-列`，行是节次带（0=第1-2节），列是星期（0=周一） */
const CELL: Record<string, [string, string, string, string]> = {
  // 周三 第 1-2 节
  '0-2': ['大学物理实验', '孙雅琴', '3-16(周)[01-02节]', '理科楼 实验中心'],
  // 周五 第 1-2 节
  '0-4': ['形势与政策', '钱多多', '1-16(周)[01-02节]', '文科楼 203'],

  // 周二 第 3-4 节
  '1-1': ['数字逻辑电路', '孙志远', '1-16(周)[03-04节]', '理科楼 306'],

  // 周一 第 5-6 节
  '2-0': ['大学英语（二）口语', '刘敏', '1-16(周)[05-06节]', '外语楼 B203'],
  // 周二 第 5-6 节 —— 只排后 8 周
  '2-1': ['数据结构课程设计', '陈晓东', '9-16(周)[05-06节]', '计算机楼 机房 5'],
  // 周四 第 5-6 节 —— 单周，且因为周次是离散列表而成为低置信度那条
  '2-3': ['概率论与数理统计习题', '郑文博', '1,3,5,7,9,11,13,15(周)[05-06节]', '综合楼 A308'],

  // 周一 第 7-8 节
  '3-0': ['马克思主义基本原理', '赵国庆', '1-16(周)[07-08节]', '文科楼 108'],
  // 周三 第 7-8 节
  '3-2': ['体育（篮球）', '周海涛', '1-16(周)[07-08节]', '体育馆'],
}

const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif'

/**
 * 整个 font-family 属性（连引号一起）。
 *
 * ⚠️ **属性值必须用单引号包**：FONT 里本身就带双引号，写成 `${FONT_ATTR}`
 *    生成的是 `font-family=""Microsoft YaHei", …"` —— 属性在第二个 `"` 处就断了，
 *    这不是合法 XML。SVG 走 `<img src="data:image/svg+xml,…">` 时浏览器按 **XML**
 *    严格解析，一个格式错误整张图就 onerror，于是点「示例图片」直接报
 *    「图片加载失败」（`utils/image.ts` 的 loadImage），端侧 OCR 根本跑不起来。
 *    HTML 的宽松解析救不了它 —— SVG 图像不是按 HTML 解析的。
 */
const FONT_ATTR = `font-family='${FONT}'`

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function demoTimetableImage(): string {
  const W = 2200
  const H = 1520
  const LEFT = 260
  const TOP = 170
  const PAD_R = 40
  const PAD_B = 50

  const cw = (W - LEFT - PAD_R) / WEEKDAYS.length
  const ch = (H - TOP - PAD_B) / BANDS.length

  /** 一格里四行的行高与字号 */
  const LINE_H = 56
  const TITLE_SIZE = 30
  const SIZE = 25

  let body = ''

  BANDS.forEach((label, r) => {
    const y = TOP + r * ch
    body += `<text x="${LEFT - 28}" y="${y + ch / 2 + 10}" ${FONT_ATTR} font-size="27" fill="#7C877F" text-anchor="end">${esc(label)}</text>`

    WEEKDAYS.forEach((_, c) => {
      const x = LEFT + c * cw
      const lines = CELL[`${r}-${c}`]
      body += `<rect x="${x + 6}" y="${y + 6}" width="${cw - 12}" height="${ch - 12}" rx="10" fill="${lines ? '#E4EFE9' : '#FFFFFF'}" stroke="#D8D2C4" stroke-width="2"/>`
      if (!lines) return

      // 四行竖着居中摆，行距 56 —— 留够空隙，tesseract 才分得清是四行而不是一行
      const startY = y + (ch - LINE_H * lines.length) / 2 + LINE_H * 0.75
      lines.forEach((text, i) => {
        const size = i === 0 ? TITLE_SIZE : SIZE
        const fill = i === 0 ? '#1E2B27' : i === 2 ? '#7C877F' : '#4A5A53'
        body += `<text x="${x + cw / 2}" y="${startY + i * LINE_H}" ${FONT_ATTR} font-size="${size}" fill="${fill}" text-anchor="middle">${esc(text)}</text>`
      })
    })
  })

  let head = ''
  WEEKDAYS.forEach((label, c) => {
    head += `<text x="${LEFT + c * cw + cw / 2}" y="${TOP - 36}" ${FONT_ATTR} font-size="30" font-weight="600" fill="#1E2B27" text-anchor="middle">${esc(label)}</text>`
  })

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<rect width="${W}" height="${H}" fill="#F7F5EF"/>
<rect x="40" y="26" width="${W - 80}" height="${H - 62}" rx="14" fill="none" stroke="#D8D2C4" stroke-width="2"/>
<text x="64" y="96" ${FONT_ATTR} font-size="36" font-weight="600" fill="#1E2B27">2026—2027 学年 第一学期 课表</text>
<text x="${W - 64}" y="96" ${FONT_ATTR} font-size="25" fill="#7C877F" text-anchor="end">牡丹江大学 · 计算机科学与技术</text>
${head}${body}
<text x="64" y="${H - 44}" ${FONT_ATTR} font-size="23" fill="#BFC5BE">教务系统导出 · 图片识别演示</text>
</svg>`

  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
