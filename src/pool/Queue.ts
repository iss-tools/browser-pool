import { ExecuteOptions } from './BrowserPool';
import { Worker } from './Worker';

export type TaskFunction<T> = (worker: Worker) => Promise<T>;
export type ActionHandler<P, R> = (worker: Worker, payload: P) => Promise<R>;

export interface DistributedJob<P> {
  action: string;
  payload: P;
  options?: ExecuteOptions;
}

export interface TaskQueueItem<T> {
  task: TaskFunction<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: any) => void;
  timeoutId: NodeJS.Timeout;
  options: ExecuteOptions;
  currentAttempt: number;
}

/**
 * 任务队列提供者接口
 * 注意：由于目前的执行范式接受函数作为任务(task)，
 * 若要实现跨进程的分布式队列(如Redis)，需将 task 改造为可序列化的标识符，并在消费端注册对应的 Handler。
 */
export interface IQueueProvider<T> {
  push(item: TaskQueueItem<T>): void | Promise<void>;
  shift(): TaskQueueItem<T> | undefined | Promise<TaskQueueItem<T> | undefined>;
  removeByResolve(resolve: any): void | Promise<void>;
  length(): number | Promise<number>;
  clear(): void | Promise<void>;
  getAll(): TaskQueueItem<T>[] | Promise<TaskQueueItem<T>[]>; // 用于清空时 reject 全部
}

/**
 * 分布式队列提供者接口
 * 用于将跨机器的任务序列化发往 Redis 等中间件，并从中间件消费
 */
export interface IDistributedQueueProvider {
  pushJob<P>(job: DistributedJob<P>): void | Promise<void>;
  /**
   * 注册消费监听器。Pool 会在后台调用此方法启动轮询或订阅。
   * @param handler 任务处理回调 (不应阻塞等待任务完成)
   * @param canConsume 用于向 MQ 报告当前节点是否有空闲容量拉取新任务
   */
  consume(
    handler: (job: DistributedJob<any>) => Promise<void> | void,
    canConsume?: () => boolean | Promise<boolean>
  ): void | Promise<void>;
  close?(): void | Promise<void>;
}

export class MemoryQueueProvider<T> implements IQueueProvider<T> {
  private queue: TaskQueueItem<T>[] = [];

  push(item: TaskQueueItem<T>) {
    this.queue.push(item);
    // 按优先级降序排列
    this.queue.sort((a, b) => (b.options.priority || 0) - (a.options.priority || 0));
  }

  shift(): TaskQueueItem<T> | undefined {
    return this.queue.shift();
  }

  removeByResolve(resolve: any) {
    const index = this.queue.findIndex(item => item.resolve === resolve);
    if (index !== -1) {
      this.queue.splice(index, 1);
    }
  }

  length(): number {
    return this.queue.length;
  }

  clear(): void {
    this.queue = [];
  }

  getAll(): TaskQueueItem<T>[] {
    return [...this.queue];
  }
}
