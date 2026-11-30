Status: DRAFT

# Oracle Recruiting Cloud Form Specification & Component Catalogue

This document defines the empirical structure, component taxonomy, section grouping, and edge cases discovered during live in-browser DOM exploration across 8 diverse Oracle Recruiting Cloud (HCM) enterprise portals.

## BNY and Shelby audit addendum — 2026-11-24

BNY's four-page wizard and Shelby County's one-page form exposed three missing patterns: a disability `div.input-row--radiogroup[role="radiogroup"]` with three options, a standalone marketing checkbox whose native input has no name or ID, and an initial `siteLink-1` URL beside `button.candidate-links__add-link`. The last control adds numbered URL inputs inline; it has no career-form Save/Cancel editor. Zero-size checkbox and radio inputs use visible labels for activation, with native checked state as verification. New live scans captured the BNY link group and marketing checkbox and the Shelby link group, marketing checkbox, and three disability options; the first Shelby rescan exposed a prompt-as-option error, corrected in a later rescan. The viewer and dry-run filler have synthetic fixtures but no new live fill proof. A prior BNY draft retains an incomplete license validation item.

---

## 1. Topologies: Single-Page Application (SPA) vs. Multi-Page Wizard

Oracle Recruiting Cloud forms present candidates with one of two distinct topologies depending on employer configuration:

### A. Single-Page Application (SPA)
* **Observed Tenants:** Subaru of America (`hcal.fa.us2`), Carrier (`iazuqy.fa.ocs`), Enterprise SaaS evmr (`fa-evmr-saasfaprod1`), DP World (`ehpv.fa.em2`), Howmet Aerospace (`fa-exty-saasfaprod1`), and Vertiv (`egup.fa.us2`).
* **Structure:** The entire application form is hosted continuously on `/apply/section/1`.
* **Flow:** All sections—Profile Import, Personal Info, Address, Screening Questions, Experience/Education, Attachments, EEO Disclosures, and the terminal `Submit` button—are rendered on a single scrolling page.
* **Navigation Controls:** A single terminal `Submit` button (and `Cancel`) at the bottom of the page. No intermediate `Next` button exists.

### B. Multi-Page Wizard
* **Observed Tenant:** American Express (`egug.fa.us2.oraclecloud.com/.../26013784`).
* **Structure:** The application is divided into progressive logical sections with distinct URL routes:
  1. `/apply/section/1` — **Personal Info:** Profile import dropzone, supporting documents, legal name, contact details, home address. Controls: `Next`.
  2. `/apply/section/2` — **Education and Experience:** Dynamic repeaters (`Add Education`, `Add Experience`, `Add Skill`). Controls: `Back`, `Next`.
  3. `/apply/section/3` — **Job Application Questions:** Custom employer screening questions (age requirements, past employment, visa sponsorship). Controls: `Back`, `Next`.
  4. `/apply/section/4` — **More About You:** OFCCP demographics, veteran status, international gender/race disclosures, terms acknowledgment, legal signature (`fullName`), and the terminal `Submit` button. Controls: `Back`, `Submit`.
* **DOM Pre-Hydration:** All 91 fields across all 4 sections exist in the DOM from the initial load. Active sections are managed via client-side routing, step classes, and CSS visibility (`display: none` or opacity toggles).
* **Deferred Validation:** Advancing between sections via `Next` **does not block** on empty required fields. Oracle defers required field validation until the candidate triggers the terminal `Submit` button.

---

## 2. Container Hierarchy & Section Grouping

Oracle Recruiting Cloud organizes pages using semantic containers:

```
<main aria-label="Job application form">
  │
  ├── <div class="apply-flow-section" title="Import your profile">
  │     ├── <input type="file" aria-label="Import your profile from resume">
  │     └── Social profile import buttons (LinkedIn, Indeed)
  │
  ├── <div class="apply-flow-section" title="Personal Info">
  │     ├── Legal Names: First, Middle, Last, Preferred Name
  │     ├── Title Selector: <ul role="radiogroup"> [Doctor, Miss, Mr., Mrs., Ms.]
  │     └── Contact: Phone Country Code, Phone Number, Email Address
  │
  ├── <fieldset class="address-form__group" title="Address">
  │     └── Country selector, Address Lines 1 & 2, City, State/Province, Postal Code
  │
  ├── <div class="apply-flow-section" title="Job Application Questions">
  │     └── Custom employer screening questions (Work authorization, relocation, etc.)
  │
  ├── <div class="apply-flow-section" title="Experience" | "Education">
  │     └── Dynamic repeatable sub-form triggers:
  │           [Add Experience], [Add Education], [Add Language], [Add Skill]
  │
  ├── <div class="apply-flow-section" title="More About You" | "Demographics">
  │     ├── File Uploads: Resume (<input type="file" id="attachment-upload-*">)
  │     ├── Cover Letter & Portfolio URLs
  │     └── Regulatory Disclosures: US Veteran Status, Disability, Race/Ethnicity
  │
  └── <div class="apply-flow-controls">
        ├── Signature: <input name="fullName" aria-label="Full Name">
        ├── <button type="button">Next</button> (present on multi-page wizard sections 1..N-1)
        └── <button type="button">Submit</button> (CRITICAL: NEVER CLICK - GLOBAL SUBMISSION GATE)
```

