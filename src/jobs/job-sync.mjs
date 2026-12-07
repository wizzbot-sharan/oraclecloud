// Status: DRAFT
import { postingKeyFromUrl } from '../oracle/test-answer-store.mjs';

/**
 * Computes the next sequential job key given an array of existing job_keys.
 * (e.g. ['job_1', 'job_412'] -> 'job_413')
 * @param {string[]} existingKeys
 * @returns {string}
 */
export function getNextJobKey(existingKeys = []) {
  let maxId = 0;
  for (const key of existingKeys) {
    if (typeof key === 'string' && key.startsWith('job_')) {
      const num = parseInt(key.slice(4), 10);
      if (!isNaN(num) && num > maxId) {
        maxId = num;
      }
    }
  }
  return `job_${maxId + 1}`;
}

/**
 * Looks up a job_url from the jobs table given its job_key.
 * @param {any} dbClient
 * @param {string} jobKey
 * @returns {Promise<string|null>}
 */
export async function getUrlByJobKey(dbClient, jobKey) {
  if (!dbClient || !jobKey) return null;
  const res = await dbClient.query('SELECT job_url FROM public.jobs WHERE job_key = $1 LIMIT 1', [jobKey.trim()]);
  return res.rows[0]?.job_url || null;
}

/**
 * Looks up or resolves a job_key from the jobs table given a target URL.
 * Matches against exact job_url or canonical tenant|postingKey.
 * @param {any} dbClient
 * @param {string} url
 * @returns {Promise<string|null>}
 */
export async function getJobKeyByUrl(dbClient, url) {
  if (!dbClient || !url) return null;
  const trimmed = url.trim();
  const direct = await dbClient.query('SELECT job_key FROM public.jobs WHERE job_url = $1 LIMIT 1', [trimmed]);
  if (direct.rows[0]?.job_key) return direct.rows[0].job_key;

  try {
    const canonical = postingKeyFromUrl(trimmed);
    const tenantHost = canonical.split('|')[0];
    const match = await dbClient.query(
      `SELECT job_key, job_url FROM public.jobs WHERE tenant_host = $1 OR job_url LIKE $2`,
      [tenantHost, `%${tenantHost}%`]
    );
    for (const row of match.rows) {
      try {
        if (postingKeyFromUrl(row.job_url) === canonical) {
          return row.job_key;
        }
      } catch { /* skip */ }
    }
  } catch { /* skip malformed */ }

  return null;
}

/**
 * Upserts a scanned FormMap into public.form_templates for a given job_key.
 * Maps Version 2 FormMap sections into fields, conditional_branches, repeatable_groups,
 * and preserves the entire FormMap structure inside scan_metadata.
 *
 * @param {any} dbClient pg Client or pool
 * @param {string} jobKey
 * @param {any} formMap Normalized FormMap object from scanFullApplication
 * @returns {Promise<{ jobKey: string, templateId: string, fieldsCount: number, branchesCount: number, repeatableGroupsCount: number }>}
 */
export async function saveScannedFormTemplate(dbClient, jobKey, formMap) {
  if (!dbClient) throw new Error('dbClient is required');
  if (!jobKey) throw new Error('jobKey is required');
  if (!formMap) throw new Error('formMap is required');

  const templateId = formMap.canonicalKey || formMap.slug || jobKey;

  // Flatten sub-arrays from sections for backward-compatible columns
  const allFields = [];
  const allBranches = [];
  const allRepeatables = [];

  if (Array.isArray(formMap.sections)) {
    for (const section of formMap.sections) {
      if (Array.isArray(section.fields)) {
        for (const f of section.fields) {
          allFields.push({ ...f, sectionStep: section.stepNumber, sectionTitle: section.sectionTitle });
        }
      }
      if (Array.isArray(section.conditionalBranches)) {
        for (const b of section.conditionalBranches) {
          allBranches.push({ ...b, sectionStep: section.stepNumber, sectionTitle: section.sectionTitle });
        }
      }
      if (Array.isArray(section.repeatableGroups)) {
        for (const r of section.repeatableGroups) {
          allRepeatables.push({ ...r, sectionStep: section.stepNumber, sectionTitle: section.sectionTitle });
        }
      }
    }
  }

  const fieldsCount = allFields.length;
  const branchesCount = allBranches.length;
  const repeatableGroupsCount = allRepeatables.length;

  // Ensure job_key is present on the scan_metadata copy
  const scanMetadata = {
    ...formMap,
    jobKey
  };

  await dbClient.query(`
    INSERT INTO public.form_templates (
      job_key,
      template_id,
      version,
      submit_present,
      fields_count,
      branches_count,
      repeatable_groups_count,
      fields,
      conditional_branches,
      repeatable_groups,
      scan_metadata,
      created_at,
      updated_at
    ) VALUES ($1, $2, '2', false, $3, $4, $5, $6, $7, $8, $9, now(), now())
    ON CONFLICT (job_key) DO UPDATE SET
      template_id = EXCLUDED.template_id,
      version = EXCLUDED.version,
      fields_count = EXCLUDED.fields_count,
      branches_count = EXCLUDED.branches_count,
      repeatable_groups_count = EXCLUDED.repeatable_groups_count,
      fields = EXCLUDED.fields,
      conditional_branches = EXCLUDED.conditional_branches,
      repeatable_groups = EXCLUDED.repeatable_groups,
      scan_metadata = EXCLUDED.scan_metadata,
      updated_at = now()
  `, [
    jobKey,
    templateId,
    fieldsCount,
    branchesCount,
    repeatableGroupsCount,
    JSON.stringify(allFields),
    JSON.stringify(allBranches),
    JSON.stringify(allRepeatables),
    JSON.stringify(scanMetadata)
  ]);

  return {
    jobKey,
    templateId,
    fieldsCount,
    branchesCount,
    repeatableGroupsCount
  };
}

