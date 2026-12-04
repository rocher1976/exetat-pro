/**
 * [DÉMO] Parametrised question templates for mathematics, physics and chemistry.
 * The correct answer — and each distractor, modelled on a typical mistake — is COMPUTED here,
 * so keys are correct by construction (docs/adr/0010-demo-data.md). Same seed ⇒ same questions.
 */
import type { NewQuestion } from "../question-insert.js";

/* ---------- deterministic randomness ---------- */
export type Rng = () => number;
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const int = (r: Rng, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
const nz = (r: Rng, lo: number, hi: number) => { let v = 0; while (v === 0) v = int(r, lo, hi); return v; };

/* ---------- formatting (French decimal comma) ---------- */
const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;
/** number → LaTeX with French comma, e.g. 19.6 → "19{,}6" */
export const tex = (x: number, d = 2) => String(round(x, d)).replace("-", "-").replace(".", "{,}");
/** number → plain French text, e.g. 19.6 → "19,6" */
export const fr = (x: number, d = 2) => String(round(x, d)).replace(".", ",");

/* ---------- doc builders ---------- */
type In = Record<string, unknown>;
const t = (text: string): In => ({ type: "text", text });
const m = (latex: string): In => ({ type: "math", latex });
const ce = (formula: string): In => ({ type: "chem", formula });
const para = (...content: In[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const doc = (...blocks: unknown[]) => ({ type: "doc", content: blocks });
const p = (...content: In[]) => ({ type: "paragraph", content });
const mb = (latex: string) => ({ type: "mathBlock", latex });

/** Polynomial a_n x^n + … → LaTeX ("3x^2 - 2x + 1"). coeffs[i] is the coefficient of x^(len-1-i). */
export function poly(coeffs: number[]): string {
  const deg = coeffs.length - 1;
  const parts: string[] = [];
  coeffs.forEach((c, i) => {
    const e = deg - i;
    if (c === 0) return;
    const abs = Math.abs(c);
    const coef = abs === 1 && e > 0 ? "" : String(abs);
    const xs = e === 0 ? "" : e === 1 ? "x" : `x^{${e}}`;
    const sign = c < 0 ? "-" : "+";
    parts.push(parts.length === 0 ? `${c < 0 ? "-" : ""}${coef}${xs}` : ` ${sign} ${coef}${xs}`);
  });
  return parts.join("") || "0";
}

/* ---------- question builders ---------- */
interface Option { latex?: string; text?: string; why?: string }
const optDoc = (o: Option) => (o.latex !== undefined ? para(m(o.latex)) : para(t(o.text!)));
const optKey = (o: Option) => (o.latex ?? o.text ?? "").replace(/\s+/g, "");

/**
 * Single-choice item. The correct option lands at a seeded position; distractors that collide with
 * the key or each other are dropped (an item with fewer than `min` distinct options is rejected).
 */
function mcq(r: Rng, objective: string, difficulty: number, stem: unknown, correct: Option, distractors: Option[], explanation: unknown, min = 4): NewQuestion | null {
  const seen = new Set([optKey(correct)]);
  const ds = distractors.filter((d) => { const k = optKey(d); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 4);
  if (ds.length + 1 < min) return null;
  const pos = int(r, 0, ds.length);
  const all = [...ds.slice(0, pos), correct, ...ds.slice(pos)];
  const ids = "ABCDE";
  return {
    type: "single_choice",
    objectiveCodes: [objective],
    difficulty,
    stem,
    explanation,
    source: { kind: "AUTHORED" },
    tags: ["demo", "template"],
    config: {
      options: all.map((o, i) => ({ id: ids[i]!, content: optDoc(o), ...(o.why ? { feedback: para(t(o.why)) } : {}) })),
      correct: ids[pos]!,
      shuffle: false,
    },
  };
}

function numeric(objective: string, difficulty: number, stem: unknown, answer: number, explanation: unknown,
  opts: { tol?: number; rel?: number; units?: string[] } = {}): NewQuestion {
  return {
    type: "numeric",
    objectiveCodes: [objective],
    difficulty,
    stem,
    explanation,
    source: { kind: "AUTHORED" },
    tags: ["demo", "template"],
    config: {
      answer,
      tolerance: opts.rel !== undefined ? { kind: "relative", value: opts.rel } : { kind: "absolute", value: opts.tol ?? 0.01 },
      ...(opts.units ? { unit: { accepted: opts.units, required: true, penalty: 0.5 } } : {}),
    },
  };
}

/** Distractors for a numeric MCQ from typical-mistake values, then near values as padding. */
const numOpts = (vals: [number, string?][], d = 2): Option[] => vals.filter(([v]) => Number.isFinite(v)).map(([v, why]) => ({ latex: tex(v, d), why }));
const pad = (answer: number, d = 2): Option[] => [1.5, 0.5, 2, 0.1, 10].map((k) => ({ latex: tex(answer * k, d) }));

/* ---------- templates ---------- */
export interface Template { objective: string; gen: (r: Rng) => NewQuestion | null }

const PY_TRIPLES: [number, number, number][] = [[3, 4, 5], [5, 12, 13], [8, 15, 17], [7, 24, 25], [6, 8, 10], [9, 12, 15], [20, 21, 29]];
const MOLECULES: { f: string; M: number; atoms: string }[] = [
  { f: "H2O", M: 18, atoms: "H, O" }, { f: "CO2", M: 44, atoms: "C, O" }, { f: "NaCl", M: 58.5, atoms: "Na, Cl" },
  { f: "H2SO4", M: 98, atoms: "H, S, O" }, { f: "CaCO3", M: 100, atoms: "Ca, C, O" }, { f: "NaOH", M: 40, atoms: "Na, O, H" },
  { f: "NH3", M: 17, atoms: "N, H" }, { f: "C6H12O6", M: 180, atoms: "C, H, O" }, { f: "HNO3", M: 63, atoms: "H, N, O" }, { f: "CH4", M: 16, atoms: "C, H" },
];
const ATOMIC = "H = 1 ; C = 12 ; N = 14 ; O = 16 ; Na = 23 ; S = 32 ; Cl = 35,5 ; Ca = 40 (en g/mol)";

export const TEMPLATES: Template[] = [
  /* ===== MATHÉMATIQUES ===== */
  { objective: "MATH.4H.ANA.01", gen: (r) => {
    const a = nz(r, -4, 5), b = int(r, -6, 6), c = int(r, -9, 9), d = int(r, -9, 9);
    return mcq(r, "MATH.4H.ANA.01", 2, para(t("Soit "), m(`f(x) = ${poly([a, b, c, d])}`), t(". Quelle est la dérivée "), m("f'(x)"), t(" ?")),
      { latex: `f'(x) = ${poly([3 * a, 2 * b, c])}` },
      [
        { latex: `f'(x) = ${poly([a, b, c])}`, why: "On a abaissé l'exposant sans le multiplier par le coefficient." },
        { latex: `f'(x) = ${poly([3 * a, 2 * b, c, d])}`, why: "La dérivée d'une constante est nulle : le terme constant disparaît." },
        { latex: `f'(x) = ${poly([3 * a, b, c])}`, why: "La dérivée de bx² est 2bx, pas bx." },
        { latex: `f'(x) = ${poly([3 * a, 0, 2 * b, c])}`, why: "La dérivée de axⁿ est n·axⁿ⁻¹ : l'exposant diminue de 1." },
      ],
      doc(p(t("On dérive terme à terme avec "), m("(x^n)' = n\\,x^{n-1}"), t(" et la dérivée d'une constante est 0 :")), mb(`f'(x) = ${poly([3 * a, 2 * b, c])}`)));
  } },
  { objective: "MATH.4H.ANA.02", gen: (r) => {
    const a = nz(r, -3, 4), b = int(r, -6, 6), c = int(r, -5, 5), x0 = int(r, -3, 4);
    const slope = 2 * a * x0 + b;
    return numeric("MATH.4H.ANA.02", 3, para(t("Quelle est la pente de la tangente à la courbe de "), m(`f(x) = ${poly([a, b, c])}`), t(" au point d'abscisse "), m(`x = ${x0}`), t(" ?")),
      slope, doc(p(t("La pente de la tangente en "), m("x_0"), t(" est "), m("f'(x_0)"), t(".")), mb(`f'(x) = ${poly([2 * a, b])} \\quad\\Rightarrow\\quad f'(${x0}) = ${slope}`)), { tol: 0 });
  } },
  { objective: "MATH.4H.ANA.03", gen: (r) => {
    const r1 = nz(r, -7, 7); let r2 = nz(r, -7, 7);
    while (r2 === r1 || r2 === -r1) r2 = nz(r, -7, 7);
    const [lo, hi] = [Math.min(r1, r2), Math.max(r1, r2)];
    const s = (x: number, y: number) => `x = ${Math.min(x, y)} \\text{ ou } x = ${Math.max(x, y)}`;
    return mcq(r, "MATH.4H.ANA.03", 3, para(t("Résoudre dans ℝ l'équation "), m(`${poly([1, -(lo + hi), lo * hi])} = 0`), t(".")),
      { latex: s(lo, hi) },
      [
        { latex: s(-lo, -hi), why: "Les signes sont inversés : si (x − a)(x − b) = 0, alors x = a ou x = b." },
        { latex: s(lo, -hi), why: "Vérifiez en remplaçant x : une seule de ces deux valeurs annule l'équation." },
        { latex: s(-lo, hi), why: "Vérifiez en remplaçant x : une seule de ces deux valeurs annule l'équation." },
        { latex: `x = ${lo + hi} \\text{ ou } x = ${lo * hi}`, why: "Ce sont la somme et le produit des racines, pas les racines." },
      ],
      doc(p(t("On cherche deux nombres de somme "), m(String(lo + hi)), t(" et de produit "), m(String(lo * hi)), t(" (ou on calcule le discriminant) :")),
        mb(`${poly([1, -(lo + hi), lo * hi])} = (x ${lo < 0 ? "+" : "-"} ${Math.abs(lo)})(x ${hi < 0 ? "+" : "-"} ${Math.abs(hi)})`)));
  } },
  { objective: "MATH.4H.ANA.04", gen: (r) => {
    const a = nz(r, -3, 3), b = int(r, -6, 6), c = int(r, -9, 9), k = nz(r, -4, 4);
    const v = a * k * k + b * k + c;
    return numeric("MATH.4H.ANA.04", 1, para(t("Soit "), m(`f(x) = ${poly([a, b, c])}`), t(". Calculer "), m(`f(${k})`), t(".")),
      v, doc(mb(`f(${k}) = ${a}\\times(${k})^2 ${b < 0 ? "-" : "+"} ${Math.abs(b)}\\times(${k}) ${c < 0 ? "-" : "+"} ${Math.abs(c)} = ${v}`)), { tol: 0 });
  } },
  { objective: "MATH.3H.GEO.01", gen: (r) => {
    const [a0, b0, c0] = pick(r, PY_TRIPLES); const k = pick(r, [1, 1, 2, 3]);
    const [a, b, c] = [a0 * k, b0 * k, c0 * k];
    const askHyp = r() < 0.6;
    const figure = { type: "geometry", alt: "Triangle ABC rectangle en A", spec: {
      bbox: [-0.15 * b, 1.2 * a, 1.25 * b, -0.2 * a], axis: false, interactive: false,
      points: [{ id: "A", x: 0, y: 0, fixed: true }, { id: "B", x: 0, y: a, fixed: true }, { id: "C", x: b, y: 0, fixed: true }],
      elements: [{ type: "polygon", vertices: ["A", "B", "C"] }, { type: "angle", vertices: ["C", "A", "B"] }] } };
    return askHyp
      ? numeric("MATH.3H.GEO.01", 1, doc(p(t(`Le triangle ABC est rectangle en A, avec AB = ${a} cm et AC = ${b} cm. Calculer BC.`)), figure), c,
          doc(mb(`BC = \\sqrt{AB^2 + AC^2} = \\sqrt{${a * a} + ${b * b}} = ${c}\\ \\text{cm}`)), { units: ["cm"] })
      : numeric("MATH.3H.GEO.01", 2, doc(p(t(`Le triangle ABC est rectangle en A, avec BC = ${c} cm et AB = ${a} cm. Calculer AC.`)), figure), b,
          doc(mb(`AC = \\sqrt{BC^2 - AB^2} = \\sqrt{${c * c} - ${a * a}} = ${b}\\ \\text{cm}`)), { units: ["cm"] });
  } },
  { objective: "MATH.3H.GEO.02", gen: (r) => {
    const ang = pick(r, [30, 45, 60]); const h = pick(r, [4, 6, 8, 10, 12, 20]);
    const fn = pick(r, ["sin", "cos"] as const);
    const val = (fn === "sin" ? Math.sin : Math.cos)((ang * Math.PI) / 180) * h;
    const side = fn === "sin" ? "opposé" : "adjacent";
    return numeric("MATH.3H.GEO.02", 3, para(t(`Dans un triangle rectangle, l'hypoténuse mesure ${h} cm et un angle aigu mesure ${ang}°. Calculer la longueur du côté ${side} à cet angle (arrondir au centième).`)),
      round(val, 2), doc(p(m(`\\text{${side}} = \\text{hypoténuse} \\times \\${fn}(${ang}^\\circ) = ${h} \\times \\${fn}(${ang}^\\circ) \\approx ${tex(val)}\\ \\text{cm}`))), { tol: 0.02 });
  } },
  { objective: "MATH.3H.GEO.03", gen: (r) => {
    const R = int(r, 2, 9), B = int(r, 2, 9), G = int(r, 1, 6), N = R + B + G;
    const g = (x: number, y: number): number => (y ? g(y, x % y) : x);
    const frac = (n: number, d: number) => { const k = g(n, d); return `\\frac{${n / k}}{${d / k}}`; };
    return mcq(r, "MATH.3H.GEO.03", 2, para(t(`Une urne contient ${R} boules rouges, ${B} bleues et ${G} vertes. On tire une boule au hasard. Quelle est la probabilité de tirer une boule rouge ?`)),
      { latex: frac(R, N) },
      [
        { latex: frac(R, B + G), why: "Le dénominateur est le nombre TOTAL de boules, rouges comprises." },
        { latex: frac(B + G, N), why: "C'est la probabilité de ne PAS tirer une boule rouge." },
        { latex: frac(1, N), why: "C'est la probabilité de tirer une boule précise, pas une boule rouge quelconque." },
        { latex: frac(1, 3), why: "Les trois couleurs ne sont pas équiprobables : elles n'ont pas le même nombre de boules." },
        { latex: frac(R, N + R) },
      ],
      para(m(`P(\\text{rouge}) = \\frac{\\text{nombre de rouges}}{\\text{total}} = \\frac{${R}}{${N}}${frac(R, N) !== `\\frac{${R}}{${N}}` ? ` = ${frac(R, N)}` : ""}`)));
  } },
  { objective: "MATH.3H.GEO.04", gen: (r) => {
    const n = int(r, 5, 7); const xs = Array.from({ length: n }, () => int(r, 4, 19));
    const mean = xs.reduce((s, x) => s + x, 0) / n;
    return numeric("MATH.3H.GEO.04", 1, para(t(`Voici les notes sur 20 d'un élève : ${xs.join(" ; ")}. Calculer sa moyenne (arrondir au centième).`)),
      round(mean, 2), para(m(`\\bar{x} = \\frac{${xs.join(" + ")}}{${n}} = \\frac{${xs.reduce((s, x) => s + x, 0)}}{${n}} \\approx ${tex(mean)}`)), { tol: 0.01 });
  } },

  /* ===== PHYSIQUE ===== */
  { objective: "PHYS.4H.MEC.01", gen: (r) => {
    const g = pick(r, [9.8, 10]); const tt = pick(r, [1, 1.5, 2, 2.5, 3, 4]);
    if (r() < 0.5) {
      const v = g * tt;
      return numeric("PHYS.4H.MEC.01", 2, para(t(`Un objet est lâché sans vitesse initiale. Quelle est sa vitesse après ${fr(tt)} s de chute libre ? On prend `), m(`g = ${tex(g)}\\ \\text{m/s}^2`), t(".")),
        round(v, 2), para(m(`v = g\\,t = ${tex(g)} \\times ${tex(tt)} = ${tex(v)}\\ \\text{m/s}`)), { rel: 0.01, units: ["m/s", "m·s⁻¹", "m.s-1", "m s-1"] });
    }
    const h = 0.5 * g * tt * tt;
    return mcq(r, "PHYS.4H.MEC.01", 3, para(t(`Une pierre tombe en chute libre sans vitesse initiale pendant ${fr(tt)} s (`), m(`g = ${tex(g)}\\ \\text{m/s}^2`), t("). Quelle hauteur a-t-elle parcourue ?")),
      { latex: `${tex(h)}\\ \\text{m}` },
      [
        { latex: `${tex(g * tt * tt)}\\ \\text{m}`, why: "La formule est h = ½ g t² : le facteur ½ a été oublié." },
        { latex: `${tex(0.5 * g * tt)}\\ \\text{m}`, why: "Le temps doit être élevé au carré." },
        { latex: `${tex(g * tt)}\\ \\text{m}`, why: "g·t donne la vitesse (en m/s), pas la hauteur." },
        { latex: `${tex(0.5 * g * g * tt)}\\ \\text{m}`, why: "C'est t qui est au carré, pas g." },
      ],
      para(m(`h = \\tfrac{1}{2} g\\,t^2 = \\tfrac{1}{2} \\times ${tex(g)} \\times ${tex(tt)}^2 = ${tex(h)}\\ \\text{m}`)));
  } },
  { objective: "PHYS.4H.MEC.02", gen: (r) => {
    const v = pick(r, [40, 50, 60, 72, 80, 90, 100]); const tt = pick(r, [0.5, 1.5, 2, 2.5, 3]);
    const d = v * tt;
    if (r() < 0.5) return numeric("PHYS.4H.MEC.02", 1, para(t(`Un bus roule à vitesse constante de ${v} km/h pendant ${fr(tt)} h. Quelle distance parcourt-il (en km) ?`)),
      d, para(m(`d = v\\,t = ${v} \\times ${tex(tt)} = ${tex(d)}\\ \\text{km}`)), { tol: 0.01 });
    return numeric("PHYS.4H.MEC.02", 2, para(t(`Un camion parcourt ${fr(d)} km à la vitesse constante de ${v} km/h. Combien de temps dure le trajet (en heures) ?`)),
      tt, para(m(`t = \\frac{d}{v} = \\frac{${tex(d)}}{${v}} = ${tex(tt)}\\ \\text{h}`)), { tol: 0.01 });
  } },
  { objective: "PHYS.4H.MEC.03", gen: (r) => {
    const mass = pick(r, [2, 4, 5, 8, 10, 20, 50]); const a = pick(r, [0.5, 1.5, 2, 3, 4]);
    const F = mass * a;
    return mcq(r, "PHYS.4H.MEC.03", 2, para(t(`Une force résultante de ${fr(F)} N s'exerce sur un objet de ${mass} kg. Quelle est son accélération ?`)),
      { latex: `${tex(a)}\\ \\text{m/s}^2` },
      [
        { latex: `${tex(F * mass)}\\ \\text{m/s}^2`, why: "D'après F = m·a, a = F / m : il faut diviser, pas multiplier." },
        { latex: `${tex(mass / F, 3)}\\ \\text{m/s}^2`, why: "Le rapport est inversé : a = F / m." },
        { latex: `${tex(F / (mass * 9.8), 3)}\\ \\text{m/s}^2`, why: "Le poids n'intervient pas ici : on utilise directement la masse." },
        { latex: `${tex(F - mass)}\\ \\text{m/s}^2` },
      ],
      para(m(`a = \\frac{F}{m} = \\frac{${tex(F)}}{${mass}} = ${tex(a)}\\ \\text{m/s}^2`)));
  } },
  { objective: "PHYS.4H.MEC.04", gen: (r) => {
    const mass = pick(r, [2, 4, 10, 50, 60, 1000]); const v = pick(r, [2, 3, 4, 5, 10, 20]);
    const E = 0.5 * mass * v * v;
    return mcq(r, "PHYS.4H.MEC.04", 2, para(t(`Quelle est l'énergie cinétique d'un objet de ${mass} kg qui se déplace à ${v} m/s ?`)),
      { latex: `${tex(E)}\\ \\text{J}` },
      [
        { latex: `${tex(mass * v * v)}\\ \\text{J}`, why: "La formule est Ec = ½ m v² : le facteur ½ a été oublié." },
        { latex: `${tex(0.5 * mass * v)}\\ \\text{J}`, why: "La vitesse doit être élevée au carré." },
        { latex: `${tex(0.5 * mass * mass * v)}\\ \\text{J}`, why: "C'est la vitesse qui est au carré, pas la masse." },
        { latex: `${tex(mass * v)}\\ \\text{J}`, why: "m·v est la quantité de mouvement, pas l'énergie." },
      ],
      para(m(`E_c = \\tfrac{1}{2} m v^2 = \\tfrac{1}{2} \\times ${mass} \\times ${v}^2 = ${tex(E)}\\ \\text{J}`)));
  } },
  { objective: "PHYS.3H.ELE.01", gen: (r) => {
    const R = pick(r, [10, 20, 47, 100, 220, 330]); const I = pick(r, [0.1, 0.2, 0.5, 1, 1.5, 2]);
    const U = R * I;
    const mode = int(r, 0, 2);
    if (mode === 0) return numeric("PHYS.3H.ELE.01", 1, para(t(`Un conducteur ohmique de résistance ${R} Ω est traversé par un courant de ${fr(I)} A. Quelle est la tension à ses bornes ?`)),
      round(U, 2), para(m(`U = R\\,I = ${R} \\times ${tex(I)} = ${tex(U)}\\ \\text{V}`)), { tol: 0.01, units: ["V"] });
    if (mode === 1) return numeric("PHYS.3H.ELE.01", 2, para(t(`Une tension de ${fr(U)} V est appliquée aux bornes d'une résistance de ${R} Ω. Quelle est l'intensité du courant ?`)),
      I, para(m(`I = \\frac{U}{R} = \\frac{${tex(U)}}{${R}} = ${tex(I)}\\ \\text{A}`)), { rel: 0.01, units: ["A"] });
    return numeric("PHYS.3H.ELE.01", 2, para(t(`Sous une tension de ${fr(U)} V, un résistor est traversé par ${fr(I)} A. Quelle est sa résistance ?`)),
      R, para(m(`R = \\frac{U}{I} = \\frac{${tex(U)}}{${tex(I)}} = ${R}\\ \\Omega`)), { rel: 0.01, units: ["Ω", "ohm", "ohms", "Ohm"] });
  } },
  { objective: "PHYS.3H.ELE.02", gen: (r) => {
    const pair = pick(r, [[6, 3], [12, 6], [4, 4], [10, 15], [20, 30], [12, 4], [60, 30]] as const);
    const [R1, R2] = pair; const par = (R1 * R2) / (R1 + R2), ser = R1 + R2;
    if (r() < 0.5) return mcq(r, "PHYS.3H.ELE.02", 3, para(t(`Deux résistances de ${R1} Ω et ${R2} Ω sont montées en parallèle. Quelle est la résistance équivalente ?`)),
      { latex: `${tex(par)}\\ \\Omega` },
      [
        { latex: `${tex(ser)}\\ \\Omega`, why: "C'est le montage en série qui additionne les résistances." },
        { latex: `${tex(R1 * R2)}\\ \\Omega`, why: "Il faut diviser le produit par la somme : R = R₁R₂ / (R₁ + R₂)." },
        { latex: `${tex(1 / R1 + 1 / R2, 3)}\\ \\Omega`, why: "C'est 1/R qui vaut 1/R₁ + 1/R₂ : il faut encore prendre l'inverse." },
        { latex: `${tex(ser / 2)}\\ \\Omega`, why: "La moyenne des résistances n'est pas la résistance équivalente." },
      ],
      para(m(`R_{eq} = \\frac{R_1 R_2}{R_1 + R_2} = \\frac{${R1} \\times ${R2}}{${R1} + ${R2}} = ${tex(par)}\\ \\Omega`)));
    return numeric("PHYS.3H.ELE.02", 1, para(t(`Trois résistances de ${R1} Ω, ${R2} Ω et ${R1} Ω sont montées en série. Quelle est la résistance équivalente (en Ω) ?`)),
      2 * R1 + R2, para(m(`R_{eq} = ${R1} + ${R2} + ${R1} = ${2 * R1 + R2}\\ \\Omega`)), { tol: 0 });
  } },
  { objective: "PHYS.3H.ELE.03", gen: (r) => {
    const U = pick(r, [12, 110, 220, 230]); const I = pick(r, [0.5, 1, 2, 2.5, 5, 10]);
    return numeric("PHYS.3H.ELE.03", 1, para(t(`Un appareil branché sous ${U} V est traversé par un courant de ${fr(I)} A. Quelle est sa puissance électrique ?`)),
      U * I, para(m(`P = U\\,I = ${U} \\times ${tex(I)} = ${tex(U * I)}\\ \\text{W}`)), { tol: 0.01, units: ["W"] });
  } },
  { objective: "PHYS.3H.ELE.04", gen: (r) => {
    const P = pick(r, [60, 100, 500, 1000, 1500, 2000]); const h = pick(r, [2, 3, 4, 5, 8, 10]);
    const kWh = (P * h) / 1000;
    const item = pick(r, ["une ampoule", "un ventilateur", "un fer à repasser", "un congélateur", "une bouilloire"]);
    return mcq(r, "PHYS.3H.ELE.04", 2, para(t(`${item[0]!.toUpperCase()}${item.slice(1)} de ${P} W fonctionne pendant ${h} heures. Quelle énergie électrique consomme-t-il ?`)),
      { latex: `${tex(kWh, 3)}\\ \\text{kWh}` },
      [
        { latex: `${tex(P * h)}\\ \\text{kWh}`, why: "P × t donne des Wh : il faut diviser par 1000 pour obtenir des kWh." },
        { latex: `${tex(P / h, 3)}\\ \\text{kWh}`, why: "L'énergie est le produit P × t, pas le quotient." },
        { latex: `${tex(kWh / 1000, 4)}\\ \\text{kWh}`, why: "La conversion en kWh a été faite deux fois." },
        { latex: `${tex(kWh * 60, 3)}\\ \\text{kWh}`, why: "La durée est déjà en heures : inutile de la convertir en minutes." },
      ],
      para(m(`E = P\\,t = ${P}\\ \\text{W} \\times ${h}\\ \\text{h} = ${P * h}\\ \\text{Wh} = ${tex(kWh, 3)}\\ \\text{kWh}`)));
  } },

  /* ===== CHIMIE ===== */
  { objective: "CHIM.4H.ACI.01", gen: (r) => {
    const n = int(r, 1, 5); const a = pick(r, [1, 1, 2, 5]);
    const C = a * 10 ** -n; const pH = -Math.log10(C);
    const acid = pick(r, ["HCl", "HNO3"]);
    return numeric("CHIM.4H.ACI.01", a === 1 ? 2 : 3, para(t("On dissout de l'acide fort "), ce(acid), t(" dans l'eau ; la concentration de la solution est "), m(`C = ${a === 1 ? "" : `${a} \\times `}10^{-${n}}\\ \\text{mol/L}`), t(". Calculer le pH (au centième).")),
      round(pH, 2), doc(p(t("Pour un monoacide fort, "), m("[\\mathrm{H_3O^+}] = C"), t(" donc :")), mb(`\\mathrm{pH} = -\\log C = -\\log(${a === 1 ? "" : `${a} \\times `}10^{-${n}}) \\approx ${tex(pH)}`)), { tol: 0.05 });
  } },
  { objective: "CHIM.4H.ACI.02", gen: (r) => {
    const n = int(r, 1, 5); const base = pick(r, ["NaOH", "KOH"]);
    return mcq(r, "CHIM.4H.ACI.02", 2, para(t("Quel est le pH à 25 °C d'une solution de base forte "), ce(base), t(" de concentration "), m(`10^{-${n}}\\ \\text{mol/L}`), t(" ?")),
      { latex: String(14 - n) },
      [
        { latex: String(n), why: "n est le pOH : à 25 °C, pH = 14 − pOH." },
        { latex: String(14 + n), why: "Le pH d'une solution aqueuse à 25 °C reste entre 0 et 14 ici : pH = 14 − pOH." },
        { latex: String(7 + n), why: "Le produit ionique de l'eau donne pH + pOH = 14, pas 7." },
        { latex: String(13 - n) },
        { latex: String(15 - n) },
      ],
      doc(p(m(`[\\mathrm{OH^-}] = 10^{-${n}}`), t(" donc "), m(`\\mathrm{pOH} = ${n}`), t(" et à 25 °C :")), mb(`\\mathrm{pH} = 14 - ${n} = ${14 - n}`)));
  } },
  { objective: "CHIM.4H.ACI.03", gen: (r) => {
    const Ca = pick(r, [0.1, 0.05, 0.2]); const Va = pick(r, [10, 20, 25]); const Cb = pick(r, [0.1, 0.2, 0.05]);
    const Vb = (Ca * Va) / Cb;
    return numeric("CHIM.4H.ACI.03", 3, para(t("On dose "), m(`${Va}\\ \\text{mL}`), t(" d'acide chlorhydrique de concentration "), m(`${tex(Ca)}\\ \\text{mol/L}`), t(" par une solution de soude à "), m(`${tex(Cb)}\\ \\text{mol/L}`), t(". Quel volume de soude (en mL) faut-il verser pour atteindre l'équivalence ?")),
      round(Vb, 2), doc(p(t("À l'équivalence, "), m("C_a V_a = C_b V_b"), t(" :")), mb(`V_b = \\frac{C_a V_a}{C_b} = \\frac{${tex(Ca)} \\times ${Va}}{${tex(Cb)}} = ${tex(Vb)}\\ \\text{mL}`)), { tol: 0.01 });
  } },
  { objective: "CHIM.4H.ACI.04", gen: (r) => {
    const pH = pick(r, [1.5, 2, 3.2, 4.8, 6.1, 7, 7, 8.4, 9.5, 11, 12.7]);
    const kind = pH < 7 ? "acide" : pH > 7 ? "basique" : "neutre";
    const why: Record<string, string> = {
      acide: "À 25 °C, une solution est acide si pH < 7.", basique: "À 25 °C, une solution est basique si pH > 7.", neutre: "À 25 °C, une solution est neutre si pH = 7.",
    };
    const all = ["acide", "basique", "neutre"].filter((k) => k !== kind);
    return mcq(r, "CHIM.4H.ACI.04", 1, para(t(`À 25 °C, une solution a un pH de ${fr(pH, 1)}. Cette solution est :`)),
      { text: kind }, all.map((k) => ({ text: k, why: why[kind] })),
      para(t(`${why[kind]} Ici pH = ${fr(pH, 1)}, donc la solution est ${kind}.`)), 3);
  } },
  { objective: "CHIM.3H.STO.01", gen: (r) => {
    const mol = pick(r, MOLECULES);
    return numeric("CHIM.3H.STO.01", 2, doc(p(t("Calculer la masse molaire de "), ce(mol.f), t(" (en g/mol).")), p(t(`Masses molaires atomiques : ${ATOMIC}.`))),
      mol.M, para(t("On additionne les masses molaires atomiques de tous les atomes de la formule "), ce(mol.f), t(" : "), m(`M = ${tex(mol.M, 1)}\\ \\text{g/mol}`), t(".")), { tol: 0.01 });
  } },
  { objective: "CHIM.3H.STO.02", gen: (r) => {
    const mol = pick(r, MOLECULES); const n = pick(r, [0.1, 0.2, 0.25, 0.5, 1, 2]);
    const mass = mol.M * n;
    return mcq(r, "CHIM.3H.STO.02", 2, doc(p(t("Quelle quantité de matière contient un échantillon de "), m(`${tex(mass)}\\ \\text{g}`), t(" de "), ce(mol.f), t(" ?")), p(t("Masse molaire : "), m(`M = ${tex(mol.M, 1)}\\ \\text{g/mol}`), t("."))),
      { latex: `${tex(n, 3)}\\ \\text{mol}` },
      [
        { latex: `${tex(mass * mol.M)}\\ \\text{mol}`, why: "n = m / M : il faut diviser la masse par la masse molaire." },
        { latex: `${tex(mol.M / mass, 3)}\\ \\text{mol}`, why: "Le rapport est inversé : n = m / M." },
        { latex: `${tex(mass)}\\ \\text{mol}`, why: "La masse (en g) n'est pas une quantité de matière (en mol)." },
        { latex: `${tex(n * 10, 3)}\\ \\text{mol}` },
      ],
      para(m(`n = \\frac{m}{M} = \\frac{${tex(mass)}}{${tex(mol.M, 1)}} = ${tex(n, 3)}\\ \\text{mol}`)));
  } },
  { objective: "CHIM.3H.STO.03", gen: (r) => {
    const n = pick(r, [0.01, 0.02, 0.05, 0.1, 0.2]); const V = pick(r, [100, 200, 250, 500]);
    const C = n / (V / 1000);
    return mcq(r, "CHIM.3H.STO.03", 2, para(t("On dissout "), m(`${tex(n)}\\ \\text{mol}`), t(` de soluté dans de l'eau pour obtenir ${V} mL de solution. Quelle est la concentration molaire ?`)),
      { latex: `${tex(C, 3)}\\ \\text{mol/L}` },
      [
        { latex: `${tex(n / V, 5)}\\ \\text{mol/L}`, why: "Le volume doit être converti en litres : 1 mL = 0,001 L." },
        { latex: `${tex(n * (V / 1000), 4)}\\ \\text{mol/L}`, why: "C = n / V : il faut diviser par le volume, pas multiplier." },
        { latex: `${tex(V / 1000 / n, 3)}\\ \\text{mol/L}`, why: "Le rapport est inversé : C = n / V." },
        { latex: `${tex(C * 10, 3)}\\ \\text{mol/L}` },
      ],
      para(m(`C = \\frac{n}{V} = \\frac{${tex(n)}}{${tex(V / 1000, 3)}} = ${tex(C, 3)}\\ \\text{mol/L}`)));
  } },
  { objective: "CHIM.3H.STO.04", gen: (r) => {
    const C1 = pick(r, [1, 0.5, 2, 0.1]); const k = pick(r, [2, 4, 5, 10]); const V2 = pick(r, [100, 200, 250, 500]);
    const C2 = C1 / k; const V1 = V2 / k;
    return numeric("CHIM.3H.STO.04", 3, para(t("On veut préparer "), m(`${V2}\\ \\text{mL}`), t(" d'une solution de concentration "), m(`${tex(C2, 3)}\\ \\text{mol/L}`), t(" à partir d'une solution mère à "), m(`${tex(C1)}\\ \\text{mol/L}`), t(". Quel volume de solution mère faut-il prélever (en mL) ?")),
      round(V1, 2), doc(p(t("La quantité de soluté se conserve lors de la dilution : "), m("C_1 V_1 = C_2 V_2"), t(".")), mb(`V_1 = \\frac{C_2 V_2}{C_1} = \\frac{${tex(C2, 3)} \\times ${V2}}{${tex(C1)}} = ${tex(V1)}\\ \\text{mL}`)), { tol: 0.01 });
  } },
];

/** Generate up to `perTemplate` distinct items per template (duplicates by content are skipped). */
export function generateTemplateQuestions(perTemplate = 10, seed = 2026): NewQuestion[] {
  const out: NewQuestion[] = [];
  TEMPLATES.forEach((tpl, ti) => {
    const seen = new Set<string>();
    for (let attempt = 0; attempt < perTemplate * 8 && seen.size < perTemplate; attempt++) {
      const q = tpl.gen(rng(seed * 1000 + ti * 97 + attempt));
      if (!q) continue;
      const key = JSON.stringify(q.stem);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(q);
    }
  });
  return out;
}
