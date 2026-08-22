# BrowserPool 高阶演示 (Demos)

这里包含了一些在实际生产中极其常见的**爬虫与自动化高频场景**。它们利用 `@iss-ai/browser-pool` 提供的并发池和防指纹能力，展示了如何优雅地解决复杂问题。

## 📦 依赖安装

1. **安装包依赖**:
   ```bash
   pnpm install
   ```
2. **下载浏览器内核 (重要)**:
   在运行代码之前，必须确保本地已经下载了底层的浏览器二进制内核：
   ```bash
   # 下载默认的 Playwright 内核 (Chromium / Firefox / WebKit)
   npx playwright install

   # 下载 Camoufox 防指纹专用内核 (可选，如果你要用 camoufox)
   npx camoufox-js fetch
   ```
3. **说明**:
   本目录直接使用根目录编译后的 `@iss-ai/browser-pool`，并内置了 `tsx` 供你直接运行 TypeScript 文件，无需提前编译。

## 🛠️ 运行演示案例

所有的 Demo 都可以直接通过 `pnpm run start` 在本地运行。

### Demo 1: 批量并发截图 (Screenshot Batch)

展示如何瞬间拉起多个 Worker，高并发地前往不同的 URL 进行截图，并自动释放资源。

```bash
pnpm run start 01-screenshot-batch.ts
```

### Demo 2: 数据提取与解析 (Extract Data)

展示如何优雅地注入 JavaScript 脚本到页面中，提取复杂的 DOM 数据（如新闻列表、商品详情等），并返回结构化的 JSON 数据。

```bash
pnpm run start 02-extract-data.ts
```

### Demo 3: 无限滚动加载 (Infinite Scroll)

展示如何模拟真实人类行为，平滑滚动页面到底部，直到所有异步数据（如瀑布流图片、Twitter 时间线）全部加载完毕再进行抓取。

```bash
pnpm run start 03-infinite-scroll.ts
```

## 🚀 如何在业务中复用

你可以把这些脚本直接复制到你自己的项目中，只需要稍微修改 `BrowserPool` 的初始化参数（例如开启 `stealth: true` 或换用 `camoufox` 内核），即可立刻打造一个全自动且免风控的数据采集器。
