/**
 * `Promise.withResolvers` 补丁。
 *
 * pdfjs 6 在 `MessageHandler.sendWithPromise` / `sendWithStream` 里**无条件**调用它，
 * 而 `getTextContent()` 必经这条路。它是 ES2024 才进标准库的，Chrome 119 /
 * Safari 17.4 之前的浏览器、以及旧版微信内置内核都没有 —— 缺了它，用户在那些
 * 环境里点 PDF 会直接抛 TypeError，而且堆栈埋在 pdfjs 深处，完全看不出原因。
 *
 * 补丁只有几百字节，所以在**动态加载 pdfjs 之前**先补上。
 */

interface Resolvers<T> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

export function ensurePromiseWithResolvers(): void {
  const P = Promise as PromiseConstructor & {
    withResolvers?: <T>() => Resolvers<T>
  }
  if (typeof P.withResolvers === 'function') return

  P.withResolvers = function withResolvers<T>(): Resolvers<T> {
    let resolve!: (value: T | PromiseLike<T>) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }
}
