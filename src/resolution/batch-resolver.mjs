// Status: DRAFT
import { aggregateCandidate } from './client-aggregator.mjs';
import { matchOracleLocation } from './location-matcher.mjs';
import { canonicalizeQuestion, hasSsnRequirement, mapDeterministicFacts, resolveTriggeredConditionalBranches } from './deterministic-mapper.mjs';
import { matchQuestionBank, applyManualCorrections } from './bank-matcher.mjs';
import { resolveWithClaudeFallback, saveBankUpserts } from './ai-resolver.mjs';
import { computeScanDigest, upsertResolvedAnswers } from './resolved-answers-store.mjs';
import { dropJobKeyForSsn, parseJobKeyRange } from '../jobs/job-sync.mjs';

/**
 * Queries linked `(applywizz_id, job_key)` pairs from `public.oracle_jobs` + `public.form_templates`.
 * Excludes pairs already present in `public.resolved_answers` unless `force` is true.
 *
 * @param {any} dbClient
 * @param {{
 *   mode: 'job_key' | 'job_keys' | 'range' | 'client' | 'all_pending',
 *   jobKey?: string | undefined,
 *   jobKeys?: string[] | undefined,
 *   range?: string | undefined,
 *   clientId?: string | undefined,
 *   force?: boolean | undefined,
 * }} opts
 * @returns {Promise<Array<{ applywizzId: string, jobKey: string, jobUrl: string, templateId: string | null, scanMap: any }>>}
 */
export async function getLinkedPairsForResolution(dbClient, opts) {
  if (!dbClient) throw new Error('dbClient is required');
  const force = Boolean(opts.force);
  const clauses = [
    'oj.applywizz_id IS NOT NULL',
    'oj.job_key IS NOT NULL',
    'ft.scan_metadata IS NOT NULL',
  ];
  /** @type {any[]} */
  const params = [];

  if (!force) {
    clauses.push('ra.id IS NULL');
  }

  if (opts.mode === 'job_key' && opts.jobKey) {
    params.push(opts.jobKey);
    clauses.push(`oj.job_key = $${params.length}`);
  } else if (opts.mode === 'job_keys' && Array.isArray(opts.jobKeys) && opts.jobKeys.length > 0) {
    params.push(opts.jobKeys);
    clauses.push(`oj.job_key = ANY($${params.length}::text[])`);
  } else if (opts.mode === 'range' && opts.range) {
    const { startNum, endNum } = parseJobKeyRange(opts.range);
    params.push(startNum, endNum);
    clauses.push(`oj.job_key ~ '^job_[0-9]+$' AND substring(oj.job_key FROM 5)::INTEGER BETWEEN $${params.length - 1} AND $${params.length}`);
  } else if (opts.mode === 'client' && opts.clientId) {
    params.push(opts.clientId);
    clauses.push(`LOWER(oj.applywizz_id) = LOWER($${params.length})`);
  }

  if (opts.clientId && opts.mode !== 'client') {
    params.push(opts.clientId);
    clauses.push(`LOWER(oj.applywizz_id) = LOWER($${params.length})`);
  }

  const res = await dbClient.query(`
    SELECT DISTINCT
      oj.applywizz_id,
      oj.job_key,
      COALESCE(j.job_url, oj.job_url) AS job_url,
      ft.template_id,
      ft.scan_metadata
    FROM public.oracle_jobs oj
    JOIN public.form_templates ft ON ft.job_key = oj.job_key
    LEFT JOIN public.jobs j ON j.job_key = oj.job_key
    LEFT JOIN public.resolved_answers ra ON ra.job_key = oj.job_key AND LOWER(ra.applywizz_id) = LOWER(oj.applywizz_id)
    WHERE ${clauses.join(' AND ')}
    ORDER BY oj.applywizz_id ASC, oj.job_key ASC
  `, params);

  return res.rows.map((/** @type {any} */ row) => ({
    applywizzId: row.applywizz_id,
    jobKey: row.job_key,
    jobUrl: row.job_url || '',
    templateId: row.template_id || null,
    scanMap: row.scan_metadata,
  }));
}

/**
 * Deduplicates unresolved Tier 3 questions across a client's forms by normalized
 * label + type + multiple + options + parts.
 *
 * @param {Array<{ jobKey: string, question: any }>} perJobUnresolved
 * @returns {{
 *   uniqueQuestions: any[],
 *   keyMap: Map<string, Array<{ jobKey: string, questionKey: string, entryKey?: string, entryContext?: string }>>,
 * }}
 */
