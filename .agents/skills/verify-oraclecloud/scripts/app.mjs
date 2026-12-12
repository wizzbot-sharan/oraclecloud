// Status: DRAFT
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptPath = fileURLToPath(import.meta.url);
const skillDir = resolve(dirname(scriptPath), '..');
const projectRoot = resolve(skillDir, '../../..');
const command = process.argv[2];
const runId = process.argv[3] || '';
const runDir = join(tmpdir(), `oraclecloud-verify-${runId}`);
const runtimeFile = join(runDir, 'runtime.json');
const storeDir = join(tmpdir(), `oraclecloud-verify-store-${runId}`);
const evidenceDir = join(tmpdir(), 'oraclecloud-verify-evidence', runId);

if (!/^[a-zA-Z0-9_-]{1,40}$/.test(runId)) throw new Error('run_id_required_or_invalid');

async function sourceHash() {
  const [server, page, fixture] = await Promise.all([
    readFile(join(projectRoot, 'scripts/serve-viewer.mjs')),
    readFile(join(projectRoot, 'tools/form-viewer/index.html')),
    readFile(join(skillDir, 'fixtures/synthetic-form-map.json')),
  ]);
  return createHash('sha256').update(server).update(page).update(fixture).digest('hex');
}

async function readRuntime() {
  const runtime = JSON.parse(await readFile(runtimeFile, 'utf8'));
  if (runtime.runId !== runId || runtime.runDir !== runDir) throw new Error('run_metadata_mismatch');
  return runtime;
}

async function launch() {
  await mkdir(runDir, { recursive: false });
  let server;
  let evidenceCreated = false;
  try {
    const appRoot = join(runDir, 'app');
    const scansDir = join(appRoot, '.diagnostics', 'scans');
    await mkdir(join(appRoot, 'tools', 'form-viewer'), { recursive: true });
    await mkdir(scansDir, { recursive: true });
    await mkdir(dirname(evidenceDir), { recursive: true });
    await mkdir(evidenceDir);
    evidenceCreated = true;
    await copyFile(join(projectRoot, 'tools/form-viewer/index.html'), join(appRoot, 'tools/form-viewer/index.html'));
    await copyFile(join(skillDir, 'fixtures/synthetic-form-map.json'), join(scansDir, 'synthetic-form-map.json'));

    // The viewer module reads only the current directory's optional .env file.
    // Change to this empty scratch root before importing it and force the safe gate.
    process.chdir(appRoot);
    delete process.env.DATABASE_URL;
    process.env.DRY_FILL = 'true';
    const [{ createViewerServer }, { createTestAnswerStore }] = await Promise.all([
      import(new URL('../../../../scripts/serve-viewer.mjs', import.meta.url)),
      import(new URL('../../../../src/oracle/test-answer-store.mjs', import.meta.url)),
    ]);
    const store = createTestAnswerStore({ directory: storeDir, scanDirectory: scansDir });
    server = createViewerServer(appRoot, { store, testEmail: 'verification@example.invalid', dbPool: null });
    server.prependListener('request', (_request, response) => response.setHeader('x-verification-run', runId));
    await new Promise((resolveListen, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolveListen);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('viewer_address_unavailable');
    const runtime = {
      runId,
      pid: process.pid,
      scriptPath,
      runDir,
      appRoot,
      storeDir,
      evidenceDir,
      testEmail: 'verification@example.invalid',
      baseUrl: `http://127.0.0.1:${address.port}`,
      port: address.port,
      sourceHash: await sourceHash(),
      startedAt: new Date().toISOString(),
    };
    await writeFile(runtimeFile, `${JSON.stringify(runtime, null, 2)}\n`, { mode: 0o600 });
    console.log(JSON.stringify({ status: 'ready', ...runtime }));

    await new Promise(resolveStop => {
      const stop = () => server.close(() => resolveStop());
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  } catch (error) {
    if (server?.listening) await new Promise(resolveClose => server.close(() => resolveClose()));
    await rm(runDir, { recursive: true, force: true });
    await rm(storeDir, { recursive: true, force: true });
    if (evidenceCreated) await rm(evidenceDir, { recursive: true, force: true });
    throw error;
  }
}

async function doctor() {
  const runtime = await readRuntime();
  if (runtime.sourceHash !== await sourceHash()) throw new Error('source_changed_since_launch');
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(runtime.baseUrl)) throw new Error('viewer_not_loopback');
  const [healthResponse, configResponse, pageResponse] = await Promise.all([
    fetch(`${runtime.baseUrl}/api/health`),
    fetch(`${runtime.baseUrl}/api/config`),
    fetch(runtime.baseUrl),
  ]);
  const health = await healthResponse.json();
  const config = await configResponse.json();
  const page = await pageResponse.text();
  if (!healthResponse.ok || healthResponse.headers.get('x-verification-run') !== runId || health.ok !== true || health.db !== false) throw new Error('viewer_health_check_failed');
  if (!configResponse.ok || config.dryFill !== true) throw new Error('dry_fill_gate_not_closed');
  if (!pageResponse.ok || !page.includes('Oracle Cloud HCM')) throw new Error('viewer_page_unavailable');
  console.log(JSON.stringify({ status: 'doctor_ok', pid: runtime.pid, port: runtime.port, db: false, dryFill: true, sourceHash: runtime.sourceHash }));
}

async function cleanup() {
  const runtime = await readRuntime();
  const response = await fetch(`${runtime.baseUrl}/api/health`).catch(() => null);
  if (response) throw new Error(response.headers.get('x-verification-run') === runId ? 'stop_run_in_launch_terminal_first' : 'port_reused_refusing_cleanup');
  await rm(runDir, { recursive: true, force: true });
  await rm(storeDir, { recursive: true, force: true });
  console.log(JSON.stringify({ status: 'cleaned', runId, evidenceDir, evidencePreserved: true }));
}

if (command === 'launch') await launch();
else if (command === 'doctor') await doctor();
else if (command === 'cleanup') await cleanup();
else throw new Error('usage: app.mjs <launch|doctor|cleanup> <run-id>');
