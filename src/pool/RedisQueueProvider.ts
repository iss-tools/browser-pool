import { Redis, RedisOptions } from 'ioredis';
import { IDistributedQueueProvider, DistributedJob } from './Queue';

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
  redisOptions?: RedisOptions;
  queueKey?: string;
  /** MQ polling interval when idle or out of capacity in ms (default: 500) */
  pollIntervalMs?: number;
  /** If true, uses BRPOPLPUSH to ensure at-least-once delivery. (default: false) */
  reliableMode?: boolean;
  /** 定时回收孤儿任务的配置 (仅在 reliableMode 为 true 时有效) */
  reclaimOptions?: RedisReclaimOptions;
}

export class RedisQueueProvider implements IDistributedQueueProvider {
  private publisher: Redis;
  private subscriber: Redis;
  private queueKey: string;
  private processingQueueKey: string;
  private pollIntervalMs: number;
  private reliableMode: boolean;
  private reclaimOptions: RedisReclaimOptions;
  private isConsuming = false;
  private isClosed = false;
  private reclaimTimer?: NodeJS.Timeout;

  constructor(options: RedisQueueProviderOptions = {}) {
    this.queueKey = options.queueKey || 'browser_pool:distributed_queue';
    this.processingQueueKey = `${this.queueKey}:processing`;
    this.pollIntervalMs = options.pollIntervalMs || 500;
    this.reliableMode = options.reliableMode || false;
    this.reclaimOptions = options.reclaimOptions || {};

    if (options.redisUrl) {
      this.publisher = new Redis(options.redisUrl, options.redisOptions || {});
      this.subscriber = new Redis(options.redisUrl, options.redisOptions || {});
    } else {
      this.publisher = new Redis(options.redisOptions || {});
      this.subscriber = new Redis(options.redisOptions || {});
    }
  }

  async pushJob<P>(job: DistributedJob<P>): Promise<void> {
    if (this.isClosed) throw new Error('RedisQueueProvider is closed');
    await this.publisher.lpush(this.queueKey, JSON.stringify(job));
  }

  async consume(
    handler: (job: DistributedJob<any>) => Promise<void> | void,
    canConsume?: () => boolean | Promise<boolean>
  ): Promise<void> {
    if (this.isConsuming) return;
    this.isConsuming = true;

    if (this.reliableMode && !this.reclaimTimer) {
      this.startReclaimCron();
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
            const data = await this.subscriber.brpoplpush(
              this.queueKey,
              this.processingQueueKey,
              1
            );
            if (data) {
              const timesKey = `${this.queueKey}:processing_times`;
              this.publisher.hset(timesKey, data, Date.now()).catch(console.error);

              let job: DistributedJob<any>;
              try {
                job = JSON.parse(data);
              } catch (parseError) {
                console.error(
                  '[RedisQueueProvider] Failed to parse job JSON, discarding poison pill:',
                  parseError,
                  data
                );
                this.publisher
                  .pipeline()
                  .lrem(this.processingQueueKey, 1, data)
                  .hdel(timesKey, data)
                  .exec()
                  .catch(console.error);
                continue;
              }

              // Wait for execution to finish, then ACK by removing from processing queue
              Promise.resolve(handler(job)).finally(() => {
                this.publisher
                  .pipeline()
                  .lrem(this.processingQueueKey, 1, data)
                  .hdel(timesKey, data)
                  .exec()
                  .catch(console.error);
              });
            }
          } else {
            const result = await this.subscriber.brpop(this.queueKey, 1);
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
      this.publisher.quit().catch(() => {}),
      this.subscriber.quit().catch(() => {}),
    ]);
  }

  private startReclaimCron() {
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
        const items = await this.publisher.lrange(this.processingQueueKey, 0, -1);
        if (items.length === 0) return;

        const now = Date.now();
        for (const item of items) {
          const timestampStr = await this.publisher.hget(timesKey, item);
          const timestamp = timestampStr ? parseInt(timestampStr, 10) : 0;
          if (now - timestamp > timeoutMs) {
            await this.publisher
              .eval(luaScript, 3, this.queueKey, this.processingQueueKey, timesKey, item, strategy)
              .catch(console.error);
          }
        }
      } catch (e) {
        console.error('[RedisQueueProvider] Reclaim check error:', e);
      }
    }, intervalMs);
  }
}
