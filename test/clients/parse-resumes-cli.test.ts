import { describe, it, expect } from 'vitest';
import { parseCliArgs, selectTargets } from '../../scripts/parse-resumes.mjs';

describe('parse-resumes CLI', () => {
  it('parses --client, --file, --model, --all, --dry-run, and defaults to --unparsed', () => {
    expect(parseCliArgs(['--client', 'AWL-30979'])).toMatchObject({
      clientArg: 'AWL-30979',
      fileArg: null,
      isAll: false,
      isDryRun: false,
      isUnparsed: false
    });
    expect(parseCliArgs(['--file', './sample.pdf', '--client', 'AWL-TEST', '--dry-run'])).toMatchObject({
      clientArg: 'AWL-TEST',
      fileArg: './sample.pdf',
      isDryRun: true,
      isUnparsed: false
    });
    expect(parseCliArgs([])).toMatchObject({
      isUnparsed: true,
      isAll: false
    });
    expect(parseCliArgs(['--all', '--model', 'claude-haiku-5-5'])).toMatchObject({
      isAll: true,
      isUnparsed: false,
      modelArg: 'claude-haiku-5-5'
    });
  });

  it('selects targets case-insensitively for --client, --unparsed, and --all', () => {
    const onboardingRows = [
      { applywizz_id: 'AWL-100', full_name: 'One', resume_url: 'https://example.com/1.pdf' },
      { applywizz_id: 'AWL-200', full_name: 'Two', resume_url: 'https://example.com/2.pdf' },
      { applywizz_id: 'AWL-300', full_name: 'Three', resume_url: null }
    ];
    const existingParsedIds = new Set(['awl-100']);

    const unparsed = selectTargets({
      parsedArgs: parseCliArgs(['--unparsed']),
      onboardingRows,
      existingParsedIds
    });
    expect(unparsed.map(t => t.applywizzId)).toEqual(['AWL-200', 'AWL-300']);

    const all = selectTargets({
      parsedArgs: parseCliArgs(['--all']),
      onboardingRows,
      existingParsedIds
    });
    expect(all.map(t => t.applywizzId)).toEqual(['AWL-100', 'AWL-200', 'AWL-300']);

    const single = selectTargets({
      parsedArgs: parseCliArgs(['--client', 'awl-200']),
      onboardingRows,
      existingParsedIds
    });
    expect(single).toEqual([
      {
        applywizzId: 'AWL-200',
        fullName: 'Two',
        resumeUrl: 'https://example.com/2.pdf',
        filePath: null
      }
    ]);
  });
});
