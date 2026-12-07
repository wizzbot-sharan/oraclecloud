// Status: DRAFT
/* global window, document */
import { humanClick, humanType } from './browser-factory.mjs';

const MAIL_BASE = 'https://zoho-mail-reader.onrender.com/api/zoho/ui';
const STEP_MS = 10_000;
const INITIAL_WAIT_MS = 20_000;
const TRANSITION_MS = 25_000;
const POLL_MS = 10_000;
const MAIL_LIMIT_MS = 180_000;
/** @typedef {import('playwright').Page} Page */
/** @typedef {{messageId:string, folderId:string, from:string, to:string, receivedTime:string, subject:string}} MailMessage */
/** @typedef {{accountId:string, messages:MailMessage[]}} Inbox */

/** @param {string} url */
export function isApplicationSection(url) {
  return /(?:^|\/)(?:easy-)?apply\/section\/1$/.test(new globalThis.URL(url).pathname);
}

/** @param {string} url */
export function isEmailPage(url) {
  return /(?:^|\/)(?:easy-)?apply\/email$/.test(new globalThis.URL(url).pathname);
}

/** @param {string} url */
export function isEasyApplyPage(url) {
  return /(?:^|\/)easy-apply$/.test(new globalThis.URL(url).pathname);
}

/** @param {Page} page */
export function findEmailField(page) {
  return page.locator('input[type="email"][name="primary-email"], input[id^="primary-email"]').first()
    .or(page.getByRole('textbox', { name: /email/i }).first());
}

/** @param {number} singleCount @param {number} digitCount */
export function otpLayout(singleCount, digitCount) {
  if (singleCount === 1 && digitCount === 0) return 'single';
  if (singleCount === 0 && digitCount === 6) return 'segmented';
  throw new Error('unknown_otp_layout');
}

/** @param {MailMessage[]} messages @param {Set<string>} baselineIds @param {number} requestedAt @param {string} email @param {string} [senderDomain] @param {string} [jobUrl] */
export function selectNewOtpMessage(messages, baselineIds, requestedAt, email, senderDomain, jobUrl) {
  if (!senderDomain && !jobUrl) throw new Error('unknown_sender');
  let host = '';
  if (jobUrl) {
    try {
      host = new globalThis.URL(jobUrl).hostname.toLowerCase();
    } catch {
      host = '';
    }
  }
  const matches = messages.filter(message => {
    const recipient = (message.to || '').replace(/&(?:lt|gt);/gi, '').replace(/[<>\s]/g, '').toLowerCase();
    const sender = (message.from || '').match(/@([\w.-]+)/)?.[1]?.toLowerCase() || '';
    const subject = message.subject || '';

    if (baselineIds.has(message.messageId)) return false;
    if (Number(message.receivedTime) < requestedAt) return false;
    if (recipient !== email.toLowerCase()) return false;

    if (senderDomain && sender === senderDomain.toLowerCase()) return true;
    if (host && (sender === host || host.endsWith(`.${sender}`) || sender.endsWith('.oraclecloud.com'))) return true;
    if (!senderDomain && /verification|verify|code|one-time|identity/i.test(subject)) return true;

    return false;
  });
  if (matches.length > 1) throw new Error('ambiguous_mail');
  return matches[0];
}

/** @param {string|undefined} text @param {string|undefined} html */
export function extractSixDigitCode(text, html) {
  const values = [...new Set(`${text || ''} ${html || ''}`.match(/\b\d{6}\b/g) || [])];
  if (values.length !== 1) throw new Error(values.length ? 'ambiguous_code' : 'missing_code');
  const code = values[0];
  if (!code) throw new Error('missing_code');
  return code;
}

/** @param {string} path @param {string} email @param {Record<string,string|number>} params @param {typeof fetch} fetchImpl @returns {Promise<unknown>} */
async function mailboxJson(path, email, params, fetchImpl) {
  const url = new globalThis.URL(`${MAIL_BASE}/${path}`);
  url.searchParams.set('email', email);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetchImpl(url, { signal: globalThis.AbortSignal.timeout(STEP_MS) });
  if (!response.ok) throw new Error('mail_api_error');
  return response.json();
}

/** @param {string} email @param {typeof fetch} fetchImpl @returns {Promise<Inbox>} */
async function inbox(email, fetchImpl) {
  return /** @type {Promise<Inbox>} */ (mailboxJson('inbox', email, { limit: 10, start: 1 }, fetchImpl));
}

