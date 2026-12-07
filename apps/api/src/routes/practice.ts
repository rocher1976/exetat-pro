import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getType, scoreResponse, seededShuffle } from "@exetat/content";
import { prerender } from "@exetat/content/math";
import type { Tx } from "@exetat/db";
import { badRequest, conflict, forbidden, notFound } from "../errors.js";

/** Build the student-safe payload: no answer key, no per-option feedback, deterministic shuffle. */
export function deliver(v: any, seed: string) {
  const t = getType(v.type);
  const pub = t.publicConfig(t.config.parse(v.config)) as Record<string, any>;
  for (const k of ["options", "items", "right"]) {
    if (Array.isArray(pub[k]) && (pub.shuffle || k === "items")) pub[k] = seededShuffle(pub[k], `${seed}:${v.id}:${k}`);
  }
  return prerender({ versionId: v.id, type: v.type, stem: v.stem, config: pub, points: Number(v.points), stimulus: v.stimulus ?? null });
}

/** Feedback revealed after answering in practice mode. */
function feedbackFor(v: any, response: any) {
  const cfg = v.config as Record<string, any>;
  const chosen = new Set<string>([response?.choice, ...(response?.choices ?? [])].filter(Boolean));
  const optionFeedback = (cfg.options ?? []).filter((o: any) => chosen.has(o.id) && o.feedback).map((o: any) => ({ id: o.id, feedback: o.feedback }));
  return prerender({ explanation: v.explanation, answerKey: cfg, optionFeedback });
}

async function resourcesFor(tx: Tx, versionId: string) {
  return (await tx.query(
    `SELECT DISTINCT r.id, r.kind, r.title, r.url, r.body, r.approx_bytes, n.code AS objective_code, n.title AS objective_title
     FROM question_objectives qo
     JOIN resource_objectives ro ON ro.objective_id = qo.objective_id
     JOIN resources r ON r.id = ro.resource_id AND r.status = 'PUBLISHED'
     JOIN curriculum_nodes n ON n.id = qo.objective_id
     WHERE qo.version_id = $1 ORDER BY n.code LIMIT 10`, [versionId])).rows;
}

