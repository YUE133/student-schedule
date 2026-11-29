/**
 * glx（WebGL 液态玻璃）的全部 GLSL 源码。
 *
 * 五段程序、两个 program：
 *   BG   = FULLSCREEN_VERT + BG_FRAG     —— Pass A，把宣纸水墨背景画进 bgTex
 *   BLIT = FULLSCREEN_VERT + BLIT_FRAG   —— Pass B 前半，把 bgTex 铺满全屏
 *   SLAB = SLAB_VERT + SLAB_FRAG         —— Pass B 后半，一次 instanced 画完所有卡片玻璃
 *
 * ⚠️ `#version 300 es` **必须是源码的第一个字符**。所以这里每段模板字符串都是
 *    反引号后直接跟 `#version`，一行都不能往上加缩进或空行 —— 多一个空格都会
 *    让驱动报 "syntax error"，而且报错信息里不会告诉你是因为这个。
 *
 * ⚠️ 片元着色器一律 `precision highp float`（有 #ifdef 守卫）。
 *    不能用 mediump：half float 只有约 3 位十进制有效精度，而 slab 里要算的
 *    gl_FragCoord 量级是 2000，mediump 下相邻像素都分不开，卡片边缘会抖成锯齿。
 *    （移动 GPU 从 2015 年起片元就是原生 32 位浮点，highp 没有性能代价。）
 *
 * ⚠️ 循环一律**固定上界**、不用 while / break、不在循环里做变体索引的 texture 取样
 *    —— 微信 X5 的 GLSL 编译器在动态循环上会翻车。
 */

/**
 * 覆盖整个 NDC 的**单个三角形**（不是两个三角形拼的 quad）。
 * 三个顶点由 gl_VertexID 现算，不需要任何顶点缓冲。
 *
 * `vUv` 输出的是**屏幕坐标**（左上角 (0,0)、右下角 (1,1)），不是 GL 的 NDC 朝向 ——
 * 这样片元里可以直接拿它当"从屏幕左上角数"的纹理坐标用，和 slab 那边的 vPx 同一套语义。
 */
export const FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = vec2(p.x, 1.0 - p.y);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`

/** Pass B 前半：把半分辨率的 bgTex 铺满全屏。 */
export const BLIT_FRAG = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D uBg;
in vec2 vUv;
out vec4 fragColor;

void main() {
  /*
   * 取 LOD 0 而不是 1。bgTex 本身就是半分辨率，上采样到全屏时硬件双线性已经
   * 软化过一道了；再降一级 mip 会把宣纸纤维那层高频纹理一并抹掉，而那一层正是
   * 「透过玻璃能看出背景被放大弯折」的视觉依据。玻璃内部的模糊交给 slab 那边的
   * uBlurLod，背景本身要保持能看清。
   */
  fragColor = vec4(textureLod(uBg, vUv, 0.0).rgb, 1.0);
}
`

/**
 * Pass A：宣纸水墨背景。三层叠加 ——
 *   ① 大尺度 fbm 晕染（一眼看得出在缓慢流动，约 100 秒移动一个屏高）
 *   ② 高频低对比的宣纸纤维（**关键**：没有它，玻璃的放大/折射看不出来）
 *   ③ 两个大色斑（沿用原来 body 上那两个 radial-gradient 的身份，缓慢漂移）
 *
 * 全程在现有调色板内（paper / ink / moss / cinnabar），对比度总摆幅压在 8% 以内，
 * 守住「克制、清正，避免高饱和色块与花哨动效」这条设计基调。
 *
 * 坐标 P 的单位是**屏幕高度**、原点在左上、y 向下：
 *   P.y ∈ [0,1]，P.x ∈ [0, 屏宽/屏高]。
 * 于是噪声的特征尺度与分辨率、与屏幕宽高比都无关。
 *
 * ⚠️ 这里用的是 gl_FragCoord 而不是 vUv，所以 P.y 和纹理的 v 轴数值上相等但方向相反；
 *    这一层「翻转」被渲染和采样两处抵消掉了，最终显示正确（详见 engine 里 resize 的注释）。
 */
export const BG_FRAG = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2 uBgRes;      // bgTex 的像素尺寸（半分辨率）
uniform float uT;         // 累加时间（秒），由 JS 侧按档位速度倍率累加
uniform float uAmp;       // 水墨强度（写实 1.0 / 自然 0.45）
uniform float uFiber;     // 纤维强度（写实 1.0 / 自然 0.55）
uniform float uMid;       // 中频墨韵强度（写实 1.0 / 自然 0.5）
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uMoss;
uniform vec3 uCinnabar;
/* 自定义背景（照片）。没有照片时绑一张 1x1 白纹理、uVeil 为 0。 */
uniform sampler2D uPhoto;
uniform float uVeil;         // 照片可见度 0..1（用户那个「背景浓度」）
uniform float uPhotoAspect;  // 照片原图 宽/高

