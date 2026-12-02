/**
 * Dependency-free SVG rendering for declarative graphs and geometry.
 * Runs in the browser (live display) and on the server (static fallback for offline packs and print),
 * so the same spec always produces the same picture. All text is XML-escaped.
 */
import type { z } from "zod";
import type { GeometrySpec, GraphSpec } from "./ast.js";

type Graph = z.infer<typeof GraphSpec>;
type Geometry = z.infer<typeof GeometrySpec>;

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const r2 = (n: number) => Math.round(n * 100) / 100;

/* ---------- safe expression evaluator (no eval) ---------- */
const FUNCS: Record<string, (x: number) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp,
  ln: Math.log, log: Math.log10, asin: Math.asin, acos: Math.acos, atan: Math.atan,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

export type Expr = (x: number) => number;

/** Compile "2x^2 - 3sin(x) + 1" (implicit multiplication allowed). Throws on invalid input. */
export function compileExpr(src: string): Expr {
  const toks = src.replace(/,/g, ".").match(/\d+\.?\d*|\.\d+|[a-z]+|[-+*/^()]/gi);
  if (!toks || toks.join("") !== src.replace(/\s+/g, "").replace(/,/g, ".")) throw new Error(`invalid expression: ${src}`);
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  const startsFactor = (t?: string) => !!t && (/^[\d.a-z(]/i.test(t));
  // expr := term (('+'|'-') term)*
  const expr = (): Expr => {
    let l = term();
    while (peek() === "+" || peek() === "-") { const op = next(); const r = term(); const a = l; l = op === "+" ? (x) => a(x) + r(x) : (x) => a(x) - r(x); }
    return l;
  };
  // term := unary (('*'|'/'|implicit) unary)*
  const term = (): Expr => {
    let l = unary();
    for (;;) {
      const t = peek();
      if (t === "*" || t === "/") { next(); const r = unary(); const a = l; l = t === "*" ? (x) => a(x) * r(x) : (x) => a(x) / r(x); }
      else if (startsFactor(t)) { const r = unary(); const a = l; l = (x) => a(x) * r(x); }
      else return l;
    }
  };
  const unary = (): Expr => { if (peek() === "-") { next(); const u = unary(); return (x) => -u(x); } if (peek() === "+") { next(); } return power(); };
  // power := atom ('^' unary)?   (right-assoc)
  const power = (): Expr => { const b = atom(); if (peek() === "^") { next(); const e = unary(); return (x) => b(x) ** e(x); } return b; };
  const atom = (): Expr => {
    const t = next();
    if (t === undefined) throw new Error("unexpected end");
    if (/^[\d.]/.test(t)) { const v = Number(t); return () => v; }
    if (t === "(") { const e = expr(); if (next() !== ")") throw new Error("missing )"); return e; }
    const name = t.toLowerCase();
    if (name === "x") return (x) => x;
    if (Object.hasOwn(CONSTS, name)) { const v = CONSTS[name]!; return () => v; }
    if (Object.hasOwn(FUNCS, name)) { const f = FUNCS[name]!; if (next() !== "(") throw new Error(`${name} needs (`); const e = expr(); if (next() !== ")") throw new Error("missing )"); return (x) => f(e(x)); }
    throw new Error(`unknown symbol ${t}`);
  };
  const out = expr();
  if (i !== toks.length) throw new Error(`unexpected ${toks[i]}`);
  return out;
}

/* ---------- graph ---------- */
export function graphToSvg(g: Graph, width = 320, height = 240): string {
  const [x0, x1] = g.xDomain, [y0, y1] = g.yDomain;
  const sx = (x: number) => ((x - x0) / (x1 - x0)) * width;
  const sy = (y: number) => height - ((y - y0) / (y1 - y0)) * height;
  const parts: string[] = [];
  if (g.grid) {
    const step = (span: number) => 10 ** Math.floor(Math.log10(span / 2)) * (span / 10 ** Math.floor(Math.log10(span / 2)) > 5 ? 2 : 1);
    const gx = step(x1 - x0), gy = step(y1 - y0);
    for (let x = Math.ceil(x0 / gx) * gx; x <= x1; x += gx) parts.push(`<line x1="${r2(sx(x))}" y1="0" x2="${r2(sx(x))}" y2="${height}" class="grid"/>`);
    for (let y = Math.ceil(y0 / gy) * gy; y <= y1; y += gy) parts.push(`<line x1="0" y1="${r2(sy(y))}" x2="${width}" y2="${r2(sy(y))}" class="grid"/>`);
  }
  if (x0 < 0 && x1 > 0) parts.push(`<line x1="${r2(sx(0))}" y1="0" x2="${r2(sx(0))}" y2="${height}" class="axis"/>`);
  if (y0 < 0 && y1 > 0) parts.push(`<line x1="0" y1="${r2(sy(0))}" x2="${width}" y2="${r2(sy(0))}" class="axis"/>`);
  g.functions.forEach((fn, k) => {
    let f: Expr;
    try { f = compileExpr(fn.expr); } catch { return; }
    const [a, b] = fn.domain ?? g.xDomain;
    let d = "", pen = false;
    const N = 240;
    for (let i = 0; i <= N; i++) {
      const x = a + ((b - a) * i) / N, y = f(x);
      if (!Number.isFinite(y) || y < y0 - (y1 - y0) || y > y1 + (y1 - y0)) { pen = false; continue; }
      d += `${pen ? "L" : "M"}${r2(sx(x))} ${r2(sy(y))}`; pen = true;
    }
    parts.push(`<path d="${d}" class="fn fn${k}"/>`);
    if (fn.label) parts.push(`<text x="${width - 6}" y="${14 + 14 * k}" text-anchor="end" class="fn${k}">${esc(fn.label)}</text>`);
  });
  for (const p of g.points) {
    parts.push(`<circle cx="${r2(sx(p.x))}" cy="${r2(sy(p.y))}" r="3.5" class="pt"/>`);
    if (p.label) parts.push(`<text x="${r2(sx(p.x) + 6)}" y="${r2(sy(p.y) - 6)}">${esc(p.label)}</text>`);
  }
  if (g.xLabel) parts.push(`<text x="${width - 4}" y="${height - 4}" text-anchor="end">${esc(g.xLabel)}</text>`);
  if (g.yLabel) parts.push(`<text x="4" y="12">${esc(g.yLabel)}</text>`);
  return wrap(width, height, parts);
}

/* ---------- geometry ---------- */
export function geometryToSvg(g: Geometry, width = 320, height = 240): string {
  const [left, top, right, bottom] = g.bbox;
  const sx = (x: number) => ((x - left) / (right - left)) * width;
  const sy = (y: number) => ((top - y) / (top - bottom)) * height;
  const P = new Map(g.points.map((p) => [p.id, p]));
  const at = (id: string) => { const p = P.get(id); return p ? [sx(p.x), sy(p.y)] as const : null; };
  const parts: string[] = [];
  if (g.axis) parts.push(`<line x1="${r2(sx(left))}" y1="${r2(sy(0))}" x2="${r2(sx(right))}" y2="${r2(sy(0))}" class="axis"/>`, `<line x1="${r2(sx(0))}" y1="${r2(sy(top))}" x2="${r2(sx(0))}" y2="${r2(sy(bottom))}" class="axis"/>`);
  for (const el of g.elements) {
    if (el.type === "segment") {
      const a = at(el.from), b = at(el.to); if (!a || !b) continue;
      parts.push(`<line x1="${r2(a[0])}" y1="${r2(a[1])}" x2="${r2(b[0])}" y2="${r2(b[1])}" class="shape"/>`);
      if (el.label) parts.push(`<text x="${r2((a[0] + b[0]) / 2 + 6)}" y="${r2((a[1] + b[1]) / 2 - 4)}">${esc(el.label)}</text>`);
    } else if (el.type === "line") {
      const a = at(el.through[0]), b = at(el.through[1]); if (!a || !b) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1], k = 10 * Math.max(width, height) / (Math.hypot(dx, dy) || 1);
      parts.push(`<line x1="${r2(a[0] - dx * k)}" y1="${r2(a[1] - dy * k)}" x2="${r2(a[0] + dx * k)}" y2="${r2(a[1] + dy * k)}" class="shape"/>`);
    } else if (el.type === "circle") {
      const c = at(el.center); if (!c) continue;
      const cp = P.get(el.center)!, tp = el.through ? P.get(el.through) : undefined;
      const rr = el.radius ?? (tp ? Math.hypot(tp.x - cp.x, tp.y - cp.y) : 0);
      parts.push(`<ellipse cx="${r2(c[0])}" cy="${r2(c[1])}" rx="${r2((rr / (right - left)) * width)}" ry="${r2((rr / (top - bottom)) * height)}" class="shape"/>`);
    } else if (el.type === "polygon") {
      const pts = el.vertices.map(at); if (pts.some((p) => !p)) continue;
      parts.push(`<polygon points="${pts.map((p) => `${r2(p![0])},${r2(p![1])}`).join(" ")}" class="shape fill"/>`);
    } else if (el.type === "angle") {
      const [a, o, b] = el.vertices.map(at); if (!a || !o || !b) continue;
      const a1 = Math.atan2(a[1] - o[1], a[0] - o[0]), a2 = Math.atan2(b[1] - o[1], b[0] - o[0]);
      let diff = a2 - a1; while (diff <= -Math.PI) diff += 2 * Math.PI; while (diff > Math.PI) diff -= 2 * Math.PI;
      const R = 14, right90 = Math.abs(Math.abs(diff) - Math.PI / 2) < 0.02;
      if (right90) {
        const u = [Math.cos(a1) * R * 0.8, Math.sin(a1) * R * 0.8], v = [Math.cos(a2) * R * 0.8, Math.sin(a2) * R * 0.8];
        parts.push(`<path d="M${r2(o[0] + u[0]!)} ${r2(o[1] + u[1]!)}L${r2(o[0] + u[0]! + v[0]!)} ${r2(o[1] + u[1]! + v[1]!)}L${r2(o[0] + v[0]!)} ${r2(o[1] + v[1]!)}" class="mark"/>`);
      } else {
        const e = a1 + diff;
        parts.push(`<path d="M${r2(o[0] + R * Math.cos(a1))} ${r2(o[1] + R * Math.sin(a1))}A${R} ${R} 0 0 ${diff > 0 ? 1 : 0} ${r2(o[0] + R * Math.cos(e))} ${r2(o[1] + R * Math.sin(e))}" class="mark"/>`);
      }
      if (el.label) parts.push(`<text x="${r2(o[0] + 22 * Math.cos(a1 + diff / 2))}" y="${r2(o[1] + 22 * Math.sin(a1 + diff / 2))}">${esc(el.label)}</text>`);
    }
  }
  for (const p of g.points) {
    const [x, y] = [sx(p.x), sy(p.y)];
    parts.push(`<circle cx="${r2(x)}" cy="${r2(y)}" r="2.5" class="pt"/>`, `<text x="${r2(x + 5)}" y="${r2(y - 5)}" class="lbl">${esc(p.label ?? p.id)}</text>`);
  }
  return wrap(width, height, parts);
}

function wrap(w: number, h: number, parts: string[]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img"><style>` +
    `.grid{stroke:#e5e7eb;stroke-width:1}.axis{stroke:#6b7280;stroke-width:1.2}.fn{fill:none;stroke-width:2}.fn0{stroke:#1d4ed8;fill:#1d4ed8}` +
    `.fn1{stroke:#b45309;fill:#b45309}.fn2{stroke:#047857;fill:#047857}path.fn{fill:none}.pt{fill:#111827}.shape{stroke:#111827;stroke-width:1.6;fill:none}` +
    `.fill{fill:#dbeafe;fill-opacity:.4}.mark{stroke:#b91c1c;fill:none;stroke-width:1.4}text{font:12px system-ui,sans-serif;fill:#111827}.lbl{font-weight:600}` +
    `</style>${parts.join("")}</svg>`;
}
