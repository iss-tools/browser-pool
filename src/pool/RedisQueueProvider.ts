import { IDistributedQueueProvider, DistributedJob } from './Queue';

/**
 * Self-contained Redis connection options compatible with ioredis `RedisOptions`,
 * avoiding a hard type dependency on `ioredis` in published `.d.ts` files.
 */
export interface RedisConnectionOptions {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, unknown>;
  keyPrefix?: string;
  maxRetriesPerRequest?: number | null;
  connectTimeout?: number;
  [key: string]: unknown;
}

interface RedisPipelineLike {
  lrem(key: string, count: number, value: string): RedisPipelineLike;
  hdel(key: string, ...fields: string[]): RedisPipelineLike;
  exec(): Promise<unknown>;
}

interface RedisClientLike {
  lpush(key: string, ...values: string[]): Promise<number>;
  brpoplpush(source: string, destination: string, timeout: number): Promise<string | null>;
  brpop(key: string, timeout: number): Promise<[string, string] | null>;
  hset(key: string, field: string, value: number | string): Promise<number>;
  hget(key: string, field: string): Promise<string | null>;
  lrange(key: string, start: number, stop: number): Promise<string[]>;
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
  pipeline(): RedisPipelineLike;
  quit(): Promise<string>;
}

export interface RedisReclaimOptions {
  /** 孤儿任务判定超时时间（毫秒），超过此时间未发 ACK 则被判定为孤儿。默认：300000 (5分钟) */
  timeoutMs?: number;
  /** 定时检查孤儿任务的轮询间隔（毫秒）。默认：60000 (1分钟) */
  checkIntervalMs?: number;
  /** 对孤儿任务的处置策略：'requeue' (重新推回主队列) 或 'discard' (直接丢弃)。默认：'requeue' */
  strategy?: 'requeue' | 'discard';
}

export interface RedisQueueProviderOptions {
  redisUrl?: string;
  redisOptions?: RedisConnectionOptions;
  queueKey?: string;
  /** MQ polling interval when idle or out of capacity in ms (default: 500) */
  pollIntervalMs?: number;
  /** If true, uses BRPOPLPUSH to ensure at-least-once delivery. (default: false) */
  reliableMode?: boolean;
  /** 定时回收孤儿任务的配置 (仅在 reliableMode 为 true 时有效) */
  reclaimOptions?: RedisReclaimOptions;
}

export class RedisQueueProvider implements IDistributedQueueProvider {
  private publisher: RedisClientLike | null = null;
  private subscriber: RedisClientLike | null = null;
  private connectPromise: Promise<{
    publisher: RedisClientLike;
    subscriber: RedisClientLike;
  }> | null = null;
  private redisUrl?: string;
  private redisOptions: RedisConnectionOptions;
  private queueKey: string;
  private processingQueueKey: string;
  private pollIntervalMs: number;
  private reliableMode: boolean;
  private reclaimOptions: RedisReclaimOptions;
  private isConsuming = false;
  private isClosed = false;
  private reclaimTimer?: NodeJS.Timeout;

  constructor(options: RedisQueueProviderOptions = {}) {
    this.redisUrl = options.redisUrl;
    this.redisOptions = options.redisOptions || {};
    this.queueKey = options.queueKey || 'browser_pool:distributed_queue';
    this.processingQueueKey = `${this.queueKey}:processing`;
    this.pollIntervalMs = options.pollIntervalMs || 500;
    this.reliableMode = options.reliableMode || false;
    this.reclaimOptions = options.reclaimOptions || {};
  }

  private async ensureClients(): Promise<{
    publisher: RedisClientLike;
    subscriber: RedisClientLike;
  }> {
    if (this.isClosed) throw new Error('RedisQueueProvider is closed');
    if (this.publisher && this.subscriber) {
      return { publisher: this.publisher, subscriber: this.subscriber };
    }
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = (async () => {
      type RedisConstructor = new (...args: unknown[]) => RedisClientLike;
      let RedisCtor: RedisConstructor;
      try {
        const mod = (await import('ioredis')) as unknown as {
          Redis?: RedisConstructor;
          default?: RedisConstructor;
        };
        const resolved = mod.Redis || mod.default;
        if (!resolved) {
          throw new Error('ioredis module does not export a Redis constructor');
        }
        RedisCtor = resolved;
      } catch (err) {
        this.connectPromise = null;
        throw new Error(
          `ioredis is required for RedisQueueProvider. Install it with: npm install ioredis (${
            err instanceof Error ? err.message : String(err)
          })`,
          { cause: err }
        );
      }

      if (this.redisUrl) {
        this.publisher = new RedisCtor(this.redisUrl, this.redisOptions);
        this.subscriber = new RedisCtor(this.redisUrl, this.redisOptions);
      } else {
        this.publisher = new RedisCtor(this.redisOptions);
        this.subscriber = new RedisCtor(this.redisOptions);
      }
      return { publisher: this.publisher, subscriber: this.subscriber };
    })();

    return this.connectPromise;
  }

