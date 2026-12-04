import { describe, expect, it } from "vitest";
import { Doc, validateQuestion, scoreResponse } from "@exetat/content";
import { generateTemplateQuestions, TEMPLATES, poly, tex } from "../src/demo/templates.js";

describe("demo templates", () => {
  const qs = generateTemplateQuestions(10);
  it("covers every science objective with ~10 distinct items", () => {
    const per = new Map<string, number>();
    for (const q of qs) per.set(q.objectiveCodes![0]!, (per.get(q.objectiveCodes![0]!) ?? 0) + 1);
    expect(per.size).toBe(TEMPLATES.length);
    for (const [, n] of per) expect(n).toBeGreaterThanOrEqual(5);
  });
  it("every item passes the content validator and its own key scores 1", () => {
    for (const q of qs) {
      const stem = Doc.parse(q.stem);
      const v = validateQuestion(q.type, q.config, stem);
      expect(v.ok, JSON.stringify(v)).toBe(true);
      const cfg = q.config as any;
      const resp = q.type === "single_choice" ? { choice: cfg.correct } : { value: String(cfg.answer), unit: cfg.unit?.accepted[0] };
      expect(scoreResponse(q.type, cfg, resp).fraction).toBe(1);
      if (q.type === "single_choice") {
        const keys = cfg.options.map((o: any) => JSON.stringify(o.content));
        expect(new Set(keys).size).toBe(keys.length);   // no duplicate options
      }
    }
  });
  it("is deterministic", () => {
    expect(JSON.stringify(generateTemplateQuestions(3))).toBe(JSON.stringify(generateTemplateQuestions(3)));
  });
  it("formats", () => {
    expect(poly([3, 0, -2, 1])).toBe("3x^{3} - 2x + 1");
    expect(poly([-1, 1, 0])).toBe("-x^{2} + x");
    expect(tex(19.6)).toBe("19{,}6");
  });
});
