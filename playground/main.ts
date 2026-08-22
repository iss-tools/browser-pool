import { BrowserPool } from '../src/index';

async function main() {
  console.log('Initializing BrowserPool for Image Generation test...');
  const pool = new BrowserPool({
    maxWorkers: 1,
    // 因为生成图片通常需要账号登录权限，这里开启持久化目录（userDataDir）
    // 如果你没登录过，第一次弹窗后请手动扫码登录。之后再运行就会自动记录了。
    userDataDir: './user_data_profile',
    launchOptions: { headless: false, channel: 'chrome' },
    taskTimeoutMs: 300000, // 5分钟
  });

  await pool.init();
  console.log('Pool initialized.');

  try {
    await pool.execute(async worker => {
      const page = worker.page!;
      // const chatService = new ChatGLMService(page);

      await page.goto('https://www.baidu.com');

      console.log('Waiting 10s before exit...');
      await page.waitForTimeout(1000000);

      return {};
    });
  } catch (error) {
    console.error('Error during demo:', error);
  }

  console.log('Destroying pool...');
  await pool.destroy();
  console.log('Pool destroyed.');
}

main().catch(console.error);
