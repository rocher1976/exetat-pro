/**
 * [DÉMO] Builds the complete demo database from generated data only.
 *   pnpm db:demo     (DESTRUCTIVE: resets the database first; refuses to run in production)
 * Every school, person, question and answer is fictional. See docs/demo.md.
 */
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { hash } from "@node-rs/argon2";
import { importCurriculum } from "../curriculum.js";
import { migrate } from "../migrate.js";
import { insertGlobalQuestion, type NewQuestion } from "../question-insert.js";
import { generateTemplateQuestions, rng, type Rng } from "./templates.js";
import { toNewQuestion, type AuthoredFile } from "./authored.js";
import { richInline } from "../legacy-import.js";
import { gauss, itemParams, simulateTerm, type SimItem, type SimStudent } from "./simulate.js";

const DEMO_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../demo");
export const STAFF_PASSWORD = "exetat-demo-2026";
export const STUDENT_PIN = "123456";
const TERM = { start: new Date("2026-09-07T00:00:00Z"), end: new Date("2026-12-04T12:00:00Z"), mockWeeks: [5, 11] };

const FIRST = ["Amani", "Bénédicte", "Christian", "Divine", "Espoir", "Fiston", "Grâce", "Héritier", "Israël", "Joël", "Kevine", "Merveille",
  "Nathan", "Orly", "Patience", "Rachel", "Sarah", "Trésor", "Ursule", "Victoire", "Winner", "Yannick", "Zoé", "Dieumerci", "Gloire",
  "Junior", "Plamedi", "Exaucé", "Naomie", "Clarisse", "Benjamin", "Chancelvie", "Dorcas", "Emmanuel", "Fortunat", "Gédéon"];
const LAST = ["Mbuyi", "Kalonji", "Ilunga", "Mukendi", "Tshibangu", "Kasongo", "Ngoy", "Lukusa", "Mwamba", "Kabeya", "Nzuzi", "Makiese",
  "Lubaki", "Mbala", "Nsimba", "Kiala", "Bokungu", "Lokwa", "Mpia", "Mulumba", "Banza", "Kitenge"];
const SCHOOLS = [
  { slug: "demo-institut-bondeko", name: "[DÉMO] Institut Bondeko (Kinshasa)", mean: 0.35, engagement: 0.9, offline: 0.06 },
  { slug: "demo-lycee-mwinda", name: "[DÉMO] Lycée Mwinda (Lubumbashi)", mean: 0, engagement: 0.7, offline: 0.18 },
  { slug: "demo-complexe-tujenge", name: "[DÉMO] Complexe scolaire Tujenge (Goma)", mean: -0.3, engagement: 0.55, offline: 0.45 },
];
const CLASSES = [
  { suffix: "4e Biochimie A", track: "SCI-BC" }, { suffix: "4e Math-Physique", track: "SCI-MP" }, { suffix: "4e Biochimie B", track: "SCI-BC" },
];
const BLUEPRINTS: Record<string, { subject: string; itemCount: number }[]> = {
  "SCI-BC": [{ subject: "MATH", itemCount: 8 }, { subject: "PHYS", itemCount: 8 }, { subject: "CHIM", itemCount: 10 }, { subject: "BIO", itemCount: 10 }, { subject: "FRAN", itemCount: 8 }, { subject: "HIST", itemCount: 4 }],
  "SCI-MP": [{ subject: "MATH", itemCount: 12 }, { subject: "PHYS", itemCount: 12 }, { subject: "CHIM", itemCount: 6 }, { subject: "BIO", itemCount: 4 }, { subject: "FRAN", itemCount: 8 }, { subject: "HIST", itemCount: 4 }],
};

const docOf = (s: string) => ({ type: "doc", content: s.split(/\n{2,}/).map((p) => ({ type: "paragraph", content: richInline(p) })) });

async function resetDatabase(url: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  await c.query("DROP SCHEMA IF EXISTS app_private CASCADE; DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await c.end();
  await migrate(url, () => {});
}

/** Multi-row insert through unnest() in chunks — fast enough for ~100k rows without COPY. */
async function bulk(c: pg.ClientBase, table: string, cols: [string, string][], rows: unknown[][], chunk = 4000) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const arrays = cols.map((_, j) => part.map((r) => r[j]));
    await c.query(
      `INSERT INTO ${table} (${cols.map(([n]) => n).join(", ")}) SELECT * FROM unnest(${cols.map(([, t], j) => `$${j + 1}::${t}[]`).join(", ")})`,
      arrays);
  }
}