/** @param {string} email @param {string} senderDomain @param {Set<string>} baselineIds @param {number} requestedAt @param {typeof fetch} fetchImpl @param {()=>number} now @param {(ms:number)=>Promise<void>} sleep @param {string} [jobUrl] */
async function pollCode(email, senderDomain, baselineIds, requestedAt, fetchImpl, now, sleep, jobUrl) {
  const deadline = now() + MAIL_LIMIT_MS;
  while (now() <= deadline) {
    const current = await inbox(email, fetchImpl);
    const match = selectNewOtpMessage(current.messages || [], baselineIds, requestedAt, email, senderDomain, jobUrl);
    if (match) {
      const full = /** @type {{message?:{textContent?:string,htmlContent?:string}}} */ (await mailboxJson('message', email, {
        accountId: current.accountId,
        folderId: match.folderId,
        messageId: match.messageId,
      }, fetchImpl));
      return extractSixDigitCode(full.message?.textContent, full.message?.htmlContent);
    }
    if (now() + POLL_MS > deadline) break;
    await sleep(POLL_MS);
  }
  throw new Error('otp_timeout');
}

/** @param {Page} page @param {'heading'|'main'|'textbox'} role @param {string|RegExp} name */
async function visible(page, role, name) {
  return page.getByRole(role, { name }).isVisible().catch(() => false);
}

/** @param {Page} page */
async function checkBlockedOrCaptcha(page) {
  const hasHcaptcha = await page.locator('iframe[src*="hcaptcha.com"], .h-captcha, [data-hcaptcha-widget-id]').first().isVisible().catch(() => false);
  if (hasHcaptcha || await page.getByText(/captcha|security challenge/i).first().isVisible().catch(() => false)) throw new Error('captcha_detected');
  if (await page.getByText(/W4S-101|Blocked by WAF4SaaS/i).first().isVisible().catch(() => false)) {
    throw new Error('oracle_service_error');
  }
}

