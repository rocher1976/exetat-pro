/**
 * [DÉMO] Agent-written questions: loading, blind-check preparation and key comparison.
 *
 * Flow (docs/adr/0010-demo-data.md):
 *   1. A writer agent produces demo/authored/<SUBJ>.json.
 *   2. `blindFile()` strips keys, explanations and feedback → demo/authored/blind/<SUBJ>.json.
 *   3. A DIFFERENT agent, given only the blind file, answers every item → demo/authored/answers/<SUBJ>.json.
 *   4. `compareKeys()` keeps items where both agree and records every disagreement in a report.
 */
import { richInline } from "../legacy-import.js";
import type { NewQuestion } from "../question-insert.js";

export interface AuthoredMcq { id: string; objective: string; type: "mcq"; difficulty: number; stem: string; options: string[]; correct: number; explanation: string; feedback?: Record<string, string> }
export interface AuthoredTf { id: string; objective: string; type: "tf"; difficulty: number; stem: string; answer: boolean; explanation: string }
export type Authored = AuthoredMcq | AuthoredTf;
export interface AuthoredFile { subject: string; questions: Authored[]; resources?: { objective: string; title: string; body: string }[] }
export type BlindAnswer = { id: string; answer: number | boolean; confidence?: "high" | "medium" | "low" };

const docOf = (s: string) => ({ type: "doc", content: s.split(/\n{2,}/).map((para) => ({ type: "paragraph", content: richInline(para) })) });

export function blindFile(f: AuthoredFile) {
  return {
    subject: f.subject,
    instructions: "Answer each item. mcq: give the 0-based index of the single best option. tf: true or false.",
    items: f.questions.map((q) => q.type === "mcq" ? { id: q.id, type: q.type, stem: q.stem, options: q.options } : { id: q.id, type: q.type, stem: q.stem }),
  };
}

export interface KeyCheck { accepted: string[]; rejected: { id: string; key: unknown; blind: unknown; confidence?: string }[]; missing: string[] }

export function compareKeys(f: AuthoredFile, answers: BlindAnswer[]): KeyCheck {
  const byId = new Map(answers.map((a) => [a.id, a]));
  const out: KeyCheck = { accepted: [], rejected: [], missing: [] };
  for (const q of f.questions) {
    const a = byId.get(q.id);
    if (!a) { out.missing.push(q.id); continue; }
    const key = q.type === "mcq" ? q.correct : q.answer;
    // Low-confidence agreement is still agreement; any disagreement drops the item.
    if (a.answer === key) out.accepted.push(q.id);
    else out.rejected.push({ id: q.id, key, blind: a.answer, confidence: a.confidence });
  }
  return out;
}

export function toNewQuestion(q: Authored): NewQuestion {
  const base = {
    objectiveCodes: [q.objective],
    difficulty: Math.min(5, Math.max(1, Math.round(q.difficulty))),
    stem: docOf(q.stem),
    explanation: docOf(q.explanation),
    source: { kind: "AUTHORED" },
    tags: ["demo", "agent-authored"],
  };
  if (q.type === "tf") return { ...base, type: "true_false", config: { correct: q.answer } };
  const ids = "ABCDEFGH";
  return {
    ...base,
    type: "single_choice",
    config: {
      options: q.options.map((o, i) => ({ id: ids[i]!, content: docOf(o), ...(q.feedback?.[String(i)] ? { feedback: docOf(q.feedback[String(i)]!) } : {}) })),
      correct: ids[q.correct]!,
      shuffle: true,
    },
  };
}
