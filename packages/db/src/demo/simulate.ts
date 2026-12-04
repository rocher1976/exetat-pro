/**
 * [DÉMO] One simulated school term of student activity.
 *
 * Model (docs/adr/0010-demo-data.md):
 * - Each student has a hidden ability per objective: school mean + personal level + subject and objective offsets.
 * - Each item has 3-parameter-logistic parameters: discrimination a, difficulty b (from its 1–5 difficulty), guessing c.
 *   P(correct) = c + (1 − c) · σ(a · (θ − b)).
 * - Practice raises ability a little (learning), so the second mock exam beats the first on average.
 * - Wrong answers are realistic: MCQ distractors that carry feedback (typical mistakes) are picked more often;
 *   numeric answers are sometimes right but missing their unit.
 * - Some students answer offline; their answers reach the server hours or days later.
 * Everything is driven by a seeded RNG, so the same seed always produces the same term.
 */
import { scoreResponse } from "@exetat/content";
import type { Rng } from "./templates.js";

export interface SimItem {
  versionId: string; type: string; objectiveId: string; subject: string; topicId: string;
  config: any; points: number; difficulty: number; a: number; b: number; c: number;
}
export interface SimStudent {
  id: string; orgId: string; classId: string; trackSubjects: Record<string, number>;
  theta: Map<string, number>; engagement: number; offline: number;
}
export interface SimResponse {
  attemptId: string; orgId: string; userId: string; versionId: string; response: unknown;
  fraction: number; points: number; correct: boolean; timeMs: number; answeredAt: Date; receivedAt: Date;
}
export interface SimAttempt {
  id: string; orgId: string; userId: string; mode: "practice" | "mock"; filter: object;
  blueprintId: string | null; startedAt: Date; submittedAt: Date; score: number | null; maxScore: number | null;
}

export const gauss = (r: Rng) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const poisson = (r: Rng, l: number) => { let k = 0, p = 1; const L = Math.exp(-l); do { k++; p *= r(); } while (p > L); return k - 1; };

export function itemParams(r: Rng, type: string, difficulty: number, nOptions: number) {
  return {
    a: 0.8 + r() * 0.9,
    b: 0.35 + (difficulty - 3) * 0.6 + gauss(r) * 0.3,   // +0.35: an average student gets ~60% in practice
    c: type === "single_choice" ? 1 / nOptions : type === "true_false" ? 0.5 : 0.02,
  };
}

export const pCorrect = (theta: number, it: Pick<SimItem, "a" | "b" | "c">) => it.c + (1 - it.c) * sigmoid(it.a * (theta - it.b));

/** A student's answer to an item, given whether they "know" it this time. */
export function makeResponse(r: Rng, it: SimItem, knows: boolean): unknown {
  const cfg = it.config;
  if (it.type === "single_choice") {
    if (knows) return { choice: cfg.correct };
    const wrong = cfg.options.filter((o: any) => o.id !== cfg.correct);
    const weights = wrong.map((o: any) => (o.feedback ? 2.5 : 1));
    let x = r() * weights.reduce((s: number, w: number) => s + w, 0);
    for (let i = 0; i < wrong.length; i++) { x -= weights[i]; if (x <= 0) return { choice: wrong[i].id }; }
    return { choice: wrong.at(-1).id };
  }
  if (it.type === "true_false") return { value: knows ? cfg.correct : !cfg.correct };
  if (it.type === "numeric") {
    const unit = cfg.unit?.accepted?.[0];
    const fmt = (v: number) => String(Math.round(v * 1000) / 1000).replace(".", ",");
    if (knows) return { value: fmt(cfg.answer), ...(unit && r() > 0.12 ? { unit } : {}) };   // some forget the unit
    const factor = [0.5, 2, 10, 0.1, 1.5][Math.floor(r() * 5)]!;
    const v = cfg.answer === 0 ? 1 + Math.floor(r() * 5) : cfg.answer * factor + (r() < 0.3 ? 1 : 0);
    return { value: fmt(v), ...(unit ? { unit } : {}) };
  }
  return null;
}

export interface TermConfig {
  start: Date; end: Date; mockWeeks: number[];
  blueprints: Map<string, { id: string; sections: { subject: string; itemCount: number }[] }>; // by class id
  topicsBySubject: Map<string, string[]>;
  newId: () => string;
}

