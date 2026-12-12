// Status: DRAFT
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { checkAlreadyApplied, clickManualApply, clickNext, dismissCookieBanner, extractSixDigitCode, findEmailField, isApplicationSection, isEasyApplyPage, loginPhase, pollCode, selectNewOtpMessage, otpLayout, isEmailPage } from '../src/oracle/login-phase.mjs';

const requestedAt = 1_800_000_000_000;
const mailbox = 'scanner@example.test';
const base = { accountId: 'account', folderId: 'folder', subject: 'Welcome', to: '<scanner@example.test>' };

describe('login service errors', () => {
  it.each([403, 429])('stops immediately on navigation HTTP %i', async status => {
    const logs: string[] = [];
    const sleeps: number[] = [];
    const page = {
      on: () => {}, off: () => {}, url: () => 'https://tenant.example/job/1',
      goto: async (_url: string, options: { timeout: number }) => { expect(options.timeout).toBe(20_000); return { status: () => status }; },
    };
    await expect(loginPhase({ page: page as never, url: 'https://tenant.example/job/1', email: mailbox,
      sleep: async ms => { sleeps.push(ms); }, log: message => { logs.push(message); } })).rejects.toThrow('oracle_service_error');
    expect(sleeps).toEqual([]);
    expect(logs.join(' ')).not.toContain(mailbox);
  });
});

describe('OTP message selection', () => {
  it.each(['inbox', 'message'])('tags an HTTP failure while polling %s', async failingOperation => {
    let clock = 1000;
    const fetchImpl = async (input: string | URL) => {
      if (failingOperation === 'inbox' || String(input).includes('/message')) return new Response('private body', { status: 502 });
      return new Response(JSON.stringify({ accountId: 'a', messages: [{ ...base, messageId: 'new', from: 'jobs@employer.test', receivedTime: '2000' }] }), { status: 200 });
    };
    let caught: unknown;
    try { await pollCode(mailbox, 'employer.test', new Set(), 1000, fetchImpl as typeof fetch, () => clock, async ms => { clock += ms; }); }
    catch (error) { caught = error; }
    expect(caught).toMatchObject({ message: 'mail_api_error', failureSite: `login.mail_poll_${failingOperation}`, httpStatus: 502 });
    expect(JSON.stringify(caught)).not.toContain('private body');
  });
  it('ignores unrelated mail that arrives between polls', () => {
    const messages = [
      { ...base, messageId: 'unrelated', from: 'news@elsewhere.test', receivedTime: String(requestedAt + 1000) },
      { ...base, messageId: 'old', from: 'jobs@employer.test', receivedTime: String(requestedAt - 5000) },
      { ...base, messageId: 'otp', from: 'jobs@employer.test', receivedTime: String(requestedAt + 2000) },
    ];
    expect(selectNewOtpMessage(messages, new Set(['old']), requestedAt, mailbox, 'employer.test')?.messageId).toBe('otp');
  });

  it('refuses two plausible OTP messages', () => {
    const messages = ['one', 'two'].map(messageId => ({ ...base, messageId, from: 'jobs@employer.test', receivedTime: String(requestedAt + 1000) }));
    expect(() => selectNewOtpMessage(messages, new Set(), requestedAt, mailbox, 'employer.test')).toThrow('ambiguous_mail');
  });

  it('matches an HTML-escaped recipient returned by Zoho', () => {
    const message = { ...base, messageId: 'otp', to: '&lt;scanner@example.test&gt;', from: 'jobs@employer.test', receivedTime: String(requestedAt + 1000) };
    expect(selectNewOtpMessage([message], new Set(), requestedAt, mailbox, 'employer.test')?.messageId).toBe('otp');
  });

  it('refuses an OTP when neither sender domain nor jobUrl is provided', () => {
    expect(() => selectNewOtpMessage([], new Set(), requestedAt, mailbox, '', '')).toThrow('unknown_sender');
  });

  it('matches tenant host from jobUrl dynamically', () => {
    const jobUrl = 'https://eofe.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_3001/requisitions/preview/82022';
    const message = { ...base, messageId: 'otp-host', from: 'no-reply@eofe.fa.us2.oraclecloud.com', receivedTime: String(requestedAt + 1000) };
    expect(selectNewOtpMessage([message], new Set(), requestedAt, mailbox, '', jobUrl)?.messageId).toBe('otp-host');
  });

  it('matches Oracle Cloud infrastructure relay domains dynamically', () => {
    const jobUrl = 'https://iazbqy.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/11433';
    const message = { ...base, messageId: 'otp-relay', from: 'workflow@workflow.email.us-phoenix-1.ocs.oraclecloud.com', receivedTime: String(requestedAt + 1000) };
    expect(selectNewOtpMessage([message], new Set(), requestedAt, mailbox, '', jobUrl)?.messageId).toBe('otp-relay');
  });

  it('falls back to subject verification keywords when sender is not pre-configured', () => {
    const jobUrl = 'https://example.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/job/100';
    const message = { ...base, messageId: 'otp-subject', from: 'hr@custom-domain.test', subject: 'Your Verification Code', receivedTime: String(requestedAt + 1000) };
    expect(selectNewOtpMessage([message], new Set(), requestedAt, mailbox, '', jobUrl)?.messageId).toBe('otp-subject');
  });

  it('matches custom employer domain with Action Needed application subject', () => {
    const jobUrl = 'https://fa-extu-saasfaprod1.fa.ocs.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/requisitions/preview/4586';
    const message = { ...base, messageId: 'otp-akamai', from: 'hr-akamaijobs@akamai.com', subject: 'Action Needed Regarding Your Akamai Application', receivedTime: String(requestedAt + 1000) };
    expect(selectNewOtpMessage([message], new Set(), requestedAt, mailbox, '', jobUrl)?.messageId).toBe('otp-akamai');
  });
});

