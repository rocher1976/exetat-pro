# 0003 — Curriculum model

**Decision.** A versioned tree in one table, `curriculum_nodes`, with `kind` ∈ framework, level, track, subject, unit, topic, objective. Each node has a stable `code`, unique within its framework, plus an i18n `title`, a `position` and `effective_from`/`effective_to`.

Subjects hang off the framework, not off a track, because the DRC options share subjects. `track_subjects` holds the per-track (and optionally per-level) **coefficient** and weekly hours. Units, topics and objectives carry `level_id`. Tracks can nest (Scientifique › Biologie-Chimie). Exam blueprints are a separate table keyed by track and year.

**Import format.** JSON `exetat.curriculum/v1` (see `docs/curriculum-format.md`). It's idempotent because it upserts by code, and it round-trips through export. CSV will be a flat alternative that converts to the same structure.

**Alternatives.** Strict Level → Track → Subject nesting, as written in the brief. It would duplicate subject subtrees for every track.

**Consequences.** Questions and resources link to objectives many-to-many. Retiring an objective uses `effective_to`, never a delete, so historical attempts stay interpretable.
