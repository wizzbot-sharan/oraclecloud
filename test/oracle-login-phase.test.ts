// Status: DRAFT
import { describe, expect, it } from 'vitest';
import { extractSixDigitCode, isApplicationSection, selectNewOtpMessage, otpLayout, isEmailPage } from '../src/oracle/login-phase.mjs';

const requestedAt = 1_800_000_000_000;
const mailbox = 'scanner@example.test';
const base = { accountId: 'account', folderId: 'folder', subject: 'Welcome', to: '<scanner@example.test>' };

describe('OTP message selection', () => {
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

it('accepts one code box or six one-character boxes and rejects other layouts', () => {
  expect(otpLayout(1, 0)).toBe('single');
  expect(otpLayout(0, 6)).toBe('segmented');
  expect(() => otpLayout(0, 4)).toThrow('unknown_otp_layout');
  expect(() => otpLayout(1, 6)).toThrow('unknown_otp_layout');
});