/**
 * Synchronizes unique URLs from oracle_jobs to jobs table:
 * - Detects unmapped rows in oracle_jobs (job_key IS NULL).
 * - Canonicalizes URLs into tenant_host|reqId.
 * - Reuses existing job_key if already present in jobs table.
 * - Assigns new sequential job_<N> key if novel, inserting into jobs table.
 * - Backfills assigned job_key in oracle_jobs.
 *
 * @param {any} dbClient pg Client or pool
 * @param {{ dryRun?: boolean, limit?: number }} [options]
 */
export async function syncOracleJobs(dbClient, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const limit = options.limit;

  // 1. Fetch unmapped rows from oracle_jobs
  const unmappedQuery = limit && limit > 0
    ? 'SELECT id, job_url, company_name, client_name, applywizz_id FROM public.oracle_jobs WHERE job_key IS NULL ORDER BY id ASC LIMIT $1'
    : 'SELECT id, job_url, company_name, client_name, applywizz_id FROM public.oracle_jobs WHERE job_key IS NULL ORDER BY id ASC';
  const unmappedParams = limit && limit > 0 ? [limit] : [];
  const unmappedRes = await dbClient.query(unmappedQuery, unmappedParams);
  const unmappedRows = unmappedRes.rows || [];

  if (unmappedRows.length === 0) {
    return {
      unmappedCount: 0,
      distinctUrlsCount: 0,
      newJobsCount: 0,
      backfilledCount: 0,
      assignments: []
    };
  }

  // 2. Fetch existing records from jobs table to build lookup
  const jobsRes = await dbClient.query('SELECT job_key, job_url, tenant_host, metadata FROM public.jobs');
  const existingJobs = jobsRes.rows || [];

  const existingKeys = existingJobs.map((/** @type {any} */ r) => r.job_key).filter(Boolean);
  const canonicalToJobKey = new Map();
  const urlToJobKey = new Map();

  for (const row of existingJobs) {
    if (row.job_url) {
      urlToJobKey.set(row.job_url.trim(), row.job_key);
      try {
        const canonical = postingKeyFromUrl(row.job_url);
        canonicalToJobKey.set(canonical, row.job_key);
      } catch { /* skip malformed existing urls */ }
    }
  }

  // 3. Process unmapped URLs
  /** @type {{ jobKey: string, jobUrl: string, tenantHost: string, metadata: any }[]} */
  const newJobsToInsert = [];
  /** @type {{ jobKey: string, jobUrl: string, rowCount: number, isNew: boolean }[]} */
  const assignments = [];
  const urlGroup = new Map();

  for (const row of unmappedRows) {
    const rawUrl = (row.job_url || '').trim();
    if (!rawUrl) continue;
    if (!urlGroup.has(rawUrl)) {
      urlGroup.set(rawUrl, []);
    }
    urlGroup.get(rawUrl).push(row);
  }

  for (const [url, rows] of urlGroup.entries()) {
    let canonical = '';
    let tenantHost;
    try {
      canonical = postingKeyFromUrl(url);
      tenantHost = canonical.split('|')[0] || '';
    } catch {
      tenantHost = 'unknown';
    }

    let assignedKey = canonical ? canonicalToJobKey.get(canonical) : null;
    if (!assignedKey) {
      assignedKey = urlToJobKey.get(url);
    }

    let isNew = false;
    if (!assignedKey) {
      isNew = true;
      assignedKey = getNextJobKey(existingKeys);
      existingKeys.push(assignedKey);

      if (canonical) canonicalToJobKey.set(canonical, assignedKey);
      urlToJobKey.set(url, assignedKey);

      newJobsToInsert.push({
        jobKey: assignedKey,
        jobUrl: url,
        tenantHost,
        metadata: {
          tenantHost,
          canonicalKey: canonical || null,
          sourceCompany: rows[0]?.company_name || null
        }
      });
    }

    assignments.push({
      jobKey: assignedKey,
      jobUrl: url,
      rowCount: rows.length,
      isNew
    });
  }

  // 4. If not dry-run, execute within a transaction
  if (!dryRun) {
    await dbClient.query('BEGIN');
    try {
      // Insert new jobs
      for (const item of newJobsToInsert) {
        await dbClient.query(`
          INSERT INTO public.jobs (job_key, job_url, tenant_host, metadata, created_at, updated_at)
          VALUES ($1, $2, $3, $4, now(), now())
          ON CONFLICT (job_key) DO NOTHING
        `, [item.jobKey, item.jobUrl, item.tenantHost, JSON.stringify(item.metadata)]);
      }

      // Backfill oracle_jobs
      for (const item of assignments) {
        await dbClient.query(`
          UPDATE public.oracle_jobs
          SET job_key = $1
          WHERE job_url = $2 AND job_key IS NULL
        `, [item.jobKey, item.jobUrl]);
      }

      await dbClient.query('COMMIT');
    } catch (err) {
      await dbClient.query('ROLLBACK');
      throw err;
    }
  }

  return {
    unmappedCount: unmappedRows.length,
    distinctUrlsCount: urlGroup.size,
    newJobsCount: newJobsToInsert.length,
    backfilledCount: assignments.length,
    assignments
  };
}

