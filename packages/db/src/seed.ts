/**
 * Development seed. Everything created here is clearly labelled [SAMPLE] and is NOT official content.
 * Idempotent: safe to run repeatedly.
 */
import { readFile } from "node:fs/promises";
import pg from "pg";
import { hash } from "@node-rs/argon2";
import { importCurriculum } from "./curriculum.js";
import { insertGlobalQuestion, type NewQuestion } from "./question-insert.js";

const DEV_PASSWORD = "exetat-dev-2026";   // staff accounts (dev only)
const DEV_PIN = "123456";                 // sample students (dev only)

// --- tiny doc builders ---
type In = Record<string, unknown>;
const t = (text: string): In => ({ type: "text", text });
const m = (latex: string): In => ({ type: "math", latex });
const ce = (formula: string): In => ({ type: "chem", formula });
const p = (...content: In[]) => ({ type: "paragraph", content });
const doc = (...blocks: unknown[]) => ({ type: "doc", content: blocks });
const para = (...content: In[]) => doc(p(...content));
const opts = (...xs: In[][]) => xs.map((content, i) => ({ id: "ABCDE"[i]!, content: para(...content) }));

const S = { kind: "AUTHORED" };
export const SAMPLE_QUESTIONS: NewQuestion[] = [
  { type: "single_choice", objectiveCodes: ["CHIM.4H.ACI.01"], source: S, difficulty: 2,
    stem: para(t("[SAMPLE] Parmi les espèces suivantes, laquelle est un acide fort en solution aqueuse ?")),
    config: { options: [
      { id: "A", content: para(ce("CH3COOH")), feedback: para(t("L'acide acétique est un acide faible : sa dissociation est partielle.")) },
      { id: "B", content: para(ce("HCl")) },
      { id: "C", content: para(ce("NH3")), feedback: para(t("L'ammoniac est une base faible.")) },
      { id: "D", content: para(ce("H2CO3")) },
      { id: "E", content: para(ce("HF")), feedback: para(t("HF est un acide faible malgré l'électronégativité du fluor.")) },
    ], correct: "B" },
    explanation: para(t("HCl se dissocie totalement : "), ce("HCl + H2O -> H3O+ + Cl-"), t(".")) },
  { type: "numeric", objectiveCodes: ["CHIM.4H.ACI.02"], source: S, difficulty: 3,
    stem: para(t("[SAMPLE] Calculer le pH d'une solution d'acide chlorhydrique de concentration "), m("C = 1{,}0 \\times 10^{-2}\\ \\text{mol/L}"), t(".")),
    config: { answer: 2, tolerance: { kind: "absolute", value: 0.05 } },
    explanation: doc(p(t("Acide fort : "), m("[\\mathrm{H_3O^+}] = C")), { type: "mathBlock", latex: "\\mathrm{pH} = -\\log(10^{-2}) = 2" }) },
  { type: "true_false", objectiveCodes: ["CHIM.4H.ACI.02"], source: S, difficulty: 1,
    stem: para(t("[SAMPLE] À 25 °C, une solution de pH 3 est plus acide qu'une solution de pH 5.")),
    config: { correct: true }, explanation: para(t("Plus le pH est bas, plus la concentration en "), ce("H3O+"), t(" est élevée.")) },
  { type: "short_text", objectiveCodes: ["CHIM.4H.ACI.02"], source: S, difficulty: 1,
    stem: para(t("[SAMPLE] Comment qualifie-t-on une solution aqueuse de pH 7 à 25 °C ? (un mot)")),
    config: { accepted: ["neutre"] }, explanation: para(t("À 25 °C, pH = 7 correspond à une solution neutre.")) },
  { type: "single_choice", objectiveCodes: ["MATH.4H.ANA.01"], source: S, difficulty: 2,
    stem: para(t("[SAMPLE] Soit "), m("f(x) = x^3 + 2x"), t(". Quelle est la dérivée "), m("f'(x)"), t(" ?")),
    config: { options: opts([m("3x^2 + 2")], [m("3x^2 + 2x")], [m("x^2 + 2")], [m("3x + 2")], [m("x^4/4 + x^2")]), correct: "A" },
    explanation: para(t("On dérive terme à terme : "), m("(x^3)' = 3x^2"), t(" et "), m("(2x)' = 2"), t(".")) },
  { type: "numeric", objectiveCodes: ["MATH.4H.ANA.02"], source: S, difficulty: 2,
    stem: doc(
      p(t("[SAMPLE] On considère la courbe de "), m("f(x) = x^2"), t(" ci-dessous. Quelle est la pente de la tangente au point d'abscisse "), m("x = 3"), t(" ?")),
      { type: "graph", alt: "Parabole y = x² tracée pour x entre -4 et 4", spec: { xDomain: [-4, 4], yDomain: [-1, 16], functions: [{ expr: "x^2", label: "f" }], points: [{ x: 3, y: 9, label: "M" }] } }),
    config: { answer: 6, tolerance: { kind: "absolute", value: 0 } },
    explanation: para(m("f'(x) = 2x"), t(" donc "), m("f'(3) = 6"), t(".")) },
  { type: "numeric", objectiveCodes: ["MATH.3H.GEO.01"], source: S, difficulty: 1,
    stem: doc(
      p(t("[SAMPLE] Le triangle ABC est rectangle en A, avec AB = 3 cm et AC = 4 cm. Calculer BC.")),
      { type: "geometry", alt: "Triangle ABC rectangle en A", spec: { bbox: [-1, 5, 5, -1], points: [{ id: "A", x: 0, y: 0 }, { id: "B", x: 0, y: 3 }, { id: "C", x: 4, y: 0 }],
        elements: [{ type: "polygon", vertices: ["A", "B", "C"] }, { type: "segment", from: "A", to: "B", label: "3 cm" }, { type: "segment", from: "A", to: "C", label: "4 cm" }, { type: "angle", vertices: ["C", "A", "B"] }] } }),
    config: { answer: 5, tolerance: { kind: "absolute", value: 0.01 }, unit: { accepted: ["cm"], required: true, penalty: 0.5 } },
    explanation: doc({ type: "mathBlock", latex: "BC = \\sqrt{AB^2 + AC^2} = \\sqrt{9 + 16} = 5\\ \\text{cm}" }) },
  { type: "numeric", objectiveCodes: ["PHYS.4H.MEC.01"], source: S, difficulty: 2,
    stem: para(t("[SAMPLE] Un objet est lâché sans vitesse initiale. Quelle est sa vitesse après 2 s de chute libre ? On prend "), m("g = 9{,}8\\ \\text{m/s}^2"), t(".")),
    config: { answer: 19.6, tolerance: { kind: "relative", value: 0.01 }, unit: { accepted: ["m/s", "m·s⁻¹", "m.s-1"], required: true, penalty: 0.5 } },
    explanation: para(m("v = g\\,t = 9{,}8 \\times 2 = 19{,}6\\ \\text{m/s}")) },
  { type: "multiple_response", objectiveCodes: ["MATH.4H.ANA.01"], source: S, difficulty: 3,
    stem: para(t("[SAMPLE] Parmi les fonctions suivantes, lesquelles ont une dérivée constante ?")),
    config: { options: opts([m("f(x) = 5x - 1")], [m("g(x) = x^2")], [m("h(x) = -2x")], [m("k(x) = \\sqrt{x}")]), correct: ["A", "C"], scoring: "partial" },
    explanation: para(t("Seules les fonctions affines ont une dérivée constante.")) },
];

