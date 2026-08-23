import { IProxyProvider, ProxyConfig, ProxyRotatorOptions } from '../IProxyProvider';
import { MemoryProxyRotator } from '../MemoryProxyRotator';
import { EventEmitter } from 'node:events';
import type { Agent } from 'node:http';
import fs from 'fs';
import * as yaml from 'js-yaml';

export interface ClashSubscriptionOptions extends ProxyRotatorOptions {
  /** 订阅链接 URL，或者本地的 yaml 文件路径 */
  urlOrPath: string;
  /** 自动拉取更新的间隔时间 (毫秒)，默认 1 小时 (3600000ms)。如果不需要定期更新可以设为 0。 */
  refreshIntervalMs?: number;
}

/**
 * 直接解析 Clash 订阅 YAML，将里面的原生 http/socks5 节点提取出来，组成内存代理池。
 * 注意：底层浏览器无法识别 vmess/trojan/ss 等加密协议，提取时会自动将其过滤丢弃！
 */
export class ClashSubscriptionProxyProvider extends EventEmitter implements IProxyProvider {
  private options: ClashSubscriptionOptions;
  private rotator: MemoryProxyRotator | null = null;
  private refreshTimer?: NodeJS.Timeout;
  private initPromise: Promise<void> | null = null;

  constructor(options: ClashSubscriptionOptions) {
    super();
    this.options = {
      refreshIntervalMs: 3600000,
      maxFailures: 3,
      ...options,
    };
  }

  /**
   * 初始化并拉取订阅节点。必须在启动时调用（或由内部拦截第一次 getProxy 并自动调用）。
   */
  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      await this.fetchAndParse();

      if (this.options.refreshIntervalMs && this.options.refreshIntervalMs > 0) {
        this.refreshTimer = setInterval(() => {
          this.fetchAndParse().catch(console.error);
        }, this.options.refreshIntervalMs);
      }
    })();

    return this.initPromise;
  }

  private async fetchAndParse(): Promise<void> {
    try {
      let content = '';
      if (this.options.urlOrPath.startsWith('http')) {
        const res = await fetch(this.options.urlOrPath);
        if (!res.ok) throw new Error(`Fetch failed: ${res.statusText}`);
        content = await res.text();
      } else {
        content = fs.readFileSync(this.options.urlOrPath, 'utf-8');
      }

      // 智能识别：如果内容中没有典型的 yaml 关键字 proxies:，尝试对其进行 Base64 解码
      if (!content.includes('proxies:')) {
        try {
          const decoded = Buffer.from(content.trim(), 'base64').toString('utf-8');
          // 只有解码后看起来像正常的订阅文件，才真正使用解码后的内容
          if (decoded.includes('proxies:')) {
            content = decoded;
          }
        } catch (e) {
          // 解码失败则忽略，继续往下尝试原生解析
          console.log(e);
        }
      }

      const parsed: any = yaml.load(content);
      const proxies = parsed?.proxies || [];
      const extractedNodes: ProxyConfig[] = [];

      for (const p of proxies) {
        // Playwright 仅支持 http 和 socks5 协议，必须过滤掉 vmess / ss 等加密协议
        if (p.type === 'http' || p.type === 'socks5') {
          const protocol = p.type;
          // Clash yaml 中的 tls 字段表示是否为 https 代理
          const prefix = p.type === 'http' && p.tls ? 'https' : protocol;
          const server = `${prefix}://${p.server}:${p.port}`;
          extractedNodes.push({
            server,
            username: p.username,
            password: p.password,
          });
        }
      }

      console.log(
        `[ClashSubscription] 成功拉取并解析订阅。共有 ${proxies.length} 个节点，成功提取到 ${extractedNodes.length} 个原生 http/socks5 节点。`
      );

      // 提取完成后更新内存轮询器
      const oldRotator = this.rotator;
      if (oldRotator) {
        oldRotator.removeAllListeners();
        oldRotator.stopHealthCheck();
      }

      this.rotator = new MemoryProxyRotator(extractedNodes, this.options);

      this.rotator.on('node_dead', node => this.emit('node_dead', node));
      this.rotator.on('node_revived', node => this.emit('node_revived', node));
      this.rotator.on('pool_empty', () => this.emit('pool_empty'));
    } catch (error) {
      console.error('[ClashSubscription] 拉取或解析订阅失败:', error);
    }
  }

  async getProxy(sessionId?: string): Promise<ProxyConfig | null> {
    if (!this.rotator) {
      await this.init();
    }
    if (!this.rotator) return null;
    return this.rotator.getProxy(sessionId);
  }

  async getRandomProxy(countryCode?: string): Promise<ProxyConfig | null> {
    if (!this.rotator) {
      await this.init();
    }
    if (!this.rotator) return null;
    return this.rotator.getRandomProxy(countryCode);
  }

  async reportSuccess(proxyConfig: ProxyConfig): Promise<void> {
    if (this.rotator) await this.rotator.reportSuccess(proxyConfig);
  }

  async reportError(proxyConfig: ProxyConfig, error: Error): Promise<void> {
    if (this.rotator) await this.rotator.reportError(proxyConfig, error);
  }

  async getStatus() {
    if (!this.rotator) {
      return { total: 0, alive: 0, dead: 0 };
    }
    return this.rotator.getStatus();
  }

  async getAllNodes() {
    if (!this.rotator) {
      return [];
    }
    return this.rotator.getAllNodes();
  }

  async checkIp(proxyConfig: ProxyConfig): Promise<import('../IProxyProvider').ProxyIpInfo | null> {
    if (!this.rotator) {
      return null;
    }
    return this.rotator.checkIp(proxyConfig);
  }

  startHealthCheck(intervalMs?: number): void {
    if (this.rotator) {
      this.rotator.startHealthCheck(intervalMs);
    }
  }

  stopHealthCheck(): void {
    if (this.rotator) {
      this.rotator.stopHealthCheck();
    }
  }

  async checkAll(): Promise<void> {
    if (this.rotator) {
      await this.rotator.checkAll();
    }
  }

  getProxyAgent(proxyConfig: ProxyConfig): Agent | null {
    if (!this.rotator) return null;
    return this.rotator.getProxyAgent(proxyConfig);
  }

  close() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
    if (this.rotator) this.rotator.stopHealthCheck();
  }
}
