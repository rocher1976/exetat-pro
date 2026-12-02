/**
 * Curriculum import/export in the native JSON format `exetat.curriculum/v1`.
 * Spec: docs/curriculum-format.md. Import is idempotent (upsert by framework + code).
 */
import { z } from "zod";
import type { Tx } from "./pool.js";

const code = z.string().regex(/^[A-Z0-9][A-Z0-9._-]{0,63}$/, "codes are UPPERCASE letters, digits, . _ -");
const I18n = z.object({ fr: z.string().min(1).max(300) }).catchall(z.string().max(300));
const node = { code, title: I18n, description: z.record(z.string()).optional() };

const Objective = z.object(node);
const Topic = z.object({ ...node, objectives: z.array(Objective).default([]) });
const Unit = z.object({ ...node, level: code.optional(), topics: z.array(Topic).default([]) });

export const CurriculumFile = z.object({
  format: z.literal("exetat.curriculum/v1"),
  sample: z.boolean().default(false),
  framework: z.object({ ...node, effectiveFrom: z.string().date().optional(), effectiveTo: z.string().date().optional() }),
  levels: z.array(z.object(node)).default([]),
  tracks: z.array(z.object({
    ...node,
    parent: code.optional(),   // e.g. SCI-BC under SCI
    subjects: z.array(z.object({ subject: code, level: code.optional(), coefficient: z.number().positive().default(1), weeklyHours: z.number().positive().optional() })).default([]),
  })).default([]),
  subjects: z.array(z.object({ ...node, units: z.array(Unit).default([]) })).default([]),
});
export type CurriculumFile = z.infer<typeof CurriculumFile>;

export interface ImportReport { frameworkId: string; created: number; updated: number; errors: string[] }

export async function importCurriculum(tx: Tx, input: unknown): Promise<ImportReport> {
  const f = CurriculumFile.parse(input);
  const errors: string[] = [];
  let created = 0, updated = 0;

  // Uniqueness of codes inside the file.
  const all = [f.framework.code, ...f.levels.map((l) => l.code), ...f.tracks.map((t) => t.code),
    ...f.subjects.flatMap((s) => [s.code, ...s.units.flatMap((u) => [u.code, ...u.topics.flatMap((t) => [t.code, ...t.objectives.map((o) => o.code)])])])];
  const dupes = all.filter((c, i) => all.indexOf(c) !== i);
  if (dupes.length) return { frameworkId: "", created, updated, errors: [`duplicate codes: ${[...new Set(dupes)].join(", ")}`] };

  const fw = (await tx.query(
    `INSERT INTO curriculum_nodes (kind, code, title, description, effective_from, effective_to, is_sample)
     VALUES ('framework', $1, $2, $3, COALESCE($4::date, CURRENT_DATE), $5, $6)
     ON CONFLICT (code) WHERE framework_id IS NULL DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description,
       effective_to = EXCLUDED.effective_to
     RETURNING id, (xmax = 0) AS inserted`,
    [f.framework.code, f.framework.title, f.framework.description ?? {}, f.framework.effectiveFrom ?? null, f.framework.effectiveTo ?? null, f.sample])).rows[0];
  const fwId: string = fw.id;
  fw.inserted ? created++ : updated++;

  const ids = new Map<string, string>();
  const upsert = async (kind: string, n: { code: string; title: unknown; description?: unknown }, parent: string | null, position: number, levelCode?: string) => {
    const levelId = levelCode ? ids.get(levelCode) : null;
    if (levelCode && !levelId) errors.push(`${n.code}: unknown level ${levelCode}`);
    const r = (await tx.query(
      `INSERT INTO curriculum_nodes (framework_id, parent_id, kind, code, title, description, position, level_id, is_sample)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (framework_id, code) WHERE framework_id IS NOT NULL DO UPDATE SET parent_id = EXCLUDED.parent_id,
         title = EXCLUDED.title, description = EXCLUDED.description, position = EXCLUDED.position, level_id = EXCLUDED.level_id
       WHERE curriculum_nodes.kind = EXCLUDED.kind
       RETURNING id, (xmax = 0) AS inserted`,
      [fwId, parent, kind, n.code, n.title, n.description ?? {}, position, levelId ?? null, f.sample])).rows[0];
    if (!r) { errors.push(`${n.code}: exists with a different kind`); return null; }
    r.inserted ? created++ : updated++;
    ids.set(n.code, r.id);
    return r.id as string;
  };

  for (const [i, l] of f.levels.entries()) await upsert("level", l, fwId, i);
  // Tracks: parents first.
  const tracks = [...f.tracks].sort((a, b) => Number(!!a.parent) - Number(!!b.parent));
  for (const [i, t] of tracks.entries()) {
    const parent = t.parent ? ids.get(t.parent) : fwId;
    if (!parent) { errors.push(`${t.code}: unknown parent track ${t.parent}`); continue; }
    await upsert("track", t, parent, i);
  }
  for (const [si, s] of f.subjects.entries()) {
    const sid = await upsert("subject", s, fwId, si);
    if (!sid) continue;
    for (const [ui, u] of s.units.entries()) {
      const uid = await upsert("unit", u, sid, ui, u.level);
      if (!uid) continue;
      for (const [ti, t] of u.topics.entries()) {
        const tid = await upsert("topic", t, uid, ti, u.level);
        if (!tid) continue;
        for (const [oi, o] of t.objectives.entries()) await upsert("objective", o, tid, oi, u.level);
      }
    }
  }
  for (const t of f.tracks) {
    for (const ts of t.subjects) {
      const tid = ids.get(t.code), sid = ids.get(ts.subject), lid = ts.level ? ids.get(ts.level) : null;
      if (!tid || !sid) { errors.push(`${t.code}: unknown subject ${ts.subject}`); continue; }
      await tx.query(
        `INSERT INTO track_subjects (track_id, subject_id, level_id, coefficient, weekly_hours) VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (track_id, subject_id) DO UPDATE SET level_id = EXCLUDED.level_id, coefficient = EXCLUDED.coefficient, weekly_hours = EXCLUDED.weekly_hours`,
        [tid, sid, lid, ts.coefficient, ts.weeklyHours ?? null]);
    }
  }
  if (errors.length) throw Object.assign(new Error("curriculum import failed"), { statusCode: 400, code: "import_failed", details: errors });
  return { frameworkId: fwId, created, updated, errors };
}

