import { describe, expect, it } from "vitest";
import { mapLegacyRow, resolveCorrect, richInline } from "../src/legacy-import.js";

describe("legacy MongoDB mapping", () => {
  it("resolves correctAnswer in every legacy form", () => {
    const o = ["2", "4", "6", "8"];
    expect(resolveCorrect(1, o)).toBe(1);
    expect(resolveCorrect("C", o)).toBe(2);
    expect(resolveCorrect("4", ["a", "b", "c", "d"])).toBe(3);  // 1-based string
    expect(resolveCorrect("4", o)).toBeNull();                 // 4th option ("8") or the option "4"? → human review
    expect(resolveCorrect("2", ["1", "2", "3"])).toBe(1);       // both readings agree
    expect(resolveCorrect("8", o)).toBe(3);
    expect(resolveCorrect("Kinshasa", ["Lubumbashi", "kinshasa"])).toBe(1);
    expect(resolveCorrect(7, o)).toBeNull();
  });
  it("turns $…$ into math and strips HTML", () => {
    expect(richInline("Soit <b>$x^2$</b> pour x>0")).toEqual([{ type: "text", text: "Soit " }, { type: "math", latex: "x^2" }, { type: "text", text: " pour x>0" }]);
  });
  it("keeps inequalities while stripping real tags", () => {
    expect(richInline("Si pH < 7, alors $[H^+] > [OH^-]$ <br/>fin")).toEqual([
      { type: "text", text: "Si pH < 7, alors " }, { type: "math", latex: "[H^+] > [OH^-]" }, { type: "text", text: " fin" }]);
  });
  it("maps official rows with year to OFFICIAL_EXETAT drafts", () => {
    const r = mapLegacyRow({ question: "1+1 ?", options: ["1", "2", "3", "4"], correctAnswer: "B", points: 1, category: "Math", section: "Scientifique", year: 2019 }, { Math: ["MATH.4H.ANA.01"] });
    expect(r.ok && r.q.source).toEqual({ kind: "OFFICIAL_EXETAT", year: 2019, trackCode: "Scientifique" });
    expect(r.ok && r.q.objectiveCodes).toEqual(["MATH.4H.ANA.01"]);
    expect(r.ok && (r.q.config as any).correct).toBe("B");
  });
  it("reports unusable rows instead of guessing", () => {
    expect(mapLegacyRow({ question: "?", options: ["a", ""], correctAnswer: 0 }).ok).toBe(false);
    expect(mapLegacyRow({ question: "?", options: ["a", "b"], correctAnswer: "z" }).ok).toBe(false);
  });
});