export async function practiceRoutes(app: FastifyInstance) {
  const pre = { preHandler: app.requirePerm("practice:take") };

  app.post("/practice/attempts", pre, async (req, reply) => {
    const a = app.requireAuth(req);
    if (!a.orgId) throw forbidden("no_active_org");
    const filter = z.object({ nodeId: z.string().uuid() }).parse(req.body);
    const attempt = await app.tx(req, async (tx) => {
      const n = (await tx.query("SELECT kind FROM curriculum_nodes WHERE id = $1", [filter.nodeId])).rows[0];
      if (!n || !["subject", "unit", "topic", "objective"].includes(n.kind)) throw badRequest("invalid_node");
      return (await tx.query("INSERT INTO attempts (org_id, user_id, mode, filter) VALUES ($1,$2,'practice',$3) RETURNING id, seed",
        [a.orgId, a.userId, filter])).rows[0];
    });
    return reply.status(201).send({ id: attempt.id });
  });

  /**
   * Next practice item. Priority: items the student missed more than a day ago (spaced review),
   * then unseen items, then items already answered correctly. Never repeats within the attempt.
   */
  app.get("/practice/attempts/:id/next", pre, async (req) => {
    const a = app.requireAuth(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    // Clients declare which item types they can render, so older app versions never get stuck on a new type.
    const { types } = z.object({ types: z.string().max(300).optional() }).parse(req.query);
    const typeList = types ? types.split(",").filter((x) => /^[a-z_]{1,40}$/.test(x)) : null;
    return app.tx(req, async (tx) => {
      const at = (await tx.query("SELECT * FROM attempts WHERE id = $1 AND user_id = $2 AND mode = 'practice'", [id, a.userId])).rows[0];
      if (!at) throw notFound();
      const v = (await tx.query(
        `WITH RECURSIVE sub AS (
           SELECT id FROM curriculum_nodes WHERE id = $1
           UNION ALL SELECT c.id FROM curriculum_nodes c JOIN sub ON c.parent_id = sub.id),
         cand AS (
           SELECT DISTINCT v.* FROM question_versions v
           JOIN question_objectives qo ON qo.version_id = v.id
           WHERE qo.objective_id IN (SELECT id FROM sub) AND v.status = 'PUBLISHED' AND v.practice_allowed
             AND v.type <> 'essay' AND ($4::text[] IS NULL OR v.type = ANY($4))
             AND NOT EXISTS (SELECT 1 FROM responses r JOIN question_versions rv ON rv.id = r.question_version_id
                             WHERE r.attempt_id = $2 AND rv.question_id = v.question_id)),
         hist AS (
           SELECT DISTINCT ON (rv.question_id) rv.question_id, r.correct, r.answered_at
           FROM responses r JOIN question_versions rv ON rv.id = r.question_version_id
           WHERE r.user_id = $3 ORDER BY rv.question_id, r.answered_at DESC)
         SELECT c.*, g.stimulus FROM cand c
         LEFT JOIN hist h ON h.question_id = c.question_id
         LEFT JOIN questions q ON q.id = c.question_id
         LEFT JOIN question_groups g ON g.id = q.group_id
         ORDER BY CASE WHEN h.correct = false AND h.answered_at < now() - interval '1 day' THEN 0
                       WHEN h.question_id IS NULL THEN 1 ELSE 2 END, random()
         LIMIT 1`, [at.filter.nodeId, id, a.userId, typeList])).rows[0];
      if (!v) return { done: true };
      return { done: false, item: deliver(v, at.seed) };
    });
  });

  app.post("/practice/attempts/:id/responses", pre, async (req) => {
    const a = app.requireAuth(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({
      versionId: z.string().uuid(),
      clientId: z.string().uuid(),           // generated on device: makes offline re-sync idempotent
      response: z.unknown(),
      timeSpentMs: z.number().int().min(0).max(24 * 3600 * 1000).optional(),
    }).parse(req.body);
    return app.tx(req, async (tx) => {
      const at = (await tx.query("SELECT * FROM attempts WHERE id = $1 AND user_id = $2 AND mode = 'practice'", [id, a.userId])).rows[0];
      if (!at) throw notFound();
      if (at.submitted_at) throw conflict("attempt_closed");
      const v = (await tx.query(
        "SELECT * FROM question_versions WHERE id = $1 AND status IN ('PUBLISHED','SUPERSEDED') AND practice_allowed", [body.versionId])).rows[0];
      if (!v) throw notFound("question_not_found");

      const s = scoreResponse(v.type, v.config, body.response);
      const points = Math.round(s.fraction * Number(v.points) * 100) / 100;
      const ins = await tx.query(
        `INSERT INTO responses (attempt_id, org_id, user_id, question_version_id, client_id, response, fraction, points_awarded, correct, needs_grading, time_spent_ms)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (attempt_id, client_id) DO NOTHING RETURNING id`,
        [id, a.orgId, a.userId, v.id, body.clientId, JSON.stringify(body.response ?? null), s.fraction, points, s.correct, !!s.needsManualGrading, body.timeSpentMs ?? null]);
      // Replayed sync: return the originally stored result, not a re-score.
      const stored = ins.rowCount ? { fraction: s.fraction, correct: s.correct, points_awarded: points }
        : (await tx.query("SELECT fraction, correct, points_awarded FROM responses WHERE attempt_id = $1 AND client_id = $2", [id, body.clientId])).rows[0];
      return {
        fraction: Number(stored.fraction), correct: stored.correct, pointsAwarded: Number(stored.points_awarded), maxPoints: Number(v.points),
        detail: s.detail ?? null, replay: !ins.rowCount,
        ...feedbackFor(v, body.response),
        resources: prerender(await resourcesFor(tx, v.id)),   // "Revoir cette notion"
      };
    });
  });

  app.post("/questions/versions/:id/report", { preHandler: app.requirePerm("question:report") }, async (req, reply) => {
    const a = app.requireAuth(req);
    if (!a.orgId) throw forbidden("no_active_org");
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({ reason: z.enum(["wrong_answer", "typo", "unclear", "rendering", "other"]), body: z.string().max(2000).optional() }).parse(req.body);
    await app.tx(req, async (tx) => {
      const v = (await tx.query("SELECT id FROM question_versions WHERE id = $1", [id])).rows[0];
      if (!v) throw notFound();
      await tx.query("INSERT INTO question_reports (version_id, org_id, reporter_id, reason, body) VALUES ($1,$2,$3,$4,$5)",
        [id, a.orgId, a.userId, body.reason, body.body ?? null]);
    });
    return reply.status(201).send({ ok: true });
  });
}
