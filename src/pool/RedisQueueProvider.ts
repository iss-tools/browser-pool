import { Redis, RedisOptions } from 'ioredis';
import { IDistributedQueueProvider, DistributedJob } from './Queue';

export interface RedisQueueProviderOptions {
  redisUrl?: string;
  redisOptions?: RedisOptions;
  queueKey?: string;
  /** MQ polling interval when idle or out of capacity in ms (default: 500) */
  pollIntervalMs?: number;
}

export class RedisQueueProvider implements IDistributedQueueProvider {
  private publisher: Redis;
  private subscriber: Redis;
  private queueKey: string;
  private pollIntervalMs: number;
  private isConsuming = false;
  private isClosed = false;

  constructor(options: RedisQueueProviderOptions = {}) {
    this.queueKey = options.queueKey || 'browser_pool:distributed_queue';
    this.pollIntervalMs = options.pollIntervalMs || 500;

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

          const result = await this.subscriber.brpop(this.queueKey, 1);
          if (result) {
            const [, data] = result;
            const job: DistributedJob<any> = JSON.parse(data);

            // Fire and forget, execution relies on internal pool queueing
            Promise.resolve(handler(job)).catch(console.error);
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
    await Promise.all([
      this.publisher.quit().catch(() => {}),
      this.subscriber.quit().catch(() => {}),
    ]);
  }
}
