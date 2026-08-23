import {
  IProxyProvider,
  ProxyConfig,
  ProxyPoolStatus,
  ProxyNodeInfo,
  ProxyIpInfo,
  ProxyRotatorOptions,
} from './IProxyProvider';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import https from 'node:https';
import type { Agent } from 'node:http';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';

/**
 * 一个轻量级的本地内存代理轮询池。
 * 适用于你有一批静态代理 IP (例如几十个住宅 IP)，需要进行健康监控和自动轮询分配的场景。
 */
export class MemoryProxyRotator extends EventEmitter implements IProxyProvider {
  private nodes: ProxyNodeInfo[];
  private currentIndex = 0;
  private maxFailures: number;
  private checkUrl: string;
  private checkTimeoutMs: number;
  private healthCheckIntervalMs?: number;
  private healthCheckConcurrency?: number;
  private stickySessions = new Map<string, ProxyConfig>();
  private healthCheckTimer?: NodeJS.Timeout;

  constructor(proxies: ProxyConfig[], optionsOrMaxFailures?: number | ProxyRotatorOptions) {
    super();
    this.nodes = proxies.map(p => ({ ...p, failures: 0, lastUsed: 0, isDead: false }));

    if (typeof optionsOrMaxFailures === 'number') {
      this.maxFailures = optionsOrMaxFailures;
      this.checkUrl = 'http://ip-api.com/json/';
      this.checkTimeoutMs = 10000;
    } else {
      this.maxFailures = optionsOrMaxFailures?.maxFailures || 3;
      this.checkUrl = optionsOrMaxFailures?.checkUrl || 'http://ip-api.com/json/';
      this.checkTimeoutMs = optionsOrMaxFailures?.checkTimeoutMs || 10000;
      this.healthCheckIntervalMs = optionsOrMaxFailures?.healthCheckIntervalMs;
      this.healthCheckConcurrency = optionsOrMaxFailures?.healthCheckConcurrency;

      if (optionsOrMaxFailures?.enableHealthCheck) {
        this.startHealthCheck(this.healthCheckIntervalMs);
      }
    }
  }

