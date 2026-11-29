/**
 * 演示照片生成。
 * 原型阶段没有真实图片，用 SVG 现场画一张「教育基地外观」的示意图，
 * 保证影集、分享卡片等处有内容可看，且零网络请求。
 */

const SKIES: [string, string][] = [
  ['#E4EDE8', '#B7CEC4'],
  ['#EDE7D8', '#CDBB9E'],
  ['#DFE7EC', '#ADC2CE'],
  ['#E9E5DC', '#C2C6B9'],
]

const HILLS = ['#8FA79B', '#A79C86', '#93A6B2', '#9EA795']

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 生成一张 640×480 的示意照片（SVG data URI） */
export function demoPhoto(seed: number, label: string): string {
  const [c1, c2] = SKIES[seed % SKIES.length]
  const hill = HILLS[seed % HILLS.length]
  const ridge = 300 + (seed % 3) * 18

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${c1}"/>
      <stop offset="1" stop-color="${c2}"/>
    </linearGradient>
    <linearGradient id="wall" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#F2EFE7"/>
      <stop offset="1" stop-color="#D9D3C4"/>
    </linearGradient>
  </defs>
  <rect width="640" height="480" fill="url(#sky)"/>
  <path d="M0 ${ridge} L120 ${ridge - 62} L228 ${ridge - 18} L352 ${ridge - 84} L470 ${ridge - 26} L640 ${ridge - 70} L640 480 L0 480 Z"
        fill="${hill}" opacity=".42"/>
  <path d="M0 480 L0 ${ridge + 46} L140 ${ridge + 18} L300 ${ridge + 54} L470 ${ridge + 22} L640 ${ridge + 48} L640 480 Z"
        fill="${hill}" opacity=".3"/>
  <!-- 主体建筑：一正两配，中间留门 -->
  <rect x="196" y="250" width="248" height="150" fill="url(#wall)"/>
  <path d="M186 250 L320 196 L454 250 Z" fill="#CFC7B6"/>
  <rect x="140" y="300" width="56" height="100" fill="url(#wall)" opacity=".9"/>
  <rect x="444" y="300" width="56" height="100" fill="url(#wall)" opacity=".9"/>
  <rect x="292" y="318" width="56" height="82" fill="#8C9A93"/>
  <rect x="228" y="286" width="34" height="30" fill="#B9C7C0" opacity=".85"/>
  <rect x="378" y="286" width="34" height="30" fill="#B9C7C0" opacity=".85"/>
  <!-- 旗杆 -->
  <rect x="330" y="150" width="4" height="46" fill="#9AA5A0"/>
  <path d="M334 152 L392 164 L334 178 Z" fill="#B5432F" opacity=".72"/>
  <!-- 台阶 -->
  <rect x="272" y="400" width="96" height="9" fill="#C6BFB0"/>
  <rect x="256" y="409" width="128" height="9" fill="#BEB7A8"/>
  <rect x="240" y="418" width="160" height="9" fill="#B6AF9F"/>
  <!-- 标题条 -->
  <rect x="0" y="430" width="640" height="50" fill="#1E2B27" opacity=".62"/>
  <text x="24" y="462" font-family="Microsoft YaHei, PingFang SC, sans-serif"
        font-size="21" fill="#F7F5EF">${esc(label)}</text>
</svg>`

  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}

/** 分享卡片底图 */
export function demoShareCard(title: string, sub: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
  <defs>
    <linearGradient id="s" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2F6B57"/>
      <stop offset="1" stop-color="#1E2B27"/>
    </linearGradient>
  </defs>
  <rect width="640" height="420" fill="url(#s)"/>
  <circle cx="540" cy="72" r="128" fill="#F7F5EF" opacity=".05"/>
  <circle cx="96" cy="360" r="96" fill="#B5432F" opacity=".08"/>
  <text x="52" y="196" font-family="Microsoft YaHei, PingFang SC, sans-serif"
        font-size="42" font-weight="bold" fill="#F7F5EF">${esc(title)}</text>
  <rect x="52" y="222" width="56" height="3" fill="#B5432F"/>
  <text x="52" y="266" font-family="Microsoft YaHei, PingFang SC, sans-serif"
        font-size="19" fill="#BFC5BE">${esc(sub)}</text>
  <text x="52" y="368" font-family="Microsoft YaHei, PingFang SC, sans-serif"
        font-size="15" fill="#7C877F">清风润校园 · 廉洁教育课程表</text>
</svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
