import { BrowserPool } from '@iss-ai/browser-pool';

async function run() {
  // 初始化一个拥有 3 个并发线程的浏览器池
  const pool = new BrowserPool({
    maxWorkers: 3,
    launchOptions: { headless: true }, // 无头模式，不显示真实界面
  });

  const urls = [
    'https://example.com',
    'https://github.com',
    'https://bing.com',
    'https://wikipedia.org',
    'https://nodejs.org',
  ];

  console.log('🚀 开始并发批量截图...');

  // 将 5 个任务同时丢入池子。
  // 虽然我们丢了 5 个，但由于 maxWorkers 是 3，所以前 3 个会立即并行执行。
  // 剩下的 2 个会自动在队列里排队，一旦有空闲 Worker 就会立马补上，全自动调度！
  const promises = urls.map(url =>
    pool.execute(async worker => {
      console.log(`[Worker-${worker.id}] 开始加载: ${url}`);

      // 让当前 worker 的专属 page 实例去访问页面
      await worker.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });

      const host = new URL(url).hostname;
      const savePath = `${host}.png`;

      // 执行 Playwright 原生的截图能力
      await worker.page.screenshot({ path: savePath, fullPage: false });

      console.log(`[Worker-${worker.id}] 截图保存成功: ${savePath}`);
    })
  );

  // 等待所有任务执行完毕
  await Promise.all(promises);

  console.log('✅ 所有截图并发任务圆满完成！');
  await pool.destroy();
}

run().catch(console.error);
