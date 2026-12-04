/** CLI: `tsx src/demo/keycheck.ts blind HIST` | `tsx src/demo/keycheck.ts compare HIST` */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { blindFile, compareKeys, type AuthoredFile } from "./authored.js";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../demo/authored");
const [cmd, subj] = process.argv.slice(2);
const f: AuthoredFile = JSON.parse(await readFile(path.join(dir, `${subj}.json`), "utf8"));
if (cmd === "blind") {
  await mkdir(path.join(dir, "blind"), { recursive: true });
  await writeFile(path.join(dir, "blind", `${subj}.json`), JSON.stringify(blindFile(f), null, 1));
  console.log(`blind file: ${f.questions.length} items`);
} else {
  const answers = JSON.parse(await readFile(path.join(dir, "answers", `${subj}.json`), "utf8"));
  const r = compareKeys(f, answers.answers ?? answers);
  await mkdir(path.join(dir, "reports"), { recursive: true });
  await writeFile(path.join(dir, "reports", `${subj}.json`), JSON.stringify(r, null, 1));
  console.log(`${subj}: accepted ${r.accepted.length}, rejected ${r.rejected.length}, missing ${r.missing.length}`);
  for (const x of r.rejected) console.log("  rejected", x.id, "key", x.key, "blind", x.blind, x.confidence ?? "");
}
