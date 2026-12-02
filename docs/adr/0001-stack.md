# 0001 — Technology stack

**Context.** We're building a multi-tenant product for schools in the DRC. Most students use low-end Android phones on expensive, unreliable data. The team needs boring, well-supported tools.

**Decision.**
- **TypeScript everywhere** (Node 22 LTS), as a **pnpm monorepo**: `apps/api`, `apps/web`, `packages/content` (shared content model + scoring), `packages/db` (migrations, seed, importers).
- **PostgreSQL 16** as the only datastore, using JSONB for rich content, `pg_trgm` for near-duplicate search, and RLS for tenancy.
- **Fastify 5** for the API, with **zod** validation at every boundary. Data access is **SQL-first with `pg`**: parameterised queries only, with no ORM.
- **React 19 + Vite** for a PWA front end.
- **Vitest** for unit tests, plus integration tests against a real Postgres.

**Alternatives.**
- Prisma: transaction-scoped `set_config` for RLS is awkward, and it adds a heavy engine binary.
- Drizzle or Kysely: viable. We can adopt Kysely later for typed queries without changing the schema.
- NestJS: more ceremony than we need.
- Next.js: SSR adds a server tier, while the offline PWA wants static assets.
- MongoDB (legacy): no RLS and weak relational integrity for curriculum and attempts.

**Consequences.** One language and one database keep operations simple. SQL is explicit and reviewable. The cost is that we must write typed row mappings ourselves.
