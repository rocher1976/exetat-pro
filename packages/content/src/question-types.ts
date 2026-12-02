/**
 * Pluggable question-type registry.
 *
 * Each type declares:
 *  - `config`:   authoring schema (includes the answer key — never sent to students before scoring)
 *  - `response`: the shape of a student answer
 *  - `validate`: semantic checks beyond the schema (e.g. MCQ has exactly one valid key)
 *  - `publicConfig`: what a student device may see (answer key and per-option feedback removed)
 *  - `score`:    deterministic, server-side scoring returning a fraction in [0, 1]
 *
 * Adding a type = add a definition here + a renderer in the web app. No DB migration.
 * See docs/adr/0005-question-type-registry.md.
 */
import { z } from "zod";
import { Doc, blankIds } from "./ast.js";
import { normalizeText, normalizeUnit, parseNumber, significantFigures } from "./normalize.js";

export interface ScoreResult {
  /** Fraction of the item's points earned, in [0, 1]. */
  fraction: number;
  correct: boolean;
  /** True when a human must grade (essay) — fraction is 0 until graded. */
  needsManualGrading?: boolean;
  /** Type-specific detail for feedback (which blanks/pairs were right, etc.). */
  detail?: Record<string, unknown>;
}

export interface QuestionTypeDef<C = unknown, R = unknown> {
  id: string;
  label: { fr: string; en: string };
  autoScored: boolean;
  config: z.ZodType<C, z.ZodTypeDef, unknown>;
  response: z.ZodType<R, z.ZodTypeDef, unknown>;
  validate?: (config: C, stem: Doc) => string[];
  publicConfig: (config: C) => unknown;
  score: (config: C, response: R) => ScoreResult;
}

const optionId = z.string().regex(/^[A-Za-z0-9_-]{1,16}$/);
const Option = z.object({ id: optionId, content: Doc, feedback: Doc.optional() });
type Option = z.infer<typeof Option>;

const uniqueIds = (xs: { id: string }[]) => new Set(xs.map((x) => x.id)).size === xs.length;
const publicOptions = (opts: Option[]) => opts.map(({ id, content }) => ({ id, content }));
const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const result = (fraction: number, detail?: Record<string, unknown>): ScoreResult => ({
  fraction: clamp01(fraction), correct: fraction >= 1 - 1e-9, detail,
});

/* 1. Single-choice MCQ (Examen d'État default: 5 options A–E) */
const singleChoice: QuestionTypeDef<
  { options: Option[]; correct: string; shuffle: boolean },
  { choice: string }
> = {
  id: "single_choice",
  label: { fr: "Choix unique (QCM)", en: "Single choice (MCQ)" },
  autoScored: true,
  config: z.object({ options: z.array(Option).min(2).max(8), correct: optionId, shuffle: z.boolean().default(true) }),
  response: z.object({ choice: optionId }),
  validate: (c) => [
    ...(uniqueIds(c.options) ? [] : ["option ids must be unique"]),
    ...(c.options.some((o) => o.id === c.correct) ? [] : ["correct option id does not exist"]),
  ],
  publicConfig: (c) => ({ options: publicOptions(c.options), shuffle: c.shuffle }),
  score: (c, r) => result(r.choice === c.correct ? 1 : 0, { chosen: r.choice }),
};

/* 2. Multiple-response */
const multipleResponse: QuestionTypeDef<
  { options: Option[]; correct: string[]; scoring: "all_or_nothing" | "partial"; shuffle: boolean },
  { choices: string[] }
> = {
  id: "multiple_response",
  label: { fr: "Réponses multiples", en: "Multiple response" },
  autoScored: true,
  config: z.object({
    options: z.array(Option).min(2).max(10),
    correct: z.array(optionId).min(1),
    scoring: z.enum(["all_or_nothing", "partial"]).default("all_or_nothing"),
    shuffle: z.boolean().default(true),
  }),
  response: z.object({ choices: z.array(optionId).max(10) }),
  validate: (c) => {
    const ids = new Set(c.options.map((o) => o.id));
    return [
      ...(uniqueIds(c.options) ? [] : ["option ids must be unique"]),
      ...(c.correct.every((k) => ids.has(k)) ? [] : ["a correct id does not exist"]),
    ];
  },
  publicConfig: (c) => ({ options: publicOptions(c.options), shuffle: c.shuffle }),
  score: (c, r) => {
    const key = new Set(c.correct);
    const chosen = new Set(r.choices);
    const right = [...chosen].filter((x) => key.has(x)).length;
    const wrong = chosen.size - right;
    if (c.scoring === "all_or_nothing") return result(right === key.size && wrong === 0 ? 1 : 0);
    // Partial: each wrong pick cancels a right one, so "select everything" scores 0.
    return result((right - wrong) / key.size, { right, wrong });
  },
};

