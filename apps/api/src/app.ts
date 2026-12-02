import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import helmet from "@fastify/helmet";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { ZodError } from "zod";
import { withContext, type Db, type Tx } from "@exetat/db";
import type { Config } from "./config.js";
import { HttpError, forbidden, unauthorized } from "./errors.js";
import { permissionsFor, type Permission } from "./rbac.js";
import { SESSION_COOKIE, tokenHash } from "./auth/session.js";
import { authRoutes } from "./routes/auth.js";
import { curriculumRoutes } from "./routes/curriculum.js";
import { questionRoutes } from "./routes/questions.js";
import { practiceRoutes } from "./routes/practice.js";
import { classRoutes } from "./routes/classes.js";

export interface Auth {
  userId: string;
  orgId: string | null;
  platformRoles: string[];
  orgRoles: string[];
  perms: Set<Permission>;
  tokenHash: Buffer;
}

declare module "fastify" {
  interface FastifyRequest { auth: Auth | null }
  interface FastifyInstance {
    db: Db;
    config: Config;
    /** Run a DB transaction in the caller's RLS context. */
    tx: <T>(req: FastifyRequest, fn: (tx: Tx) => Promise<T>) => Promise<T>;
    requireAuth: (req: FastifyRequest) => Auth;
    requirePerm: (...perms: Permission[]) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
}

export async function buildApp(config: Config, db: Db) {
  const app = Fastify({
    logger: config.NODE_ENV === "test" ? false : { redact: ["req.headers.cookie", "req.headers.authorization"] },
    bodyLimit: 2 * 1024 * 1024,
    trustProxy: true,
  });
  app.decorate("db", db);
  app.decorate("config", config);
  app.decorateRequest("auth", null);

  await app.register(helmet, { contentSecurityPolicy: false }); // API serves JSON only; the web app sets its own CSP
  await app.register(cors, { origin: config.WEB_ORIGIN, credentials: true });
  await app.register(cookie);
  // Per-session when signed in, else per-IP with a ceiling sized for a shared school connection.
  await app.register(rateLimit, {
    max: (req) => (/exetat_sid=/.test(req.headers.cookie ?? "") ? 300 : 1500), timeWindow: "1 minute",
    keyGenerator: (req) => /exetat_sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1]?.slice(0, 16) ?? req.ip,
  });

  // CSRF defence: state-changing requests must come from our web origin (cookies are also SameSite=Lax).
  app.addHook("onRequest", async (req) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return;
    const origin = req.headers.origin;
    if (origin && origin !== config.WEB_ORIGIN) throw forbidden("bad_origin");
  });

  // Resolve session → user, active org, roles, permissions.
  app.addHook("preHandler", async (req) => {
    const token = req.cookies[SESSION_COOKIE] ?? req.headers.authorization?.replace(/^Bearer /, "");
    if (!token) return;
    const th = tokenHash(token);
    const s = (await db.query("SELECT * FROM session_resolve($1)", [th])).rows[0];
    if (!s) return;
    const roles = await withContext(db, { userId: s.user_id, orgId: s.org_id }, async (tx) => {
      const p = await tx.query("SELECT role FROM platform_roles WHERE user_id = $1", [s.user_id]);
      const o = s.org_id ? await tx.query("SELECT role FROM memberships WHERE user_id = $1 AND org_id = $2", [s.user_id, s.org_id]) : { rows: [] };
      return { platform: p.rows.map((r) => r.role as string), org: o.rows.map((r) => r.role as string) };
    });
    req.auth = { userId: s.user_id, orgId: s.org_id, platformRoles: roles.platform, orgRoles: roles.org,
      perms: permissionsFor(roles.platform, roles.org), tokenHash: th };
  });

  app.decorate("requireAuth", (req: FastifyRequest) => { if (!req.auth) throw unauthorized(); return req.auth; });
  app.decorate("requirePerm", (...perms: Permission[]) => async (req: FastifyRequest) => {
    const a = app.requireAuth(req);
    if (!perms.some((p) => a.perms.has(p))) throw forbidden("missing_permission");
  });
  app.decorate("tx", <T>(req: FastifyRequest, fn: (tx: Tx) => Promise<T>) =>
    withContext(db, { userId: req.auth?.userId ?? null, orgId: req.auth?.orgId ?? null }, fn));

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, details: err.details });
    if (err instanceof ZodError) return reply.status(400).send({ error: "validation_failed", details: err.issues });
    const e = err as { statusCode?: number; code?: string; message: string };
    if (e.statusCode === 429) return reply.status(429).send({ error: "rate_limited" });
    if (e.code === "42501" || /row-level security/.test(e.message)) return reply.status(403).send({ error: "forbidden" });
    if (e.code === "23505") return reply.status(409).send({ error: "conflict" });
    if (e.code === "23514") return reply.status(409).send({ error: "invariant_violation" });
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.code ?? "bad_request", details: (e as { details?: unknown }).details });
    req.log.error(err);
    return reply.status(500).send({ error: "internal" });
  });

  app.get("/health", async () => ({ ok: true }));
  await app.register(authRoutes);
  await app.register(curriculumRoutes);
  await app.register(questionRoutes);
  await app.register(practiceRoutes);
  await app.register(classRoutes);
  return app;
}
