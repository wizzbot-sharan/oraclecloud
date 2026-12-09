// Status: DRAFT
/* global window, navigator */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

/** @typedef {import('playwright').Browser} Browser */
/** @typedef {import('playwright').BrowserContext} BrowserContext */
/** @typedef {import('playwright').Page} Page */
/** @typedef {import('playwright').Locator} Locator */
/** @typedef {{ server: string, username?: string, password?: string }} ProxyConfig */

/**
 * Parses comma-separated proxy URLs from `PROXY_URLS` into Playwright proxy configs.
 * @param {string | undefined} raw
 * @returns {ProxyConfig[]}
 */
export function parseProxyUrls(raw) {
  if (!raw || !raw.trim()) return [];
  /** @type {ProxyConfig[]} */
  const proxies = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    try {
      const parsed = new globalThis.URL(trimmed);
      if (!['http:', 'https:', 'socks5:'].includes(parsed.protocol)) continue;
      proxies.push({
        server: `${parsed.protocol}//${parsed.host}`,
        ...(parsed.username ? { username: decodeURIComponent(parsed.username) } : {}),
        ...(parsed.password ? { password: decodeURIComponent(parsed.password) } : {}),
      });
    } catch {
      // Skip malformed proxy entries
    }
  }
  return proxies;
}

/**
 * Deterministically picks a sticky proxy for a worker or client key.
 * @param {ProxyConfig[]} proxies
 * @param {string} key
 * @returns {ProxyConfig | undefined}
 */
export function selectProxyForKey(proxies, key) {
  if (!Array.isArray(proxies) || proxies.length === 0) return undefined;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return proxies[(hash >>> 0) % proxies.length];
}

/** @typedef {{ viewport: { width: number, height: number }, hardwareConcurrency: number, deviceMemory: number }} FingerprintPreset */

/** @type {FingerprintPreset[]} */
const FINGERPRINT_PRESETS = [
  { viewport: { width: 1440, height: 900 }, hardwareConcurrency: 8, deviceMemory: 8 },
  { viewport: { width: 1536, height: 864 }, hardwareConcurrency: 12, deviceMemory: 8 },
  { viewport: { width: 1366, height: 768 }, hardwareConcurrency: 4, deviceMemory: 8 },
  { viewport: { width: 1280, height: 800 }, hardwareConcurrency: 8, deviceMemory: 8 },
];

/**
 * Deterministically selects a realistic desktop fingerprint preset for a worker or client key.
 * @param {string} [key]
 * @returns {FingerprintPreset}
 */
export function selectFingerprintPreset(key) {
  if (!key) return /** @type {FingerprintPreset} */ (FINGERPRINT_PRESETS[0]);
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return /** @type {FingerprintPreset} */ (FINGERPRINT_PRESETS[(hash >>> 0) % FINGERPRINT_PRESETS.length]);
}

/** @type {string | null} */
let cachedBrowserVersion = null;

/**
 * Detects and caches the launched Chrome/Chromium version once per process
 * so persistent headless contexts match local Chrome or Railway Chromium.
 * @param {string[]} args
 * @returns {Promise<string | undefined>}
 */
async function detectBrowserVersion(args) {
  if (cachedBrowserVersion) return cachedBrowserVersion;
  let probe;
  try {
    probe = await chromium.launch({ channel: 'chrome', headless: true, args });
  } catch {
    probe = await chromium.launch({ headless: true, args });
  }
  try {
    cachedBrowserVersion = probe.version();
    return cachedBrowserVersion;
  } finally {
    await probe.close().catch(() => {});
  }
}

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
 * @param {{ headless: boolean, browserVersion?: string, preset?: FingerprintPreset }} opts
 * @returns {import('playwright').BrowserContextOptions}
 */
function buildContextOptions({ headless, browserVersion, preset }) {
  const viewport = preset?.viewport || { width: 1440, height: 900 };
  return {
    viewport,
    screen: viewport,
    ...(headless ? { userAgent: buildHeadlessUserAgent(browserVersion) } : {}),
    locale: 'en-US',
    permissions: [],
  };
}

/**
 * Script injected into page contexts to eliminate common bot-detection tells.
 * @param {FingerprintPreset} [preset]
 */
