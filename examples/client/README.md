# Browser-as-a-Service 客户端调用示例

这是一个**极度轻量级**的客户端工程。它完美展示了 BaaS (Browser as a Service) 的核心魅力：客户端**不需要**安装庞大缓慢的 Chromium 浏览器内核，也不需要消耗大量的本地内存去执行网页渲染，只需要极其轻量的依赖即可召唤云端的算力。

## 准备工作

请确保你已经在 `examples/server` 目录下启动了服务端。

```bash
pnpm install
```

## 测试路线 A: Redis 分布式队列

这种方式适合高并发、全自动的微服务架构。客户端只负责生产任务，不需要与服务端保持长链接，完全解耦。你可以随时用 Python / Go / Java 重写这个极简的 Client。

```bash
pnpm run test:redis
```

## 测试路线 B: WebSocket CDP 原生直连

如果你更喜欢在客户端使用你最熟悉的 Playwright API (`page.goto`, `page.click`) 来一步步调试 DOM，但又不想忍受本地启动浏览器的卡顿，可以使用这条路线！
客户端依赖的是体积仅几 MB 的 `playwright-core`。

```bash
pnpm run test:ws
```
