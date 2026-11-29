/**
 * glx 的渲染引擎：一个全屏 canvas 上跑两条 pass。
 *
 *   Pass A（低频，12/8 fps）  宣纸水墨背景 → bgTex（半分辨率，带 mip 链）
 *   Pass B（每帧，很便宜）    把 bgTex 铺满全屏 → 再实例化画完所有卡片玻璃
 *
 * 只有**一个** FBO。因为卡片玻璃要弯折的就是 Pass A 画出来的那张背景，
 * 共用同一张纹理等于天然对齐、零拷贝 —— 不需要先把背景读回来再当贴图。
 *
 * ## 两条不能想当然的设计
 *
 * 1. **不做「脏了才重画」的整体跳帧。** WebGL 的绘图缓冲在每次合成之后会被清空
 *    （除非开 preserveDrawingBuffer，那更贵）。所以只要某一次合成前没画东西，
 *    屏幕上就是一块透明 —— 肉眼看就是闪。这里的策略是「把贵的 Pass A 降频，
 *    便宜的 Pass B 每帧都跑」，而不是「整帧跳过」。Pass B 就是一次全屏纹理采样
 *    加 N 个 slab，移动端也就 1~2ms。
 *
 * 2. **uT（时间）走累加，不读挂钟。** 页面切到后台再回来时，如果直接用
 *    performance.now()/1000，背景会「跳」一大段。累加式不会。
 *
 * ## rise（页面切换上浮）怎么同步
 *
 * `.animate-rise` 是 `translateY(6px) → none` 配 `opacity 0 → 1`，260ms。它的
 * transform 会影响 `getBoundingClientRect()` 量出来的卡片矩形，所以：
 *
 *   采集时：`y = rect.top + scrollY - offset`  ← 换算成「transform 归零」的页面坐标
 *   绘制时：`viewportY = y - uScrollY + offset` ← 把**当前**的位移原样加回去
 *
 * 关键是这个 offset 由**每帧从 DOM 实测**（`geometry.ts` / `readRise`），不是自己按
 * 260ms 缓动算的 —— 详见下面那段「这里原本有一套牛顿迭代」的说明。alpha 同理，直接
 * 读 `.animate-rise` 的 opacity。
 */

import { DEFAULT_PALETTE, INK_RGB, type BgPalette } from '../background'
import { BG_FRAG, BLIT_FRAG, FULLSCREEN_VERT, SLAB_FRAG, SLAB_VERT } from './shaders'

export type GlxTier = 'vivid' | 'natural'

/** 一张卡片玻璃。x/y 是**页面坐标**（CSS px），不是视口坐标 —— 见 SLAB_VERT 的说明。 */
export interface GlxCard {
  x: number
  y: number
  w: number
  h: number
  radius: number
  seed: number
}

export interface GlxEngine {
  setTier(tier: GlxTier): void
  setCards(cards: readonly GlxCard[]): void
  /**
   * 页面切换上浮（`.animate-rise`）的当前状态，由 GlassCanvas 每帧从 DOM 读出来喂进来。
   * 采集卡片矩形时要先减掉 `offset`（`getBoundingClientRect` 含 transform），绘制时再加回来。
   */
  setRise(offset: number, alpha: number): void
  /**
   * 自定义背景照片。`img` 传 null 回到纯宣纸。
   *
   * `extraTint` 是照片模式要**额外**抬的底膜（由 `utils/background.ts` 的保底算法
   * 算出来）。引擎把它加在当前档位的 `params.tint` 上，而不是让调用方拼一个绝对值 ——
   * 档位基准只有引擎自己知道，传绝对值等于把 `TIER_PARAMS` 抄一份到组件里。
   */
  setBackdrop(img: HTMLImageElement | null, veil: number, extraTint: number): void
  /** 内置预设的调色板。传 null 回到默认宣纸。 */
  setPalette(palette: BgPalette | null): void
  markBgDirty(): void
  resize(cssW: number, cssH: number, dpr: number): void
  pause(): void
  resume(): void
  dispose(): void
}

/* ────────────────────────────── 档位参数 ────────────────────────────── */

