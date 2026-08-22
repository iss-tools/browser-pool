import { Browser, BrowserContext, LaunchOptions, BrowserContextOptions } from 'playwright';
import { Worker } from './Worker';

export interface BrowserPoolOptions {
  /** Number of concurrent workers (pages) */
  maxWorkers?: number;
  /** Minimum number of workers to keep idle (default: 0) */
  minWorkers?: number;
  /** Browser engine type: 'chromium', 'firefox', 'webkit', or 'camoufox' (default: 'chromium') */
  browserType?: 'chromium' | 'firefox' | 'webkit' | 'camoufox';
  /** Playwright launch options */
  launchOptions?: LaunchOptions;
  /** Task execution timeout in ms (default: 30000) */
  taskTimeoutMs?: number;
  /** Timeout for acquiring a free worker in ms (default: 60000) */
  acquireTimeoutMs?: number;
  /** Idle timeout to destroy workers when above minWorkers (default: 60000) */
  idleTimeoutMs?: number;
  /** Optional: Persistent user data directory (disables strict isolation between workers) */
  userDataDir?: string;
  /** Optional: State to inject (cookies/localStorage) for isolated contexts */
  storageState?: string | { cookies: any[]; origins: any[] };
  /** Dynamic context options resolver */
  getContextOptions?: () => BrowserContextOptions | Promise<BrowserContextOptions>;
  /** Resource types to block automatically */
  blockAssets?: ('image' | 'stylesheet' | 'media' | 'font' | 'script' | 'document')[];
}

export interface ExecuteOptions {
  retries?: number;
  retryDelayMs?: number;
  priority?: number;
}

type TaskFunction<T> = (worker: Worker) => Promise<T>;

interface TaskQueueItem<T> {
  task: TaskFunction<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: any) => void;
  timeoutId: NodeJS.Timeout;
  options: ExecuteOptions;
  currentAttempt: number;
}

export class BrowserPool {
  private browser: Browser | null = null;
  private browserContext: BrowserContext | null = null;
  private options: Required<BrowserPoolOptions>;
  private workers: Worker[] = [];
  private idleWorkers: Worker[] = [];
  private workerIdleTimers = new Map<Worker, NodeJS.Timeout>();
  private taskQueue: TaskQueueItem<any>[] = [];
  private isInitializing = false;
  private initPromise: Promise<void> | null = null;
  private isDestroyed = false;