export async function exportCurriculum(tx: Tx, frameworkId: string): Promise<CurriculumFile> {
  const nodes = (await tx.query("SELECT * FROM curriculum_nodes WHERE id = $1 OR framework_id = $1 ORDER BY position, code", [frameworkId])).rows;
  const fw = nodes.find((n) => n.id === frameworkId);
  if (!fw) throw Object.assign(new Error("not found"), { statusCode: 404, code: "not_found" });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const kids = (id: string, kind: string) => nodes.filter((n) => n.parent_id === id && n.kind === kind);
  const base = (n: any) => ({ code: n.code, title: n.title, ...(Object.keys(n.description).length ? { description: n.description } : {}) });
  const ts = (await tx.query("SELECT * FROM track_subjects WHERE track_id = ANY($1)", [nodes.filter((n) => n.kind === "track").map((n) => n.id)])).rows;
  return {
    format: "exetat.curriculum/v1",
    sample: fw.is_sample,
    framework: { ...base(fw), effectiveFrom: fw.effective_from.toISOString().slice(0, 10), ...(fw.effective_to ? { effectiveTo: fw.effective_to.toISOString().slice(0, 10) } : {}) },
    levels: kids(frameworkId, "level").map(base),
    tracks: nodes.filter((n) => n.kind === "track").map((t) => ({
      ...base(t),
      ...(t.parent_id !== frameworkId ? { parent: byId.get(t.parent_id)!.code } : {}),
      subjects: ts.filter((x) => x.track_id === t.id).map((x) => ({
        subject: byId.get(x.subject_id)!.code, coefficient: Number(x.coefficient),
        ...(x.level_id ? { level: byId.get(x.level_id)!.code } : {}), ...(x.weekly_hours ? { weeklyHours: Number(x.weekly_hours) } : {}),
      })),
    })),
    subjects: kids(frameworkId, "subject").map((s) => ({
      ...base(s),
      units: kids(s.id, "unit").map((u) => ({
        ...base(u), ...(u.level_id ? { level: byId.get(u.level_id)!.code } : {}),
        topics: kids(u.id, "topic").map((t) => ({ ...base(t), objectives: kids(t.id, "objective").map(base) })),
      })),
    })),
  };
}