interface TierParams {
  amp: number // 水墨晕染强度
  fiber: number // 宣纸纤维强度
  mid: number // 中频墨韵强度（特征尺度 ~110px，专为折射加的那一层）
  speed: number // 时间流速倍率
  refract: number // 折射强度
  blurLod: number // 采样 bgTex 的 mip 层（等价于模糊半径）
  tint: number // 白色底膜不透明度
  disp: number // 色散强度
  fresnel: number // 菲涅尔边缘光
  spec: number // 镜面高光
  saturate: number // 背景饱和度（与 --glass-saturate 同值）
  mag: number // 内部放大倍率
  bgMs: number // Pass A 的间隔
}

/**
 * 只有两档 —— 柔和档根本不会走到这里（它整个不启动 WebGL）。
 * 参数和 index.css 里的三档变量是一套审美，别单独调。
 */
const TIER_PARAMS: Record<GlxTier, TierParams> = {
  vivid: {
    amp: 1.0,
    fiber: 1.0,
    mid: 1.0,
    speed: 1.0,
    refract: 2.0,
    blurLod: 0.6,
    tint: 0.32,
    disp: 0.1,
    fresnel: 0.85,
    spec: 0.5,
    saturate: 1.7,
    mag: 1.0,
    bgMs: 1000 / 12,
  },
  natural: {
    amp: 0.45,
    fiber: 0.55,
    mid: 0.5,
    speed: 0.5,
    refract: 1.0,
    blurLod: 1.9,
    tint: 0.44,
    disp: 0.035,
    fresnel: 0.3,
    spec: 0.32,
    saturate: 1.45,
    mag: 0.6,
    bgMs: 1000 / 8,
  },
}

/*
 * 色板（PAPER_RGB / INK_RGB / MOSS_RGB / CINNABAR_RGB）现在住在 `utils/background.ts`。
 * 搬走的理由：`PAPER_RGB` 有了第二个身份 —— 照片上面那层「宣纸纱」的颜色，
 * 两者必须是同一个值，否则照片模式会露出「纱和纸不是一个色」的缝。
 */

/**
 * 照片模式下 slab 底膜的硬上限。高于这个值卡片就成一块不透光的白板，
 * 玻璃的折射 / 菲涅尔全被洗掉 —— 保底可以抬，但不能抬到毁掉整个效果。
 */
const SLAB_TINT_MAX = 0.82

/** 兜底占位纹理：1x1 不透明白。没照片时绑它，`uVeil` 为 0，混上去等于没混。 */
const WHITE_1PX = new Uint8Array([255, 255, 255, 255])

/** 实例缓冲的容量上限。采集器（geometry.ts）会按这个数截断。 */
export const MAX_CARDS = 64

/*
 * ── 这里原本有一套 cubic-bezier(0.22,0.61,0.36,1) 的牛顿迭代 + 33 项 LUT ──
 *
 * 用途是按「距动画开始过了多少毫秒」反推当前位移量。删掉了，因为它建立在一个
 * 靠不住的假设上：engine 的时钟和浏览器的动画时钟能对齐。
 *
 * 实际上对齐不了 —— 切路由时 React 还要渲染一帧才轮到 CSS 动画开始，engine 没有
 * 可靠的时机知道动画从哪一刻起算。原先的 `beginRise()` 正是干这个的，而它**从头到尾
 * 没有被任何地方调用过**：于是位移量恒为 0，那 6px 从来没被减掉，玻璃块和卡片在整段
 * 260ms 里一直错着（位移 + 不透明度都错，因为 rise 关键帧同时动 transform 和 opacity）。
 *
 * 现在改成每帧直接读 `.animate-rise` 的真实 transform / opacity（geometry.ts 的
 * readRise），由 GlassCanvas 在 animationstart 之后喂进来。不用对齐、不用猜曲线，
 * CSS 以后换动画这边一个字都不用改。
 */

/* ────────────────────────────── WebGL 辅助 ────────────────────────────── */

