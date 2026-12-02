# 0007 — Authentication and RBAC

**Decision.**
- **Sessions:** 256-bit random opaque tokens in an `HttpOnly`, `SameSite=Lax` cookie (`Secure` in production). Only the SHA-256 is stored. Sessions are revocable, for example when a teacher resets a PIN.
- **Passwords:** argon2id with the OWASP baseline settings. Timing is equalised for unknown accounts.
- **Students without email** sign in with class code (6 characters, no 0/O/1/I) + username + PIN. Teachers can bulk-create students (PINs are shown once) and reset credentials.
- **Brute force:** login is rate-limited per IP + account. An IP-only limit would lock out a whole school lab behind one NAT. The general limit is per session.
- **CSRF:** SameSite cookies plus an Origin check on every state-changing request.
- **RBAC:** permission strings are defined in code (`apps/api/src/rbac.ts`). Platform roles (super_admin, content_author, content_reviewer) and org roles (org_admin, teacher, student, parent) map to permissions, which are checked on every route. RLS enforces tenancy underneath.

**Alternatives.** JWTs (hard to revoke). A hosted identity provider (needs email or phone, adds cost and data residency questions for minors). Either can be added later for staff SSO.