/**
 * Extracts numeric suffix from a `job_<N>` key, or null if non-matching.
 * @param {string} jobKey
 * @returns {number|null}
 */
function jobKeyNumber(jobKey) {
  const m = typeof jobKey === 'string' ? jobKey.trim().match(/^job_(\d+)$/) : null;
  return m && m[1] ? Number.parseInt(m[1], 10) : null;
}

/**
 * Derives a normalized lowercase tenant hostname from a job row.
 * @param {{ tenant_host?: string | null, job_url: string }} row
 * @returns {string}
 */
function resolveTenantHost(row) {
  if (row.tenant_host && String(row.tenant_host).trim()) {
    return String(row.tenant_host).trim().toLowerCase();
  }
  try {
    return new globalThis.URL(row.job_url).hostname.toLowerCase();
  } catch {
    return 'unknown';
  }
}

/**
 * Parses a job_key range string like `job_100..job_150`.
 * @param {string} rangeStr
 * @returns {{ startNum: number, endNum: number }}
 */
export function parseJobKeyRange(rangeStr) {
  const match = typeof rangeStr === 'string' ? rangeStr.trim().match(/^job_(\d+)\.\.job_(\d+)$/) : null;
  if (!match || !match[1] || !match[2]) {
    throw new Error(`invalid_job_range: ${rangeStr}`);
  }
  const startNum = Number.parseInt(match[1], 10);
  const endNum = Number.parseInt(match[2], 10);
  if (startNum > endNum) {
    throw new Error(`invalid_job_range: ${rangeStr}`);
  }
  return { startNum, endNum };
}

/**
 * Fetches jobs within a numeric `job_<N>..job_<M>` range, sorted numerically.
 * Excludes jobs already present in `public.form_templates` unless `force` is true.
 * @param {any} dbClient
 * @param {string} rangeStr
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<Array<{ jobKey: string, jobUrl: string, tenantHost: string }>>}
 */
export async function getJobsByRange(dbClient, rangeStr, options = {}) {
  if (!dbClient) throw new Error('dbClient is required');
  const { startNum, endNum } = parseJobKeyRange(rangeStr);
  const force = Boolean(options.force);

  const res = await dbClient.query(`
    SELECT j.job_key, j.job_url, j.tenant_host, (ft.job_key IS NOT NULL) AS has_template
    FROM public.jobs j
    LEFT JOIN public.form_templates ft ON ft.job_key = j.job_key
    WHERE j.job_key ~ '^job_[0-9]+$'
      AND j.job_url IS NOT NULL
  `);

  return res.rows
    .map((/** @type {any} */ row) => ({ row, num: jobKeyNumber(row.job_key) }))
    .filter((/** @type {any} */ entry) => {
      if (entry.num === null || entry.num < startNum || entry.num > endNum) return false;
      if (!force && entry.row.has_template) return false;
      return true;
    })
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.num - b.num)
    .map((/** @type {any} */ entry) => ({
      jobKey: entry.row.job_key,
      jobUrl: entry.row.job_url,
      tenantHost: resolveTenantHost(entry.row),
    }));
}