/**
 * 有没有 WebGL2。
 *
 * ⚠️ 结果必须缓存：每次调用都会 createElement('canvas') 并取一次上下文，而浏览器
 *    对同时存在的 WebGL 上下文数量有硬上限（通常 16 个），用完不释放会把后面的
 *    真实上下文挤掉。用完立刻 loseContext。
 */
let webgl2Support: boolean | null = null

export function hasWebGL2(): boolean {
  if (webgl2Support !== null) return webgl2Support
  try {
    const probe = document.createElement('canvas')
    const gl = probe.getContext('webgl2')
    webgl2Support = !!gl
    if (gl) gl.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    webgl2Support = false
  }
  return webgl2Support
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type)
  if (!sh) return null
  gl.shaderSource(sh, src)
  gl.compileShader(sh)
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    // 不把源码打出来 —— 它在源码里，报错行号对得上就行
    console.warn('[glx] shader compile failed:', gl.getShaderInfoLog(sh))
    gl.deleteShader(sh)
    return null
  }
  return sh
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc)
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs)
    if (fs) gl.deleteShader(fs)
    return null
  }
  const prog = gl.createProgram()
  if (!prog) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    return null
  }
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  // 链接完就可以释放 shader 对象了，program 已经持有编译结果
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    console.warn('[glx] program link failed:', gl.getProgramInfoLog(prog))
    gl.deleteProgram(prog)
    return null
  }
  return prog
}

type UniformMap = Record<string, WebGLUniformLocation | null>

function uniformLocations(
  gl: WebGL2RenderingContext,
  prog: WebGLProgram,
  names: readonly string[],
): UniformMap {
  const out: UniformMap = {}
  for (let i = 0; i < names.length; i++) out[names[i]] = gl.getUniformLocation(prog, names[i])
  return out
}

/** 低端机的静态判定。deviceMemory 只有 Chromium 系有，取不到就当它不是低端机。 */
function isLowEnd(): boolean {
  const nav = navigator as Navigator & { deviceMemory?: number }
  if ((navigator.hardwareConcurrency ?? 8) <= 4) return true
  return (nav.deviceMemory ?? 8) <= 3
}

/* ────────────────────────────── 引擎本体 ────────────────────────────── */

/**
 * 建引擎。任何一步失败都返回 null —— 调用方必须把它当成「不要启用 glx」的信号，
 * 并且**绝对不能**在没有引擎的情况下写 data-glx='on'（那会让卡片变成透明但背后没东西）。
 *
 * @param onFatal 上下文丢失等致命错误时的回调。调用方应当在里面摘掉所有 slab 标记、
 *                把 data-glx 置回 off —— 退回 CSS 玻璃。
 */