export function deduplicateTier3Questions(perJobUnresolved) {
  /** @type {Map<string, { uniqueQuestion: any, targets: Array<{ jobKey: string, questionKey: string, entryKey?: string, entryContext?: string }> }>} */
  const bySignature = new Map();

  for (const item of perJobUnresolved) {
    const q = item.question;
    if (!q?.key) continue;
    const sig = [
      canonicalizeQuestion(q.label || ''),
      q.type || '',
      String(Boolean(q.multiple)),
      JSON.stringify(q.options || []),
      JSON.stringify(q.parts || []),
      q.entryContext || '',
    ].join('|');

    const target = q.entryKey
      ? { jobKey: item.jobKey, questionKey: q.key, entryKey: q.entryKey, entryContext: q.entryContext }
      : { jobKey: item.jobKey, questionKey: q.key };

    const existing = bySignature.get(sig);
    if (existing) {
      existing.targets.push(target);
    } else {
      const batchKey = `batch_q_${bySignature.size + 1}`;
      bySignature.set(sig, {
        uniqueQuestion: { ...q, key: batchKey },
        targets: [target],
      });
    }
  }

  /** @type {any[]} */
  const uniqueQuestions = [];
  /** @type {Map<string, Array<{ jobKey: string, questionKey: string, entryKey?: string, entryContext?: string }>>} */
  const keyMap = new Map();

  for (const entry of bySignature.values()) {
    uniqueQuestions.push(entry.uniqueQuestion);
    keyMap.set(entry.uniqueQuestion.key, entry.targets);
  }

  return { uniqueQuestions, keyMap };
}

/**
 * Resolves all `jobItems` for a single client (`applywizzId`):
 * loads candidate + question_bank once, runs Tier 1+2 locally per form,
 * batches deduplicated Tier 3 questions in chunks of `chunkSize`, saves
 * `question_bank` upserts once, and upserts each `(job_key, applywizz_id)` into `resolved_answers`.
 *
 * @param {{
 *   dbClient: any,
 *   applywizzId: string,
 *   jobItems: Array<{ jobKey: string, jobUrl: string, templateId?: string | null, scanMap: any }>,
 *   aiOptions?: any,
 *   chunkSize?: number,
 *   onEvent?: (event: {applywizzId?:string,jobKey?:string,stage:string,status:string,errorCode?:string,details?:Record<string,number>}) => Promise<void>,
 * }} params
 */