  async pushJob<P>(job: DistributedJob<P>): Promise<void> {
    if (this.isClosed) throw new Error('RedisQueueProvider is closed');
    const { publisher } = await this.ensureClients();
    await publisher.lpush(this.queueKey, JSON.stringify(job));
  }

  async consume(
    handler: (job: DistributedJob<any>) => Promise<void> | void,
    canConsume?: () => boolean | Promise<boolean>
  ): Promise<void> {
    if (this.isConsuming) return;
    const { publisher, subscriber } = await this.ensureClients();
    this.isConsuming = true;

    if (this.reliableMode && !this.reclaimTimer) {
      this.startReclaimCron(publisher);
    }

    const loop = async () => {
      while (!this.isClosed && this.isConsuming) {
        try {
          if (canConsume) {
            const hasCapacity = await canConsume();
            if (!hasCapacity) {
              await new Promise(r => setTimeout(r, this.pollIntervalMs));
              continue;
            }
          }

          if (this.reliableMode) {
            const data = await subscriber.brpoplpush(this.queueKey, this.processingQueueKey, 1);
            if (data) {
              const timesKey = `${this.queueKey}:processing_times`;
              publisher.hset(timesKey, data, Date.now()).catch(console.error);

              let job: DistributedJob<any>;
              try {
                job = JSON.parse(data);
              } catch (parseError) {
                console.error(
                  '[RedisQueueProvider] Failed to parse job JSON, discarding poison pill:',
                  parseError,
                  data
                );
                publisher
                  .pipeline()
                  .lrem(this.processingQueueKey, 1, data)
                  .hdel(timesKey, data)
                  .exec()
                  .catch(console.error);
                continue;
              }

              // Wait for execution to finish, then ACK by removing from processing queue
              Promise.resolve(handler(job)).finally(() => {
                publisher
                  .pipeline()
                  .lrem(this.processingQueueKey, 1, data)
                  .hdel(timesKey, data)
                  .exec()
                  .catch(console.error);
              });
            }
          } else {
            const result = await subscriber.brpop(this.queueKey, 1);
            if (result) {
              const [, data] = result;
              let job: DistributedJob<any>;
              try {
                job = JSON.parse(data);
              } catch (parseError) {
                console.error(
                  '[RedisQueueProvider] Failed to parse job JSON, discarding poison pill:',
                  parseError,
                  data
                );
                continue;
              }

              // Fire and forget, execution relies on internal pool queueing
              Promise.resolve(handler(job)).catch(console.error);
            }
          }
        } catch (e) {
          console.error('[RedisQueueProvider] Consume error:', e);
          await new Promise(r => setTimeout(r, this.pollIntervalMs));
        }
      }
    };

    loop();
  }

  async close(): Promise<void> {
    this.isClosed = true;
    this.isConsuming = false;
    if (this.reclaimTimer) clearInterval(this.reclaimTimer);
    await Promise.all([
      this.publisher?.quit().catch(() => {}),
      this.subscriber?.quit().catch(() => {}),
    ]);
    this.publisher = null;
    this.subscriber = null;
    this.connectPromise = null;
  }

  private startReclaimCron(publisher: RedisClientLike) {
    const timeoutMs = this.reclaimOptions.timeoutMs || 300000;
    const intervalMs = this.reclaimOptions.checkIntervalMs || 60000;
    const strategy = this.reclaimOptions.strategy || 'requeue';
    const timesKey = `${this.queueKey}:processing_times`;

    const luaScript = `
      local removed = redis.call('LREM', KEYS[2], 1, ARGV[1])
      if removed > 0 then
        redis.call('HDEL', KEYS[3], ARGV[1])
        if ARGV[2] == 'requeue' then
          redis.call('LPUSH', KEYS[1], ARGV[1])
        end
        return 1
      end
      return 0
    `;

    this.reclaimTimer = setInterval(async () => {
      if (this.isClosed) return;
      try {
        const items = await publisher.lrange(this.processingQueueKey, 0, -1);
        if (items.length === 0) return;

        const now = Date.now();
        for (const item of items) {
          const timestampStr = await publisher.hget(timesKey, item);
          const timestamp = timestampStr ? parseInt(timestampStr, 10) : 0;
          if (now - timestamp > timeoutMs) {
            await publisher
              .eval(luaScript, 3, this.queueKey, this.processingQueueKey, timesKey, item, strategy)
              .catch(console.error);
          }
        }
      } catch (e) {
        console.error('[RedisQueueProvider] Reclaim check error:', e);
      }
    }, intervalMs);
    this.reclaimTimer.unref?.();
  }
}