out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

/* 值噪声（value noise）。比起 simplex 更便宜，且行为在各个驱动上高度一致。 */
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

/* 固定 4 次的分形叠加。每次先放大 2.03 再转一个角度，避免各倍频的格子对齐。 */
float fbm4(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = mat2(0.8, 0.6, -0.6, 0.8) * (p * 2.03);
    a *= 0.5;
  }
  return s;
}

float bloomAt(vec2 p, vec2 c, float r) {
  return 1.0 - smoothstep(0.0, r, length(p - c));
}

void main() {
  float aspect = uBgRes.x / uBgRes.y;
  vec2 P = gl_FragCoord.xy / uBgRes.y;

  /* ① 水墨晕染：把 fbm 自身当作位移场去扭 fbm，出来的是「墨在水里散开」而不是「云」。 */
  vec2 warp = 0.42 * vec2(
    fbm4(P * 0.62 + uT * 0.006),
    fbm4(P * 0.62 + 9.13 - uT * 0.005)
  );
  float wash = fbm4(P * 1.05 + warp);

  /* ② 宣纸纤维：两个方向的噪声叠起来。x 方向频率高于 y，于是纹理被拉成横向长纤维。 */
  vec2 Q = mat2(0.985, -0.174, 0.174, 0.985) * P;
  float fibA = vnoise(vec2(Q.x * 88.0, Q.y * 6.5) + vec2(uT * 0.020, 0.0));
  float fibB = vnoise(vec2(Q.x * 176.0, Q.y * 19.0) + vec2(uT * 0.030, 3.7));
  float fiber = (fibA - 0.5) + 0.42 * (fibB - 0.5);

  vec3 col = uPaper;
  col = mix(col, uMoss, uAmp * 0.055 * smoothstep(0.36, 0.86, wash));
  col = mix(col, uInk, uAmp * 0.030 * smoothstep(0.63, 0.95, wash));

  /*
   * ④ 中频墨韵（特征尺度 ~110px / ~210px）。形态上是宣纸上晕开的水痕 ——
   *    两层 fbm 反向漂移，差值分出水侧（提亮）和墨侧（压暗）。
   *
   * ⚠️ 它**不是**为「让折射看得见」加的，别指望。下面这三条是量出来的，改动这层
   *    之前先读一遍（复现脚本：~/.claude/glx-preview/refract_probe.mjs）：
   *
   *    ① slab 倒角带里「有折射 vs 无折射」的峰值亮度差只有 6.2 色阶（约 2.4%），
   *       刚好压在可辨门槛上 —— 表现出来是「边缘略亮」，不是「背景被弯折」。
   *       人眼靠「同一个特征被搬动了」认折射，而低对比平滑噪声没有可识别特征。
   *    ② **加折射强度有硬天花板**：uRefract 2->60（偏移 18px->548px）只把峰值从
   *       6.20 抬到 6.68 色阶。偏移一旦超过背景的相关长度，差值就饱和成「两块
   *       互不相关的背景之差」。所以「折射再推猛一点」是一条死路。
   *    ③ **色散在这个背景上恒等于零**（0.02 色阶）：纸是中性灰，R/G/B 三通道的
   *       局域梯度几乎相同，把 RGB 分开采样得到的是同一个数。色散要成立，背景
   *       必须有**色相**梯度，光有亮度梯度没用。
   *
   *    唯一有效的杠杆是把中频+纤维的幅度翻倍（峰值 6.2->12.4 色阶），但那样全屏
   *    对比摆幅从 8.4% 涨到 14.9%、最暗处比纸色低 13%，背景会变成明显的斜纹卡纸
   *    （实测截图见 ~/.claude/glx-preview/shots/t1-top-vivid.png 与 -sx1 的对照）。
   *    所以这一层就停在「背景别是一整块纯色」这个作用上，够了。
   */
  float midA = fbm4(P * 7.5 + warp * 1.4 + vec2(0.0, uT * 0.011));
  float midB = fbm4(P * 4.0 - warp * 0.7 + vec2(uT * 0.008, 0.0));
  float mid = (midA - 0.5) + 0.65 * (midB - 0.5);
  col = mix(col, uInk, max(-mid, 0.0) * uMid * 0.062);
  col = mix(col, vec3(1.0), max(mid, 0.0) * uMid * 0.042);

  /* 纤维只做很轻的压暗 / 提亮，且提亮侧不冲过纯白 —— 否则宣纸就变成塑料纸。 */
  col = mix(col, uInk, max(-fiber, 0.0) * uFiber * 0.085);
  col = mix(col, vec3(1.0), max(fiber, 0.0) * uFiber * 0.030);

  /* ③ 两个色斑，各自按不同周期缓慢漂移（位置用 P 坐标，所以要乘 aspect）。 */
  vec2 drift = 0.022 * vec2(sin(uT * 0.017), cos(uT * 0.013));
  col = mix(col, uMoss, uAmp * 0.045 * bloomAt(P, vec2(0.18 * aspect, 0.12) + drift, 0.56));
  col = mix(col, uCinnabar, uAmp * 0.030 * bloomAt(P, vec2(0.84 * aspect, 0.78) + drift, 0.62));

  /*
   * ⑤ 自定义背景（照片）。没有照片时 uVeil=0，混上去等于没混。
   *
   * **无条件采样，不要包进「if (uVeil > 0.0)」**：texture() 的隐式 LOD 靠屏幕空间
   * 导数，而导数在非一致控制流里是未定义的 —— 包进条件里，某些驱动会算错 mip
   * （表现为照片忽糊忽清或采到黑）。没照片时 uPhoto 绑的是 1x1 白纹理，代价是零。
   *
   * cover 裁切在 shader 里算，JS 侧只传一个宽高比 —— 这样它和 CSS 那层的
   * 「background-size: cover」必然是同一个裁切，切换 glx 时不会错位。
   * P 空间是 [0,aspect] x [0,1]（原点**左上**、y 向下，见文件顶部那段说明），
   * 照片按 Ap 等比放大到刚好盖住它，多出来的居中裁掉。
   *
   * ⚠️ **这里不要翻 y。** uv.y=0 对照片纹理来说就是图片**顶部**（texImage2D 传
   *    HTMLImageElement 时 UNPACK_FLIP_Y_WEBGL 默认 false，纹理 row 0 = 图片第一行），
   *    而 P.y=0 也是屏幕顶部 —— 两者同向。写「1.0 - 」反而会把照片整个倒过来。
   *    （P.y 之所以是「上小下大」，是因为 Pass B 的 blit 已经把轴翻回来了，
   *      见 FULLSCREEN_VERT 的 vUv 和 BG_FRAG 顶部那段注释。）
   */
  float pAspect = uPhotoAspect;
  float pH = max(1.0, aspect / pAspect);
  float pW = pH * pAspect;
  vec2 pOff = vec2((aspect - pW) * 0.5, (1.0 - pH) * 0.5);
  vec3 photo = texture(uPhoto, (P - pOff) / vec2(pW, pH)).rgb;
  /* 往纸色拉 12%：照片不显得是「贴」上去的，预设换色时它也跟着走。 */
  col = mix(col, mix(photo, uPaper, 0.12), uVeil);

  /*
   * 整体亮度补偿。
   *
   * 上面三条里，纤维那层是**故意不对称**的（压暗 0.085 : 提亮 0.030）—— 提亮侧要是
   * 给足了，纸就变成塑料纸。代价是整屏被拉暗约 2.2%（实测 mean 0.938 vs 纸色 0.9608）。
   * 不补的话 GLX 一开全站底色比关掉时灰一层，和导航层那层纸色玻璃直接对不上。
   *
   * 用加法而不是乘法：加法不改变纤维的相对对比度（摆幅仍是 6.2%），乘法则会把
   * 已经偏亮的地方顶得更亮。uAmp 是「这一档画多少背景」，拿它当补偿量刚好同比例。
   */
  /* 按 (1-uVeil) 缩减：这条补的是宣纸纤维不对称造成的暗，照片占权重时它该让位。 */
  col += vec3(0.022 * uAmp * (1.0 - uVeil));
  col = min(col, vec3(1.0));

  fragColor = vec4(col, 1.0);
}
`

/**
 * 卡片玻璃 slab 的顶点着色器。
 *
 * 一个静态的 unit quad（四个角 (0,0)(1,0)(0,1)(1,1)，TRIANGLE_STRIP）被实例化
 * cardCount 次，每个实例的矩形（**页面坐标**，不是视口坐标）从实例缓冲里取。
 *
 * **全案最关键的一处设计**：卡片矩形存的是页面坐标，滚动量以 uniform 传进来。
 * 于是滚动时只需要改一个 uniform，**一次 getBoundingClientRect 都不用调**
 * （那是强制同步布局，滚动里每帧调一次长列表直接卡死）。
 */
export const SLAB_VERT = `#version 300 es
precision highp float;

