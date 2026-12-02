import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { exportCurriculum, importCurriculum } from "@exetat/db";

export async function curriculumRoutes(app: FastifyInstance) {
  const read = { preHandler: app.requirePerm("curriculum:read") };

  app.get("/curriculum/frameworks", read, async (req) =>
    app.tx(req, async (tx) => (await tx.query(
      "SELECT id, code, title, effective_from, effective_to, is_sample FROM curriculum_nodes WHERE kind = 'framework' ORDER BY effective_from DESC")).rows));

  /** Flat node list for one framework (client builds the tree), plus track↔subject coefficients. */
  app.get("/curriculum/frameworks/:id/nodes", read, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return app.tx(req, async (tx) => ({
      nodes: (await tx.query(
        `SELECT id, parent_id, kind, code, title, position, level_id, is_sample FROM curriculum_nodes
         WHERE framework_id = $1 AND (effective_to IS NULL OR effective_to > CURRENT_DATE) ORDER BY kind, position`, [id])).rows,
      trackSubjects: (await tx.query(
        `SELECT ts.* FROM track_subjects ts JOIN curriculum_nodes t ON t.id = ts.track_id WHERE t.framework_id = $1`, [id])).rows,
    }));
  });

  app.get("/curriculum/frameworks/:id/export", read, async (req) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return app.tx(req, (tx) => exportCurriculum(tx, id));
  });

  app.post("/curriculum/import", { preHandler: app.requirePerm("curriculum:write"), bodyLimit: 10 * 1024 * 1024 }, async (req) => {
    const a = app.requireAuth(req);
    return app.tx(req, async (tx) => {
      const r = await importCurriculum(tx, req.body);
      await tx.query("INSERT INTO audit_log (actor_id, action, entity, entity_id, data) VALUES ($1,'curriculum.import','curriculum_nodes',$2,$3)",
        [a.userId, r.frameworkId, { created: r.created, updated: r.updated }]);
      return r;
    });
  });
}
