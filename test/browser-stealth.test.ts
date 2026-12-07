// Status: DRAFT
import { describe, it, expect, afterAll } from 'vitest';
import { createStealthContext, humanType, humanClick } from '../src/oracle/browser-factory.mjs';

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
  });

  it('humanType types into an input and dispatches change', async () => {
    if (!session) session = await createStealthContext({ persistent: false, headless: true });
    const { page } = session;

    await page.setContent('<input id="test-email" type="text" />');
    const input = page.locator('#test-email');
    await humanType(input, 'test@example.com', { minDelay: 5, maxDelay: 15 });

    const value = await input.inputValue();
    expect(value).toBe('test@example.com');
  });

  it('humanClick clicks an element after hover', async () => {
    if (!session) session = await createStealthContext({ persistent: false, headless: true });
    const { page } = session;

    await page.setContent('<button id="test-btn" onclick="this.textContent=\'Clicked\'">Click Me</button>');
    const btn = page.locator('#test-btn');
    await humanClick(page, btn, { delay: 20 });

    expect(await btn.textContent()).toBe('Clicked');
  });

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
});
