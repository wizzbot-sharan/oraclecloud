// Status: DRAFT
/* global window, navigator */
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';

/** @typedef {import('playwright').Browser} Browser */
/** @typedef {import('playwright').BrowserContext} BrowserContext */
/** @typedef {import('playwright').Page} Page */
/** @typedef {import('playwright').Locator} Locator */

/**
 * Builds a headless-safe User-Agent matching the launched browser's actual version
 * so `User-Agent`, Client Hints, and TLS/JS versions stay consistent.
 * @param {string | undefined} browserVersion
 * @returns {string}
 */
function buildHeadlessUserAgent(browserVersion) {
  const major = (browserVersion || '').split('.')[0] || '131';
  const platformToken = process.platform === 'darwin'
    ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'win32'
      ? 'Windows NT 10.0; Win64; x64'
      : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${platformToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

/**
 * Builds browser context options without forcing stale Chrome version headers or mismatched timezones.
 * @param {{ headless: boolean, browserVersion?: string }} opts
 * @returns {import('playwright').BrowserContextOptions}
 */
function buildContextOptions({ headless, browserVersion }) {
  return {
    viewport: { width: 1440, height: 900 },
    ...(headless && browserVersion ? { userAgent: buildHeadlessUserAgent(browserVersion) } : {}),
    locale: 'en-US',
    permissions: [],
  };
}

/**
 * Script injected into page contexts to eliminate common bot-detection tells.
 */
function stealthInitScript() {
  // 1. Hide navigator.webdriver if still exposed
  if (navigator.webdriver) {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  }

  // 2. Mock realistic window.chrome runtime
  const win = /** @type {any} */ (window);
  if (!win.chrome) {
    win.chrome = {
      app: {
        isInstalled: false,
        InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
        RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
      },
      runtime: {
        OnInstalledReason: { CHROME_UPDATE: 'chrome_update', INSTALL: 'install' },
      },
      loadTimes: () => {},
      csi: () => {},
    };
  } else if (!win.chrome.runtime) {
    win.chrome.runtime = {
      OnInstalledReason: { CHROME_UPDATE: 'chrome_update', INSTALL: 'install' },
    };
  }

  // 3. Mock navigator.plugins if empty
  if (!navigator.plugins || navigator.plugins.length === 0) {
    const fakePlugins = [
      { name: 'PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Chrome PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
      { name: 'Chromium PDF Viewer', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
    ];
    Object.defineProperty(navigator, 'plugins', {
      get: () => Object.assign(fakePlugins, {
        item: (/** @type {number} */ i) => fakePlugins[i],
        namedItem: (/** @type {string} */ name) => fakePlugins.find(p => p.name === name),
        refresh: () => {},
        length: fakePlugins.length,
      }),
    });
  }

  // 4. Populate navigator.languages only if empty
  if (!navigator.languages || navigator.languages.length === 0) {
    Object.defineProperty(navigator, 'languages', { get: () => ['en-US', 'en'] });
  }
}

/**
 * Launches an anti-detection stealth browser session.
 * @param {{
 *   persistent?: boolean,
 *   profileDir?: string,
 *   headless?: boolean,
 *   extraArgs?: string[],
 * }} [options]
 * @returns {Promise<{
 *   browser?: Browser,
 *   context: BrowserContext,
 *   page: Page,
 *   close: () => Promise<void>,
 * }>}
 */
export async function createStealthContext(options = {}) {
  const {
    persistent = false,
    profileDir = join(process.cwd(), '.diagnostics', 'profiles', 'oracle-profile'),
    headless = true,
    extraArgs = [],
  } = options;

  const args = [
    '--disable-blink-features=AutomationControlled',
    '--no-sandbox',
    '--disable-infobars',
    '--deny-permission-prompts',
    ...extraArgs,
  ];

  if (persistent) {
    await mkdir(profileDir, { recursive: true });
    const contextOptions = buildContextOptions({ headless });
    let context;
    try {
      context = await chromium.launchPersistentContext(profileDir, {
        channel: 'chrome',
        headless,
        args,
        ...contextOptions,
      });
    } catch {
      context = await chromium.launchPersistentContext(profileDir, {
        headless,
        args,
        ...contextOptions,
      });
    }

    await context.addInitScript(stealthInitScript);
    const page = context.pages()[0] || await context.newPage();
    return {
      context,
      page,
      close: async () => { await context.close(); },
    };
  }

  // Ephemeral context
  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless,
      args,
    });
  } catch {
    browser = await chromium.launch({
      headless,
      args,
    });
  }

  const contextOptions = buildContextOptions({ headless, browserVersion: browser.version() });
  const context = await browser.newContext(contextOptions);
  await context.addInitScript(stealthInitScript);
  const page = await context.newPage();

  return {
    browser,
    context,
    page,
    close: async () => {
      await context.close();
      await browser.close();
    },
  };
}

/**
 * Scrolls an element into the vertical center of the viewport, compensating for inner scroll containers.
 * @param {Locator} locator
 */
export async function centerInViewport(locator) {
  await locator.evaluate(el => {
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const targetY = globalThis.innerHeight / 2;
    /** @param {DOMRect} r */
    const isOffCenter = r => r.top < 160 || r.bottom > globalThis.innerHeight - 160;
    if (isOffCenter(el.getBoundingClientRect())) {
      /** @type {Element | null} */
      let anc = el.parentElement;
      while (anc) {
        const style = globalThis.getComputedStyle(anc);
        if (/(auto|scroll|overlay)/.test(style.overflowY) && anc.scrollHeight > anc.clientHeight) {
          const cur = el.getBoundingClientRect();
          const delta = (cur.top + cur.height / 2) - targetY;
          if (Math.abs(delta) > 20) {
            anc.scrollBy({ top: delta, behavior: 'instant' });
          }
        }
        const root = anc.parentElement ? null : anc.getRootNode?.();
        anc = anc.parentElement || (root && 'host' in root ? /** @type {Element} */ (root.host) : null);
      }
      const finalRect = el.getBoundingClientRect();
      if (isOffCenter(finalRect)) {
        globalThis.scrollBy({ top: (finalRect.top + finalRect.height / 2) - targetY, behavior: 'instant' });
      }
    }
  }).catch(() => {});
}

/**
 * Types text with human-mimicking inter-keystroke jitter (60-140ms variance).
 * @param {Locator} locator
 * @param {string} text
 * @param {{ minDelay?: number, maxDelay?: number }} [options]
 */
export async function humanType(locator, text, options = {}) {
  const { minDelay = 60, maxDelay = 140 } = options;
  await centerInViewport(locator);
  await locator.click().catch(() => locator.focus());
  await new Promise(r => globalThis.setTimeout(r, Math.floor(Math.random() * 80) + 100));

  const keyboard = locator.page().keyboard;
  for (const char of text) {
    await keyboard.type(char, { delay: 0 });
    const jitter = Math.floor(Math.random() * (maxDelay - minDelay)) + minDelay;
    await new Promise(r => globalThis.setTimeout(r, jitter));
  }

  await locator.dispatchEvent('input');
  await new Promise(r => globalThis.setTimeout(r, 150));
}

/**
 * Moves mouse cursor smoothly to target element, hovers briefly, and clicks.
 * @param {Page} page
 * @param {Locator} locator
 * @param {{ delay?: number, timeout?: number }} [options]
 */
export async function humanClick(page, locator, options = {}) {
  const { delay = 150, timeout = 10_000 } = options;
  await centerInViewport(locator);
  await locator.waitFor({ state: 'visible', timeout: Math.min(timeout, 5000) }).catch(() => {});
  const box = await locator.boundingBox({ timeout: 5000 }).catch(() => null);
  if (box) {
    const targetX = box.x + box.width / 2 + (Math.random() * 6 - 3);
    const targetY = box.y + box.height / 2 + (Math.random() * 6 - 3);
    await page.mouse.move(targetX, targetY, { steps: 5 });
    await new Promise(r => globalThis.setTimeout(r, delay));
    await page.mouse.click(targetX, targetY);
  } else {
    await locator.hover().catch(() => {});
    await new Promise(r => globalThis.setTimeout(r, delay));
    await locator.click({ timeout });
  }
}
