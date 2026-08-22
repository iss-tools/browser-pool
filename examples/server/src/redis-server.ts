import { BrowserPool } from '@iss-ai/browser-pool';

export async function startRedisServer() {
  const port = process.env.REDIS_PORT || '6379';
  const pwd = process.env.REDIS_PASSWORD ? `:${process.env.REDIS_PASSWORD}@` : '';
  const defaultUrl = `redis://${pwd}127.0.0.1:${port}`;
  const redisUrl =
    process.env.REDIS_URL && !process.env.REDIS_URL.includes('${')
      ? process.env.REDIS_URL
      : defaultUrl;
  console.log(`[Redis Server] 正在连接 Redis: ${redisUrl}`);

  const pool = new BrowserPool({
    maxWorkers: 5,
    // browserType: 'camoufox', // 【进阶】如果你想启动最强防指纹浏览器，只需取消本行注释
    redisUrl,
    redisReliableMode: true, // 开启防丢失可靠队列
    redisReclaimOptions: {
      timeoutMs: 5 * 60 * 1000,
      checkIntervalMs: 60 * 1000,
      strategy: 'requeue',
    },
    autoGracefulShutdown: true, // 支持 PM2 / Docker 平滑退出
  });

  // 注册 Action: 'scrape_title'
  pool.registerAction('scrape_title', async (worker, payload: { url: string }) => {
    console.log(`[Worker] 开始执行抓取任务: ${payload.url}`);
    await worker.page!.goto(payload.url, { waitUntil: 'domcontentloaded' });
    const title = await worker.page!.title();
    return { title, url: payload.url };
  });

  // 注册 Action: 'screenshot'
  pool.registerAction('screenshot', async (worker, payload: { url: string }) => {
    console.log(`[Worker] 开始执行截图任务: ${payload.url}`);
    await worker.page!.goto(payload.url);
    const buffer = await worker.page!.screenshot({ fullPage: true });
    // 在真实业务中，建议在这里将 Buffer 上传到 OSS/S3 并返回 URL
    // 这里仅做示例返回截断的 base64
    return {
      success: true,
      image: buffer.toString('base64').substring(0, 50) + '... (truncated)',
    };
  });

  console.log('[Redis Server] 启动完毕，处于后台监听状态，等待客户端通过 Redis 派发任务...');
}
