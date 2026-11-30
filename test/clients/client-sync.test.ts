// Status: DRAFT
import { describe, expect, it, vi } from 'vitest';
import { normalizeOnboardingRecord, syncActiveClients, upsertClientOnboardingRow } from '../../src/clients/client-sync.mjs';

describe('client onboarding sync', () => {
  it('maps lead_id to applywizz_id and visatypes to visa_type', () => {
    const row = normalizeOnboardingRecord({
      lead_id: 'AWL-SYNTH-1',
      full_name: 'Synth Candidate',
      visatypes: 'H1B',
      job_role_preferences: ['Software Engineer'],
      location_preferences: ['Austin, TX'],
      education_percentage: 88.5,
      is_over_18: true,
      employment_history: [{ company_name: 'Acme', job_title: 'Engineer', start_date: '2022-01', end_date: '2024-01', is_current: false }],
      metadata: { source: 'test' },
    });

    expect(row.applywizz_id).toBe('AWL-SYNTH-1');
    expect(row.visa_type).toBe('H1B');
    expect(row.job_role_preferences).toEqual(['Software Engineer']);
    expect(row.education_percentage).toBe(88.5);
    expect(JSON.parse(row.employment_history || '[]')).toHaveLength(1);
    expect(JSON.parse(row.raw_payload).lead_id).toBe('AWL-SYNTH-1');
  });

  it('syncs active clients with bounded concurrency and executes upsert SQL', async () => {
    const queries: { sql: string; values: unknown[] }[] = [];
    const mockDb = {
      async query(sql: string, values: unknown[]) {
        queries.push({ sql, values });
        return { rows: [] };
      },
    };
    const mockFetch = vi.fn(async (url: string) => {
      if (url.includes('/active-clients')) {
        return { ok: true, status: 200, async json() { return { count: 2, applywizz_ids: ['AWL-1', 'AWL-2'] }; } };
      }
      const id = url.includes('AWL-1') ? 'AWL-1' : 'AWL-2';
      return {
        ok: true,
        status: 200,
        async json() { return { success: true, data: { lead_id: id, full_name: `User ${id}`, visatypes: 'Citizen' } }; },
      };
    });

    const summary = await syncActiveClients(mockDb, {
      activeClientsUrl: 'https://example.test/api/active-clients',
      onboardingApiUrl: 'https://example.test/api/client-onboarding-details',
      concurrency: 10,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    expect(summary).toEqual({ totalIds: 2, syncedCount: 2, skippedCount: 0, errors: [] });
    expect(queries).toHaveLength(2);
    expect(queries[0]?.sql).toContain('INSERT INTO public.client_onboarding_details');
    expect(queries[0]?.sql).toContain('ON CONFLICT (applywizz_id) DO UPDATE');
  });

  it('upserts a single row cleanly', async () => {
    const query = vi.fn(async () => ({ rows: [] }));
    await upsertClientOnboardingRow({ query }, normalizeOnboardingRecord({ lead_id: 'AWL-9', visatypes: 'OPT' }));
    expect(query).toHaveBeenCalledTimes(1);
  });
});
