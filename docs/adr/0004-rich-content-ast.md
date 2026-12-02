# 0004 — Rich content as a JSON AST

**Decision.** Stems, options, explanations and resources are stored as a typed JSON document (`packages/content/src/ast.ts`, validated with zod). The node types are paragraph, heading, list, table, codeBlock, mathBlock, image (alt text required), drawing (sanitised SVG asset + editable source), graph and geometry (declarative specs), and audio. Inline nodes are text with marks, math (LaTeX), chem (mhchem), quantity, cloze blank and hardBreak.

- **No raw HTML is ever stored or rendered.** Unknown node types are rejected on write.
- Graph and geometry are data, not screenshots. A dependency-free renderer (`svg.ts`) produces identical SVG in the browser and on the server, for offline packs and print. Graph expressions go through a small parser with a whitelist, never `eval`.
- The schema is ProseMirror-compatible in spirit, so a TipTap editor can map onto it (milestone 3).

**Consequences.** New node types need a schema entry and a renderer, but no migration. `toPlainText` feeds search and dedup. `assetRefs` feeds usage tracking and offline packs.
