// Status: DRAFT
import { aggregateCandidate } from './client-aggregator.mjs';
import { matchOracleLocation } from './location-matcher.mjs';
import { mapDeterministicFacts, resolveTriggeredConditionalBranches } from './deterministic-mapper.mjs';
import { matchQuestionBank, applyManualCorrections } from './bank-matcher.mjs';
import { resolveWithClaudeFallback } from './ai-resolver.mjs';

/**
 * Executes full 4-tier answer resolution pipeline for one candidate and form map:
 * - Tier 1: Deterministic facts (Contact, Location, Work Auth, Demographics, Repeatables)
 * - Tier 2: Candidate question bank semantic matcher (options reconciled)
 * - Tier 3: Haiku, then Sonnet for Haiku leftovers (>0.70 cutoff)
 * - Tier 4: Remaining unresolved fields flagged for review
 *
 * @param {{
 *   scanMap: any,
 *   rawCandidateData: { resumeParsed: any, clientProfile: any, clientAdditionalInfo: any },
 *   candidateBankRows?: any[],
 *   locationMetadata?: any,
 *   aiOptions?: any
 * }} input
 */
export async function resolveApplicationPipeline({
  scanMap,
  rawCandidateData,
  candidateBankRows = [],
  locationMetadata = {},
  aiOptions = {}
}) {
  if (!scanMap || !Array.isArray(scanMap.sections)) {
    throw new Error('invalid_scan_map');
  }

  // 1. Ingest & normalize candidate records
  const candidate = aggregateCandidate(rawCandidateData);

  // 2. Resolve Oracle location autocomplete format
  const location = matchOracleLocation(
    { ...candidate.residentialAddress, phoneCountry: candidate.identity?.phone?.country },
    locationMetadata
  );

  // 3. Tier 1: Deterministic mapping (Contact, Location, Work Auth, Demographics, Repeatables)
  const tier1Raw = mapDeterministicFacts(scanMap, candidate, location);
  const triggeredBranches = new Set(
    resolveTriggeredConditionalBranches(scanMap, tier1Raw.resolvedAnswers, new Set(), candidate, location, tier1Raw.unresolvedQuestions).newlyTriggeredBranchKeys
  );
  const tier1 = applyManualCorrections(tier1Raw, scanMap, candidateBankRows);

  // 4. Tier 2: Question Bank Matching
  /** @type {any[]} */
  let tier2Answers = [];
  let remainingAfterTier2 = tier1.unresolvedQuestions;
  if (remainingAfterTier2.length > 0 && candidateBankRows.length > 0) {
    const tier2 = matchQuestionBank(remainingAfterTier2, candidateBankRows);
    tier2Answers = tier2.resolvedAnswers;
    remainingAfterTier2 = tier2.remainingUnresolved;
  }

  // 4b. Re-check conditional branches triggered by Tier 2 or manual-override answers
  const postTier2Cond = resolveTriggeredConditionalBranches(scanMap, [...tier1.resolvedAnswers, ...tier2Answers], triggeredBranches, candidate, location, remainingAfterTier2);
  postTier2Cond.newlyTriggeredBranchKeys.forEach(k => triggeredBranches.add(k));
  if (postTier2Cond.resolvedAnswers.length > 0) {
    tier1.resolvedAnswers.push(...postTier2Cond.resolvedAnswers);
  }
  if (postTier2Cond.unresolvedQuestions.length > 0) {
    let extraUnresolved = postTier2Cond.unresolvedQuestions;
    if (candidateBankRows.length > 0) {
      const extraBank = matchQuestionBank(extraUnresolved, candidateBankRows);
      tier2Answers.push(...extraBank.resolvedAnswers);
      extraUnresolved = extraBank.remainingUnresolved;
    }
    remainingAfterTier2 = [...remainingAfterTier2, ...extraUnresolved];
  }

  // 5. Tier 3: Claude AI Resolver
  /** @type {any[]} */
  let tier3Answers = [];
  /** @type {any[]} */
  let sonnetAnswers = [];
  /** @type {any[]} */
  let bankUpserts = [];
  let remainingUnresolved = remainingAfterTier2;
  if (remainingUnresolved.length > 0 && (aiOptions.mockResponse || aiOptions.client || aiOptions.apiKey || process.env.ANTHROPIC_API_KEY)) {
    const { haiku, sonnet } = await resolveWithClaudeFallback(remainingUnresolved, candidate, aiOptions);
    tier3Answers = haiku.resolvedAnswers;
    sonnetAnswers = sonnet.resolvedAnswers;
    remainingUnresolved = sonnet.remainingUnresolved;
    bankUpserts = [...haiku.bankUpserts, ...sonnet.bankUpserts];

    // 5b. Re-check conditional branches triggered by Tier 3 answers
    const postTier3Cond = resolveTriggeredConditionalBranches(
      scanMap,
      [...tier1.resolvedAnswers, ...tier2Answers, ...tier3Answers, ...sonnetAnswers],
      triggeredBranches,
      candidate,
      location
    );
    postTier3Cond.newlyTriggeredBranchKeys.forEach(k => triggeredBranches.add(k));
    if (postTier3Cond.resolvedAnswers.length > 0) {
      tier1.resolvedAnswers.push(...postTier3Cond.resolvedAnswers);
    }
    if (postTier3Cond.unresolvedQuestions.length > 0) {
      let extraUnresolved = postTier3Cond.unresolvedQuestions;
      if (candidateBankRows.length > 0) {
        const extraBank = matchQuestionBank(extraUnresolved, candidateBankRows);
        tier2Answers.push(...extraBank.resolvedAnswers);
        extraUnresolved = extraBank.remainingUnresolved;
      }
      if (extraUnresolved.length > 0) {
        const followUp = await resolveWithClaudeFallback(extraUnresolved, candidate, aiOptions);
        tier3Answers.push(...followUp.haiku.resolvedAnswers);
        sonnetAnswers.push(...followUp.sonnet.resolvedAnswers);
        bankUpserts.push(...followUp.haiku.bankUpserts, ...followUp.sonnet.bankUpserts);
        extraUnresolved = followUp.sonnet.remainingUnresolved;
      }
      remainingUnresolved = [...remainingUnresolved, ...extraUnresolved];
    }
  }

  // 6. Assemble all answers formatted for the filler
  /** @type {Map<string, string>} */
  const unresolvedEntryKeys = new Map();
  for (const q of tier1.unresolvedQuestions) {
    if (q.key && q.entryKey && !unresolvedEntryKeys.has(q.key)) {
      unresolvedEntryKeys.set(q.key, q.entryKey);
    }
  }
  const attachEntryKey = (/** @type {any} */ item) => {
    const entryKey = item.entryKey || unresolvedEntryKeys.get(item.questionKey);
    return entryKey ? { ...item, entryKey } : item;
  };
  const allResolved = [
    ...tier1.resolvedAnswers,
    ...tier2Answers.map(attachEntryKey),
    ...tier3Answers.map(attachEntryKey),
    ...sonnetAnswers.map(attachEntryKey)
  ];

  // Clean answers for test-answer-store / filler: { questionKey, value, entryKey? }
  const formattedAnswers = allResolved.map(item => {
    /** @type {{ questionKey: string, value: any, entryKey?: string, entryContext?: string }} */
    const ans = {
      questionKey: item.questionKey,
      value: item.value
    };
    if (item.entryKey) {
      ans.entryKey = item.entryKey;
    }
    if (item.entryContext) ans.entryContext = item.entryContext;
    return ans;
  });

  return {
    candidate,
    location,
    answers: formattedAnswers,
    auditTrail: allResolved,
    unresolvedQuestions: remainingUnresolved,
    bankUpserts,
    breakdown: {
      totalQuestions: scanMap.sections.reduce((/** @type {number} */ acc, /** @type {any} */ s) => acc + (s.fields?.length || 0), 0),
      tier1Count: tier1.resolvedAnswers.length,
      tier2Count: tier2Answers.length,
      tier3Count: tier3Answers.length,
      sonnetCount: sonnetAnswers.length,
      totalResolved: allResolved.length,
      unresolvedCount: remainingUnresolved.length
    }
  };
}
