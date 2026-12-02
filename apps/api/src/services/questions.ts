import { z } from "zod";
import { Doc, toPlainText, validateQuestion, questionTypes } from "@exetat/content";
import { contentHash, type Tx } from "@exetat/db";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";
import type { Auth } from "../app.js";

export const Source = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("OFFICIAL_EXETAT"), year: z.number().int().min(1960).max(2100), session: z.string().max(40).optional(),
    trackCode: z.string().max(64).optional(), itemNo: z.number().int().positive().optional() }),
  z.object({ kind: z.literal("AUTHORED") }),
  z.object({ kind: z.literal("IMPORTED"), from: z.string().max(100), ref: z.string().max(200).optional() }),
  z.object({ kind: z.literal("ORG_PRIVATE") }),
]);

export const QuestionInput = z.object({
  scope: z.enum(["global", "org"]).default("global"),
  type: z.string().refine((t) => questionTypes.has(t), "unknown question type"),
  stem: Doc,
  config: z.unknown(),
  explanation: Doc.optional(),
  points: z.number().positive().max(100).default(1),
  difficulty: z.number().int().min(1).max(5).optional(),
  bloom: z.enum(["remember", "understand", "apply", "analyze", "evaluate", "create"]).optional(),
  estSeconds: z.number().int().positive().max(7200).optional(),
  language: z.string().regex(/^[a-z]{2,3}$/).default("fr"),
  tags: z.array(z.string().max(40)).max(20).default([]),
  source: Source.default({ kind: "AUTHORED" }),
  licence: z.string().max(200).optional(),
  practiceAllowed: z.boolean().default(true),
  objectives: z.array(z.object({ id: z.string().uuid(), weight: z.number().gt(0).max(1).default(1), primary: z.boolean().default(false) })).max(10).default([]),
});
export type QuestionInput = z.infer<typeof QuestionInput>;

const perms = (a: Auth, scope: "global" | "org", global: Parameters<Auth["perms"]["has"]>[0], priv: Parameters<Auth["perms"]["has"]>[0]) => {
  if (scope === "global" ? !a.perms.has(global) : !a.perms.has(priv) || !a.orgId) throw forbidden("missing_permission");
};

function prepare(input: QuestionInput) {
  const v = validateQuestion(input.type, input.config, input.stem);
  if (!v.ok) throw badRequest("invalid_question", v.errors);
  return { config: v.config, plain: toPlainText(input.stem), hash: contentHash(input.type, input.stem, v.config) };
}

async function linkObjectives(tx: Tx, versionId: string, orgId: string | null, objectives: QuestionInput["objectives"]) {
  if (!objectives.length) return;
  const ok = (await tx.query("SELECT id FROM curriculum_nodes WHERE id = ANY($1) AND kind = 'objective'", [objectives.map((o) => o.id)])).rows;
  if (ok.length !== new Set(objectives.map((o) => o.id)).size) throw badRequest("unknown_objective");
  for (const o of objectives) {
    await tx.query("INSERT INTO question_objectives (version_id, objective_id, org_id, weight, is_primary) VALUES ($1,$2,$3,$4,$5)",
      [versionId, o.id, orgId, o.weight, o.primary]);
  }
}

/** Exact + near-duplicate candidates visible to the caller (trigram similarity on plain text). */
export async function findDuplicates(tx: Tx, hash: string, plain: string, excludeQuestion?: string) {
  if (plain.length < 12) return (await tx.query(
    "SELECT question_id, id AS version_id, 1.0 AS similarity FROM question_versions WHERE content_hash = $1 AND question_id IS DISTINCT FROM $2 LIMIT 5",
    [hash, excludeQuestion ?? null])).rows;
  return (await tx.query(
    `SELECT question_id, id AS version_id, CASE WHEN content_hash = $1 THEN 1.0 ELSE round(similarity(plain_text, $2)::numeric, 3) END AS similarity
     FROM question_versions
     WHERE (content_hash = $1 OR plain_text % $2) AND question_id IS DISTINCT FROM $3 AND status <> 'SUPERSEDED'
     ORDER BY similarity DESC LIMIT 5`, [hash, plain, excludeQuestion ?? null])).rows;
}

