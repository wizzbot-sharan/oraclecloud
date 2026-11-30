// Status: DRAFT
/* global fetch */
import { setTimeout as delay } from 'node:timers/promises';

const DEFAULT_MODEL = process.env.ANTHROPIC_RESUME_MODEL || process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-20241022';

/**
 * Extracts raw text from a PDF Buffer or Uint8Array using pdf-parse.
 * @param {Buffer|Uint8Array} buffer
 * @returns {Promise<string>}
 */
export async function extractTextFromPdf(buffer) {
  if (!buffer || buffer.length === 0) return '';
  try {
    const { PDFParse } = await import('pdf-parse');
    const parser = new PDFParse(new Uint8Array(buffer));
    const res = await parser.getText();
    return (res.text || '').trim();
  } catch (err) {
    console.warn(`[ResumeParser] pdf-parse error: ${err instanceof Error ? err.message : err}`);
    return '';
  }
}

/**
 * Robustly parses Claude JSON response (handles fences, preambles, and truncated JSON).
 * @param {string} rawText
 * @returns {Record<string, any>|null}
 */
export function parseClaudeJson(rawText) {
  if (!rawText || typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();

  try {
    return JSON.parse(cleaned);
  } catch { /* try brace extraction */ }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    } catch { /* try truncation salvage */ }
  }

  if (firstBrace !== -1) {
    let candidate = cleaned.slice(firstBrace).replace(/,\s*"[^"]*"?\s*:?\s*[^,}\]]*$/, '');
    let openBraces = 0;
    let openBrackets = 0;
    let inString = false;
    let escape = false;

    for (let i = 0; i < candidate.length; i++) {
      const ch = candidate[i];
      if (escape) { escape = false; continue; }
      if (ch === '\\') { escape = true; continue; }
      if (ch === '"') { inString = !inString; continue; }
      if (!inString) {
        if (ch === '{') openBraces++;
        else if (ch === '}') openBraces--;
        else if (ch === '[') openBrackets++;
        else if (ch === ']') openBrackets--;
      }
    }

    if (inString) candidate += '"';
    while (openBrackets > 0) { candidate += ']'; openBrackets--; }
    while (openBraces > 0) { candidate += '}'; openBraces--; }

    try {
      return JSON.parse(candidate);
    } catch { /* unrecoverable */ }
  }

  return null;
}

/**
 * Calls Anthropic Messages API with exponential backoff for 429/529/5xx.
 * @param {{
 *   apiKey: string,
 *   model: string,
 *   messages: Array<{ role: string, content: string }>,
 *   maxRetries?: number,
 *   fetchImpl?: typeof fetch
 * }} params
 */
async function callAnthropicWithRetry({ apiKey, model, messages, maxRetries = 4, fetchImpl = fetch }) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        model,
        max_tokens: 16384,
        thinking: { type: 'disabled' },
        messages
      })
    });

    if (response.ok) return response;

    if ((response.status === 429 || response.status === 529 || response.status >= 500) && attempt < maxRetries) {
      const rawHeader = response.headers?.get?.('retry-after');
      const retryAfterSec = rawHeader ? Number(rawHeader) || 0 : 0;
      const backoffMs = retryAfterSec > 0 ? retryAfterSec * 1000 : Math.pow(2, attempt) * 2000;
      console.warn(`[ResumeParser] Received HTTP ${response.status}. Retrying in ${backoffMs}ms (attempt ${attempt + 1}/${maxRetries})...`);
      await delay(backoffMs);
      continue;
    }

    const errText = await response.text().catch(() => '');
    throw new Error(`Anthropic API error ${response.status} ${response.statusText}: ${errText}`);
  }
  throw new Error('Anthropic API retry exhausted');
}

/**
 * Builds the structured parsing prompt for Claude.
 * @param {string} rawResumeText
 * @param {{ full_name?: string }} [clientHint]
 * @returns {string}
 */
