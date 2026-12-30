const mockPage = {
  goto: jest.fn(),
  setExtraHTTPHeaders: jest.fn(),
  waitForSelector: jest.fn(),
  content: jest.fn(),
  url: jest.fn(),
  close: jest.fn().mockResolvedValue(undefined),
  isClosed: jest.fn().mockReturnValue(false),
  on: jest.fn(),
  route: jest.fn(),
  evaluate: jest.fn(),
};

const mockContext = {
  newPage: jest.fn().mockResolvedValue(mockPage),
  clearCookies: jest.fn().mockResolvedValue(undefined),
  close: jest.fn().mockResolvedValue(undefined),
};

const mockBrowser = {
  newContext: jest.fn().mockResolvedValue(mockContext),
  close: jest.fn().mockResolvedValue(undefined),
};

jest.mock('playwright', () => ({
  chromium: {
    launch: jest.fn().mockResolvedValue(mockBrowser),
    launchPersistentContext: jest.fn().mockResolvedValue(mockContext),
  },
}));

import { BrowserPool } from '../src/pool/BrowserPool';
import { RedisQueueProvider } from '../src/pool/RedisQueueProvider';

describe('BrowserPool.fetchPage & lifecycle improvements', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPage.isClosed.mockReturnValue(false);
    mockPage.url.mockReturnValue('https://example.com/search?q=test');
    mockPage.content.mockResolvedValue('<html><body><h1>Result</h1></body></html>');
    mockPage.goto.mockResolvedValue({
      status: () => 200,
      headers: () => ({ 'content-type': 'text/html; charset=utf-8' }),
      text: jest.fn().mockResolvedValue('{"items":[1,2]}'),
    });
  });

  it('fetches HTML page content with headers and waitForSelector', async () => {
    const pool = new BrowserPool({ maxWorkers: 1 });
    try {
      const res = await pool.fetchPage('https://example.com/search?q=test', {
        headers: { 'Accept-Language': 'en-US,en;q=0.9' },
        waitForSelector: 'h1',
        userAgent: 'CustomUA/1.0',
      });

      expect(mockBrowser.newContext).toHaveBeenCalledWith(
        expect.objectContaining({ userAgent: 'CustomUA/1.0' })
      );
      expect(mockPage.setExtraHTTPHeaders).toHaveBeenCalledWith({
        'Accept-Language': 'en-US,en;q=0.9',
      });
      expect(mockPage.goto).toHaveBeenCalledWith('https://example.com/search?q=test', {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });
      expect(mockPage.waitForSelector).toHaveBeenCalledWith('h1', { timeout: 30000 });
      expect(res).toEqual({
        status: 200,
        url: 'https://example.com/search?q=test',
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: '<html><body><h1>Result</h1></body></html>',
      });
    } finally {
      await pool.destroy();
    }
  });

  it('returns raw response text when responseType is text', async () => {
    const pool = new BrowserPool({ maxWorkers: 1 });
    try {
      const res = await pool.fetchPage('https://example.com/api/search', {
        responseType: 'text',
      });

      expect(res.status).toBe(200);
      expect(res.body).toBe('{"items":[1,2]}');
      expect(mockPage.content).not.toHaveBeenCalled();
    } finally {
      await pool.destroy();
    }
  });

  it('skips redundant context reset on a brand-new worker with no overrides', async () => {
    const pool = new BrowserPool({ maxWorkers: 1 });
    try {
      await pool.execute(async () => 'first');
      // Only 1 context created during cold start, not 2
      expect(mockBrowser.newContext).toHaveBeenCalledTimes(1);

      await pool.execute(async () => 'second');
      // Second task resets the dirty worker in strictIsolation mode
      expect(mockBrowser.newContext).toHaveBeenCalledTimes(2);
    } finally {
      await pool.destroy();
    }
  });

  it('never overspawns beyond maxWorkers under concurrent execute() calls', async () => {
    const pool = new BrowserPool({ maxWorkers: 2 });
    try {
      const results = await Promise.all([
        pool.execute(async () => {
          await new Promise(r => setTimeout(r, 20));
          return 1;
        }),
        pool.execute(async () => {
          await new Promise(r => setTimeout(r, 20));
          return 2;
        }),
        pool.execute(async () => {
          await new Promise(r => setTimeout(r, 20));
          return 3;
        }),
        pool.execute(async () => {
          await new Promise(r => setTimeout(r, 20));
          return 4;
        }),
      ]);

      expect(results).toEqual([1, 2, 3, 4]);
      const stats = await pool.stats();
      expect(stats.totalWorkers).toBeLessThanOrEqual(2);
    } finally {
      await pool.destroy();
    }
  });

  it('honors per-task timeoutMs override above pool taskTimeoutMs', async () => {
    const pool = new BrowserPool({ maxWorkers: 1, taskTimeoutMs: 30 });
    try {
      const result = await pool.execute(
        async () => {
          await new Promise(r => setTimeout(r, 60));
          return 'ok';
        },
        { timeoutMs: 250 }
      );
      expect(result).toBe('ok');
    } finally {
      await pool.destroy();
    }
  });

  it('rejects immediately when AbortSignal is already aborted', async () => {
    const pool = new BrowserPool({ maxWorkers: 1 });
    const controller = new AbortController();
    controller.abort();

    try {
      await expect(
        pool.fetchPage('https://example.com', { signal: controller.signal })
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(mockPage.goto).not.toHaveBeenCalled();
    } finally {
      await pool.destroy();
    }
  });

  it('does not re-initialize in userDataDir mode on subsequent execute() calls', async () => {
    const pw = await import('playwright');
    const pool = new BrowserPool({ maxWorkers: 1, userDataDir: '/tmp/test-profile' });
    try {
      await pool.execute(async () => 'first');
      await pool.execute(async () => 'second');
      expect(pw.chromium.launchPersistentContext).toHaveBeenCalledTimes(1);
    } finally {
      await pool.destroy();
    }
  });

  it('can construct and close RedisQueueProvider without eagerly connecting to Redis', async () => {
    const provider = new RedisQueueProvider({ redisUrl: 'redis://127.0.0.1:6399' });
    await expect(provider.close()).resolves.toBeUndefined();
  });

  it('launches system Chrome via channel when browserType is chrome', async () => {
    const pw = await import('playwright');
    const pool = new BrowserPool({ maxWorkers: 1, browserType: 'chrome' });
    try {
      await pool.execute(async () => 'ok');
      expect(pw.chromium.launch).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 'chrome' })
      );
    } finally {
      await pool.destroy();
    }
  });

  it('falls back from chrome to msedge to bundled chromium in auto mode', async () => {
    const pw = await import('playwright');
    (pw.chromium.launch as jest.Mock)
      .mockRejectedValueOnce(new Error("Chromium distribution 'chrome' is not found"))
      .mockRejectedValueOnce(new Error("Chromium distribution 'msedge' is not found"))
      .mockResolvedValueOnce(mockBrowser);

    const pool = new BrowserPool({ maxWorkers: 1, browserType: 'auto' });
    try {
      const res = await pool.execute(async () => 'ok');
      expect(res).toBe('ok');
      expect(pw.chromium.launch).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ channel: 'chrome' })
      );
      expect(pw.chromium.launch).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ channel: 'msedge' })
      );
      expect(pw.chromium.launch).toHaveBeenNthCalledWith(3, {});
    } finally {
      await pool.destroy();
    }
  });

  it('falls back to system Chrome when bundled chromium executable is missing', async () => {
    const pw = await import('playwright');
    (pw.chromium.launch as jest.Mock)
      .mockRejectedValueOnce(
        new Error(
          "browserType.launch: Executable doesn't exist at /cache/chromium_headless_shell-1260"
        )
      )
      .mockResolvedValueOnce(mockBrowser);

    const pool = new BrowserPool({ maxWorkers: 1, browserType: 'chromium' });
    try {
      const res = await pool.execute(async () => 'ok');
      expect(res).toBe('ok');
      expect(pw.chromium.launch).toHaveBeenNthCalledWith(1, {});
      expect(pw.chromium.launch).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ channel: 'chrome' })
      );
      expect(pool.getResolvedEngine()).toBe('chrome');
      expect((await pool.stats()).resolvedEngine).toBe('chrome');
    } finally {
      await pool.destroy();
    }
  });

  it('aggregates tried engine labels when all fallback candidates fail to launch', async () => {
    const pw = await import('playwright');
    (pw.chromium.launch as jest.Mock)
      .mockRejectedValueOnce(new Error("Chromium distribution 'chrome' is not found"))
      .mockRejectedValueOnce(new Error("Chromium distribution 'msedge' is not found"))
      .mockRejectedValueOnce(new Error("Executable doesn't exist at /cache/chromium"));

    const pool = new BrowserPool({ maxWorkers: 1, browserType: 'auto' });
    try {
      await expect(pool.execute(async () => 'ok')).rejects.toThrow(
        /Failed to launch browser \(tried: chrome -> msedge -> chromium\): Executable doesn't exist/
      );
      expect(pool.getResolvedEngine()).toBeNull();
    } finally {
      await pool.destroy();
    }
  });

  it('closes idle browser process after browserIdleTimeoutMs and re-initializes on next execute', async () => {
    const pw = await import('playwright');
    const pool = new BrowserPool({
      maxWorkers: 1,
      minWorkers: 0,
      idleTimeoutMs: 25,
      browserIdleTimeoutMs: 35,
    });
    const idleClosed = jest.fn();
    pool.on('browser:idle-closed', idleClosed);

    try {
      await pool.execute(async () => 'first');
      expect(pw.chromium.launch).toHaveBeenCalledTimes(1);
      expect(pool.getResolvedEngine()).toBe('chromium');

      await new Promise(r => setTimeout(r, 110));
      expect(idleClosed).toHaveBeenCalledTimes(1);
      expect(mockBrowser.close).toHaveBeenCalledTimes(1);
      expect(pool.getResolvedEngine()).toBeNull();

      const second = await pool.execute(async () => 'second');
      expect(second).toBe('second');
      expect(pw.chromium.launch).toHaveBeenCalledTimes(2);
      expect(pool.getResolvedEngine()).toBe('chromium');
    } finally {
      await pool.destroy();
    }
  });

  it('closes idle browser after standalone init() when minWorkers is 0', async () => {
    const pw = await import('playwright');
    const pool = new BrowserPool({
      maxWorkers: 1,
      minWorkers: 0,
      browserIdleTimeoutMs: 30,
    });
    const idleClosed = jest.fn();
    pool.on('browser:idle-closed', idleClosed);

    try {
      await pool.init();
      expect(pw.chromium.launch).toHaveBeenCalledTimes(1);
      await new Promise(r => setTimeout(r, 80));
      expect(idleClosed).toHaveBeenCalledTimes(1);
      expect(mockBrowser.close).toHaveBeenCalledTimes(1);
    } finally {
      await pool.destroy();
    }
  });

  it('does not close browser if execute() arrives while idle close is awaiting queue.length()', async () => {
    const items: any[] = [];
    let releaseLengthCheck: (() => void) | null = null;
    let interceptNextLength = false;

    const slowQueue = {
      async push(item: any) {
        items.push(item);
      },
      async shift() {
        return items.shift();
      },
      async length() {
        if (interceptNextLength) {
          interceptNextLength = false;
          await new Promise<void>(resolve => {
            releaseLengthCheck = resolve;
          });
          return 0; // stale snapshot before execute() pushed
        }
        return items.length;
      },
      async clear() {
        items.length = 0;
      },
      async getAll() {
        return [...items];
      },
      async removeByResolve(resolve: any) {
        const idx = items.findIndex(i => i.resolve === resolve);
        if (idx !== -1) items.splice(idx, 1);
      },
    };

    const pool = new BrowserPool({
      maxWorkers: 1,
      minWorkers: 0,
      browserIdleTimeoutMs: 25,
      queueProvider: slowQueue,
    });
    const idleClosed = jest.fn();
    pool.on('browser:idle-closed', idleClosed);

    try {
      await pool.init();
      interceptNextLength = true;
      // Wait for browserIdleTimer to fire and pause inside queue.length()
      await new Promise(r => setTimeout(r, 50));
      expect(releaseLengthCheck).not.toBeNull();

      // New task arrives while idle-close is mid-await
      const taskPromise = pool.execute(async () => 'survived');
      releaseLengthCheck!();

      await expect(taskPromise).resolves.toBe('survived');
      expect(idleClosed).not.toHaveBeenCalled();
      expect(mockBrowser.close).not.toHaveBeenCalled();
    } finally {
      await pool.destroy();
    }
  });
});
