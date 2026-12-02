/**
 * Proves tenant isolation and content-lifecycle rules are enforced by the database itself,
 * independent of any route handler. Every query here runs as the non-owner app role.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, withContext, type Db } from "../src/index.js";
import { asOwner, resetTestDb, seedFixture, TEST_APP_URL, type Fixture } from "../src/testing.js";

let db: Db;
let f: Fixture;
const as = <T>(userId: string | null, orgId: string | null, fn: Parameters<typeof withContext<T>>[2]) => withContext(db, { userId, orgId }, fn);
const rows = async (userId: string | null, orgId: string | null, sql: string, p: unknown[] = []) =>
  as(userId, orgId, async (tx) => (await tx.query(sql, p)).rows);

let globalDraft: string, globalPublished: string, privateQ: string;

beforeAll(async () => {
  await resetTestDb();
  f = await seedFixture();
  db = createPool(TEST_APP_URL, 4);
  // Content fixtures, created as owner.
  await asOwner(async (c) => {
    const q = async (org: string | null, status: string, reviewer: string | null) => {
      const qid = (await c.query("INSERT INTO questions (org_id) VALUES ($1) RETURNING id", [org])).rows[0].id;
      const v = (await c.query(
        `INSERT INTO question_versions (question_id, org_id, version_no, status, type, stem, config, content_hash, author_id, reviewed_by)
         VALUES ($1,$2,1,$3,'true_false','{"type":"doc","content":[]}','{"correct":true}','h',$4,$5) RETURNING id`,
        [qid, org, status, f.author, reviewer])).rows[0].id;
      return v as string;
    };
    globalDraft = await q(null, "DRAFT", null);
    globalPublished = await q(null, "PUBLISHED", f.reviewer);
    privateQ = await q(f.orgA, "PUBLISHED", f.reviewer);
    await c.query("INSERT INTO attempts (org_id, user_id, mode) VALUES ($1,$2,'practice'), ($1,$3,'practice'), ($4,$5,'practice')",
      [f.orgA, f.studentA1, f.studentA2, f.orgB, f.studentB1]);
  });
});
afterAll(async () => { await db?.end(); });

describe("schema hygiene", () => {
  it("every table in public has RLS enabled", async () => {
    const bad = await asOwner(async (c) => (await c.query(
      "SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND NOT relrowsecurity")).rows);
    expect(bad).toEqual([]);
  });
  it("app role cannot read sessions or bypass RLS", async () => {
    await expect(rows(f.adminA, f.orgA, "SELECT * FROM app_private.sessions")).rejects.toThrow(/permission denied/);
    const r = await asOwner(async (c) => (await c.query("SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname='exetat_app'")).rows[0]);
    expect(r).toEqual({ rolbypassrls: false, rolsuper: false });
  });
  it("audit log is append-only for the app", async () => {
    await expect(rows(f.adminA, f.orgA, "DELETE FROM audit_log")).rejects.toThrow(/permission denied/);
  });
});

describe("tenant isolation", () => {
  it("no context sees nothing", async () => {
    expect(await rows(null, null, "SELECT id FROM organizations")).toEqual([]);
    expect(await rows(null, null, "SELECT id FROM classes")).toEqual([]);
    expect(await rows(null, null, "SELECT id FROM curriculum_nodes")).toEqual([]);
  });
  it("teacher in A sees only A's classes and users", async () => {
    const cls = await rows(f.teacherA, f.orgA, "SELECT id FROM classes");
    expect(cls.map((r) => r.id)).toEqual([f.classA]);
    const users = (await rows(f.teacherA, f.orgA, "SELECT id FROM users")).map((r) => r.id);
    expect(users).toContain(f.studentA1);
    expect(users).not.toContain(f.studentB1);
    expect(users).not.toContain(f.teacherB);
  });
  it("forging app.org_id for a foreign org yields nothing", async () => {
    expect(await rows(f.teacherA, f.orgB, "SELECT id FROM classes")).toEqual([]);
    expect(await rows(f.teacherA, f.orgB, "SELECT id FROM attempts")).toEqual([]);
    await expect(rows(f.teacherA, f.orgB, "INSERT INTO classes (org_id, name, code, academic_year) VALUES ($1,'x','XXXXXX','2026')", [f.orgB]))
      .rejects.toThrow(/row-level security/);
  });
  it("cannot write a row into another tenant even from a valid context", async () => {
    await expect(rows(f.teacherA, f.orgA, "INSERT INTO classes (org_id, name, code, academic_year) VALUES ($1,'x','YYYYYY','2026')", [f.orgB]))
      .rejects.toThrow(/row-level security/);
    const upd = await rows(f.adminA, f.orgA, "UPDATE classes SET name='pwned' WHERE id=$1 RETURNING id", [f.classB]);
    expect(upd).toEqual([]);
  });
  it("org-private questions are invisible to other orgs", async () => {
    const a = (await rows(f.studentA1, f.orgA, "SELECT id FROM question_versions")).map((r) => r.id);
    const b = (await rows(f.studentB1, f.orgB, "SELECT id FROM question_versions")).map((r) => r.id);
    expect(a).toContain(privateQ);
    expect(b).not.toContain(privateQ);
    expect(b).toContain(globalPublished);
  });
  it("super admin can act inside any org", async () => {
    expect((await rows(f.superAdmin, f.orgB, "SELECT id FROM classes")).map((r) => r.id)).toEqual([f.classB]);
  });
});

describe("within-tenant privacy", () => {
  it("students only see their own attempts; teachers see the class's", async () => {
    expect(await rows(f.studentA1, f.orgA, "SELECT user_id FROM attempts")).toEqual([{ user_id: f.studentA1 }]);
    expect((await rows(f.teacherA, f.orgA, "SELECT user_id FROM attempts")).length).toBe(2);
  });
  it("students cannot insert attempts for someone else", async () => {
    await expect(rows(f.studentA1, f.orgA, "INSERT INTO attempts (org_id, user_id, mode) VALUES ($1,$2,'practice')", [f.orgA, f.studentA2]))
      .rejects.toThrow(/row-level security/);
  });
  it("students cannot see drafts; content staff can", async () => {
    expect((await rows(f.studentA1, f.orgA, "SELECT id FROM question_versions")).map((r) => r.id)).not.toContain(globalDraft);
    expect((await rows(f.author, null, "SELECT id FROM question_versions")).map((r) => r.id)).toContain(globalDraft);
  });
  it("students cannot write to the global bank", async () => {
    await expect(rows(f.studentA1, f.orgA, "INSERT INTO questions (org_id) VALUES (NULL)")).rejects.toThrow(/row-level security/);
  });
});

describe("question lifecycle invariants", () => {
  it("published versions are immutable", async () => {
    await expect(rows(f.author, null, "UPDATE question_versions SET stem='{}' WHERE id=$1", [globalPublished])).rejects.toThrow(/immutable/);
  });
  it("authors cannot approve their own work", async () => {
    await rows(f.author, null, "UPDATE question_versions SET status='IN_REVIEW' WHERE id=$1", [globalDraft]);
    await expect(rows(f.author, null, "UPDATE question_versions SET status='PUBLISHED', reviewed_by=$2 WHERE id=$1", [globalDraft, f.author]))
      .rejects.toThrow(/check constraint/);
  });
  it("publishing requires a reviewer and a valid transition", async () => {
    await expect(rows(f.reviewer, null, "UPDATE question_versions SET status='PUBLISHED' WHERE id=$1", [globalDraft])).rejects.toThrow(/reviewer/);
    await expect(rows(f.reviewer, null, "UPDATE question_versions SET status='DRAFT' WHERE id=$1", [globalPublished])).rejects.toThrow(/invalid status/);
  });
});
