import { describe, it, expect, vi } from 'vitest';
import {
  buildParserPrompt,
  parseClaudeJson,
  parseResumeWithClaude,
  upsertResumeParsed
} from '../../src/clients/resume-parser.mjs';

describe('Resume Parser', () => {
  it('parses fenced, preamble-wrapped, and truncated JSON responses', () => {
    expect(parseClaudeJson('```json\n{"full_name":"Alex Morgan"}\n```')).toEqual({ full_name: 'Alex Morgan' });
    expect(parseClaudeJson('Here is the result:\n{"first_name":"Alex","last_name":"Morgan"}')).toEqual({
      first_name: 'Alex',
      last_name: 'Morgan'
    });
    expect(parseClaudeJson('{"first_name":"Alex","skills":["Node.js","TS"')).toEqual({
      first_name: 'Alex',
      skills: ['Node.js']
    });
    expect(parseClaudeJson('not json at all')).toBeNull();
  });

  it('builds parser prompt with optional name hint', () => {
    const prompt = buildParserPrompt('Sample resume text', { full_name: 'Alex Morgan' });
    expect(prompt).toContain('Known candidate name: "Alex Morgan"');
    expect(prompt).toContain('Sample resume text');
    expect(prompt).toContain('"work_experience"');
  });

  it('calls Anthropic Messages API with thinking disabled and parses JSON', async () => {
    let capturedBody = '';
    const mockFetch = vi.fn(async (_url, init) => {
      capturedBody = String(init?.body || '');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          content: [{ type: 'text', text: '{"full_name":"Alex Morgan","first_name":"Alex","last_name":"Morgan"}' }]
        })
      };
    });

    const parsed = await parseResumeWithClaude(
      'Sample resume text with enough characters to satisfy minimum length validation.',
      {
        apiKey: 'synthetic-key',
        model: 'claude-3-5-haiku-20241022',
        clientHint: { full_name: 'Alex Morgan' },
        fetchImpl: mockFetch as unknown as typeof fetch
      }
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const bodyObj = JSON.parse(capturedBody);
    expect(bodyObj.thinking).toEqual({ type: 'disabled' });
    expect(bodyObj.max_tokens).toBe(16384);
    expect(bodyObj.model).toBe('claude-3-5-haiku-20241022');
    expect(parsed.full_name).toBe('Alex Morgan');
  });

  it('upserts all 25 columns into public.resume_parsed with ON CONFLICT (applywizz_id)', async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const mockDb = {
      query: async (sql: string, params: unknown[]) => {
        queries.push({ sql, params });
        return { rows: [] };
      }
    };

    await upsertResumeParsed(mockDb, 'AWL-TEST', {
      full_name: 'Alex Morgan',
      first_name: 'Alex',
      last_name: 'Morgan',
      years_of_experience: 4.5,
      skills: ['Node.js'],
      work_experience: [{ employer: 'Acme' }]
    }, 'Raw text');

    expect(queries.length).toBe(1);
    expect(queries[0]?.sql).toContain('INSERT INTO public.resume_parsed');
    expect(queries[0]?.sql).toContain('ON CONFLICT (applywizz_id) DO UPDATE');
    expect(queries[0]?.params[0]).toBe('AWL-TEST');
    expect(queries[0]?.params[10]).toBe(4.5);
    expect(queries[0]?.params[17]).toBe('["Node.js"]');
    expect(queries[0]?.params[22]).toBe('Raw text');
  });
});
