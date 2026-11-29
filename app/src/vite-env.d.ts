/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 接口基地址。留空 = 同源（线上就是这种），开发时由 vite 的 server.proxy 兜 */
  readonly VITE_API_BASE?: string
  /** 二期接入多模态大模型识别时的服务端地址；未配置则回退到内置示例识别 */
  readonly VITE_VISION_ENDPOINT?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