/** @param {Page} page @param {()=>number} now @param {(ms:number)=>Promise<void>} sleep @param {Array<{status:number,url:string}>} [failedResponses] @param {number} [timeoutMs] @param {()=>boolean} [hasServiceError] */
async function waitForState(page, now, sleep, failedResponses = [], timeoutMs = TRANSITION_MS, hasServiceError = () => false) {
  const deadline = now() + timeoutMs;
  while (now() <= deadline) {
    await checkBlockedOrCaptcha(page);
    if (hasServiceError()) throw new Error('oracle_service_error');
    if (isApplicationSection(page.url())) return 'section';
    const hasFormSection = await page.locator('.apply-flow-section, form-builder, [data-scroll-spy="apply-flow-blocks"]').first().isVisible().catch(() => false);
    if (hasFormSection && !isEmailPage(page.url()) && !isEasyApplyPage(page.url())) return 'section';

    if (await visible(page, 'heading', /confirm your identity|verify your identity|verify it'?s you|enter (your )?verification code|verify your email/i)) return 'otp';
    if (await page.getByRole('textbox', { name: /digit [1-6] of six|verification code digit/i }).first().isVisible().catch(() => false)) return 'otp';
    if (await page.getByRole('button', { name: /send new code|resend code/i }).first().isVisible().catch(() => false)) return 'otp';
    if (await visible(page, 'textbox', /Last Name/i) && !page.url().endsWith('/section/1')) return 'last_name';
    if (await page.locator('a.quick-apply-flow__manually--link').first().isVisible().catch(() => false)) return 'easy_apply';
    if (await page.getByText(/Enter Email Address in the format/i).isVisible().catch(() => false)) throw new Error('email_validation');
    if (await page.getByText(/Something went wrong|Try again later/i).first().isVisible().catch(() => false)) {
      if (failedResponses.length > 0) {
        console.warn(`[DIAGNOSTIC] Oracle REST service error detected: ${failedResponses.map(r => `HTTP ${r.status} on ${r.url}`).join('; ')}`);
      }
      throw new Error('oracle_service_error');
    }
    await sleep(250);
  }
  throw new Error('unknown_state');
}

/** @param {Page} page */
export async function dismissCookieBanner(page) {
  for (const name of [/^Decline( Optional)? Cookies$/i, /^Decline All$/i, /^Decline$/i, /^Dismiss$/i, /^Close$/i, /^Accept All$/i, /^Accept Cookies$/i, /^Accept$/i, /^(x|×)$/i]) {
    const button = page.getByRole('button', { name }).first();
    if (await button.isVisible().catch(() => false)) {
      await button.click({ timeout: STEP_MS });
      return;
    }
  }
  const icon = page.locator('[role="dialog"] button[aria-label*="close" i], [role="dialog"] button[title*="close" i]').first();
  if (await icon.isVisible().catch(() => false)) await icon.click({ timeout: STEP_MS });
}

/** @param {Page} page */
async function dismissPreEmailModal(page) {
  const dialogs = await page.getByRole('dialog').all();
  for (const dialog of dialogs) {
    if (!await dialog.isVisible()) continue;
    const text = (await dialog.innerText()).slice(0, 300);
    if (/cookie|consent/i.test(text)) {
      await dismissCookieBanner(page);
      continue;
    }
    if (/location|language|region/i.test(text)) {
      const english = dialog.getByRole('button', { name: /^English$/i }).first();
      const dismiss = dialog.getByRole('button', { name: /^(Dismiss|Close|Not Now|Skip)$/i }).first();
      if (await english.isVisible().catch(() => false)) await english.click({ timeout: STEP_MS });
      else if (await dismiss.isVisible().catch(() => false)) await dismiss.click({ timeout: STEP_MS });
      else throw new Error('unknown_modal');
      continue;
    }
    throw new Error('unknown_modal');
  }
}

/** @param {Page} page @param {(ms:number)=>Promise<void>} sleep */
async function clickApply(page, sleep) {
  const name = /^(apply( now)?|submit interest)$/i;
  const candidates = [
    page.getByRole('button', { name }).first(),
    page.getByRole('link', { name }).first(),
    page.locator('button:has-text("Apply"), a:has-text("Apply")').first(),
    page.locator('[data-qa*="apply" i], [aria-label*="Apply" i]').first(),
  ];

  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    for (const candidate of candidates) {
      if (await candidate.isVisible().catch(() => false)) {
        await sleep(Math.floor(Math.random() * 200) + 200);
        return humanClick(page, candidate, { timeout: 5000 });
      }
    }

    const atBottom = await page.evaluate(() => {
      const { innerHeight, scrollY } = window;
      const { scrollHeight } = document.documentElement;
      return scrollHeight > innerHeight + 100 && innerHeight + scrollY >= scrollHeight - 60;
    }).catch(() => false);
    if (atBottom) break;

    const wheelStep = Math.floor(Math.random() * 200) + 250;
    await page.mouse.wheel(0, wheelStep);
    await sleep(Math.floor(Math.random() * 350) + 350);
  }

  for (const candidate of candidates) {
    if (await candidate.count() > 0) {
      await candidate.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      if (await candidate.isVisible().catch(() => false)) {
        return humanClick(page, candidate, { timeout: 5000 });
      }
    }
  }

  throw new Error('unknown_state');
}

/** @param {Page} page */
export async function clickManualApply(page) {
  const manualLink = page.locator('a.quick-apply-flow__manually--link, a[data-i18n-token="standard_flow_link"]').first()
    .or(page.getByRole('link', { name: /^manually$/i }).first());
  await manualLink.waitFor({ state: 'visible', timeout: STEP_MS });
  await dismissCookieBanner(page).catch(() => {});
  await humanClick(page, manualLink);
  const hidden = await manualLink.waitFor({ state: 'hidden', timeout: 2000 }).then(() => true).catch(() => false);
  if (!hidden && isEasyApplyPage(page.url())) {
    await manualLink.evaluate((el) => {
      if (el instanceof window.HTMLElement) el.click();
    }).catch(() => {});
  }
}

/** @param {Page} page */
export async function clickNext(page) {
  const named = page.getByRole('button', { name: /^(next|continue|forward)$/i }).first();
  const primary = page.locator('button.apply-flow-pagination__button.theme-color-1').first();
  const arrow = page.locator('button.apply-flow-pagination__button').last();
  const target = named.or(primary).or(arrow);
  await target.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  const chosen = (await named.isVisible().catch(() => false))
    ? named
    : (await primary.isVisible().catch(() => false))
      ? primary
      : arrow;
  return humanClick(page, chosen);
}

/** @param {Page} page @param {(ms:number)=>Promise<void>} sleep */
async function handleConsentCheckbox(page, sleep) {
  const termsLink = page.getByRole('link', { name: 'terms and conditions' }).first();
  if (await termsLink.isVisible().catch(() => false)) {
    await termsLink.click({ timeout: STEP_MS });
    await sleep(500);
    const agree = page.getByRole('dialog').getByRole('button', { name: /agree|accept/i }).first();
    if (await agree.isVisible().catch(() => false)) {
      await agree.click({ timeout: STEP_MS });
      await sleep(600);
      return;
    }
  }

  const checkbox = page.getByRole('checkbox').first();
  if (await checkbox.count() > 0) {
    if (!await checkbox.isChecked().catch(() => false)) {
      await checkbox.check({ force: true, timeout: STEP_MS }).catch(async () => {
        const btn = page.locator('.apply-flow-input-checkbox__button').first();
        if (await btn.isVisible().catch(() => false)) {
          await btn.click({ timeout: STEP_MS });
        } else {
          const label = page.locator('label').filter({ has: page.locator('input[type="checkbox"]') }).first();
          await label.click({ timeout: STEP_MS });
        }
      });
      await sleep(600);
    }
    return;
  }

  const consentLabels = page.locator('label').filter({ has: page.locator('input[type="checkbox"]') });
  if (await consentLabels.count() === 1) {
    const btn = consentLabels.locator('.apply-flow-input-checkbox__button').first();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click({ timeout: STEP_MS });
    } else {
      await consentLabels.first().click({ timeout: STEP_MS });
    }
    await sleep(600);
  }
}

