# BrowserPool 可视化控制台 (Web Dashboard)

这是一个极其轻量级但极具视觉震撼力的全栈示例，用来直观地展示 `@iss-ai/browser-pool` 强大的各项控制能力。

## 技术栈

- **后端**: Node.js + Express
- **前端**: HTML5 + Vanilla JS + CSS3 (Glassmorphism 拟物化设计)

## 体验步骤

1. 在当前目录安装依赖

```bash
pnpm install
```

2. 启动本地后端服务

```bash
pnpm run dev
```

3. 用浏览器打开 `http://localhost:4000`

在打开的精美控制台中，你可以自由组合参数。
最推荐的演示流程：

1. 取消勾选 `Headless Mode` (这意味着你会直观地看到浏览器在你的电脑屏幕上弹出)。
2. 将 `Concurrency (Max Workers)` 拖到 3。
3. 点击 `Launch Fleet`。

此时，你的屏幕上会瞬间弹出 3 个独立的浏览器窗口，并且它们都会自动并行访问 `https://bot.sannysoft.com/`，让你亲眼目睹 Stealth 防指纹机制的跑分威力！