async function loadAuthored(): Promise<{ questions: NewQuestion[]; resources: { objective: string; title: string; body: string }[]; dropped: string[] }> {
  const dir = path.join(DEMO_DIR, "authored");
  const questions: NewQuestion[] = []; const resources: { objective: string; title: string; body: string }[] = []; const dropped: string[] = [];
  for (const f of (await readdir(dir)).filter((x) => x.endsWith(".json"))) {
    const file = JSON.parse(await readFile(path.join(dir, f), "utf8")) as AuthoredFile;
    resources.push(...(file.resources ?? []));
    if (!file.questions) continue;
    // Only items whose key was confirmed by the blind check are loaded.
    const report = JSON.parse(await readFile(path.join(dir, "reports", f), "utf8")) as { accepted: string[] };
    const ok = new Set(report.accepted);
    for (const q of file.questions) (ok.has(q.id) ? questions.push(toNewQuestion(q)) : dropped.push(q.id));
  }
  return { questions, resources, dropped };
}

export async function seedDemo(url: string, log = console.log) {
  const r: Rng = rng(20260907);
  log("→ resetting database");
  await resetDatabase(url);
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("BEGIN");
    const cur = await importCurriculum(c, JSON.parse(await readFile(path.join(DEMO_DIR, "curriculum.json"), "utf8")));
    const nodes = (await c.query("SELECT id, code, kind, parent_id FROM curriculum_nodes WHERE framework_id = $1", [cur.frameworkId])).rows;
    const byCode = new Map(nodes.map((n) => [n.code as string, n]));
    const byId = new Map(nodes.map((n) => [n.id as string, n]));
    log(`→ curriculum: ${nodes.length} nodes`);

    // Staff accounts
    const [pw, pin] = await Promise.all([hash(STAFF_PASSWORD), hash(STUDENT_PIN)]);
    const user = async (email: string | null, name: string, h: string, minor: boolean) =>
      (await c.query("INSERT INTO users (email, display_name, password_hash, is_minor) VALUES ($1,$2,$3,$4) RETURNING id", [email, name, h, minor])).rows[0].id as string;
    const admin = await user("admin@demo.exetat.dev", "[DÉMO] Administratrice plateforme", pw, false);
    const author = await user("auteur@demo.exetat.dev", "[DÉMO] Auteur", pw, false);
    const reviewer = await user("relecteur@demo.exetat.dev", "[DÉMO] Relectrice", pw, false);
    await c.query("INSERT INTO platform_roles VALUES ($1,'super_admin'),($2,'content_author'),($3,'content_reviewer')", [admin, author, reviewer]);

    // Blueprints
    const bpIds = new Map<string, string>();
    for (const [track, sections] of Object.entries(BLUEPRINTS)) {
      const id = (await c.query(
        `INSERT INTO exam_blueprints (framework_id, track_id, year, name, duration_minutes, sections, is_sample) VALUES ($1,$2,2027,$3,240,$4,true) RETURNING id`,
        [cur.frameworkId, byCode.get(track)!.id, { fr: `[DÉMO] Examen blanc ${track}`, en: `[DEMO] Mock exam ${track}` },
          JSON.stringify(sections.map((s) => ({ subjectId: byCode.get(s.subject)!.id, subject: s.subject, itemCount: s.itemCount, pointsPerItem: 1 })))])).rows[0].id;
      bpIds.set(track, id);
    }

    // Questions: code templates + blind-checked agent-written items
    const authored = await loadAuthored();
    const all = [...generateTemplateQuestions(10), ...authored.questions];
    let created = 0;
    for (const q of all) {
      const res = await insertGlobalQuestion(c, { ...q, isSample: true, frameworkCode: "RDC-DEMO" }, { authorId: author, publishWithReviewer: reviewer });
      if (res.status === "invalid") throw new Error(`invalid demo question (${q.objectiveCodes}): ${res.errors.join("; ")}`);
      if (res.status === "created") created++;
    }
    log(`→ questions: ${created} published (${authored.dropped.length} agent-written items dropped by the blind key check)`);

    // Resources
    for (const res of authored.resources) {
      const body = docOf(res.body);
      const id = (await c.query("INSERT INTO resources (kind, title, body, is_sample, created_by, approx_bytes) VALUES ('lesson',$1,$2,true,$3,$4) RETURNING id",
        [{ fr: `[DÉMO] ${res.title}` }, body, author, JSON.stringify(body).length])).rows[0].id;
      await c.query("INSERT INTO resource_objectives (resource_id, objective_id) VALUES ($1,$2)", [id, byCode.get(res.objective)!.id]);
    }
    log(`→ resources: ${authored.resources.length}`);

    // Items for the simulation
    const items: SimItem[] = (await c.query(
      `SELECT v.id, v.type, v.config, v.points, v.difficulty, qo.objective_id FROM question_versions v
       JOIN question_objectives qo ON qo.version_id = v.id AND qo.is_primary WHERE v.status = 'PUBLISHED'`)).rows.map((v) => {
      const obj = byId.get(v.objective_id)!; const topic = byId.get(obj.parent_id)!;
      const subject = obj.code.split(".")[0];
      return { versionId: v.id, type: v.type, objectiveId: v.objective_id, subject, topicId: topic.id, config: v.config,
        points: Number(v.points), difficulty: v.difficulty ?? 3, ...itemParams(r, v.type, v.difficulty ?? 3, v.config.options?.length ?? 2) };
    });
    const topicsBySubject = new Map<string, string[]>();
    for (const n of nodes.filter((x) => x.kind === "topic")) {
      const s = n.code.split(".")[0]; topicsBySubject.set(s, [...(topicsBySubject.get(s) ?? []), n.id]);
    }
    const objectives = nodes.filter((n) => n.kind === "objective");
    const coeffs = new Map<string, Record<string, number>>();
    for (const row of (await c.query("SELECT t.code AS track, s.code AS subject, ts.coefficient FROM track_subjects ts JOIN curriculum_nodes t ON t.id = ts.track_id JOIN curriculum_nodes s ON s.id = ts.subject_id")).rows) {
      coeffs.set(row.track, { ...(coeffs.get(row.track) ?? {}), [row.subject]: Number(row.coefficient) });
    }

    // Schools, classes, people
    const students: SimStudent[] = [];
    const classBlueprint = new Map<string, { id: string; sections: { subject: string; itemCount: number }[] }>();
    const accounts: string[] = [];
    for (const [si, sch] of SCHOOLS.entries()) {
      const org = (await c.query("INSERT INTO organizations (name, slug, kind, licence_seats) VALUES ($1,$2,'school',150) RETURNING id", [sch.name, sch.slug])).rows[0].id;
      const dir = await user(`direction${si + 1}@demo.exetat.dev`, `[DÉMO] Préfet des études ${si + 1}`, pw, false);
      await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'org_admin')", [org, dir]);
      accounts.push(`  ${sch.name}: direction${si + 1}@demo.exetat.dev`);
      for (const [ci, cl] of CLASSES.entries()) {
        const classCode = `DM${"KLG"[si]}${"ABC"[ci]}${si + 2}${ci + 3}`;   // e.g. DMKA23: unambiguous alphabet, 6 chars
        const cls = (await c.query(
          "INSERT INTO classes (org_id, name, code, academic_year, level_id, track_id) VALUES ($1,$2,$3,'2026-2027',$4,$5) RETURNING id",
          [org, `[DÉMO] ${cl.suffix}`, classCode, byCode.get("4H")!.id, byCode.get(cl.track)!.id])).rows[0].id;
        classBlueprint.set(cls, { id: bpIds.get(cl.track)!, sections: BLUEPRINTS[cl.track]! });
        const teacher = await user(`prof${si + 1}${"abc"[ci]}@demo.exetat.dev`, `[DÉMO] Prof. ${LAST[(si * 3 + ci) % LAST.length]}`, pw, false);
        await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'teacher')", [org, teacher]);
        await c.query("INSERT INTO class_members (class_id, user_id, org_id, role) VALUES ($1,$2,$3,'teacher')", [cls, teacher, org]);
        accounts.push(`    ${cl.suffix} — class code ${classCode}, teacher prof${si + 1}${"abc"[ci]}@demo.exetat.dev`);
        const n = 31 + Math.floor(r() * 6);
        const usernames = new Set<string>();
        for (let k = 0; k < n; k++) {
          const first = FIRST[Math.floor(r() * FIRST.length)]!, last = LAST[Math.floor(r() * LAST.length)]!;
          let un = `${first}.${last[0]}`.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
          while (usernames.has(un)) un = un.replace(/\d*$/, (d) => String(Number(d || 1) + 1));
          usernames.add(un);
          const id = await user(null, `${first} ${last[0]}.`, pin, true);
          await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'student')", [org, id]);
          await c.query("INSERT INTO class_members (class_id, user_id, org_id, role, username) VALUES ($1,$2,$3,'student',$4)", [cls, id, org, un]);
          const personal = sch.mean + gauss(r) * 0.9;
          const subjOff: Record<string, number> = {};
          for (const s of ["MATH", "PHYS", "CHIM", "BIO", "FRAN", "HIST"]) subjOff[s] = gauss(r) * 0.45 + (cl.track === "SCI-MP" && (s === "MATH" || s === "PHYS") ? 0.3 : 0);
          const theta = new Map<string, number>(objectives.map((o) => [o.id, personal + subjOff[o.code.split(".")[0]]! + gauss(r) * 0.35]));
          students.push({ id, orgId: org, classId: cls, trackSubjects: coeffs.get(cl.track)!, theta,
            engagement: Math.max(0.1, Math.min(1.6, sch.engagement + gauss(r) * 0.35)), offline: sch.offline });
          if (si === 0 && ci === 0 && k < 3) accounts.push(`      student: ${un} / PIN ${STUDENT_PIN}`);
        }
      }
    }
    log(`→ people: ${SCHOOLS.length} schools, ${SCHOOLS.length * CLASSES.length} classes, ${students.length} students`);

    // One term of activity
    const sim = simulateTerm(r, students, items, { ...TERM, blueprints: classBlueprint, topicsBySubject, newId: randomUUID });
    await bulk(c, "attempts", [["id", "uuid"], ["org_id", "uuid"], ["user_id", "uuid"], ["mode", "text"], ["filter", "jsonb"], ["blueprint_id", "uuid"],
      ["started_at", "timestamptz"], ["submitted_at", "timestamptz"], ["score", "numeric"], ["max_score", "numeric"]],
      sim.attempts.map((a) => [a.id, a.orgId, a.userId, a.mode, JSON.stringify(a.filter), a.blueprintId, a.startedAt, a.submittedAt, a.score, a.maxScore]));
    await bulk(c, "responses", [["attempt_id", "uuid"], ["org_id", "uuid"], ["user_id", "uuid"], ["question_version_id", "uuid"], ["client_id", "uuid"],
      ["response", "jsonb"], ["fraction", "numeric"], ["points_awarded", "numeric"], ["correct", "boolean"], ["time_spent_ms", "int"],
      ["answered_at", "timestamptz"], ["received_at", "timestamptz"]],
      sim.responses.map((x) => [x.attemptId, x.orgId, x.userId, x.versionId, randomUUID(), JSON.stringify(x.response), x.fraction, x.points, x.correct,
        x.timeMs, x.answeredAt, x.receivedAt]));
    log(`→ term simulated: ${sim.attempts.length} sessions, ${sim.responses.length} answers`);
    await c.query("COMMIT");

    log(`
✓ Demo ready — everything is fictional [DÉMO] data
  Staff password: ${STAFF_PASSWORD}  (admin@ · auteur@ · relecteur@demo.exetat.dev)
${accounts.join("\n")}
  All students: PIN ${STUDENT_PIN}`);
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error("DATABASE_OWNER_URL is required");
  if (process.env.NODE_ENV === "production") throw new Error("refusing to build demo data in production");
  seedDemo(url).catch((e) => { console.error(e); process.exit(1); });
}
