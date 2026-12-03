// Status: DRAFT
/* global fetch, setTimeout */

export const ONBOARDING_COLUMNS = [
  'applywizz_id',
  'full_name',
  'first_name',
  'middle_name',
  'last_name',
  'personal_email',
  'primary_phone',
  'whatsapp_number',
  'callable_phone',
  'company_email',
  'salary_range',
  'work_auth_details',
  'resume_path',
  'needs_sponsorship',
  'full_address',
  'linkedin_url',
  'date_of_birth',
  'visa_type',
  'github_url',
  'portfolio_url',
  'role',
  'is_over_18',
  'eligible_to_work_in_us',
  'authorized_without_visa',
  'require_future_sponsorship',
  'can_perform_essential_functions',
  'worked_for_company_before',
  'discharged_for_policy_violation',
  'referred_by_agency',
  'highest_education',
  'university_name',
  'cumulative_gpa',
  'desired_start_date',
  'willing_to_relocate',
  'can_work_3_days_in_office',
  'experience',
  'work_preferences',
  'job_role_preferences',
  'location_preferences',
  'alternate_job_roles',
  'exclude_companies',
  'convicted_of_felony',
  'felony_explanation',
  'pending_investigation',
  'willing_drug_screen',
  'willing_background_check',
  'failed_or_refused_drug_test',
  'uses_substances_affecting_duties',
  'substances_description',
  'can_provide_legal_docs',
  'gender',
  'is_hispanic_latino',
  'race_ethnicity',
  'veteran_status',
  'disability_status',
  'has_relatives_in_company',
  'relatives_details',
  'state_of_residence',
  'zip_or_country',
  'main_subject',
  'graduation_year',
  'willing_to_travel',
  'notice_period',
  'education_percentage',
  'employment_status',
  'recent_job_title',
  'recent_company_name',
  'employment_start_date',
  'employment_end_date',
  'pronouns',
  'sexual_orientation',
  'religion',
  'financial_licenses',
  'province_territory',
  'county',
  'salary_period',
  'employment_history',
  'working_status',
  'current_country_timezone',
  'has_alternates_available',
  'metadata',
  'filled_by_ca',
  'created_at',
  'resume_url',
  'raw_payload',
];

/** @param {unknown} value */
function toNullableBool(value) {
  if (typeof value === 'boolean') return value;
  if (value === null || value === undefined || value === '') return null;
  if (String(value).toLowerCase() === 'true') return true;
  if (String(value).toLowerCase() === 'false') return false;
  return null;
}

/** @param {unknown} value */
function toNullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** @param {unknown} value */
function toStringArray(value) {
  if (!Array.isArray(value)) return null;
  return value.map(item => String(item ?? '').trim()).filter(Boolean);
}

/** @param {unknown} value */
function toNullableText(value) {
  if (value === null || value === undefined) return null;
  return String(value);
}

/**
 * Normalizes one /api/client-onboarding-details `data` payload into a DB row.
 * Renames `lead_id` -> `applywizz_id` and `visatypes` -> `visa_type`.
 * @param {Record<string, any>} raw
 * @param {string} [fallbackId]
 */