function stealthInitScript(preset) {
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

  // 5. Align outerWidth/outerHeight with innerWidth/innerHeight in headless
  const targetWidth = preset?.viewport?.width || 1440;
  const targetHeight = preset?.viewport?.height || 900;
  if (window.outerWidth === 0) {
    Object.defineProperty(window, 'outerWidth', { get: () => window.innerWidth || targetWidth });
  }
  if (window.outerHeight === 0) {
    Object.defineProperty(window, 'outerHeight', { get: () => window.innerHeight || targetHeight });
  }

  // 6. Apply realistic deterministic hardwareConcurrency / deviceMemory
  const targetCores = preset?.hardwareConcurrency || 8;
  const targetMemory = preset?.deviceMemory || 8;
  Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => targetCores });
  Object.defineProperty(navigator, 'deviceMemory', { get: () => targetMemory });

  // 7. Normalize permissions.query for notifications in headless
  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    const origQuery = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (/** @type {any} */ params) => {
      if (params && params.name === 'notifications') {
        return Promise.resolve(/** @type {any} */ ({ state: 'default', onchange: null }));
      }
      return origQuery(params);
    };
  }

  // 8. Mask SwiftShader software WebGL renderer strings
  const isMac = /Mac/i.test(navigator.platform);
  const maskedVendor = isMac ? 'Google Inc. (Apple)' : 'Google Inc. (Intel)';
  const maskedRenderer = isMac
    ? 'ANGLE (Apple, Apple M1, OpenGL 4.1)'
    : 'ANGLE (Intel, Mesa Intel(R) UHD Graphics 630, OpenGL 4.6)';
  /** @param {any} proto */
  const patchWebGL = (proto) => {
    if (!proto || typeof proto.getParameter !== 'function') return;
    const origGetParam = proto.getParameter;
    proto.getParameter = function getParameter(/** @type {number} */ param) {
      const val = origGetParam.call(this, param);
      if (param === 37445 && typeof val === 'string' && /Google Inc/i.test(val)) return maskedVendor;
      if (param === 37446 && typeof val === 'string' && /SwiftShader/i.test(val)) return maskedRenderer;
      return val;
    };
  };
  patchWebGL(win.WebGLRenderingContext?.prototype);
  patchWebGL(win.WebGL2RenderingContext?.prototype);
}

/**
 * Launches an anti-detection stealth browser session.
 * @param {{
 *   persistent?: boolean,
 *   profileDir?: string,
 *   storageStatePath?: string,
 *   fingerprintKey?: string,
 *   proxy?: ProxyConfig,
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
    storageStatePath,
    fingerprintKey,
    proxy,
    headless = true,
    extraArgs = [],
  } = options;
  const preset = selectFingerprintPreset(fingerprintKey);

  const args = [
    '--disable-blink-features=AutomationControlled',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-infobars',
    '--deny-permission-prompts',
    ...extraArgs,
  ];

  if (persistent) {
    await mkdir(profileDir, { recursive: true });
    const browserVersion = headless ? await detectBrowserVersion(args) : undefined;
    const contextOptions = buildContextOptions({ headless, browserVersion, preset });
    let context;
    try {
      context = await chromium.launchPersistentContext(profileDir, {
        channel: 'chrome',
        headless,
        args,
        ...(proxy ? { proxy } : {}),
        ...contextOptions,
      });
    } catch {
      context = await chromium.launchPersistentContext(profileDir, {
        headless,
        args,
        ...(proxy ? { proxy } : {}),
        ...contextOptions,
      });
    }

    await context.addInitScript(stealthInitScript, preset);
    const initialPage = context.pages()[0];
    const page = await context.newPage();
    if (initialPage && initialPage !== page) await initialPage.close().catch(() => {});
    return {
      context,
      page,
      close: async () => { await context.close(); },
    };
  }

  // Ephemeral context (optionally backed by lightweight per-client storageState JSON)
  let browser;
  try {
    browser = await chromium.launch({
      channel: 'chrome',
      headless,
      args,
      ...(proxy ? { proxy } : {}),
    });
  } catch {
    browser = await chromium.launch({
      headless,
      args,
      ...(proxy ? { proxy } : {}),
    });
  }
  cachedBrowserVersion = browser.version();

  let hasValidStorageState = false;
  if (storageStatePath) {
    try {
      JSON.parse(await readFile(storageStatePath, 'utf8'));
      hasValidStorageState = true;
    } catch {
      hasValidStorageState = false;
    }
  }

  const contextOptions = {
    ...buildContextOptions({ headless, browserVersion: browser.version(), preset }),
    ...(hasValidStorageState ? { storageState: storageStatePath } : {}),
  };
  const context = await browser.newContext(contextOptions);
  await context.addInitScript(stealthInitScript, preset);
  const page = await context.newPage();

  return {
    browser,
    context,
    page,
    close: async () => {
      if (storageStatePath) {
        await mkdir(dirname(storageStatePath), { recursive: true });
        await context.storageState({ path: storageStatePath }).catch(() => {});
      }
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
 * Types text with human-mimicking inter-keystroke jitter (60-200ms variance).
 * @param {Locator} locator
 * @param {string} text
 * @param {{ minDelay?: number, maxDelay?: number }} [options]
 */
export async function humanType(locator, text, options = {}) {
  const { minDelay = 60, maxDelay = 200 } = options;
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
