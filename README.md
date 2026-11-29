# 学生课程表

面向高校学生的课程表应用。支持从教务系统导出的 **Excel / PDF / Word / 截图** 导入课表，自动识别课程、教师、地点、节次和周次；提供课表三视图、课程提醒、上课打卡、积分等级、班级管理等能力。网页端与安卓端共用同一套前端代码。

## 功能

### 课表

- 三种视图：**列表 / 卡片 / 日历周视图**，可切换
- 四种导入来源：
  - Excel（`.xlsx` / `.xls`）
  - PDF
  - Word（`.docx`）
  - 图片（端侧 OCR，图片不出本机）
- 自动识别：课程名、教师、地点、节次、周次（支持 `7-10,15-19` 这类不连续周次，以及单/双周）
- 导入前逐条核对、冲突检测、手动修正
- 把识别结果导出为 Excel

### 学习与生活

- 课程提醒：每节课开始前弹出通知，提前量可自定义
- 确认上完 / 按天打卡
- 积分与等级
- 善行记录、个人影集
- 校园路线与地点导航
- 消息中心：版本更新、管理员通知

### 后台管理

- 用户、班级、学院、专业管理
- 课程 / 影集 / 导入记录等内容管理
- 演示账号一键复位
- 消息广播

### 客户端

- **网页版**：React + Vite
- **Android**：Capacitor 壳，支持 Android 10+，应用内检查更新并下载安装

## 技术栈

| 层 | 技术 |
|---|---|
| 前端 | React 18、TypeScript、Vite 5、TailwindCSS、Zustand、React Router |
| 文档解析 | SheetJS（xlsx）、pdf.js、mammoth（docx）、Tesseract.js（端侧 OCR） |
| 安卓 | Capacitor 8、Gradle、JDK 21、Android SDK 36 |
| 后端 | Node.js（原生 http）、mysql2 |
| 数据库 | MySQL 8（utf8mb4） |

## 目录结构

```
.
├── app/                          # 前端 + 安卓壳
│   ├── src/
│   │   ├── api/                  # 接口封装
│   │   ├── components/           # 通用组件
│   │   ├── pages/                # 页面（含后台）
│   │   ├── store/                # Zustand 状态
│   │   ├── data/                 # 本地数据仓、模式切换
│   │   └── utils/timetable/      # ★ 课表解析器（Excel/PDF/Word/OCR 共用）
│   ├── android/                  # Capacitor 安卓工程
│   ├── public/                   # 示例课表、图标（OCR 资源构建时生成）
│   ├── scripts/                  # 构建脚本
│   └── vendor/                   # 离线版 SheetJS
└── server/                       # 后端
    ├── src/                      # API 路由与业务逻辑
    ├── db/                       # 建表 SQL 与初始化脚本
    └── server.cjs                # 入口：同进程提供 API + 静态文件
```

## 快速开始

### 前置要求

- Node.js 18+
- MySQL 8+

### 1. 初始化数据库

```bash
cd server
npm install
cp .env.example .env
# 编辑 .env，填入你的 MySQL 账号密码
```

创建数据库后执行初始化：

```bash
# Node 20.6+ 可直接读取 .env
node --env-file=.env db/建库.mjs

# Node 18 请先导出环境变量，例如：
# set -a; source .env; set +a
# node db/建库.mjs
```

`建库.mjs` 会建表、写入校园路线模板、创建演示账号与管理员账号（管理员需在 `.env` 里配置 `ADMIN_PASSWORD`）。

### 2. 启动后端

```bash
node --env-file=.env server.cjs
# 默认 http://127.0.0.1:8082
```

### 3. 启动前端

```bash
cd app
npm install
cp .env.example .env
npm run dev
# 打开 http://localhost:5173
```

开发服务器会把 `/api/*` 代理到 `http://127.0.0.1:8082`，可通过 `VITE_API_TARGET` 改目标。

### 4. 构建网页版

```bash
cd app
npm run build
# 产物在 app/dist，把内容放到 server 的 WWW_ROOT 下即可由后端同源提供
```

## 配置

### 前端 `app/.env`

| 变量 | 说明 |
|---|---|
| `VITE_BRAND` | 品牌：`student`（学生课程表）/ `wanwei` / `qingfeng` |
| `VITE_API_BASE` | 接口根地址。网页版同源部署时留空；安卓版必须填绝对地址 |

### 安卓 `app/.env.android`

安卓版页面运行在 `https://localhost`，接口必须用绝对地址：

```env
VITE_BRAND=student
VITE_API_BASE=http://your-server.example.com:8082
```

同时把 `app/android/app/src/main/res/xml/network_security_config.xml` 里的域名改成你自己的服务器（该文件只放行这一个域名的明文 HTTP）。

### 后端 `server/.env`

见 `server/.env.example`。常用项：

| 变量 | 说明 |
|---|---|
| `PORT` / `HOST` | 监听端口与地址 |
| `WWW_ROOT` | 前端静态文件目录 |
| `DB_HOST` / `DB_PORT` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | MySQL 连接 |
| `SESSION_DAYS` | 登录态有效期（天） |
| `DEMO_USER` / `DEMO_PASSWORD` | 演示账号 |
| `ADMIN_USER` / `ADMIN_PASSWORD` | 管理员账号 |

## 课表导入

所有格式最终都会转成同一个二维网格（`string[][]`），再交给 `app/src/utils/timetable/grid.ts` 和 `cell.ts` 解析。解析器不依赖固定行序，而是按字段特征识别：

- **表头**：在前 10 行里找含「星期一…星期日」的行
- **节次列**：识别「第一节」「1-2 节」「第 3-4 节」等写法
- **单元格**：逐行识别课程名、教师、周次、节次、地点、合班班级
- **周次**：兼容 `8-14(周)`、`8-14[周]`、`8-14周`、`7-10,15-19[周]` 等
- **节次**：兼容 `[01-02节]`、`[01-02]节`、`第1-2节`
- **一格多课**：按空行 / 连字符 / 行特征切分

如果遇到解析不对的新排版，优先扩展 `cell.ts` 里的字段正则，而不是针对单个文件写死规则。`app/核对解析.mts` 是离线核对工具，可以脱离浏览器直接验证解析结果（详见文件头注释）。

## 打包 Android

需要 **JDK 21** 与 **Android SDK Platform 36**。

```bash
cd app
npm run build:android      # 构建 dist-android
npx cap sync android       # 同步进安卓工程
cd android
./gradlew assembleRelease  # Windows: gradlew.bat assembleRelease
```

产物：`app/android/app/build/outputs/apk/release/app-release.apk`。

签名配置在 `app/android/keystore.properties`（未包含在仓库中），请自行生成 keystore：

```bash
keytool -genkeypair -v -keystore your.keystore -alias app -keyalg RSA -keysize 2048 -validity 10000
```

`app/scripts/发布APK.mjs` 会把 APK 复制到网页产物 `dist/download/`，并生成供应用内检查更新使用的 `latest.json`。

## 隐私说明

- 图片识别使用 **Tesseract.js 在浏览器/手机本地完成**，图片不会上传服务器
- 数据存储模式可选「云端」或「仅本机」，选择「仅本机」后课程、善举、照片只留在设备上
- 不采集地理位置，不上传人脸，不做自动处分 / 自动改成绩
- 仓库内不包含任何真实学生名单、学校数据或服务器凭据；示例课表均为虚构数据
- 部署到生产环境时，请自行负责数据合规、访问控制与备份

## 贡献

欢迎提交 Issue 与 Pull Request。修改课表解析器时，请附上脱敏后的样例表格，并说明原始排版特征。

## License

[MIT](LICENSE)