export function normalizeOnboardingRecord(raw, fallbackId = '') {
  if (!raw || typeof raw !== 'object') throw new Error('invalid_onboarding_payload');
  const applywizzId = String(raw.applywizz_id || raw.lead_id || fallbackId).trim();
  if (!applywizzId) throw new Error('missing_applywizz_id');

  return {
    applywizz_id: applywizzId,
    full_name: toNullableText(raw.full_name),
    first_name: toNullableText(raw.first_name),
    middle_name: toNullableText(raw.middle_name),
    last_name: toNullableText(raw.last_name),
    personal_email: toNullableText(raw.personal_email),
    primary_phone: toNullableText(raw.primary_phone),
    whatsapp_number: toNullableText(raw.whatsapp_number),
    callable_phone: toNullableText(raw.callable_phone),
    company_email: toNullableText(raw.company_email),
    salary_range: toNullableText(raw.salary_range),
    work_auth_details: toNullableText(raw.work_auth_details),
    resume_path: toNullableText(raw.resume_path),
    needs_sponsorship: toNullableBool(raw.needs_sponsorship),
    full_address: toNullableText(raw.full_address),
    linkedin_url: toNullableText(raw.linkedin_url),
    date_of_birth: toNullableText(raw.date_of_birth),
    visa_type: toNullableText(raw.visa_type ?? raw.visatypes),
    github_url: toNullableText(raw.github_url),
    portfolio_url: toNullableText(raw.portfolio_url),
    role: toNullableText(raw.role),
    is_over_18: toNullableBool(raw.is_over_18),
    eligible_to_work_in_us: toNullableBool(raw.eligible_to_work_in_us),
    authorized_without_visa: toNullableBool(raw.authorized_without_visa),
    require_future_sponsorship: toNullableBool(raw.require_future_sponsorship),
    can_perform_essential_functions: toNullableBool(raw.can_perform_essential_functions),
    worked_for_company_before: toNullableBool(raw.worked_for_company_before),
    discharged_for_policy_violation: toNullableBool(raw.discharged_for_policy_violation),
    referred_by_agency: toNullableBool(raw.referred_by_agency),
    highest_education: toNullableText(raw.highest_education),
    university_name: toNullableText(raw.university_name),
    cumulative_gpa: toNullableText(raw.cumulative_gpa),
    desired_start_date: toNullableText(raw.desired_start_date),
    willing_to_relocate: toNullableBool(raw.willing_to_relocate),
    can_work_3_days_in_office: toNullableBool(raw.can_work_3_days_in_office),
    experience: toNullableText(raw.experience),
    work_preferences: toNullableText(raw.work_preferences),
    job_role_preferences: toStringArray(raw.job_role_preferences),
    location_preferences: toStringArray(raw.location_preferences),
    alternate_job_roles: toNullableText(raw.alternate_job_roles),
    exclude_companies: toNullableText(raw.exclude_companies),
    convicted_of_felony: toNullableBool(raw.convicted_of_felony),
    felony_explanation: toNullableText(raw.felony_explanation),
    pending_investigation: toNullableBool(raw.pending_investigation),
    willing_drug_screen: toNullableBool(raw.willing_drug_screen),
    willing_background_check: toNullableBool(raw.willing_background_check),
    failed_or_refused_drug_test: toNullableBool(raw.failed_or_refused_drug_test),
    uses_substances_affecting_duties: toNullableBool(raw.uses_substances_affecting_duties),
    substances_description: toNullableText(raw.substances_description),
    can_provide_legal_docs: toNullableBool(raw.can_provide_legal_docs),
    gender: toNullableText(raw.gender),
    is_hispanic_latino: toNullableText(raw.is_hispanic_latino),
    race_ethnicity: toNullableText(raw.race_ethnicity),
    veteran_status: toNullableText(raw.veteran_status),
    disability_status: toNullableText(raw.disability_status),
    has_relatives_in_company: toNullableBool(raw.has_relatives_in_company),
    relatives_details: toNullableText(raw.relatives_details),
    state_of_residence: toNullableText(raw.state_of_residence),
    zip_or_country: toNullableText(raw.zip_or_country),
    main_subject: toNullableText(raw.main_subject),
    graduation_year: toNullableText(raw.graduation_year),
    willing_to_travel: toNullableBool(raw.willing_to_travel),
    notice_period: toNullableText(raw.notice_period),
    education_percentage: toNullableNumber(raw.education_percentage),
    employment_status: toNullableText(raw.employment_status),
    recent_job_title: toNullableText(raw.recent_job_title),
    recent_company_name: toNullableText(raw.recent_company_name),
    employment_start_date: toNullableText(raw.employment_start_date),
    employment_end_date: toNullableText(raw.employment_end_date),
    pronouns: toNullableText(raw.pronouns),
    sexual_orientation: toNullableText(raw.sexual_orientation),
    religion: toNullableText(raw.religion),
    financial_licenses: toNullableText(raw.financial_licenses),
    province_territory: toNullableText(raw.province_territory),
    county: toNullableText(raw.county),
    salary_period: toNullableText(raw.salary_period),
    employment_history: raw.employment_history ? JSON.stringify(raw.employment_history) : null,
    working_status: toNullableBool(raw.working_status),
    current_country_timezone: toNullableText(raw.current_country_timezone),
    has_alternates_available: toNullableBool(raw.has_alternates_available),
    metadata: raw.metadata ? JSON.stringify(raw.metadata) : null,
    filled_by_ca: toNullableBool(raw.filled_by_ca),
    created_at: toNullableText(raw.created_at),
    resume_url: toNullableText(raw.resume_url),
    raw_payload: JSON.stringify(raw),
  };
}

