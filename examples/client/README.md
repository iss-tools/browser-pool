# BrowserPool Client Example

这是 `@iss-ai/browser-pool` 的客户端示例代码。客户端不需要直接运行和维护浏览器进程，而是通过 **Redis 队列** 或 **WebSocket** 远程驱动 `examples/server` 中的浏览器池。

## 📦 依赖安装与配置

1. **安装依赖**:
   ```bash
   pnpm install
   ```
2. **环境变量**:
   你需要连接到与 Server 相同的 Redis 实例。复制 `.env.example`（如果没有，请手动创建）并配置 Redis 密码：
   ```bash
   cp .env.example .env
   ```

## 🛠️ 本地运行演示

我们提供了两种远程调用 Server 的方式：

### 1. Redis 队列模式 (推荐用于爬虫/批处理)

客户端将任务以 JSON 格式推送到 Redis 队列，Server 端的空闲 Worker 抢占任务并执行，最后将结果写回 Redis。

```bash
pnpm run start:redis
```

_提示：运行此命令前，请确保 `examples/server` 已经处于运行状态。_

### 2. WebSocket 模式 (推荐用于强交互/调试)

客户端通过 Playwright 官方的 WebSocket 连接直接接入远程浏览器的 CDP，就像在本地控制浏览器一样。

```bash
pnpm run start:ws
```

## 🚀 生产环境部署

客户端代码通常被集成到你的业务主服务（如 Next.js 后端、NestJS、Spring Boot 等）中。在生产环境下，你只需要：

1. 安装 `@iss-ai/browser-pool` 和 `ioredis`。
2. 将 `src/redis-client.ts` 中的调用逻辑直接复制到你的业务代码里。
3. 部署你的业务服务，它会自动向 BrowserPool Server 投递任务。
