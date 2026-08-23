import {
  IProxyProvider,
  ProxyConfig,
  ProxyPoolStatus,
  ProxyNodeInfo,
  ProxyIpInfo,
} from './IProxyProvider';
import http from 'node:http';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
/**
 * 一个轻量级的本地内存代理轮询池。
 * 适用于你有一批静态代理 IP (例如几十个住宅 IP)，需要进行健康监控和自动轮询分配的场景。
 */
export class MemoryProxyRotator implements IProxyProvider {
  private nodes: ProxyNodeInfo[];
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
      node.failures = Math.max(0, node.failures - 1);
      if (node.isDead && node.failures < this.maxFailures) {
        node.isDead = false;
      }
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

  async checkIp(proxyConfig: ProxyConfig): Promise<ProxyIpInfo | null> {
    return new Promise(resolve => {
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

        const agent = proxyUrl.startsWith('socks')
          ? new SocksProxyAgent(proxyUrl)
          : new HttpsProxyAgent(proxyUrl);
        const startTime = Date.now();

        const req = http.request(
          'http://ip-api.com/json/',
          {
            agent,
            method: 'GET',
            timeout: 10000,
          },
          res => {
            let data = '';
            res.on('data', chunk => {
              data += chunk;
            });
            res.on('end', () => {
              if (res.statusCode === 200) {
                try {
                  const latency = Date.now() - startTime;
                  const parsed = JSON.parse(data);
                  if (parsed.status === 'success') {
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
                  console.log(e);
                  // Ignore parse error
                }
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
}
