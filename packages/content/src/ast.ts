/**
 * Rich-content document model (JSON AST).
 *
 * All stems, options, explanations and resources are stored as a `Doc`.
 * Raw HTML is never stored or rendered: every node is a typed object that the
 * renderer turns into safe output. New node kinds are added here (plus a
 * renderer) — no database migration is needed because docs live in JSONB.
 *
 * See docs/adr/0004-rich-content-ast.md.
 */
import { z } from "zod";

export const DOC_SCHEMA_VERSION = 1;

const MAX_LATEX = 2000;
const latex = z.string().min(1).max(MAX_LATEX);
const uuid = z.string().uuid();

export const Mark = z.enum(["bold", "italic", "underline", "sub", "sup", "code"]);

/* ---------- inline nodes ---------- */
export const TextNode = z.object({
  type: z.literal("text"),
  text: z.string().max(10_000),
  marks: z.array(Mark).max(6).optional(),
});
export const MathInline = z.object({ type: z.literal("math"), latex });
/** mhchem notation, e.g. "H2SO4 -> 2H+ + SO4^2-" (rendered as \ce{...}). */
export const ChemInline = z.object({ type: z.literal("chem"), formula: z.string().min(1).max(500) });
/** A physical quantity: value + SI unit string (e.g. "9.81", "m/s^2"). */
export const QuantityInline = z.object({
  type: z.literal("quantity"),
  value: z.string().regex(/^-?\d+([.,]\d+)?([eE]-?\d+)?$/),
  unit: z.string().max(40),
});
/** Placeholder for a cloze blank; id references the question's answer config. */
export const BlankInline = z.object({ type: z.literal("blank"), id: z.string().regex(/^[a-z0-9_-]{1,32}$/i) });
export const HardBreak = z.object({ type: z.literal("hardBreak") });

export const Inline = z.discriminatedUnion("type", [
  TextNode, MathInline, ChemInline, QuantityInline, BlankInline, HardBreak,
]);
export type Inline = z.infer<typeof Inline>;

/* ---------- declarative graphics ---------- */
const num = z.number().finite();
const range = z.tuple([num, num]).refine(([a, b]) => a < b, "range min must be < max");

/** Function plots stored as data, never screenshots. `expr` is a restricted expression in x. */
export const GraphSpec = z.object({
  xDomain: range,
  yDomain: range,
  grid: z.boolean().default(true),
  xLabel: z.string().max(40).optional(),
  yLabel: z.string().max(40).optional(),
  functions: z.array(z.object({
    expr: z.string().max(200).regex(/^[0-9x+\-*/^().,\s a-z]*$/i, "only arithmetic, x and named functions"),
    label: z.string().max(40).optional(),
    domain: range.optional(),
  })).max(6),
  points: z.array(z.object({ x: num, y: num, label: z.string().max(20).optional() })).max(50).default([]),
});

const pointId = z.string().regex(/^[A-Za-z][A-Za-z0-9']{0,7}$/);
/** Geometry constructions: points + elements referencing points by id. */
export const GeometrySpec = z.object({
  bbox: z.tuple([num, num, num, num]),
  axis: z.boolean().default(false),
  points: z.array(z.object({ id: pointId, x: num, y: num, label: z.string().max(8).optional(), fixed: z.boolean().default(true) })).max(60),
  elements: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("segment"), from: pointId, to: pointId, label: z.string().max(12).optional() }),
    z.object({ type: z.literal("line"), through: z.tuple([pointId, pointId]) }),
    z.object({ type: z.literal("circle"), center: pointId, radius: num.positive().optional(), through: pointId.optional() }),
    z.object({ type: z.literal("polygon"), vertices: z.array(pointId).min(3).max(12) }),
    z.object({ type: z.literal("angle"), vertices: z.tuple([pointId, pointId, pointId]), label: z.string().max(12).optional() }),
  ])).max(80),
  interactive: z.boolean().default(false),
});

