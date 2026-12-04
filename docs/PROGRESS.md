# Progress

## Milestone 1: foundation and first vertical slice ✅
- [x] Monorepo, ADRs 0001–0009, one-command setup
- [x] Schema: orgs, users, memberships, platform roles, curriculum tree + track coefficients + blueprints, assets, versioned questions, groups, objectives links, resources, classes, attempts/responses, audit log
- [x] **RLS tenant isolation**, with tests proving cross-tenant reads/writes fail and that forged org context is useless
- [x] DB-enforced lifecycle: immutable versions, valid transitions, no self-approval
- [x] Rich content AST + SVG renderer for graphs and geometry (browser and server)
- [x] Question-type registry: 10 types with server-side scoring
- [x] Auth: email/password, class code + username + PIN, sessions, RBAC, per-account login throttling, CSRF origin check
- [x] Curriculum JSON import/export (idempotent, round-trip tested)
- [x] Question authoring API: create (+ duplicate detection), edit → new version, submit, review, retire
- [x] Practice: next item (spaced review of missed items first), server scoring, explanation, per-option feedback, "Revoir cette notion"
- [x] Classes: create, bulk-add students (one-time PINs), reset credentials (revokes sessions)
- [x] French-first PWA practice flow; server-rendered math; offline answer outbox
- [x] `[SAMPLE]` seed: 2 tracks, 3 subjects, 9 questions, 4 resources
- [x] Legacy MongoDB → drafts migration script (idempotent, per-row report, refuses ambiguous keys)

## Demo milestone: generated data ✅
- [x] Fictional curriculum: 6 subjects, 48 objectives, 2 tracks, mock-exam blueprints
- [x] 240 science questions from code templates (answers computed, tested)
- [x] 120 agent-written questions (biology, French, history), blind-checked by a second agent
- [x] 48 lesson notes
- [x] 3 schools, 9 classes, ~300 simulated students, one simulated term with 2 mock exams and offline syncing
- [x] 6 simulated scanned papers with an answer-key manifest
- [x] Teacher class report (API + screen) and a demo-data banner
- [ ] Paper pipeline screens (capture, transcription, blind key check) using the simulated papers

## Milestone 2: assessment
- [ ] Teacher assignments (manual / rule-based selection, windows, attempts, reveal policy)
- [ ] Mock Examen d'État from blueprints (timed, end-only feedback, official-style scoring)
- [ ] Essay grading with rubrics
- [ ] Web UIs for cloze, matching, ordering, hotspot

## Milestone 3: content operations
- [ ] Authoring UI (TipTap mapped to the AST, MathLive, live mobile/desktop preview)
- [ ] Asset pipeline (S3/MinIO, signed URLs, WebP/AVIF variants, EXIF strip, SVG sanitising)
- [ ] Bulk import jobs (CSV/XLSX + ZIP, .docx, JSON) with validation report and **batch rollback**
- [ ] OCR/AI extraction behind an interface (drafts only)
- [ ] Review queue UI, problem-report triage, item analysis (p-value, discrimination, distractors)

## Milestone 4: schools at scale
- [ ] CSV/XLSX class and student onboarding UI, printable sign-in cards
- [ ] Analytics: mastery per student/class/subject/objective
- [ ] Offline practice packs and secure test packs (no keys)
- [ ] Printable PDF exams + answer keys
- [ ] Licences/seats, mobile money and invoicing (**needs your provider decisions**)
- [ ] Adaptive practice (Elo per objective, then BKT), streaks and badges (no public rankings by default)
- [ ] Parent read-only view; data-protection features for minors (export, deletion, retention)
