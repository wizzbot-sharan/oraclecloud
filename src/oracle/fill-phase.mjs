// Status: DRAFT
/* global document, Node */
import { extractVisibleFields } from './scan-phase.mjs';
import { matchFormMaps } from './form-match.mjs';
import { fillControl, isControlPrefilledEquivalent } from './fill-controls.mjs';
import { centerInViewport, humanClick } from './browser-factory.mjs';

/** @type {Record<string,string>} */
const FORM_SCOPE = { 'profile-item-form': '.profile-item-content', 'timeline-form': '.standard-apply-flow-timeline-form', 'oda-dialog': '[role="dialog"]' };
const REPEATER_CANCEL_SELECTOR = 'button.cancel-btn:visible, button:has-text("Cancel"):visible, button:has-text("Discard"):visible';

/**
 * Removes invalid unnamed placeholder repeater tiles (e.g. "Unnamed Major Fields to fix: 1")
 * before Next/Submit validation without touching valid repeatable cards.
 * @param {import('playwright').Page} page
 */
async function removeInvalidRepeaterPlaceholders(page) {
  for (let pass = 0; pass < 10; pass++) {
    const tiles = page.locator(REPEATER_CARD_SELECTOR).filter({ visible: true });
    const count = await tiles.count();
    let removed = false;
    for (let i = 0; i < count; i++) {
      const tile = tiles.nth(i);
      const isPlaceholder = await tile.evaluate(el => {
        const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
        const invalidAttr = el.getAttribute('data-profile-item-invalid') === 'true';
        return invalidAttr && (/\bunnamed\s+(major|job title)\b/i.test(text) || /fields\s+to\s+fix/i.test(text));
      }).catch(() => false);
      if (!isPlaceholder) continue;
      const removeBtn = tile.locator('button[aria-label*="remove" i], button[aria-label*="delete" i], button.remove-btn, button.delete-btn, [role="button"][aria-label*="remove" i], [role="button"][aria-label*="delete" i], button').filter({ visible: true }).last();
      if (await removeBtn.count() === 1) {
        await removeBtn.click().catch(() => {});
        await page.waitForTimeout(200);
        removed = true;
        break;
      }
    }
    if (!removed) break;
  }
}