---

## 3. Component Taxonomy & Field Types

Oracle uses Oracle JET (JavaScript Extension Toolkit) custom web components (`oj-*`) along with customized native HTML elements:

| Component Type | DOM Signature | Visual Presentation | Extraction Strategy |
| :--- | :--- | :--- | :--- |
| **Single-line Text** | `<input type="text">` or `<input type="input">` | Standard text box | Extract `name`, `id`, associated `<label>`, and `placeholder`. |
| **Textarea** | `<textarea>` or `<oj-text-area>` | Multi-line expandable text area | Extract `name`, `id`, and preceding `<label>`. |
| **Single-Choice Radio** | `<ul role="radiogroup" class="apply-flow-input-radio-list">` with `<input type="radio">` | Horizontal pill buttons or vertical radio choices | Read enclosing group label, iterate over `<li>` or `<label>` options, extract values. |
| **Multi-Choice Checkbox** | `<input type="checkbox">` | Checkbox buttons / list items | Read label text; note that native `<input>` has `opacity: 0` (click label or `.apply-flow-input-checkbox__button`). |
| **Select Dropdown** | `<oj-select-single>` or `<oj-combobox-one>` | Custom dropdown menu | Read data bindings or inspect child `<oj-option>` elements directly. |
| **File Dropzone** | `<input type="file">` / `id="attachment-upload-*"` | Drag-and-drop file upload zone | Extract accepted file types (`.pdf,.doc,.docx`) and title. |
| **Composite Builder** | `button:has-text("Add Experience")`, `Add Education` | Modal/expandable repeater triggers | Catalog as `composite_builder` with supported sub-entity types. |

---

## 4. Field Identifiers & Data Bindings

1. **Standard Profile Keys:**
   * Names: `firstName`, `lastName`, `middleName`, `preferredName`
   * Contact: `email`, `phoneNumber`, `countryPhoneCode`
   * Address: `addressLine1`, `addressLine2`, `city`, `postalCode`, `country`
   * Signature: `fullName`
2. **Custom Screening Questions:**
   * Tagged with internal Oracle numeric string IDs (e.g. `name="300000095746294"`).
   * The human-readable prompt is contained in the associated `<label>` or `<legend>`.
3. **Regulatory & Descriptive Flexfields (DFF):**
   * Standard OFCCP Disclosures:
     * `US-STANDARD-ORA_VETERAN_STATUS-STANDARD`
     * `US-STANDARD-ORA_GENDER-STANDARD`
     * `US-STANDARD-ORA_DISABILITY_STATUS-STANDARD-12`
   * Employer Custom DFFs:
     * `US-DFF-axpOrcEthnicityUs-ATTRIBUTE11`
     * `US-DFF-axpOrcGenderIntl-ATTRIBUTE9`
4. **Mandatory Field Detection:**
   * A field is required if:
     - The associated `<label>` contains a trailing asterisk `*` (e.g., `Country *`).
     - The input carries the HTML attribute `required` or `aria-required="true"`.

---

## 5. Dynamic Branching & Conditional Question Trees (Empirical Findings)

Live interactive probing across 20 screening radio groups on American Express (`egug-26013784`) and Carrier (`iazuqy-11433`) uncovered active client-side DOM branching in Oracle HCM:

| Trigger Question | Trigger Option | Revealed Conditional Sub-Fields | Revealed Input Types |
| :--- | :---: | :--- | :--- |
| **Immediate Family Competitor Relationships** (*"Do you or your spouse or life partner have an Immediate Family Member or a Close Personal Relationship with anyone who works at obvious competitors...?"*) | **"Yes"** | **8 fields dynamically inserted:**<br>1. Competitor company name<br>2. Nature of services provided<br>3. Relationship nature<br>4. Role / work description | Single-line Text & Textarea |
| **Prior Employment Offers** (*"Have you ever been offered a position at American Express...?"*) | **"Yes"** | **2 fields dynamically inserted:**<br>1. Date, location, and position title offered | Textarea |
| **Outside Employment / Secondary Work** (*"Do you currently perform any additional paid or unpaid work...?"*) | **"Yes"** | **4 fields dynamically inserted:**<br>1. Detailed description of outside work, company, clients<br>2. Scheduled weekly hours / time commitment | Single-line Text & Textarea |
| **Auditor Independence (PwC Relationships)** (*"Do you have a relationship with PricewaterhouseCoopers...?"*) | **"Yes"** | **2 fields dynamically inserted:**<br>1. Title, department, government office, state/country, active/retired status | Textarea |
| **Auditor Family Independence** (*"Do you have a close family member who is, or in the past three years was, a partner/employee with PricewaterhouseCoopers...?"*) | **"Yes"** | **9 fields dynamically inserted:**<br>1. Audit partner evaluation participation (Radio)<br>2. Audit quality control oversight (Radio)<br>3. Audit direct management responsibility (Radio)<br>4. Non-audit services provision (Radio)<br>5. Audit team membership (Radio)<br>6. PwC position and office location (Text)<br>7. Family relationship nature (Text) | Radio sets, Text, Textarea |
| **Restrictive Covenants** (*"Are you currently subject to any restrictive covenants (non-compete/non-solicit)...?"*) | **"Yes"** | **2 fields dynamically inserted:**<br>1. Detailed description, time frame, and geographic scope | Textarea |

### Technical Mechanism:
* When an applicant clicks a radio button, Oracle JET executes client-side knockout/JET bindings.
* New `.input-row` elements are inserted immediately below the triggering question container.
* Selecting **"No"** reverts and removes the conditional elements from the DOM.

---

## 6. Dynamic Repeatables & Sub-Form Architectures

Probing repeatables (`Add Experience`, `Add Education`, `Add Skill`, `Add License`, `Add Language`) revealed two primary sub-form architectures deployed across Oracle HCM instances:

### 6.1 Oracle Digital Assistant (ODA) Conversational Interface
Observed on Carrier (`iazuqy`) and American Express (`egug`):
* **Trigger:** `<button type="button">Add Experience</button>` (or `Add Education`, `Add Skill`).
* **Modal Dialog:** `<oj-dialog role="dialog">` containing `<textarea name="oda-work-summary-text-area|input">`.
* **Controls:** `["Discard", "Add Summary"]`. Candidates supply freeform text parsed server-side.

### 6.2 Structured Knockout + React Timeline & Profile-Item Forms
Observed and empirically extracted on standard enterprise career portals (e.g. Vertiv `egup-20285788`, Subaru, SaaS evmr):
* **Work & Education History (`timeline-form-builder`):**
  - **Wrapper:** `<div class="standard-apply-flow-timeline-form">` containing `<timeline-form-builder class="timeline-form-dialog__content">`.
  - **Empirical Live Extraction (17 fields detected on `egup-20285788`):**
    1. Text inputs: `employerName` (Required), `jobTitle`, `businessType`, `startingPosition`, `supervisorName`, `supervisorTitle`, `supervisorEmail`, `supervisorPhone`, `otherJobFunction`.
    2. Datepicker rows (`.datepicker-row`): `startDate` (Month/Year), `endDate` (Month/Year).
    3. Select/combobox inputs: `jobFamilyId`, `jobFunction`.
    4. Textareas: `achievements`.
    5. Pill Radios (`cx-select-pills`): `contactSupervisorFlag` ("OK to Contact Supervisor", Yes/No), `currentJobFlag` (Current Job checkbox).
  - **Controls:** Cancel button `button.cancel-btn:visible` ("Cancel") and save button `button.save-btn[data-qa="addTimelineItemDialogButton"]` ("Add Experience").
* **Education History (26 fields detected on `egup-20285788`):**
  - **Fields:**
    1. Dates: `startDate`, `endDate`, `dateAcquired`, `projectedCompletionDate`.
    2. Pill Radios: `trmnlDegDiscpFlag` ("Terminal Degree for Discipline"), `status`, `tuitionMethod`, `graduatedFlag`.
    3. Select/combobox: `contentItemId` ("Degree", Required), `educationalEstablishment` ("School"), `countryCode`.
    4. Text inputs: `major`, `averageGrade`, `yearAcquired`, `gpa`, `educator`, `minor`, `fee`, `completedAmount`, `totalAmount`.
  - **Controls:** Cancel button `button.cancel-btn:visible` and save button `button.save-btn` ("Add Education").
