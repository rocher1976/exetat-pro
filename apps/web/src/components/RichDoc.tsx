/**
 * Renders the JSON AST. There is no path from stored content to raw HTML:
 * text goes through React (escaped); math arrives pre-rendered by the server's KaTeX
 * (trust disabled, docs/adr/0009); graphics go through our SVG renderer, which escapes every label.
 * The student bundle deliberately ships no KaTeX/zod JavaScript.
 */
import { Fragment, type ReactNode } from "react";
import { geometryToSvg, graphToSvg } from "@exetat/content/svg";
import type { Block, Doc, Inline } from "@exetat/content";

/** Server-rendered math; falls back to showing the source if a node arrives without `html`. */
function Tex({ node, display }: { node: { html?: string; latex?: string; formula?: string }; display?: boolean }) {
  if (!node.html) return <code>{node.latex ?? node.formula}</code>;
  return display ? <div className="math-block" dangerouslySetInnerHTML={{ __html: node.html }} /> : <span dangerouslySetInnerHTML={{ __html: node.html }} />;
}

const Svg = ({ svg, alt }: { svg: string; alt: string }) => (
  <figure className="figure" role="img" aria-label={alt} dangerouslySetInnerHTML={{ __html: svg }} />
);

function renderInline(n: Inline, i: number, blank?: (id: string) => ReactNode): ReactNode {
  switch (n.type) {
    case "text": {
      let el: ReactNode = n.text;
      for (const m of n.marks ?? []) {
        el = m === "bold" ? <strong>{el}</strong> : m === "italic" ? <em>{el}</em> : m === "underline" ? <u>{el}</u>
          : m === "sub" ? <sub>{el}</sub> : m === "sup" ? <sup>{el}</sup> : <code>{el}</code>;
      }
      return <Fragment key={i}>{el}</Fragment>;
    }
    case "math": case "chem": return <Tex key={i} node={n} />;
    case "quantity": return <span key={i} className="qty">{n.value.replace(".", ",")}&nbsp;<Tex node={{ ...n, latex: n.unit }} /></span>;
    case "blank": return <Fragment key={i}>{blank ? blank(n.id) : <span className="blank">_____</span>}</Fragment>;
    case "hardBreak": return <br key={i} />;
  }
}
const inlines = (xs: Inline[] | undefined, blank?: (id: string) => ReactNode) => xs?.map((n, i) => renderInline(n, i, blank));

function renderBlock(b: Block, i: number, blank?: (id: string) => ReactNode): ReactNode {
  switch (b.type) {
    case "paragraph": return <p key={i}>{inlines(b.content, blank)}</p>;
    case "heading": { const H = `h${b.level}` as "h2"; return <H key={i}>{inlines(b.content)}</H>; }
    case "mathBlock": return <Tex key={i} node={b} display />;
    case "codeBlock": return <pre key={i}><code>{b.code}</code></pre>;
    case "table": return (
      <div key={i} className="table-wrap"><table><tbody>{b.rows.map((r, ri) => (
        <tr key={ri}>{r.cells.map((c, ci) => c.header ? <th key={ci}>{inlines(c.content)}</th> : <td key={ci}>{inlines(c.content)}</td>)}</tr>
      ))}</tbody></table></div>);
    case "list": { const L = b.ordered ? "ol" : "ul"; return <L key={i}>{b.items.map((it, k) => <li key={k}>{it.map((x, j) => renderBlock(x, j, blank))}</li>)}</L>; }
    case "graph": return <Svg key={i} alt={b.alt} svg={graphToSvg(b.spec)} />;
    case "geometry": return <Svg key={i} alt={b.alt} svg={geometryToSvg(b.spec)} />;
    case "image": return (
      <figure key={i} className="figure">
        <img src={`/api/assets/${b.assetId}?w=640`} alt={b.alt} loading="lazy" decoding="async" />
        {b.caption && <figcaption>{inlines(b.caption)}{b.credit && <small> — {b.credit}</small>}</figcaption>}
      </figure>);
    case "drawing": return <img key={i} src={`/api/assets/${b.svgAssetId}`} alt={b.alt} loading="lazy" />;
    case "audio": return <audio key={i} controls preload="none" src={`/api/assets/${b.assetId}`} />;
  }
}

export function RichDoc({ doc, blank, className }: { doc: Doc | null | undefined; blank?: (id: string) => ReactNode; className?: string }) {
  if (!doc) return null;
  return <div className={`rich ${className ?? ""}`}>{doc.content.map((b, i) => renderBlock(b, i, blank))}</div>;
}