/** @param {import('playwright').Page} page @param {any} group */
async function locateRepeaterTrigger(page, group) {
  const buttons = page.locator(group.containerType === 'inline-links' ? 'button.candidate-links__add-link:visible' : 'button:visible');
  const matching = [];
  const expectedHeading = group.context?.heading || '';
  for (let index = 0; index < await buttons.count(); index++) {
    const button = buttons.nth(index);
    const observed = await button.evaluate(el => {
      const headings = Array.from(document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6, main legend'))
        .filter(node => node.getBoundingClientRect().width > 0 && Boolean(node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
      return { text: (el.textContent || '').trim().replace(/\s+/g, ' '), heading: (headings.at(-1)?.textContent || '').trim().replace(/\s+/g, ' ') };
    });
    if (observed.text === group.triggerButtonText && observed.heading === expectedHeading) matching.push(button);
  }
  if (matching.length !== 1) throw new Error(matching.length ? 'fill_match_ambiguous' : 'fill_repeater_trigger_changed');
  return /** @type {import('playwright').Locator} */ (matching[0]);
}

const REPEATER_CARD_SELECTOR = '[data-profile-item-tile="true"], .beautiful-timeline-item, .profile-item-summary, .apply-flow-profile-item, .profile-item-view, [data-qa*="profile-item"], .profile-items > *, .profile-item-list > *';

/** @param {any} group @returns {'experience' | 'education' | null} */
function historyKind(group) {
  const name = String(group.entityName || group.triggerButtonText || '');
  return /experience/i.test(name) ? 'experience' : /education/i.test(name) ? 'education' : null;
}

/** Detect an existing tile without relying on its displayed answer text.
 * @param {import('playwright').Locator} trigger
 * @param {'experience' | 'education'} kind
 */
async function hasExistingHistoryTile(trigger, kind) {
  return trigger.evaluate((btn, args) => {
    const scope = btn.closest('.apply-flow-block, [role="region"], section') || document.querySelector('main') || document.body;
    const buttons = Array.from(scope.querySelectorAll('button')).map(node => (node.textContent || '').trim());
    const shared = buttons.some(text => /add experience/i.test(text)) && buttons.some(text => /add education/i.test(text));
    let untypedTile = false;
    for (const tile of scope.querySelectorAll(args.cardSelector)) {
      const rect = tile.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || tile.contains(btn) || tile.querySelector('.profile-item-content, .standard-apply-flow-timeline-form')) continue;
      if (!shared) return true;
      let classes = '';
      /** @type {Element | null} */
      let node = tile;
      while (node && node !== scope) {
        classes += ` ${node.className || ''}`;
        node = node.parentElement;
      }
      const experience = /experienc/i.test(classes);
      const education = /educat/i.test(classes);
      if (experience === education) { untypedTile = true; continue; }
      if (args.kind === 'experience' ? experience : education) return true;
    }
    if (untypedTile) throw new Error('fill_repeater_tile_ambiguous');
    return false;
  }, { kind, cardSelector: REPEATER_CARD_SELECTOR });
}

/**
 * Extracts normalized visible summary-card texts for a repeatable group scoped to its block/heading.
 * @param {import('playwright').Locator} trigger
 * @param {string} [heading]
 * @returns {Promise<string[]>}
 */
async function extractExistingRepeaterCards(trigger, heading) {
  return trigger.evaluate((btn, args) => {
    const scope = btn.closest('.apply-flow-block, .apply-flow-section, [role="region"], section') || document.querySelector('main') || document.body;
    const isBroadScope = !btn.closest('.apply-flow-block, [role="region"], section');
    const headings = Array.from(scope.querySelectorAll('h1, h2, h3, h4, h5, h6, legend')).filter(h => h.getBoundingClientRect().width > 0);
    const targetHeading = args.heading ? headings.find(h => (h.textContent || '').trim().replace(/\s+/g, ' ') === args.heading) : null;
    const nextHeading = targetHeading ? headings[headings.indexOf(targetHeading) + 1] || null : null;
    const seen = new Set();
    /** @type {string[]} */
    const cards = [];
    for (const el of scope.querySelectorAll(args.cardSelector)) {
      if (seen.has(el)) continue;
      seen.add(el);
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      if (el.contains(btn) || el.querySelector('.profile-item-content')) continue;
      if (el.getAttribute('data-profile-item-invalid') === 'true') continue;
      if (isBroadScope && targetHeading) {
        if (!(targetHeading.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (nextHeading && !(el.compareDocumentPosition(nextHeading) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      }
      const rawText = [el.textContent || '', el.getAttribute('aria-label') || ''].join(' ').replace(/[\u2018\u2019]/g, "'").trim().replace(/\s+/g, ' ').toLowerCase();
      if (!rawText) continue;
      cards.push(rawText);
    }
    return cards;
  }, { heading: heading || '', cardSelector: REPEATER_CARD_SELECTOR });
}

/** @param {string} text */
function normalizeTileText(text) {
  return text.replace(/[\u2018\u2019]/g, "'").toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** @param {string} rawDegree */
function degreeTokens(rawDegree) {
  const norm = normalizeTileText(rawDegree);
  const forms = [norm];
  if (/\b(master|m s|m tech|mba|m eng|m a)\b/.test(norm)) forms.push('master');
  if (/\b(bachelor|b s|b tech|b e|b eng|b a)\b/.test(norm)) forms.push('bachelor');
  if (/\b(associate|a s|a a)\b/.test(norm)) forms.push('associate');
  if (/\b(doctor|ph d|phd)\b/.test(norm)) forms.push('doctor');
  return forms.filter(Boolean);
}

/**
 * Checks if an existing rendered card already matches the rendered identity fields for `entry`.
 * @param {string[]} cards
 * @param {{group:any,answers:{questionKey:string,value:any}[]}} entry
 * @returns {boolean}
 */
function isRepeaterEntryPrefilled(cards, entry) {
  if (!cards.length) return false;
  const subFields = new Map((entry.group?.subFields || []).map((/** @type {any} */ f) => [f.key, f]));
  const core = [];
  const fallback = [];
  let employer = '';
  let jobTitle = '';
  let school = '';
  let degree = '';
  for (const ans of entry.answers) {
    if (typeof ans.value !== 'string' || !ans.value.trim()) continue;
    const sf = subFields.get(ans.questionKey);
    if (!sf || sf.type === 'datepicker' || sf.type === 'file' || sf.type === 'checkbox') continue;
    const norm = normalizeTileText(ans.value);
    if (!norm) continue;
    const label = String(sf.label || '');
    if (/(company|employer|organization)/i.test(label) && !/\b(city|country|state|phone|email)\b/i.test(label)) employer = norm;
    else if (/(title|role|position)/i.test(label)) jobTitle = norm;
    else if (/(school|institution|university|college|educator)/i.test(label)) school = norm;
    else if (/(degree|education level)/i.test(label)) degree = ans.value;
    else if (/(major|field of study|subject)/i.test(label)) continue;
    else if (/(skill|language|license|certification|name)/i.test(label)) core.push(norm);
    else fallback.push(norm);
  }
  const normCards = cards.map(normalizeTileText);
  if (degree || school) {
    const degForms = degree ? degreeTokens(degree) : [];
    return normCards.some(cardText => (degForms.length ? degForms.some(form => cardText.includes(form)) : Boolean(school && cardText.includes(school))));
  }
  if (employer || jobTitle) {
    const expToken = employer || jobTitle;
    return normCards.some(cardText => cardText.includes(expToken));
  }
  const tokens = core.length ? core : fallback;
  if (!tokens.length) return false;
  return normCards.some(cardText => tokens.every(token => cardText.includes(token)));
}

/** @param {import('playwright').Page} page @param {any} entry @param {any} liveSection @param {import('playwright').Locator} [trigger] */
async function inspectOpenedRepeater(page, entry, liveSection, trigger) {
  const scope = FORM_SCOPE[entry.group.containerType];
  if (!scope) throw new Error('fill_unsupported_control');
  let containers = page.locator(scope).filter({ visible: true });
  if (trigger && entry.group.containerType !== 'oda-dialog') {
    const triggerBlock = trigger.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " apply-flow-block ") or @role="region" or self::section][1]');
    if (await triggerBlock.count() === 1) {
      const blockContainers = triggerBlock.locator(scope).filter({ visible: true });
      await blockContainers.first().waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
      if (await blockContainers.count() > 0) containers = blockContainers;
    }
  }
  try { await containers.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_repeater_container_missing'); }
  if (await containers.count() !== 1) throw new Error('fill_repeater_container_ambiguous');
  const scoped = containers.first();
  let openedFields;
  await scoped.evaluate(el => el.setAttribute('data-fill-repeater-scope', 'active'));
  try {
    openedFields = await extractVisibleFields(page, '[data-fill-repeater-scope="active"]');
  } finally {
    await scoped.evaluate(el => el.removeAttribute('data-fill-repeater-scope')).catch(() => {});
  }
  openedFields.forEach((field, index) => {
    field.key = `${entry.group.key}:f${index + 1}`;
    field.context = { sectionTitle: liveSection.sectionTitle, heading: field.context?.heading || '', parentKey: entry.group.key };
  });
  const requested = entry.group.subFields.filter((/** @type {any} */ field) => entry.answers.some((/** @type {any} */ answer) => answer.questionKey === field.key));
  const reopenedResult = matchFormMaps({ schemaVersion: 2, sections: [{ key: liveSection.key, sectionTitle: liveSection.sectionTitle, fields: requested }] },
    { schemaVersion: 2, sections: [{ key: 'open', sectionTitle: liveSection.sectionTitle, fields: openedFields }] });
  const blockers = reopenedResult.issues.filter(issue => issue.code !== 'unexpected');
  if (blockers.length) throw new Error(`fill_repeater_${blockers[0].code}`);
  const dialog = scoped.locator('xpath=ancestor::*[@role="dialog" or contains(concat(" ", normalize-space(@class), " "), " app-dialog ")][1]');
  const hasDialog = await dialog.count() === 1;
  if (entry.group.containerType === 'oda-dialog' && !hasDialog) throw new Error('fill_repeater_dialog_missing');
  const writes = [];
  for (const answer of entry.answers) {
    const reopenedField = reopenedResult.matches.find(match => match.kind === 'field' && match.reviewedKey === answer.questionKey)?.live;
    if (!reopenedField) throw new Error('fill_repeater_field_missing');
    const selector = reopenedField.locatorHints.selector;
    const rawLocator = scoped.locator(selector);
    const locator = (reopenedField.type === 'file' || (reopenedField.type === 'checkbox' && !selector.includes('input-row')))
      ? rawLocator
      : rawLocator.filter({ visible: true });
    let locatorCount = await locator.count();
    if (locatorCount === 0 && reopenedField.type === 'checkbox' && reopenedField.label) {
      const byLabel = scoped.locator('.input-row__control-item, .input-row').filter({ hasText: reopenedField.label }).locator('input[type="checkbox"]');
      if (await byLabel.count() === 1) {
        locatorCount = 1;
        reopenedField.locatorHints = { ...reopenedField.locatorHints, selector: `.input-row__control-item:has-text(${JSON.stringify(reopenedField.label)})` };
      }
    }
    if (locatorCount === 0) {
      console.error(`[REPEATER LOCATE MISSING] Key: ${answer.questionKey}, Type: ${reopenedField.type}, Label: "${reopenedField.label}", Selector: ${selector}`);
      const err = /** @type {any} */ (new Error('fill_repeater_field_missing'));
      err.failure = { questionKey: answer.questionKey, controlType: reopenedField.type, stage: 'locate', completedKeys: [] };
      throw err;
    }
    if (locatorCount > 1) {
      console.error(`[REPEATER LOCATE AMBIGUOUS] Key: ${answer.questionKey}, Type: ${reopenedField.type}, Selector: ${selector}, Count: ${locatorCount}`);
      const err = /** @type {any} */ (new Error('fill_repeater_field_ambiguous'));
      err.failure = { questionKey: answer.questionKey, controlType: reopenedField.type, stage: 'locate', completedKeys: [] };
      throw err;
    }
    writes.push({ field: reopenedField, answer });
  }
  writes.sort((a, b) => (a.field.type === 'datepicker' ? 1 : 0) - (b.field.type === 'datepicker' ? 1 : 0));
  const actionRoot = hasDialog ? dialog : scoped;
  let save = actionRoot.locator('button.save-btn:visible, .save-btn:visible');
  let cancel = actionRoot.locator(REPEATER_CANCEL_SELECTOR);
  if (!hasDialog && await save.count() === 0) save = page.locator('button.save-btn[data-qa="addTimelineItemDialogButton"]:visible, button.save-btn:visible, .save-btn:visible');
  if (!hasDialog && await cancel.count() === 0) cancel = page.locator(REPEATER_CANCEL_SELECTOR);
  if (await save.count() !== 1) throw new Error('fill_repeater_save_missing');
  if (await cancel.count() !== 1) throw new Error('fill_repeater_cancel_missing');
  return { writes, save, cancel, scope: scoped };
}

/**
 * Fill captured, answered controls in the current section after a live match.
/** @param {any} field */
function addressCascadeRank(field) {
  const name = String(field?.name || '').toLowerCase();
  const label = String(field?.label || '').toLowerCase().replace(/[*:]/g, '').trim();
  if (name === 'country' || label === 'country') return 0;
  if (name === 'addressline1' || label.startsWith('address line 1')) return 1;
  if (name === 'addressline2' || label.startsWith('address line 2')) return 2;
  if (name === 'region2' || label === 'state' || label === 'state/province') return 3;
  if (name === 'city' || label === 'city') return 4;
  if (name === 'region1' || label === 'county') return 5;
  if (name === 'postalcode' || label === 'zip code' || label === 'postal code') return 6;
  return null;
}

/**
 * This function never advances navigation or clicks Submit.
 * @param {import('playwright').Page} page
 * @param {any} reviewedSection
 * @param {{questionKey:string,value:any,entryKey?:string}[]} approvedAnswers
 * @param {{resolveFile?:(ref:string)=>Promise<any>,cascadeWaitMs?:number,humanPace?:boolean,captureFailure?:()=>Promise<string>,recordCheckpoint?:(value:any)=>void}} [options]
 */
export async function dryRunFillCurrentSection(page, reviewedSection, approvedAnswers, options = {}) {
  const humanPace = Boolean(options.humanPace);
  const reviewedRecords = [
    ...(reviewedSection.fields || []),
    ...(reviewedSection.conditionalBranches || []),
    ...(reviewedSection.conditionalBranches || []).flatMap((/** @type {any} */ branch) => branch.revealedFields || []),
    ...(reviewedSection.repeatableGroups || []),
    ...(reviewedSection.repeatableGroups || []).flatMap((/** @type {any} */ group) => group.subFields || []),
  ];
  if (!reviewedSection.key || reviewedRecords.some(record => !record.key || !record.context)) throw new Error('fill_legacy_scan');
  const sectionTitle = await page.evaluate(() => (document.querySelector('main h1, main h2, .apply-flow-section h2, .apply-flow-section h3')?.textContent || document.title).trim());
  if (sectionTitle.toLowerCase() !== String(reviewedSection.sectionTitle).trim().toLowerCase()) throw new Error('fill_section_changed');
  const liveFields = await extractVisibleFields(page);
  liveFields.forEach((field, index) => { field.key = `live:f${index + 1}`; field.context = { sectionTitle, heading: field.context?.heading || '' }; });
  const baseAnswers = approvedAnswers.filter(answer => (reviewedSection.fields || []).some((/** @type {any} */ field) => field.key === answer.questionKey));
  const baseReviewed = reviewedSection.fields;
  const baseResult = matchFormMaps({ schemaVersion: 2, sections: [{ key: reviewedSection.key, sectionTitle, fields: baseReviewed }] }, { schemaVersion: 2, sections: [{ key: 'live', sectionTitle, fields: liveFields }] });
  const answeredKeys = new Set(baseAnswers.map(answer => answer.questionKey));
  const rawBlockers = baseResult.issues.filter(issue => issue.kind === 'section' || (issue.reviewedKey && answeredKeys.has(issue.reviewedKey)));
  /** @type {Set<string>} */
  const prefilledFileKeys = new Set();
  const blockers = [];
  for (const issue of rawBlockers) {
    if (issue.kind === 'field' && issue.code === 'missing' && issue.reviewedKey) {
      const missingField = baseReviewed.find((/** @type {any} */ f) => f.key === issue.reviewedKey);
      const answer = baseAnswers.find(a => a.questionKey === issue.reviewedKey);
      if (missingField?.type === 'file' && await isControlPrefilledEquivalent(page, missingField, answer?.value)) {
        prefilledFileKeys.add(issue.reviewedKey);
        continue;
      }
    }
    blockers.push(issue);
  }
  if (blockers.length) {
    const firstBlocker = blockers[0];
    const missingField = baseReviewed.find((/** @type {any} */ f) => f.key === firstBlocker?.reviewedKey);
    console.error(`[MATCH BLOCKED] Code: ${firstBlocker?.code}, Key: ${firstBlocker?.reviewedKey}, Type: ${missingField?.type}`);
    const err = /** @type {any} */ (new Error(`fill_match_${firstBlocker?.code}`));
    err.failure = {
      questionKey: firstBlocker?.reviewedKey || reviewedSection.key,
      controlType: missingField?.type || 'section',
      stage: 'match',
      failureSite: 'fill.match.saved_to_live',
      completedKeys: []
    };
    throw err;
  }
  const fieldMatches = new Map(baseResult.matches.filter(match => match.kind === 'field').map(match => [match.reviewedKey, match.live]));
  const groups = new Map((reviewedSection.repeatableGroups || []).map((/** @type {any} */ group) => [group.key, group]));
  const actions = [];
  const entries = new Map();
  const linkEntries = [];
  const seen = new Set();
  for (const answer of approvedAnswers) {
    const answerIdentity = `${answer.entryKey || ''}:${answer.questionKey}`;
    if (seen.has(answerIdentity)) throw new Error('fill_duplicate_answer');
    seen.add(answerIdentity);
    const reviewedField = reviewedRecords.find(record => record.key === answer.questionKey && record.type);
    if (!reviewedField) throw new Error('fill_unknown_question');
    if (answer.entryKey) {
      const group = groups.get(reviewedField.context?.parentKey);
      if (!group) throw new Error('fill_repeater_entry_missing');
      if (group.containerType === 'inline-links') {
        if (reviewedField.type !== 'url' || typeof answer.value !== 'string') throw new Error('fill_invalid_value');
        linkEntries.push({ group, answer });
        continue;
      }
      if (!FORM_SCOPE[group.containerType]) throw new Error('fill_unsupported_control');
      const entryId = `${group.key}:${answer.entryKey}`;
      if (!entries.has(entryId)) entries.set(entryId, { group, answers: [] });
      entries.get(entryId).answers.push(answer);
      continue;
    }
    if ((reviewedSection.conditionalBranches || []).some((/** @type {any} */ branch) => (branch.revealedFields || []).some((/** @type {any} */ field) => field.key === answer.questionKey))) {
      actions.push({ conditional: true, questionKey: answer.questionKey, value: answer.value, reviewedField });
    } else if (!prefilledFileKeys.has(answer.questionKey)) {
      const liveField = fieldMatches.get(answer.questionKey);
      if (!liveField) throw new Error('fill_unknown_question');
      actions.push({ field: liveField, questionKey: answer.questionKey, value: answer.value });
    }
  }

  if (linkEntries.length) {
    const firstGroup = linkEntries[0]?.group;
    if (!firstGroup) throw new Error('fill_repeater_entry_missing');
    const trigger = await locateRepeaterTrigger(page, firstGroup);
    const inputs = page.locator('input[type="url"][name^="siteLink-"]:visible');
    if (await inputs.count() < 1 || await inputs.first().getAttribute('name') !== 'siteLink-1') throw new Error('fill_links_state_changed');
    if (!await trigger.isEnabled()) throw new Error('fill_repeater_trigger_changed');
  }

  /** @type {string[]} */
  const filledKeys = [...prefilledFileKeys];
  /** @type {string[]} */
  const prefilledKeys = [...prefilledFileKeys];

  // Partition repeatable entries against already-rendered summary cards before preflighting.
  const entriesByGroup = new Map();
  for (const [entryId, entry] of entries.entries()) {
    const groupKey = entry.group.key;
    if (!entriesByGroup.has(groupKey)) entriesByGroup.set(groupKey, []);
    entriesByGroup.get(groupKey).push({ entryId, entry });
  }
  const pendingEntries = new Map();
  const skippedHistoryKeys = [];
  for (const groupEntries of entriesByGroup.values()) {
    const group = groupEntries[0]?.entry?.group;
    if (!group) continue;
    const trigger = await locateRepeaterTrigger(page, group);
    const kind = historyKind(group);
    if (kind && await hasExistingHistoryTile(trigger, kind)) {
      for (const { entry } of groupEntries) for (const answer of entry.answers) skippedHistoryKeys.push(answer.questionKey);
      continue;
    }
    const existingCards = await extractExistingRepeaterCards(trigger, group.context?.heading);
    for (const { entryId, entry } of groupEntries) {
      if (isRepeaterEntryPrefilled(existingCards, entry)) {
        for (const ans of entry.answers) {
          prefilledKeys.push(ans.questionKey);
          filledKeys.push(ans.questionKey);
        }
      } else {
        pendingEntries.set(entryId, entry);
      }
    }
  }

  // Preflight each unique repeatable group with pending entries (two passes to catch Cancel-triggered schema remounts).
  const uniqueGroupEntries = [];
  const seenGroups = new Set();
  for (const entry of pendingEntries.values()) {
    if (!seenGroups.has(entry.group.key)) {
      seenGroups.add(entry.group.key);
      uniqueGroupEntries.push(entry);
    }
  }
  if (uniqueGroupEntries.length) {
    const openContainers = page.locator('.profile-item-content:visible, .standard-apply-flow-timeline-form:visible');
    const openCount = await openContainers.count();
    if (openCount > 0) {
      await page.keyboard.press('Escape').catch(() => {});
      for (let i = 0; i < openCount; i++) {
        const container = openContainers.nth(i);
        const block = container.locator('xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " apply-flow-block ") or @role="dialog"][1]');
        const cancelRoot = (await block.count()) === 1 ? block : container;
        const cancelBtn = cancelRoot.locator(REPEATER_CANCEL_SELECTOR).first();
        if (await cancelBtn.count() === 1) await cancelBtn.click().catch(() => {});
      }
      await openContainers.first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
  }
  /** @param {unknown} error @param {{questionKey:string}} answer @param {string} controlType */
  const safeWriteError = (error, answer, controlType) => {
    if (error && typeof error === 'object' && 'failure' in error) {
      const existing = /** @type {any} */ (error);
      if (existing.captureRef) existing.failure.captureRef = existing.captureRef;
      if (existing.failureSite) existing.failure.failureSite = existing.failureSite;
      return error;
    }
    const raw = error instanceof Error ? error.message : '';
    const code = /TimeoutError|Timeout \d+ms exceeded/.test(raw) ? 'fill_actionability' : /^[a-z_]+$/.test(raw) ? raw : 'fill_failed';
    const stage = /locator|ambiguous|missing/.test(code) ? 'locate' : code === 'fill_value_unverified' ? 'verify' : 'write';
    const detail = /** @type {any} */ (error);
    return Object.assign(new Error(code), { failure: { questionKey: answer.questionKey, controlType, stage, completedKeys: [...filledKeys], failureSite: detail?.failureSite || (controlType === 'repeater' ? 'fill.repeater.write' : 'fill.unknown'), captureRef: detail?.captureRef || null, optionCount: detail?.optionCount, candidateCount: detail?.candidateCount, popupExpanded: detail?.popupExpanded } });
  };
  /** @param {any} field @param {{questionKey:string,value:any}} answer @param {{resolveFile?:(ref:string)=>Promise<any>,scope?:import('playwright').Locator,humanPace?:boolean,hints?:{cityHint?:string,stateHint?:string}}} writeOptions */
  const writeAnswer = async (field, answer, writeOptions = options) => {
    options.recordCheckpoint?.({ failureSite: 'fill.unknown', sectionKey: reviewedSection.key, questionKey: answer.questionKey });
    try { await fillControl(page, field, answer.value, { ...writeOptions, humanPace }); }
    catch (error) { throw safeWriteError(error, answer, field.type); }
    filledKeys.push(answer.questionKey);
    if (humanPace) {
      await page.waitForTimeout(1000);
    }
  };
  /**
   * Opens a repeatable group trigger (centering first) and inspects the opened form, retrying once on container miss.
   * @param {any} entry
   */
  const openRepeaterForEntry = async (entry) => {
    const trigger = await locateRepeaterTrigger(page, entry.group);
    await centerInViewport(trigger);
    if (humanPace) await humanClick(page, trigger);
    else await trigger.click();
    try {
      return await inspectOpenedRepeater(page, entry, reviewedSection, trigger);
    } catch (firstErr) {
      if (firstErr instanceof Error && firstErr.message === 'fill_repeater_container_missing') {
        await page.waitForTimeout(400);
        await trigger.click();
        return await inspectOpenedRepeater(page, entry, reviewedSection, trigger);
      }
      throw firstErr;
    }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (const entry of uniqueGroupEntries) {
      try {
        const opened = await openRepeaterForEntry(entry);
        await page.keyboard.press('Escape').catch(() => {});
        if (humanPace) await humanClick(page, opened.cancel);
        else await opened.cancel.click();
        if (await opened.scope.isVisible().catch(() => false)) {
          await opened.cancel.click().catch(() => {});
        }
        await opened.scope.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        if (humanPace) await page.waitForTimeout(500);
      } catch (error) {
        const captureRef = await options.captureFailure?.().catch(() => null);
        await page.locator('button.cancel-btn:visible').first().click().catch(() => {});
        throw safeWriteError(Object.assign(error instanceof Error ? error : new Error('fill_failed'), { captureRef, failureSite: 'fill.repeater.inspect' }), { questionKey: entry.group.key }, 'repeater');
      }
    }
  }
  const baseActions = actions.filter(item => !item.conditional);
  const addressSlots = baseActions.map((item, idx) => ({ idx, rank: addressCascadeRank(item.field) })).filter(slot => slot.rank !== null);
  if (addressSlots.length > 1) {
    const sortedAddress = [...addressSlots].sort((a, b) => /** @type {number} */ (a.rank) - /** @type {number} */ (b.rank)).map(slot => baseActions[slot.idx]);
    addressSlots.forEach((slot, i) => {
      const nextItem = sortedAddress[i];
      if (nextItem) baseActions[slot.idx] = nextItem;
    });
  }
  const cascadeWaitMs = options.cascadeWaitMs ?? 3000;
  const stateAction = baseActions.find(item => addressCascadeRank(item.field) === 3);
  const cityAction = baseActions.find(item => addressCascadeRank(item.field) === 4);
  const countyAction = baseActions.find(item => addressCascadeRank(item.field) === 5);
  const addressHints = {
    stateHint: typeof stateAction?.value === 'string' ? stateAction.value : undefined,
    cityHint: typeof cityAction?.value === 'string' ? cityAction.value : undefined,
    countyHint: typeof countyAction?.value === 'string' ? countyAction.value : undefined,
  };
  for (let i = 0; i < baseActions.length; i++) {
    const action = baseActions[i];
    if (!action) continue;
    if (await isControlPrefilledEquivalent(page, action.field, action.value)) {
      prefilledKeys.push(action.questionKey);
      filledKeys.push(action.questionKey);
      continue;
    }
    const rank = addressCascadeRank(action.field);
    // City (4), County (5), Postal Code (6) may be autofilled by upstream address cascade
    if (rank !== null && rank >= 4 && action.field?.locatorHints?.selector) {
      const existing = await page.locator(action.field.locatorHints.selector).filter({ visible: true }).first().inputValue().catch(() => '');
      if (existing.trim().length > 0) {
        prefilledKeys.push(action.questionKey);
        filledKeys.push(action.questionKey);
        continue;
      }
    }
    await writeAnswer(action.field, action, rank !== null && rank >= 3 ? { ...options, hints: addressHints } : options);
    if ((rank === 3 || rank === 4) && baseActions.slice(i + 1).some(next => { const r = addressCascadeRank(next.field); return r !== null && r > rank; })) {
      await page.waitForTimeout(cascadeWaitMs);
    }
  }
  for (const action of actions.filter(item => item.conditional)) {
    const visible = await extractVisibleFields(page);
    visible.forEach((field, index) => { field.key = `live:c${index + 1}`; field.context = { sectionTitle, heading: field.context?.heading || '' }; });
    const result = matchFormMaps({ schemaVersion: 2, sections: [{ key: reviewedSection.key, sectionTitle, fields: [action.reviewedField] }] }, { schemaVersion: 2, sections: [{ key: 'live', sectionTitle, fields: visible }] });
    const blockers = result.issues.filter(issue => issue.code !== 'unexpected');
    if (blockers.length) throw new Error(`fill_match_${blockers[0].code}`);
    const field = result.matches.find(item => item.kind === 'field')?.live;
    if (!field) throw new Error('fill_match_missing');
    if (await isControlPrefilledEquivalent(page, field, action.value)) {
      prefilledKeys.push(action.questionKey);
      filledKeys.push(action.questionKey);
      continue;
    }
    await writeAnswer(field, action);
  }
  if (linkEntries.length) {
    const existingLinkInputs = page.locator('input[type="url"][name^="siteLink-"]:visible');
    const existingCount = await existingLinkInputs.count();
    /** @type {Set<string>} */
    const existingUrls = new Set();
    let nextEmptyIndex = -1;
    for (let i = 0; i < existingCount; i++) {
      const val = ((await existingLinkInputs.nth(i).inputValue().catch(() => '')) || '').trim();
      if (val) existingUrls.add(val.toLowerCase());
      else if (nextEmptyIndex === -1) nextEmptyIndex = i + 1;
    }
    let nextSlot = nextEmptyIndex !== -1 ? nextEmptyIndex : existingCount + 1;
    for (const entry of linkEntries) {
      try {
        if (existingUrls.has(entry.answer.value.trim().toLowerCase())) {
          prefilledKeys.push(entry.answer.questionKey);
          filledKeys.push(entry.answer.questionKey);
          continue;
        }
        const targetSelector = `input[type="url"][name="siteLink-${nextSlot}"]:visible`;
        if (await page.locator(targetSelector).count() === 0) {
          const trigger = await locateRepeaterTrigger(page, entry.group);
          await trigger.click();
          try { await page.locator(`input[type="url"][name="siteLink-${nextSlot}"]`).first().waitFor({ state: 'visible', timeout: 5000 }); }
          catch { throw new Error('fill_link_input_missing'); }
        }
        const input = page.locator(targetSelector);
        if (await input.count() !== 1) throw new Error('fill_link_input_ambiguous');
        await input.fill(entry.answer.value);
        if (await input.inputValue() !== entry.answer.value) throw new Error('fill_value_unverified');
        existingUrls.add(entry.answer.value.trim().toLowerCase());
        filledKeys.push(entry.answer.questionKey);
        nextSlot++;
      } catch (error) { throw safeWriteError(error, entry.answer, 'url'); }
    }
  }
  for (const entry of pendingEntries.values()) {
    try {
      const opened = await openRepeaterForEntry(entry);
      for (const write of opened.writes) {
        await writeAnswer(write.field, write.answer, { ...options, scope: opened.scope });
      }
      if (humanPace) await humanClick(page, opened.save);
      else await opened.save.click();
      await opened.scope.waitFor({ state: 'hidden', timeout: 15000 });
      await page.waitForTimeout(humanPace ? 500 : 250);
    } catch (error) {
      const captureRef = await options.captureFailure?.().catch(() => null);
      await page.locator('button.cancel-btn:visible').first().click().catch(() => {});
      throw safeWriteError(Object.assign(error instanceof Error ? error : new Error('fill_failed'), { captureRef, failureSite: 'fill.repeater.write' }), { questionKey: entry.group.key }, 'repeater');
    }
  }
  await removeInvalidRepeaterPlaceholders(page);
  const finalFields = await extractVisibleFields(page);
  finalFields.forEach((field, index) => { field.key = `live:f${index + 1}`; field.context = { sectionTitle, heading: field.context?.heading || '' }; });
  const knownFields = [...reviewedSection.fields, ...(reviewedSection.conditionalBranches || []).flatMap((/** @type {any} */ branch) => branch.revealedFields || [])];
  const finalMatch = matchFormMaps({ schemaVersion: 2, sections: [{ key: reviewedSection.key, sectionTitle, fields: knownFields }] }, { schemaVersion: 2, sections: [{ key: 'live', sectionTitle, fields: finalFields }] });
  const linkKeys = new Set(linkEntries.length ? finalFields.filter(field => /^siteLink-\d+$/.test(field.name || '')).map(field => field.key) : []);
  return { filledKeys, prefilledKeys, unmappedLive: finalMatch.issues.filter(issue => issue.code === 'unexpected' && !linkKeys.has(issue.liveKey)).map(issue => issue.liveKey), skippedKeys: [...skippedHistoryKeys, ...knownFields.filter((/** @type {any} */ field) => !approvedAnswers.some(answer => answer.questionKey === field.key)).map((/** @type {any} */ field) => field.key)] };
}
