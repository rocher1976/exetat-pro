import { randomInt, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Tx } from "@exetat/db";
import { hashPassword, studentSecretOk } from "../auth/password.js";
import { badRequest, forbidden, notFound } from "../errors.js";
import type { Auth } from "../app.js";
import { audit } from "../services/questions.js";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I: easy to read aloud and type
const classCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
const pin = () => String(randomInt(0, 1_000_000)).padStart(6, "0");

/** Org admins manage every class in their org; teachers only classes they teach. */
async function assertManages(tx: Tx, a: Auth, classId: string) {
  const c = (await tx.query("SELECT id FROM classes WHERE id = $1", [classId])).rows[0];
  if (!c) throw notFound();
  if (a.orgRoles.includes("org_admin") || a.platformRoles.includes("super_admin")) return;
  const t = (await tx.query("SELECT 1 FROM class_members WHERE class_id = $1 AND user_id = $2 AND role = 'teacher'", [classId, a.userId])).rowCount;
  if (!t) throw forbidden("not_your_class");
}

export async function classRoutes(app: FastifyInstance) {
  app.get("/classes", { preHandler: app.requirePerm("class:read") }, async (req) => {
    const a = app.requireAuth(req);
    return app.tx(req, async (tx) => (await tx.query(
      `SELECT c.id, c.name, c.code, c.academic_year,
              (SELECT count(*)::int FROM class_members m WHERE m.class_id = c.id AND m.role = 'student') AS students
       FROM classes c
       WHERE $2 OR EXISTS (SELECT 1 FROM class_members m WHERE m.class_id = c.id AND m.user_id = $1)
       ORDER BY c.name`, [a.userId, a.orgRoles.includes("org_admin")])).rows);
  });

  /**
   * Five-minute class report: objectives the class has and hasn't mastered, students who need help.
   * Mastery per student and objective = smoothed accuracy over their last 10 answers ((correct + 1) / (n + 2)),
   * counted as mastered at ≥ 0.6. "Now" is the latest answer, so a demo database never looks stale.
   */
  app.get("/classes/:id/report", { preHandler: app.requirePerm("class:read") }, async (req) => {
    const a = app.requireAuth(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    return app.tx(req, async (tx) => {
      await assertManages(tx, a, id);
      const cls = (await tx.query(
        `SELECT c.id, c.name, c.code, c.track_id, t.title AS track_title FROM classes c LEFT JOIN curriculum_nodes t ON t.id = c.track_id WHERE c.id = $1`, [id])).rows[0];
      const base = `WITH st AS (SELECT user_id FROM class_members WHERE class_id = $1 AND role = 'student'),
        now_ AS (SELECT coalesce(max(r.answered_at), now()) AS t FROM responses r WHERE r.user_id IN (SELECT user_id FROM st)),
        ranked AS (
          SELECT r.user_id, qo.objective_id, r.correct, r.answered_at,
                 row_number() OVER (PARTITION BY r.user_id, qo.objective_id ORDER BY r.answered_at DESC) AS k
          FROM responses r JOIN question_objectives qo ON qo.version_id = r.question_version_id AND qo.is_primary
          WHERE r.user_id IN (SELECT user_id FROM st)),
        mastery AS (
          SELECT user_id, objective_id, count(*) AS n, (sum(correct::int) + 1)::float / (count(*) + 2) AS m
          FROM ranked WHERE k <= 10 GROUP BY 1, 2)`;
      const summary = (await tx.query(`${base}
        SELECT (SELECT count(*) FROM st)::int AS students,
               (SELECT count(DISTINCT r.user_id) FROM responses r, now_ WHERE r.user_id IN (SELECT user_id FROM st) AND r.answered_at > now_.t - interval '7 days')::int AS active_7d,
               (SELECT count(*) FROM responses r, now_ WHERE r.user_id IN (SELECT user_id FROM st) AND r.answered_at > now_.t - interval '7 days')::int AS answers_7d,
               (SELECT round(100 * avg((r.received_at > r.answered_at + interval '1 hour')::int)) FROM responses r WHERE r.user_id IN (SELECT user_id FROM st))::int AS offline_pct,
               (SELECT t FROM now_) AS as_of`, [id])).rows[0];
      const objectives = (await tx.query(`${base}
        SELECT n.id, n.code, n.title, split_part(n.code, '.', 1) AS subject,
               count(m.user_id)::int AS students_seen,
               round(100 * avg((m.m >= 0.6)::int))::int AS mastered_pct,
               round(100 * avg(m.m))::int AS avg_mastery
        FROM curriculum_nodes n JOIN mastery m ON m.objective_id = n.id
        GROUP BY n.id ORDER BY mastered_pct ASC, n.code`, [id])).rows;
      const students = (await tx.query(`${base}
        SELECT u.id, u.display_name, cm.username,
               (SELECT count(*) FROM responses r WHERE r.user_id = u.id)::int AS answers,
               (SELECT round(100 * avg(r.correct::int)) FROM responses r WHERE r.user_id = u.id)::int AS pct_correct,
               (SELECT max(r.answered_at) FROM responses r WHERE r.user_id = u.id) AS last_active,
               (SELECT json_agg(x) FROM (SELECT n.code, n.title FROM mastery m JOIN curriculum_nodes n ON n.id = m.objective_id
                 WHERE m.user_id = u.id AND m.n >= 3 AND m.m < 0.5 ORDER BY m.m LIMIT 3) x) AS weakest
        FROM class_members cm JOIN users u ON u.id = cm.user_id
        WHERE cm.class_id = $1 AND cm.role = 'student'
        ORDER BY pct_correct ASC NULLS FIRST, u.display_name`, [id])).rows;
      const mocks = (await tx.query(
        `SELECT (a.started_at AT TIME ZONE 'Africa/Kinshasa')::date AS day, count(*)::int AS students, round(100 * avg(a.score / nullif(a.max_score, 0)))::int AS avg_pct
         FROM attempts a JOIN class_members cm ON cm.user_id = a.user_id AND cm.class_id = $1
         WHERE a.mode = 'mock' AND a.submitted_at IS NOT NULL GROUP BY 1 ORDER BY 1`, [id])).rows;
      return { class: cls, summary, objectives, students, mocks };
    });
  });

  app.post("/classes", { preHandler: app.requirePerm("class:write") }, async (req, reply) => {
    const a = app.requireAuth(req);
    const body = z.object({
      name: z.string().trim().min(1).max(100), academicYear: z.string().regex(/^\d{4}-\d{4}$/),
      levelId: z.string().uuid().optional(), trackId: z.string().uuid().optional(),
    }).parse(req.body);
    const out = await app.tx(req, async (tx) => {
      for (let i = 0; i < 5; i++) {
        const code = classCode();
        const r = await tx.query(
          `INSERT INTO classes (org_id, name, code, academic_year, level_id, track_id) VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT (code) DO NOTHING RETURNING id, code`, [a.orgId, body.name, code, body.academicYear, body.levelId ?? null, body.trackId ?? null]);
        if (r.rowCount) return r.rows[0];
      }
      throw new Error("could not allocate class code");
    });
    return reply.status(201).send(out);
  });

  /**
   * Bulk-create students in a class (backend for CSV/XLSX import).
   * Generated PINs are returned exactly once so the teacher can print sign-in cards.
   */
  app.post("/classes/:id/students", { preHandler: app.requirePerm("student:manage", "student:reset_credentials") }, async (req, reply) => {
    const a = app.requireAuth(req);
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const body = z.object({
      students: z.array(z.object({
        displayName: z.string().trim().min(1).max(120),
        username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{2,32}$/),
        password: z.string().optional(),
      })).min(1).max(500),
    }).parse(req.body);
    const prepared = await Promise.all(body.students.map(async (s) => {
      if (s.password && !studentSecretOk(s.password)) throw badRequest("weak_password", { username: s.username });
      const secret = s.password ?? pin();
      return { ...s, id: randomUUID(), secret, hash: await hashPassword(secret), generated: !s.password };
    }));
    const created = await app.tx(req, async (tx) => {
      await assertManages(tx, a, id);
      for (const s of prepared) {
        // No RETURNING: the new user only becomes visible under RLS once the membership exists.
        await tx.query("INSERT INTO users (id, display_name, password_hash, is_minor, must_change_password) VALUES ($1,$2,$3,true,$4)",
          [s.id, s.displayName, s.hash, s.generated]);
        await tx.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'student')", [a.orgId, s.id]);
        await tx.query("INSERT INTO class_members (class_id, user_id, org_id, role, username) VALUES ($1,$2,$3,'student',$4)", [id, s.id, a.orgId, s.username]);
      }
      await audit(tx, a, a.orgId, "class.students_added", id, { count: prepared.length });
      return prepared.map((s) => ({ userId: s.id, username: s.username, displayName: s.displayName, ...(s.generated ? { pin: s.secret } : {}) }));
    });
    return reply.status(201).send({ created });
  });

  app.post("/classes/:id/students/:userId/reset-credentials", { preHandler: app.requirePerm("student:reset_credentials") }, async (req) => {
    const a = app.requireAuth(req);
    const { id, userId } = z.object({ id: z.string().uuid(), userId: z.string().uuid() }).parse(req.params);
    const secret = pin();
    const h = await hashPassword(secret);
    await app.tx(req, async (tx) => {
      await assertManages(tx, a, id);
      const m = (await tx.query("SELECT 1 FROM class_members WHERE class_id = $1 AND user_id = $2 AND role = 'student'", [id, userId])).rowCount;
      if (!m) throw notFound();
      await tx.query("UPDATE users SET password_hash = $2, must_change_password = true WHERE id = $1", [userId, h]);
      await tx.query("SELECT session_revoke_user($1)", [userId]);
      await audit(tx, a, a.orgId, "student.reset_credentials", userId);
    });
    return { pin: secret };
  });
}