export function createEngine(
  canvas: HTMLCanvasElement,
  onFatal: (reason: string) => void,
): GlxEngine | null {
  const ctx = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: false,
    powerPreference: 'low-power',
  })
  if (!ctx) return null
  /*
   * 提一个**非空**的局部常量出来。TS 的 null 收窄不穿过闭包边界，而下面所有
   * helper（drawBg / drawComposite / frame 以及返回对象上的方法）都是闭包，
   * 直接用收窄过的 ctx 会一路报 "possibly null"。
   */
  const gl: WebGL2RenderingContext = ctx

  const bgProg = linkProgram(gl, FULLSCREEN_VERT, BG_FRAG)
  const blitProg = linkProgram(gl, FULLSCREEN_VERT, BLIT_FRAG)
  const slabProg = linkProgram(gl, SLAB_VERT, SLAB_FRAG)
  if (!bgProg || !blitProg || !slabProg) {
    if (bgProg) gl.deleteProgram(bgProg)
    if (blitProg) gl.deleteProgram(blitProg)
    if (slabProg) gl.deleteProgram(slabProg)
    return null
  }

  const bgU = uniformLocations(gl, bgProg, [
    'uBgRes',
    'uT',
    'uAmp',
    'uFiber',
    'uMid',
    'uPaper',
    'uInk',
    'uMoss',
    'uCinnabar',
    'uPhoto',
    'uVeil',
    'uPhotoAspect',
  ])
  const blitU = uniformLocations(gl, blitProg, ['uBg'])
  const slabU = uniformLocations(gl, slabProg, [
    'uBg',
    'uViewport',
    'uScrollY',
    'uRiseOffset',
    'uRiseAlpha',
    'uRefract',
    'uBlurLod',
    'uTint',
    'uDisp',
    'uFresnel',
    'uSpec',
    'uSaturate',
    'uMag',
    'uBevelGain',
  ])

  const fsVao = gl.createVertexArray()
  const slabVao = gl.createVertexArray()
  const cornerBuf = gl.createBuffer()
  const instBuf = gl.createBuffer()
  const bgTex = gl.createTexture()
  const bgFbo = gl.createFramebuffer()
  const photoTex = gl.createTexture()
  if (!fsVao || !slabVao || !cornerBuf || !instBuf || !bgTex || !bgFbo || !photoTex) {
    gl.deleteProgram(bgProg)
    gl.deleteProgram(blitProg)
    gl.deleteProgram(slabProg)
    return null
  }

  /* ── 背景纹理 + FBO ── */
  gl.bindTexture(gl.TEXTURE_2D, bgTex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.bindFramebuffer(gl.FRAMEBUFFER, bgFbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bgTex, 0)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)

  /* ── 自定义背景照片（独立于 bgTex） ──
   *
   * 为什么不直接把照片 texImage2D 进 bgTex：`frame()` 每 params.bgMs 就会用 bgProg
   * 把 bgTex **整个重画一遍**（`bgDirty` 那条路径），`resize()` 还会用
   * `texImage2D(…, null)` 把它重新分配。照片放进去两劫都躲不过。
   *
   * 独立一张纹理的天花板好处是：照片是在 BG_FRAG 里混进去的，从 bgTex 往后的所有
   * 环节 —— mip 链、blit、slab 的 uBlurLod 采样 —— **一行都不用改**，它们看到的
   * 仍是一张不透明的背景。
   */
  gl.bindTexture(gl.TEXTURE_2D, photoTex)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  uploadPhoto(null)

  /**
   * 上传照片（null = 1x1 占位白）并**就地生成 mip 链**。
   *
   * ⚠️ mip 链只在这里生成一次，**绝不能挪进 drawBg()** —— 那是每 80ms 跑一次的路径。
   *    照片 1600px、采样目标 bgTex 只有视口半分辨率（手机约 250px），是 6 倍降采样；
   *    只靠 LINEAR 的话 GPU 每 6 个像素才看 1 个，出来是摩尔纹加噪点，再被
   *    `mix(ph, uPaper, 0.12)` 那层放大成肉眼可见的脏块。有 mip 链，shader 里的
   *    `texture()` 才能按屏幕空间导数选对层（三线性），把降采样交给硬件做对 ——
   *    **这本来就是 bgTex 一直在做的事**，照片没有理由例外。
   */
  function uploadPhoto(img: HTMLImageElement | null) {
    gl.bindTexture(gl.TEXTURE_2D, photoTex)
    /*
     * 显式关掉。UNPACK_FLIP_Y_WEBGL 是**全局**状态，将来任何一处手滑打开它，照片就被
     * 整个翻过来 —— 而 BG_FRAG 那边是按「不翻」写死的（见那段注释）。写在这里
     * 等于给那个约定加一道锁。
     */
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    if (img) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, WHITE_1PX)
    gl.generateMipmap(gl.TEXTURE_2D)
  }

  /* ── slab 的几何 ── */
  const aCorner = gl.getAttribLocation(slabProg, 'aCorner')
  const aRect = gl.getAttribLocation(slabProg, 'aRect')
  const aParam = gl.getAttribLocation(slabProg, 'aParam')

  gl.bindVertexArray(slabVao)
  gl.bindBuffer(gl.ARRAY_BUFFER, cornerBuf)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
  if (aCorner >= 0) {
    gl.enableVertexAttribArray(aCorner)
    gl.vertexAttribPointer(aCorner, 2, gl.FLOAT, false, 0, 0)
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, instBuf)
  gl.bufferData(gl.ARRAY_BUFFER, MAX_CARDS * 6 * 4, gl.DYNAMIC_DRAW)
  if (aRect >= 0) {
    gl.enableVertexAttribArray(aRect)
    gl.vertexAttribPointer(aRect, 4, gl.FLOAT, false, 24, 0)
    gl.vertexAttribDivisor(aRect, 1)
  }
  if (aParam >= 0) {
    gl.enableVertexAttribArray(aParam)
    gl.vertexAttribPointer(aParam, 2, gl.FLOAT, false, 24, 16)
    gl.vertexAttribDivisor(aParam, 1)
  }
  gl.bindVertexArray(null)

  const inst = new Float32Array(MAX_CARDS * 6)

  /* ── 状态 ── */
  const lowEnd = isLowEnd()
  let params = TIER_PARAMS.vivid
  let disposed = false
  let wantRunning = true
  let running = false
  let raf = 0
  let tAcc = 0
  let lastTime = 0
  let lastBg = -1e9
  let bgDirty = true
  let cardCount = 0
  /** 上浮位移 / 不透明度，由 setRise 从 DOM 实测值喂进来（见 GlxEngine.setRise） */
  let riseOff = 0
  let riseAlpha = 1
  let cssW = 1
  let cssH = 1
  let bgW = 1
  let bgH = 1
  let lastDpr = 0

  /* ── 自定义背景的状态 ── */
  /** 当前照片。同一张图重复喂进来时用它去重（store 的订阅会推得很勤）。 */
  let photoImg: HTMLImageElement | null = null
  /** 照片原图宽高比，交给 BG_FRAG 在 shader 里做 cover 裁切 */
  let photoAspect = 1
  /** 照片浓度（用户滑块）。0 = 纯宣纸 */
  let photoVeil = 0
  /** 照片模式额外抬的底膜，加在档位基准 `params.tint` 上 */
  let extraTint = 0
  /** 当前调色板。预设换色走的就是它 */
  let palette: BgPalette = DEFAULT_PALETTE

  function drawBg() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, bgFbo)
    gl.viewport(0, 0, bgW, bgH)
    gl.disable(gl.BLEND)
    gl.useProgram(bgProg)

    /* 照片走 1 号纹理单元（0 号留给 bgTex，Pass B 那边在用） */
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, photoTex)
    gl.uniform1i(bgU.uPhoto, 1)
    gl.uniform1f(bgU.uVeil, photoVeil)
    gl.uniform1f(bgU.uPhotoAspect, photoAspect)

    gl.uniform2f(bgU.uBgRes, bgW, bgH)
    gl.uniform1f(bgU.uT, tAcc)
    /*
     * 照片占权重时把宣纸的花纹按比例收掉 —— 让程序化宣纸退成「肌理」而不是跟照片
     * 抢戏。系数取 (1 - veil) 而不是拍一个常数：veil=0 时严格等于现状（探针量的
     * 就是这一档），veil 越大宣纸让位越多，两头都说得通。
     */
    const dim = 1 - photoVeil
    gl.uniform1f(bgU.uAmp, params.amp * dim)
    gl.uniform1f(bgU.uFiber, params.fiber * dim)
    gl.uniform1f(bgU.uMid, params.mid * dim)
    gl.uniform3fv(bgU.uPaper, palette.paper)
    gl.uniform3fv(bgU.uInk, INK_RGB)
    gl.uniform3fv(bgU.uMoss, palette.moss)
    gl.uniform3fv(bgU.uCinnabar, palette.cinnabar)
    gl.bindVertexArray(fsVao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    /*
     * ⚠️ 必须把活动单元拨回 0。generateMipmap 认的是**当前活动单元上绑的那张纹理**；
     *    停在 1 号的话它会给 photoTex 反复重新生成 mip，而 bgTex 的 mip 链再也没人维护
     *    —— 表现是玻璃边缘一天比一天糊，且只在开了自定义背景之后才出现。
     */
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, bgTex)
    gl.generateMipmap(gl.TEXTURE_2D)
  }

  function drawComposite() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvas.width, canvas.height)

    /* Pass B 前半：背景铺满全屏 */
    gl.disable(gl.BLEND)
    gl.useProgram(blitProg)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, bgTex)
    gl.uniform1i(blitU.uBg, 0)
    gl.bindVertexArray(fsVao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    /*
     * Pass B 后半：一次 instanced draw 画完所有 slab。
     *
     * ⚠️ 这里原先还带一个 `slabsVisible` 开关（滚动期间把玻璃让给 CSS）。那条路
     *    已经拆掉了，slab 现在**全程入画** —— 原因见 GlassCanvas 里那段说明。
     */
    if (cardCount > 0) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
      gl.useProgram(slabProg)
      gl.bindTexture(gl.TEXTURE_2D, bgTex)
      gl.uniform1i(slabU.uBg, 0)
      gl.uniform2f(slabU.uViewport, cssW, cssH)
      gl.uniform1f(slabU.uScrollY, window.scrollY)
      /*
       * ⚠️ 采集时已经把这个位移从卡片矩形里减掉了（见 geometry.ts 的 readRise），
       *    所以这里要把**当前**的位移原样加回去 —— 不是加「差值」。加差值的话，
       *    采集发生在动画中途时（offset 已经走过一段）就会漏掉开头那一段。
       */
      gl.uniform1f(slabU.uRiseOffset, riseOff)
      gl.uniform1f(slabU.uRiseAlpha, riseAlpha)
      gl.uniform1f(slabU.uRefract, params.refract)
      gl.uniform1f(slabU.uBlurLod, params.blurLod)
      /* 照片模式的保底底膜加在档位基准上，再封顶 —— 见 SLAB_TINT_MAX 的说明 */
      gl.uniform1f(slabU.uTint, Math.min(SLAB_TINT_MAX, params.tint + extraTint))
      gl.uniform1f(slabU.uDisp, params.disp)
      gl.uniform1f(slabU.uFresnel, params.fresnel)
      gl.uniform1f(slabU.uSpec, params.spec)
      gl.uniform1f(slabU.uSaturate, params.saturate)
      gl.uniform1f(slabU.uMag, params.mag)
      gl.uniform1f(slabU.uBevelGain, 0.9)
      gl.bindVertexArray(slabVao)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, cardCount)
    }
    gl.bindVertexArray(null)
  }

  function frame(now: number) {
    if (disposed || !running) return
    raf = requestAnimationFrame(frame)

    const dt = lastTime ? (now - lastTime) * 0.001 : 0
    lastTime = now
    if (dt > 0) tAcc += dt * params.speed

    if (bgDirty || now - lastBg >= params.bgMs) {
      drawBg()
      lastBg = now
      bgDirty = false
    }

    drawComposite()
  }

  function startLoop() {
    running = true
    lastTime = 0
    lastBg = -1e9
    bgDirty = true
    raf = requestAnimationFrame(frame)
  }

  function stopLoop() {
    running = false
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  /** 只有当「外部想要」且「页面可见」时才真的跑 */
  function sync() {
    if (disposed) return
    const should = wantRunning && !document.hidden
    if (should && !running) startLoop()
    else if (!should && running) stopLoop()
  }

  /* ── 页面可见性 ── */
  function onVisibility() {
    sync()
  }
  function onPageHide() {
    stopLoop()
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', onPageHide)

  /* ── 上下文丢失 ── */
  function onContextLost(ev: Event) {
    // 必须 preventDefault，否则浏览器不会尝试恢复 —— 虽然我们不打算恢复，
    // 但保留这条能避免控制台刷一堆噪音错误
    ev.preventDefault()
    stopLoop()
    onFatal('webglcontextlost')
  }
  canvas.addEventListener('webglcontextlost', onContextLost)

  return {
    setTier(tier: GlxTier) {
      if (disposed || params === TIER_PARAMS[tier]) return
      params = TIER_PARAMS[tier]
      bgDirty = true
    },

    setCards(cards: readonly GlxCard[]) {
      if (disposed) return
      const n = Math.min(cards.length, MAX_CARDS)
      for (let i = 0; i < n; i++) {
        const c = cards[i]
        const o = i * 6
        inst[o] = c.x
        inst[o + 1] = c.y
        inst[o + 2] = c.w
        inst[o + 3] = c.h
        inst[o + 4] = c.radius
        inst[o + 5] = c.seed
      }
      cardCount = n
      if (n > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, instBuf)
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, inst, 0, n * 6)
      }
    },

    setRise(offset: number, alpha: number) {
      if (disposed) return
      riseOff = offset
      riseAlpha = alpha
    },

    setBackdrop(img, veil, extra) {
      if (disposed) return
      /*
       * 同一张图重复喂进来就跳过上传。store 的订阅推得很勤（浓度滑块的每一次
       * input 事件都会走到这儿），而 texImage2D + generateMipmap 是一张 10MB 级的
       * 纹理上传 —— 每拖一下重传一次，滑块会卡成幻灯片。
       * 判等用**引用**：调用方缓存着同一个 HTMLImageElement（见 GlassCanvas 的
       * pushBackdrop），所以引用相等就是同一张图。
       */
      if (img !== photoImg) {
        photoImg = img
        uploadPhoto(img)
      }
      photoAspect = img && img.width > 0 && img.height > 0 ? img.width / img.height : 1
      photoVeil = veil
      extraTint = extra
      bgDirty = true
    },

    setPalette(p) {
      if (disposed) return
      palette = p ?? DEFAULT_PALETTE
      bgDirty = true
    },

    markBgDirty() {
      bgDirty = true
    },

    resize(w: number, h: number, dpr: number) {
      if (disposed) return
      const nextW = Math.max(1, Math.round(w))
      const nextH = Math.max(1, Math.round(h))

      // 桌面给到 2.0，移动端封顶 1.75，低端机狠狠压到 1.25
      const dprCap = lowEnd ? 1.25 : nextW >= 1200 ? 2 : 1.75
      const dprEff = Math.min(dpr || 1, dprCap)

      /*
       * ⚠️ DPR 也要参与判重。CSS 尺寸没变但 DPR 变了是常事 —— 把窗口拖到另一块
       * 不同缩放的显示器上、或者浏览器改缩放，只会换 devicePixelRatio。
       * 只比 cssW/cssH 的话这里会直接 return，canvas 的 backing size 永远停在旧值，
       * 画面糊成一片。（lastDpr 初值 0 保证了第一次一定会往下走。）
       */
      if (nextW === cssW && nextH === cssH && dprEff === lastDpr) return
      cssW = nextW
      cssH = nextH
      lastDpr = dprEff

      const bw = Math.max(1, Math.round(cssW * dprEff))
      const bh = Math.max(1, Math.round(cssH * dprEff))
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw
        canvas.height = bh
      }

      // 背景只有一半分辨率：它本来就全是低频信号，省下的填充率是实打实的
      const scale = lowEnd ? 0.4 : 0.5
      const nw = Math.max(1, Math.round(bw * scale))
      const nh = Math.max(1, Math.round(bh * scale))
      if (nw !== bgW || nh !== bgH) {
        bgW = nw
        bgH = nh
        gl.bindTexture(gl.TEXTURE_2D, bgTex)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, bgW, bgH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
        bgDirty = true
      }
    },

    pause() {
      wantRunning = false
      sync()
    },

    resume() {
      wantRunning = true
      sync()
    },

    dispose() {
      if (disposed) return
      disposed = true
      stopLoop()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      canvas.removeEventListener('webglcontextlost', onContextLost)
      gl.deleteProgram(bgProg)
      gl.deleteProgram(blitProg)
      gl.deleteProgram(slabProg)
      gl.deleteBuffer(cornerBuf)
      gl.deleteBuffer(instBuf)
      gl.deleteTexture(bgTex)
      gl.deleteTexture(photoTex)
      gl.deleteFramebuffer(bgFbo)
      gl.deleteVertexArray(fsVao)
      gl.deleteVertexArray(slabVao)
      // 上下文槽位有限（通常 16 个），用完主动还回去
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}
