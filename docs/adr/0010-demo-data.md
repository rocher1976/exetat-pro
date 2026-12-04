# 0010 — Demo built entirely from generated data

**Context.** The real question bank is still on paper, and the official curriculum hasn't been supplied yet. The owner wants a complete demo now, built only from data that agents and code can generate (brief v2, "Demo with generated data").

**Decision.**
- **Curriculum.** One fictional framework, `RDC-DEMO`: 2 levels, 2 tracks, 6 subjects and 48 objectives, in the existing import format (`packages/db/demo/curriculum.json`). Every title is marked `[DÉMO]`.
- **Maths, physics and chemistry.** These come from 24 parametrised templates (`src/demo/templates.ts`). Code picks the values, computes the answer, and builds each distractor from a named typical mistake, so keys are correct by construction. The templates are seeded and deterministic, and unit tests check that every generated item is valid and that its own key scores 1.
- **Biology, French and history.** Writer agents produced these (`demo/authored/<SUBJ>.json`). A *different* agent then answered a blind copy, with no keys, explanations or feedback, held outside the repo. Items load only if both agree (`demo/authored/reports`). Result: 120 of 120 agreed. One item was also hand-fixed after the checker flagged a debatable distractor (FRAN-029).
- **Students.** About 300 simulated students across 3 schools and 9 classes, over one simulated term (7 Sep – 4 Dec 2026) with two mock exams (`src/demo/simulate.ts`).
  - Answers come from a 3-parameter logistic model (ability per objective vs. item difficulty, discrimination and guessing). Ability grows slightly with practice.
  - Wrong answers favour distractors that carry feedback (typical mistakes), and some numeric answers omit their unit.
  - Practice picks missed items first, as the app does.
  - Schools differ in level, engagement and offline use. Offline answers get a later `received_at` (migration 0003).
- **Papers.** Six simulated printed papers, rendered as photocopied/photographed JPEGs (`demo/papers`), with a manifest of their keys.
- **Labelling.** All of it is labelled `[DÉMO]` in the data, and the web app shows a banner whenever the active framework is sample data.

**Alternatives.** Hand-writing seed data (too small to make dashboards meaningful). Generating science items with an LLM (keys not guaranteed). Random answers (dashboards would show no patterns).

**Consequences.** `pnpm db:demo` rebuilds the whole demo in about 15 s, deterministically. The blind check catches slips but not misconceptions both agents share, so the authored content is believable rather than validated. Real content replaces it through the same imports.
