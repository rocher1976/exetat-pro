import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { scoreResponse, Doc, validateQuestion } from "@exetat/content";
import { generateTemplateQuestions, rng } from "../src/demo/templates.js";
import { toNewQuestion, compareKeys, blindFile, type AuthoredFile } from "../src/demo/authored.js";
import { itemParams, makeResponse, pCorrect, type SimItem } from "../src/demo/simulate.js";

const authored: AuthoredFile[] = readdirSync(new URL("../demo/authored/", import.meta.url)).filter((f) => f.endsWith(".json"))
  .map((f) => JSON.parse(readFileSync(new URL(`../demo/authored/${f}`, import.meta.url), "utf8"))).filter((f) => f.questions);

describe("agent-authored demo items", () => {
  it("all convert to valid questions", () => {
    for (const f of authored) for (const q of f.questions) {
      const nq = toNewQuestion(q);
      const v = validateQuestion(nq.type, nq.config, Doc.parse(nq.stem));
      expect(v.ok, `${q.id} ${JSON.stringify(v)}`).toBe(true);
    }
  });
  it("blind files carry no keys, explanations or feedback", () => {
    for (const f of authored) expect(JSON.stringify(blindFile(f))).not.toMatch(/"correct"|"answer"|explanation|feedback/);
  });
  it("key comparison rejects disagreements", () => {
    const f: AuthoredFile = { subject: "X", questions: [
      { id: "X-1", objective: "O", type: "mcq", difficulty: 1, stem: "?", options: ["a", "b"], correct: 1, explanation: "" },
      { id: "X-2", objective: "O", type: "tf", difficulty: 1, stem: "?", answer: true, explanation: "" }] };
    expect(compareKeys(f, [{ id: "X-1", answer: 0 }, { id: "X-2", answer: true }])).toMatchObject({ accepted: ["X-2"], rejected: [{ id: "X-1" }] });
  });
});

describe("simulation", () => {
  const items: SimItem[] = [...generateTemplateQuestions(3), ...authored.flatMap((f) => f.questions.slice(0, 5).map(toNewQuestion))].map((q, i) => ({
    versionId: String(i), type: q.type, objectiveId: "o", subject: "S", topicId: "t", config: q.config, points: 1, difficulty: 3,
    ...itemParams(rng(i), q.type, 3, (q.config as any).options?.length ?? 2) }));
  it("a student who knows the item always scores full marks (unit aside)", () => {
    const r = rng(1);
    for (const it of items) {
      const resp = makeResponse(r, it, true) as any;
      const f = scoreResponse(it.type, it.config, resp).fraction;
      expect(f, JSON.stringify({ resp, cfg: it.config })).toBeGreaterThanOrEqual(resp?.unit === undefined && it.config.unit ? 0.5 : 1);
    }
  });
  it("a student who doesn't know the item never scores full marks", () => {
    const r = rng(2);
    for (const it of items) expect(scoreResponse(it.type, it.config, makeResponse(r, it, false)).fraction).toBeLessThan(1);
  });
  it("higher ability means higher success, never below guessing", () => {
    const it = items[0]!;
    expect(pCorrect(2, it)).toBeGreaterThan(pCorrect(0, it));
    expect(pCorrect(-10, it)).toBeGreaterThanOrEqual(it.c);
  });
});
