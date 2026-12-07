# EXETAT demo (generated data)

Everything in the demo is **fictional**: the curriculum, schools, people, questions and answers. It is labelled `[DÉMO]` everywhere and must never be presented as official content.

## Run it

```bash
cp .env.example .env
docker compose up -d db
pnpm install
pnpm db:demo      # DESTRUCTIVE: resets the database, then builds the demo (~15 s)
pnpm dev          # http://localhost:5173
```

## Accounts

| Who | Sign in with |
|---|---|
| Teachers | `prof1a@demo.exetat.dev` … `prof3c@demo.exetat.dev`, password `exetat-demo-2026` |
| School admins | `direction1@` … `direction3@demo.exetat.dev` |
| Platform staff | `admin@`, `auteur@`, `relecteur@demo.exetat.dev` |
| Students | class code + username + PIN `123456`, e.g. class **DMKA23**. The usernames for that class are printed when the demo seed runs. |

Class codes follow `DM` + school (K Kinshasa, L Lubumbashi, G Goma) + class (A, B, C) + two digits, e.g. `DMKA23`, `DMLB34`, `DMGC45`.

## What's generated

| | Amount | How |
|---|---|---|
| Curriculum | 6 subjects, 48 objectives, 2 tracks, 2 mock-exam blueprints | `demo/curriculum.json` |
| Questions | 360 published: 240 from code templates, 120 agent-written | answers computed by code / checked blind by a second agent |
| Lesson notes | 48 (one per objective) | agent-written |
| Schools / classes / students | 3 / 9 / ~300 | `src/demo/seed-demo.ts` |
| Activity | ~10,000 practice sessions, ~95,000 answers, 2 mock exams per class | `src/demo/simulate.ts` |
| Scanned papers | 6 JPEG pages + answer-key manifest | `pnpm --filter @exetat/db demo:papers` then `python3 scripts/render-papers.py` |

## What to show

1. **Teacher:** sign in as `prof3a@demo.exetat.dev` and open the class. The report shows the objectives to revisit, the students who need help, the trend between the two mock exams, and the share of answers given offline.
2. **Student:** sign in with class `DMKA23`, then practise. Get an answer wrong to see the worked explanation, feedback on the wrong option, and "Revoir cette notion".
3. **Paper:** open `packages/db/demo/papers/*.jpg`, the input the transcription workspace (next milestone) will start from.

## Browser-only demo (no server)

The same app can run entirely in the browser on a snapshot of the demo data. That's how the hosted demo page is built:

```bash
pnpm db:demo
pnpm --filter @exetat/api export:static   # real API, in-process → apps/web/static-data/demo-data.json
pnpm --filter @exetat/web build:static    # → apps/web/dist-static (relative paths, no service worker)
```

In this build, `apps/web/src/static/mock.ts` answers the API routes from the snapshot, using the same scoring code. The sign-in screen lists one-click demo accounts. Nothing is saved: reloading the page starts over.

## Limits

- The generated content is believable but not validated by teachers.
- The simulation says nothing about real behaviour, real devices or the real cost of digitising papers.
- The paper-pipeline screens (capture, transcription, blind key check) are not built yet. The papers and their manifest are ready for them.
