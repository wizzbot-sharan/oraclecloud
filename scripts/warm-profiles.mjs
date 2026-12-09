// Status: DRAFT
import { createStealthContext, parseProxyUrls, selectProxyForKey } from '../src/oracle/browser-factory.mjs';
import { scanProfileDirForWorker } from './oracle-scan-cli.mjs';

try { process.loadEnvFile('.env'); } catch { /* optional local environment */ }

const DEFAULT_URLS = [
  'https://www.wikipedia.org/',
  'https://www.oracle.com/careers/',
];

/**
 * Seeds real cache and cookies into each isolated scanner profile (`scan-1..N`).
 * @param {string[]} args
 */
export async function main(args = []) {
  const headed = args.includes('--headed');
  const workersIdx = args.indexOf('--workers');
  const parsed = workersIdx !== -1 ? Number.parseInt(args[workersIdx + 1] || '3', 10) : 3;
  const workers = Number.isFinite(parsed) && parsed >= 1 && parsed <= 5 ? parsed : 3;
  const proxies = parseProxyUrls(process.env.PROXY_URLS);

  for (let i = 0; i < workers; i += 1) {
    const profileDir = scanProfileDirForWorker(i);
    const proxy = selectProxyForKey(proxies, `scan-${i + 1}`);
    console.log(`[WARM] Warming profile scan-${i + 1} (${profileDir}) headless=${!headed}...`);
    const session = await createStealthContext({
      persistent: true,
      profileDir,
      fingerprintKey: `scan-${i + 1}`,
      ...(proxy ? { proxy } : {}),
      headless: !headed,
    });
    try {
      for (const url of DEFAULT_URLS) {
        await session.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await new Promise(resolve => globalThis.setTimeout(resolve, 1500));
      }
      console.log(`[WARM] Profile scan-${i + 1} ready.`);
    } finally {
      await session.close();
    }
  }
}

if (process.argv[1]?.endsWith('warm-profiles.mjs')) {
  main(process.argv.slice(2)).catch(err => {
    console.error(`Warm profiles failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
