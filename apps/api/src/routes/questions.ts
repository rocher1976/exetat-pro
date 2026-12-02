import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { notFound } from "../errors.js";
import { QuestionInput, createQuestion, review, retire, saveDraft, submitForReview } from "../services/questions.js";

const IdParam = z.object({ id: z.string().uuid() });

export async function questionRoutes(app: FastifyInstance) {
  const authoring = { preHandler: app.requirePerm("question:read_drafts") };

  app.post("/questions", authoring, async (req, reply) => {
    const a = app.requireAuth(req);
    const input = QuestionInput.parse(req.body);
    const out = await app.tx(req, (tx) => createQuestion(tx, a, input));
    return reply.status(201).send(out);
  });

  app.put("/questions/:id/draft", authoring, async (req) => {
    const a = app.requireAuth(req);
    const { id } = IdParam.parse(req.params);
    const input = QuestionInput.parse(req.body);
    return app.tx(req, (tx) => saveDraft(tx, a, id, input));
  });

  app.post("/questions/:id/submit", authoring, async (req) => {
    const a = app.requireAuth(req);
    const { id } = IdParam.parse(req.params);
    await app.tx(req, (tx) => submitForReview(tx, a, id));
    return { ok: true };
  });

  app.post("/questions/:id/review", authoring, async (req) => {
    const a = app.requireAuth(req);
    const { id } = IdParam.parse(req.params);
    const body = z.object({ decision: z.enum(["approve", "reject"]), comment: z.string().min(1).max(5000).optional() }).parse(req.body);
    await app.tx(req, (tx) => review(tx, a, id, body.decision, body.comment));
    return { ok: true };
  });

  app.post("/questions/:id/retire", authoring, async (req) => {
    const a = app.requireAuth(req);
    const { id } = IdParam.parse(req.params);
    await app.tx(req, (tx) => retire(tx, a, id));
    return { ok: true };
  });

  /** Authoring list. RLS limits rows to the global bank + the caller's org. */
  app.get("/questions", authoring, async (req) => {
    const q = z.object({
      status: z.enum(["DRAFT", "IN_REVIEW", "PUBLISHED", "RETIRED"]).optional(),
      scope: z.enum(["global", "org"]).optional(),
      objectiveId: z.string().uuid().optional(),
      search: z.string().max(200).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(25),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    return app.tx(req, async (tx) => (await tx.query(
      `SELECT DISTINCT ON (v.question_id) v.question_id AS id, v.id AS version_id, v.version_no, v.status, v.type, v.org_id,
              left(v.plain_text, 200) AS preview, v.source, v.difficulty, v.created_at
       FROM question_versions v
       WHERE ($1::text IS NULL OR v.status = $1)
         AND ($2::text IS NULL OR ($2 = 'global') = (v.org_id IS NULL))
         AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM question_objectives qo WHERE qo.version_id = v.id AND qo.objective_id = $3))
         AND ($4::text IS NULL OR v.plain_text ILIKE '%' || $4 || '%')
       ORDER BY v.question_id, v.version_no DESC
       LIMIT $5 OFFSET $6`,
      [q.status ?? null, q.scope ?? null, q.objectiveId ?? null, q.search ?? null, q.limit, q.offset])).rows);
  });

  /** Full authoring view: every version, objectives, review comments. */
  app.get("/questions/:id", authoring, async (req) => {
    const { id } = IdParam.parse(req.params);
    return app.tx(req, async (tx) => {
      const versions = (await tx.query("SELECT * FROM question_versions WHERE question_id = $1 ORDER BY version_no DESC", [id])).rows;
      if (!versions.length) throw notFound();
      const ids = versions.map((v) => v.id);
      const objectives = (await tx.query(
        `SELECT qo.version_id, qo.weight, qo.is_primary, n.id, n.code, n.title FROM question_objectives qo
         JOIN curriculum_nodes n ON n.id = qo.objective_id WHERE qo.version_id = ANY($1)`, [ids])).rows;
      const comments = (await tx.query(
        `SELECT c.*, u.display_name AS author_name FROM review_comments c LEFT JOIN users u ON u.id = c.author_id
         WHERE c.version_id = ANY($1) ORDER BY c.created_at`, [ids])).rows;
      return { id, versions, objectives, comments };
    });
  });
}