* **Licenses & Certificates (`profile-item-content`):**
  - **Wrapper:** `<div class="profile-item-content">` containing `<form-builder params="form: activeForm">`.
  - **Fields:**
    1. `contentItemId`: License or Certificate name (`cx-select` combobox, required).
    2. `countryCode`: Country (`cx-select`).
    3. `issuedBy` & `certificationNumber`: Text inputs (`input.input-row__control`).
    4. `issueDate` & `expirationDate`: Composite datepicker rows (Month, Day, Year).
    5. `renewalInprogressFlag` & `renewalRequiredFlag`: Radio pill buttons ("No" / "Yes").
    6. `status` & `verifiedFlag`: Radio pill buttons (Active/Inactive, No/Yes).
  - **Controls:** Cancel button `button.cancel-btn:visible` and save button `button.save-btn[data-qa="profileItemInlineSaveButton"]` ("Add License").
* **Mandatory Indicators & Validation:** Required fields carry `span.input-row__label--required-star` and `.input-row__label--required`. Invalid submissions display inline validation alerts: `p.input-row__validation[role="alert"]`.

---

## 7. Multi-Page Wizard Scoping & Traversal Invariants

* **DOM Pre-Hydration Scoping:** In multi-page wizards, all 4 sections exist in the DOM from page 1. Future sections are hidden via CSS (`display: none` or opacity).
* **Visibility Scoping Invariant:** Any interactive crawler or field scanner **must strictly query visible elements** (`:visible` or `element.isVisible()`). Querying global selectors will accidentally target hidden future sections, leading to click timeouts.
* **Terminal Submit Isolation:** The terminal `Submit` button exists in the DOM on Section 4, but is hidden on Sections 1, 2, and 3. Advancing requires clicking the visible `Next` button on Sections 1, 2, and 3.

---

## 8. Live Edge Cases & Handling Rules

| Edge Case | Observed Symptom | Root Cause | Engineering Solution |
| :--- | :--- | :--- | :--- |
| **Dynamic Conditional Questions** | New required questions appear after radio selection | Oracle JET dynamically injects sub-questions on selecting "Yes" | Scanner must catalogue conditional branches by simulating option selection or reading condition bindings. |
| **Hidden Section Element Intercepts** | `click: Timeout 30000ms exceeded ... element is not visible` | Multi-page wizards hold all sections in DOM simultaneously | Strictly scope Playwright locators to visible elements (`:visible` or `element.isVisible()`). |
| **Oracle Digital Assistant Repeatables** | `Add Experience` opens single `oda-work-summary-text-area` | Oracle HCM uses AI-assisted ODA work summary dialogs | Scanner maps repeatable sections to composite text summaries with `Discard` / `Add Summary` controls. |
| **Tenant Email Domain Whitelisting** | Toast error: *"Something went wrong. Try again later."* on `eozs.fa.us6` | Tenant explicitly restricts personal or non-corporate email domains | Detect toast `/Something went wrong\|Try again later/i` and raise `oracle_service_error` instead of hanging. |
| **Visually Hidden Checkboxes** | `locator('input[type="checkbox"]:visible')` matches 0 elements | Oracle JET styles checkboxes with `opacity: 0` and custom overlays | Use accessible role locator `page.getByRole('checkbox').first().check({ force: true })` with fallback to label click. |
| **Segmented OTP Inputs** | `fillOtp` fails with `unknown_otp_layout` | 6-digit OTP fields lack standard HTML `maxlength="1"` attribute | Match inputs using `page.getByRole('textbox', { name: /digit [1-6] of six/i })` or count visible textboxes (6 = segmented). |
| **Async Action Pacing** | Red validation banners appear on rapid clicking | Oracle JET background event loops drop fast DOM clicks | Enforce 400–600 ms pacing gaps between interactions. |
| **Deferred Section Validation** | Clicking `Next` in multi-page wizard advances without required inputs | Oracle defers all validation until terminal `Submit` | Traversal engine can inspect all sections safely without injecting synthetic answers. |
| **Global Submission Invariant** | Scanner could accidentally submit application | Terminal `Submit` button looks like standard button | Identify `Submit` by text and role, record as terminal boundary, and **never click**. |
