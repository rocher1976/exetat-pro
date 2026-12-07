/**
 * [DÉMO] In-browser stand-in for the API, used only by the static demo build (VITE_STATIC=1).
 * It answers the same routes from a snapshot of the demo database (static-data/demo-data.json),
 * and scores answers with the same shared scoring code as the server. Nothing leaves the browser,
 * and nothing is saved: reloading the page starts a fresh session.
 */
import { scoreResponse, seededShuffle } from "@exetat/content";
import { ApiError } from "../api";

interface Data {
  framework: any; nodes: any[]; questions: any[]; resources: any[];
  passwords: { staff: string; student: string };
  permissions: { teacher: string[]; student: string[] };
  teachers: { email: string; name: string; userId: string; orgId: string; orgName: string; classes: any[] }[];
  students: { user_id: string; name: string; username: string; class_code: string; class_name: string; org_id: string; org_name: string }[];
  reports: Record<string, any>;
}

let dataP: Promise<Data> | undefined;
export const loadData = (): Promise<Data> => (dataP ??= fetch("./demo-data.json").then((r) => { if (!r.ok) throw new Error("data"); return r.json() as Promise<Data>; }));

type Who = { kind: "teacher"; t: Data["teachers"][number] } | { kind: "student"; s: Data["students"][number] };
const KEY = "exetat.demo.session";
let who: Who | null = null;
try { who = JSON.parse(sessionStorage.getItem(KEY) ?? "null"); } catch { /* storage unavailable */ }
const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify(who)); } catch { /* ignore */ } };

const attempts = new Map<string, { nodeId: string; seed: string; answered: Set<string> }>();
const fail = (status: number, code: string) => { throw new ApiError(status, code); };
const uuid = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;

/** Every objective under a curriculum node (the node itself included). */
function objectivesUnder(d: Data, nodeId: string): Set<string> {
  const kids = new Map<string, string[]>();
  for (const n of d.nodes) if (n.parent_id) kids.set(n.parent_id, [...(kids.get(n.parent_id) ?? []), n.id]);
  const out = new Set<string>(); const stack = [nodeId];
  while (stack.length) { const id = stack.pop()!; out.add(id); stack.push(...(kids.get(id) ?? [])); }
  return out;
}

