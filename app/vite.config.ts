import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

/**
 * 开发时的接口转发。
 *
 * 线上页面和 API 同源（都在 8082），前端一律用相对路径 /api/...，
 * 所以这里必须补一段代理，否则 npm run dev 起的 5173 上所有接口都是 404。
 * 想连本地后端就 `VITE_API_TARGET=http://127.0.0.1:8082 npm run dev`。
 */
const API_TARGET = process.env.VITE_API_TARGET || 'http://127.0.0.1:8082'

export default defineConfig({
  /*
   * 相对路径产物（`./assets/...`）。
   *
   * 线上部署在域名根目录、又是 HashRouter，URL 路径恒为 `/`，所以 `./assets/x.js`
   * 解析出来还是 `/assets/x.js` —— 对网页版**完全等价**，不是「为了安卓牺牲网页」。
   * 但 Capacitor 把网页塞进 WebView 的 `https://localhost/` 下时，根绝对路径
   * 也能用、相对路径更稳，两边通吃。
   */
  base: './',
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': { target: API_TARGET, changeOrigin: true },
    },
  },
})