  constructor(options: BrowserPoolOptions = {}) {
    this.options = {
      maxWorkers: options.maxWorkers || 2,
      minWorkers: options.minWorkers || 0,
      browserType: options.browserType || 'chromium',
      launchOptions: options.launchOptions || {},
      taskTimeoutMs: options.taskTimeoutMs || 30000,
      acquireTimeoutMs: options.acquireTimeoutMs || 60000,
      idleTimeoutMs: options.idleTimeoutMs || 60000,
      userDataDir: options.userDataDir as any,
      storageState: options.storageState as any,
      getContextOptions: options.getContextOptions as any,
      blockAssets: options.blockAssets as any,
    };

    if (this.options.userDataDir && this.options.maxWorkers > 1) {
      console.warn(
        '[BrowserPool] Warning: userDataDir is set with maxWorkers > 1. All concurrent tasks will share the same context/login state.'
      );
    }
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

      // Create initial workers up to minWorkers
      for (let i = 0; i < this.options.minWorkers; i++) {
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

    let contextOptions: BrowserContextOptions | undefined;
    if (this.options.getContextOptions && !this.options.userDataDir) {
      contextOptions = await this.options.getContextOptions();
    }

    await worker.init(this.options.storageState, contextOptions, this.options.blockAssets);
    this.workers.push(worker);
    this.markWorkerIdle(worker);
  }

  private markWorkerIdle(worker: Worker) {
    if (this.isDestroyed || !worker.isHealthy()) return;
    this.idleWorkers.push(worker);

    if (this.workers.length > this.options.minWorkers) {
      const timer = setTimeout(async () => {
        if (this.idleWorkers.includes(worker) && this.workers.length > this.options.minWorkers) {
          this.idleWorkers = this.idleWorkers.filter(w => w !== worker);
          this.workers = this.workers.filter(w => w !== worker);
          await worker.destroy().catch(() => {});
        }
        this.workerIdleTimers.delete(worker);
      }, this.options.idleTimeoutMs);
      this.workerIdleTimers.set(worker, timer);
    }
    this.processQueue();
  }

  private claimIdleWorker(): Worker | undefined {
    if (this.idleWorkers.length === 0) return undefined;

    const worker = this.idleWorkers.shift()!;
    const timer = this.workerIdleTimers.get(worker);
    if (timer) {
      clearTimeout(timer);
      this.workerIdleTimers.delete(worker);
    }
    return worker;
  }

  /**
   * Replace a dead/crashed worker with a new one
   */
  private async replaceWorker(oldWorker: Worker) {
    // Remove from pools
    this.workers = this.workers.filter(w => w !== oldWorker);
    this.idleWorkers = this.idleWorkers.filter(w => w !== oldWorker);
    const timer = this.workerIdleTimers.get(oldWorker);
    if (timer) {
      clearTimeout(timer);
      this.workerIdleTimers.delete(oldWorker);
    }
    await oldWorker.destroy().catch(() => {});

    if (!this.isDestroyed) {
      await this.createWorker();
    }
  }

  /**
   * Execute a task using a free worker.
   * @param task A function that receives a worker and returns a promise.
   * @param options Execution options like retries and priority
   */
  async execute<T>(task: TaskFunction<T>, options: ExecuteOptions = {}): Promise<T> {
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

      this.taskQueue.push({
        task,
        resolve,
        reject,
        timeoutId,
        options: { retries: 0, priority: 0, retryDelayMs: 0, ...options },
        currentAttempt: 1,
      });

      // Sort by priority descending
      this.taskQueue.sort((a, b) => b.options.priority! - a.options.priority!);

      // Try to dynamically scale up if needed
      if (
        this.idleWorkers.length === 0 &&
        this.workers.length < this.options.maxWorkers &&
        !this.isInitializing
      ) {
        this.createWorker().catch(console.error);
      }

      this.processQueue();
    });
  }

  private async processQueue() {
    if (this.isDestroyed || this.taskQueue.length === 0) {
      return;
    }

    const worker = this.claimIdleWorker();
    if (!worker) return;

    // Get the next task (already sorted by priority)
    const queueItem = this.taskQueue.shift();
    if (!queueItem) {
      this.markWorkerIdle(worker);
      return;
    }

    clearTimeout(queueItem.timeoutId);

    let taskTimeoutId: NodeJS.Timeout | null = null;
    try {
      // Task execution with timeout
      const executePromise = async () => {
        // Reset worker context before task to ensure isolation
        let contextOptions: BrowserContextOptions | undefined;
        if (this.options.getContextOptions && !this.options.userDataDir) {
          contextOptions = await this.options.getContextOptions();
        }
        await worker.reset(this.options.storageState, contextOptions, this.options.blockAssets);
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
      // Handle retry
      if (queueItem.options.retries! > 0) {
        queueItem.options.retries! -= 1;
        queueItem.currentAttempt += 1;

        // Re-queue task after delay
        const delay = queueItem.options.retryDelayMs || 0;
        setTimeout(() => {
          if (this.isDestroyed) {
            queueItem.reject(new Error('Pool destroyed'));
            return;
          }
          queueItem.timeoutId = setTimeout(() => {
            const index = this.taskQueue.findIndex(item => item.resolve === queueItem.resolve);
            if (index !== -1) this.taskQueue.splice(index, 1);
            queueItem.reject(
              new Error(
                `Acquire timeout: Could not get a free worker within ${this.options.acquireTimeoutMs}ms`
              )
            );
          }, this.options.acquireTimeoutMs);

          this.taskQueue.push(queueItem);
          this.taskQueue.sort((a, b) => b.options.priority! - a.options.priority!);
          this.processQueue();
        }, delay);
      } else {
        queueItem.reject(error);
      }

      // If the error was a timeout or browser crash, we might need to recycle the worker
      if (
        error instanceof Error &&
        (error.message.includes('Task timeout') ||
          error.message.includes('Target closed') ||
          !worker.isHealthy())
      ) {
        await this.replaceWorker(worker);
        return; // replaceWorker will call createWorker -> markWorkerIdle -> processQueue
      }
    } finally {
      if (taskTimeoutId) clearTimeout(taskTimeoutId);

      // Return worker to pool if still healthy
      if (this.workers.includes(worker) && worker.isHealthy()) {
        this.markWorkerIdle(worker);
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

    for (const timer of this.workerIdleTimers.values()) {
      clearTimeout(timer);
    }
    this.workerIdleTimers.clear();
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
