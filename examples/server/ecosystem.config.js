require('dotenv').config();

const redisPassword = process.env.REDIS_PASSWORD || 'your_secure_password_here';

module.exports = {
  apps: [
    {
      name: 'browser-server',
      script: './dist/index.js',
      instances: 1, // 对于包含 Chromium 的服务，单进程配合内置的并发控制最好。如需多核扩展，建议使用 Docker 横向扩容
      autorestart: true,
      watch: false,
      max_memory_restart: '2G', // 防止内存泄漏引发宕机
      env: {
        NODE_ENV: 'production',
        SERVER_MODE: process.env.SERVER_MODE || 'ALL',
        // 带密码的 Redis 链接格式: redis://[:password]@host:port[/db]
        REDIS_URL: process.env.REDIS_URL || `redis://:${redisPassword}@127.0.0.1:6379`,
        WS_PORT: process.env.WS_PORT || 3000,
      },
    },
  ],
};
