import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { withContext } from "@exetat/db";
import { verifyPassword } from "../auth/password.js";
import { SESSION_COOKIE, newToken, tokenHash } from "../auth/session.js";
import { HttpError, badRequest } from "../errors.js";

/**
 * Brute-force protection keyed by IP *and* account: a whole school lab often shares one NAT IP,
 * so an IP-only limit would lock out every student in the room.
 */
const loginLimit = {
  config: {
    rateLimit: {
      max: 10, timeWindow: "5 minutes", hook: "preHandler" as const,
      keyGenerator: (req: FastifyRequest) => {
        const b = (req.body ?? {}) as Record<string, unknown>;
        const who = String(b.email ?? `${b.classCode}/${b.username}`).toLowerCase().slice(0, 200);
        return `login:${req.ip}:${who}`;
      },
    },
  },
};

export async function authRoutes(app: FastifyInstance) {
  const ttlHours = app.config.SESSION_TTL_HOURS;

  async function startSession(reply: FastifyReply, userId: string, orgId: string | null) {
    const token = newToken();
    await app.db.query("SELECT session_create($1, $2, $3, make_interval(hours => $4))", [userId, orgId, tokenHash(token), ttlHours]);
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: "lax", path: "/", secure: app.config.NODE_ENV === "production", maxAge: ttlHours * 3600,
    });
    return token;
  }
  const invalid = () => new HttpError(401, "invalid_credentials");

  /** Staff / teacher / adult sign-in with email + password. */
  app.post("/auth/login", loginLimit, async (req, reply) => {
    const body = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(128) }).parse(req.body);
    const u = (await app.db.query("SELECT * FROM auth_find_user_by_email($1)", [body.email])).rows[0];
    const ok = await verifyPassword(u?.password_hash, body.password);
    if (!u || !ok || u.disabled) throw invalid();
    // Default active org: first membership (users with several can switch via POST /me/org).
    const org = await withContext(app.db, { userId: u.user_id, orgId: null }, async (tx) =>
      (await tx.query("SELECT org_id FROM memberships WHERE user_id = $1 ORDER BY created_at LIMIT 1", [u.user_id])).rows[0]?.org_id ?? null);
    await startSession(reply, u.user_id, org);
    return { ok: true };
  });

  /** Student sign-in without email: class code + username + PIN/password. */
  app.post("/auth/student-login", loginLimit, async (req, reply) => {
    const body = z.object({
      classCode: z.string().trim().regex(/^[A-Za-z2-9]{6}$/),
      username: z.string().trim().min(2).max(32),
      password: z.string().min(1).max(128),
    }).parse(req.body);
    const u = (await app.db.query("SELECT * FROM auth_find_student($1, $2)", [body.classCode, body.username])).rows[0];
    const ok = await verifyPassword(u?.password_hash, body.password);
    if (!u || !ok || u.disabled) throw invalid();
    await startSession(reply, u.user_id, u.org_id);
    return { ok: true };
  });

  app.post("/auth/logout", async (req, reply) => {
    if (req.auth) await app.db.query("SELECT session_delete($1)", [req.auth.tokenHash]);
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/me", async (req) => {
    const a = app.requireAuth(req);
    return app.tx(req, async (tx) => {
      const user = (await tx.query("SELECT id, display_name, email, locale, must_change_password FROM users WHERE id = $1", [a.userId])).rows[0];
      const orgs = (await tx.query(
        `SELECT o.id, o.name, array_agg(m.role) AS roles FROM memberships m JOIN organizations o ON o.id = m.org_id
         WHERE m.user_id = $1 GROUP BY o.id, o.name ORDER BY o.name`, [a.userId])).rows;
      return { user, activeOrgId: a.orgId, orgs, platformRoles: a.platformRoles, permissions: [...a.perms].sort() };
    });
  });

  app.post("/me/org", async (req) => {
    const a = app.requireAuth(req);
    const { orgId } = z.object({ orgId: z.string().uuid() }).parse(req.body);
    const ok = (await app.db.query("SELECT session_set_org($1, $2) AS ok", [a.tokenHash, orgId])).rows[0].ok;
    if (!ok) throw badRequest("not_a_member");
    return { ok: true };
  });
}
