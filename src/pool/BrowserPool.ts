import { Browser, BrowserContext, LaunchOptions } from 'playwright';
import { Worker } from './Worker';

export interface BrowserPoolOptions {
  /** Number of concurrent workers (pages) */
  maxWorkers?: number;
  /** Browser engine type: 'chromium', 'firefox', 'webkit', or 'camoufox' (default: 'chromium') */
  browserType?: 'chromium' | 'firefox' | 'webkit' | 'camoufox';
  /** Playwright launch options */
  launchOptions?: LaunchOptions;
  /** Task execution timeout in ms (default: 30000) */
  taskTimeoutMs?: number;
  /** Timeout for acquiring a free worker in ms (default: 60000) */
  acquireTimeoutMs?: number;
  /** Optional: Persistent user data directory (disables strict isolation between workers) */
  userDataDir?: string;
  /** Optional: State to inject (cookies/localStorage) for isolated contexts */
  storageState?: string | { cookies: any[]; origins: any[] };
}

type TaskFunction<T> = (worker: Worker) => Promise<T>;

interface TaskQueueItem<T> {
  task: TaskFunction<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: any) => void;
  timeoutId: NodeJS.Timeout;
}

export class BrowserPool {
  private browser: Browser | null = null;
  private browserContext: BrowserContext | null = null;
  private options: Required<BrowserPoolOptions>;
  private workers: Worker[] = [];
  private idleWorkers: Worker[] = [];
  private taskQueue: TaskQueueItem<any>[] = [];
  private isInitializing = false;
  private initPromise: Promise<void> | null = null;
  private isDestroyed = false;

  constructor(options: BrowserPoolOptions = {}) {
    this.options = {
      maxWorkers: options.maxWorkers || 2,
      browserType: options.browserType || 'chromium',
      launchOptions: options.launchOptions || {},
      taskTimeoutMs: options.taskTimeoutMs || 30000,
      acquireTimeoutMs: options.acquireTimeoutMs || 60000,
      userDataDir: options.userDataDir as any,
      storageState: options.storageState as any,
    };
  }

  /**
   * Initialize the browser and worker pool.
   */
  async init() {
    if (this.isDestroyed) throw new Error('Pool is destroyed');
    if (this.initPromise) return this.initPromise;

    this.isInitializing = true;
    this.initPromise = (async () => {
      const type = this.options.browserType;
      let engine: any;

      if (type === 'camoufox') {
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore - Dynamically import camoufox-js so it doesn't break if not installed
        engine = await import('camoufox-js');
      } else {
        const pw = await import('playwright');
        engine = pw[type] || pw.chromium;
      }

      if (this.options.userDataDir) {
        this.browserContext = await engine.launchPersistentContext(
          this.options.userDataDir,
          this.options.launchOptions
        );
      } else {
        this.browser = await engine.launch(this.options.launchOptions);
      }

      // Create initial workers
      for (let i = 0; i < this.options.maxWorkers; i++) {
        await this.createWorker();
      }
      this.isInitializing = false;
    })();

    return this.initPromise;
  }

  private async createWorker() {
    if (!this.browser && !this.browserContext) return;

    const worker = this.browserContext
      ? new Worker(this.browserContext, true)
      : new Worker(this.browser!);

    await worker.init(this.options.storageState);
    this.workers.push(worker);
    this.idleWorkers.push(worker);
    this.processQueue();
  }

  /**
   * Replace a dead/crashed worker with a new one
   */
  private async replaceWorker(oldWorker: Worker) {
    // Remove from pools
    this.workers = this.workers.filter(w => w !== oldWorker);
    this.idleWorkers = this.idleWorkers.filter(w => w !== oldWorker);
    await oldWorker.destroy().catch(() => {});

    if (!this.isDestroyed) {
      await this.createWorker();
    }
  }

  /**
   * Execute a task using a free worker.
   * @param task A function that receives a worker and returns a promise.
   */
  async execute<T>(task: TaskFunction<T>): Promise<T> {
    if (this.isDestroyed) throw new Error('Pool is destroyed');
    if (!this.browser && !this.isInitializing) {
      await this.init();
    }

    return new Promise<T>((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        // Remove from queue if it times out while waiting
        const index = this.taskQueue.findIndex(item => item.resolve === resolve);
        if (index !== -1) {
          this.taskQueue.splice(index, 1);
        }
        reject(
          new Error(
            `Acquire timeout: Could not get a free worker within ${this.options.acquireTimeoutMs}ms`
          )
        );
      }, this.options.acquireTimeoutMs);

      this.taskQueue.push({ task, resolve, reject, timeoutId });
      this.processQueue();
    });
  }

  private async processQueue() {
    if (this.isDestroyed || this.taskQueue.length === 0 || this.idleWorkers.length === 0) {
      return;
    }

    // Get the next task and worker
    const queueItem = this.taskQueue.shift();
    const worker = this.idleWorkers.shift();

    if (!queueItem || !worker) return;

    clearTimeout(queueItem.timeoutId);

    let taskTimeoutId: NodeJS.Timeout | null = null;
    try {
      // Task execution with timeout
      const executePromise = async () => {
        // Reset worker context before task to ensure isolation
        await worker.reset(this.options.storageState);
        return queueItem.task(worker);
      };

      const timeoutPromise = new Promise<never>((_, reject) => {
        taskTimeoutId = setTimeout(() => {
          reject(new Error(`Task timeout: Exceeded ${this.options.taskTimeoutMs}ms`));
        }, this.options.taskTimeoutMs);
      });

      const result = await Promise.race([executePromise(), timeoutPromise]);
      queueItem.resolve(result);
    } catch (error) {
      queueItem.reject(error);
      // If the error was a timeout or browser crash, we might need to recycle the worker
      if (
        error instanceof Error &&
        (error.message.includes('Task timeout') ||
          error.message.includes('Target closed') ||
          !worker.isHealthy())
      ) {
        await this.replaceWorker(worker);
        return; // replaceWorker will call processQueue
      }
    } finally {
      if (taskTimeoutId) clearTimeout(taskTimeoutId);

      // Return worker to pool if still healthy
      if (this.workers.includes(worker) && worker.isHealthy()) {
        this.idleWorkers.push(worker);
        this.processQueue();
      }
    }
  }

  /**
   * Destroy the pool and all browsers
   */
  async destroy() {
    this.isDestroyed = true;
    this.taskQueue.forEach(item => {
      clearTimeout(item.timeoutId);
      item.reject(new Error('Pool destroyed'));
    });
    this.taskQueue = [];
    this.idleWorkers = [];

    await Promise.all(this.workers.map(w => w.destroy()));
    this.workers = [];

    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
    }
    if (this.browserContext) {
      await this.browserContext.close().catch(() => {});
      this.browserContext = null;
    }
    this.initPromise = null;
  }
}
