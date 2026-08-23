import type { Agent } from 'node:http';

export interface ProxyConfig {
  server: string;
  username?: string;
  password?: string;
  bypass?: string;
}

export interface ProxyRotatorOptions {
  /**
   * 发生死代熔断时，最大连续失败次数。默认 3 次。
   */
  maxFailures?: number;
  /**
   * 自定义探活检测的 URL。默认 "http://ip-api.com/json/"
   */
  checkUrl?: string;
  /**
   * 探测超时时间（毫秒）。默认 10000 毫秒。
   */
  checkTimeoutMs?: number;
  /**
   * 是否在初始化时自动开启后台探活。默认 false。
   */
  enableHealthCheck?: boolean;
  /**
   * 自动探测的间隔时间（毫秒）。当 enableHealthCheck 为 true 时生效，默认 300000 毫秒 (5 分钟)。
   */
  healthCheckIntervalMs?: number;
  /**
   * 后台探活时的并发数量。默认无限制（并发数量 = 节点数量），代理池过大时建议配置为 10-50。
   */
  healthCheckConcurrency?: number;
}

export interface ProxyPoolStatus {
  total: number;
  alive: number;
  dead: number;
}

export interface ProxyIpInfo {
  ip: string;
  latency: number;
  country?: string;
  countryCode?: string;
  city?: string;
  timezone?: string;
  [key: string]: any;
}

export interface ProxyNodeInfo extends ProxyConfig {
  isDead: boolean;
  failures: number;
  lastUsed: number;
  ipInfo?: ProxyIpInfo;
}

export interface IProxyProvider {
  /**
   * 监听事件 (node_dead, node_revived, pool_empty)
   */
  on(event: string | symbol, listener: (...args: any[]) => void): this;
  emit(event: string | symbol, ...args: any[]): boolean;

  /**
   * 获取一个代理。
   * 如果传入 sessionId，底层实现可选择返回一个与该 sessionId 绑定的固定代理（粘性会话）
   */
  getProxy(sessionId?: string): Promise<ProxyConfig | null>;

  /**
   * 随机获取一个可用的代理。
   * 可以通过传入国家代码 (如 'US', 'CN') 来进行过滤。
   */
  getRandomProxy?(countryCode?: string): Promise<ProxyConfig | null>;

  /**
   * 报告代理使用成功（用于底层 Provider 调整健康评分）
   */
  reportSuccess(proxyConfig: ProxyConfig): Promise<void>;

  /**
   * 报告代理使用失败（可能触发熔断或切换下一台节点）
   */
  reportError(proxyConfig: ProxyConfig, error: Error): Promise<void>;

  /**
   * 获取代理池状态概览
   */
  getStatus?(): ProxyPoolStatus | Promise<ProxyPoolStatus>;

  /**
   * 获取代理池中所有节点的状态与详情
   */
  getAllNodes?(): ProxyNodeInfo[] | Promise<ProxyNodeInfo[]>;

  /**
   * 检测代理 IP 是否可用，返回真实 IP 及延迟、归属地等信息
   */
  checkIp?(proxyConfig: ProxyConfig): Promise<ProxyIpInfo | null>;

  /**
   * 开启后台自动探活
   * @param intervalMs 探活间隔（毫秒）
   */
  startHealthCheck?(intervalMs?: number): void;

  /**
   * 停止后台自动探活
   */
  stopHealthCheck?(): void;

  /**
   * 手动触发一次全代理池的健康检测
   */
  checkAll?(): Promise<void>;

  /**
   * 获取原生 Node.js 的代理 Agent (HttpsProxyAgent 或 SocksProxyAgent)
   */
  getProxyAgent?(proxyConfig: ProxyConfig): Agent | null;
}