export function buildParserPrompt(rawResumeText, clientHint = {}) {
  const hintStr = clientHint?.full_name ? `Known candidate name: "${clientHint.full_name}"` : '';

  return `You are an expert ATS (Applicant Tracking System) resume extraction engine.
Analyze the following resume text and convert it into a complete, pristine, structured JSON record matching the exact standardized schema below.

Candidate Context Hint: ${hintStr}

Resume Text:
"""
${rawResumeText}
"""

Instructions:
1. Extract candidate personal information accurately:
   - full_name, first_name, last_name
   - email, phone
   - city, state, country
   - current_title (e.g. "Java Full Stack Developer", "Financial Analyst", "Data Engineer")
   - years_of_experience (numeric float representing total years of professional experience, e.g. 4.0, 5.5)
   - highest_education_level (e.g. "Master's Degree", "Bachelor's Degree", "Doctorate")
   - linkedin_url, portfolio_url
   - professional_summary (the introductory summary paragraph)
2. Extract Technical Skills into 9 standard categories:
   - programming_languages: string[]
   - backend_development: string[]
   - frontend_development: string[]
   - databases: string[]
   - cloud_and_deployment: string[]
   - build_and_ci_cd_tools: string[]
   - testing_and_api_tools: string[]
   - ai_integration: string[]
   - monitoring_and_collaboration: string[]
   If the resume lists other technical skill categories, place them in additional keys under technical_skills.
   Also provide a deduplicated, flattened array of all individual skills in "skills": string[].
3. Extract domain_expertise: string[] (e.g. ["Healthcare", "Retail", "Banking", "FinTech", "E-Commerce"]).
4. Extract work_experience: Array of objects ordered from most recent to oldest:
   - employer: company / organization name
   - title: job title
   - start_date: month/year (e.g. "Jul 2025" or "07/2025")
   - end_date: month/year or "Present"
   - current: boolean (true if currently working there)
   - location: city, state or country
   - description: brief summary or first bullet
   - highlights: string[] (the top 4-6 most impactful bullet points from this experience)
5. Extract education: Array of objects:
   - institution: university or college name
   - degree: full degree title (e.g. "Master of Science in Computer Science")
   - major: field of study (e.g. "Computer Science")
   - start_date: month/year or year
   - end_date: month/year or year
   - graduation_year: 4-digit string
   - location: city, state, country
   - gpa: string or null
6. Extract projects: Array of objects:
   - name: project title
   - technologies: string[]
   - description: summary string
   - highlights: string[]
7. Extract certifications: Array of objects:
   - name: certification title
   - issuer: organization/platform (e.g. "Coursera", "LinkedIn Learning", "AWS", "Oracle")
   - year: 4-digit string or null

Return STRICTLY a JSON object matching this schema with no markdown explanations:
{
  "full_name": "string",
  "first_name": "string",
  "last_name": "string",
  "email": "string",
  "phone": "string",
  "city": "string",
  "state": "string",
  "country": "string",
  "current_title": "string",
  "years_of_experience": 4.0,
  "highest_education_level": "Master's Degree",
  "linkedin_url": "string",
  "portfolio_url": "string",
  "professional_summary": "string",
  "domain_expertise": ["string"],
  "technical_skills": {
    "programming_languages": ["string"],
    "backend_development": ["string"],
    "frontend_development": ["string"],
    "databases": ["string"],
    "cloud_and_deployment": ["string"],
    "build_and_ci_cd_tools": ["string"],
    "testing_and_api_tools": ["string"],
    "ai_integration": ["string"],
    "monitoring_and_collaboration": ["string"]
  },
  "skills": ["string"],
  "work_experience": [
    {
      "employer": "string",
      "title": "string",
      "start_date": "string",
      "end_date": "string",
      "current": true,
      "location": "string",
      "description": "string",
      "highlights": ["string"]
    }
  ],
  "education": [
    {
      "institution": "string",
      "degree": "string",
      "major": "string",
      "start_date": "string",
      "end_date": "string",
      "graduation_year": "string",
      "location": "string",
      "gpa": "string"
    }
  ],
  "projects": [
    {
      "name": "string",
      "technologies": ["string"],
      "description": "string",
      "highlights": ["string"]
    }
  ],
  "certifications": [
    {
      "name": "string",
      "issuer": "string",
      "year": "string"
    }
  ]
}`;
}

/**
 * Parses a single candidate's resume through Claude.
 * @param {string} rawResumeText
 * @param {{
 *   apiKey: string,
 *   model?: string,
 *   clientHint?: { full_name?: string },
 *   fetchImpl?: typeof fetch
 * }} options
 * @returns {Promise<Record<string, any>>}
 */
