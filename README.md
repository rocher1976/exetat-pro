# EXETAT

A learning and assessment platform for the Examen d'État (DRC): a curriculum-linked question bank, practice and mock exams, and analytics for schools.

> Everything under `[SAMPLE]` is example data, **not** official curriculum or exam content.

## Quick start

Requires Node ≥ 22, pnpm 10 and Docker (or a local PostgreSQL 16).

```bash
cp .env.example .env
docker compose up -d db          # creates roles exetat_owner / exetat_app and both databases
pnpm setup                       # install + migrate + seed sample data
pnpm dev                         # API on :3000, web on http://localhost:5173
```

Sign in at http://localhost:5173:

| Who | How |
|---|---|
| Student | class code **DEMO42**, username **amani** (or benedicte, christian), PIN **123456** |
| Staff | `admin@` / `auteur@` / `relecteur@` / `direction@` / `prof@exetat.dev`, password `exetat-dev-2026` |

## Demo with generated data

`pnpm db:demo` rebuilds the database with a complete fictional demo: 6 subjects, 360 questions, 3 schools, ~300 simulated students and one simulated term. See [docs/demo.md](docs/demo.md) for accounts and a walkthrough.

## Tests

```bash
pnpm test        # content unit tests, RLS isolation tests, API integration tests (uses exetat_test DB)
pnpm typecheck
```

## Layout

```
apps/api           Fastify API (auth, RBAC, curriculum, questions, practice, classes)
apps/web           React PWA (French-first)
packages/content   Rich-content AST, question-type registry + scoring, SVG + math renderers
packages/db        SQL migrations (incl. RLS), seed, curriculum import/export, legacy importer
docs/adr           Architecture Decision Records
docs/PROGRESS.md   Milestone checklist
```

## Legacy MongoDB migration

```bash
mongoexport --db <db> --collection questions --jsonArray --out legacy.json
pnpm --filter @exetat/db import:legacy --file legacy.json --author auteur@exetat.dev --dry-run
```

Rows become **drafts** for review. A report is written to `legacy.json.report.json`.
