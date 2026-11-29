/**
 * 安卓客户端的发布信息 —— 「我的」页那个下载入口要用。
 *
 * ⚠️ 应用名在这里是**字面量**，不是 `BRAND.name`。因为 BRAND 是**构建时**由
 *    VITE_BRAND 选定的：网页版跑起来时它永远是「清风润校园」，从它那里根本拿不到
 *    安卓那个名字。两个牌子共用一套代码，这是必然结果，不是漏写。
 *
 * ⚠️ version / size 是手写的，改版本时要和 android/app/build.gradle 的
 *    versionName 对齐。构建时 scripts/发布APK.mjs 会把实际体积和 SHA-256 打出来，
 *    对一眼就行。没做成运行时读取 —— 为一行版本号引一次网络请求（还得处理失败
 *    分支）不划算。
 */
export const ANDROID_APP = {
  /** 安装后桌面上的名字，也是下载保存时的文件名 */
  name: '万维学生课程表',
  version: '2.10',
  size: '11.9 MB',
  /** 装这个包至少需要 Android 几（1.8 起从 12 降到 10，见 android/variables.gradle） */
  minAndroid: 10,
  /**
   * 相对 BASE_URL 拼接，和 utils/timetable/ocr.ts、pages/ImportPage.tsx 处理静态
   * 资源的写法一致 —— 站点挂在域名根目录还是将来的子路径都解析得对。
   * 服务端那个文件的真名是固定的 ASCII（见 scripts/发布APK.mjs 的注释）。
   */
  url: `${import.meta.env.BASE_URL}download/wanwei-student-schedule.apk`,
} as const

/**
 * 随下载页一起发布的两份 App 使用说明。
 *
 * 和 APK 同一个套路：**服务端上的文件名是纯 ASCII**（见 scripts/发布APK.mjs），
 * 中文名由前端 `<a download>` 属性提供 —— 中文不进 URL，绕开百分号编码那一堆坑。
 *
 * ⚠️ 这两个文件不是手放进 dist/ 的，是构建时由 scripts/发布APK.mjs 从项目根目录
 *    拷进来的（源文件由 生成App使用说明.py / 生成App使用说明-精简版.py 产出）。
 *    改了功能要重跑那两个脚本、再走一次正常构建，下载页上的才是新的。
 * ⚠️ 别把 docx 放进 public/ —— public/ 会被原样复制进 dist-android/，
 *    等于每个安装包里再塞两份文档（发布APK.mjs 的注释里讲过同一件事）。
 */
export const GUIDES = [
  {
    /** 下载页上显示的名字 */
    title: '使用说明（完整版）',
    desc: '从装到用：五个板块的用法、课表导入、积分与等级、课程提醒、常见问题',
    /** 服务端上的真名（ASCII，不带版本号） */
    file: 'user-guide.docx',
    /** 用户保存到本地时的文件名，由 <a download> 决定 */
    saveAs: '万维学生课程表-使用说明.docx',
  },
  {
    title: '使用说明（精简版）',
    desc: '三页纸的速查版：怎么装、怎么登录、想干一件事该点哪儿',
    file: 'user-guide-lite.docx',
    saveAs: '万维学生课程表-使用说明（精简版）.docx',
  },
] as const
