import { BrowserPool } from '@iss-ai/browser-pool';

async function run() {
  const pool = new BrowserPool({ maxWorkers: 1, launchOptions: { headless: true } });

  console.log('🚀 开始抓取 Hacker News 首页数据...');

  // pool.execute 会返回闭包内的 return 结果
  const data = await pool.execute(async worker => {
    // 1. 访问目标网站
    await worker.page.goto('https://news.ycombinator.com/');

    // 2. 利用 Playwright 强大的浏览器上下文提取 DOM 数据
    // $$eval 会把选择器选中的所有元素传给回调函数（该函数是在真实的浏览器沙盒内执行的）
    const stories = await worker.page.$$eval('.athing', nodes =>
      nodes.slice(0, 5).map(n => {
        const titleEl = n.querySelector('.titleline > a');
        return {
          id: n.getAttribute('id'),
          title: titleEl ? titleEl.textContent : 'Unknown',
          link: titleEl ? titleEl.getAttribute('href') : '',
        };
      })
    );

    return stories;
  });

  console.log('\n✅ 抓取成功！获取到的前 5 条热门新闻如下:');
  console.table(data);

  await pool.destroy();
}
run().catch(console.error);
