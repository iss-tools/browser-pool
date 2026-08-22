import { chromium } from 'playwright-core';
import path from 'path';

// 为了方便本地测试，强制读取 server 示例里的 .env
require('dotenv').config({ path: path.resolve(__dirname, '../../server/.env') });

const WS_PORT = process.env.WS_PORT || 3000;
// 如果服务端部署在服务器上，将 127.0.0.1 替换为服务器 IP
const WS_ENDPOINT = `ws://127.0.0.1:${WS_PORT}`;

async function run() {
  console.log(`[WS Client] 正在直连云端浏览器引擎: ${WS_ENDPOINT}`);

  // 核心魔法：使用 playwright-core 的 connect 连接远程服务器
  // 这个包体积极小，不包含浏览器内核，完全借用 Server 的算力
  const browser = await chromium.connect({ wsEndpoint: WS_ENDPOINT });
  const page = await browser.newPage();

  console.log('[WS Client] 成功接管云端环境，正在访问 GitHub...');
  await page.goto('https://github.com');
  const title = await page.title();

  console.log(`[WS Client] 页面加载完毕，获取到的标题是: ${title}`);

  await browser.close();
  console.log('[WS Client] 任务完成，平滑断开连接。');
}

run().catch(console.error);
