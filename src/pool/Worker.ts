import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright';

export class Worker {
  public browser?: Browser;
  public persistentContext?: BrowserContext;
  public context: BrowserContext | null = null;
  public page: Page | null = null;
  public healthy = true;
  /** Whether this worker has already executed at least one task since its last init/reset */
  public isDirty = false;
  private static memoryCache = new Map<string, { body: Buffer; contentType: string }>();

  constructor(browserOrContext: Browser | BrowserContext, isPersistent = false) {
    if (isPersistent) {
      this.persistentContext = browserOrContext as BrowserContext;
      this.context = this.persistentContext;
    } else {
      this.browser = browserOrContext as Browser;
    }
  }

  async init(
    storageState?: any,
    contextOptions?: BrowserContextOptions,
    blockAssets?: string[],
    cacheAssets?: boolean,
    strictIsolation: boolean = true
  ) {
    if (this.browser) {
      if (this.context && strictIsolation) {
        await this.destroyContext();
      }
      try {
        if (!this.context) {
          const mergedOptions: BrowserContextOptions = { ...contextOptions, storageState };
          this.context = await this.browser.newContext(mergedOptions);
        } else {
          // 极速软隔离模式：复用 Context，仅关页面，按需清理 Cookie
          if (this.page && !this.page.isClosed()) {
            await this.page.close().catch(() => {});
          }
          if (!storageState) {
            await this.context.clearCookies().catch(() => {});
          }
        }
        this.page = await this.context.newPage();
        await this.setupBlockAssets(blockAssets, cacheAssets);
        this.setupListeners();
        this.isDirty = false;
      } catch (e) {
        this.healthy = false;
        throw e;
      }
    } else if (this.persistentContext) {
      try {
        if (this.page && !this.page.isClosed()) {
          await this.page.close().catch(() => {});
        }
        this.page = await this.persistentContext.newPage();
        await this.setupBlockAssets(blockAssets, cacheAssets);
        this.setupListeners();
        this.isDirty = false;
      } catch (e) {
        this.healthy = false;
        throw e;
      }
    }
  }

  private setupListeners() {
    if (!this.page) return;
    this.page.on('crash', () => {
      this.healthy = false;
    });
    this.page.on('close', () => {
      this.healthy = false;
    });
    this.healthy = true;
  }

  private async setupBlockAssets(blockAssets?: string[], cacheAssets?: boolean) {
    if (!this.page) return;
    if ((!blockAssets || blockAssets.length === 0) && !cacheAssets) return;

    await this.page.route('**/*', async route => {
      const req = route.request();
      const type = req.resourceType();

      if (blockAssets && blockAssets.includes(type)) {
        await route.abort().catch(() => {});
        return;
      }

      if (
        cacheAssets &&
        req.method() === 'GET' &&
        ['script', 'stylesheet', 'image', 'font'].includes(type)
      ) {
        const url = req.url();
        if (Worker.memoryCache.has(url)) {
          const cached = Worker.memoryCache.get(url)!;
          await route
            .fulfill({
              body: cached.body,
              contentType: cached.contentType,
            })
            .catch(() => {});
          return;
        } else {
          try {
            const response = await route.fetch();
            const body = await response.body();
            const contentType = response.headers()['content-type'] || '';

            // 防止内存泄露，简单的 LRU 驱逐策略 (限制最多 500 个文件缓存)
            if (Worker.memoryCache.size >= 500) {
              const firstKey = Worker.memoryCache.keys().next().value;
              Worker.memoryCache.delete(firstKey!);
            }

            Worker.memoryCache.set(url, { body, contentType });
            await route
              .fulfill({
                response,
                body,
              })
              .catch(() => {});
            return;
          } catch {
            await route.continue().catch(() => {});
            return;
          }
        }
      }

      await route.continue().catch(() => {});
    });
  }

  /**
   * Resets the worker context to ensure isolation for the next task.
   * If not persistent, we close the current context and create a new one to clear cookies/cache.
   * If persistent, we just create a new page.
   */
  async reset(
    storageState?: any,
    contextOptions?: BrowserContextOptions,
    blockAssets?: string[],
    cacheAssets?: boolean,
    strictIsolation: boolean = true
  ) {
    await this.init(storageState, contextOptions, blockAssets, cacheAssets, strictIsolation);
  }

  isHealthy(): boolean {
    return this.healthy && this.context !== null && this.page !== null && !this.page.isClosed();
  }

  private async destroyContext() {
    try {
      if (this.context && this.browser) {
        await this.context.close();
      }
    } catch {
      // Ignore context close errors during cleanup
    } finally {
      if (this.browser) this.context = null;
      this.page = null;
    }
  }

  async destroy() {
    this.healthy = false;
    await this.destroyContext();
  }
}