export async function resolveClientBatch({ dbClient, applywizzId, jobItems, aiOptions = {}, chunkSize = 35, onEvent = async () => {} }) {
  if (!dbClient) throw new Error('dbClient is required');
  if (!applywizzId) throw new Error('applywizzId is required');

  const resumeRes = await dbClient.query('SELECT * FROM public.resume_parsed WHERE LOWER(applywizz_id) = LOWER($1) LIMIT 1', [applywizzId]);
  const onboardingRes = await dbClient.query('SELECT * FROM public.client_onboarding_details WHERE LOWER(applywizz_id) = LOWER($1) LIMIT 1', [applywizzId]);
  const bankRes = await dbClient.query('SELECT * FROM public.question_bank WHERE LOWER(applywizz_id) = LOWER($1)', [applywizzId]);
  await onEvent({ applywizzId, stage: 'candidate_data', status: 'completed' });
  const metaRes = await dbClient.query("SELECT payload FROM public.reference_metadata WHERE key = 'oracle_us_locations' LIMIT 1");

  const resumeParsed = resumeRes.rows[0] || null;
  const onboardingRow = onboardingRes.rows[0] || null;
  if (!resumeParsed) throw new Error(`missing_resume_parsed: ${applywizzId}`);
  if (!onboardingRow) throw new Error(`missing_client_onboarding: ${applywizzId}`);

  const candidate = aggregateCandidate({
    resumeParsed,
    clientOnboarding: onboardingRow,
    clientProfile: onboardingRow,
    clientAdditionalInfo: onboardingRow,
  });
  const location = matchOracleLocation(
    { ...candidate.residentialAddress, phoneCountry: candidate.identity?.phone?.country },
    metaRes.rows[0]?.payload || {}
  );
  const candidateBankRows = bankRes.rows || [];

  /** @type {Map<string, { item: any, tier1: any, tier2Answers: any[], remaining: any[], triggeredBranches: Set<string> }>} */
  const perJobState = new Map();
  /** @type {Array<{ jobKey: string, question: any }>} */
  const allTier3Candidates = [];

  for (const item of jobItems) {
    if (hasSsnRequirement(item.scanMap)) {
      await dropJobKeyForSsn(dbClient, item.jobKey);
      await onEvent({ applywizzId, jobKey: item.jobKey, stage: 'ssn_drop', status: 'dropped_ssn' });
      continue;
    }
    const tier1Raw = mapDeterministicFacts(item.scanMap, candidate, location);
    const triggeredBranches = new Set(
      resolveTriggeredConditionalBranches(item.scanMap, tier1Raw.resolvedAnswers, new Set(), candidate, location, tier1Raw.unresolvedQuestions).newlyTriggeredBranchKeys
    );
    const tier1 = applyManualCorrections(tier1Raw, item.scanMap, candidateBankRows);
    /** @type {any[]} */
    let tier2Answers = [];
    let remaining = tier1.unresolvedQuestions;

    if (remaining.length > 0 && candidateBankRows.length > 0) {
      const tier2 = matchQuestionBank(remaining, candidateBankRows);
      tier2Answers = tier2.resolvedAnswers;
      remaining = tier2.remainingUnresolved;
    }

    const postTier2Cond = resolveTriggeredConditionalBranches(item.scanMap, [...tier1.resolvedAnswers, ...tier2Answers], triggeredBranches, candidate, location, remaining);
    postTier2Cond.newlyTriggeredBranchKeys.forEach(k => triggeredBranches.add(k));
    if (postTier2Cond.resolvedAnswers.length > 0) tier1.resolvedAnswers.push(...postTier2Cond.resolvedAnswers);
    if (postTier2Cond.unresolvedQuestions.length > 0) {
      let extraUnresolved = postTier2Cond.unresolvedQuestions;
      if (candidateBankRows.length > 0) {
        const extraBank = matchQuestionBank(extraUnresolved, candidateBankRows);
        tier2Answers.push(...extraBank.resolvedAnswers);
        extraUnresolved = extraBank.remainingUnresolved;
      }
      remaining = [...remaining, ...extraUnresolved];
    }

    perJobState.set(item.jobKey, { item, tier1, tier2Answers, remaining, triggeredBranches });
    await onEvent({ applywizzId, jobKey: item.jobKey, stage: 'fact_and_bank_match', status: 'completed', details: { resolved: tier1.resolvedAnswers.length + tier2Answers.length, unresolved: remaining.length } });
    for (const q of remaining) {
      allTier3Candidates.push({ jobKey: item.jobKey, question: q });
    }
  }

  /** @type {Map<string, Map<string, any>>} */
  const tier3AnswersByJob = new Map();
  const sonnetAnswersByJob = new Map();
  /** @type {any[]} */
  const allBankUpserts = [];
  let claudeCalls = 0;
  let sonnetCalls = 0;

  const aiEnabled = Boolean(aiOptions.mockResponse || aiOptions.client || aiOptions.apiKey || process.env.ANTHROPIC_API_KEY);
  const reportModelBatch = async (/** @type {string} */ stage, /** @type {number} */ questions, /** @type {any} */ result) => {
    const d = result.diagnostics;
    const code = d.requestStatus === 'http_error' ? `http_${d.httpStatus}${d.apiErrorType ? `_${d.apiErrorType}` : ''}` : d.requestStatus;
    await onEvent({ applywizzId, stage, status: d.requestStatus === 'ok' ? 'completed' : 'failed',
      ...(d.requestStatus === 'ok' ? {} : { errorCode: code }),
      details: {
        questions, returned: d.returned, accepted: d.accepted,
        unresolved: result.remainingUnresolved.length, duration_ms: d.durationMs,
        unknown_question_ids: d.unknownQuestionIds,
        missing_result: d.rejected.missingResult || 0,
        no_answer: d.rejected.noAnswer || 0,
        low_confidence: d.rejected.lowConfidence || 0,
        missing_evidence: d.rejected.missingEvidence || 0,
        missing_options: d.rejected.missingOptions || 0,
        invalid_choice: d.rejected.invalidChoice || 0,
        invalid_value: d.rejected.invalidValue || 0,
      } });
  };
  if (allTier3Candidates.length > 0 && aiEnabled) {
    const { uniqueQuestions, keyMap } = deduplicateTier3Questions(allTier3Candidates);
    for (let i = 0; i < uniqueQuestions.length; i += chunkSize) {
      const chunk = uniqueQuestions.slice(i, i + chunkSize);
      claudeCalls += 1;
      const { haiku: tier3, sonnet } = await resolveWithClaudeFallback(chunk, candidate, aiOptions);
      await reportModelBatch('ai_batch', chunk.length, tier3);
      if (sonnet.diagnostics.requestStatus !== 'not_called') {
        sonnetCalls += 1;
        await reportModelBatch('sonnet_batch', tier3.remainingUnresolved.length, sonnet);
      }
      allBankUpserts.push(...(tier3.bankUpserts || []), ...(sonnet.bankUpserts || []));

      /** @type {Array<[any[], Map<string, Map<string, any>>]>} */
      const answerGroups = [[tier3.resolvedAnswers, tier3AnswersByJob], [sonnet.resolvedAnswers, sonnetAnswersByJob]];
      for (const [answers, destination] of answerGroups) {
      for (const ans of answers || []) {
        const targets = keyMap.get(ans.questionKey) || [];
        for (const t of targets) {
          let jobMap = destination.get(t.jobKey);
          if (!jobMap) {
            jobMap = new Map();
            destination.set(t.jobKey, jobMap);
          }
          const identity = `${t.entryKey || ''}:${t.questionKey}`;
          jobMap.set(identity, {
            questionKey: t.questionKey,
            value: ans.value,
            ...(t.entryKey ? { entryKey: t.entryKey, ...(t.entryContext ? { entryContext: t.entryContext } : {}) } : {}),
          });
        }
      }
      }
    }
  }

  if (aiEnabled) {
    /** @type {Array<{ jobKey: string, question: any }>} */
    const followUpCandidates = [];
    for (const [jobKey, state] of perJobState.entries()) {
      const tier3Map = tier3AnswersByJob.get(jobKey) || new Map();
      const sonnetMap = sonnetAnswersByJob.get(jobKey) || new Map();
      const postTier3Cond = resolveTriggeredConditionalBranches(
        state.item.scanMap,
        [...state.tier1.resolvedAnswers, ...state.tier2Answers, ...tier3Map.values(), ...sonnetMap.values()],
        state.triggeredBranches,
        candidate,
        location
      );
      postTier3Cond.newlyTriggeredBranchKeys.forEach(k => state.triggeredBranches.add(k));
      if (postTier3Cond.resolvedAnswers.length > 0) state.tier1.resolvedAnswers.push(...postTier3Cond.resolvedAnswers);
      if (postTier3Cond.unresolvedQuestions.length > 0) {
        let extraUnresolved = postTier3Cond.unresolvedQuestions;
        if (candidateBankRows.length > 0) {
          const extraBank = matchQuestionBank(extraUnresolved, candidateBankRows);
          state.tier2Answers.push(...extraBank.resolvedAnswers);
          extraUnresolved = extraBank.remainingUnresolved;
        }
        if (extraUnresolved.length > 0) {
          state.remaining = [...state.remaining, ...extraUnresolved];
          for (const q of extraUnresolved) followUpCandidates.push({ jobKey, question: q });
        }
      }
    }
    if (followUpCandidates.length > 0) {
      const { uniqueQuestions, keyMap } = deduplicateTier3Questions(followUpCandidates);
      for (let i = 0; i < uniqueQuestions.length; i += chunkSize) {
        const chunk = uniqueQuestions.slice(i, i + chunkSize);
        claudeCalls += 1;
        const { haiku: tier3, sonnet } = await resolveWithClaudeFallback(chunk, candidate, aiOptions);
        await reportModelBatch('ai_batch', chunk.length, tier3);
        if (sonnet.diagnostics.requestStatus !== 'not_called') {
          sonnetCalls += 1;
          await reportModelBatch('sonnet_batch', tier3.remainingUnresolved.length, sonnet);
        }
        allBankUpserts.push(...(tier3.bankUpserts || []), ...(sonnet.bankUpserts || []));
        for (const [answers, destination] of [[tier3.resolvedAnswers, tier3AnswersByJob], [sonnet.resolvedAnswers, sonnetAnswersByJob]]) {
          for (const ans of answers || []) {
            for (const t of keyMap.get(ans.questionKey) || []) {
              let jobMap = destination.get(t.jobKey);
              if (!jobMap) { jobMap = new Map(); destination.set(t.jobKey, jobMap); }
              const identity = `${t.entryKey || ''}:${t.questionKey}`;
              jobMap.set(identity, { questionKey: t.questionKey, value: ans.value, ...(t.entryKey ? { entryKey: t.entryKey, ...(t.entryContext ? { entryContext: t.entryContext } : {}) } : {}) });
            }
          }
        }
      }
    }
  }

  const bankUpsertsCount = await saveBankUpserts(dbClient, allBankUpserts);

  const results = [];
  let resolvedCount = 0;

  for (const [jobKey, state] of perJobState.entries()) {
    const { item, tier1, tier2Answers, remaining } = state;
    const tier3Map = tier3AnswersByJob.get(jobKey) || new Map();
    const sonnetMap = sonnetAnswersByJob.get(jobKey) || new Map();

    const unresolvedEntryKeys = new Map();
    for (const q of tier1.unresolvedQuestions) {
      if (q.key && q.entryKey && !unresolvedEntryKeys.has(q.key)) {
        unresolvedEntryKeys.set(q.key, q.entryKey);
      }
    }
    const attachEntryKey = (/** @type {any} */ ans) => {
      const entryKey = ans.entryKey || unresolvedEntryKeys.get(ans.questionKey);
      return entryKey ? { ...ans, entryKey } : ans;
    };

    const tier3Answers = [...tier3Map.values()];
    const finalUnresolved = remaining.filter((/** @type {any} */ q) => {
      const identity = `${q.entryKey || ''}:${q.key}`;
      return !tier3Map.has(identity) && !sonnetMap.has(identity);
    });

    const formattedAnswers = [
      ...tier1.resolvedAnswers,
      ...tier2Answers.map(attachEntryKey),
      ...tier3Answers,
      ...sonnetMap.values(),
    ].map((/** @type {any} */ a) => (a.entryKey
      ? { questionKey: a.questionKey, entryKey: a.entryKey, ...(a.entryContext ? { entryContext: a.entryContext } : {}), value: a.value }
      : { questionKey: a.questionKey, value: a.value }));

    const tierSummary = {
      tier1: tier1.resolvedAnswers.length,
      tier2: tier2Answers.length,
      tier3: tier3Answers.length,
      sonnet: sonnetMap.size,
      unresolved: finalUnresolved.length,
    };

    const saved = await upsertResolvedAnswers(dbClient, {
      jobKey,
      applywizzId,
      templateId: item.templateId ?? item.scanMap?.canonicalKey ?? null,
      scanDigest: computeScanDigest(item.scanMap),
      answers: formattedAnswers,
      unresolvedQuestions: finalUnresolved,
      tierSummary,
    });

    resolvedCount += 1;
    results.push({
      id: saved.id,
      status: saved.status,
      jobKey,
      applywizzId,
      tierSummary,
    });
  }

  return {
    applywizzId,
    resolvedCount,
    claudeCalls,
    sonnetCalls,
    bankUpsertsCount,
    results,
  };
}

