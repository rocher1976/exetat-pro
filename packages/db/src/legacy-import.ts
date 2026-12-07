/**
 * Migrate the legacy MongoDB `questions` collection into the new model as DRAFTS.
 *
 *   mongoexport --db <db> --collection questions --jsonArray --out legacy.json
 *   pnpm --filter @exetat/db import:legacy -- --file legacy.json --author auteur@exetat.dev [--map map.json] [--dry-run]
 *
 * Legacy shape: { question, options[4], correctAnswer, points, category, section, year }.
 * - Every row becomes a DRAFT single_choice question in the global bank; nothing is auto-published.
 * - year present → source OFFICIAL_EXETAT (year, section) ; otherwise IMPORTED.
 * - correctAnswer may be an index (0–3 or "1"–"4"), a letter ("A"–"D"/"E") or the option text.
 * - `$…$` / `\(…\)` spans become math nodes; everything else is plain text (no HTML is kept).
 * - Optional --map maps legacy category/section values to objective codes for curriculum links.
 * - Idempotent: exact duplicates (same content hash) are skipped, so re-running is safe.
 * Writes a per-row JSON report next to the input file.
 */
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import pg from "pg";
import { insertGlobalQuestion, type NewQuestion } from "./question-insert.js";

export interface LegacyRow {
  _id?: unknown;
  question?: unknown;
  options?: unknown;
  correctAnswer?: unknown;
  points?: unknown;
  category?: unknown;
  section?: unknown;
  year?: unknown;
}

type Inline = { type: "text"; text: string } | { type: "math"; latex: string };

/** Split "$x^2$ et du texte" into text + math inline nodes; strips HTML tags (but keeps comparisons like "pH < 7"). */
export function richInline(raw: string): Inline[] {
  const clean = raw.replace(/<\/?[a-zA-Z][a-zA-Z0-9]*(\s[^<>]*)?\/?>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();
  const out: Inline[] = [];
  const re = /\$([^$]+)\$|\\\((.+?)\\\)/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(clean))) {
    if (m.index > last) out.push({ type: "text", text: clean.slice(last, m.index) });
    out.push({ type: "math", latex: (m[1] ?? m[2])!.trim() });
    last = m.index + m[0].length;
  }
  if (last < clean.length) out.push({ type: "text", text: clean.slice(last) });
  return out.filter((n) => n.type === "math" || n.text.length > 0);
}
const docOf = (s: string) => ({ type: "doc", content: [{ type: "paragraph", content: richInline(s) }] });

export function resolveCorrect(correct: unknown, options: string[]): number | null {
  if (typeof correct === "number" && Number.isInteger(correct)) return correct >= 0 && correct < options.length ? correct : null;
  if (typeof correct !== "string") return null;
  const s = correct.trim();
  const norm = (x: string) => x.replace(/\s+/g, " ").trim().toLowerCase();
  const hits = options.map((o, i) => (norm(o) === norm(s) ? i : -1)).filter((i) => i >= 0);
  const byText = hits.length === 1 ? hits[0]! : null;
  let byIndex: number | null = null;
  if (/^[A-Ea-e]$/.test(s)) byIndex = s.toUpperCase().charCodeAt(0) - 65;
  else if (/^[1-5]$/.test(s)) byIndex = Number(s) - 1;              // legacy 1-based strings
  if (byIndex !== null && byIndex >= options.length) byIndex = null;
  // Numeric options make "4" ambiguous (4th option, or the option reading "4"?). Never guess.
  if (byIndex !== null && byText !== null && byIndex !== byText) return null;
  return byIndex ?? byText;
}

export function mapLegacyRow(row: LegacyRow, map: Record<string, string[]> = {}): { ok: true; q: NewQuestion } | { ok: false; error: string } {
  if (typeof row.question !== "string" || !row.question.trim()) return { ok: false, error: "missing question text" };
  if (!Array.isArray(row.options) || row.options.length < 2 || row.options.some((o) => typeof o !== "string" || !o.trim()))
    return { ok: false, error: "options must be ≥2 non-empty strings" };
  const options = row.options as string[];
  const idx = resolveCorrect(row.correctAnswer, options);
  if (idx === null) return { ok: false, error: `cannot resolve correctAnswer ${JSON.stringify(row.correctAnswer)}` };
  const year = Number(row.year);
  const category = typeof row.category === "string" ? row.category.trim() : undefined;
  const section = typeof row.section === "string" ? row.section.trim() : undefined;
  const points = Number(row.points);
  const ids = "ABCDEFGH";
  return {
    ok: true,
    q: {
      type: "single_choice",
      stem: docOf(row.question),
      config: { options: options.map((o, i) => ({ id: ids[i]!, content: docOf(o) })), correct: ids[idx]!, shuffle: false },
      points: Number.isFinite(points) && points > 0 ? points : 1,
      tags: [category, section].filter((x): x is string => !!x).map((x) => x.slice(0, 40)),
      source: Number.isInteger(year) && year >= 1960 && year <= 2100
        ? { kind: "OFFICIAL_EXETAT", year, ...(section ? { trackCode: section.slice(0, 64) } : {}) }
        : { kind: "IMPORTED", from: "legacy-mongodb", ref: row._id ? String((row._id as { $oid?: string }).$oid ?? row._id) : undefined },
      objectiveCodes: [...new Set([...(category ? map[category] ?? [] : []), ...(section ? map[section] ?? [] : [])])],
    },
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    file: { type: "string" }, author: { type: "string" }, map: { type: "string" }, "dry-run": { type: "boolean", default: false },
  } });
  if (!values.file || !values.author) throw new Error("usage: --file legacy.json --author <email> [--map map.json] [--dry-run]");
  const text = await readFile(values.file, "utf8");
  // Accept both --jsonArray output and JSON-lines.
  const rows: LegacyRow[] = text.trim().startsWith("[") ? JSON.parse(text) : text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  const map = values.map ? JSON.parse(await readFile(values.map, "utf8")) as Record<string, string[]> : {};

  const c = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
  await c.connect();
  const author = (await c.query("SELECT id FROM users WHERE email = $1", [values.author])).rows[0]?.id;
  if (!author) throw new Error(`author ${values.author} not found`);
  const report: { row: number; status: string; questionId?: string; error?: string }[] = [];
  await c.query("BEGIN");
  try {
    for (const [i, row] of rows.entries()) {
      const mapped = mapLegacyRow(row, map);
      if (!mapped.ok) { report.push({ row: i, status: "invalid", error: mapped.error }); continue; }
      await c.query("SAVEPOINT r");
      try {
        const r = await insertGlobalQuestion(c, mapped.q, { authorId: author });
        report.push(r.status === "invalid" ? { row: i, status: "invalid", error: r.errors.join("; ") } : { row: i, status: r.status, questionId: r.questionId });
        await c.query("RELEASE SAVEPOINT r");
      } catch (e) {
        await c.query("ROLLBACK TO SAVEPOINT r");
        report.push({ row: i, status: "error", error: (e as Error).message });
      }
    }
    await c.query(values["dry-run"] ? "ROLLBACK" : "COMMIT");
  } catch (e) { await c.query("ROLLBACK"); throw e; } finally { await c.end(); }

  const count = (s: string) => report.filter((r) => r.status === s).length;
  const out = `${values.file}.report.json`;
  await writeFile(out, JSON.stringify(report, null, 2));
  console.log(`${values["dry-run"] ? "[dry run] " : ""}rows: ${rows.length} · created: ${count("created")} · duplicates: ${count("duplicate")} · invalid: ${count("invalid") + count("error")}\nreport → ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
