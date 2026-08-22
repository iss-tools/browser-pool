import { IProxyProvider, ProxyConfig } from './IProxyProvider';

export interface ProxyNode extends ProxyConfig {
  failures: number;
  lastUsed: number;
  isDead: boolean;
}

/**
 * 一个轻量级的本地内存代理轮询池。
 * 适用于你有一批静态代理 IP (例如几十个住宅 IP)，需要进行健康监控和自动轮询分配的场景。
 */
export class MemoryProxyRotator implements IProxyProvider {
  private nodes: ProxyNode[];
  private currentIndex = 0;
  private maxFailures: number;
  private stickySessions = new Map<string, ProxyConfig>();

  constructor(proxies: ProxyConfig[], maxFailures = 3) {
    this.nodes = proxies.map(p => ({ ...p, failures: 0, lastUsed: 0, isDead: false }));
    this.maxFailures = maxFailures;
  }

  async getProxy(sessionId?: string): Promise<ProxyConfig | null> {
    if (sessionId && this.stickySessions.has(sessionId)) {
      return this.stickySessions.get(sessionId)!;
    }

    if (this.nodes.length === 0) return null;

    // Find the next available node using round-robin
    const startIndex = this.currentIndex;
    do {
      const node = this.nodes[this.currentIndex];
      this.currentIndex = (this.currentIndex + 1) % this.nodes.length;

      if (!node.isDead) {
        node.lastUsed = Date.now();
        const config = {
          server: node.server,
          username: node.username,
          password: node.password,
          bypass: node.bypass,
        };
        if (sessionId) {
          this.stickySessions.set(sessionId, config);
        }
        return config;
      }
    } while (this.currentIndex !== startIndex);

    return null; // 所有代理均已阵亡
  }

  async reportSuccess(proxyConfig: ProxyConfig): Promise<void> {
    const node = this.nodes.find(n => n.server === proxyConfig.server);
    if (node) {
      // 成功一次就减一，直到 0
      node.failures = Math.max(0, node.failures - 1);
    }
  }

  async reportError(proxyConfig: ProxyConfig, error: Error): Promise<void> {
    const node = this.nodes.find(n => n.server === proxyConfig.server);
    if (node) {
      node.failures += 1;
      if (node.failures >= this.maxFailures) {
        node.isDead = true;
        console.warn(
          `[MemoryProxyRotator] Proxy ${node.server} marked as dead after ${node.failures} consecutive failures. Reason: ${error.message}`
        );
      }
    }
  }
}
