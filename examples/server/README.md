# BrowserPool Server Example

这是一个基于 `@iss-ai/browser-pool` 构建的分布式浏览器池服务端点。它同时提供了：

1. **Redis 任务队列**：可以从分布式的环境中消费任务，并自动分配给空闲的浏览器 Worker。
2. **WebSocket CDP 服务**：可以通过 WebSocket 连接，暴露原始的 Playwright CDP 端点。

## 📦 环境要求与依赖安装

在启动本服务之前，你需要准备以下基础设施：

1. **Node.js**: v18 或以上。
2. **Redis**: 需要一个运行中的 Redis 服务（用于分布式队列）。
   - 如果你没有 Redis，可以使用 Docker 快速启动一个：`docker run -p 6379:6379 -d redis`
3. **安装依赖与下载内核**:
   由于 Server 负责实际拉起浏览器进程，请确保安装依赖后下载相应的浏览器二进制内核：
   ```bash
   pnpm install

   # 下载默认 Playwright 内核
   npx playwright install

   # 下载 Camoufox 防指纹专用内核
   npx camoufox-js fetch
   ```
4. **环境变量配置**:
   复制 `.env.example` 到 `.env`，并填写对应的端口和 Redis 密码：
   ```bash
   cp .env.example .env
   ```

## 🛠️ 本地开发运行

```bash
pnpm run dev
```

该命令会启动 `src/redis-server.ts` 和 `src/ws-server.ts`，你可以修改代码并自动热更新。

## 🚀 生产环境部署

### 方案 A：使用 PM2 部署 (宿主机直接运行)

如果你想在宿主机直接发挥最佳性能，推荐使用 PM2：

```bash
# 1. 全局安装 pm2
npm install -g pm2

# 2. 编译项目 (如果使用的是 TS)
pnpm run build

# 3. 使用 pm2 启动服务端
pm2 start pm2.config.js
```

### 方案 B：使用 Docker 部署 (隔离环境)

我们提供了一个开箱即用的 `Dockerfile`，它内置了 Playwright 和 Camoufox 所需的全部环境（包括底层 C++ 依赖和 fetch 指令）。

```bash
# 1. 构建 Docker 镜像
docker build -t browser-pool-server .

# 2. 运行容器 (记得把需要的端口和 Redis 连接注入)
docker run -d \
  --name browser-server \
  -p 3000:3000 \
  -p 6379:6379 \
  -e REDIS_HOST=host.docker.internal \
  browser-pool-server
```
