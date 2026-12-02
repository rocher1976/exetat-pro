# 0006 — Immutable question versions and review workflow

**Decision.** `questions` holds identity. `question_versions` holds content and goes DRAFT → IN_REVIEW → PUBLISHED → (SUPERSEDED | RETIRED). Editing a published question creates version n+1 as a DRAFT. Approving it supersedes the old version. Responses reference the exact `question_version_id`.

Invariants are enforced in the database:
- a trigger blocks content changes outside DRAFT and any invalid transition
- a CHECK prevents self-approval
- a partial unique index allows only one PUBLISHED version per question

Objective links are per version. Rejection needs a comment. Every action is written to `audit_log` (append-only for the app role).

**Consequences.** Item statistics stay valid per version, and history is never rewritten.
