# 0005 — Pluggable question-type registry

**Decision.** Each type in `packages/content/src/question-types.ts` declares:
- an authoring `config` schema, which contains the key
- a `response` schema
- semantic `validate` checks
- `publicConfig`, which strips keys and feedback before delivery
- a deterministic server-side `score` that returns a fraction in [0, 1]

Implemented: single_choice, multiple_response (all-or-nothing or partial; picking everything scores 0), true_false, numeric (French decimal comma, absolute/relative tolerance, unit and significant-figure penalties), short_text (case/accent-insensitive by default), cloze, matching, ordering, hotspot (normalised regions) and essay (rubric, manual grading).

Question groups (shared stimulus) are modelled as `question_groups` and referenced by questions, not as a type. Option ids are stable letters, and shuffling is deterministic per attempt (`seededShuffle`).

**Consequences.** Scoring is never trusted to the client. Adding a type means writing a definition and a web renderer. The client declares which types it can render (`?types=`), so older apps never get stuck on a new type.
