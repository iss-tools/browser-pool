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
