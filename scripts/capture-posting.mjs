// Status: DRAFT
/* global document, window */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { URL } from 'node:url';
import { createStealthContext } from '../src/oracle/browser-factory.mjs';
import { loginPhase } from '../src/oracle/login-phase.mjs';

try {
  process.loadEnvFile('.env');
} catch {
  // .env absent or loaded via shell
}

const email = process.env.TEST_EMAIL || process.env.ORACLE_TEST_EMAIL;
const surname = process.env.ORACLE_TEST_SURNAME;

/** @param {string[]} args */
function getTargetUrl(args) {
  const urlIdx = args.indexOf('--url');
  const supplied = urlIdx === -1 ? undefined : args[urlIdx + 1];
  if (supplied) return supplied;
  return 'https://iayzqy.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/260711';
}

async function main() {
  const targetUrl = getTargetUrl(process.argv.slice(2));
  const urlObj = new URL(targetUrl);
  const slug = `${urlObj.hostname.split('.')[0]}-${urlObj.pathname.split('/').filter(Boolean).pop()}`;

  console.log(`[AUDIT] Starting capture and visual inventory for ${slug}`);
  console.log(`URL: ${targetUrl}`);

  const testEmail = email;
  if (!testEmail) throw new Error('Missing TEST_EMAIL in environment');

  const auditDir = join(process.cwd(), '.diagnostics', 'audit', slug);
  await mkdir(auditDir, { recursive: true });

  const session = await createStealthContext({
    persistent: false,
    headless: true,
  });
  const { page } = session;

  try {
    console.log(`Step 1: Logging in via loginPhase...`);
    await loginPhase({ page, url: targetUrl, email: testEmail, surname });
    console.log(`Logged in successfully: reached ${page.url()}`);

    console.log(`Waiting for Oracle JET component hydration (8s)...`);
    await page.waitForTimeout(8000);

    const screenshotPath = join(auditDir, `section-1.png`);
    await page.screenshot({ path: screenshotPath, fullPage: true });
    console.log(`Saved full-page screenshot to: ${screenshotPath}`);

    const inventory = await page.evaluate(() => {
      /** @param {Element} el */
      const isVisible = (el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && window.getComputedStyle(el).visibility !== 'hidden' && window.getComputedStyle(el).display !== 'none';
      };

      const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6, legend, .oj-form-layout-item label, .input-row__label'))
        .filter(isVisible)
        .map(h => ({
          tag: h.tagName.toLowerCase(),
          text: (h.textContent || '').trim().replace(/\s+/g, ' '),
          classes: h.className,
        }));

      const interactive = Array.from(document.querySelectorAll('input, select, textarea, [role="combobox"], [role="radiogroup"], [role="checkbox"], [role="radio"], button, a, oj-select-single, oj-combobox-one, oj-radioset, oj-checkboxset'))
        .map(el => {
          const rect = el.getBoundingClientRect();
          const cs = window.getComputedStyle(el);
          const visible = rect.width > 0 && rect.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
          const tag = el.tagName.toLowerCase();
          const type = el.getAttribute('type') || '';
          const role = el.getAttribute('role') || '';
          const name = el.getAttribute('name') || '';
          const id = el.id || '';
          const ariaLabel = el.getAttribute('aria-label') || '';
          const text = (el.textContent || '').trim().replace(/\s+/g, ' ');

          // Check if this is a repeater or action button
          const isAddTrigger = /add|\+/i.test(text) || /add|\+/i.test(ariaLabel);

          return {
            tag,
            type,
            role,
            name,
            id,
            ariaLabel,
            text: text.slice(0, 100),
            visible,
            opacity: cs.opacity,
            isAddTrigger,
            classes: el.className,
          };
        });

      return {
        url: window.location.href,
        title: document.title,
        headings,
        interactive,
      };
    });

    const inventoryPath = join(auditDir, `dom-inventory.json`);
    await writeFile(inventoryPath, JSON.stringify(inventory, null, 2), 'utf8');
    console.log(`Saved DOM inventory to: ${inventoryPath}`);
  } catch (err) {
    const errorScreenshot = join(auditDir, `error.png`);
    await page.screenshot({ path: errorScreenshot, fullPage: true }).catch(() => {});
    console.error(`Audit failed:`, err);
    process.exitCode = 1;
  } finally {
    await session.close();
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
