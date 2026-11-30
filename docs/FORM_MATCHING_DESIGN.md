Status: DRAFT

# Scan to live form matching

## Intent

A reviewed scan identifies questions for answer approval. A fresh Oracle form can change generated IDs, DOM order, or candidate-specific branches. Before filling, match each approved answer to exactly one live control using its meaning and surrounding context. A scan key connects stored answers to reviewed questions; it is never an Oracle locator.

## Record format

Each scan has a version. Each section, field, conditional branch, and repeater gets a version-local key. Every field records `context`: section title, nearest visible heading, and parent branch or repeater key where applicable. A repeater records the same context for its Add trigger, its visible label, and its opened field schema. Existing `name`, DOM ID, and locator hints remain observations, not identity. Repeater entries supplied by a candidate are separately keyed instances under a matched repeater.

The scanner records short visible headings and question labels, not surrounding paragraphs, entered values, raw HTML, session state, or client data. Old scan maps without context remain viewable but cannot authorize an automated fill match.

## Match rule

1. Read the live section through the scanner's field reader before filling that section.
2. Match sections, then repeater triggers and conditional parents, then child fields within the matched parent. Compare normalized visible heading, question/control label, control type, and captured choices. Ignore generated IDs and order for identity. Locator hints are used only after semantic matching.
3. Accept only a one-to-one match. A missing, changed, or ambiguous answered target blocks approved value writes. Do not use a score threshold or order to break a tie. The scan-time conditional probe can select Yes/No and Oracle may retain that selection; Task 004 uses visible-field reading before fill and opens an answered branch only after writing its parent choice.
4. Open a uniquely matched repeater, verify its visible subfield schema, then fill its candidate entry. Check the live control again immediately before writing. Never click Submit in a dry run.

The first two Atlantic Health license triggers have the same label and subfield schema. A distinct surrounding heading can separate them. If their live contexts are also identical, no automated matcher can infer which one was intended; require review.

## Delivery boundary

Task 003 delivered a pure map matcher and initial text dry run; Task 004 adds a private frozen scan/answer set and test-only control writers. `schemaVersion` identifies the JSON format; the scan CLI still overwrites one current map per posting while each test answer set freezes its own scan snapshot. Durable production versions and answer mapping storage require a later reviewed database change. The production database, answer resolver, queue, real client data, and live submission remain separate. Complex Oracle controls are still under live validation; the global submission gate remains closed.
