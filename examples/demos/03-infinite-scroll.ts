import { BrowserPool } from '@iss-ai/browser-pool';

async function run() {
  const pool = new BrowserPool({ maxWorkers: 1, launchOptions: { headless: true } });

  await pool.execute(async worker => {
    console.log('🚀 打开测试页面 (这是一个具有瀑布流懒加载特征的开源演示页面)...');
    await worker.page.goto('https://infinite-scroll.com/demo/full-page/', {
      waitUntil: 'networkidle',
    });

    let preCount = (await worker.page.$$('.article')).length;
    console.log(`刚打开页面时，存在 ${preCount} 篇文章卡片。`);

    console.log('\n开始模拟人肉向下滚动瀑布流 3 次...');

    for (let i = 0; i < 3; i++) {
      // 核心魔法：向页面注入 JS，命令浏览器直接滚动到当前 document 的最底部触发懒加载
      await worker.page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));

      console.log(`第 ${i + 1} 次触底，正在等待网站发送异步请求拉取新数据...`);
      // 等待 2 秒，给网站 AJAX 加载渲染 DOM 的时间（真实高并发业务中建议使用 waitForSelector 等待特定的 loading 图标消失）
      await worker.page.waitForTimeout(2000);
    }

    // 统计滚动三次后当前页面加载出了多少篇文章
    const finalCount = (await worker.page.$$('.article')).length;
    console.log(`\n✅ 自动滚动完毕！当前 DOM 里一共积累了 ${finalCount} 篇文章卡片！`);
  });

  await pool.destroy();
}
run().catch(console.error);
