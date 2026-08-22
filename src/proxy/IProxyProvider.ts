export interface ProxyConfig {
  server: string;
  username?: string;
  password?: string;
  bypass?: string;
}

export interface IProxyProvider {
  /**
   * 获取一个代理。
   * 如果传入 sessionId，底层实现可选择返回一个与该 sessionId 绑定的固定代理（粘性会话）
   */
  getProxy(sessionId?: string): Promise<ProxyConfig | null>;

  /**
   * 报告代理使用成功（用于底层 Provider 调整健康评分）
   */
  reportSuccess(proxyConfig: ProxyConfig): Promise<void>;

  /**
   * 报告代理使用失败（可能触发熔断或切换下一台节点）
   */
  reportError(proxyConfig: ProxyConfig, error: Error): Promise<void>;
}
