jest.mock('https-proxy-agent', () => ({ HttpsProxyAgent: class HttpsProxyAgent {} }));
jest.mock('socks-proxy-agent', () => ({ SocksProxyAgent: class SocksProxyAgent {} }));

import { MemoryProxyRotator } from '../src/proxy/MemoryProxyRotator';
import { ClashSubscriptionProxyProvider } from '../src/proxy/providers/ClashSubscriptionProxyProvider';

describe('MemoryProxyRotator', () => {
  const mockProxies = [
    { server: 'http://127.0.0.1:1080' },
    { server: 'socks5://127.0.0.1:1081' },
    { server: 'http://127.0.0.1:1082' },
  ];

  it('should initialize with correct default failures', () => {
    const rotator = new MemoryProxyRotator(mockProxies, { maxFailures: 3 });
    const nodes = rotator.getAllNodes();

    expect(nodes).toHaveLength(3);
    expect(nodes[0].failures).toBe(0);
    expect(nodes[0].isDead).toBe(false);
  });

  it('should rotate proxies using round-robin', async () => {
    const rotator = new MemoryProxyRotator(mockProxies, 3);

    const p1 = await rotator.getProxy();
    const p2 = await rotator.getProxy();
    const p3 = await rotator.getProxy();
    const p4 = await rotator.getProxy();

    expect(p1?.server).toBe('http://127.0.0.1:1080');
    expect(p2?.server).toBe('socks5://127.0.0.1:1081');
    expect(p3?.server).toBe('http://127.0.0.1:1082');
    expect(p4?.server).toBe('http://127.0.0.1:1080'); // Loops back
  });

  it('should handle sticky sessions', async () => {
    const rotator = new MemoryProxyRotator(mockProxies, 3);
    const session1 = 'session_user_1';

    const p1 = await rotator.getProxy(session1);
    const p2 = await rotator.getProxy(session1);

    expect(p1?.server).toBe('http://127.0.0.1:1080');
    expect(p2?.server).toBe('http://127.0.0.1:1080'); // Should stick to the same proxy
  });

  it('should mark node as dead after max failures', async () => {
    const rotator = new MemoryProxyRotator([{ server: 'http://1.1.1.1:80' }], { maxFailures: 2 });
    const proxy = (await rotator.getProxy())!;

    // Fail 1
    await rotator.reportError(proxy, new Error('timeout'));
    expect(rotator.getAllNodes()[0].isDead).toBe(false);
    expect(rotator.getAllNodes()[0].failures).toBe(1);

    // Fail 2 - should die
    await rotator.reportError(proxy, new Error('timeout'));
    expect(rotator.getAllNodes()[0].isDead).toBe(true);
    expect(rotator.getAllNodes()[0].failures).toBe(2);

    // Should return null because all nodes are dead
    const pNext = await rotator.getProxy();
    expect(pNext).toBeNull();
  });

  it('should revive node and reset failures on reportSuccess', async () => {
    const rotator = new MemoryProxyRotator([{ server: 'http://1.1.1.1:80' }], { maxFailures: 1 });
    const proxy = (await rotator.getProxy())!;

    // Fail 1 - dies
    await rotator.reportError(proxy, new Error('timeout'));
    expect(rotator.getAllNodes()[0].isDead).toBe(true);
    expect(rotator.getAllNodes()[0].failures).toBe(1);

    // Revive
    await rotator.reportSuccess(proxy);
    expect(rotator.getAllNodes()[0].isDead).toBe(false);
    expect(rotator.getAllNodes()[0].failures).toBe(0); // Fully reset
  });
});

describe('ClashSubscriptionProxyProvider', () => {
  it('should initialize successfully without throwing', async () => {
    const provider = new ClashSubscriptionProxyProvider({
      urlOrPath: 'http://invalid.local/test.yaml',
      refreshIntervalMs: 0,
      enableHealthCheck: false,
    });

    // mock fetch internally to avoid network request
    global.fetch = jest.fn(() =>
      Promise.resolve({
        ok: true,
        text: () =>
          Promise.resolve(`
proxies:
  - name: "Node 1"
    type: http
    server: 1.1.1.1
    port: 80
  - name: "Node 2"
    type: socks5
    server: 2.2.2.2
    port: 1080
        `),
      })
    ) as jest.Mock;

    await provider.init();

    const nodes = await provider.getAllNodes();
    expect(nodes).toHaveLength(2);
    expect(nodes[0].server).toBe('http://1.1.1.1:80');
    expect(nodes[1].server).toBe('socks5://2.2.2.2:1080');
  });
});
