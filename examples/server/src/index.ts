import 'dotenv/config'; // 自动加载根目录的 .env 文件
import { startRedisServer } from './redis-server';
import { startWsServer } from './ws-server';

async function bootstrap() {
  const mode = process.env.SERVER_MODE || 'ALL'; // 可选 'REDIS', 'WS', 'ALL'

  console.log(`[Bootstrap] 正在启动 Browser-as-a-Service (模式: ${mode}) ...`);

  if (mode === 'REDIS' || mode === 'ALL') {
    await startRedisServer();
  }

  if (mode === 'WS' || mode === 'ALL') {
    await startWsServer();
  }
}

bootstrap().catch(console.error);
