import { Browser, BrowserContext, LaunchOptions, BrowserContextOptions } from 'playwright';
import { EventEmitter } from 'events';
import type { RedisOptions } from 'ioredis';
import { Worker } from './Worker';
import {
  IQueueProvider,
  MemoryQueueProvider,
  TaskQueueItem,
  TaskFunction,
  IDistributedQueueProvider,
  ActionHandler,
} from './Queue';
import { RedisQueueProvider, RedisReclaimOptions } from './RedisQueueProvider';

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
  /** Dynamic context options resolver (for proxy, user-agent, viewport etc.) */
  getContextOptions?: () => BrowserContextOptions | Promise<BrowserContextOptions>;
  /** Resource types to block automatically */
  blockAssets?: ('image' | 'stylesheet' | 'media' | 'font' | 'script' | 'document')[];

  /** Stealth plugin integration for Chromium (default: false) */
  stealth?: boolean;
  /** Cache requested assets in memory for speed (default: false) */
  cacheAssets?: boolean;
  /** Global rate limit delay between task execution in ms (default: 0) */
  delayBetweenTasksMs?: number;
  /** Interval to run health checks on idle workers in ms (default: 30000) */
  healthCheckIntervalMs?: number;
  /** Queue provider for distributed task handling (default: MemoryQueueProvider) */
  queueProvider?: IQueueProvider<any>;
  /** Maintain a buffer of pre-warmed idle workers for zero-delay starting (default: 0) */
  preWarmBuffer?: number;
  /** Distributed queue provider for Pub/Sub architecture */
  distributedQueueProvider?: IDistributedQueueProvider;
  /**
   * Built-in Redis queue provider connection URL. When configured, enables distributed MQ mode automatically.
   * Supports URLs with passwords, for example: 'redis://:mypassword@127.0.0.1:6379'
   */
  redisUrl?: string;
  /** Built-in Redis queue provider extra options (maps to ioredis RedisOptions). */
  redisOptions?: RedisOptions;
  /**
   * 是否开启 Redis 队列的可靠模式 (At-Least-Once Delivery)。
   * 如果设为 true，引擎将使用双队列和 ACK 机制确保哪怕断电宕机也不丢任务。
   */
  redisReliableMode?: boolean;
  /** 定时回收孤儿任务的配置 (仅在 redisReliableMode 为 true 时有效) */
  redisReclaimOptions?: RedisReclaimOptions;
  /**
   * 是否在每次任务前彻底销毁并重建独立的 BrowserContext (默认: true)。
   * 如果设为 false，则进入极速软隔离模式：复用上下文，仅清理 Cookies 和新建标签页。
   */
  strictIsolation?: boolean;
  /**
   * 自动注册进程退出信号 (SIGINT/SIGTERM) 并执行优雅停机。
   * 可以传入 true (默认等待 10000ms)，也可以传入具体的超时毫秒数。
   */
  autoGracefulShutdown?: boolean | number;
}

export interface ExecuteOptions {
  retries?: number;
  retryDelayMs?: number;
  priority?: number;
  /** 单个任务独立的代理配置 */
  proxy?: { server: string; username?: string; password?: string; bypass?: string };
  /** 单个任务独立的 Cookie/状态 */
  storageState?: string | { cookies: any[]; origins: any[] };
}

export class BrowserPool extends EventEmitter {
  private browser: Browser | null = null;
  private browserContext: BrowserContext | null = null;
  private options: Required<BrowserPoolOptions>;
  private workers: Worker[] = [];
  private idleWorkers: Worker[] = [];
  private workerIdleTimers = new Map<Worker, NodeJS.Timeout>();

  private queue: IQueueProvider<any>;

  private isInitializing = false;
  private initPromise: Promise<void> | null = null;
  private isDestroyed = false;
  private isShuttingDown = false;
  private healthCheckTimer: NodeJS.Timeout | null = null;

  private actionHandlers = new Map<string, ActionHandler<any, any>>();
  private isProcessingQueue = false;
  private delayTimer: NodeJS.Timeout | null = null;
  private lastTaskStartTime = 0;

