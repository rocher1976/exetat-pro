/**
 * Role → permission map. Permissions are checked server-side on every route
 * (docs/adr/0007-rbac.md). RLS independently enforces tenancy underneath.
 */
export const PERMISSIONS = [
  "org:manage", "org:reports",
  "class:read", "class:write", "student:manage", "student:reset_credentials",
  "curriculum:read", "curriculum:write",
  "question:read_drafts", "question:create", "question:edit", "question:submit",
  "question:review", "question:retire", "question:create_private", "question:review_private",
  "practice:take", "question:report",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const ALL = new Set<Permission>(PERMISSIONS);

export const PLATFORM_ROLE_PERMS: Record<string, Permission[]> = {
  super_admin: [...ALL],
  content_author: ["curriculum:read", "question:read_drafts", "question:create", "question:edit", "question:submit"],
  content_reviewer: ["curriculum:read", "question:read_drafts", "question:review", "question:retire"],
};

export const ORG_ROLE_PERMS: Record<string, Permission[]> = {
  org_admin: ["org:manage", "org:reports", "class:read", "class:write", "student:manage", "student:reset_credentials",
    "curriculum:read", "question:create_private", "question:review_private", "question:read_drafts", "practice:take", "question:report"],
  teacher: ["class:read", "student:reset_credentials", "curriculum:read", "question:create_private", "question:review_private",
    "question:read_drafts", "practice:take", "question:report"],
  student: ["curriculum:read", "practice:take", "question:report"],
  parent: ["curriculum:read"],
};

export function permissionsFor(platformRoles: string[], orgRoles: string[]): Set<Permission> {
  const out = new Set<Permission>();
  for (const r of platformRoles) PLATFORM_ROLE_PERMS[r]?.forEach((p) => out.add(p));
  for (const r of orgRoles) ORG_ROLE_PERMS[r]?.forEach((p) => out.add(p));
  return out;
}
