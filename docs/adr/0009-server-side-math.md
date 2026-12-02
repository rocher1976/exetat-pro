# 0009 — Server-side math rendering

**Context.** Bundling KaTeX and mhchem tripled the student bundle (182 KB gzipped vs 79 KB).

**Decision.** When the API delivers content, it runs `prerender()` (`packages/content/src/math.ts`). Every math, chem, quantity and mathBlock node gets an `html` field rendered by KaTeX with `trust: false`. The LaTeX source is kept alongside. The client ships only KaTeX CSS and fonts. Results are memoised.

**Consequences.** Each question payload is slightly larger (it compresses well). Offline packs will embed the pre-rendered HTML. The authoring preview will lazy-load KaTeX for live editing.
