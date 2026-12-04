/** End-to-end API tests: real Postgres (RLS on), real auth, Fastify inject. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createPool, type Db } from "@exetat/db";
import { asOwner, resetTestDb, seedFixture, TEST_APP_URL, type Fixture } from "@exetat/db/testing";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";

let app: Awaited<ReturnType<typeof buildApp>>;
let db: Db;
let f: Fixture;
const PW = "correct horse battery";
const ORIGIN = "http://localhost:5173";

async function login(email: string, password = PW) {
  const r = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password }, headers: { origin: ORIGIN } });
  expect(r.statusCode, r.body).toBe(200);
  return String(r.headers["set-cookie"]).split(";")[0]!;
}
const call = (cookie: string, method: "GET" | "POST" | "PUT", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: { cookie, origin: ORIGIN } });

const doc = (text: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });
let objId: string, objPhys: string, topicId: string;

beforeAll(async () => {
  await resetTestDb();
  f = await seedFixture();
  const h = await hashPassword(PW);
  await asOwner((c) => c.query("UPDATE users SET password_hash = $1", [h]));
  db = createPool(TEST_APP_URL, 5);
  app = await buildApp({ DATABASE_URL: TEST_APP_URL, PORT: 0, WEB_ORIGIN: ORIGIN, NODE_ENV: "test", SESSION_TTL_HOURS: 1 }, db);
});
afterAll(async () => { await app?.close(); await db?.end(); });

describe("auth", () => {
  it("rejects bad credentials without revealing which part was wrong", async () => {
    const a = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "nobody@test.cd", password: "x" } });
    const b = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "prof-a@test.cd", password: "wrong" } });
    expect([a.statusCode, b.statusCode]).toEqual([401, 401]);
    expect(a.json()).toEqual(b.json());
  });
  it("student signs in with class code + username + PIN", async () => {
    const r = await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "aaaaaa", username: "A1", password: PW } });
    expect(r.statusCode).toBe(200);
    const me = await app.inject({ method: "GET", url: "/me", headers: { cookie: String(r.headers["set-cookie"]).split(";")[0]! } });
    expect(me.json().activeOrgId).toBe(f.orgA);
    expect(me.json().permissions).toContain("practice:take");
    expect(me.json().permissions).not.toContain("question:create");
  });
  it("throttles brute force per account without locking out classmates on the same IP", async () => {
    let last = 0;
    for (let i = 0; i < 11; i++) {
      last = (await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "AAAAAA", username: "a2", password: "000000" } })).statusCode;
    }
    expect(last).toBe(429);
    const other = await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "BBBBBB", username: "b1", password: PW } });
    expect(other.statusCode).toBe(200);
  });
  it("blocks cross-site state changes", async () => {
    const r = await app.inject({ method: "POST", url: "/auth/logout", headers: { origin: "https://evil.example" } });
    expect(r.statusCode).toBe(403);
  });
  it("cannot switch to an org you don't belong to", async () => {
    const c = await login("prof-a@test.cd");
    expect((await call(c, "POST", "/me/org", { orgId: f.orgB })).statusCode).toBe(400);
  });
});

describe("curriculum", () => {
  it("only super admins import; import is idempotent and round-trips", async () => {
    const file = JSON.parse(await readFile(new URL("../../../packages/db/seed/sample-curriculum.json", import.meta.url), "utf8"));
    const author = await login("auteur@test.cd");
    expect((await call(author, "POST", "/curriculum/import", file)).statusCode).toBe(403);
    const sa = await login("super@test.cd");
    const r1 = await call(sa, "POST", "/curriculum/import", file);
    expect(r1.statusCode, r1.body).toBe(200);
    const r2 = await call(sa, "POST", "/curriculum/import", file);
    expect(r2.json().created).toBe(0);
    const exp = await call(sa, "GET", `/curriculum/frameworks/${r1.json().frameworkId}/export`);
    expect(exp.json().subjects.map((s: any) => s.code)).toEqual(["MATH", "PHYS", "CHIM"]);
    expect(exp.json().tracks.find((t: any) => t.code === "SCI-MP").subjects).toContainEqual({ subject: "MATH", coefficient: 6 });
    const nodes = (await call(sa, "GET", `/curriculum/frameworks/${r1.json().frameworkId}/nodes`)).json().nodes;
    objId = nodes.find((n: any) => n.code === "CHIM.4H.ACI.01").id;
    objPhys = nodes.find((n: any) => n.code === "PHYS.4H.MEC.01").id;
    topicId = nodes.find((n: any) => n.code === "CHIM.4H.ACI.PH").id;
  });
  it("rejects malformed import with a report", async () => {
    const sa = await login("super@test.cd");
    const r = await call(sa, "POST", "/curriculum/import", { format: "exetat.curriculum/v1", framework: { code: "X", title: { fr: "x" } },
      tracks: [{ code: "T", title: { fr: "t" }, subjects: [{ subject: "NOPE" }] }] });
    expect(r.statusCode).toBe(400);
    expect(r.json().details[0]).toMatch(/unknown subject NOPE/);
  });
});

describe("question lifecycle → practice", () => {
  let qid: string;
  const mcq = {
    type: "single_choice",
    stem: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "[SAMPLE] Lequel est un acide fort ? " }, { type: "chem", formula: "?" }] }] },
    config: { options: [
      { id: "A", content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "chem", formula: "CH3COOH" }] }] }, feedback: doc("Acide faible : dissociation partielle.") },
      { id: "B", content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "chem", formula: "HCl" }] }] } },
      { id: "C", content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "chem", formula: "NH3" }] }] } },
    ], correct: "B" },
    explanation: doc("HCl se dissocie totalement dans l'eau."),
    source: { kind: "AUTHORED" },
  };

  it("validates content and rejects unsafe nodes", async () => {
    const author = await login("auteur@test.cd");
    const bad = await call(author, "POST", "/questions", { ...mcq, config: { ...mcq.config, correct: "Z" }, objectives: [{ id: objId }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().details).toContain("correct option id does not exist");
    const html = await call(author, "POST", "/questions", { ...mcq, stem: { type: "doc", content: [{ type: "html", html: "<img onerror=x>" }] } });
    expect(html.statusCode).toBe(400);
  });

  it("students cannot author", async () => {
    const r = await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "AAAAAA", username: "a1", password: PW } });
    const c = String(r.headers["set-cookie"]).split(";")[0]!;
    expect((await call(c, "POST", "/questions", { ...mcq, objectives: [{ id: objId }] })).statusCode).toBe(403);
  });

  it("author creates → submits; author cannot self-approve; reviewer publishes", async () => {
    const author = await login("auteur@test.cd");
    const created = await call(author, "POST", "/questions", { ...mcq, objectives: [{ id: objId, primary: true }] });
    expect(created.statusCode, created.body).toBe(201);
    qid = created.json().id;
    const dup = await call(author, "POST", "/questions", { ...mcq, objectives: [{ id: objId }] });
    expect(dup.json().duplicates[0].question_id).toBe(qid);

    expect((await call(author, "POST", `/questions/${qid}/submit`)).statusCode).toBe(200);
    expect((await call(author, "POST", `/questions/${qid}/review`, { decision: "approve" })).statusCode).toBe(403);
    const rev = await login("relecteur@test.cd");
    expect((await call(rev, "POST", `/questions/${qid}/review`, { decision: "approve" })).statusCode).toBe(200);
  });

  it("editing a published question creates a new immutable version", async () => {
    const author = await login("auteur@test.cd");
    const r = await call(author, "PUT", `/questions/${qid}/draft`, { ...mcq, explanation: doc("HCl est un acide fort : dissociation totale."), objectives: [{ id: objId }] });
    expect(r.json()).toMatchObject({ versionNo: 2, newVersion: true });
    const q = (await call(author, "GET", `/questions/${qid}`)).json();
    expect(q.versions.map((v: any) => [v.version_no, v.status])).toEqual([[2, "DRAFT"], [1, "PUBLISHED"]]);
  });

  it("student practises: no key leaks before answering; scored server-side; resources offered", async () => {
    await asOwner(async (c) => {
      const r = (await c.query(`INSERT INTO resources (kind, title, url, is_sample) VALUES ('lesson', '{"fr":"[SAMPLE] Les acides forts"}', 'https://example.org/acides', true) RETURNING id`)).rows[0].id;
      await c.query("INSERT INTO resource_objectives (resource_id, objective_id) VALUES ($1,$2)", [r, objId]);
    });
    const s = await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "AAAAAA", username: "a1", password: PW } });
    const c = String(s.headers["set-cookie"]).split(";")[0]!;
    const at = await call(c, "POST", "/practice/attempts", { nodeId: topicId });
    expect(at.statusCode, at.body).toBe(201);
    const next = await call(c, "GET", `/practice/attempts/${at.json().id}/next`);
    const item = next.json().item;
    expect(JSON.stringify(item)).not.toMatch(/correct|feedback|dissocie/);
    expect(item.config.options.map((o: any) => o.id).sort()).toEqual(["A", "B", "C"]);

    const clientId = randomUUID();
    const wrong = await call(c, "POST", `/practice/attempts/${at.json().id}/responses`, { versionId: item.versionId, clientId, response: { choice: "A" } });
    expect(wrong.json()).toMatchObject({ correct: false, fraction: 0, replay: false });
    expect(wrong.json().optionFeedback[0].id).toBe("A");
    expect(wrong.json().resources[0].title.fr).toBe("[SAMPLE] Les acides forts");
    // Offline re-sync of the same answer is idempotent, even if the payload is tampered with.
    const again = await call(c, "POST", `/practice/attempts/${at.json().id}/responses`, { versionId: item.versionId, clientId, response: { choice: "B" } });
    expect(again.json()).toMatchObject({ correct: false, replay: true });
    expect((await call(c, "GET", `/practice/attempts/${at.json().id}/next`)).json()).toEqual({ done: true });
  });

  it("students of another org cannot use someone else's attempt", async () => {
    const s = await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "BBBBBB", username: "b1", password: PW } });
    const c = String(s.headers["set-cookie"]).split(";")[0]!;
    const at = (await asOwner((o) => o.query("SELECT id FROM attempts LIMIT 1"))).rows[0].id;
    expect((await call(c, "GET", `/practice/attempts/${at}/next`)).statusCode).toBe(404);
  });
});

describe("classes", () => {
  it("teacher adds students (PINs returned once) and resets credentials", async () => {
    const t = await login("prof-a@test.cd");
    const r = await call(t, "POST", `/classes/${f.classA}/students`, { students: [{ displayName: "Mbuyi K.", username: "mbuyi.k" }] });
    expect(r.statusCode, r.body).toBe(201);
    const { pin, userId } = r.json().created[0];
    expect(pin).toMatch(/^\d{6}$/);
    const s = await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "AAAAAA", username: "mbuyi.k", password: pin } });
    expect(s.statusCode).toBe(200);
    const reset = await call(t, "POST", `/classes/${f.classA}/students/${userId}/reset-credentials`);
    expect(reset.json().pin).toMatch(/^\d{6}$/);
    // Old session revoked.
    const me = await app.inject({ method: "GET", url: "/me", headers: { cookie: String(s.headers["set-cookie"]).split(";")[0]! } });
    expect(me.statusCode).toBe(401);
  });
  it("teacher gets a class report for their class only", async () => {
    const t = await login("prof-a@test.cd");
    const ok = await call(t, "GET", `/classes/${f.classA}/report`);
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().summary.students).toBeGreaterThanOrEqual(2);
    expect(Array.isArray(ok.json().objectives)).toBe(true);
    expect((await call(t, "GET", `/classes/${f.classB}/report`)).statusCode).toBe(404);
    const s = await app.inject({ method: "POST", url: "/auth/student-login", payload: { classCode: "AAAAAA", username: "a1", password: PW } });
    const sc = String(s.headers["set-cookie"]).split(";")[0]!;
    expect((await call(sc, "GET", `/classes/${f.classA}/report`)).statusCode).toBe(403);
  });
  it("teacher cannot manage another org's class", async () => {
    const t = await login("prof-a@test.cd");
    const r = await call(t, "POST", `/classes/${f.classB}/students`, { students: [{ displayName: "X", username: "xx" }] });
    expect(r.statusCode).toBe(404);
  });
});
