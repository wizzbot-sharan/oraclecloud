// Status: DRAFT
import { execFileSync } from 'node:child_process';
import { unsafeStagedPath } from './staged-paths.mjs';

let output;
try {
  output = execFileSync('git', ['ls-files', '-z'], { stdio: 'pipe' });
} catch {
  if (process.env.CI) throw new Error('Git checkout required for tracked-path check in CI');
  console.log('Tracked-path check skipped: no Git repository yet.');
  process.exit(0);
}

const denied = output.toString('utf8').split('\0').filter(Boolean)
  .map((path) => ({ path, reason: unsafeStagedPath(path) }))
  .filter((item) => item.reason !== null);
for (const item of denied) console.error(`Blocked tracked ${item.reason}: ${item.path}`);
if (denied.length > 0) process.exitCode = 1;
