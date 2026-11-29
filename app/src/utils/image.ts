/* 图片处理：压缩、水印、缩略图。全部在浏览器本地完成，不上传服务器 */

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载失败'))
    img.src = src
  })
}

export function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result))
    fr.onerror = () => reject(new Error('读取文件失败'))
    fr.readAsDataURL(file)
  })
}

/**
 * 压缩：最长边限制到 maxEdge，输出 JPEG。
 * 手机直出照片动辄 4~8MB，压缩后约 300KB，localStorage 存得下。
 */
export async function compress(file: File, maxEdge = 1920, quality = 0.85): Promise<string> {
  const raw = await readAsDataURL(file)
  return shrink(raw, maxEdge, quality)
}

/** 按最长边等比缩放并转 JPEG */
export async function shrink(dataUrl: string, maxEdge: number, quality = 0.85): Promise<string> {
  const img = await loadImage(dataUrl)
  const scale = Math.min(1, maxEdge / Math.max(img.width, img.height))
  const w = Math.max(1, Math.round(img.width * scale))
  const h = Math.max(1, Math.round(img.height * scale))

  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d')
  if (!ctx) return dataUrl
  ctx.drawImage(img, 0, 0, w, h)
  return cv.toDataURL('image/jpeg', quality)
}

export async function makeThumb(dataUrl: string, maxEdge = 520): Promise<string> {
  return shrink(dataUrl, maxEdge, 0.78)
}

export function stampText(at: Date, place: string): string {
  const p = (n: number) => String(n).padStart(2, '0')
  const d = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`
  const t = `${p(at.getHours())}:${p(at.getMinutes())}`
  return `${d} ${t} · ${place}`
}

/**
 * 烧录水印：右下角「时间 · 地点」。
 * 字号取图宽的 2.5%，带柔和投影 —— 既压得住亮背景，也不喧宾夺主。
 */
export async function watermark(dataUrl: string, place: string, at = new Date()): Promise<string> {
  const img = await loadImage(dataUrl)
  const w = img.width
  const h = img.height

  const cv = document.createElement('canvas')
  cv.width = w
  cv.height = h
  const ctx = cv.getContext('2d')
  if (!ctx) return dataUrl

  ctx.drawImage(img, 0, 0, w, h)

  const size = Math.max(13, Math.round(w * 0.025))
  const pad = Math.round(w * 0.018)
  ctx.font = `500 ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`
  ctx.textAlign = 'right'
  ctx.textBaseline = 'bottom'
  ctx.shadowColor = 'rgba(0,0,0,.6)'
  ctx.shadowBlur = size * 0.38
  ctx.shadowOffsetY = Math.round(size * 0.06)
  ctx.fillStyle = 'rgba(255,255,255,.95)'
  ctx.fillText(stampText(at, place), w - pad, h - pad)

  return cv.toDataURL('image/jpeg', 0.85)
}
