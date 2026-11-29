/**
 * 牡丹江大学学院 / 专业目录（静态参考数据）。
 *
 * ⚠️ 这是**普通常量，不是数据库表**。学院和专业是全校统一的固定名单，后台不需要
 *    增删改；做成表只会多两份 seed、外键和重命名漂移。静态放在这里的好处：
 *    · 迁移面最小 —— 数据库只加 classes.major / users.major 两列；
 *    · 前端也打包同一份目录（app/src/data/catalog.ts），断网、仅本机模式
 *      照样能选学院和专业。
 *
 * ⚠️ **改这里必须同步改 app/src/data/catalog.ts**（两边内容逐字一致）。
 *    两份文件头部都写了这句话；数据量只有 10 个学院 / 41 个专业，
 *    比跨目录 import 或构建期生成更省事。
 *
 * 数据来源：牡丹江大学 2024 年招生专业一览表（9 个招生学院、41 个专业），
 * 外加继续教育学院（成人教育，不再列招生专业）。学院顺序按校方常用顺序排，
 * 后台筛选条和学生下拉都按这个顺序显示。
 */

const COLLEGES = [
  {
    name: '信息与电气工程学院',
    majors: ['光伏工程技术', '计算机应用技术', '计算机网络技术', '大数据技术', '电子竞技运动与管理'],
  },
  {
    name: '经贸与管理学院',
    majors: ['现代物流管理', '市场营销', '电子商务', '旅游管理', '社区管理与服务'],
  },
  {
    name: '动画学院',
    majors: ['动漫制作技术', '影视动画', '游戏艺术设计', '影视多媒体技术', '虚拟现实技术应用'],
  },
  {
    name: '传媒与艺术学院',
    majors: ['广告艺术设计', '建筑室内设计', '中文', '音乐教育', '美术教育', '舞蹈表演'],
  },
  {
    name: '财会与金融学院',
    majors: ['大数据与会计', '大数据与审计', '金融服务与管理'],
  },
  {
    name: '智能制造学院',
    majors: [
      '汽车制造与试验技术',
      '机电一体化技术',
      '数控技术',
      '工业机器人技术',
      '无人机应用技术',
      '智能医疗装备技术',
    ],
  },
  {
    name: '建筑工程学院',
    majors: ['建筑工程技术', '工程造价', '道路与桥梁工程技术'],
  },
  {
    name: '外语学院',
    majors: ['应用英语', '应用俄语'],
  },
  {
    name: '医护学院',
    majors: ['生物制药技术', '药品经营与管理', '食品检验检测技术', '护理', '助产', '康复治疗技术'],
  },
  {
    // 继续教育学院只有成人教育，没有普通招生专业；建班时专业可以留空
    name: '继续教育学院',
    majors: [],
  },
]

const COLLEGE_NAMES = COLLEGES.map((c) => c.name)

/** 某个学院下的专业。学院不存在时返回空数组 */
function majorsOf(college) {
  const c = COLLEGES.find((x) => x.name === college)
  return c ? c.majors : []
}

/** 学院名是否在目录里 */
function isKnownCollege(college) {
  return COLLEGES.some((c) => c.name === college)
}

/**
 * 专业是否属于这个学院。
 *
 * ⚠️ 只用来校验**新提交的值**。历史数据里可能有目录之外的学院/专业
 *    （学校改名、老师手工填过），读取时一律原样保留，不能因为「查不到」就清掉。
 */
function isKnownMajor(college, major) {
  if (!major) return true
  return majorsOf(college).includes(major)
}

module.exports = { COLLEGES, COLLEGE_NAMES, majorsOf, isKnownCollege, isKnownMajor }