/** @param {Page} page @param {string} code */
async function fillOtp(page, code) {
  const namedDigits = page.getByRole('textbox', { name: /digit [1-6] of six|verification code digit/i });
  if (await namedDigits.count() === 6) {
    for (let digit = 0; digit < 6; digit++) {
      await namedDigits.nth(digit).fill(code[digit] || '', { timeout: STEP_MS });
    }
    return;
  }

  const allTextboxes = await page.getByRole('textbox').all();
  const visibleBoxes = [];
  for (const box of allTextboxes) {
    if (await box.isVisible()) visibleBoxes.push(box);
  }

  const singleCount = visibleBoxes.length === 1 ? 1 : 0;
  const digitCount = visibleBoxes.length === 6 ? 6 : (visibleBoxes.length !== 1 ? visibleBoxes.length : 0);
  const layout = otpLayout(singleCount, digitCount);
  if (layout === 'single') {
    await visibleBoxes[0]?.fill(code, { timeout: STEP_MS });
  } else {
    for (let digit = 0; digit < 6; digit++) {
      const input = visibleBoxes[digit];
      if (!input) throw new Error('unknown_otp_layout');
      await input.fill(code[digit] || '', { timeout: STEP_MS });
    }
  }
}

/** @param {{page:Page,url:string,email:string,senderDomain?:string,surname?:string,fetchImpl?:typeof fetch,now?:()=>number,sleep?:(ms:number)=>Promise<void>,log?:(message:string)=>void}} options */
export async function loginPhase({ page, url, email, senderDomain = '', surname, fetchImpl = globalThis.fetch, now = Date.now, sleep = ms => new Promise(resolve => globalThis.setTimeout(resolve, ms)), log = message => console.log(message) }) {
  /** @type {Array<{status:number, url:string}>} */
  const failedResponses = [];
  let serviceError = false;
  let currentStep = 'goto_start';
  /** @param {string} raw */
  const safeUrlTag = raw => { try { const parsed = new globalThis.URL(raw); return `${parsed.hostname}${parsed.pathname}`; } catch { return 'unknown_url'; } };
  /** @param {import('playwright').Response} res */
  const onResponse = (res) => {
    if (res.status() >= 400 && /recruiting|CandidateExperience|hcmRestApi/i.test(res.url())) {
      failedResponses.push({ status: res.status(), url: res.url() });
      if (res.status() === 403 || res.status() === 429) serviceError = true;
    }
  };
  page.on('response', onResponse);

  try {
    log(`[LOGIN] goto_start ${safeUrlTag(url)}`);
    const navRes = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: INITIAL_WAIT_MS });
    const navStatus = navRes?.status?.();
    if (navStatus === 403 || navStatus === 429) throw new Error(`oracle_service_error: HTTP ${navStatus}`);
    log(`[LOGIN] goto_done status=${navStatus ?? 'unknown'} waiting 20s`);
    await sleep(INITIAL_WAIT_MS);
    await checkBlockedOrCaptcha(page);
    if (serviceError) throw new Error('oracle_service_error');
    currentStep = 'apply_click'; log(`[LOGIN] ${currentStep}`);
    await dismissCookieBanner(page);
    await dismissPreEmailModal(page);
    await sleep(600);
    if (!isEmailPage(page.url())) {
      await clickApply(page, sleep);
      await sleep(600);
    }
    const emailField = findEmailField(page);
    await emailField.waitFor({ state: 'visible', timeout: STEP_MS });
    currentStep = 'email_ready'; log(`[LOGIN] ${currentStep}`);
    await sleep(800); // Allow Oracle JET to settle component hydration
    await dismissCookieBanner(page);
    await dismissPreEmailModal(page);
    await sleep(400);

    await handleConsentCheckbox(page, sleep);
    await sleep(400);

    await humanType(emailField, email);
    if (await emailField.inputValue() !== email) await emailField.fill(email, { timeout: STEP_MS });
    await sleep(500);

    const finalCheck = page.getByRole('checkbox').first();
    if (await finalCheck.count() > 0 && !await finalCheck.isChecked().catch(() => false)) {
      await finalCheck.check({ force: true, timeout: STEP_MS }).catch(async () => {
        const btn = page.locator('.apply-flow-input-checkbox__button').first();
        if (await btn.isVisible().catch(() => false)) await btn.click({ timeout: STEP_MS });
      });
      await sleep(500);
    }

    const baseline = await inbox(email, fetchImpl);
    const baselineIds = new Set((baseline.messages || []).map(message => message.messageId));
    const requestedAt = now();
    await sleep(600);
    await clickNext(page);
    currentStep = 'next_clicked'; log(`[LOGIN] ${currentStep}`);
    await sleep(500);

    let usedOtp = false;
    let usedSurname = false;
    let usedEasyApply = false;
    for (let step = 0; step < 4; step++) {
      const state = await waitForState(page, now, sleep, failedResponses, TRANSITION_MS, () => serviceError);
      currentStep = `state_detected=${state}`; log(`[LOGIN] ${currentStep}`);
      if (state === 'section') return page;
      if (state === 'otp' && !usedOtp) {
        usedOtp = true;
        currentStep = 'otp_polling'; log(`[LOGIN] ${currentStep}`);
        const code = await pollCode(email, senderDomain, baselineIds, requestedAt, fetchImpl, now, sleep, url);
        await fillOtp(page, code);
        currentStep = 'otp_verified'; log(`[LOGIN] ${currentStep}`);
        await sleep(500);
        await page.getByRole('button', { name: /verify|confirm/i }).click({ timeout: STEP_MS });
        await sleep(500);
        await page.getByRole('textbox', { name: /digit [1-6] of six|verification code digit/i }).first()
          .or(page.getByRole('heading', { name: /confirm your identity|verify your identity|verify it'?s you|enter (your )?verification code|verify your email/i }))
          .first()
          .waitFor({ state: 'hidden', timeout: TRANSITION_MS })
          .catch(() => { throw new Error('otp_rejected'); });
        continue;
      }
      if (state === 'last_name' && !usedSurname && surname) {
        usedSurname = true;
        await page.getByRole('textbox', { name: /Last Name/i }).fill(surname, { timeout: STEP_MS });
        await sleep(500);
        await page.getByRole('button', { name: /next|verify/i }).click({ timeout: STEP_MS });
        await sleep(500);
        await page.getByRole('textbox', { name: /Last Name/i }).waitFor({ state: 'hidden', timeout: STEP_MS }).catch(() => { throw new Error('surname_rejected'); });
        continue;
      }
      if (state === 'easy_apply' && !usedEasyApply) {
        usedEasyApply = true;
        currentStep = 'easy_apply_manual'; log(`[LOGIN] ${currentStep}`);
        await clickManualApply(page);
        await sleep(500);
        await page.locator('a.quick-apply-flow__manually--link').first().waitFor({ state: 'hidden', timeout: TRANSITION_MS }).catch(() => { throw new Error('easy_apply_redirect_timeout'); });
        continue;
      }
      throw new Error(state === 'last_name' ? 'surname_required' : 'unexpected_state');
    }
    throw new Error('unexpected_state');
  } catch (error) {
    const reason = error instanceof Error ? error.message.split(/[:\s]/)[0] : 'login_failed';
    log(`[LOGIN] failed step=${currentStep} reason=${reason} url=${safeUrlTag(page.url())}`);
    throw error;
  } finally {
    page.off('response', onResponse);
  }
}
