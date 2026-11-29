/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      /*
       * 8 个自定义色**全部走 CSS 变量**（RGB 三元组 + <alpha-value> 模板）。
       *
       * ⚠️ 写成 `rgb(var(--qf-x) / <alpha-value>)` 而不是直接 `var(--qf-x)`：
       *    项目里有大量 `bg-moss/10`、`border-line/70` 这种带透明度的写法，
       *    直接 var() 的话 Tailwind 没法给一个不透明色加 alpha，那些类会失效。
       *    三元组形式下 `text-ink` 与 `text-ink/60` 两种写法都成立。
       *
       * ⚠️ 变量的默认值定义在 styles/index.css 的 :root 里（值必须和下面注释里的
       *    色号对得上）。变量的意义是**「文字颜色」那三档**（墨黑 / 竹绿 / 石灰）
       *    只要在 <html data-tone> 上换一组变量就全站生效，不必改任何组件。
       */
      colors: {
        paper: 'rgb(var(--qf-paper) / <alpha-value>)',      // 宣纸米白 · 背景 #F7F5EF
        ink: 'rgb(var(--qf-ink) / <alpha-value>)',          // 近黑墨绿 · 正文 #1E2B27
        moss: 'rgb(var(--qf-moss) / <alpha-value>)',        // 青 · 主色 #2F6B57
        cinnabar: 'rgb(var(--qf-cinnabar) / <alpha-value>)', // 朱砂 · 极少量点缀 #B5432F
        muted: 'rgb(var(--qf-muted) / <alpha-value>)',      // 灰绿 · 次要文字 #7C877F
        pale: 'rgb(var(--qf-pale) / <alpha-value>)',        // 更浅的灰 #BFC5BE
        faint: 'rgb(var(--qf-faint) / <alpha-value>)',      // 水印色 #E9E4D8
        line: 'rgb(var(--qf-line) / <alpha-value>)',        // 分隔线 #D8D2C4
      },
      fontFamily: {
        sans: ['"Microsoft YaHei"', '"PingFang SC"', '"Hiragino Sans GB"', 'system-ui', 'sans-serif'],
      },
      borderRadius: { card: '12px' },
      boxShadow: { card: '0 1px 3px rgba(30,43,39,.05)' },
      screens: {
        /* 桌面宽屏：侧栏导航登场、底部 Tab 收起（对应需求文档 4.2 的 1200px 断点） */
        wide: '1200px',
      },
    },
  },
  plugins: [],
}
