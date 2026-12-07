// Status: DRAFT
import { describe, expect, it } from 'vitest';
import { matchFormMaps } from '../src/oracle/form-match.mjs';

const field = (key: string, label: string, heading: string, type = 'input', name = key, options?: string[]) => ({
  key, label, name, id: name, type, required: true, options,
  context: { sectionTitle: 'Application', heading }, locatorHints: { selector: `[name="${name}"]` },
});
const group = (key: string, heading: string, fieldType = 'select') => ({
  key, entityName: 'License', triggerButtonText: 'Add License/Certificate', containerType: 'profile-item-form',
  context: { sectionTitle: 'Application', heading },
  subFields: [field(`${key}:f1`, 'License or Certificate', heading, fieldType, fieldType === 'select' ? 'contentItemId' : 'certificationName')],
});
const map = (fields: ReturnType<typeof field>[], repeatableGroups: ReturnType<typeof group>[] = []) => ({
  schemaVersion: 2, topology: 'single-page', totalSections: 1, totalFields: fields.length,
  sections: [{ key: 's1', stepNumber: 1, sectionTitle: 'Application', fields, repeatableGroups, conditionalBranches: [], hasSubmitButton: true, hasNextButton: false }],
});

describe('reviewed scan to live form matching', () => {
  it('matches a field after generated IDs and order change', () => {
    const reviewed = map([field('s1:f1', 'First Name', 'Identity', 'input', 'generated-old'), field('s1:f2', 'Last Name', 'Identity', 'input', 'last-old')]);
    const live = map([field('s1:f1', 'Last Name', 'Identity', 'input', 'last-new'), field('s1:f2', 'First Name', 'Identity', 'input', 'generated-new')]);
    const result = matchFormMaps(reviewed, live);
    expect(result.issues).toEqual([]);
    expect(result.matches.filter(m => m.kind === 'field').map(m => [m.reviewedKey, m.liveKey])).toEqual([['s1:f1', 's1:f2'], ['s1:f2', 's1:f1']]);
  });

  it('separates same-label fields and repeaters by surrounding heading', () => {
    const reviewed = map([field('s1:f1', 'License number', 'Current license'), field('s1:f2', 'License number', 'Previous license')], [group('s1:r1', 'Current license'), group('s1:r2', 'Previous license')]);
    const live = map([field('s1:f1', 'License number', 'Previous license'), field('s1:f2', 'License number', 'Current license')], [group('s1:r1', 'Previous license'), group('s1:r2', 'Current license')]);
    const result = matchFormMaps(reviewed, live);
    expect(result.issues).toEqual([]);
    expect(result.matches.filter(m => m.kind === 'repeater').map(m => [m.reviewedKey, m.liveKey])).toEqual([['s1:r1', 's1:r2'], ['s1:r2', 's1:r1']]);
  });

  it('pauses two indistinguishable license controls instead of using order', () => {
    const result = matchFormMaps(map([], [group('s1:r1', 'Licenses'), group('s1:r2', 'Licenses'), group('s1:r3', 'Other credentials', 'input')]),
      map([], [group('s1:r1', 'Licenses'), group('s1:r2', 'Licenses'), group('s1:r3', 'Other credentials', 'input')]));
    expect(result.issues.filter(i => i.code === 'ambiguous').map(i => i.reviewedKey)).toEqual(['s1:r1', 's1:r2']);
    expect(result.matches.filter(m => m.kind === 'repeater').map(m => m.reviewedKey)).toEqual(['s1:r3']);
  });

  it('reports changed control type or choices', () => {
    const reviewed = map([field('s1:f1', 'Work status', 'Eligibility', 'radio_pills', 'old', ['Yes', 'No'])]);
    const live = map([field('s1:f1', 'Work status', 'Eligibility', 'select', 'new', ['Yes', 'No', 'Maybe'])]);
    expect(matchFormMaps(reviewed, live).issues).toEqual(expect.arrayContaining([expect.objectContaining({ reviewedKey: 's1:f1', code: 'changed' })]));
  });

  it('flags an extra same-label live control even when one candidate matches', () => {
    const reviewed = map([field('s1:f1', 'License number', 'Licenses', 'text')]);
    const live = map([field('s1:f1', 'License number', 'Licenses', 'text'), field('s1:f2', 'License number', 'Licenses', 'select')]);
    expect(matchFormMaps(reviewed, live).issues).toEqual(expect.arrayContaining([expect.objectContaining({ liveKey: 's1:f2', code: 'unexpected' })]));
  });

  it('rejects old scan maps without context keys', () => {
    const old = { ...map([]), schemaVersion: 1 };
    expect(matchFormMaps(old, map([])).issues).toEqual([expect.objectContaining({ code: 'legacy_scan' })]);
  });

  it('matches a reviewed select with scraped options to a live select without options', () => {
    const reviewed = map([field('s1:f1', 'Veteran Status', 'Veteran Information', 'select', 'vet', ['Not a Protected Veteran', 'Declines to Self-Identify'])]);
    const live = map([field('s1:f1', 'Veteran Status', 'Veteran Information', 'select', 'vet')]);
    const result = matchFormMaps(reviewed, live);
    expect(result.issues).toEqual([]);
    expect(result.matches).toHaveLength(2);
  });

  it('flags a changed repeatable parentRequired marker as a structural mismatch', () => {
    const reviewedGroup = { ...group('s1:r1', 'Licenses'), parentRequired: false };
    const liveGroup = { ...group('s1:r1', 'Licenses'), parentRequired: true };
    const result = matchFormMaps(map([], [reviewedGroup]), map([], [liveGroup]));
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'repeater', reviewedKey: 's1:r1', code: 'changed' }),
    ]));
  });
});