/* 3. True / False */
const trueFalse: QuestionTypeDef<{ correct: boolean }, { value: boolean }> = {
  id: "true_false",
  label: { fr: "Vrai / Faux", en: "True / False" },
  autoScored: true,
  config: z.object({ correct: z.boolean() }),
  response: z.object({ value: z.boolean() }),
  publicConfig: () => ({}),
  score: (c, r) => result(r.value === c.correct ? 1 : 0),
};

/* 4. Numeric (tolerance, significant figures, units) */
const numeric: QuestionTypeDef<
  {
    answer: number;
    tolerance: { kind: "absolute" | "relative"; value: number };
    unit?: { accepted: string[]; required: boolean; penalty: number };
    sigFigs?: { value: number; penalty: number };
  },
  { value: string; unit?: string }
> = {
  id: "numeric",
  label: { fr: "Réponse numérique", en: "Numeric answer" },
  autoScored: true,
  config: z.object({
    answer: z.number().finite(),
    tolerance: z.object({ kind: z.enum(["absolute", "relative"]), value: z.number().min(0) }).default({ kind: "absolute", value: 0 }),
    unit: z.object({ accepted: z.array(z.string().min(1)).min(1), required: z.boolean().default(true), penalty: z.number().min(0).max(1).default(0.5) }).optional(),
    sigFigs: z.object({ value: z.number().int().min(1).max(10), penalty: z.number().min(0).max(1).default(0.25) }).optional(),
  }),
  response: z.object({ value: z.string().max(50), unit: z.string().max(40).optional() }),
  publicConfig: (c) => ({ unitExpected: !!c.unit?.required }),
  score: (c, r) => {
    const n = parseNumber(r.value);
    if (n === null) return result(0, { reason: "not_a_number" });
    const tol = c.tolerance.kind === "absolute" ? c.tolerance.value : Math.abs(c.answer) * c.tolerance.value;
    if (Math.abs(n - c.answer) > tol + 1e-12) return result(0, { reason: "out_of_tolerance" });
    let f = 1;
    const detail: Record<string, unknown> = {};
    if (c.unit) {
      const ok = r.unit !== undefined && c.unit.accepted.map(normalizeUnit).includes(normalizeUnit(r.unit));
      if (!ok && c.unit.required) { f -= c.unit.penalty; detail.unit = "wrong_or_missing"; }
    }
    if (c.sigFigs && significantFigures(r.value) !== c.sigFigs.value) { f -= c.sigFigs.penalty; detail.sigFigs = "mismatch"; }
    return result(f, detail);
  },
};

/* 5. Short text */
const TextKey = z.object({
  accepted: z.array(z.string().min(1).max(200)).min(1).max(30),
  caseSensitive: z.boolean().default(false),
  accentSensitive: z.boolean().default(false),
});
const matchesText = (k: z.infer<typeof TextKey>, s: string) => {
  const o = { caseSensitive: k.caseSensitive, accentSensitive: k.accentSensitive };
  const v = normalizeText(s, o);
  return v.length > 0 && k.accepted.some((a) => normalizeText(a, o) === v);
};
const shortText: QuestionTypeDef<z.infer<typeof TextKey>, { text: string }> = {
  id: "short_text",
  label: { fr: "Réponse courte", en: "Short text" },
  autoScored: true,
  config: TextKey,
  response: z.object({ text: z.string().max(500) }),
  publicConfig: () => ({}),
  score: (c, r) => result(matchesText(c, r.text) ? 1 : 0),
};

/* 6. Cloze (fill-in-the-blank). Blanks are `blank` inline nodes in the stem. */
const cloze: QuestionTypeDef<
  { blanks: Record<string, z.infer<typeof TextKey> & { choices?: string[] }> },
  { blanks: Record<string, string> }
