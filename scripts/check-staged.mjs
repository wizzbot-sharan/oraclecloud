// Status: DRAFT
import { execFileSync } from 'node:child_process';
import { unsafeStagedPath } from './staged-paths.mjs';

const output = execFileSync('git', ['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMR']);
const paths = output.toString('utf8').split('\0').filter(Boolean);
const denied = paths.map((path) => ({ path, reason: unsafeStagedPath(path) }))
  .filter((item) => item.reason !== null);

for (const item of denied) console.error(`Blocked staged ${item.reason}: ${item.path}`);
if (denied.length > 0) process.exitCode = 1;
