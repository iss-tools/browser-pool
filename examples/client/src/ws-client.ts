import { chromium } from 'playwright-core';
import path from 'path';
import * as dotenv from 'dotenv';

// 生产环境下建议读取当前目录的 .env 或系统环境变量
// 为了方便本地测试，非生产环境下回退读取 server 示例里的 .env
if (process.env.NODE_ENV !== 'production') {
  dotenv.config({ path: path.resolve(__dirname, '../../server/.env') });
} else {
  dotenv.config();
}

// 生产环境建议直接在环境变量中配置完整的 WS_ENDPOINT
// 否则降级使用本地测试地址
const WS_ENDPOINT =
  process.env.WS_ENDPOINT || `ws://127.0.0.1:${process.env.WS_PORT || 3000}/browser`;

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