> = {
  id: "cloze",
  label: { fr: "Texte à trous", en: "Fill in the blanks" },
  autoScored: true,
  config: z.object({ blanks: z.record(TextKey.extend({ choices: z.array(z.string().max(100)).max(10).optional() })) }),
  response: z.object({ blanks: z.record(z.string().max(200)) }),
  validate: (c, stem) => {
    const inStem = blankIds(stem);
    const keys = Object.keys(c.blanks);
    const errs: string[] = [];
    if (inStem.length === 0) errs.push("stem contains no blanks");
    for (const id of inStem) if (!keys.includes(id)) errs.push(`blank "${id}" has no answer key`);
    for (const id of keys) if (!inStem.includes(id)) errs.push(`answer key "${id}" has no blank in stem`);
    return errs;
  },
  publicConfig: (c) => ({ blanks: Object.fromEntries(Object.entries(c.blanks).map(([id, b]) => [id, { choices: b.choices }])) }),
  score: (c, r) => {
    const ids = Object.keys(c.blanks);
    const per = Object.fromEntries(ids.map((id) => [id, matchesText(c.blanks[id]!, r.blanks[id] ?? "")]));
    return result(ids.filter((id) => per[id]).length / ids.length, { blanks: per });
  },
};

/* 7. Matching */
const matching: QuestionTypeDef<
  { left: Option[]; right: Option[]; pairs: [string, string][]; shuffle: boolean },
  { pairs: Record<string, string> }
> = {
  id: "matching",
  label: { fr: "Appariement", en: "Matching" },
  autoScored: true,
  config: z.object({
    left: z.array(Option).min(2).max(12),
    right: z.array(Option).min(2).max(16),
    pairs: z.array(z.tuple([optionId, optionId])).min(1),
    shuffle: z.boolean().default(true),
  }),
  response: z.object({ pairs: z.record(optionId) }),
  validate: (c) => {
    const L = new Set(c.left.map((o) => o.id)); const R = new Set(c.right.map((o) => o.id));
    return c.pairs.every(([l, r]) => L.has(l) && R.has(r)) ? [] : ["pair references unknown id"];
  },
  publicConfig: (c) => ({ left: publicOptions(c.left), right: publicOptions(c.right), shuffle: c.shuffle }),
  score: (c, r) => {
    const per = Object.fromEntries(c.pairs.map(([l, rt]) => [l, r.pairs[l] === rt]));
    return result(Object.values(per).filter(Boolean).length / c.pairs.length, { pairs: per });
  },
};

/* 8. Ordering */
const ordering: QuestionTypeDef<
  { items: Option[]; scoring: "all_or_nothing" | "partial" },
  { order: string[] }
> = {
  id: "ordering",
  label: { fr: "Remise en ordre", en: "Ordering" },
  autoScored: true,
  // `items` is stored in the correct order; delivery always shuffles.
  config: z.object({ items: z.array(Option).min(2).max(12), scoring: z.enum(["all_or_nothing", "partial"]).default("all_or_nothing") }),
  response: z.object({ order: z.array(optionId).max(12) }),
  validate: (c) => (uniqueIds(c.items) ? [] : ["item ids must be unique"]),
  publicConfig: (c) => ({ items: publicOptions(c.items), shuffle: true }),
  score: (c, r) => {
    const key = c.items.map((i) => i.id);
    if (c.scoring === "all_or_nothing") return result(key.every((id, i) => r.order[i] === id) && r.order.length === key.length ? 1 : 0);
    // Partial: fraction of adjacent pairs in correct relative order (robust to one shifted item).
    let ok = 0;
    for (let i = 0; i < key.length - 1; i++) {
      const a = r.order.indexOf(key[i]!); const b = r.order.indexOf(key[i + 1]!);
      if (a >= 0 && b === a + 1) ok++;
    }
    return result(ok / (key.length - 1));
  },
};