in vec2 aCorner;
in vec4 aRect;    // x, y, w, h —— 页面坐标（CSS px）
in vec2 aParam;   // x = 圆角半径, y = seed（给高光做一点点个体差异）

uniform vec2 uViewport;    // 视口尺寸（CSS px）
uniform float uScrollY;
uniform float uRiseOffset; // 页面切换上浮动画的补偿量，见 engine 里的说明
uniform float uRiseAlpha;

out vec2 vLocal;
out vec2 vPx;
out vec4 vRect;
out float vSeed;
out float vRadius;
out float vAlpha;

void main() {
  vLocal = aCorner;
  vSeed = aParam.y;
  vRadius = aParam.x;   /* 采集器从 computed style 量的圆角，不写死 12 —— 不是每张卡都用 rounded-card */
  vRect = aRect;
  vAlpha = uRiseAlpha;

  vec2 topLeft = vec2(aRect.x, aRect.y - uScrollY + uRiseOffset);
  vec2 px = topLeft + aCorner * aRect.zw;
  vPx = px;

  vec2 ndc = (px / uViewport) * 2.0 - 1.0;
  /* y 取反：CSS 的 y 向下，NDC 的 y 向上。 */
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}
`

/**
 * 卡片玻璃 slab 的片元着色器 —— 折射 / 色散 / 菲涅尔全在这里。
 *
 * 光学模型（自外向内分四步）：
 *   1. 圆角矩形 SDF 求出「离棱有多近」，顺带当抗锯齿的 mask
 *   2. 由 SDF 推一个**解析**法线 —— 不用 dFdx/dFdy，因为圆角处 SDF 的梯度不连续，
 *      屏幕空间导数会在弧线上拉出菱形接缝
 *   3. 法线决定折射偏移量，采样 bgTex 得到「被弯折过的背景」
 *   4. 边缘按菲涅尔补上高光
 *
 * 折射强度乘了一个厚度剖面 H，而 H 在玻璃中央恒等于 1、法线恒为 (0,0,1) ——
 * 也就是说**平坦区完全不折射**，弯折只发生在棱附近的一条带里。
 * 这不只是省性能：真实透镜本来就是这样，而且这保证了正文区域不被扭曲。
 */
export const SLAB_FRAG = `#version 300 es
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D uBg;
uniform vec2 uViewport;
uniform float uRefract;    // 折射强度（写实 1.0 / 自然 0.55）
uniform float uBlurLod;    // 采样 bgTex 的 mip 层，等价于廉价模糊（写实 2.0 / 自然 2.6）
uniform float uTint;       // 白色底膜的不透明度（写实 0.36 / 自然 0.50）
uniform float uDisp;       // 色散：RGB 三通道折射量的相对差（写实 0.06 / 自然 0.025）
uniform float uFresnel;    // 菲涅尔边缘光强度
uniform float uSpec;       // 镜面高光强度
uniform float uSaturate;   // 背景饱和度（与 --glass-saturate 同值，让卡片和导航层观感一致）
uniform float uMag;        // 内部放大倍率
uniform float uBevelGain;  // 倒角"陡峭度"，越大边缘弯折越剧烈

