# BrowserPool 可视化控制台 (Web Dashboard)

这是一个极轻量、极具赛博朋克极客美学的全栈可视化控制台，用来直观地展示和演示 `@iss-ai/browser-pool` 的并发控制、内核切换与防指纹能力。

## 📦 技术栈与依赖安装

- **后端**: Node.js + Express
- **前端**: HTML5 + Vanilla JS + CSS3 (Glassmorphism 拟物化设计)

**依赖安装与内核下载**：
由于该 Dashboard 后端会直接拉起浏览器进程，因此除了包依赖外，还需要预先下载底层浏览器内核：

```bash
# 1. 安装基础包依赖
pnpm install

# 2. 下载默认的 Playwright 内核 (Chromium / Firefox / WebKit)
npx playwright install

# 3. 下载 Camoufox 防指纹专用内核 (如果你要在界面里选 Camoufox)
npx camoufox-js fetch
```

## 🛠️ 本地开发运行

1. 启动本地后端服务：

```bash
pnpm run dev
```

2. 用浏览器打开 `http://localhost:4000`

### 推荐的魔法演示流程

1. 取消勾选界面上的 **`Headless Mode`**。
2. 保持 **`Stealth Protection`** 开启。
3. 在下拉框中选择 **`Camoufox (Anti-Detect)`**，如果你本地内核支持，也可以选 Firefox 或 Chromium。
4. 将 **`Concurrency (Max Workers)`** 拖到 2 或 3。
5. 点击 **🚀 Launch Fleet**！

屏幕上会瞬间弹出多个独立的浏览器窗口，并行自动化访问全球最严苛的反爬测试平台 `https://bot.sannysoft.com/`，让你肉眼感受跑分威力！

## 🚀 生产环境部署

虽然这是一个辅助演示的工具，但如果你想把它部署到线上服务器供团队内部使用：

### 方案 A: 使用 PM2 (宿主机直接运行，推荐)

```bash
# 全局安装 pm2
npm install -g pm2

# 使用 pm2 守护进程运行
pm2 start server.js --name browser-dashboard
```

### 方案 B: 使用 Docker (容器化隔离部署)

你可以编写一个简单的 `Dockerfile`：

```dockerfile
FROM node:20-alpine
WORKDIR /app
COPY package.json ./
# 安装 pnpm 并拉取生产依赖
RUN npm install -g pnpm && pnpm install --prod
COPY . .
EXPOSE 4000
CMD ["node", "server.js"]
```

然后构建并运行即可在公网通过 `http://你的IP:4000` 访问此面板：

```bash
docker build -t browser-dashboard .
docker run -d -p 4000:4000 browser-dashboard
```