async function insertVersion(tx: Tx, a: Auth, questionId: string, orgId: string | null, versionNo: number, input: QuestionInput) {
  const p = prepare(input);
  const source = input.scope === "org" && input.source.kind === "AUTHORED" ? { kind: "ORG_PRIVATE" } : input.source;
  const v = (await tx.query(
    `INSERT INTO question_versions (question_id, org_id, version_no, type, stem, config, explanation, points, difficulty, bloom,
       est_seconds, language, tags, source, licence, practice_allowed, plain_text, content_hash, author_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
    [questionId, orgId, versionNo, input.type, input.stem, p.config, input.explanation ?? null, input.points, input.difficulty ?? null,
      input.bloom ?? null, input.estSeconds ?? null, input.language, input.tags, source, input.licence ?? null, input.practiceAllowed,
      p.plain, p.hash, a.userId])).rows[0].id as string;
  await linkObjectives(tx, v, orgId, input.objectives);
  return { versionId: v, ...p };
}

export async function createQuestion(tx: Tx, a: Auth, input: QuestionInput) {
  perms(a, input.scope, "question:create", "question:create_private");
  const orgId = input.scope === "org" ? a.orgId : null;
  const p = prepare(input);
  const duplicates = await findDuplicates(tx, p.hash, p.plain);
  const qid = (await tx.query("INSERT INTO questions (org_id, created_by) VALUES ($1,$2) RETURNING id", [orgId, a.userId])).rows[0].id;
  const v = await insertVersion(tx, a, qid, orgId, 1, input);
  await audit(tx, a, orgId, "question.create", qid);
  return { id: qid as string, versionId: v.versionId, duplicates };
}

async function head(tx: Tx, questionId: string) {
  const v = (await tx.query(
    "SELECT * FROM question_versions WHERE question_id = $1 ORDER BY version_no DESC LIMIT 1", [questionId])).rows[0];
  if (!v) throw notFound();
  return v;
}
const scopeOf = (v: { org_id: string | null }) => (v.org_id ? "org" : "global") as "global" | "org";

/** Edit a draft in place, or start a new draft version when the head is published/retired. */
export async function saveDraft(tx: Tx, a: Auth, questionId: string, input: QuestionInput) {
  const h = await head(tx, questionId);
  perms(a, scopeOf(h), "question:edit", "question:create_private");
  const scoped = { ...input, scope: scopeOf(h) };
  if (h.status === "IN_REVIEW") throw conflict("in_review", "withdraw the review request before editing");
  if (h.status === "DRAFT") {
    const p = prepare(scoped);
    await tx.query(
      `UPDATE question_versions SET type=$2, stem=$3, config=$4, explanation=$5, points=$6, difficulty=$7, bloom=$8, est_seconds=$9,
         language=$10, tags=$11, source=$12, licence=$13, practice_allowed=$14, plain_text=$15, content_hash=$16 WHERE id=$1`,
      [h.id, scoped.type, scoped.stem, p.config, scoped.explanation ?? null, scoped.points, scoped.difficulty ?? null, scoped.bloom ?? null,
        scoped.estSeconds ?? null, scoped.language, scoped.tags, scoped.source, scoped.licence ?? null, scoped.practiceAllowed, p.plain, p.hash]);
    await tx.query("DELETE FROM question_objectives WHERE version_id = $1", [h.id]);
    await linkObjectives(tx, h.id, h.org_id, scoped.objectives);
    return { versionId: h.id as string, versionNo: h.version_no as number, newVersion: false };
  }
  const v = await insertVersion(tx, a, questionId, h.org_id, h.version_no + 1, scoped);
  return { versionId: v.versionId, versionNo: h.version_no + 1, newVersion: true };
}

export async function submitForReview(tx: Tx, a: Auth, questionId: string) {
  const h = await head(tx, questionId);
  perms(a, scopeOf(h), "question:submit", "question:create_private");
  if (h.status !== "DRAFT") throw conflict("not_a_draft");
  await tx.query("UPDATE question_versions SET status='IN_REVIEW', submitted_at=now() WHERE id=$1", [h.id]);
  await audit(tx, a, h.org_id, "question.submit", questionId);
}

export async function review(tx: Tx, a: Auth, questionId: string, decision: "approve" | "reject", comment?: string) {
  const h = await head(tx, questionId);
  perms(a, scopeOf(h), "question:review", "question:review_private");
  if (h.status !== "IN_REVIEW") throw conflict("not_in_review");
  if (h.author_id === a.userId) throw forbidden("cannot_review_own_work");
  if (comment) await tx.query("INSERT INTO review_comments (version_id, org_id, author_id, body) VALUES ($1,$2,$3,$4)", [h.id, h.org_id, a.userId, comment]);
  if (decision === "reject") {
    if (!comment) throw badRequest("comment_required");
    await tx.query("UPDATE question_versions SET status='DRAFT' WHERE id=$1", [h.id]);
  } else {
    await tx.query("UPDATE question_versions SET status='SUPERSEDED' WHERE question_id=$1 AND status='PUBLISHED'", [questionId]);
    await tx.query("UPDATE question_versions SET status='PUBLISHED', reviewed_by=$2, reviewed_at=now(), published_at=now() WHERE id=$1", [h.id, a.userId]);
    await tx.query("UPDATE questions SET published_version_id=$2 WHERE id=$1", [questionId, h.id]);
  }
  await audit(tx, a, h.org_id, `question.${decision}`, questionId);
}

export async function retire(tx: Tx, a: Auth, questionId: string) {
  const v = (await tx.query("SELECT * FROM question_versions WHERE question_id=$1 AND status='PUBLISHED'", [questionId])).rows[0];
  if (!v) throw conflict("not_published");
  perms(a, scopeOf(v), "question:retire", "question:review_private");
  await tx.query("UPDATE question_versions SET status='RETIRED' WHERE id=$1", [v.id]);
  await tx.query("UPDATE questions SET published_version_id=NULL WHERE id=$1", [questionId]);
  await audit(tx, a, v.org_id, "question.retire", questionId);
}

export async function audit(tx: Tx, a: Auth, orgId: string | null, action: string, entityId: string, data: object = {}) {
  await tx.query("INSERT INTO audit_log (org_id, actor_id, action, entity, entity_id, data) VALUES ($1,$2,$3,$4,$5,$6)",
    [orgId, a.userId, action, action.split(".")[0], entityId, data]);
}
