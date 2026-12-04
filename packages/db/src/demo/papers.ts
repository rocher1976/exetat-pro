/**
 * [DÉMO] Simulated printed exam papers, used to demo the paper-to-digital pipeline without real papers.
 *   pnpm --filter @exetat/db demo:papers          → demo/papers/html/*.html + demo/papers/manifest.json
 *   python3 scripts/render-papers.py               → demo/papers/*.jpg (printed, scanned look)
 * The manifest records which generated question sits at which number on each page, i.e. the "truth" a
 * transcriber's output can be checked against.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { prerender } from "@exetat/content/math";
import { GeometrySpec, GraphSpec, geometryToSvg, graphToSvg } from "@exetat/content";
import { generateTemplateQuestions, rng } from "./templates.js";
import { toNewQuestion, type AuthoredFile } from "./authored.js";
import type { NewQuestion } from "../question-insert.js";

const DEMO = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../demo");
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function inline(n: any): string {
  switch (n.type) {
    case "text": return esc(n.text);
    case "math": case "chem": return n.html ?? esc(n.latex ?? n.formula);
    case "quantity": return `${esc(n.value)} ${n.html ?? esc(n.unit)}`;
    case "hardBreak": return "<br>";
    default: return "";
  }
}
function block(b: any): string {
  switch (b.type) {
    case "paragraph": return `<p>${b.content.map(inline).join("")}</p>`;
    case "mathBlock": return `<div class="mb">${b.html}</div>`;
    case "graph": return `<div class="fig">${graphToSvg(GraphSpec.parse(b.spec), 260, 180)}</div>`;
    case "geometry": return `<div class="fig">${geometryToSvg(GeometrySpec.parse(b.spec), 220, 160)}</div>`;
    default: return "";
  }
}
const html = (doc: any) => doc.content.map(block).join("");

const PAPERS = [
  { id: "chimie-2025-s1", subject: "CHIM", title: "Chimie", source: "template" },
  { id: "physique-2025-s1", subject: "PHYS", title: "Physique", source: "template" },
  { id: "mathematiques-2025-s1", subject: "MATH", title: "Mathématiques", source: "template" },
  { id: "biologie-2025-s1", subject: "BIO", title: "Biologie", source: "authored" },
  { id: "francais-2025-s1", subject: "FRAN", title: "Français", source: "authored" },
  { id: "histoire-2025-s1", subject: "HIST", title: "Histoire", source: "authored" },
] as const;

async function main() {
  await mkdir(path.join(DEMO, "papers/html"), { recursive: true });
  // Papers use a different seed from the bank, so transcribing them yields new items (and some duplicates to detect).
  const templ = generateTemplateQuestions(12, 1999).filter((q) => q.type === "single_choice");
  const manifest: object[] = [];
  for (const paper of PAPERS) {
    let qs: NewQuestion[];
    if (paper.source === "template") qs = templ.filter((q) => q.objectiveCodes![0]!.startsWith(paper.subject + "."));
    else {
      const f = JSON.parse(await readFile(path.join(DEMO, "authored", `${paper.subject}.json`), "utf8")) as AuthoredFile;
      qs = f.questions.filter((q) => q.type === "mcq").map(toNewQuestion);
    }
    const r = rng(paper.id.length * 7919);
    // Shuffle, then take round-robin across objectives so one paper covers as many notions as possible.
    const groups = new Map<string, NewQuestion[]>();
    for (const q of qs.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map(([, x]) => x)) {
      const k = q.objectiveCodes![0]!; groups.set(k, [...(groups.get(k) ?? []), q]);
    }
    const picked: NewQuestion[] = [];
    for (let round = 0; picked.length < 8 && round < 10; round++) for (const g of groups.values()) if (g[round] && picked.length < 8) picked.push(g[round]!);
    qs = picked;
    const items = qs.map((q, i) => {
      const p = prerender(q) as any;
      const opts = p.config.options as any[];
      return { n: i + 1, stem: html(p.stem), options: opts.map((o) => html(o.content).replace(/^<p>|<\/p>$/g, "")),
        key: opts.findIndex((o) => o.id === p.config.correct) + 1, objective: q.objectiveCodes![0] };
    });
    const page = `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<style>
body{width:794px;margin:0;padding:48px 56px;font:14px/1.45 "Times New Roman",serif;color:#111;background:#fff}
h1{font-size:17px;text-align:center;margin:0}h2{font-size:14px;text-align:center;margin:4px 0 2px;font-weight:normal}
.meta{display:flex;justify-content:space-between;border-top:2px solid #111;border-bottom:1px solid #111;padding:4px 0;margin:10px 0 14px;font-size:12px}
.q{margin:0 0 12px;break-inside:avoid}.q p{margin:0}.n{font-weight:bold;margin-right:4px}
ol{margin:4px 0 0;padding-left:28px;columns:2;column-gap:24px}li{margin:1px 0}.fig{margin:4px 0}.mb{margin:2px 0}
.demo{position:fixed;top:300px;left:120px;transform:rotate(-30deg);font-size:96px;color:rgba(0,0,0,.06);font-weight:bold}
</style></head><body>
<div class="demo">DÉMO · FICTIF</div>
<h1>[DÉMO] RÉPUBLIQUE FICTIVE — EXAMEN BLANC</h1>
<h2>${paper.title} · Section scientifique · Session fictive 2025</h2>
<div class="meta"><span>Durée : 1 heure</span><span>Document de démonstration — ne pas utiliser en classe</span><span>Page 1/1</span></div>
${items.map((it) => `<div class="q"><span class="n">${it.n}.</span>${it.stem.replace(/^<p>/, "<p style='display:inline'>")}<ol>${it.options.map((o) => `<li>${o}</li>`).join("")}</ol></div>`).join("\n")}
</body></html>`;
    await writeFile(path.join(DEMO, "papers/html", `${paper.id}.html`), page);
    manifest.push({ paper: paper.id, subject: paper.subject, image: `${paper.id}.jpg`, items: items.map(({ n, key, objective }) => ({ n, key, objective })) });
  }
  await writeFile(path.join(DEMO, "papers/manifest.json"), JSON.stringify({ note: "[DÉMO] Answer keys for the simulated papers (option numbers 1–5).", papers: manifest }, null, 1));
  console.log(`✓ ${PAPERS.length} papers → demo/papers/html`);
}

main().catch((e) => { console.error(e); process.exit(1); });
