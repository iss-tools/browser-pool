# Browser-as-a-Service 服务端示例

这个项目展示了如何将 `@iss-ai/browser-pool` 包装成一个常驻运行的微服务（Browser-as-a-Service）。

## 启动模式

你可以通过环境变量 `SERVER_MODE` 来控制启动哪种模式，默认为 `ALL`（同时启动）。

- `SERVER_MODE=REDIS`: 只启动基于 Redis 队列的监听服务。客户端只需通过 Redis 推送 JSON 即可。
- `SERVER_MODE=WS`: 只启动原生的 Playwright WebSocket Server。极客客户端可通过 `chromium.connect({ wsEndpoint: ... })` 直连编写原生控制代码。

## 运行方式

### 1. 本地开发调试 (Dev)

```bash
# 安装依赖
pnpm install

# 确保本机已启动 redis
# 启动热更新环境
pnpm run dev
```

### 2. 物理服务器部署 (PM2)

```bash
pnpm run build
pm2 start ecosystem.config.js
```

### 3. Docker 云原生部署 (最佳实践)

无需在宿主机安装任何 Node.js 和复杂的浏览器依赖库，一键起飞：

```bash
docker-compose up -d
```

> **⚠️ 注意**: 在直接进行 docker build 之前，由于目前的示例代码在 `package.json` 中使用了本地符号链接 `"@iss-ai/browser-pool": "file:../../"`，在 Docker 内部会因为找不到相对路径而安装失败。
> 请先将其修改为正式发布的 NPM 版本（如 `^0.0.3`），然后再运行 `docker-compose`。
