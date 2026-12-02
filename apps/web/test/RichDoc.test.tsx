import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { RichDoc } from "../src/components/RichDoc";

describe("RichDoc", () => {
  it("renders text as text, never as HTML", () => {
    const { container } = render(<RichDoc doc={{ type: "doc", v: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "<img src=x onerror=alert(1)>" }] }] }} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("<img src=x");
  });
  it("escapes graph labels and uses server-rendered math", () => {
    const { container } = render(<RichDoc doc={{ type: "doc", v: 1, content: [
      { type: "paragraph", content: [{ type: "math", latex: "x^2", html: '<span class="katex">x²</span>' } as never] },
      { type: "graph", alt: "g", spec: { xDomain: [-1, 1], yDomain: [-1, 1], grid: false, functions: [], points: [{ x: 0, y: 0, label: "<script>" }] } },
    ] }} />);
    expect(container.querySelector(".katex")).not.toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("svg text")?.textContent).toBe("<script>");
  });
});
