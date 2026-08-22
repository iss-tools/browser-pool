import { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright';

export class Worker {
  public browser?: Browser;
  public persistentContext?: BrowserContext;
  public context: BrowserContext | null = null;
  public page: Page | null = null;
  public healthy = true;

  constructor(browserOrContext: Browser | BrowserContext, isPersistent = false) {
    if (isPersistent) {
      this.persistentContext = browserOrContext as BrowserContext;
      this.context = this.persistentContext;
    } else {
      this.browser = browserOrContext as Browser;
    }
  }

  async init(storageState?: any, contextOptions?: BrowserContextOptions, blockAssets?: string[]) {
    if (this.browser) {
      if (this.context) {
        await this.destroyContext();
      }
      try {
        const mergedOptions: BrowserContextOptions = { ...contextOptions, storageState };
        this.context = await this.browser.newContext(mergedOptions);
        this.page = await this.context.newPage();
        await this.setupBlockAssets(blockAssets);
        this.setupListeners();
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
        await this.setupBlockAssets(blockAssets);
        this.setupListeners();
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

  private async setupBlockAssets(blockAssets?: string[]) {
    if (!this.page || !blockAssets || blockAssets.length === 0) return;
    await this.page.route('**/*', route => {
      const type = route.request().resourceType();
      if (blockAssets.includes(type)) {
        route.abort().catch(() => {});
      } else {
        route.continue().catch(() => {});
      }
    });
  }

  /**
   * Resets the worker context to ensure isolation for the next task.
   * If not persistent, we close the current context and create a new one to clear cookies/cache.
   * If persistent, we just create a new page.
   */
  async reset(storageState?: any, contextOptions?: BrowserContextOptions, blockAssets?: string[]) {
    await this.init(storageState, contextOptions, blockAssets);
  }

  isHealthy(): boolean {
    return this.healthy && this.context !== null && this.page !== null && !this.page.isClosed();
  }

  private async destroyContext() {
    try {
      if (this.context && this.browser) {
        await this.context.close();
      }
    } catch (e) {
      console.log(e);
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
