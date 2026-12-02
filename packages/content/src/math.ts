/**
 * Server-side math pre-rendering (KaTeX, trust disabled). Content sent to students carries the
 * rendered HTML next to the LaTeX source, so the student app ships KaTeX CSS/fonts but not the
 * ~350 KB KaTeX + mhchem JavaScript (docs/adr/0009-server-side-math.md).
 */
import katex from "katex";
import "katex/contrib/mhchem";

const OPTS = { throwOnError: false, trust: false, strict: "ignore", maxExpand: 500, maxSize: 20, output: "html" } as const;
const cache = new Map<string, string>();

export function renderTex(src: string, display = false): string {
  const k = `${display ? "D" : "I"}${src}`;
  let html = cache.get(k);
  if (html === undefined) {
    html = katex.renderToString(src, { ...OPTS, displayMode: display });
    if (cache.size > 5000) cache.clear();
    cache.set(k, html);
  }
  return html;
}
const strip = (s: string) => s.replace(/[{}\\]/g, "");

/** Deep-copies any JSON value, adding `html` to every math / chem / quantity / mathBlock node. */
export function prerender<T>(v: T): T {
  if (Array.isArray(v)) return v.map(prerender) as T;
  if (!v || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = prerender(x);
  if (o.type === "math" && typeof o.latex === "string") out.html = renderTex(o.latex);
  else if (o.type === "mathBlock" && typeof o.latex === "string") out.html = renderTex(o.latex, true);
  else if (o.type === "chem" && typeof o.formula === "string") out.html = renderTex(`\\ce{${strip(o.formula)}}`);
  else if (o.type === "quantity" && typeof o.unit === "string") out.html = renderTex(`\\mathrm{${strip(o.unit)}}`);
  return out as T;
}
