# BrowserPool 浏览器任务池

`BrowserPool` 是一个用于管理和调度无头浏览器（Headless Browser）资源的高效任务池，基于 [Playwright](https://playwright.dev/) 实现。它专门为高并发爬虫、自动化测试、AI 会话调度等场景设计，支持多工作节点（Worker）复用、超时控制、状态隔离、持久化用户状态以及动态适配不同的浏览器内核（如 Chromium, Camoufox 等）。

---

## 主要特性

1. **高并发与复用**：预启动和复用多个浏览器 Worker，避免频繁开启和关闭浏览器进程带来的资源消耗。
2. **多内核支持**：原生支持 Playwright 提供的 Chromium、Firefox、Webkit，并支持通过配置动态加载专门为反爬优化的 `camoufox` 引擎。
3. **状态隔离与持久化**：
   - **极致隔离（默认）**：每个任务执行前会自动重置隐身上下文，确保任务之间数据（Cookies/LocalStorage）互不污染。
   - **状态注入**：支持通过 `storageState` 为所有隔离的任务注入相同的账号 Cookies。
   - **持久化模式**：支持通过 `userDataDir` 绑定本地文件夹，自动保存和维持扫码登录等持久化状态。
4. **异常容灾**：自动监测 Worker 内页面的崩溃或超时。当发生异常时，会自动销毁该节点并在后台无缝替换为健康的新 Worker。

---

## 接口说明 (API Reference)

### 1. `BrowserPoolOptions` 配置接口

在创建 `BrowserPool` 时传入的配置参数：

```typescript
export interface BrowserPoolOptions {
  /** 并发工作节点 (页面) 数量，默认为 2 */
  maxWorkers?: number;

  /** 浏览器引擎类型: 'chromium', 'firefox', 'webkit' 或是 'camoufox'，默认为 'chromium' */
  browserType?: 'chromium' | 'firefox' | 'webkit' | 'camoufox';

  /** 传递给底层引擎的启动参数 (等价于 Playwright 的 LaunchOptions) */
  launchOptions?: LaunchOptions;

  /** 单个任务执行的最大超时时间（毫秒），超时将强制中断任务并重建 Worker，默认 30000ms */
  taskTimeoutMs?: number;

  /** 等待空闲 Worker 的最大排队超时时间（毫秒），默认 60000ms */
  acquireTimeoutMs?: number;

  /**
   * 可选：持久化用户数据目录。
   * 指定后，浏览器会像真实浏览器一样记住你的所有 Cookie、本地存储和偏好设置。
   * 注意：开启此模式后，多 Worker 之间将共享 Cookie 状态，不再保持强隔离。
   */
  userDataDir?: string;

  /**
   * 可选：状态注入文件路径或 JSON 对象。
   * 在使用无痕强隔离模式时，可指定提前保存好的 Cookie 状态文件，使任务以登录状态执行。
   */
  storageState?: string | { cookies: any[]; origins: any[] };
}
```

### 2. `BrowserPool` 类

#### `constructor(options?: BrowserPoolOptions)`

构造函数，实例化浏览器任务池。此时不会立即启动浏览器进程。

#### `async init(): Promise<void>`

初始化连接池。拉起浏览器引擎，并创建指定数量（`maxWorkers`）的空闲 Worker。一般无需手动调用，在第一次执行 `execute` 时会自动触发。

#### `async execute<T>(task: (worker: Worker) => Promise<T>): Promise<T>`

将任务派发给任务池，排队等待空闲的 Worker 并执行。

- **参数**: `task` 为回调函数，接收一个当前分配给该任务的健康 `Worker` 对象。
- **返回值**: 返回该任务回调中最终执行完成并返回的结果。
- **超时机制**: 受 `acquireTimeoutMs` (排队超时) 和 `taskTimeoutMs` (执行超时) 双重控制。

#### `async destroy(): Promise<void>`

销毁并关闭连接池，彻底终止底层浏览器进程，清空排队队列并拒绝所有正在排队的任务。

---

## 使用示例

### 示例 1: 基础无痕并发（强隔离，不带 Cookie）

适用于需要完全干净的运行环境、无需账号登录的场景。

```typescript
import { BrowserPool } from './src/pool/BrowserPool';

async function main() {
  const pool = new BrowserPool({
    maxWorkers: 3,
    browserType: 'chromium', // 使用默认内核
    launchOptions: { headless: true },
  });

  // 并发派发 3 个独立任务
  const results = await Promise.all([
    pool.execute(async worker => {
      await worker.page!.goto('https://example.com/1');
      return worker.page!.title();
    }),
    pool.execute(async worker => {
      await worker.page!.goto('https://example.com/2');
      return worker.page!.title();
    }),
    pool.execute(async worker => {
      await worker.page!.goto('https://example.com/3');
      return worker.page!.title();
    }),
  ]);

  console.log('Results:', results);
  await pool.destroy();
}
```

### 示例 2: 使用 Camoufox 与状态注入（带 Cookie 但互相隔离）

适用于需要使用高级反爬引擎，并且多个并发任务都需要携带预先登录好的 Cookie。

```typescript
import { BrowserPool } from './src/pool/BrowserPool';

async function main() {
  const pool = new BrowserPool({
    maxWorkers: 2,
    browserType: 'camoufox', // 动态加载 camoufox-js，强化反反爬能力
    storageState: './cookies.json', // 注入提前保存的登录状态文件
    launchOptions: { headless: false },
  });

  await pool.execute(async worker => {
    // 此时的 worker.page 已经携带了 cookies.json 中的登录态，但不会污染其他并发任务
    await worker.page!.goto('https://google.com');
    // 执行操作...
  });

  await pool.destroy();
}
```

### 示例 3: 持久化目录模式（共享状态，自动记录登录）

最简单的人工辅助模式：像日常浏览器一样，第一次打开时可人工干预扫码登录，后续所有的重启和执行都会持久化保留这个登录状态。所有任务共享相同的登录账号。

```typescript
import { BrowserPool } from './src/pool/BrowserPool';

async function main() {
  const pool = new BrowserPool({
    maxWorkers: 1, // 这种模式下通常配置为 1 做队列处理即可
    userDataDir: './user_data_profile', // 指定一个本地文件夹存放持久化数据
    launchOptions: { headless: false }, // 必须显示浏览器，以便人类进行扫码/点击确认
  });

  await pool.execute(async worker => {
    await worker.page!.goto('https://google.com');
    // 如果没有登录，你可以在这里通过 await worker.page.waitForTimeout(60000) 给自己扫码时间
    // 一旦扫码成功，所有的缓存、Session 都会永久保留在 './user_data_profile' 中
  });
}
```

### 示例 4: 配置代理 (Proxy)

无论是 `chromium`, `firefox` 还是 `camoufox` 引擎，代理的配置方式都是一致的，直接在 `launchOptions` 中传入 `proxy` 即可。

```typescript
const pool = new BrowserPool({
  maxWorkers: 1,
  browserType: 'chromium',
  launchOptions: {
    proxy: {
      server: 'http://myproxy.com:3128',
      username: 'my_username',
      password: 'my_password',
    },
  },
});
```

### 示例 5: 加载扩展插件 (Extensions)

#### Chromium 引擎 (推荐)

支持通过 `args` 参数直接加载本地未打包的扩展。**注意：必须配置持久化目录(`userDataDir`) 并且通常需要关闭无头模式。**

```typescript
import path from 'path';

const pathToExtension = path.join(__dirname, 'my-chrome-extension');

const pool = new BrowserPool({
  maxWorkers: 1,
  userDataDir: './user_data_profile',
  launchOptions: {
    headless: false,
    args: [`--disable-extensions-except=${pathToExtension}`, `--load-extension=${pathToExtension}`],
  },
});
```

#### Firefox / Camoufox 引擎

由于 Playwright 对 Firefox 扩展原生支持有限，不支持动态命令行加载。如果必须在 Firefox 引擎中使用插件，推荐使用 **预配置 Profile (用户目录) 方案**：

1. 手动打开正常的 Firefox/Camoufox。
2. 建立一个固定的 Profile，并在其中手动安装好需要的 `.xpi` 插件。
3. 在代码的 `userDataDir` 中指定这个已经安装好插件的 Profile 目录。

```typescript
const pool = new BrowserPool({
  browserType: 'camoufox',
  userDataDir: './my_preconfigured_firefox_profile', // 指向你预先配置好的目录
  launchOptions: {
    headless: false,
  },
});
```

### 示例 6: 深层特征与 IP 指纹隔离 (Context Isolation)

如果需要防止 IP 和设备特征被封禁，你可以提供 `getContextOptions` 方法。非持久化模式下，每次创建新的并发 Worker 时，都会调用此方法动态注入一套全新的环境指纹（包括代理 IP、User-Agent、分辨率、语言等）。

```typescript
const pool = new BrowserPool({
  maxWorkers: 5,
  // 动态返回一套全新的浏览器指纹，让并发的每个 Worker 都是完全独立的真实设备
  getContextOptions: async () => {
    return {
      proxy: { server: await fetchMyProxyIpFromProvider() },
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36...', // 随机 UA
      viewport: { width: 1920, height: 1080 }, // 随机分辨率
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
    };
  },
});
```

_注意：该功能在配置了 `userDataDir`（持久化模式）时由于强制环境共享，将不起作用。_

### 示例 7: 任务自动重试与优先级队列 (Task Retry & Priority)

在执行不稳定网络环境的爬取任务时，可以使用重试和优先级控制。

```typescript
// 提交一个高优先级、最多重试3次的任务
pool
  .execute(
    async worker => {
      await worker.page!.goto('https://example.com/unstable-page');
      // ... 其他操作
    },
    {
      retries: 3, // 失败最多自动重试3次
      retryDelayMs: 2000, // 每次重试前间隔2秒
      priority: 10, // 优先级（数字越大越优先出队执行）
    }
  )
  .then(res => {
    console.log('执行成功', res);
  })
  .catch(err => {
    console.error('重试3次依然失败', err);
  });
```

### 示例 8: 按需拉起与弹性缩容 (Lazy Init & Auto Scaling)

通过配置弹性参数，可以避免启动时占用大量空闲内存。

```typescript
const pool = new BrowserPool({
  minWorkers: 1, // 初始化时只拉起 1 个 Worker 待命
  maxWorkers: 10, // 任务高峰期，最多自动扩容到 10 个并发 Worker
  idleTimeoutMs: 60000, // 当 Worker 闲置超过 60 秒且当前 Worker 数大于 minWorkers 时，自动销毁释放资源
});
```

### 示例 9: 自动资源拦截加速 (Asset Blocking)

如果你只关心页面数据而不需要渲染图片或样式，可以通过内置的 `blockAssets` 极大提升页面加载速度和节省带宽。

```typescript
const pool = new BrowserPool({
  maxWorkers: 3,
  // 框架层自动注入 page.route，拦截并中止这几类请求
  blockAssets: ['image', 'stylesheet', 'media', 'font'],
});
```

### 示例 10: 智能预热池 (Warm-up Buffer)

如果你的业务对请求响应时间要求极高，开启预热池可以提前在后台启动空闲浏览器页签。当新任务到达时可以达到 **0ms** 启动延时。

```typescript
const pool = new BrowserPool({
  maxWorkers: 10,
  preWarmBuffer: 2, // 只要系统内的空闲 Worker 数量少于 2，且未达到 maxWorkers 限制，就会在后台自动创建新的 Worker 待命
});
```

### 示例 11: 分布式架构 Action (Pub/Sub Pattern)

`BrowserPool` 支持注册跨机器的分布式任务。你可以通过向 `registerAction` 注册处理器，并使用 `dispatch` 发送 JSON 格式的任务载荷，这完美兼容外挂式的 Redis 或 MQ。如果不外挂任何 MQ，默认会在单机内存中运行，与 `execute` 的行为一致。

```typescript
// 1. 预先注册 Action 处理器
pool.registerAction('scrape_page', async (worker, payload: { url: string }) => {
  await worker.page!.goto(payload.url);
  return await worker.page!.title();
});

// 2. 派发任务 (单机环境下会返回执行结果，分布式环境下会立即压入 MQ)
const result = await pool.dispatch(
  'scrape_page',
  { url: 'https://example.com' },
  {
    priority: 10, // 同样支持优先级等选项
  }
);
console.log(result);
```

**如何外挂真实的 Redis/MQ 队列：**
你需要实现 `IDistributedQueueProvider` 接口，并在初始化时传入。这样 `dispatch` 会把数据推到 Redis，而 Pool 会在后台变成消费者。

```typescript
import { IDistributedQueueProvider, DistributedJob } from 'browser-pool';

class RedisQueueProvider implements IDistributedQueueProvider {
  async pushJob<P>(job: DistributedJob<P>) {
    await redis.lpush('browser:queue', JSON.stringify(job)); // 压入队列
  }

  async consume(handler: (job: DistributedJob<any>) => Promise<void>) {
    while (true) {
      // 阻塞式弹出任务
      const data = await redis.brpop('browser:queue', 0);
      const job = JSON.parse(data[1]);
      await handler(job); // 丢给 Pool 执行对应的 Action
    }
  }
}

const pool = new BrowserPool({
  distributedQueueProvider: new RedisQueueProvider(),
});
```

### 示例 12: 无头环境终极隐身伪装 (Stealth Plugin)

原生的 Chromium 容易被 Cloudflare 等盾牌识别。如果开启 `stealth`，框架会在底层自动集成 `playwright-extra` 和 `puppeteer-extra-plugin-stealth` 进行指纹擦除（需确保项目安装了这两个依赖）。

```typescript
const pool = new BrowserPool({
  browserType: 'chromium',
  stealth: true, // 启动 Stealth 反检测机制
});
```

### 示例 13: 全局生命周期与监控事件流 (EventEmitter)

`BrowserPool` 继承了原生的 `EventEmitter`，你可以轻松外挂各类监控探针或日志采集系统。

```typescript
pool.on('worker:created', worker => console.log('新 Worker 上线'));
pool.on('worker:zombie', worker => console.warn('检测到无响应的僵尸进程!'));
pool.on('task:success', (task, result) => console.log('任务爬取成功', result));
pool.on('task:fail', (task, error) => console.error('任务彻底失败', error));
pool.on('pool:exhausted', () => console.log('队列所有任务已清空'));
```

### 示例 14: 静态请求拦截与内存级加速 (Asset In-Memory Cache)

爬取不同页面时常常需要加载同样的公共库（如 jQuery / Vue 等）。配合资源拦截功能，你可以开启 `cacheAssets`。

```typescript
const pool = new BrowserPool({
  // 首个页面下载静态文件后，会存入 LRU 内存缓存。后续其他并发请求直接 0ms 拦截返回，不走网络！
  cacheAssets: true,
  blockAssets: ['image', 'media'], // 依然阻断图片和视频
});
```

### 示例 15: 全局防封并发限流锁 (Global Rate Limiting)

为了避免池子因为空闲 Worker 太多而造成瞬时高并发被目标网站封 IP，可以设置严格的请求间隔。

```typescript
const pool = new BrowserPool({
  maxWorkers: 20,
  // 无论有多少个 Worker 闲置待命，向网站派发任务的时间间隔至少为 2000 毫秒
  delayBetweenTasksMs: 2000,
});
```

### 示例 16: 僵尸进程健康度探针 (Zombie Health Check)

针对爬虫代码因未知的异步错误卡死、内存泄露或无限阻塞等“假死”情况，框架提供自带的心跳扫描。

```typescript
const pool = new BrowserPool({
  // 每 30 秒巡查一次，向空闲 Worker 发送 evaluate('1')。
  // 若 3 秒未响应，主动判定为僵尸，将其猎杀并重建全新的 Worker 替补！
  healthCheckIntervalMs: 30000,
});
```
