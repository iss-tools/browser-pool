import { chromium } from 'playwright';

export async function startWsServer() {
  const port = process.env.WS_PORT || 3000;

  console.log(`[WS Server] 正在启动 Playwright CDP Server，端口: ${port}...`);

  try {
    const server = await chromium.launchServer({
      port: Number(port),
      headless: true,
      wsPath: 'browser',
    });

    console.log(`[WS Server] Playwright Server 已启动！`);
    console.log(`[WS Server] 客户端连接地址: ${server.wsEndpoint()}`);
    console.log(`[WS Server] 极客开发者可在客户端 (完全无需安装内核) 使用以下代码远程直连:`);
    console.log(`
--------------------------------------------------
import { chromium } from 'playwright-core';

async function run() {
  const browser = await chromium.connect({ wsEndpoint: '${server.wsEndpoint()}' });
  const page = await browser.newPage();
  await page.goto('https://example.com');
  console.log(await page.title());
  await browser.close();
}
run();
--------------------------------------------------
    `);
  } catch (error) {
    console.error('[WS Server] 启动失败:', error);
  }
}