const SAMPLE_RESOURCES = [
  { code: "CHIM.4H.ACI.01", kind: "lesson", title: "[SAMPLE] Fiche : acides forts et acides faibles",
    body: doc(p(t("Un acide fort se dissocie totalement dans l'eau. Exemples : "), ce("HCl"), t(", "), ce("HNO3"), t(", "), ce("H2SO4"), t(" (1re acidité)."))) },
  { code: "CHIM.4H.ACI.02", kind: "worked_example", title: "[SAMPLE] Exemple résolu : pH d'un acide fort",
    body: doc(p(t("Pour un acide fort de concentration C :")), { type: "mathBlock", latex: "\\mathrm{pH} = -\\log C" }) },
  { code: "MATH.4H.ANA.01", kind: "lesson", title: "[SAMPLE] Fiche : dériver un polynôme",
    body: doc({ type: "mathBlock", latex: "(x^n)' = n\\,x^{n-1}" }) },
  { code: "MATH.3H.GEO.01", kind: "lesson", title: "[SAMPLE] Fiche : le théorème de Pythagore",
    body: doc({ type: "mathBlock", latex: "BC^2 = AB^2 + AC^2" }) },
];

async function main() {
  const url = process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error("DATABASE_OWNER_URL is required");
  if (process.env.NODE_ENV === "production") throw new Error("refusing to seed sample data in production");
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("BEGIN");
    const file = JSON.parse(await readFile(new URL("../seed/sample-curriculum.json", import.meta.url), "utf8"));
    const cur = await importCurriculum(c, file);
    console.log(`curriculum: ${cur.created} created, ${cur.updated} updated`);

    const pw = await hash(DEV_PASSWORD), pin = await hash(DEV_PIN);
    const user = async (email: string | null, name: string, h: string, minor = false) =>
      (await c.query(
        `INSERT INTO users (email, display_name, password_hash, is_minor) VALUES ($1,$2,$3,$4)
         ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name RETURNING id`, [email, name, h, minor])).rows[0].id as string;
    const superAdmin = await user("admin@exetat.dev", "[SAMPLE] Super Admin", pw);
    const author = await user("auteur@exetat.dev", "[SAMPLE] Auteur", pw);
    const reviewer = await user("relecteur@exetat.dev", "[SAMPLE] Relecteur", pw);
    const orgAdmin = await user("direction@exetat.dev", "[SAMPLE] Préfet des études", pw);
    const teacher = await user("prof@exetat.dev", "[SAMPLE] Professeur", pw);
    await c.query(`INSERT INTO platform_roles (user_id, role) VALUES ($1,'super_admin'),($2,'content_author'),($3,'content_reviewer') ON CONFLICT DO NOTHING`,
      [superAdmin, author, reviewer]);

    const org = (await c.query(
      `INSERT INTO organizations (name, slug, kind, licence_seats) VALUES ('[SAMPLE] Institut Exemple de Kinshasa', 'institut-exemple', 'school', 200)
       ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`)).rows[0].id;
    await c.query(`INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'org_admin'),($1,$3,'teacher') ON CONFLICT DO NOTHING`, [org, orgAdmin, teacher]);
    const track = (await c.query("SELECT id FROM curriculum_nodes WHERE code = 'SCI-BC' AND framework_id = $1", [cur.frameworkId])).rows[0].id;
    const level = (await c.query("SELECT id FROM curriculum_nodes WHERE code = '4H' AND framework_id = $1", [cur.frameworkId])).rows[0].id;
    const cls = (await c.query(
      `INSERT INTO classes (org_id, name, code, academic_year, level_id, track_id) VALUES ($1,'[SAMPLE] 4e Biochimie A','DEMO42','2026-2027',$2,$3)
       ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name RETURNING id`, [org, level, track])).rows[0].id;
    await c.query("INSERT INTO class_members (class_id, user_id, org_id, role) VALUES ($1,$2,$3,'teacher') ON CONFLICT DO NOTHING", [cls, teacher, org]);
    for (const [username, name] of [["amani", "[SAMPLE] Amani"], ["benedicte", "[SAMPLE] Bénédicte"], ["christian", "[SAMPLE] Christian"]] as const) {
      const existing = (await c.query("SELECT user_id FROM class_members WHERE class_id = $1 AND username = $2", [cls, username])).rows[0];
      const id = existing?.user_id ?? (await c.query("INSERT INTO users (display_name, password_hash) VALUES ($1,$2) RETURNING id", [name, pin])).rows[0].id;
      await c.query("INSERT INTO memberships (org_id, user_id, role) VALUES ($1,$2,'student') ON CONFLICT DO NOTHING", [org, id]);
      await c.query("INSERT INTO class_members (class_id, user_id, org_id, role, username) VALUES ($1,$2,$3,'student',$4) ON CONFLICT DO NOTHING", [cls, id, org, username]);
    }

    let created = 0;
    for (const q of SAMPLE_QUESTIONS) {
      const r = await insertGlobalQuestion(c, { ...q, isSample: true, frameworkCode: "RDC-PN-SAMPLE" }, { authorId: author, publishWithReviewer: reviewer });
      if (r.status === "invalid") throw new Error(`sample question invalid: ${r.errors.join("; ")}`);
      if (r.status === "created") created++;
    }
    console.log(`questions: ${created} created, ${SAMPLE_QUESTIONS.length - created} already present`);

    for (const r of SAMPLE_RESOURCES) {
      const exists = (await c.query("SELECT 1 FROM resources WHERE title->>'fr' = $1", [r.title])).rowCount;
      if (exists) continue;
      const id = (await c.query("INSERT INTO resources (kind, title, body, is_sample, created_by, approx_bytes) VALUES ($1,$2,$3,true,$4,$5) RETURNING id",
        [r.kind, { fr: r.title }, r.body, author, JSON.stringify(r.body).length])).rows[0].id;
      const obj = (await c.query("SELECT id FROM curriculum_nodes WHERE code = $1 AND framework_id = $2", [r.code, cur.frameworkId])).rows[0].id;
      await c.query("INSERT INTO resource_objectives (resource_id, objective_id) VALUES ($1,$2)", [id, obj]);
    }
    await c.query("COMMIT");
    console.log(`
✓ Sample data ready (all labelled [SAMPLE] — not official content)
  Staff (password "${DEV_PASSWORD}"): admin@ / auteur@ / relecteur@ / direction@ / prof@exetat.dev
  Students: class code DEMO42, usernames amani · benedicte · christian, PIN ${DEV_PIN}`);
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally {
    await c.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