/**
 * Groups linked `(applywizzId, jobKey)` pairs by client and resolves each client batch
 * with isolated per-client error handling.
 *
 * @param {{
 *   dbClient: any,
 *   pairs: Array<{ applywizzId: string, jobKey: string, jobUrl: string, templateId?: string | null, scanMap: any }>,
 *   aiOptions?: any,
 *   chunkSize?: number,
 *   onEvent?: (event: {applywizzId?:string,jobKey?:string,stage:string,status:string,errorCode?:string,details?:Record<string,number>}) => Promise<void>,
 * }} params
 */
export async function resolveLinkedBatch({ dbClient, pairs, aiOptions = {}, chunkSize = 35, onEvent = async () => {} }) {
  /** @type {Map<string, typeof pairs>} */
  const byClient = new Map();
  for (const pair of pairs) {
    const list = byClient.get(pair.applywizzId);
    if (list) list.push(pair);
    else byClient.set(pair.applywizzId, [pair]);
  }

  let succeededClients = 0;
  /** @type {Array<{ applywizzId: string, error: string }>} */
  const failedClients = [];
  /** @type {any[]} */
  const results = [];

  for (const [applywizzId, jobItems] of byClient.entries()) {
    try {
      const clientRes = await resolveClientBatch({ dbClient, applywizzId, jobItems, aiOptions, chunkSize, onEvent });
      succeededClients += 1;
      results.push(...clientRes.results);
      for (const result of clientRes.results) await onEvent({ applywizzId, jobKey: result.jobKey, stage: 'answer_save', status: result.status, details: { resolved: result.tierSummary?.tier1 + result.tierSummary?.tier2 + result.tierSummary?.tier3 + (result.tierSummary?.sonnet || 0), unresolved: result.tierSummary?.unresolved } });
    } catch (err) {
      failedClients.push({
        applywizzId,
        error: err instanceof Error ? err.message : String(err),
      });
      await onEvent({ applywizzId, stage: 'client', status: 'failed', errorCode: 'resolution_failed' });
    }
  }

  return {
    totalPairs: pairs.length,
    succeededClients,
    failedClients,
    results,
  };
}