/**
 * Upserts one normalized client onboarding record into public.client_onboarding_details.
 * @param {any} dbClient
 * @param {Record<string, any>} row
 */
export async function upsertClientOnboardingRow(dbClient, row) {
  const cols = ONBOARDING_COLUMNS.join(', ');
  const placeholders = ONBOARDING_COLUMNS.map((_, idx) => `$${idx + 1}`).join(', ');
  const updates = ONBOARDING_COLUMNS.filter(c => c !== 'applywizz_id').map(c => `${c} = EXCLUDED.${c}`).join(', ');
  const values = ONBOARDING_COLUMNS.map(col => row[col] ?? null);
  await dbClient.query(
    `INSERT INTO public.client_onboarding_details (${cols}, synced_at) VALUES (${placeholders}, now()) ON CONFLICT (applywizz_id) DO UPDATE SET ${updates}, synced_at = now()`,
    values
  );
}

/**
 * Syncs all active clients from ACTIVE_CLIENTS_API_URL + CLIENT_ONBOARDING_API_URL.
 * @param {any} dbClient
 * @param {{
 *   activeClientsUrl: string,
 *   onboardingApiUrl: string,
 *   concurrency?: number,
 *   batchDelayMs?: number,
 *   limit?: number,
 *   dryRun?: boolean,
 *   fetchImpl?: typeof fetch,
 *   sleepImpl?: (ms: number) => Promise<void>
 * }} options
 */
export async function syncActiveClients(dbClient, options) {
  const {
    activeClientsUrl,
    onboardingApiUrl,
    concurrency = 5,
    batchDelayMs = 1000,
    limit,
    dryRun = false,
    fetchImpl = fetch,
    sleepImpl = (/** @type {number} */ ms) => /** @type {Promise<void>} */ (new Promise(resolve => setTimeout(() => resolve(undefined), ms))),
  } = options;
  if (!activeClientsUrl) throw new Error('missing_active_clients_api_url');
  if (!onboardingApiUrl) throw new Error('missing_client_onboarding_api_url');

  const listRes = await fetchImpl(activeClientsUrl);
  if (!listRes.ok) throw new Error(`active_clients_http_${listRes.status}`);
  const listJson = await listRes.json();
  const rawIds = Array.isArray(listJson?.applywizz_ids) ? listJson.applywizz_ids : [];
  const ids = limit && limit > 0 ? rawIds.slice(0, limit) : rawIds;

  let syncedCount = 0;
  let skippedCount = 0;
  /** @type {{ applywizzId: string, error: string }[]} */
  const errors = [];

  for (let i = 0; i < ids.length; i += concurrency) {
    const batch = ids.slice(i, i + concurrency);
    await Promise.all(batch.map(async (/** @type {string} */ id) => {
      const cleanId = String(id || '').trim();
      if (!cleanId) return;
      try {
        const sep = onboardingApiUrl.includes('?') ? '&' : '?';
        const res = await fetchImpl(`${onboardingApiUrl}${sep}lead_id=${encodeURIComponent(cleanId)}`);
        if (!res.ok) {
          errors.push({ applywizzId: cleanId, error: `http_${res.status}` });
          skippedCount++;
          return;
        }
        const payload = await res.json();
        if (!payload?.success || !payload?.data) {
          errors.push({ applywizzId: cleanId, error: 'missing_data' });
          skippedCount++;
          return;
        }
        const row = normalizeOnboardingRecord(payload.data, cleanId);
        if (!dryRun && dbClient) {
          await upsertClientOnboardingRow(dbClient, row);
        }
        syncedCount++;
      } catch (err) {
        errors.push({ applywizzId: cleanId, error: err instanceof Error ? err.message : 'sync_error' });
        skippedCount++;
      }
    }));
    if (batchDelayMs > 0 && i + concurrency < ids.length) {
      await sleepImpl(batchDelayMs);
    }
  }

  return { totalIds: ids.length, syncedCount, skippedCount, errors };
}