/* 9. Image hotspot. Coordinates normalized to [0,1] of the image box. */
const unit01 = z.number().min(0).max(1);
const Region = z.object({
  id: optionId,
  shape: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("rect"), x: unit01, y: unit01, w: unit01, h: unit01 }),
    z.object({ kind: z.literal("circle"), cx: unit01, cy: unit01, r: unit01 }),
    z.object({ kind: z.literal("polygon"), points: z.array(z.tuple([unit01, unit01])).min(3).max(30) }),
  ]),
});
type Region = z.infer<typeof Region>;
export function pointInRegion(x: number, y: number, s: Region["shape"]): boolean {
  if (s.kind === "rect") return x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h;
  if (s.kind === "circle") return (x - s.cx) ** 2 + (y - s.cy) ** 2 <= s.r ** 2;
  let inside = false;
  for (let i = 0, j = s.points.length - 1; i < s.points.length; j = i++) {
    const [xi, yi] = s.points[i]!; const [xj, yj] = s.points[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const hotspot: QuestionTypeDef<
  { imageAssetId: string; alt: string; regions: Region[]; correct: string[] },
  { x: number; y: number }
> = {
  id: "hotspot",
  label: { fr: "Zone cliquable", en: "Image hotspot" },
  autoScored: true,
  config: z.object({ imageAssetId: z.string().uuid(), alt: z.string().min(1), regions: z.array(Region).min(1).max(20), correct: z.array(optionId).min(1) }),
  response: z.object({ x: unit01, y: unit01 }),
  validate: (c) => (c.correct.every((id) => c.regions.some((r) => r.id === id)) ? [] : ["correct region id does not exist"]),
  // Regions are part of the key: students only get the image.
  publicConfig: (c) => ({ imageAssetId: c.imageAssetId, alt: c.alt }),
  score: (c, r) => {
    const hit = c.regions.find((reg) => pointInRegion(r.x, r.y, reg.shape));
    return result(hit && c.correct.includes(hit.id) ? 1 : 0, { region: hit?.id ?? null });
  },
};

/* 10. Open response / essay (teacher-graded with rubric) */
const essay: QuestionTypeDef<
  { rubric: { id: string; label: string; maxPoints: number }[]; minWords?: number; maxWords?: number },
  { text: string }
> = {
  id: "essay",
  label: { fr: "Réponse ouverte", en: "Open response" },
  autoScored: false,
  config: z.object({
    rubric: z.array(z.object({ id: optionId, label: z.string().min(1).max(300), maxPoints: z.number().positive() })).min(1).max(12),
    minWords: z.number().int().min(0).optional(),
    maxWords: z.number().int().positive().optional(),
  }),
  response: z.object({ text: z.string().max(20_000) }),
  publicConfig: (c) => ({ rubric: c.rubric, minWords: c.minWords, maxWords: c.maxWords }),
  score: () => ({ fraction: 0, correct: false, needsManualGrading: true }),
};

/* ---------- registry ---------- */
const defs = [singleChoice, multipleResponse, trueFalse, numeric, shortText, cloze, matching, ordering, hotspot, essay];
export const questionTypes: ReadonlyMap<string, QuestionTypeDef<any, any>> = new Map(defs.map((d) => [d.id, d]));
export type QuestionTypeId = (typeof defs)[number]["id"];

export function getType(id: string): QuestionTypeDef<any, any> {
  const t = questionTypes.get(id);
  if (!t) throw new Error(`Unknown question type: ${id}`);
  return t;
}

/** Parse + semantically validate an authoring payload. Returns parsed config or errors. */
export function validateQuestion(typeId: string, config: unknown, stem: Doc):
  { ok: true; config: unknown } | { ok: false; errors: string[] } {
  const t = questionTypes.get(typeId);
  if (!t) return { ok: false, errors: [`unknown type ${typeId}`] };
  const p = t.config.safeParse(config);
  if (!p.success) return { ok: false, errors: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const errs = t.validate?.(p.data, stem) ?? [];
  return errs.length ? { ok: false, errors: errs } : { ok: true, config: p.data };
}

/** Score a raw response. Invalid responses score 0 rather than throwing. */
export function scoreResponse(typeId: string, config: unknown, response: unknown): ScoreResult {
  const t = getType(typeId);
  const r = t.response.safeParse(response);
  if (!r.success) return { fraction: 0, correct: false, detail: { reason: "invalid_response" } };
  return t.score(t.config.parse(config), r.data);
}

/** Deterministic shuffle (mulberry32) so a given attempt always sees the same order. */
export function seededShuffle<T>(xs: readonly T[], seed: string): T[] {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return out;
}