/* ---------- block nodes ---------- */
export const Paragraph = z.object({ type: z.literal("paragraph"), content: z.array(Inline).max(500) });
export const Heading = z.object({ type: z.literal("heading"), level: z.number().int().min(2).max(4), content: z.array(Inline).max(100) });
export const MathBlock = z.object({ type: z.literal("mathBlock"), latex });
export const ImageBlock = z.object({
  type: z.literal("image"),
  assetId: uuid,
  alt: z.string().min(1, "alt text is required").max(500),
  caption: z.array(Inline).max(100).optional(),
  credit: z.string().max(200).optional(),
});
/** Drawing tool output: sanitized SVG asset + its editable source asset. */
export const DrawingBlock = z.object({
  type: z.literal("drawing"),
  svgAssetId: uuid,
  sourceAssetId: uuid.optional(),
  alt: z.string().min(1).max(500),
});
export const GraphBlock = z.object({ type: z.literal("graph"), spec: GraphSpec, alt: z.string().min(1).max(500), fallbackAssetId: uuid.optional() });
export const GeometryBlock = z.object({ type: z.literal("geometry"), spec: GeometrySpec, alt: z.string().min(1).max(500), fallbackAssetId: uuid.optional() });
export const CodeBlock = z.object({ type: z.literal("codeBlock"), language: z.string().max(20).default("text"), code: z.string().max(20_000) });
export const TableBlock = z.object({
  type: z.literal("table"),
  rows: z.array(z.object({
    cells: z.array(z.object({ header: z.boolean().default(false), content: z.array(Inline).max(200) })).min(1).max(20),
  })).min(1).max(60),
});
export const AudioBlock = z.object({ type: z.literal("audio"), assetId: uuid, transcript: z.string().max(20_000).optional() });

type BlockT =
  | z.infer<typeof Paragraph> | z.infer<typeof Heading> | z.infer<typeof MathBlock>
  | z.infer<typeof ImageBlock> | z.infer<typeof DrawingBlock> | z.infer<typeof GraphBlock>
  | z.infer<typeof GeometryBlock> | z.infer<typeof CodeBlock> | z.infer<typeof TableBlock>
  | z.infer<typeof AudioBlock>
  | { type: "list"; ordered: boolean; items: BlockT[][] };

export const Block: z.ZodType<BlockT, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.union([
    Paragraph, Heading, MathBlock, ImageBlock, DrawingBlock, GraphBlock, GeometryBlock,
    CodeBlock, TableBlock, AudioBlock,
    z.object({ type: z.literal("list"), ordered: z.boolean(), items: z.array(z.array(Block).max(20)).max(50) }),
  ]),
);
export type Block = BlockT;

export const Doc = z.object({
  type: z.literal("doc"),
  v: z.literal(DOC_SCHEMA_VERSION).default(DOC_SCHEMA_VERSION),
  content: z.array(Block).max(500),
});
export type Doc = z.infer<typeof Doc>;

/* ---------- helpers ---------- */
export function textDoc(text: string): Doc {
  return { type: "doc", v: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

/** Walk every node in a doc (blocks and inlines). */
export function walk(doc: Doc, visit: (node: { type: string } & Record<string, unknown>) => void): void {
  const inl = (xs: Inline[] | undefined) => xs?.forEach((n) => visit(n as never));
  const blk = (b: Block): void => {
    visit(b as never);
    switch (b.type) {
      case "paragraph": case "heading": inl(b.content); break;
      case "image": inl(b.caption); break;
      case "table": b.rows.forEach((r) => r.cells.forEach((c) => inl(c.content))); break;
      case "list": b.items.forEach((it) => it.forEach(blk)); break;
      default: break;
    }
  };
  doc.content.forEach(blk);
}

/** Plain-text projection used for search indexing and duplicate detection. */
export function toPlainText(doc: Doc): string {
  const parts: string[] = [];
  walk(doc, (n) => {
    if (n.type === "text") parts.push(String(n.text));
    else if (n.type === "math" || n.type === "mathBlock") parts.push(String(n.latex));
    else if (n.type === "chem") parts.push(String(n.formula));
    else if (n.type === "quantity") parts.push(`${n.value} ${n.unit}`);
    else if (n.type === "codeBlock") parts.push(String(n.code));
    else if (n.type === "image" || n.type === "drawing" || n.type === "graph" || n.type === "geometry") parts.push(String(n.alt));
  });
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

/** All asset ids referenced by a doc (for usage tracking and offline packs). */
export function assetRefs(doc: Doc): string[] {
  const ids = new Set<string>();
  walk(doc, (n) => {
    for (const k of ["assetId", "svgAssetId", "sourceAssetId", "fallbackAssetId"]) {
      if (typeof n[k] === "string") ids.add(n[k] as string);
    }
  });
  return [...ids];
}

/** All cloze blank ids, in document order. */
export function blankIds(doc: Doc): string[] {
  const ids: string[] = [];
  walk(doc, (n) => { if (n.type === "blank") ids.push(String(n.id)); });
  return ids;
}