  async getProxy(sessionId?: string): Promise<ProxyConfig | null> {
    if (sessionId && this.stickySessions.has(sessionId)) {
      const cached = this.stickySessions.get(sessionId)!;
      // 验证缓存的节点是否还存活
      const node = this.nodes.find(n => n.server === cached.server);
      if (node && !node.isDead) {
        node.lastUsed = Date.now();
        return cached;
      }
      // 如果节点已死或不存在，则删除缓存并重新分配
      this.stickySessions.delete(sessionId);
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

  async getRandomProxy(countryCode?: string): Promise<ProxyConfig | null> {
    let availableNodes = this.nodes.filter(n => !n.isDead);

    if (countryCode) {
      const targetCode = countryCode.toUpperCase();
      availableNodes = availableNodes.filter(
        n =>
          n.ipInfo?.countryCode?.toUpperCase() === targetCode ||
          n.ipInfo?.country?.toUpperCase() === targetCode
      );
    }

    if (availableNodes.length === 0) return null;

    const randomIndex = Math.floor(Math.random() * availableNodes.length);
    const node = availableNodes[randomIndex];
    node.lastUsed = Date.now();
    return {
      server: node.server,
      username: node.username,
      password: node.password,
      bypass: node.bypass,
    };
  }

  async reportSuccess(proxyConfig: ProxyConfig): Promise<void> {
    const node = this.nodes.find(n => n.server === proxyConfig.server);
    if (node) {
      if (node.isDead) {
        node.failures = 0; // 完全重置失败次数，避免刚复活一失败又马上死亡
        node.isDead = false;
        this.emit('node_revived', node);
      } else {
        node.failures = Math.max(0, node.failures - 1);
      }
    }
  }

  async reportError(proxyConfig: ProxyConfig, error: Error): Promise<void> {
    const node = this.nodes.find(n => n.server === proxyConfig.server);
    if (node) {
      node.failures += 1;
      if (node.failures >= this.maxFailures && !node.isDead) {
        node.isDead = true;
        this.emit('node_dead', node);
        console.warn(
          `[MemoryProxyRotator] Proxy ${node.server} marked as dead after ${node.failures} consecutive failures. Reason: ${error.message}`
        );
        if (this.nodes.every(n => n.isDead)) {
          this.emit('pool_empty');
        }
      }
    }
  }

  getStatus(): ProxyPoolStatus {
    const total = this.nodes.length;
    let alive = 0;
    let dead = 0;
    for (const node of this.nodes) {
      if (node.isDead) {
        dead++;
      } else {
        alive++;
      }
    }
    return { total, alive, dead };
  }

  getAllNodes(): ProxyNodeInfo[] {
    return this.nodes;
  }

  getProxyAgent(proxyConfig: ProxyConfig): Agent | null {
    try {
      let proxyUrl = proxyConfig.server;
      if (
        !proxyUrl.startsWith('http://') &&
        !proxyUrl.startsWith('https://') &&
        !proxyUrl.startsWith('socks5://') &&
        !proxyUrl.startsWith('socks4://')
      ) {
        proxyUrl = 'http://' + proxyUrl;
      }

      if (proxyConfig.username && proxyConfig.password) {
        const urlObj = new URL(proxyUrl);
        urlObj.username = proxyConfig.username;
        urlObj.password = proxyConfig.password;
        proxyUrl = urlObj.toString();
      }

      return proxyUrl.startsWith('socks')
        ? new SocksProxyAgent(proxyUrl)
        : new HttpsProxyAgent(proxyUrl);
    } catch {
      return null;
    }
  }

  async checkIp(proxyConfig: ProxyConfig): Promise<ProxyIpInfo | null> {
    return new Promise(resolve => {
      try {
        const agent = this.getProxyAgent(proxyConfig);
        if (!agent) {
          resolve(null);
          return;
        }

        const startTime = Date.now();

        const requestFn = this.checkUrl.startsWith('https:') ? https.request : http.request;

        const req = requestFn(
          this.checkUrl,
          {
            agent,
            method: 'GET',
            timeout: this.checkTimeoutMs,
          },
          res => {
            let data = '';
            res.on('data', chunk => {
              data += chunk;
            });
            res.on('end', () => {
              if (res.statusCode === 200 || res.statusCode === 204) {
                const latency = Date.now() - startTime;

                try {
                  const parsed = JSON.parse(data);
                  if (parsed && parsed.status === 'success') {
                    const ipInfo: ProxyIpInfo = {
                      ip: parsed.query,
                      latency,
                      country: parsed.country,
                      countryCode: parsed.countryCode,
                      city: parsed.city,
                      timezone: parsed.timezone,
                      isp: parsed.isp,
                    };

                    const node = this.nodes.find(n => n.server === proxyConfig.server);
                    if (node) {
                      node.ipInfo = ipInfo;
                    }

                    resolve(ipInfo);
                    return;
                  }
                } catch (e) {
                  // Not valid JSON, will fallback below
                  console.log(e);
                }

                // Fallback for custom checkUrl that returns non-JSON or other JSON formats
                const ipInfo: ProxyIpInfo = {
                  ip: 'unknown',
                  latency,
                };

                const node = this.nodes.find(n => n.server === proxyConfig.server);
                if (node) {
                  node.ipInfo = ipInfo;
                }

                resolve(ipInfo);
                return;
              }
              resolve(null);
            });
          }
        );

        req.on('error', () => {
          resolve(null);
        });

        req.on('timeout', () => {
          req.destroy();
          resolve(null);
        });

        req.end();
      } catch (err) {
        console.log(err);
        resolve(null);
      }
    });
  }

  async checkAll(): Promise<void> {
    let index = 0;
    const nodes = this.nodes;
    const concurrency = this.healthCheckConcurrency || nodes.length;

    const workers = Array(Math.min(concurrency, nodes.length))
      .fill(0)
      .map(async () => {
        while (index < nodes.length) {
          const node = nodes[index++];
          const info = await this.checkIp(node);
          if (info) {
            await this.reportSuccess(node);
          } else {
            await this.reportError(node, new Error('Health check timeout or failed'));
          }
        }
      });

    await Promise.all(workers);
  }

  startHealthCheck(intervalMs = this.healthCheckIntervalMs || 300000): void {
    if (this.healthCheckTimer) return;
    this.healthCheckTimer = setInterval(async () => {
      await this.checkAll();
    }, intervalMs);
  }

  stopHealthCheck(): void {
    if (this.healthCheckTimer) {
      clearInterval(this.healthCheckTimer);
      this.healthCheckTimer = undefined;
    }
  }
}
