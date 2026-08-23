# Proxy 代理模块

BrowserPool 的代理模块在设计上与浏览器控制逻辑**完全解耦**。您可以将其作为一个纯粹的 Node.js 代理 IP 池调度器，在任何独立的项目中使用，以处理节点的失效隔离、动态探活、负载均衡和条件筛选等。

## 核心功能

- **多协议支持**：支持 Http、Https、Socks4、Socks5，并提供提取 Node 原生 Agent 辅助方法。
- **自动轮询分配**：基于 Round-Robin 算法提供负载均衡，支持粘性会话 (Sticky Session)。
- **健康检测与熔断**：能够动态检查 IP 连通性，自动熔断连续失败的节点，并支持在后续检测成功时恢复节点。
- **丰富的状态监控**：获取整个代理池的健康概览，包含 IP 真实归属地、连接延迟的详细节点状态。
- **后台自动保活**：支持通过 `startHealthCheck()` 开启定时全节点连通性扫描。
- **生命周期事件**：继承自 EventEmitter，暴露节点生死及池枯竭的实时事件。

## 使用指南

您可以直接引入内置的代理类，脱离 BrowserPool 单独使用。

### 1. 使用 MemoryProxyRotator 管理静态 IP 池

适用于拥有一批固定静态代理（如自建节点、固定住宅 IP 等）的场景。

```typescript
import { MemoryProxyRotator } from '@iss-ai/browser-pool';

// 定义一组静态代理
const staticProxies = [
  { server: 'http://127.0.0.1:1080' },
  { server: 'socks5://user:pass@1.2.3.4:1080' },
];

// 初始化代理池，通过参数配置自动探活和并发限制
const memoryRotator = new MemoryProxyRotator(staticProxies, {
  maxFailures: 3,
  checkUrl: 'http://ip-api.com/json/', // 轻量级探测接口
  checkTimeoutMs: 10000, // 探测超时时间（默认10秒）
  enableHealthCheck: true, // 明确参数控制：是否开启后台自动探活（默认 false）
  healthCheckIntervalMs: 60000, // 探活时间间隔
  healthCheckConcurrency: 10, // 探活并发数（防止代理池过大时耗尽本地端口或被目标站屏蔽）
});

// 监听代理池事件
memoryRotator.on('node_dead', node => console.log(`代理节点挂了: ${node.server}`));
memoryRotator.on('node_revived', node => console.log(`代理节点复活: ${node.server}`));
memoryRotator.on('pool_empty', () => console.error('紧急！所有代理均已阵亡！'));

// 如果没有在配置里传入 healthCheckIntervalMs，也可以手动开启后台探活
// memoryRotator.startHealthCheck(60000);

// 随机获取一个位于美国的可用 IP
const usProxy = await memoryRotator.getRandomProxy('US');

// 如果使用原生 axios 或 node-fetch 发起请求，可以直接提取 Proxy Agent：
if (usProxy) {
  const agent = memoryRotator.getProxyAgent(usProxy);
  // await fetch('https://example.com', { agent });
}

// 停止后台自动探活
// memoryRotator.stopHealthCheck();
```

### 2. 使用 ClashSubscriptionProxyProvider 解析订阅源

适用于拥有 Clash 订阅链接或本地 YAML 配置文件，需要动态提取其中节点的场景。该 Provider 同样暴露代理池的事件，并支持自动探活。

```typescript
import { ClashSubscriptionProxyProvider } from '@iss-ai/browser-pool';

const clashProvider = new ClashSubscriptionProxyProvider({
  urlOrPath: 'https://example.com/clash_subscribe.yaml', // 订阅地址或本地路径
  refreshIntervalMs: 3600000, // 自动拉取更新的间隔时间（毫秒），设为 0 关闭
  maxFailures: 3, // 最大连续失败次数
  checkUrl: 'http://ip-api.com/json/',
  enableHealthCheck: true, // 明确开启自动探活（默认 false）
  healthCheckIntervalMs: 60000,
  healthCheckConcurrency: 10,
});

clashProvider.on('node_dead', node => console.warn('订阅源某节点失效:', node.server));

// 必须先 init() 初始化以拉取并解析节点
await clashProvider.init();

// 如果已经在配置里传入了 healthCheckIntervalMs，底层节点加载完成后会自动开始探活
// clashProvider.startHealthCheck(60000);

// 获取所有拉取下来的原生 Http/Socks5 节点状态
const allNodes = await clashProvider.getAllNodes();
console.log('共有代理节点数：', allNodes.length);

// 随机获取一个代理
const proxy = await clashProvider.getRandomProxy();
```

## API 参考

### IProxyProvider (继承自 EventEmitter)

所有代理提供者都实现了以下核心接口：

- `getProxy(sessionId?: string): Promise<ProxyConfig | null>`
  获取一个可用的代理配置。如果传入 `sessionId`，在支持粘性会话的实现中将固定返回同一个代理。

- `getRandomProxy(countryCode?: string): Promise<ProxyConfig | null>`
  随机获取一个可用的代理，可传入国家代码（如 `'US'`、`'CN'`）进行过滤。

- `reportSuccess(proxyConfig: ProxyConfig): Promise<void>`
  报告代理使用成功，用于扣减失败次数甚至复活已死亡的节点。

- `reportError(proxyConfig: ProxyConfig, error: Error): Promise<void>`
  报告代理使用失败，失败次数达到阈值后将熔断该节点（标记为 dead）。

- `getStatus(): ProxyPoolStatus | Promise<ProxyPoolStatus>`
  获取代理池状态统计（节点总数、存活数、死亡数）。

- `getAllNodes(): ProxyNodeInfo[] | Promise<ProxyNodeInfo[]>`
  获取全部代理节点的详情列表，包含存活状态、连续失败次数以及缓存的 IP 信息。

- `checkIp(proxyConfig: ProxyConfig): Promise<ProxyIpInfo | null>`
  即时检测代理的 IP，返回真实 IP 地址、连接延迟以及地理位置信息。

- `startHealthCheck(intervalMs?: number): void`
  开启后台自动探活。底层会在后台并发测活，自动发出事件通知并修改节点生死标记。默认探活间隔为 5 分钟 (300000 毫秒)。

- `stopHealthCheck(): void`
  停止后台自动探活定时器。

- `checkAll(): Promise<void>`
  手动触发一次全代理池的健康检测（会阻塞等待所有节点测活完毕）。

- `getProxyAgent(proxyConfig: ProxyConfig): Agent | null`
  为给定的代理配置直接生成对应的 Node 原生网络 Agent，方便独立网络请求时直接传参使用。