export async function parseResumeWithClaude(rawResumeText, options) {
  const { apiKey, model = DEFAULT_MODEL, clientHint = {}, fetchImpl = fetch } = options || {};
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is required to parse resumes');
  if (!rawResumeText || rawResumeText.trim().length < 50) {
    throw new Error('Resume text is empty or too short to parse');
  }

  const prompt = buildParserPrompt(rawResumeText, clientHint);
  const response = await callAnthropicWithRetry({
    apiKey,
    model,
    messages: [{ role: 'user', content: prompt }],
    fetchImpl
  });

  const data = /** @type {any} */ (await response.json());
  const rawContent = Array.isArray(data.content)
    ? data.content.filter((/** @type {any} */ b) => (b.type === 'text' || !b.type) && typeof b.text === 'string').map((/** @type {any} */ b) => b.text).join('\n')
    : (typeof data.content === 'string' ? data.content : '');

  const parsed = parseClaudeJson(rawContent);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Failed to parse valid JSON from Claude response (stop_reason=${data.stop_reason || 'unknown'}). Raw preview: ${rawContent.slice(0, 200)}`);
  }

  return parsed;
}

/**
 * Upserts parsed resume data into public.resume_parsed.
 * @param {{ query: (sql: string, params: any[]) => Promise<any> }} dbClient
 * @param {string} applywizzId
 * @param {Record<string, any>} parsed
 * @param {string} rawText
 */
export async function upsertResumeParsed(dbClient, applywizzId, parsed, rawText) {
  const toNullableText = (/** @type {unknown} */ v) => {
    if (v === null || v === undefined) return null;
    const t = String(v).trim();
    return t || null;
  };
  const toNumeric = (/** @type {unknown} */ v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const now = new Date().toISOString();

  const sql = `
    INSERT INTO public.resume_parsed (
      applywizz_id, full_name, first_name, last_name, email, phone,
      city, state, country, current_title, years_of_experience,
      highest_education_level, linkedin_url, portfolio_url, professional_summary,
      domain_expertise, technical_skills, skills, work_experience,
      education, projects, certifications, raw_resume_text, parsed_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, $10, $11,
      $12, $13, $14, $15,
      $16::jsonb, $17::jsonb, $18::jsonb, $19::jsonb,
      $20::jsonb, $21::jsonb, $22::jsonb, $23, $24::timestamptz, $25::timestamptz
    )
    ON CONFLICT (applywizz_id) DO UPDATE SET
      full_name = EXCLUDED.full_name,
      first_name = EXCLUDED.first_name,
      last_name = EXCLUDED.last_name,
      email = EXCLUDED.email,
      phone = EXCLUDED.phone,
      city = EXCLUDED.city,
      state = EXCLUDED.state,
      country = EXCLUDED.country,
      current_title = EXCLUDED.current_title,
      years_of_experience = EXCLUDED.years_of_experience,
      highest_education_level = EXCLUDED.highest_education_level,
      linkedin_url = EXCLUDED.linkedin_url,
      portfolio_url = EXCLUDED.portfolio_url,
      professional_summary = EXCLUDED.professional_summary,
      domain_expertise = EXCLUDED.domain_expertise,
      technical_skills = EXCLUDED.technical_skills,
      skills = EXCLUDED.skills,
      work_experience = EXCLUDED.work_experience,
      education = EXCLUDED.education,
      projects = EXCLUDED.projects,
      certifications = EXCLUDED.certifications,
      raw_resume_text = EXCLUDED.raw_resume_text,
      parsed_at = EXCLUDED.parsed_at,
      updated_at = EXCLUDED.updated_at
  `;

  const params = [
    applywizzId,
    toNullableText(parsed.full_name),
    toNullableText(parsed.first_name),
    toNullableText(parsed.last_name),
    toNullableText(parsed.email),
    toNullableText(parsed.phone),
    toNullableText(parsed.city),
    toNullableText(parsed.state),
    toNullableText(parsed.country),
    toNullableText(parsed.current_title),
    toNumeric(parsed.years_of_experience),
    toNullableText(parsed.highest_education_level),
    toNullableText(parsed.linkedin_url),
    toNullableText(parsed.portfolio_url),
    toNullableText(parsed.professional_summary),
    JSON.stringify(Array.isArray(parsed.domain_expertise) ? parsed.domain_expertise : []),
    JSON.stringify(parsed.technical_skills && typeof parsed.technical_skills === 'object' ? parsed.technical_skills : {}),
    JSON.stringify(Array.isArray(parsed.skills) ? parsed.skills : []),
    JSON.stringify(Array.isArray(parsed.work_experience) ? parsed.work_experience : []),
    JSON.stringify(Array.isArray(parsed.education) ? parsed.education : []),
    JSON.stringify(Array.isArray(parsed.projects) ? parsed.projects : []),
    JSON.stringify(Array.isArray(parsed.certifications) ? parsed.certifications : []),
    toNullableText(rawText),
    now,
    now
  ];

  await dbClient.query(sql, params);
}
