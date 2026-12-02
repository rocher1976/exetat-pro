# 0002 — Tenant isolation with PostgreSQL Row-Level Security

**Context.** Schools must never see each other's students, classes, attempts or private questions. Route-level checks alone fail open when a developer forgets a `WHERE org_id = …`.

**Decision.**
- Two roles. `exetat_owner` owns the schema and runs migrations. `exetat_app` is used by the API, owns nothing and has `NOBYPASSRLS`, so RLS always applies to it.
- RLS is enabled on **every** table in `public`. A test fails if any table lacks it.
- Each request runs in one transaction that sets `app.user_id` and `app.org_id` with `set_config(…, true)` (transaction-local, so pooled connections never leak context).
- `app_org_id()` (SECURITY DEFINER, pinned `search_path`) only returns the org if the user is really a member of it, or is a super admin. Forging the org id alone gives access to nothing.
- Within a tenant, students see only their own attempts and responses. Drafts are hidden from students. The global bank (`org_id IS NULL`) is readable by anyone signed in, but only content staff can write to it.
- Credentials and sessions are reachable only through SECURITY DEFINER functions (`auth_*`, `session_*`). The `app_private` schema is invisible to the app role.
- Database invariants back up the API: published versions are immutable (trigger), status transitions are whitelisted, `reviewed_by <> author_id`, and there is at most one published version per question.

**Alternatives.** A tenant-scoped repository layer only (weaker, because it's a convention). Schema-per-tenant (migrations and analytics get painful across hundreds of schools).

**Consequences.** Defence in depth. Policies use `(SELECT fn())` so they're evaluated once per query. Inserting a user requires a known id and no `RETURNING` until the membership exists. Proven by `packages/db/test/rls.test.ts`.
