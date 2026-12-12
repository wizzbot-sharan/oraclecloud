// Status: DRAFT
import { describe, expect, it } from 'vitest';
import { safeFillDiagnostic } from '../../src/oracle/fill-diagnostics.mjs';

describe('safe fill diagnostics', () => {
  it('keeps only safe observations and maps the site to its action', () => {
    const diagnostic = safeFillDiagnostic({ code: 'fill_combobox_uncommitted', failureSite: 'fill.combo.no_options', phase: 'login', sectionKey: 's1', questionKey: 's1:f2', optionCount: 0, captureRef: '00000000-0000-4000-8000-000000000000.png', captureStatus: 'at_failure', answer: 'Private answer', email: 'person@example.test', error: new Error('Private answer') });
    expect(diagnostic).toMatchObject({ failureSite: 'fill.combo.no_options', phase: 'fill', action: 'wait_options', questionKey: 's1:f2', optionCount: 0, captureStatus: 'at_failure' });
    expect(JSON.stringify(diagnostic)).not.toMatch(/Private answer|person@example.test|error/);
  });

  it('rejects unregistered sites and unsafe capture paths', () => {
    const diagnostic = safeFillDiagnostic({ code: 'bad: secret', phase: 'login', failureSite: 'login.private', captureRef: '/tmp/private.png', optionCount: -1, httpStatus: 999 });
    expect(diagnostic).toMatchObject({ code: 'fill_failed', failureSite: 'login.unknown', captureStatus: 'unavailable', httpStatus: null });
    expect(diagnostic).not.toHaveProperty('captureRef');
    expect(diagnostic).not.toHaveProperty('optionCount');
  });
});