it('extracts one code from HTML and rejects ambiguity', () => {
  expect(extractSixDigitCode('', '<p>Your code is <b>123456</b>.</p>')).toBe('123456');
  expect(() => extractSixDigitCode('Codes 123456 and 654321', '')).toThrow('ambiguous_code');
});

it('requires section-one URL path', () => {
  expect(isApplicationSection('https://example.test/apply/section/1')).toBe(true);
  expect(isApplicationSection('https://example.test/apply/email')).toBe(false);
  expect(isApplicationSection('https://example.test/apply/section/2')).toBe(false);
});

it('recognizes an email page before trying Apply again', () => {
  expect(isEmailPage('https://example.test/job/1/apply/email')).toBe(true);
  expect(isEmailPage('https://example.test/job/1')).toBe(false);
});

it('recognizes /easy-apply/section/1 and /easy-apply/email paths', () => {
  expect(isApplicationSection('https://example.test/job/4790/easy-apply/section/1')).toBe(true);
  expect(isApplicationSection('https://example.test/job/4790/easy-apply/email')).toBe(false);
  expect(isEmailPage('https://example.test/job/4790/easy-apply/email')).toBe(true);
  expect(isEasyApplyPage('https://example.test/job/4790/easy-apply')).toBe(true);
  expect(isEasyApplyPage('https://example.test/job/4790/easy-apply/email')).toBe(false);
});

it('accepts one code box or six one-character boxes and rejects other layouts', () => {
  expect(otpLayout(1, 0)).toBe('single');
  expect(otpLayout(0, 6)).toBe('segmented');
  expect(() => otpLayout(0, 4)).toThrow('unknown_otp_layout');
  expect(() => otpLayout(1, 6)).toThrow('unknown_otp_layout');
});

