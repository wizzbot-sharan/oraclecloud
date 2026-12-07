// Status: DRAFT

/** @param {unknown} value */
const normal = value => String(value || '').trim().replace(/\s+/g, ' ').replace(/\s*\*$/, '').toLocaleLowerCase('en-US');

/** @param {string[]|undefined} options */
const choices = options => (options || []).map(normal).sort().join('\u001f');

/** @param {any} field */
const fieldIdentity = field => `${normal(field.context?.heading)}\u001e${normal(field.label)}`;
/** @param {any} field */
const fieldShape = field => `${normal(field.type)}\u001e${Boolean(field.required)}\u001e${Boolean(field.multiple)}\u001e${choices(field.options)}`;
/** @param {any} reviewed @param {any} live */
const fieldsMatchShape = (reviewed, live) => {
  if (reviewed?.type === 'select' && (!live?.options || live.options.length === 0)) {
    return normal(reviewed.type) === normal(live.type)
      && Boolean(reviewed.required) === Boolean(live.required)
      && Boolean(reviewed.multiple) === Boolean(live.multiple);
  }
  return fieldShape(reviewed) === fieldShape(live);
};
/** @param {any} group */
const groupIdentity = group => `${normal(group.context?.heading)}\u001e${normal(group.triggerButtonText)}`;
/** @param {any} group */
const groupShape = group => (group.subFields || []).map((/** @type {any} */ field) => `${normal(field.label)}:${fieldShape(field)}`).sort().join('\u001f');
/** @param {any} reviewed @param {any} live */
const groupsMatchShape = (reviewed, live) => {
  if ((reviewed?.parentRequired ?? null) !== (live?.parentRequired ?? null)) return false;
  const revSubs = [...(reviewed.subFields || [])].sort((a, b) => normal(a.label).localeCompare(normal(b.label)));
  const liveSubs = [...(live.subFields || [])].sort((a, b) => normal(a.label).localeCompare(normal(b.label)));
  if (revSubs.length !== liveSubs.length) return false;
  return revSubs.every((rf, idx) => normal(rf.label) === normal(liveSubs[idx]?.label) && fieldsMatchShape(rf, liveSubs[idx]));
};
/** @param {any} branch */
const branchIdentity = branch => `${normal(branch.context?.heading)}\u001e${normal(branch.parentPrompt)}\u001e${normal(branch.triggerOption)}`;

/**
 * Match a collection without letting DOM IDs or array order resolve ambiguity.
 * @param {any[]} reviewed
 * @param {any[]} live
 * @param {'section'|'field'|'repeater'|'branch'} kind
 * @param {(item:any)=>string} identity
 * @param {(item:any)=>string} shape
 * @param {any[]} matches
 * @param {any[]} issues
 * @param {(reviewed:any, live:any)=>boolean} [compareShape]
 */
function matchSet(reviewed, live, kind, identity, shape, matches, issues, compareShape = (a, b) => shape(a) === shape(b)) {
  const tentative = [];
  for (const item of reviewed) {
    const sameIdentity = live.filter(candidate => identity(candidate) === identity(item));
    const valid = sameIdentity.filter(candidate => compareShape(item, candidate));
    if (valid.length === 0) {
      issues.push({ kind, reviewedKey: item.key, code: sameIdentity.length ? 'changed' : 'missing' });
    } else if (valid.length > 1) {
      issues.push({ kind, reviewedKey: item.key, code: 'ambiguous' });
    } else {
      tentative.push({ reviewed: item, live: valid[0] });
    }
  }
  const pairs = [];
  for (const pair of tentative) {
    if (tentative.filter(other => other.live === pair.live).length > 1) {
      issues.push({ kind, reviewedKey: pair.reviewed.key, code: 'ambiguous' });
    } else {
      pairs.push(pair);
      matches.push({ kind, reviewedKey: pair.reviewed.key, liveKey: pair.live.key, reviewed: pair.reviewed, live: pair.live });
    }
  }
  for (const item of live) {
    if (!pairs.some(pair => pair.live === item)) {
      issues.push({ kind, liveKey: item.key, code: 'unexpected' });
    }
  }
  return pairs;
}

/**
 * Compare a reviewed version-2 scan to a freshly extracted live map.
 * Results contain references to the matched records; callers must check `issues` before writing.
 * @param {any} reviewedMap
 * @param {any} liveMap
 */
export function matchFormMaps(reviewedMap, liveMap) {
  /** @type {any[]} */
  const matches = [];
  /** @type {any[]} */
  const issues = [];
  if (reviewedMap?.schemaVersion !== 2 || liveMap?.schemaVersion !== 2) {
    return { matches, issues: [{ kind: 'map', code: 'legacy_scan' }] };
  }
  const sections = matchSet(reviewedMap.sections || [], liveMap.sections || [], 'section',
    section => normal(section.sectionTitle), () => '', matches, issues);
  for (const pair of sections) {
    matchSet(pair.reviewed.fields || [], pair.live.fields || [], 'field', fieldIdentity, fieldShape, matches, issues, fieldsMatchShape);
    const repeaters = matchSet(pair.reviewed.repeatableGroups || [], pair.live.repeatableGroups || [], 'repeater', groupIdentity, groupShape, matches, issues, groupsMatchShape);
    const branches = matchSet(pair.reviewed.conditionalBranches || [], pair.live.conditionalBranches || [], 'branch', branchIdentity, () => '', matches, issues);
    for (const group of repeaters) {
      matchSet(group.reviewed.subFields || [], group.live.subFields || [], 'field', fieldIdentity, fieldShape, matches, issues, fieldsMatchShape);
    }
    for (const branch of branches) {
      matchSet(branch.reviewed.revealedFields || [], branch.live.revealedFields || [], 'field', fieldIdentity, fieldShape, matches, issues, fieldsMatchShape);
    }
  }
  return { matches, issues };
}
