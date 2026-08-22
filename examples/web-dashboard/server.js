import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { BrowserPool } from '@iss-ai/browser-pool';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = 4000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 缓存全局唯一的 pool
let activePool = null;

app.post('/api/launch', async (req, res) => {
  try {
    const config = req.body;
    console.log('[Dashboard] 收到新的浏览器启动指令，配置如下:');
    console.log(config);

    if (activePool) {
      console.log('[Dashboard] 正在彻底销毁旧的浏览器池...');
      await activePool.destroy();
      activePool = null;
    }

    // 转换前端传来的配置为 BrowserPool 需要的格式
    const poolOptions = {
      browserType: config.browserType || 'chromium',
      maxWorkers: parseInt(config.maxWorkers) || 1,
      minWorkers: parseInt(config.maxWorkers) || 1, // 配置多少立刻就拉起多少
      strictIsolation: config.strictIsolation === true,
      launchOptions: {
        headless: config.headless === true,
      },
    };

    if (config.stealth) {
      poolOptions.stealth = true;
    }

    if (config.proxyStr) {
      // 如果填了代理，直接注入给 Chromium
      poolOptions.launchOptions.proxy = { server: config.proxyStr };
    }

    console.log('[Dashboard] 开始实例化 BrowserPool...');
    activePool = new BrowserPool(poolOptions);

    // 强制初始化所有的并发窗口
    await activePool.init();

    // 既然是可视化演示，我们让所有的窗口自动访问反爬虫探针网站
    for (let i = 0; i < poolOptions.maxWorkers; i++) {
      activePool
        .execute(async worker => {
          console.log(`[Dashboard] 派发任务，控制 Worker-${worker.id} 去反爬虫网站跑分...`);
          // sannysoft 可以直观看到你的 webdriver / headless 伪装分数
          await worker.page.goto('https://bot.sannysoft.com/', { waitUntil: 'domcontentloaded' });
        })
        .catch(e => console.error('测试网页打开失败', e));
    }

    res.json({ success: true, message: '浏览器池启动成功！请查看屏幕上弹出的浏览器窗口。' });
  } catch (error) {
    console.error('[Dashboard] 启动失败:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

app.post('/api/stop', async (req, res) => {
  if (activePool) {
    await activePool.destroy();
    activePool = null;
  }
  res.json({ success: true, message: '已彻底销毁所有浏览器进程' });
});

app.listen(port, () => {
  console.log(`\n===========================================`);
  console.log(`🚀 Browser Dashboard Backend is running!`);
  console.log(`👉 请使用浏览器访问: http://localhost:${port}`);
  console.log(`===========================================\n`);
});
