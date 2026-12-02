/**
 * Server-side question insertion used by seeds and bulk importers (runs with owner privileges,
 * so it re-validates everything itself rather than trusting the caller).
 */
import { createHash } from "node:crypto";
import type pg from "pg";
import { Doc, toPlainText, validateQuestion } from "@exetat/content";

export interface NewQuestion {
  type: string;
  stem: unknown;
  config: unknown;
  explanation?: unknown;
  points?: number;
  difficulty?: number;
  tags?: string[];
  source: Record<string, unknown>;
  objectiveCodes?: string[];
  frameworkCode?: string;
  isSample?: boolean;
  practiceAllowed?: boolean;
}

export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}
export const contentHash = (type: string, stem: unknown, config: unknown) =>
  createHash("sha256").update(stableJson({ type, stem, config })).digest("hex");

export type InsertResult = { status: "created"; questionId: string } | { status: "duplicate"; questionId: string } | { status: "invalid"; errors: string[] };

export async function insertGlobalQuestion(
  c: pg.ClientBase, q: NewQuestion, opts: { authorId: string; publishWithReviewer?: string },
): Promise<InsertResult> {
  const stem = Doc.safeParse(q.stem);
  if (!stem.success) return { status: "invalid", errors: stem.error.issues.map((i) => `stem.${i.path.join(".")}: ${i.message}`) };
  const expl = q.explanation === undefined ? null : Doc.safeParse(q.explanation);
  if (expl && !expl.success) return { status: "invalid", errors: ["explanation: invalid document"] };
  const v = validateQuestion(q.type, q.config, stem.data);
  if (!v.ok) return { status: "invalid", errors: v.errors };
  const hash = contentHash(q.type, stem.data, v.config);
  const dup = (await c.query("SELECT question_id FROM question_versions WHERE content_hash = $1 AND org_id IS NULL LIMIT 1", [hash])).rows[0];
  if (dup) return { status: "duplicate", questionId: dup.question_id };

  let objectiveIds: string[] = [];
  if (q.objectiveCodes?.length) {
    const r = await c.query(
      `SELECT n.id, n.code FROM curriculum_nodes n JOIN curriculum_nodes f ON f.id = n.framework_id
       WHERE n.kind = 'objective' AND n.code = ANY($1) AND ($2::text IS NULL OR f.code = $2)`, [q.objectiveCodes, q.frameworkCode ?? null]);
    const missing = q.objectiveCodes.filter((code) => !r.rows.some((x) => x.code === code));
    if (missing.length) return { status: "invalid", errors: [`unknown objectives: ${missing.join(", ")}`] };
    objectiveIds = r.rows.map((x) => x.id);
  }

  const qid = (await c.query("INSERT INTO questions (org_id, created_by) VALUES (NULL, $1) RETURNING id", [opts.authorId])).rows[0].id;
  const vid = (await c.query(
    `INSERT INTO question_versions (question_id, org_id, version_no, type, stem, config, explanation, points, difficulty, tags, source,
       plain_text, content_hash, author_id, is_sample, practice_allowed)
     VALUES ($1,NULL,1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
    [qid, q.type, stem.data, v.config, expl?.data ?? null, q.points ?? 1, q.difficulty ?? null, q.tags ?? [], q.source,
      toPlainText(stem.data), hash, opts.authorId, q.isSample ?? false, q.practiceAllowed ?? true])).rows[0].id;
  for (const [i, oid] of objectiveIds.entries()) {
    await c.query("INSERT INTO question_objectives (version_id, objective_id, is_primary) VALUES ($1,$2,$3)", [vid, oid, i === 0]);
  }
  if (opts.publishWithReviewer) {
    await c.query("UPDATE question_versions SET status = 'IN_REVIEW', submitted_at = now() WHERE id = $1", [vid]);
    await c.query("UPDATE question_versions SET status = 'PUBLISHED', reviewed_by = $2, reviewed_at = now(), published_at = now() WHERE id = $1",
      [vid, opts.publishWithReviewer]);
    await c.query("UPDATE questions SET published_version_id = $2 WHERE id = $1", [qid, vid]);
  }
  return { status: "created", questionId: qid };
}
