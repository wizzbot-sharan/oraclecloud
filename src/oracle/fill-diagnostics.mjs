// Status: DRAFT
/** @type {Record<string, [string,string]>} */
const SITES = {
  'login.already_applied':['login','detect_already_applied'], 'login.mail_baseline_inbox':['login','mail_baseline'], 'login.mail_poll_inbox':['login','mail_poll'], 'login.mail_poll_message':['login','mail_message'], 'login.unknown':['login','unknown'],
  'fill.match.saved_to_live':['fill','match'], 'fill.combo.no_options':['fill','wait_options'], 'fill.combo.no_match':['fill','match_options'], 'fill.combo.ambiguous':['fill','match_options'], 'fill.combo.verify_value':['fill','verify_value'], 'fill.combo.popup_open':['fill','verify_popup'], 'fill.upload.verify':['fill','verify_upload'], 'fill.repeater.open':['fill','repeater_open'], 'fill.repeater.inspect':['fill','repeater_inspect'], 'fill.repeater.cancel':['fill','repeater_cancel'], 'fill.repeater.write':['fill','repeater_write'], 'fill.repeater.save':['fill','repeater_save'], 'queue.item_timeout':['queue','item_timeout'], 'fill.unknown':['fill','unknown'],
};
/** @param {any} value */
const safeInt = value => Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
/** @param {any} input */
export function safeFillDiagnostic(input = {}) {
  const phase = input.phase === 'login' ? 'login' : input.phase === 'queue' ? 'queue' : 'fill';
  const fallback = phase === 'login' ? 'login.unknown' : 'fill.unknown';
  const failureSite = Object.hasOwn(SITES, input.failureSite) ? input.failureSite : fallback;
  const [actualPhase, action] = SITES[failureSite] || ['fill', 'unknown'];
  /** @type {any} */
  const output = { code: /^[a-z_]+$/.test(input.code || '') ? input.code : 'fill_failed', failureSite, phase: actualPhase, action };
  for (const key of ['sectionKey','questionKey']) if (typeof input[key] === 'string' && /^[a-zA-Z0-9:_-]{1,100}$/.test(input[key])) output[key] = input[key];
  if (['select','text','radio','checkbox','file','date','repeater','unknown'].includes(input.controlType)) output.controlType = input.controlType;
  for (const key of ['optionCount','candidateCount','elapsedMs']) { const value = safeInt(input[key]); if (value !== undefined) output[key] = value; }
  if (typeof input.popupExpanded === 'boolean') output.popupExpanded = input.popupExpanded;
  output.httpStatus = Number.isInteger(input.httpStatus) && input.httpStatus >= 100 && input.httpStatus <= 599 ? input.httpStatus : null;
  const captureRef = typeof input.captureRef === 'string' && /^[a-f0-9-]{36}\.png$/i.test(input.captureRef) ? input.captureRef : null;
  if (captureRef) output.captureRef = captureRef;
  output.captureStatus = captureRef ? (['at_failure','last_completed'].includes(input.captureStatus) ? input.captureStatus : 'at_failure') : 'unavailable';
  if (failureSite === 'queue.item_timeout' && Object.hasOwn(SITES, input.lastActionSite)) output.lastActionSite = input.lastActionSite;
  return output;
}
