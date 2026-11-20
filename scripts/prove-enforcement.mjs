// Status: DRAFT
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = process.cwd();
const results = [];

function run(command, args, cwd = root, env = process.env) {
  try {
    const output = execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' });
    return { code: 0, output };
  } catch (error) {
    return { code: error.status ?? 1, output: String(error.stdout ?? '') + String(error.stderr ?? '') };
  }
}

function expectFailure(name, command, args, file, contents, marker) {
  const path = join(root, file);
  writeFileSync(path, contents);
  try {
    const result = run(command, args);
    const ok = result.code !== 0 && result.output.includes(marker);
    results.push({ name, ok, evidence: ok ? marker : result.output.slice(-500) });
  } finally {
    rmSync(path, { force: true });
  }
}

expectFailure('lint', 'corepack', ['pnpm', 'lint'], 'test/negative-lint.mjs',
  '// Status: DRAFT\nconst unused = 1;\n', 'no-unused-vars');
expectFailure('typecheck', 'corepack', ['pnpm', 'typecheck'], 'test/negative-type.ts',
  '// Status: DRAFT\nconst value: string = 42;\nvoid value;\n', 'not assignable to type');
expectFailure('test', 'corepack', ['pnpm', 'test'], 'test/negative-fail.test.ts',
  '// Status: DRAFT\nimport { expect, it } from "vitest";\nit("negative proof", () => expect(true).toBe(false));\n', 'AssertionError');
const fakeToken = 'ghp_' + 'a'.repeat(36);
expectFailure('secret scan', 'corepack', ['pnpm', 'secrets'], 'test/negative-secret.txt',
  `Status: DRAFT\n${fakeToken}\n`, 'GitHub');
expectFailure('document status', 'corepack', ['pnpm', 'docs:check'], 'docs/NEGATIVE_PROOF.md',
  '# Missing status\n', 'DRAFT status missing at start');

function proveDocumentLimit(name, filename, contents, expected) {
  const dir = mkdtempSync(join(tmpdir(), 'oracle-doc-limit-'));
  try {
    const path = join(dir, filename);
    if (filename.includes('/')) mkdirSync(join(dir, 'skills', 'proof'), { recursive: true });
    writeFileSync(path, contents);
    const check = run('node', [join(root, 'scripts/check-docs.mjs')], dir);
    const ok = check.code !== 0 && check.output.includes(expected);
    results.push({ name, ok, evidence: ok ? expected : check.output.slice(-500) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

proveDocumentLimit('AGENTS size limit', 'AGENTS.md', 'Status: DRAFT\n' + '# line\n'.repeat(121), 'AGENTS.md exceeds 120 lines');
proveDocumentLimit('skill size limit', 'skills/proof/SKILL.md', '---\nStatus: DRAFT\nname: proof\ndescription: Use for proof.\n---\n' + '# line\n'.repeat(81), 'skill exceeds 80 lines');

function proveHook(name, filename, contents, expected) {
  const dir = mkdtempSync(join(tmpdir(), 'oracle-hook-proof-'));
  try {
    mkdirSync(join(dir, 'scripts'));
    mkdirSync(join(dir, '.husky'));
    cpSync(join(root, 'package.json'), join(dir, 'package.json'));
    cpSync(join(root, '.gitignore'), join(dir, '.gitignore'));
    cpSync(join(root, '.secretlintrc.yml'), join(dir, '.secretlintrc.yml'));
    cpSync(join(root, '.husky/pre-commit'), join(dir, '.husky/pre-commit'));
    cpSync(join(root, 'scripts/check-staged.mjs'), join(dir, 'scripts/check-staged.mjs'));
    cpSync(join(root, 'scripts/staged-paths.mjs'), join(dir, 'scripts/staged-paths.mjs'));
    cpSync(join(root, 'scripts/check-tracked.mjs'), join(dir, 'scripts/check-tracked.mjs'));
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
    run('git', ['init', '-q'], dir);
    const installed = run('corepack', ['pnpm', 'run', 'prepare'], dir);
    const hookPath = run('git', ['config', '--get', 'core.hooksPath'], dir);
    writeFileSync(join(dir, filename), contents);
    run('git', ['add', '-f', filename], dir);
    const env = { ...process.env, GIT_AUTHOR_NAME: 'Proof', GIT_AUTHOR_EMAIL: 'proof@example.invalid',
      GIT_COMMITTER_NAME: 'Proof', GIT_COMMITTER_EMAIL: 'proof@example.invalid' };
    const commit = run('git', ['commit', '-m', 'negative proof'], dir, env);
    const ok = installed.code === 0 && hookPath.output.trim() === '.husky/_'
      && commit.code !== 0 && commit.output.includes(expected);
    results.push({ name, ok, evidence: ok ? expected : `${installed.output}\n${hookPath.output}\n${commit.output}`.slice(-500) });
    if (filename === '.env') {
      const tracked = run('node', ['scripts/check-tracked.mjs'], dir);
      results.push({ name: 'CI tracked-path guard blocks .env',
        ok: tracked.code !== 0 && tracked.output.includes('Blocked tracked environment file'),
        evidence: tracked.output.includes('Blocked tracked environment file') ? 'Blocked tracked environment file' : tracked.output.slice(-500) });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

proveHook('fresh-clone hook blocks .env commit', '.env', 'Status: DRAFT\nFAKE=value\n', 'Blocked staged environment file');
proveHook('fresh-clone hook blocks fake secret commit', 'fake-secret.txt', `Status: DRAFT\n${fakeToken}\n`, 'GitHub');

for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}: ${result.evidence}`);
if (results.some((result) => !result.ok)) process.exitCode = 1;
