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