  constructor(options: BrowserPoolOptions = {}) {
    super();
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
      stealth: options.stealth || false,
      cacheAssets: options.cacheAssets || false,
      delayBetweenTasksMs: options.delayBetweenTasksMs || 0,
      healthCheckIntervalMs: options.healthCheckIntervalMs || 30000,
      queueProvider: options.queueProvider as any,
      preWarmBuffer: options.preWarmBuffer || 0,
      distributedQueueProvider: options.distributedQueueProvider as any,
      redisUrl: options.redisUrl as any,
      redisOptions: options.redisOptions as any,
      redisReliableMode: options.redisReliableMode ?? false,
      redisReclaimOptions: options.redisReclaimOptions as any,
      strictIsolation: options.strictIsolation ?? true,
      autoGracefulShutdown: options.autoGracefulShutdown ?? false,
    };

    if (
      !this.options.distributedQueueProvider &&
      (this.options.redisUrl || this.options.redisOptions)
    ) {
      this.options.distributedQueueProvider = new RedisQueueProvider({
        redisUrl: this.options.redisUrl,
        redisOptions: this.options.redisOptions,
        reliableMode: options.redisReliableMode,
        reclaimOptions: options.redisReclaimOptions,
      });
    }

    this.queue = this.options.queueProvider || new MemoryQueueProvider<any>();

    if (this.options.userDataDir && this.options.maxWorkers > 1) {
      console.warn(
        '[BrowserPool] Warning: userDataDir is set with maxWorkers > 1. All concurrent tasks will share the same context/login state.'
      );
    }

    if (this.options.autoGracefulShutdown) {
      const timeoutMs =
        typeof this.options.autoGracefulShutdown === 'number'
          ? this.options.autoGracefulShutdown
          : 10000;
      const shutdownHandler = async () => {
        console.log(
          `\n[BrowserPool] Received exit signal. Gracefully shutting down (Timeout: ${timeoutMs}ms)...`
        );
        await this.destroy({ gracefulTimeoutMs: timeoutMs });
        process.exit(0);
      };
      process.once('SIGINT', shutdownHandler);
      process.once('SIGTERM', shutdownHandler);
    }

