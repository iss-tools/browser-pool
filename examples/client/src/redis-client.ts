import { Redis } from 'ioredis';
import { randomUUID } from 'crypto';
import path from 'path';
import * as dotenv from 'dotenv';

// 生产环境下建议读取当前目录的 .env 或系统环境变量
// 为了方便本地测试，非生产环境下回退读取 server 示例里的 .env
if (process.env.NODE_ENV !== 'production') {
  dotenv.config({ path: path.resolve(__dirname, '../../server/.env') });
} else {
  dotenv.config();
}

const port = process.env.REDIS_PORT || '6379';
const pwd = process.env.REDIS_PASSWORD ? `:${process.env.REDIS_PASSWORD}@` : '';
const defaultUrl = `redis://${pwd}127.0.0.1:${port}`;
const REDIS_URL =
  process.env.REDIS_URL && !process.env.REDIS_URL.includes('${')
    ? process.env.REDIS_URL
    : defaultUrl;
const redis = new Redis(REDIS_URL);

async function run() {
  console.log(`[Redis Client] 正在连接服务端 Redis: ${REDIS_URL}`);

  const jobId = randomUUID();
  const queueName = 'browser_tasks'; // BrowserPool 默认监听的队列名

  const task = {
    id: jobId,
    action: 'screenshot', // 对应服务端 pool.registerAction('screenshot', ...)
    payload: { url: 'https://github.com' },
    timestamp: Date.now(),
  };

  console.log(`[Redis Client] 派发任务到队列:`, task);

  // 推送任务 (Fire and forget)
  await redis.lpush(queueName, JSON.stringify(task));

  console.log(`[Redis Client] 任务派发成功！`);
  console.log(`请查看 Server 端终端输出的爬取进度。`);
  console.log(
    `> 进阶: 如果需要把结果传回客户端，建议你在 Server 的 handler 中，将爬取结果通过 redis.lpush('results_queue', data) 发送出来，然后在此处阻塞 (redis.brpop) 接收。`
  );

  redis.disconnect();
}

run().catch(console.error);