export async function handle(path: string, init: { method?: string; body?: unknown }): Promise<any> {
  const d = await loadData();
  const method = init.method ?? (init.body === undefined ? "GET" : "POST");
  const [route, query] = path.split("?");
  const body = (init.body ?? {}) as Record<string, any>;
  const m = (re: RegExp) => route!.match(re);

  if (method === "POST" && route === "/auth/login") {
    const t = d.teachers.find((x) => x.email.toLowerCase() === String(body.email).trim().toLowerCase());
    if (!t || body.password !== d.passwords.staff) fail(401, "invalid_credentials");
    who = { kind: "teacher", t: t! }; save(); return { ok: true };
  }
  if (method === "POST" && route === "/auth/student-login") {
    const s = d.students.find((x) => x.class_code === String(body.classCode).trim().toUpperCase() && x.username === String(body.username).trim().toLowerCase());
    if (!s || body.password !== d.passwords.student) fail(401, "invalid_credentials");
    who = { kind: "student", s: s! }; save(); return { ok: true };
  }
  if (route === "/auth/logout") { who = null; save(); return { ok: true }; }
  if (!who) fail(401, "unauthorized");
  const w = who!;

  if (route === "/me") {
    return w.kind === "teacher"
      ? { user: { id: w.t.userId, display_name: w.t.name }, activeOrgId: w.t.orgId, orgs: [{ id: w.t.orgId, name: w.t.orgName, roles: ["teacher"] }], platformRoles: [], permissions: d.permissions.teacher }
      : { user: { id: w.s.user_id, display_name: w.s.name }, activeOrgId: w.s.org_id, orgs: [{ id: w.s.org_id, name: w.s.org_name, roles: ["student"] }], platformRoles: [], permissions: d.permissions.student };
  }
  if (route === "/curriculum/frameworks") return [d.framework];
  if (m(/^\/curriculum\/frameworks\/[^/]+\/nodes$/)) return { nodes: d.nodes, trackSubjects: [] };
  if (route === "/classes") return w.kind === "teacher" ? w.t.classes : fail(403, "missing_permission");
  const rep = m(/^\/classes\/([^/]+)\/report$/);
  if (rep) {
    if (w.kind !== "teacher") fail(403, "missing_permission");
    if (w.kind === "teacher" && !w.t.classes.some((c) => c.id === rep[1])) fail(404, "not_found");
    return d.reports[rep[1]!];
  }
  if (method === "POST" && route === "/practice/attempts") {
    const id = uuid(); attempts.set(id, { nodeId: body.nodeId, seed: uuid(), answered: new Set() }); return { id };
  }
  const next = m(/^\/practice\/attempts\/([^/]+)\/next$/);
  if (next) {
    const at = attempts.get(next[1]!) ?? fail(404, "not_found");
    const types = new URLSearchParams(query ?? "").get("types")?.split(",");
    const objs = objectivesUnder(d, at.nodeId);
    const pool = d.questions.filter((q) => q.objectives.some((o: string) => objs.has(o)) && !at.answered.has(q.id) && q.type !== "essay" && (!types || types.includes(q.type)));
    if (!pool.length) return { done: true };
    const q = pool[Math.floor(Math.random() * pool.length)];
    const cfg = { ...q.publicConfig };
    for (const k of ["options", "items", "right"]) if (Array.isArray(cfg[k]) && (cfg.shuffle || k === "items")) cfg[k] = seededShuffle(cfg[k], `${at.seed}:${q.id}:${k}`);
    return { done: false, item: { versionId: q.id, type: q.type, stem: q.stem, config: cfg, points: q.points, stimulus: null } };
  }
  const resp = m(/^\/practice\/attempts\/([^/]+)\/responses$/);
  if (resp) {
    const at = attempts.get(resp[1]!) ?? fail(404, "not_found");
    const q = d.questions.find((x) => x.id === body.versionId) ?? fail(404, "question_not_found");
    const s = scoreResponse(q.type, q.config, body.response);
    at.answered.add(q.id);
    const chosen = new Set<string>([body.response?.choice, ...(body.response?.choices ?? [])].filter(Boolean));
    return {
      fraction: s.fraction, correct: s.correct, pointsAwarded: Math.round(s.fraction * q.points * 100) / 100, maxPoints: q.points,
      detail: s.detail ?? null, replay: false, explanation: q.explanation, answerKey: q.config,
      optionFeedback: (q.config.options ?? []).filter((o: any) => chosen.has(o.id) && o.feedback).map((o: any) => ({ id: o.id, feedback: o.feedback })),
      resources: d.resources.filter((r) => q.objectives.includes(r.objective_id)),
    };
  }
  if (m(/^\/questions\/versions\/[^/]+\/report$/)) return { ok: true };
  fail(404, "not_found");
}

/** Demo accounts shown on the sign-in screen. */
export async function demoAccounts() {
  const d = await loadData();
  return {
    teachers: d.teachers.map((t) => ({ email: t.email, label: `${t.classes[0]?.name ?? ""} · ${t.orgName}`.replace(/\[DÉMO\] /g, "") })),
    students: d.teachers.flatMap((t) => t.classes.slice(0, 1).map((c) => d.students.find((s) => s.class_code === c.code)!)).filter(Boolean)
      .map((s) => ({ classCode: s.class_code, username: s.username, label: `${s.name} · ${s.class_name.replace("[DÉMO] ", "")} · ${s.org_name.replace("[DÉMO] ", "")}` })),
    passwords: d.passwords,
  };
}