export function simulateTerm(r: Rng, students: SimStudent[], items: SimItem[], cfg: TermConfig) {
  const attempts: SimAttempt[] = [];
  const responses: SimResponse[] = [];
  const byTopic = new Map<string, SimItem[]>();
  const bySubject = new Map<string, SimItem[]>();
  for (const it of items) {
    (byTopic.get(it.topicId) ?? byTopic.set(it.topicId, []).get(it.topicId)!).push(it);
    (bySubject.get(it.subject) ?? bySubject.set(it.subject, []).get(it.subject)!).push(it);
  }
  const DAY = 864e5;
  const weeks = Math.ceil((cfg.end.getTime() - cfg.start.getTime()) / (7 * DAY));
  const at = (week: number, day: number, hourUtc: number) =>
    new Date(Math.min(cfg.end.getTime() - 3600e3, cfg.start.getTime() + (week * 7 + day) * DAY + hourUtc * 3600e3 + Math.floor(r() * 3600e3)));

  const answer = (s: StudentState, it: SimItem, attemptId: string, when: Date) => {
    const theta = s.st.theta.get(it.objectiveId) ?? 0;
    const knows = r() < pCorrect(theta, it);
    const resp = makeResponse(r, it, knows);
    const sc = scoreResponse(it.type, it.config, resp);
    const offline = r() < s.st.offline;
    const received = offline ? new Date(when.getTime() + (2 + r() * 70) * 3600e3) : when;
    responses.push({
      attemptId, orgId: s.st.orgId, userId: s.st.id, versionId: it.versionId, response: resp,
      fraction: sc.fraction, points: Math.round(sc.fraction * it.points * 100) / 100, correct: sc.correct,
      timeMs: Math.round(Math.exp(Math.log(35000) + gauss(r) * 0.5)), answeredAt: when,
      receivedAt: received.getTime() > cfg.end.getTime() ? cfg.end : received,
    });
    s.history.set(it.versionId, { correct: sc.correct, at: when });
    return sc;
  };

  interface StudentState { st: SimStudent; history: Map<string, { correct: boolean; at: Date }> }
  const states: StudentState[] = students.map((st) => ({ st, history: new Map() }));

  for (let w = 0; w < weeks; w++) {
    for (const s of states) {
      // Practice: more sessions just before a mock exam.
      const boost = cfg.mockWeeks.some((mw) => mw - w === 1) ? 1.6 : 1;
      const sessions = poisson(r, s.st.engagement * 3 * boost);
      for (let k = 0; k < sessions; k++) {
        const subjects = Object.entries(s.st.trackSubjects);
        let x = r() * subjects.reduce((acc, [, c]) => acc + c, 0);
        const subject = subjects.find(([, c]) => (x -= c) <= 0)?.[0] ?? subjects[0]![0];
        const topics = cfg.topicsBySubject.get(subject) ?? [];
        if (!topics.length) continue;
        const topicId = topics[Math.floor(r() * topics.length)]!;
        const pool = byTopic.get(topicId) ?? [];
        if (!pool.length) continue;
        const when = at(w, Math.floor(r() * 7), 15 + Math.floor(r() * 6));
        // Spaced review first: items missed more than a day ago, then unseen, then the rest.
        const missed = pool.filter((it) => { const h = s.history.get(it.versionId); return h && !h.correct && when.getTime() - h.at.getTime() > DAY; });
        const unseen = pool.filter((it) => !s.history.has(it.versionId));
        const rest = pool.filter((it) => !missed.includes(it) && !unseen.includes(it));
        const shuffle = (xs: SimItem[]) => xs.map((v) => [r(), v] as const).sort((p, q) => p[0] - q[0]).map(([, v]) => v);
        const chosen = [...shuffle(missed), ...shuffle(unseen), ...shuffle(rest)].slice(0, 5 + Math.floor(r() * 6));
        const attemptId = cfg.newId();
        let tt = when.getTime();
        for (const it of chosen) {
          answer(s, it, attemptId, new Date(tt));
          tt += 20000 + Math.floor(r() * 60000);
          // Learning: practice on an objective raises ability, a little more after a mistake + feedback.
          const cur = s.st.theta.get(it.objectiveId) ?? 0;
          s.st.theta.set(it.objectiveId, cur + 0.035);
        }
        attempts.push({ id: attemptId, orgId: s.st.orgId, userId: s.st.id, mode: "practice", filter: { nodeId: topicId },
          blueprintId: null, startedAt: when, submittedAt: new Date(tt), score: null, maxScore: null });
      }
    }
    // Mock exams: the whole class sits it on the same morning; ~90% attendance.
    if (cfg.mockWeeks.includes(w)) {
      for (const s of states) {
        if (r() > 0.9) continue;
        const bp = cfg.blueprints.get(s.st.classId);
        if (!bp) continue;
        const when = at(w, 2, 7);
        const attemptId = cfg.newId();
        let score = 0, max = 0, tt = when.getTime();
        for (const sec of bp.sections) {
          const pool = [...(bySubject.get(sec.subject) ?? [])].map((v) => [r(), v] as const).sort((p, q) => p[0] - q[0]).map(([, v]) => v).slice(0, sec.itemCount);
          for (const it of pool) {
            const sc = answer(s, it, attemptId, new Date(tt));
            score += sc.fraction * it.points; max += it.points; tt += 45000 + Math.floor(r() * 60000);
          }
        }
        attempts.push({ id: attemptId, orgId: s.st.orgId, userId: s.st.id, mode: "mock", filter: {}, blueprintId: bp.id,
          startedAt: when, submittedAt: new Date(tt), score: Math.round(score * 100) / 100, maxScore: max });
      }
    }
  }
  return { attempts, responses };
}