/**
 * Fetches jobs that do not yet have a row in `public.form_templates`.
 * @param {any} dbClient
 * @param {{ limit?: number, skipFailed?: boolean }} [options]
 * @returns {Promise<Array<{ jobKey: string, jobUrl: string, tenantHost: string }>>}
 */
export async function getUnscannedJobs(dbClient, options = {}) {
  if (!dbClient) throw new Error('dbClient is required');
  const limit = typeof options.limit === 'number' && options.limit > 0 ? Math.floor(options.limit) : null;
  const skipFailed = Boolean(options.skipFailed);

  const failedExclusion = skipFailed
    ? `AND NOT EXISTS (
         SELECT 1 FROM public.scan_run_items sri
         WHERE sri.job_key = j.job_key
           AND sri.status IN ('failed', 'timed_out', 'paused_tenant')
       )`
    : '';

  const sql = `
    SELECT j.job_key, j.job_url, j.tenant_host
    FROM public.jobs j
    LEFT JOIN public.form_templates ft ON ft.job_key = j.job_key
    WHERE ft.job_key IS NULL
      AND j.job_url IS NOT NULL
      ${failedExclusion}
    ORDER BY
      CASE WHEN j.job_key ~ '^job_[0-9]+$' THEN substring(j.job_key FROM 5)::INTEGER ELSE 2147483647 END ASC,
      j.job_key ASC
    ${limit ? 'LIMIT $1' : ''}
  `;

  const res = limit ? await dbClient.query(sql, [limit]) : await dbClient.query(sql);

  return res.rows
    .map((/** @type {any} */ row) => ({
      jobKey: row.job_key,
      jobUrl: row.job_url,
      tenantHost: resolveTenantHost(row),
      num: jobKeyNumber(row.job_key) ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((/** @type {any} */ a, /** @type {any} */ b) => a.num - b.num || a.jobKey.localeCompare(b.jobKey))
    .map((/** @type {any} */ entry) => ({ jobKey: entry.jobKey, jobUrl: entry.jobUrl, tenantHost: entry.tenantHost }));
}

/**
 * Inserts a new batch row in `public.scan_runs`.
 * @param {any} dbClient
 * @param {{ runId: string, mode: string, argsSummary?: string, workersCount: number, totalJobs: number }} run
 */
export async function createScanRun(dbClient, run) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    INSERT INTO public.scan_runs (run_id, mode, args_summary, workers_count, total_jobs, status, started_at)
    VALUES ($1, $2, $3, $4, $5, 'running', now())
  `, [run.runId, run.mode, run.argsSummary || null, run.workersCount, run.totalJobs]);
}

/**
 * Inserts a per-job item outcome into `public.scan_run_items`.
 * @param {any} dbClient
 * @param {{
 *   runId: string,
 *   jobKey?: string | null,
 *   jobUrl: string,
 *   tenantHost: string,
 *   workerIndex: number,
 *   status: string,
 *   errorCode?: string | null,
 *   errorMessage?: string | null,
 *   durationMs?: number | null,
 *   startedAt?: Date,
 *   finishedAt?: Date
 * }} item
 */
export async function recordScanRunItem(dbClient, item) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    INSERT INTO public.scan_run_items (
      run_id, job_key, job_url, tenant_host, worker_index, status,
      error_code, error_message, duration_ms, started_at, finished_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
  `, [
    item.runId,
    item.jobKey || null,
    item.jobUrl,
    item.tenantHost,
    item.workerIndex,
    item.status,
    item.errorCode || null,
    item.errorMessage || null,
    typeof item.durationMs === 'number' ? Math.round(item.durationMs) : null,
    item.startedAt || new Date(),
    item.finishedAt || new Date(),
  ]);
}

/**
 * Marks a batch row in `public.scan_runs` as finished with summary counts.
 * @param {any} dbClient
 * @param {string} runId
 * @param {{ succeededCount: number, failedCount: number, pausedCount: number, status: string }} summary
 */
export async function finishScanRun(dbClient, runId, summary) {
  if (!dbClient) throw new Error('dbClient is required');
  await dbClient.query(`
    UPDATE public.scan_runs
    SET succeeded_count = $2,
        failed_count = $3,
        paused_count = $4,
        status = $5,
        finished_at = now()
    WHERE run_id = $1
  `, [runId, summary.succeededCount, summary.failedCount, summary.pausedCount, summary.status]);
}

/**
 * Parses an RFC-4180 CSV string (supporting UTF-8 BOM, CRLF, and quoted commas/quotes)
 * into an array of header-keyed objects.
 * @param {string} csvText
 * @returns {Array<Record<string, string>>}
 */
export function parseCsvRows(csvText) {
  const clean = String(csvText || '').replace(/^\uFEFF/, '');
  /** @type {string[][]} */
  const records = [];
  /** @type {string[]} */
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some(cell => cell.trim() !== '')) records.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some(cell => cell.trim() !== '')) records.push(row);
  }

  if (records.length === 0) return [];
  const headers = (records[0] || []).map(h => h.trim());
  /** @type {Array<Record<string, string>>} */
  const out = [];
  for (let r = 1; r < records.length; r += 1) {
    const cells = records[r] || [];
    /** @type {Record<string, string>} */
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      const h = headers[c];
      if (h) obj[h] = (cells[c] ?? '').trim();
    }
    out.push(obj);
  }
  return out;
}