in vec2 vLocal;
in vec2 vPx;
in vec4 vRect;
in float vSeed;
in float vRadius;
in float vAlpha;
out vec4 fragColor;

float sdRoundRect(vec2 p, vec2 halfSize, float r) {
  vec2 q = abs(p) - (halfSize - r);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

/* 保亮度的饱和度调整，和 CSS filter: saturate() 的观感对齐 */
vec3 saturate3(vec3 c, float s) {
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  return mix(vec3(dot(c, W)), c, s);
}

void main() {
  vec2 pHalf = vRect.zw * 0.5;
  vec2 p = (vLocal - 0.5) * vRect.zw;

  /* 1. SDF + 抗锯齿。圆角半径由 JS 侧量好传来（已被夹在短边的一半以内）。 */
  float sd = sdRoundRect(p, pHalf, vRadius);
  float mask = 1.0 - smoothstep(-0.75, 0.75, sd);
  if (mask < 0.002) discard;

  /* 2. 厚度剖面：u = 0 在棱上、1 在深入玻璃 B 像素之后。 */
  float B = clamp(min(pHalf.x, pHalf.y) * 0.42, 10.0, 26.0);
  float u = clamp(-sd / B, 0.0, 1.0);
  float H = sqrt(max(0.0, 1.0 - (1.0 - u) * (1.0 - u)));

  /*
   * 解析法线 + 外指方向。
   *
   * bdOut 是从中心指向最近边缘的**单位**向量（对矩形取 |p|/half 再归一化，
   * 矩形内处处有定义，不像 SDF 梯度那样在圆角上跳变）。
   * dHdu 只在 u<1 时非零，于是玻璃中心 dHdp 恒为 0、法线恒为竖直 —— 平坦区零折射。
   *
   * ⚠️ g2 的判断不能省：p=(0,0) 时 normalize 会产出 NaN，而 0*NaN 还是 NaN，
   *    会把整张卡的中心污染成黑块。
   */
  vec2 bdOut = vec2(0.0);
  vec2 dHdp = vec2(0.0);
  if (u < 0.999) {
    float dHdu = (1.0 - u) / max(H, 1e-3);
    vec2 g = p / max(pHalf, vec2(1e-3));
    float g2 = dot(g, g);
    if (g2 > 1e-8) {
      bdOut = g * inversesqrt(g2);
      dHdp = -(dHdu / B) * bdOut;
    }
  }
  vec3 N = normalize(vec3(-dHdp * uBevelGain, 1.0));

  /*
   * 3. 视角 + 折射偏移。
   *
   * ⚠️ 偏移**必须在 CSS px 空间里算完，最后才除以 uViewport**。理由有两条：
   *    ① 视口不是正方形，uv 空间里同样的偏移，横向和纵向的物理位移不一样，
   *       卡片边缘的弯折会变成一个椭圆；
   *    ② 直接拿"归一化法线 × 常数"当 uv 偏移，量级会失控 —— 最深处的倒角法线
   *       几乎躺平（N.xy 趋近 1，实测 |N.xy| 最大 0.9996），乘出来是 0.4 个视口宽，
   *       采样直接跑到屏幕外被 CLAMP_TO_EDGE 拉成一道脏边。
   *
   * 偏移量不用 N.xy，而是用 bdOut × (1-u)^2.2。这不是偷懒：圆截面的 H 只在
   * u→0 时陡（dH/du = (1-u)/H，u=0 处分母为 0），拿它当折射强度的话整条弯折带
   * 只有最外 1~2px 宽，实测平均偏移 0.47px —— 等于什么都没做。改成一个在整条
   * 倒角带内平滑衰减的剖面，弯折带才铺满 B（10~26px），边缘那圈"挤压"才看得出来。
   *
   * 用减法：凸起的玻璃边缘把光线折向中轴，从边缘"看到"的是更靠内的背景（放大）。
   */
  vec3 V = normalize(vec3((vLocal - 0.5) * 0.6, 1.0));

  float edge = 1.0 - u;
  vec2 refrPx = bdOut * uRefract * (B * 0.5) * pow(edge, 2.2);
  refrPx += (vLocal - 0.5) * vRect.zw * (-0.006) * uMag;   // 极轻微的内部放大，负数 = 轻微缩小

  /* 色散：R 和 B 的折射量各偏一点，G 保持中位。 */
  vec2 uvBase = vPx / uViewport;
  vec2 uvStep = refrPx / uViewport;
  vec3 cR = textureLod(uBg, uvBase - uvStep * (1.0 + uDisp), uBlurLod).rgb;
  vec3 cG = textureLod(uBg, uvBase - uvStep, uBlurLod).rgb;
  vec3 cB = textureLod(uBg, uvBase - uvStep * (1.0 - uDisp), uBlurLod).rgb;
  vec3 behind = saturate3(vec3(cR.r, cG.g, cB.b), uSaturate);

  /* 4. 底膜 + 菲涅尔 + 镜面。 */
  vec3 glass = mix(behind, vec3(1.0), uTint);
  float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
  glass += fres * uFresnel * vec3(0.92, 0.96, 0.94);
  /* 上缘朝光（光源在左上方），下缘背光 —— 玻璃棱的受光感全靠这一项。 */
  float up = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  glass += fres * pow(up, 2.0) * uSpec;
  /* 左上角的一小段镜面拉丝，每张卡带一点点 seed 差异，免得全站像复制粘贴。 */
  glass += (0.10 * uSpec) * pow(max(N.x * 0.6 + N.y * 0.8, 0.0), 6.0) * (0.6 + 0.4 * vSeed);

  fragColor = vec4(glass, mask * vAlpha);
}
`