describe('email field locator', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch();
  });

  it.each(['/apply/section/1', '/apply/unknown'])('classifies the visible already applied page at %s', async pathname => {
    const page = await browser.newPage();
    await page.route('https://already.example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<main>You already applied for this job.</main>' }));
    await page.goto(`https://already.example.test${pathname}`);
    await expect(checkAlreadyApplied(page)).rejects.toThrow('already_applied');
    await page.close();
  });

  it('tags a baseline mailbox HTTP failure without storing the mailbox response', async () => {
    const page = await browser.newPage();
    const url = 'https://mail-failure.example.test/job/1/apply/email';
    await page.route('https://mail-failure.example.test/**', route => route.fulfill({ contentType: 'text/html', body: '<main><label for="primary-email-0">Email Address</label><input id="primary-email-0" name="primary-email" type="email"><button>Next</button></main>' }));
    const fetchImpl = async () => new Response('private response body', { status: 503 });
    let caught: unknown;
    try { await loginPhase({ page, url, email: 'synthetic@example.test', fetchImpl: fetchImpl as typeof fetch, sleep: async () => {}, log: () => {} }); }
    catch (error) { caught = error; }
    expect(caught).toMatchObject({ message: 'mail_api_error', failureSite: 'login.mail_baseline_inbox', httpStatus: 503 });
    expect(JSON.stringify(caught)).not.toContain('private response body');
    await page.close();
  });

  afterAll(async () => {
    await browser.close();
  });

  it('locates #primary-email-0 with custom wording and leaves #honey-pot-1 untouched', async () => {
    const page = await browser.newPage();
    await page.setContent(`
      <label for="primary-email-0">What's your email?</label>
      <input type="email" id="primary-email-0" name="primary-email" class="input-row__control" />
      <label for="honey-pot-1">honeypot</label>
      <input type="text" id="honey-pot-1" name="honey-pot" class="input-row__control" />
    `);
    const field = findEmailField(page);
    await field.fill('candidate@example.test');
    expect(await field.getAttribute('id')).toBe('primary-email-0');
    expect(await page.locator('#primary-email-0').inputValue()).toBe('candidate@example.test');
    expect(await page.locator('#honey-pot-1').inputValue()).toBe('');
    await page.close();
  });

  it('locates #primary-email-0 when labeled Email Address', async () => {
    const page = await browser.newPage();
    await page.setContent(`
      <label for="primary-email-0">Email Address</label>
      <input type="email" id="primary-email-0" name="primary-email" class="input-row__control" />
    `);
    const field = findEmailField(page);
    expect(await field.getAttribute('id')).toBe('primary-email-0');
    await page.close();
  });

  it('clicks icon-only Next rather than Cancel sharing pagination class', async () => {
    const page = await browser.newPage();
    await page.setContent(`
      <script>window.__clicked = [];</script>
      <button class="button apply-flow-pagination__button text-color-secondary" aria-label="Cancel" onclick="window.__clicked.push('cancel')">Cancel</button>
      <button class="apply-flow-pagination__button theme-color-1" aria-label="Next" onclick="window.__clicked.push('next')"></button>
    `);
    await clickNext(page);
    expect(await page.evaluate(() => (window as unknown as { __clicked: string[] }).__clicked)).toEqual(['next']);
    await page.close();
  });

  it('clicks plain Decline in a Cookie Consent Message dialog', async () => {
    const page = await browser.newPage();
    await page.setContent(`
      <script>window.__cookieChoice = '';</script>
      <div role="dialog" aria-label="Cookie Consent Message">
        <button onclick="window.__cookieChoice = 'accept'">Accept</button>
        <button onclick="window.__cookieChoice = 'decline'">Decline</button>
      </div>
    `);
    await dismissCookieBanner(page);
    expect(await page.evaluate(() => (window as unknown as { __cookieChoice: string }).__cookieChoice)).toBe('decline');
    await page.close();
  });

  it('clicks manually link on Let\'s make this quick page', async () => {
    const page = await browser.newPage();
    await page.setContent(`
      <script>window.__manualClicked = false;</script>
      <h1>Let's make this quick</h1>
      <div class="quick-apply-flow__manually quick-apply-flow__manually--bottom">
        <span>You can also <a class="quick-apply-flow__manually--link" href="#" onclick="window.__manualClicked = true; return false;">manually</a> fill out your application.</span>
      </div>
    `);
    await clickManualApply(page);
    expect(await page.evaluate(() => (window as unknown as { __manualClicked: boolean }).__manualClicked)).toBe(true);
    await page.close();
  });

  it('completes OTP when easy-apply renders "Verify it\'s you" heading', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://emvo.example.test/hcmUI/CandidateExperience/en/sites/CX_3002/job/4790/easy-apply/email';
    await page.route('https://emvo.example.test/**', async route => {
      const url = route.request().url();
      if (url.includes('/apply/section/1')) {
        await route.fulfill({ contentType: 'text/html', body: '<main><div class="apply-flow-section"><h2>Personal Info</h2></div></main>' });
      } else {
        await route.fulfill({
          contentType: 'text/html',
          body: `
            <main>
              <h1>Authentication screen. Let's get started</h1>
              <label for="primary-email-0">What's your email?</label>
              <input id="primary-email-0" name="primary-email" type="email">
              <button type="button" onclick="
                document.querySelector('main').innerHTML = \`
                  <h1>Verify it's you</h1>
                  <input aria-label='Enter verification code digit 1 of six.'>
                  <input aria-label='Enter verification code digit 2 of six.'>
                  <input aria-label='Enter verification code digit 3 of six.'>
                  <input aria-label='Enter verification code digit 4 of six.'>
                  <input aria-label='Enter verification code digit 5 of six.'>
                  <input aria-label='Enter verification code digit 6 of six.'>
                  <button type='button' onclick='location.href=&quot;https://emvo.example.test/hcmUI/CandidateExperience/en/sites/CX_3002/job/4790/apply/section/1&quot;'>Verify</button>
                  <button type='button'>Send New Code</button>
                \`;
              ">Next</button>
            </main>
          `
        });
      }
    });
    let pollCount = 0;
    const mockFetch = async (input: string | URL) => {
      const u = String(input);
      if (u.includes('/inbox')) {
        pollCount++;
        const messages = pollCount === 1 ? [] : [{ accountId: 'a', folderId: 'f', messageId: 'm1', from: 'noreply@emvo.example.test', to: '<test@example.test>', subject: 'Code', receivedTime: String(Date.now() + 1000) }];
        return new Response(JSON.stringify({ accountId: 'a', messages }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: { textContent: 'Your verification code is 654321' } }), { status: 200 });
    };
    await loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, sleep: async () => {} });
    expect(page.url()).toContain('/apply/section/1');
    await page.close();
  }, 15000);

  it('clicks standard_flow_link manually on /easy-apply even if an initial mouse click is intercepted', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://emvo.example.test/hcmUI/CandidateExperience/en/sites/CX_3002/job/4790';
    await page.route('https://emvo.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/section/1')) {
        await route.fulfill({ contentType: 'text/html', body: '<h1>Job application form</h1><form><input aria-label="First Name"></form>' });
      } else if (reqUrl.endsWith('/easy-apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `<main><label for="primary-email-0">What's your email?</label><input id="primary-email-0" name="primary-email" type="email"><button type="button" onclick="location.href='${baseUrl}/easy-apply'">Next</button></main>`,
        });
      } else if (reqUrl.endsWith('/easy-apply')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `
            <main>
              <h1>Let's make this quick</h1>
              <p>You can also <a class="quick-apply-flow__manually--link" href="#" data-i18n-token="standard_flow_link" onclick="event.preventDefault(); if (!event.isTrusted) location.href='${baseUrl}/apply/section/1';">manually</a> fill out your application.</p>
            </main>
          `,
        });
      } else {
        await route.fulfill({
          contentType: 'text/html',
          body: `<main><button type="button" onclick="location.href='${baseUrl}/easy-apply/email'">Apply</button></main>`,
        });
      }
    });

    const mockFetch = async () => new Response(JSON.stringify({ accountId: 'a', messages: [] }), { status: 200 });
    await loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, sleep: async () => {} });
    expect(page.url()).toContain('/apply/section/1');
    await page.close();
  }, 15000);

  it('fails fast with oracle_service_error on WAF4SaaS W4S-101 block page', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://waf.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/99';
    await page.route('https://waf.example.test/**', async route => {
      await route.fulfill({
        contentType: 'text/html',
        body: '<h1>W4S-101: Blocked by WAF4SaaS</h1><p>RequestId:abc123</p>',
      });
    });
    await expect(loginPhase({ page, url: baseUrl, email: 'test@example.test', sleep: async () => {} })).rejects.toThrow('oracle_service_error');
    await page.close();
  }, 15000);

  it('fails fast with captcha_detected when hCaptcha widget appears after Next', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://cap.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/99';
    await page.route('https://cap.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `<main><label for="primary-email-0">Email Address</label><input id="primary-email-0" name="primary-email" type="email"><button type="button" onclick="document.body.insertAdjacentHTML('beforeend', '<div class=\\'h-captcha\\'><iframe src=\\'https://newassets.hcaptcha.com/captcha/v1/test\\'></iframe></div>')">Next</button></main>`,
        });
      } else {
        await route.fulfill({
          contentType: 'text/html',
          body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>`,
        });
      }
    });
    const mockFetch = async () => new Response(JSON.stringify({ accountId: 'a', messages: [] }), { status: 200 });
    await expect(loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, sleep: async () => {} })).rejects.toThrow('captcha_detected');
    await page.close();
  }, 15000);

  it('ignores MapLibre Close button and still closes cookie consent dialog', async () => {
    const page = await browser.newPage();
    await page.setContent(`
      <div class="maplibregl-popup">
        <button type="button" aria-label="Close" class="maplibregl-popup-close-button" onclick="window.__mapClosed = true">Close</button>
      </div>
      <div role="dialog" aria-label="Cookie Preferences">
        <p>We use cookies to improve your experience.</p>
        <button type="button" onclick="window.__cookieClosed = true; this.closest('[role=dialog]').remove()">Close</button>
      </div>
    `);
    await dismissCookieBanner(page);
    const state = await page.evaluate(() => ({
      mapClosed: Boolean((window as unknown as Record<string, unknown>).__mapClosed),
      cookieClosed: Boolean((window as unknown as Record<string, unknown>).__cookieClosed),
    }));
    expect(state).toEqual({ mapClosed: false, cookieClosed: true });
    await page.close();
  });

  it('fails fast with job_unavailable when posting says no longer available', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://closed.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/1';
    await page.route('https://closed.example.test/**', async route => {
      await route.fulfill({
        contentType: 'text/html',
        body: '<main><h2>This job is no longer available.</h2><button type="button">VIEW ALL JOBS</button></main>',
      });
    });
    await expect(loginPhase({ page, url: baseUrl, email: 'test@example.test', sleep: async () => {} })).rejects.toThrow('job_unavailable');
    await page.close();
  }, 15000);

  it('fails fast with portal_redirect on generic career search home page', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://portal.example.test/en/job/1';
    await page.route('https://portal.example.test/**', async route => {
      await route.fulfill({
        contentType: 'text/html',
        body: '<main><h1>Choose Careers</h1><input placeholder="Job title, skill, keyword" type="text"></main>',
      });
    });
    await expect(loginPhase({ page, url: baseUrl, email: 'test@example.test', sleep: async () => {} })).rejects.toThrow('portal_redirect');
    await page.close();
  }, 15000);

  it('detects hCaptcha challenge iframe by title without .h-captcha wrapper', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://challenge.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/99';
    await page.route('https://challenge.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `<main><label for="primary-email-0">Email Address</label><input id="primary-email-0" name="primary-email" type="email"><button type="button" onclick="document.body.insertAdjacentHTML('beforeend', '<iframe title=\\'Main content of the hCaptcha challenge\\' src=\\'about:blank\\'></iframe>')">Next</button></main>`,
        });
      } else {
        await route.fulfill({
          contentType: 'text/html',
          body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>`,
        });
      }
    });
    const mockFetch = async () => new Response(JSON.stringify({ accountId: 'a', messages: [] }), { status: 200 });
    await expect(loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, sleep: async () => {} })).rejects.toThrow('captcha_detected');
    await page.close();
  }, 15000);

  it('detects "Confirm Your Identity" Last Name gate before OTP heading, submits surname, and rejects immediately when surname is missing', async () => {
    const baseUrl = 'https://ln.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/10';
    const setupPage = async () => {
      const p = await browser.newPage();
      await p.route('https://ln.example.test/**', async route => {
        const reqUrl = route.request().url();
        if (reqUrl.endsWith('/apply/section/1')) {
          await route.fulfill({ contentType: 'text/html', body: '<main><div class="apply-flow-section"><h2>Personal Info</h2></div></main>' });
        } else if (reqUrl.endsWith('/apply/email')) {
          await route.fulfill({
            contentType: 'text/html',
            body: `
              <main>
                <label for="primary-email-0">Email Address</label>
                <input id="primary-email-0" name="primary-email" type="email">
                <button type="button" id="email-next">Next</button>
              </main>
              <script>
                document.getElementById('email-next').addEventListener('click', () => {
                  const main = document.querySelector('main');
                  main.innerHTML = '<h1>Confirm Your Identity</h1><p>We first need to verify your last name.</p><label for="ln">Last Name *</label><input id="ln" type="text"><button type="button" id="ln-next">Next</button>';
                  document.getElementById('ln-next').addEventListener('click', () => {
                    sessionStorage.setItem('submittedSurname', document.getElementById('ln').value);
                    main.innerHTML = '<h1>Verify your identity</h1><input aria-label="Enter verification code digit 1 of six."><input aria-label="Enter verification code digit 2 of six."><input aria-label="Enter verification code digit 3 of six."><input aria-label="Enter verification code digit 4 of six."><input aria-label="Enter verification code digit 5 of six."><input aria-label="Enter verification code digit 6 of six."><button type="button" id="otp-verify">Verify</button><button type="button">Send New Code</button>';
                    document.getElementById('otp-verify').addEventListener('click', () => {
                      location.href = '${baseUrl}/apply/section/1';
                    });
                  });
                });
              </script>
            `,
          });
        } else {
          await route.fulfill({ contentType: 'text/html', body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>` });
        }
      });
      return p;
    };

    const pageWithSurname = await setupPage();
    let lnPollCount = 0;
    const mockFetch = async (input: string | URL) => {
      if (String(input).includes('/inbox')) {
        lnPollCount += 1;
        const messages = lnPollCount === 1 ? [] : [{ accountId: 'a', folderId: 'f', messageId: 'm-ln', from: 'noreply@ln.example.test', to: '<test@example.test>', subject: 'Code', receivedTime: String(Date.now() + 1000) }];
        return new Response(JSON.stringify({ accountId: 'a', messages }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: { textContent: 'Your verification code is 123456' } }), { status: 200 });
    };
    await loginPhase({ page: pageWithSurname, url: baseUrl, email: 'test@example.test', surname: 'Patel', fetchImpl: mockFetch as typeof fetch, sleep: async () => {} });
    expect(pageWithSurname.url()).toContain('/apply/section/1');
    expect(await pageWithSurname.evaluate(() => window.sessionStorage.getItem('submittedSurname'))).toBe('Patel');
    await pageWithSurname.close();

    const pageWithoutSurname = await setupPage();
    await expect(loginPhase({ page: pageWithoutSurname, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, sleep: async () => {} })).rejects.toThrow('surname_required');
    await pageWithoutSurname.close();
  }, 15000);

  it('clicks Send New Code once after 75s without mail and completes login with the resent OTP', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://resend.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/11';
    await page.route('https://resend.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/section/1')) {
        await route.fulfill({ contentType: 'text/html', body: '<main><div class="apply-flow-section"><h2>Personal Info</h2></div></main>' });
      } else if (reqUrl.endsWith('/apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `
            <main>
              <label for="primary-email-0">Email Address</label>
              <input id="primary-email-0" name="primary-email" type="email">
              <button type="button" onclick="
                window.__resendCount = 0;
                document.querySelector('main').innerHTML = \`
                  <h1>Confirm Your Identity</h1>
                  <input aria-label='Enter verification code digit 1 of six.'>
                  <input aria-label='Enter verification code digit 2 of six.'>
                  <input aria-label='Enter verification code digit 3 of six.'>
                  <input aria-label='Enter verification code digit 4 of six.'>
                  <input aria-label='Enter verification code digit 5 of six.'>
                  <input aria-label='Enter verification code digit 6 of six.'>
                  <button type='button' onclick='location.href=&quot;${baseUrl}/apply/section/1&quot;'>Verify</button>
                  <button type='button' onclick='window.__resendCount += 1'>Send New Code</button>
                \`;
              ">Next</button>
            </main>
          `,
        });
      } else {
        await route.fulfill({ contentType: 'text/html', body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>` });
      }
    });

    let clockMs = 1_800_000_000_000;
    const now = () => clockMs;
    const sleep = async (ms: number) => { clockMs += ms; };
    const logs: string[] = [];
    let resentSeenOnPage = false;

    const mockFetch = async (input: string | URL) => {
      if (String(input).includes('/inbox')) {
        const clicks = await page.evaluate(() => (window as unknown as { __resendCount?: number }).__resendCount || 0).catch(() => 0);
        if (clicks > 0) resentSeenOnPage = true;
        const messages = resentSeenOnPage
          ? [{ accountId: 'a', folderId: 'f', messageId: 'm-resent', from: 'noreply@resend.example.test', to: '<test@example.test>', subject: 'Code', receivedTime: String(clockMs) }]
          : [];
        return new Response(JSON.stringify({ accountId: 'a', messages }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: { textContent: 'Your verification code is 789012' } }), { status: 200 });
    };

    await loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, now, sleep, log: msg => logs.push(msg) });
    expect(page.url()).toContain('/apply/section/1');
    expect(resentSeenOnPage).toBe(true);
    expect(logs.filter(l => l === '[LOGIN] otp_resend_clicked')).toHaveLength(1);
    await page.close();
  }, 15000);

  it('recovers from transient Zoho timeout or 502 error mid-poll without aborting login', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://transient.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/12';
    await page.route('https://transient.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/section/1')) {
        await route.fulfill({ contentType: 'text/html', body: '<main><div class="apply-flow-section"><h2>Personal Info</h2></div></main>' });
      } else if (reqUrl.endsWith('/apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `
            <main>
              <label for="primary-email-0">Email Address</label>
              <input id="primary-email-0" name="primary-email" type="email">
              <button type="button" onclick="
                document.querySelector('main').innerHTML = \`
                  <h1>Verify it's you</h1>
                  <input aria-label='Enter verification code digit 1 of six.'>
                  <input aria-label='Enter verification code digit 2 of six.'>
                  <input aria-label='Enter verification code digit 3 of six.'>
                  <input aria-label='Enter verification code digit 4 of six.'>
                  <input aria-label='Enter verification code digit 5 of six.'>
                  <input aria-label='Enter verification code digit 6 of six.'>
                  <button type='button' onclick='location.href=&quot;${baseUrl}/apply/section/1&quot;'>Verify</button>
                  <button type='button'>Send New Code</button>
                \`;
              ">Next</button>
            </main>
          `,
        });
      } else {
        await route.fulfill({ contentType: 'text/html', body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>` });
      }
    });

    let clockMs = 1_800_000_000_000;
    const now = () => clockMs;
    const sleep = async (ms: number) => { clockMs += ms; };
    let pollIdx = 0;

    const mockFetch = async (input: string | URL) => {
      if (String(input).includes('/inbox')) {
        pollIdx += 1;
        if (pollIdx === 1) return new Response(JSON.stringify({ accountId: 'a', messages: [] }), { status: 200 });
        if (pollIdx === 2) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        if (pollIdx === 3) return new Response('Bad Gateway', { status: 502 });
        return new Response(JSON.stringify({
          accountId: 'a',
          messages: [{ accountId: 'a', folderId: 'f', messageId: 'm-recover', from: 'noreply@transient.example.test', to: '<test@example.test>', subject: 'Code', receivedTime: String(clockMs) }],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: { textContent: 'Your verification code is 246810' } }), { status: 200 });
    };

    await loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, now, sleep });
    expect(page.url()).toContain('/apply/section/1');
    expect(pollIdx).toBe(4);
    await page.close();
  }, 15000);

  it('falls back to body-verified OTP when sender and subject are custom, ignoring unrelated mail', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://custom-otp.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/13';
    await page.route('https://custom-otp.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/section/1')) {
        await route.fulfill({ contentType: 'text/html', body: '<main><div class="apply-flow-section"><h2>Personal Info</h2></div></main>' });
      } else if (reqUrl.endsWith('/apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `
            <main>
              <label for="primary-email-0">Email Address</label>
              <input id="primary-email-0" name="primary-email" type="email">
              <button type="button" onclick="
                document.querySelector('main').innerHTML = \`
                  <h1>Confirm Your Identity</h1>
                  <input aria-label='Enter verification code digit 1 of six.'>
                  <input aria-label='Enter verification code digit 2 of six.'>
                  <input aria-label='Enter verification code digit 3 of six.'>
                  <input aria-label='Enter verification code digit 4 of six.'>
                  <input aria-label='Enter verification code digit 5 of six.'>
                  <input aria-label='Enter verification code digit 6 of six.'>
                  <button type='button' onclick='location.href=&quot;${baseUrl}/apply/section/1&quot;'>Verify</button>
                \`;
              ">Next</button>
            </main>
          `,
        });
      } else {
        await route.fulfill({ contentType: 'text/html', body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>` });
      }
    });

    let clockMs = 1_800_000_000_000;
    const now = () => clockMs;
    const sleep = async (ms: number) => { clockMs += ms; };
    let pollIdx = 0;
    const fetchedIds: string[] = [];

    const mockFetch = async (input: string | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/inbox')) {
        pollIdx += 1;
        if (pollIdx === 1) return new Response(JSON.stringify({ accountId: 'a', messages: [] }), { status: 200 });
        const messages = [
          { accountId: 'a', folderId: 'f', messageId: 'm-news', from: 'news@newsletter.test', to: '<test@example.test>', subject: 'Weekly Digest', receivedTime: String(clockMs) },
        ];
        if (pollIdx >= 3) {
          messages.push({ accountId: 'a', folderId: 'f', messageId: 'm-custom-otp', from: 'hr-jobs@employer-custom.test', to: '<test@example.test>', subject: 'Important Update', receivedTime: String(clockMs) });
        }
        return new Response(JSON.stringify({ accountId: 'a', messages }), { status: 200 });
      }
      const msgId = new URL(urlStr).searchParams.get('messageId') || '';
      fetchedIds.push(msgId);
      if (msgId === 'm-news') {
        return new Response(JSON.stringify({ message: { textContent: 'Thanks for subscribing. Order 123456.' } }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: { textContent: 'You must confirm your identity using the one-time passcode: 852652' } }), { status: 200 });
    };

    await loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, now, sleep });
    expect(page.url()).toContain('/apply/section/1');
    expect(fetchedIds).toEqual(['m-news', 'm-custom-otp']);
    await page.close();
  }, 15000);

  it('throws ambiguous_mail when body-verified fallback finds multiple valid OTP emails', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://ambiguous-otp.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/14';
    await page.route('https://ambiguous-otp.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `
            <main>
              <label for="primary-email-0">Email Address</label>
              <input id="primary-email-0" name="primary-email" type="email">
              <button type="button" onclick="
                document.querySelector('main').innerHTML = \`
                  <h1>Confirm Your Identity</h1>
                  <input aria-label='Enter verification code digit 1 of six.'>
                  <input aria-label='Enter verification code digit 2 of six.'>
                  <input aria-label='Enter verification code digit 3 of six.'>
                  <input aria-label='Enter verification code digit 4 of six.'>
                  <input aria-label='Enter verification code digit 5 of six.'>
                  <input aria-label='Enter verification code digit 6 of six.'>
                \`;
              ">Next</button>
            </main>
          `,
        });
      } else {
        await route.fulfill({ contentType: 'text/html', body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>` });
      }
    });

    let clockMs = 1_800_000_000_000;
    const now = () => clockMs;
    const sleep = async (ms: number) => { clockMs += ms; };

    let inboxIdx = 0;
    const mockFetch = async (input: string | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/inbox')) {
        inboxIdx += 1;
        if (inboxIdx === 1) return new Response(JSON.stringify({ accountId: 'a', messages: [] }), { status: 200 });
        return new Response(JSON.stringify({
          accountId: 'a',
          messages: [
            { accountId: 'a', folderId: 'f', messageId: 'm-1', from: 'hr@employer-a.test', to: '<test@example.test>', subject: 'Important Update', receivedTime: String(clockMs) },
            { accountId: 'a', folderId: 'f', messageId: 'm-2', from: 'hr@employer-b.test', to: '<test@example.test>', subject: 'Follow Up', receivedTime: String(clockMs) },
          ],
        }), { status: 200 });
      }
      const msgId = new URL(urlStr).searchParams.get('messageId') || '';
      const code = msgId === 'm-1' ? '111222' : '333444';
      return new Response(JSON.stringify({ message: { textContent: `Your one-time passcode is ${code}` } }), { status: 200 });
    };

    await expect(loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, now, sleep })).rejects.toThrow('ambiguous_mail');
    await page.close();
  }, 15000);

  it('waits through post-Verify loading state even when "Confirm Your Identity" heading stays visible', async () => {
    const page = await browser.newPage();
    const baseUrl = 'https://slow-verify.example.test/hcmUI/CandidateExperience/en/sites/CX_1/job/15';
    await page.route('https://slow-verify.example.test/**', async route => {
      const reqUrl = route.request().url();
      if (reqUrl.endsWith('/apply/section/1')) {
        await route.fulfill({ contentType: 'text/html', body: '<main><div class="apply-flow-section"><h2>Personal Info</h2></div></main>' });
      } else if (reqUrl.endsWith('/apply/email')) {
        await route.fulfill({
          contentType: 'text/html',
          body: `
            <main>
              <label for="primary-email-0">Email Address</label>
              <input id="primary-email-0" name="primary-email" type="email">
              <button type="button" onclick="
                document.querySelector('main').innerHTML = \`
                  <h1>Confirm Your Identity</h1>
                  <input aria-label='Enter verification code digit 1 of six.'>
                  <input aria-label='Enter verification code digit 2 of six.'>
                  <input aria-label='Enter verification code digit 3 of six.'>
                  <input aria-label='Enter verification code digit 4 of six.'>
                  <input aria-label='Enter verification code digit 5 of six.'>
                  <input aria-label='Enter verification code digit 6 of six.'>
                  <button type='button' id='verify-btn'>Verify</button>
                \`;
                document.getElementById('verify-btn').addEventListener('click', () => {
                  document.querySelector('main').innerHTML = '<h1>Confirm Your Identity</h1><div role=progressbar></div>';
                  setTimeout(() => { location.href = '${baseUrl}/apply/section/1'; }, 700);
                });
              ">Next</button>
            </main>
          `,
        });
      } else {
        await route.fulfill({ contentType: 'text/html', body: `<main><button type="button" onclick="location.href='${baseUrl}/apply/email'">Apply</button></main>` });
      }
    });

    let clockMs = 1_800_000_000_000;
    const now = () => clockMs;
    const sleep = async (ms: number) => {
      clockMs += ms;
      await new Promise(resolve => setTimeout(resolve, Math.min(ms, 50)));
    };
    let pollIdx = 0;
    const mockFetch = async (input: string | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/inbox')) {
        pollIdx += 1;
        if (pollIdx === 1) return new Response(JSON.stringify({ accountId: 'a', messages: [] }), { status: 200 });
        return new Response(JSON.stringify({
          accountId: 'a',
          messages: [
            { accountId: 'a', folderId: 'f', messageId: 'm-slow', from: 'noreply@oracle.com', to: '<test@example.test>', subject: 'Verification Code', receivedTime: String(clockMs) },
          ],
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ message: { textContent: 'Your verification code is 654321' } }), { status: 200 });
    };

    await loginPhase({ page, url: baseUrl, email: 'test@example.test', fetchImpl: mockFetch as typeof fetch, now, sleep });
    expect(page.url()).toContain('/apply/section/1');
    await page.close();
  }, 15000);
});
