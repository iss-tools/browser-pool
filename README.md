# @iss-ai/browser-pool

🚀 **An Enterprise-Grade, High-Performance Browser Automation & Scraping Pool for Node.js.**

Designed for massive scale, `@iss-ai/browser-pool` sits on top of Playwright, offering intelligent worker routing, self-healing architecture, in-memory caching, distributed Redis queues with At-Least-Once delivery, and anti-fingerprinting out of the box.

[中文文档 (Chinese Docs)](./README.zh-CN.md)

## ✨ Core Features

- **Elastic Scaling & Smart Routing**: Dynamically scales workers between `minWorkers` and `maxWorkers`. Includes global QPS rate limiting and queue backpressure.
- **Fast / Strict Isolation**: Choose between `15ms` hard-isolation (recreating `BrowserContext` per task) or `1ms` fast-isolation (reusing context, clearing cookies only) for ultimate speed.
- **Distributed Redis Queue**: Built-in support for Redis. Seamlessly scale your scraper across hundreds of machines.
- **At-Least-Once Delivery**: (Reliable Mode) Utilizes Redis `BRPOPLPUSH` atomic dual-queue ACK mechanisms to ensure no task is ever lost, even during sudden power outages.
- **Self-Healing & Health Checks**: Automatically detects and slays zombie/crashed Chromium processes, replacing them instantly without dropping tasks.
- **Graceful Shutdown**: Automatically hooks into `SIGINT`/`SIGTERM` to block new tasks and wait for running workers to finish safely before exiting.
- **Anti-Fingerprinting**: Native integration with `playwright-extra` and `stealth` plugins to bypass Cloudflare and other WAFs.
- **In-Memory Asset Caching**: Intercepts and caches static assets (JS, CSS, Fonts, Images) using a built-in LRU cache to drastically reduce bandwidth and speed up page loads.

## 📦 Installation

```bash
npm install @iss-ai/browser-pool playwright
```

_Optional Dependencies:_
For Stealth mode and Redis Distributed Queue, you will also need:

```bash
npm install playwright-extra puppeteer-extra-plugin-stealth ioredis
```

## 🚀 Quick Start

```typescript
import { BrowserPool } from '@iss-ai/browser-pool';

const pool = new BrowserPool({
  browserType: 'chromium',
  maxWorkers: 5,
  taskTimeoutMs: 30000,
  autoGracefulShutdown: true, // Safely wait for tasks on Ctrl+C
});

// Register a scraping action
pool.registerAction('scrape-title', async (worker, url: string) => {
  const { page } = worker;
  await page.goto(url);
  return await page.title();
});

// Execute the task
async function run() {
  const handler = pool.actionHandlers.get('scrape-title');
  const title = await pool.execute(worker => handler(worker, 'https://example.com'));
  console.log('Title:', title);
}

run();
```

## 🌐 Distributed Scraping (Redis)

Just pass your Redis URL, and `@iss-ai/browser-pool` automatically upgrades to a distributed architecture.
Workers across different servers will compete for tasks pushed via `pool.dispatch()`.

```typescript
const pool = new BrowserPool({
  maxWorkers: 10,
  redisUrl: 'redis://127.0.0.1:6379',
  redisReliableMode: true, // Enables BRPOPLPUSH At-Least-Once delivery
});

// Dispatch a task to the global Redis cluster (Fire & Forget)
await pool.dispatch('scrape-title', 'https://example.com');
```

## 📚 Documentation

For a comprehensive API reference and more than 15 advanced usage examples (including Event Emitters, Pre-warming, Asset Blocking, and Stealth configurations), please refer to the [Full API Documentation](./docs/api/BrowserPool.md).

## 📄 License

MIT
