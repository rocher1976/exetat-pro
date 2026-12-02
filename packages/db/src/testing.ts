/** Test helpers: reset a throwaway database and create fixtures as the owner role. */
import pg from "pg";
import { migrate } from "./migrate.js";

export const TEST_OWNER_URL = process.env.TEST_DATABASE_OWNER_URL ?? "postgres://exetat_owner:exetat_owner@localhost:5432/exetat_test";
export const TEST_APP_URL = process.env.TEST_DATABASE_URL ?? "postgres://exetat_app:exetat_app@localhost:5432/exetat_test";

export async function resetTestDb(): Promise<void> {
  const c = new pg.Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  await c.query("DROP SCHEMA IF EXISTS app_private CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
  await migrate(TEST_OWNER_URL, () => {});
}

/** Run SQL as the schema owner (bypasses RLS) — for fixtures only. */
export async function asOwner<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: TEST_OWNER_URL });
  await c.connect();
  try { return await fn(c); } finally { await c.end(); }
}

export interface Fixture {
  orgA: string; orgB: string;
  adminA: string; teacherA: string; studentA1: string; studentA2: string;
  teacherB: string; studentB1: string;
  author: string; reviewer: string; superAdmin: string;
  classA: string; classB: string;
}

export async function seedFixture(): Promise<Fixture> {
  return asOwner(async (c) => {
    const one = async (sql: string, p: unknown[] = []) => (await c.query(sql, p)).rows[0].id as string;
    const org = (slug: string) => one("INSERT INTO organizations (name, slug, kind) VALUES ($1, $1, 'school') RETURNING id", [slug]);
    const user = (name: string, email: string | null) => one("INSERT INTO users (display_name, email) VALUES ($1, $2) RETURNING id", [name, email]);
    const member = (o: string, u: string, role: string) => c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,$3)", [o, u, role]);
    const orgA = await org("ecole-a"), orgB = await org("ecole-b");
    const f = {
      orgA, orgB,
      adminA: await user("Admin A", "admin-a@test.cd"),
      teacherA: await user("Prof A", "prof-a@test.cd"),
      studentA1: await user("Élève A1", null),
      studentA2: await user("Élève A2", null),
      teacherB: await user("Prof B", "prof-b@test.cd"),
      studentB1: await user("Élève B1", null),
      author: await user("Auteur", "auteur@test.cd"),
      reviewer: await user("Relecteur", "relecteur@test.cd"),
      superAdmin: await user("Super", "super@test.cd"),
      classA: "", classB: "",
    };
    await member(orgA, f.adminA, "org_admin"); await member(orgA, f.teacherA, "teacher");
    await member(orgA, f.studentA1, "student"); await member(orgA, f.studentA2, "student");
    await member(orgB, f.teacherB, "teacher"); await member(orgB, f.studentB1, "student");
    await c.query("INSERT INTO platform_roles VALUES ($1,'content_author'), ($2,'content_reviewer'), ($3,'super_admin')", [f.author, f.reviewer, f.superAdmin]);
    f.classA = await one("INSERT INTO classes (org_id, name, code, academic_year) VALUES ($1,'4e Sci A','AAAAAA','2026-2027') RETURNING id", [orgA]);
    f.classB = await one("INSERT INTO classes (org_id, name, code, academic_year) VALUES ($1,'4e Sci B','BBBBBB','2026-2027') RETURNING id", [orgB]);
    await c.query("INSERT INTO class_members (class_id, user_id, org_id, role, username) VALUES ($1,$2,$3,'student','a1'), ($1,$4,$3,'student','a2'), ($1,$5,$3,'teacher',NULL)", [f.classA, f.studentA1, orgA, f.studentA2, f.teacherA]);
    await c.query("INSERT INTO class_members (class_id, user_id, org_id, role, username) VALUES ($1,$2,$3,'student','b1')", [f.classB, f.studentB1, orgB]);
    return f;
  });
}
