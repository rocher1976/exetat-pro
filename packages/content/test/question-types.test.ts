import { describe, expect, it } from "vitest";
import { Doc, textDoc, toPlainText, assetRefs, scoreResponse, validateQuestion, getType, parseNumber, significantFigures, normalizeText, seededShuffle, pointInRegion } from "../src/index.js";

const opt = (id: string, t: string) => ({ id, content: textDoc(t) });
const stem = textDoc("Question");

describe("AST", () => {
  it("rejects raw html-like or unknown nodes", () => {
    expect(Doc.safeParse({ type: "doc", content: [{ type: "html", html: "<script>" }] }).success).toBe(false);
  });
  it("requires image alt text", () => {
    const r = Doc.safeParse({ type: "doc", content: [{ type: "image", assetId: "6f1c2b0e-4a3d-4b9e-9c1a-2f3e4d5c6b7a", alt: "" }] });
    expect(r.success).toBe(false);
  });
  it("rejects code injection in graph expressions", () => {
    const r = Doc.safeParse({ type: "doc", content: [{ type: "graph", alt: "g", spec: { xDomain: [-1, 1], yDomain: [-1, 1], functions: [{ expr: "x; alert('x')" }] } }] });
    expect(r.success).toBe(false);
  });
  it("projects to plain text and collects assets", () => {
    const d = Doc.parse({ type: "doc", content: [
      { type: "paragraph", content: [{ type: "text", text: "Soit" }, { type: "math", latex: "f(x)=x^2" }, { type: "chem", formula: "H2O" }] },
      { type: "image", assetId: "6f1c2b0e-4a3d-4b9e-9c1a-2f3e4d5c6b7a", alt: "un triangle" },
    ] });
    expect(toPlainText(d)).toBe("Soit f(x)=x^2 H2O un triangle");
    expect(assetRefs(d)).toEqual(["6f1c2b0e-4a3d-4b9e-9c1a-2f3e4d5c6b7a"]);
  });
});

describe("normalization", () => {
  it("parses French numbers", () => {
    expect(parseNumber("3,14")).toBe(3.14);
    expect(parseNumber("1 000,5")).toBe(1000.5);
    expect(parseNumber("6,02×10^23")).toBeCloseTo(6.02e23);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("1,2,3")).toBeNull();
  });
  it("counts significant figures", () => {
    expect(significantFigures("0,00450")).toBe(3);
    expect(significantFigures("9.81")).toBe(3);
    expect(significantFigures("1200")).toBe(2);
  });
  it("normalizes accents and case", () => {
    expect(normalizeText("  Électron ")).toBe("electron");
    expect(normalizeText("Électron", { accentSensitive: true })).toBe("électron");
  });
});

describe("single_choice", () => {
  const cfg = { options: [opt("A", "1"), opt("B", "2"), opt("C", "3")], correct: "B" };
  it("validates key", () => {
    expect(validateQuestion("single_choice", { ...cfg, correct: "Z" }, stem).ok).toBe(false);
    expect(validateQuestion("single_choice", cfg, stem).ok).toBe(true);
  });
  it("scores", () => {
    expect(scoreResponse("single_choice", cfg, { choice: "B" }).correct).toBe(true);
    expect(scoreResponse("single_choice", cfg, { choice: "A" }).fraction).toBe(0);
    expect(scoreResponse("single_choice", cfg, { nope: 1 }).detail).toEqual({ reason: "invalid_response" });
  });
  it("public config hides the key and feedback", () => {
    const pub = JSON.stringify(getType("single_choice").publicConfig({ ...cfg, shuffle: true, options: [{ ...opt("A", "1"), feedback: textDoc("secret") }] }));
    expect(pub).not.toContain("correct");
    expect(pub).not.toContain("secret");
  });
});

describe("multiple_response", () => {
  const base = { options: [opt("A", "a"), opt("B", "b"), opt("C", "c"), opt("D", "d")], correct: ["A", "C"] };
  it("all or nothing", () => {
    expect(scoreResponse("multiple_response", base, { choices: ["A", "C"] }).fraction).toBe(1);
    expect(scoreResponse("multiple_response", base, { choices: ["A"] }).fraction).toBe(0);
  });
  it("partial does not reward selecting everything", () => {
    const c = { ...base, scoring: "partial" };
    expect(scoreResponse("multiple_response", c, { choices: ["A"] }).fraction).toBe(0.5);
    expect(scoreResponse("multiple_response", c, { choices: ["A", "B", "C", "D"] }).fraction).toBe(0);
  });
});

