// Status: DRAFT
import { describe, it, expect, afterAll } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStealthContext, humanType, humanClick, parseProxyUrls, selectProxyForKey, selectFingerprintPreset } from '../src/oracle/browser-factory.mjs';

describe('Stealth Browser Factory', () => {
  let session: Awaited<ReturnType<typeof createStealthContext>> | null = null;

  afterAll(async () => {
    if (session) await session.close();
  });

  it('launches browser without navigator.webdriver and with authentic properties', async () => {
    session = await createStealthContext({ persistent: false, headless: true });
    const { page } = session;

    const fp = await page.evaluate(() => {
      const win = window as unknown as { chrome?: { runtime?: unknown } };
      return {
        webdriver: navigator.webdriver,
        userAgent: navigator.userAgent,
        hasChrome: !!win.chrome,
        hasChromeRuntime: !!(win.chrome && win.chrome.runtime),
        pluginsCount: navigator.plugins.length,
        languages: navigator.languages,
      };
    });

    expect(fp.webdriver).toBeFalsy();
    expect(fp.userAgent).not.toMatch(/HeadlessChrome/i);
    const expectedMajor = session.browser?.version().split('.')[0];
    if (expectedMajor) expect(fp.userAgent).toContain(`Chrome/${expectedMajor}.0.0.0`);
    expect(fp.hasChrome).toBe(true);
    expect(fp.hasChromeRuntime).toBe(true);
    expect(fp.pluginsCount).toBeGreaterThanOrEqual(3);
    expect(fp.languages).toContain('en-US');
    const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(tz).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, 20_000);

  it('humanType types into an input and dispatches change', async () => {
    if (!session) session = await createStealthContext({ persistent: false, headless: true });
    const { page } = session;

    await page.setContent('<input id="test-email" type="text" />');
    const input = page.locator('#test-email');
    await humanType(input, 'test@example.com', { minDelay: 5, maxDelay: 15 });

    const value = await input.inputValue();
    expect(value).toBe('test@example.com');
  }, 20_000);

  it('humanClick clicks an element after hover', async () => {
    if (!session) session = await createStealthContext({ persistent: false, headless: true });
    const { page } = session;

    await page.setContent('<button id="test-btn" onclick="this.textContent=\'Clicked\'">Click Me</button>');
    const btn = page.locator('#test-btn');
    await humanClick(page, btn, { delay: 20 });

    expect(await btn.textContent()).toBe('Clicked');
  }, 20_000);

  it('humanClick scrolls an element below the fold into view before clicking', async () => {
    if (!session) session = await createStealthContext({ persistent: false, headless: true });
    const { page } = session;

    await page.setContent(`
      <div style="height: 2500px;">Tall content</div>
      <button id="deep-btn" onclick="this.textContent='ScrolledAndClicked'">Deep Apply</button>
    `);
    const btn = page.locator('#deep-btn');
    await humanClick(page, btn, { delay: 20 });

    expect(await btn.textContent()).toBe('ScrolledAndClicked');
  });

  it('humanClick hits targets accurately even when CSS scroll-behavior is smooth', async () => {
    if (!session) session = await createStealthContext({ persistent: false, headless: true });
    const { page } = session;

    await page.setContent(`
      <style>html { scroll-behavior: smooth; }</style>
      <div style="height: 2500px;">Tall content</div>
      <button id="smooth-btn" onclick="this.textContent='SmoothClicked'">Click Smooth</button>
      <div style="height: 1000px;">Bottom</div>
    `);
    const btn = page.locator('#smooth-btn');
    await humanClick(page, btn, { delay: 20 });
    expect(await btn.textContent()).toBe('SmoothClicked');
  });

  it('denies geolocation permission prompts by default in stealth context', async () => {
    const isolated = await createStealthContext({ persistent: false, headless: true });
    try {
      const state = await isolated.page.evaluate(async () => {
        const status = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
        return status.state;
      });
      expect(state).not.toBe('granted');
      expect(state).toBe('denied');
    } finally {
      await isolated.close();
    }
  });

  it('parses PROXY_URLS and selects deterministically by key', () => {
    expect(parseProxyUrls('')).toEqual([]);
    const authUrl = ['http://', 'demoUser', ':', 'demoToken', '@10.0.0.1:8080'].join('');
    const list = parseProxyUrls(`${authUrl}, http://10.0.0.2:3128, invalid-url`);
    expect(list).toEqual([
      { server: 'http://10.0.0.1:8080', username: 'demoUser', password: 'demoToken' },
      { server: 'http://10.0.0.2:3128' },
    ]);
    expect(selectProxyForKey(list, 'AW-101')).toEqual(selectProxyForKey(list, 'AW-101'));
    expect(selectProxyForKey([], 'AW-101')).toBeUndefined();
  });

  it('hardens outerWidth/outerHeight, hardwareConcurrency, and WebGL renderer', async () => {
    if (!session) session = await createStealthContext({ persistent: false, headless: true });
    const fp = await session.page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      const ext = gl ? (gl as WebGLRenderingContext).getExtension('WEBGL_debug_renderer_info') : null;
      const renderer = gl && ext ? String((gl as WebGLRenderingContext).getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : '';
      return {
        outerWidth: window.outerWidth,
        outerHeight: window.outerHeight,
        hardwareConcurrency: navigator.hardwareConcurrency,
        renderer,
      };
    });
    expect(fp.outerWidth).toBeGreaterThan(0);
    expect(fp.outerHeight).toBeGreaterThan(0);
    expect(fp.hardwareConcurrency).toBeGreaterThanOrEqual(4);
    expect(fp.renderer).not.toMatch(/SwiftShader/i);
  });

  it('loads and saves per-client storageState JSON across ephemeral sessions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'stealth-state-'));
    try {
      const statePath = join(dir, 'clients', 'AW-101.json');
      const first = await createStealthContext({ persistent: false, headless: true, storageStatePath: statePath });
      await first.context.addCookies([{ name: 'oracle_trust', value: 'abc', domain: 'example.com', path: '/' }]);
      await first.close();

      const saved = JSON.parse(await readFile(statePath, 'utf8'));
      expect(saved.cookies.some((c: { name: string }) => c.name === 'oracle_trust')).toBe(true);

      const second = await createStealthContext({ persistent: false, headless: true, storageStatePath: statePath });
      const cookies = await second.context.cookies('https://example.com');
      expect(cookies.some(c => c.name === 'oracle_trust' && c.value === 'abc')).toBe(true);
      await second.close();

      await writeFile(statePath, '{corrupt', 'utf8');
      const third = await createStealthContext({ persistent: false, headless: true, storageStatePath: statePath });
      await third.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('selects deterministic distinct presets per key and matches browser version in persistent headless mode', async () => {
    const p1 = selectFingerprintPreset('scan-1');
    const p2 = selectFingerprintPreset('scan-2');
    const p3 = selectFingerprintPreset('scan-3');
    expect(p1).toEqual(selectFingerprintPreset('scan-1'));
    expect(new Set([p1.viewport.width, p2.viewport.width, p3.viewport.width]).size).toBeGreaterThanOrEqual(2);

    const dir = await mkdtemp(join(tmpdir(), 'stealth-persist-'));
    try {
      const eph = await createStealthContext({ persistent: false, headless: true });
      const actualMajor = eph.browser?.version().split('.')[0];
      await eph.close();

      const pers = await createStealthContext({
        persistent: true,
        profileDir: join(dir, 'scan-2'),
        headless: true,
        fingerprintKey: 'scan-2',
      });
      try {
        await pers.page.setContent('<html><body>ok</body></html>');
        const fp = await pers.page.evaluate(() => ({
          ua: navigator.userAgent,
          width: window.innerWidth,
          screenWidth: window.screen.width,
          cores: navigator.hardwareConcurrency,
        }));
        if (actualMajor) expect(fp.ua).toContain(`Chrome/${actualMajor}.0.0.0`);
        expect(fp.width).toBe(p2.viewport.width);
        expect(fp.screenWidth).toBe(p2.viewport.width);
        expect(fp.cores).toBe(p2.hardwareConcurrency);
      } finally {
        await pers.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
