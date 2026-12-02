import { describe, expect, it } from "vitest";
import { compileExpr, graphToSvg, geometryToSvg, GraphSpec, GeometrySpec } from "../src/index.js";

describe("expression compiler", () => {
  it("evaluates with precedence, implicit multiplication and functions", () => {
    expect(compileExpr("2x^2 - 3x + 1")(2)).toBe(3);
    expect(compileExpr("-x^2")(3)).toBe(-9);
    expect(compileExpr("2^3^2")(0)).toBe(512);
    expect(compileExpr("sqrt(x) + 2sin(pi/2)")(9)).toBeCloseTo(5);
    expect(compileExpr("0,5x")(4)).toBe(2);
  });
  it("rejects anything that isn't maths", () => {
    for (const bad of ["alert(1)", "x;1", "constructor", "x)", "(x", "__proto__", "toString(x)", "valueOf"]) expect(() => compileExpr(bad)).toThrow();
  });
});

describe("svg renderers", () => {
  it("renders graphs and escapes labels", () => {
    const svg = graphToSvg(GraphSpec.parse({ xDomain: [-4, 4], yDomain: [-1, 16], functions: [{ expr: "x^2", label: "f" }], points: [{ x: 3, y: 9, label: "<M>" }] }));
    expect(svg).toMatch(/^<svg/);
    expect(svg).toContain("&lt;M&gt;");
    expect(svg).not.toContain("<M>");
    expect(svg).toMatch(/<path d="M/);
  });
  it("renders geometry with a right-angle mark", () => {
    const svg = geometryToSvg(GeometrySpec.parse({ bbox: [-1, 5, 5, -1], points: [{ id: "A", x: 0, y: 0 }, { id: "B", x: 0, y: 3 }, { id: "C", x: 4, y: 0 }],
      elements: [{ type: "polygon", vertices: ["A", "B", "C"] }, { type: "angle", vertices: ["C", "A", "B"] }] }));
    expect(svg).toContain("<polygon");
    expect(svg).toContain('class="mark"');
  });
});