/**
 * Imports new `(applywizz_id, job_url)` rows from CSV text into `public.oracle_jobs`.
 * Existing pairs in `public.oracle_jobs` and duplicate rows within the CSV are skipped.
 *
 * @param {any} dbClient
 * @param {string} csvText
 * @param {{ dryRun?: boolean }} [options]
 */
export async function importOracleJobsCsv(dbClient, csvText, options = {}) {
  if (!dbClient) throw new Error('dbClient is required');
  const dryRun = Boolean(options.dryRun);
  const parsedRows = parseCsvRows(csvText);

  const existingRes = await dbClient.query('SELECT applywizz_id, job_url FROM public.oracle_jobs');
  const seen = new Set();
  for (const r of existingRes.rows || []) {
    if (r.applywizz_id && r.job_url) {
      seen.add(`${String(r.applywizz_id).trim().toLowerCase()}|${String(r.job_url).trim()}`);
    }
  }

  /** @type {Array<{ companyName: string | null, jobUrl: string, score: number | null, clientName: string | null, applywizzId: string }>} */
  const toInsert = [];
  let skippedExistingCount = 0;
  let skippedInvalidCount = 0;

  for (const row of parsedRows) {
    const jobUrl = (row.job_url || '').trim();
    const applywizzId = (row.applywizz_id || '').trim();
    if (!jobUrl || !applywizzId) {
      skippedInvalidCount += 1;
      continue;
    }
    const key = `${applywizzId.toLowerCase()}|${jobUrl}`;
    if (seen.has(key)) {
      skippedExistingCount += 1;
      continue;
    }
    seen.add(key);

    const scoreRaw = row.score !== undefined && row.score !== '' ? Number(row.score) : NaN;
    toInsert.push({
      companyName: row.company_name || null,
      jobUrl,
      score: Number.isFinite(scoreRaw) ? scoreRaw : null,
      clientName: row.client_name || null,
      applywizzId,
    });
  }

  if (!dryRun && toInsert.length > 0) {
    await dbClient.query('BEGIN');
    try {
      for (const item of toInsert) {
        await dbClient.query(`
          INSERT INTO public.oracle_jobs (company_name, job_url, score, client_name, applywizz_id)
          VALUES ($1, $2, $3, $4, $5)
        `, [item.companyName, item.jobUrl, item.score, item.clientName, item.applywizzId]);
      }
      await dbClient.query('COMMIT');
    } catch (err) {
      await dbClient.query('ROLLBACK');
      throw err;
    }
  }

  return {
    totalCsvRows: parsedRows.length,
    skippedExistingCount,
    skippedInvalidCount,
    insertedCount: toInsert.length,
  };
}

/**
 * Drops a job_key completely from resolved_answers, form_templates, oracle_jobs, and jobs
 * when its scanned form explicitly requires an SSN or SSN last 4 digits.
 *
 * @param {any} dbClient
 * @param {string} jobKey
 */
export async function dropJobKeyForSsn(dbClient, jobKey) {
  if (!dbClient || !jobKey) return false;
  await dbClient.query('DELETE FROM public.resolved_answers WHERE job_key = $1', [jobKey]);
  await dbClient.query('DELETE FROM public.form_templates WHERE job_key = $1', [jobKey]);
  await dbClient.query('DELETE FROM public.oracle_jobs WHERE job_key = $1', [jobKey]);
  await dbClient.query('DELETE FROM public.jobs WHERE job_key = $1', [jobKey]);
  return true;
}
