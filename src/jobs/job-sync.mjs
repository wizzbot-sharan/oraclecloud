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