    this.startHealthCheck();
  }

  private startHealthCheck() {
    this.healthCheckTimer = setInterval(async () => {
      if (this.isDestroyed) return;
      for (const worker of [...this.idleWorkers]) {
        if (!worker.page || worker.page.isClosed()) continue;
        try {
          const probePromise = worker.page.evaluate('1');
          const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), 3000)
          );
          await Promise.race([probePromise, timeoutPromise]);
        } catch (e) {
          console.log(e);
          this.emit('worker:zombie', worker);
          await this.replaceWorker(worker);
        }
      }
    }, this.options.healthCheckIntervalMs);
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
        // @ts-ignore
        engine = await import('camoufox-js');
      } else {
        const pw = await import('playwright');
        if (this.options.stealth && type === 'chromium') {
          const { chromium } = await import('playwright-extra');
          const stealth = await import('puppeteer-extra-plugin-stealth');
          chromium.use(stealth.default());
          engine = chromium;
        } else {
          engine = pw[type] || pw.chromium;
        }
      }

      if (this.options.userDataDir) {
        if (type === 'camoufox') {
          this.browserContext = await engine.Camoufox({
            ...this.options.launchOptions,
            profile: this.options.userDataDir,
          });
        } else {
          this.browserContext = await engine.launchPersistentContext(
            this.options.userDataDir,
            this.options.launchOptions
          );
        }
      } else {
        if (type === 'camoufox') {
          this.browser = await engine.Camoufox(this.options.launchOptions);
        } else {
          this.browser = await engine.launch(this.options.launchOptions);
        }
      }

      for (let i = 0; i < this.options.minWorkers; i++) {
        await this.createWorker();
      }
      this.isInitializing = false;

      if (this.options.distributedQueueProvider) {
        this.options.distributedQueueProvider.consume(
          async job => {
            const handler = this.actionHandlers.get(job.action);
            if (handler) {
              await this.execute(worker => handler(worker, job.payload), job.options).catch(e => {
                this.emit('task:distributed:error', job, e);
              });
            } else {
              console.warn(`[BrowserPool] No handler registered for action: ${job.action}`);
            }
          },
          async () => {
            // 当本地队列堆积的任务少于 maxWorkers 时，才允许从 MQ 拉取新任务，防止单机内存积压
            const queueLen = await this.queue.length();
            return queueLen < this.options.maxWorkers;
          }
        );
      }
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

    await worker.init(
      this.options.storageState,
      contextOptions,
      this.options.blockAssets,
      this.options.cacheAssets,
      this.options.strictIsolation
    );
    this.workers.push(worker);
    this.emit('worker:created', worker);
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
          this.emit('worker:destroyed', worker);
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
    this.checkWarmup();
    return worker;
  }

  private checkWarmup(forceSpawn = false) {
    if (this.isDestroyed || this.isInitializing) return;
    const preWarmBuffer = Math.max(this.options.preWarmBuffer || 0, forceSpawn ? 1 : 0);
    if (this.idleWorkers.length < preWarmBuffer && this.workers.length < this.options.maxWorkers) {
      this.createWorker().catch(console.error);
    }
  }

  private async replaceWorker(oldWorker: Worker) {
    this.workers = this.workers.filter(w => w !== oldWorker);
    this.idleWorkers = this.idleWorkers.filter(w => w !== oldWorker);
    const timer = this.workerIdleTimers.get(oldWorker);
    if (timer) {
      clearTimeout(timer);
      this.workerIdleTimers.delete(oldWorker);
    }
    // Do not block worker replacement if destroy() hangs
    Promise.race([oldWorker.destroy(), new Promise(resolve => setTimeout(resolve, 5000))])
      .catch(() => {})
      .finally(() => {
        this.emit('worker:destroyed', oldWorker);
      });

    if (!this.isDestroyed) {
      await this.createWorker();
    }
  }

  registerAction<P, R>(action: string, handler: ActionHandler<P, R>) {
    this.actionHandlers.set(action, handler);
  }

  async dispatch<P, R = any>(
    action: string,
    payload: P,
    options: ExecuteOptions = {}
  ): Promise<R | string> {
    if (this.options.distributedQueueProvider) {
      await this.options.distributedQueueProvider.pushJob({ action, payload, options });
      return 'distributed-job-queued' as any;
    } else {
      const handler = this.actionHandlers.get(action);
      if (!handler) throw new Error(`[BrowserPool] No handler registered for action: ${action}`);
      return this.execute(worker => handler(worker, payload), options);
    }
  }

  async execute<T>(task: TaskFunction<T>, options: ExecuteOptions = {}): Promise<T> {
    if (this.isDestroyed || this.isShuttingDown)
      throw new Error('Pool is destroyed or shutting down');
    if (!this.browser && !this.isInitializing) {
      await this.init();
    }

    return new Promise<T>((resolve, reject) => {
      (async () => {
        const timeoutId = setTimeout(async () => {
          await this.queue.removeByResolve(resolve);
          reject(
            new Error(
              `Acquire timeout: Could not get a free worker within ${this.options.acquireTimeoutMs}ms`
            )
          );
        }, this.options.acquireTimeoutMs);

        const queueItem: TaskQueueItem<T> = {
          task,
          resolve,
          reject,
          timeoutId,
          options: { retries: 0, priority: 0, retryDelayMs: 0, ...options },
          currentAttempt: 1,
        };

        await this.queue.push(queueItem);
        this.emit('task:queued', queueItem);

        this.checkWarmup(true);

        this.processQueue();
      })().catch(reject);
    });
  }

  private async processQueue() {
    if (this.isDestroyed || this.isProcessingQueue) return;
    const len = await this.queue.length();
    if (len === 0) return;

    this.isProcessingQueue = true;
    try {
      while (true) {
        const qLen = await this.queue.length();
        if (qLen === 0) {
          this.emit('pool:exhausted');
          break;
        }

        const worker = this.claimIdleWorker();
        if (!worker) break;

        const now = Date.now();
        if (
          this.options.delayBetweenTasksMs > 0 &&
          now - this.lastTaskStartTime < this.options.delayBetweenTasksMs
        ) {
          this.markWorkerIdle(worker); // return worker to idle
          const delay = this.options.delayBetweenTasksMs - (now - this.lastTaskStartTime);
          if (!this.delayTimer) {
            this.delayTimer = setTimeout(() => {
              this.delayTimer = null;
              this.processQueue();
            }, delay);
          }
          break; // wait for delay
        }

        const queueItem = await this.queue.shift();
        if (!queueItem) {
          this.markWorkerIdle(worker);
          break;
        }

        this.lastTaskStartTime = Date.now();
        clearTimeout(queueItem.timeoutId);
        this.emit('task:start', queueItem);

        let taskTimeoutId: NodeJS.Timeout | null = null;

        // Execute concurrently
        (async () => {
          try {
            const executePromise = async () => {
              let contextOptions: BrowserContextOptions | undefined;
              if (this.options.getContextOptions && !this.options.userDataDir) {
                contextOptions = await this.options.getContextOptions();
              }

              if (queueItem.options.proxy) {
                contextOptions = { ...contextOptions, proxy: queueItem.options.proxy };
              }

              // 如果指定了独立代理，强制走硬隔离 (必须销毁旧 context 重建)
              const forceStrict = this.options.strictIsolation || !!queueItem.options.proxy;

              await worker.reset(
                queueItem.options.storageState || this.options.storageState,
                contextOptions,
                this.options.blockAssets,
                this.options.cacheAssets,
                forceStrict
              );
              return queueItem.task(worker);
            };

            const timeoutPromise = new Promise<never>((_, reject) => {
              taskTimeoutId = setTimeout(() => {
                reject(new Error(`Task timeout: Exceeded ${this.options.taskTimeoutMs}ms`));
              }, this.options.taskTimeoutMs);
            });

            const result = await Promise.race([executePromise(), timeoutPromise]);
            queueItem.resolve(result);
            this.emit('task:success', queueItem, result);
          } catch (error) {
            if (queueItem.options.retries! > 0) {
              queueItem.options.retries! -= 1;
              queueItem.currentAttempt += 1;

              const delay = queueItem.options.retryDelayMs || 0;
              this.emit('task:retry', queueItem, error);
              setTimeout(async () => {
                if (this.isDestroyed) {
                  queueItem.reject(new Error('Pool destroyed'));
                  return;
                }
                queueItem.timeoutId = setTimeout(async () => {
                  await this.queue.removeByResolve(queueItem.resolve);
                  queueItem.reject(
                    new Error(
                      `Acquire timeout: Could not get a free worker within ${this.options.acquireTimeoutMs}ms`
                    )
                  );
                }, this.options.acquireTimeoutMs);

                await this.queue.push(queueItem);
                this.processQueue();
              }, delay);
            } else {
              queueItem.reject(error);
              this.emit('task:fail', queueItem, error);
            }

            if (
              error instanceof Error &&
              (error.message.includes('Task timeout') ||
                error.message.includes('Target closed') ||
                !worker.isHealthy())
            ) {
              await this.replaceWorker(worker);
              return;
            }
          } finally {
            if (taskTimeoutId) clearTimeout(taskTimeoutId);
            if (this.workers.includes(worker) && worker.isHealthy()) {
              this.markWorkerIdle(worker);
            }
          }
        })();
      }
    } finally {
      this.isProcessingQueue = false;
    }
  }

  async stats() {
    return {
      totalWorkers: this.workers.length,
      idleWorkers: this.idleWorkers.length,
      busyWorkers: this.workers.length - this.idleWorkers.length,
      localQueueLength: await this.queue.length(),
    };
  }

  async destroy(options?: { gracefulTimeoutMs?: number }) {
    if (this.isDestroyed || this.isShuttingDown) return;
    this.isShuttingDown = true;

    if (options?.gracefulTimeoutMs) {
      const startTime = Date.now();
      // 等待所有运行中的 Worker 结束任务
      while (this.workers.length > this.idleWorkers.length) {
        if (Date.now() - startTime > options.gracefulTimeoutMs) break;
        await new Promise(r => setTimeout(r, 100));
      }
    }

    this.isDestroyed = true;
    if (this.healthCheckTimer) clearInterval(this.healthCheckTimer);

    const items = await this.queue.getAll();
    items.forEach(item => {
      clearTimeout(item.timeoutId);
      item.reject(new Error('Pool destroyed'));
    });
    await this.queue.clear();

    if (this.options.distributedQueueProvider?.close) {
      await this.options.distributedQueueProvider.close();
    }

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
