// Status: DRAFT
/* global document, Node */
import { extractVisibleFields } from './scan-phase.mjs';
import { matchFormMaps } from './form-match.mjs';
import { fillControl } from './fill-controls.mjs';
import { humanClick } from './browser-factory.mjs';

const REPEATER_BUTTONS = 'button:has-text("Add Experience"):visible, button:has-text("Add Education"):visible, button:has-text("Add Skill"):visible, button:has-text("Add Language"):visible, button:has-text("Add License"):visible';
/** @type {Record<string,string>} */
const FORM_SCOPE = { 'profile-item-form': '.profile-item-content', 'timeline-form': '.standard-apply-flow-timeline-form', 'oda-dialog': '[role="dialog"]' };

/** @param {import('playwright').Page} page @param {any} group */
async function locateRepeaterTrigger(page, group) {
  const buttons = page.locator(group.containerType === 'inline-links' ? 'button.candidate-links__add-link:visible' : REPEATER_BUTTONS);
  const matching = [];
  for (let index = 0; index < await buttons.count(); index++) {
    const button = buttons.nth(index);
    const observed = await button.evaluate(el => {
    const headings = Array.from(document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6, main legend'))
      .filter(node => node.getBoundingClientRect().width > 0 && Boolean(node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
    return { text: (el.textContent || '').trim().replace(/\s+/g, ' '), heading: (headings.at(-1)?.textContent || '').trim().replace(/\s+/g, ' ') };
    });
    if (observed.text === group.triggerButtonText && observed.heading === group.context?.heading) matching.push(button);
  }
  if (matching.length !== 1) throw new Error(matching.length ? 'fill_match_ambiguous' : 'fill_repeater_trigger_changed');
  return /** @type {import('playwright').Locator} */ (matching[0]);
}

/** @param {import('playwright').Page} page @param {any} entry @param {any} liveSection */
async function inspectOpenedRepeater(page, entry, liveSection) {
  const scope = FORM_SCOPE[entry.group.containerType];
  if (!scope) throw new Error('fill_unsupported_control');
  const containers = page.locator(scope).filter({ visible: true });
  try { await containers.first().waitFor({ state: 'visible', timeout: 5000 }); } catch { throw new Error('fill_repeater_container_missing'); }
  if (await containers.count() !== 1) throw new Error('fill_repeater_container_ambiguous');
  const scoped = containers.first();
  const openedFields = await extractVisibleFields(page, scope);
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
  let cancel = actionRoot.locator('button.cancel-btn:visible');
  if (!hasDialog && await save.count() === 0) save = page.locator('button.save-btn[data-qa="addTimelineItemDialogButton"]:visible, button.save-btn:visible, .save-btn:visible');
  if (!hasDialog && await cancel.count() === 0) cancel = page.locator('button.cancel-btn:visible');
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
  if (name === 'postalcode' || label === 'zip code' || label === 'postal code') return 3;
  if (name === 'city' || label === 'city') return 4;
  if (name === 'region1' || label === 'county') return 5;
  if (name === 'region2' || label === 'state' || label === 'state/province') return 6;
  return null;
}

/**
 * This function never advances navigation or clicks Submit.
 * @param {import('playwright').Page} page
 * @param {any} reviewedSection
 * @param {{questionKey:string,value:any,entryKey?:string}[]} approvedAnswers
 * @param {{resolveFile?:(ref:string)=>Promise<any>,cascadeWaitMs?:number,humanPace?:boolean}} [options]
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
  const blockers = baseResult.issues.filter(issue => issue.kind === 'section' || (issue.reviewedKey && answeredKeys.has(issue.reviewedKey)));
  if (blockers.length) {
    const firstBlocker = blockers[0];
    const missingField = baseReviewed.find((/** @type {any} */ f) => f.key === firstBlocker?.reviewedKey);
    console.error(`[MATCH BLOCKED] Code: ${firstBlocker?.code}, Key: ${firstBlocker?.reviewedKey}, Field: "${missingField?.label}" (${missingField?.type})`);
    const err = /** @type {any} */ (new Error(`fill_match_${firstBlocker?.code}`));
    err.failure = {
      questionKey: firstBlocker?.reviewedKey || reviewedSection.key,
      controlType: missingField?.type || 'section',
      stage: 'match',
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
    } else {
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

  // Preflight each unique repeatable group (two passes to catch Cancel-triggered schema remounts).
  const uniqueGroupEntries = [];
  const seenGroups = new Set();
  for (const entry of entries.values()) {
    if (!seenGroups.has(entry.group.key)) {
      seenGroups.add(entry.group.key);
      uniqueGroupEntries.push(entry);
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const entry of uniqueGroupEntries) {
      const trigger = await locateRepeaterTrigger(page, entry.group);
      if (humanPace) await humanClick(page, trigger);
      else await trigger.click();
      try {
        const opened = await inspectOpenedRepeater(page, entry, reviewedSection);
        await page.keyboard.press('Escape').catch(() => {});
        if (humanPace) await humanClick(page, opened.cancel);
        else await opened.cancel.click();
        if (await opened.scope.isVisible().catch(() => false)) {
          await opened.cancel.click().catch(() => {});
        }
        await opened.scope.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
      } catch (error) {
        await page.locator('button.cancel-btn:visible').first().click().catch(() => {});
        throw error;
      }
    }
  }

  /** @type {string[]} */
  const filledKeys = [];
  /** @param {unknown} error @param {{questionKey:string}} answer @param {string} controlType */
  const safeWriteError = (error, answer, controlType) => {
    const raw = error instanceof Error ? error.message : '';
    const code = /TimeoutError|Timeout \d+ms exceeded/.test(raw) ? 'fill_actionability' : /^[a-z_]+$/.test(raw) ? raw : 'fill_failed';
    const stage = /locator|ambiguous|missing/.test(code) ? 'locate' : code === 'fill_value_unverified' ? 'verify' : 'write';
    return Object.assign(new Error(code), { failure: { questionKey: answer.questionKey, controlType, stage, completedKeys: [...filledKeys] } });
  };
  /** @param {any} field @param {{questionKey:string,value:any}} answer @param {{resolveFile?:(ref:string)=>Promise<any>,scope?:import('playwright').Locator,humanPace?:boolean}} writeOptions */
  const writeAnswer = async (field, answer, writeOptions = options) => {
    try { await fillControl(page, field, answer.value, { ...writeOptions, humanPace }); }
    catch (error) { throw safeWriteError(error, answer, field.type); }
    filledKeys.push(answer.questionKey);
    if (humanPace) {
      await page.waitForTimeout(350 + Math.floor(Math.random() * 300));
    }
  };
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
  for (let i = 0; i < baseActions.length; i++) {
    const action = baseActions[i];
    if (!action) continue;
    const rank = addressCascadeRank(action.field);
    // Country (0) may be pre-selected; City (4), County (5), State (6) may be autofilled by ZIP/City cascade
    if (rank !== null && (rank === 0 || rank >= 4) && action.field?.locatorHints?.selector) {
      const existing = await page.locator(action.field.locatorHints.selector).filter({ visible: true }).first().inputValue().catch(() => '');
      const matchesExisting = rank === 0
        ? existing.trim().toLowerCase() === String(action.value || '').trim().toLowerCase()
        : existing.trim().length > 0;
      if (existing && matchesExisting) {
        filledKeys.push(action.questionKey);
        continue;
      }
    }
    await writeAnswer(action.field, action);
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
    await writeAnswer(field, action);
  }
  for (const [index, entry] of linkEntries.entries()) {
    try {
      const targetSelector = `input[type="url"][name="siteLink-${index + 1}"]:visible`;
      if (index && await page.locator(targetSelector).count() === 0) {
        const trigger = await locateRepeaterTrigger(page, entry.group);
        await trigger.click();
        try { await page.locator(`input[type="url"][name="siteLink-${index + 1}"]`).first().waitFor({ state: 'visible', timeout: 5000 }); }
        catch { throw new Error('fill_link_input_missing'); }
      }
      const input = page.locator(targetSelector);
      if (await input.count() !== 1) throw new Error('fill_link_input_ambiguous');
      await input.fill(entry.answer.value);
      if (await input.inputValue() !== entry.answer.value) throw new Error('fill_value_unverified');
      filledKeys.push(entry.answer.questionKey);
    } catch (error) { throw safeWriteError(error, entry.answer, 'url'); }
  }
  for (const entry of entries.values()) {
    const trigger = await locateRepeaterTrigger(page, entry.group);
    if (humanPace) await humanClick(page, trigger);
    else await trigger.click();
    try {
      const opened = await inspectOpenedRepeater(page, entry, reviewedSection);
      for (const write of opened.writes) {
        await writeAnswer(write.field, write.answer, { ...options, scope: opened.scope });
      }
      if (humanPace) await humanClick(page, opened.save);
      else await opened.save.click();
      await opened.scope.waitFor({ state: 'hidden', timeout: 15000 });
      await page.waitForTimeout(humanPace ? 500 : 250);
    } catch (error) {
      await page.locator('button.cancel-btn:visible').first().click().catch(() => {});
      throw error;
    }
  }
  const finalFields = await extractVisibleFields(page);
  finalFields.forEach((field, index) => { field.key = `live:f${index + 1}`; field.context = { sectionTitle, heading: field.context?.heading || '' }; });
  const knownFields = [...reviewedSection.fields, ...(reviewedSection.conditionalBranches || []).flatMap((/** @type {any} */ branch) => branch.revealedFields || [])];
  const finalMatch = matchFormMaps({ schemaVersion: 2, sections: [{ key: reviewedSection.key, sectionTitle, fields: knownFields }] }, { schemaVersion: 2, sections: [{ key: 'live', sectionTitle, fields: finalFields }] });
  const linkKeys = new Set(linkEntries.length ? finalFields.filter(field => /^siteLink-\d+$/.test(field.name || '')).map(field => field.key) : []);
  return { filledKeys, unmappedLive: finalMatch.issues.filter(issue => issue.code === 'unexpected' && !linkKeys.has(issue.liveKey)).map(issue => issue.liveKey), skippedKeys: knownFields.filter((/** @type {any} */ field) => !approvedAnswers.some(answer => answer.questionKey === field.key)).map((/** @type {any} */ field) => field.key) };
}