describe("numeric", () => {
  const c = { answer: 9.81, tolerance: { kind: "absolute", value: 0.01 }, unit: { accepted: ["m/s^2", "m·s⁻²"] }, sigFigs: { value: 3 } };
  it("accepts comma decimals within tolerance and correct unit", () => {
    expect(scoreResponse("numeric", c, { value: "9,81", unit: "m/s^2" }).fraction).toBe(1);
    expect(scoreResponse("numeric", c, { value: "9.82", unit: "m·s⁻²" }).fraction).toBe(1);
  });
  it("penalizes missing unit and wrong sig figs", () => {
    expect(scoreResponse("numeric", c, { value: "9,81" }).fraction).toBe(0.5);
    expect(scoreResponse("numeric", c, { value: "9,810", unit: "m/s^2" }).fraction).toBe(0.75);
  });
  it("rejects out of tolerance", () => {
    expect(scoreResponse("numeric", c, { value: "9,9", unit: "m/s^2" }).fraction).toBe(0);
  });
  it("relative tolerance", () => {
    expect(scoreResponse("numeric", { answer: 1000, tolerance: { kind: "relative", value: 0.01 } }, { value: "1 009" }).fraction).toBe(1);
  });
});

describe("short_text, cloze", () => {
  it("short text ignores case/accents by default", () => {
    expect(scoreResponse("short_text", { accepted: ["électron"] }, { text: "ELECTRON" }).correct).toBe(true);
    expect(scoreResponse("short_text", { accepted: ["électron"] }, { text: "" }).correct).toBe(false);
  });
  it("cloze validates blanks against stem and scores partially", () => {
    const s = Doc.parse({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "L'eau bout à " }, { type: "blank", id: "t" }, { type: "text", text: " °C au niveau de la " }, { type: "blank", id: "m" }] }] });
    const cfg = { blanks: { t: { accepted: ["100"] }, m: { accepted: ["mer"] } } };
    expect(validateQuestion("cloze", cfg, s).ok).toBe(true);
    expect(validateQuestion("cloze", { blanks: { t: { accepted: ["100"] } } }, s).ok).toBe(false);
    expect(scoreResponse("cloze", cfg, { blanks: { t: "100", m: "terre" } }).fraction).toBe(0.5);
  });
});

describe("matching, ordering, hotspot, essay", () => {
  it("matching partial", () => {
    const c = { left: [opt("1", "Na"), opt("2", "Cl")], right: [opt("a", "sodium"), opt("b", "chlore")], pairs: [["1", "a"], ["2", "b"]] };
    expect(scoreResponse("matching", c, { pairs: { "1": "a", "2": "a" } }).fraction).toBe(0.5);
  });
  it("ordering", () => {
    const c = { items: [opt("a", "1"), opt("b", "2"), opt("c", "3")] };
    expect(scoreResponse("ordering", c, { order: ["a", "b", "c"] }).fraction).toBe(1);
    expect(scoreResponse("ordering", { ...c, scoring: "partial" }, { order: ["c", "a", "b"] }).fraction).toBe(0.5);
  });
  it("hotspot regions", () => {
    expect(pointInRegion(0.5, 0.5, { kind: "polygon", points: [[0, 0], [1, 0], [1, 1], [0, 1]] })).toBe(true);
    const c = { imageAssetId: "6f1c2b0e-4a3d-4b9e-9c1a-2f3e4d5c6b7a", alt: "carte", regions: [{ id: "kin", shape: { kind: "circle", cx: 0.2, cy: 0.6, r: 0.05 } }], correct: ["kin"] };
    expect(scoreResponse("hotspot", c, { x: 0.21, y: 0.61 }).correct).toBe(true);
    expect(scoreResponse("hotspot", c, { x: 0.9, y: 0.9 }).correct).toBe(false);
    expect(JSON.stringify(getType("hotspot").publicConfig(c))).not.toContain("regions");
  });
  it("essay needs manual grading", () => {
    expect(scoreResponse("essay", { rubric: [{ id: "a", label: "Argument", maxPoints: 5 }] }, { text: "..." }).needsManualGrading).toBe(true);
  });
});

it("seeded shuffle is deterministic", () => {
  expect(seededShuffle([1, 2, 3, 4, 5], "attempt-1")).toEqual(seededShuffle([1, 2, 3, 4, 5], "attempt-1"));
  expect(seededShuffle([1, 2, 3, 4, 5], "x").sort()).toEqual([1, 2, 3, 4, 5]);
});
