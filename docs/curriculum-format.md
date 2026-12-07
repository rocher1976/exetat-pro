# Curriculum import format — `exetat.curriculum/v1`

Super admins upload it with `POST /curriculum/import`. Export with `GET /curriculum/frameworks/:id/export`.
Import is **idempotent**: nodes are matched by `code` within the framework and updated. The whole file is one transaction, so if any error occurs nothing is written and every problem is listed.

```jsonc
{
  "format": "exetat.curriculum/v1",
  "sample": false,
  "framework": { "code": "RDC-PN-2024", "title": { "fr": "…", "en": "…" }, "effectiveFrom": "2024-09-01" },
  "levels":   [ { "code": "4H", "title": { "fr": "4e Humanités" } } ],
  "tracks":   [
    { "code": "SCI", "title": { "fr": "Section scientifique" } },
    { "code": "SCI-BC", "parent": "SCI", "title": { "fr": "Biologie-Chimie" },
      "subjects": [ { "subject": "CHIM", "coefficient": 5, "level": "4H", "weeklyHours": 4 } ] }
  ],
  "subjects": [
    { "code": "CHIM", "title": { "fr": "Chimie" }, "units": [
      { "code": "CHIM.4H.ACI", "level": "4H", "title": { "fr": "Acides et bases" }, "topics": [
        { "code": "CHIM.4H.ACI.PH", "title": { "fr": "pH" }, "objectives": [
          { "code": "CHIM.4H.ACI.02", "title": { "fr": "Calculer le pH d'une solution d'acide fort" } } ] } ] } ] }
  ]
}
```

Rules:
- Codes use `[A-Z0-9][A-Z0-9._-]*`, are unique in the file, and must never be reused for a different concept.
- `title.fr` is required. Other locales are optional.
- To retire a node, set `effectiveTo` (planned). Never delete a node that questions point to.

See `packages/db/seed/sample-curriculum.json` for a complete example (sample data).

## Competence-based programmes (7e–8e EB)

The new programmes are organised as competences → families of situations → essential knowledge, one document per year. They import with no schema change:
- unit = competence (with `level` 7EB or 8EB)
- topic = family of situations
- objective = essential knowledge (`meta.knowledgeType`, `meta.officialCode`)

See [curriculum-research.md](curriculum-research.md).
