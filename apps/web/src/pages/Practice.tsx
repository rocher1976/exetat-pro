import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, uuid } from "../api";
import { getLocale, t, tr } from "../i18n";
import { RichDoc } from "../components/RichDoc";
import { AnswerInput, LETTERS, SUPPORTED, type Item } from "../components/AnswerInput";
import { enqueue } from "../outbox";

const fmt = (n: number) => new Intl.NumberFormat(getLocale(), { maximumFractionDigits: 2 }).format(n);

interface Result {
  correct: boolean;
  fraction: number;
  pointsAwarded: number;
  maxPoints: number;
  explanation: any;
  answerKey: Record<string, any>;
  optionFeedback: { id: string; feedback: any }[];
  resources: { id: string; kind: string; title: Record<string, string>; url: string | null; body?: any; objective_title: Record<string, string>; approx_bytes: number | null }[];
}

export function Practice({ nodeId, title, onExit }: { nodeId: string; title: string; onExit: () => void }) {
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [item, setItem] = useState<Item | null>(null);
  const [done, setDone] = useState(false);
  const [response, setResponse] = useState<unknown | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [score, setScore] = useState({ got: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reported, setReported] = useState(false);
  const started = useRef(Date.now());

  const loadNext = useCallback(async (aid: string) => {
    setItem(null); setResult(null); setResponse(null); setReported(false); setError(null);
    const r = await api<{ done: boolean; item?: Item }>(`/practice/attempts/${aid}/next?types=${[...SUPPORTED].join(",")}`);
    if (r.done) setDone(true); else { setItem(r.item!); started.current = Date.now(); }
  }, []);

  useEffect(() => {
    api<{ id: string }>("/practice/attempts", { body: { nodeId } })
      .then((a) => { setAttemptId(a.id); return loadNext(a.id); })
      .catch((e) => setError(e instanceof ApiError && e.code === "network" ? t("error.network") : t("error.generic")));
  }, [nodeId, loadNext]);

  async function check() {
    if (!attemptId || !item || response == null) return;
    setBusy(true);
    const payload = { versionId: item.versionId, clientId: uuid(), response, timeSpentMs: Date.now() - started.current };
    try {
      const r = await api<Result>(`/practice/attempts/${attemptId}/responses`, { body: payload });
      setResult(r);
      setScore((s) => ({ got: s.got + r.pointsAwarded, total: s.total + r.maxPoints }));
    } catch (e) {
      if (e instanceof ApiError && e.code === "network") { enqueue(`/practice/attempts/${attemptId}/responses`, payload); setError(t("practice.offline")); }
      else setError(t("error.generic"));
    } finally { setBusy(false); }
  }

  async function report() {
    if (!item) return;
    await api(`/questions/versions/${item.versionId}/report`, { body: { reason: "other" } }).catch(() => {});
    setReported(true);
  }

  const marks: Record<string, "right" | "wrong" | "missed"> | undefined = result && item ? (() => {
    const key = result.answerKey;
    const correctIds = new Set<string>(item.type === "true_false" ? [String(key.correct)]
      : Array.isArray(key.correct) ? key.correct : typeof key.correct === "string" ? [key.correct] : []);
    const r = response as any;
    const picked = new Set<string>(item.type === "true_false" ? [String(r?.value)] : [r?.choice, ...(r?.choices ?? [])].filter(Boolean));
    const out: Record<string, "right" | "wrong" | "missed"> = {};
    for (const id of new Set([...correctIds, ...picked])) out[id] = correctIds.has(id) ? (picked.has(id) ? "right" : "missed") : "wrong";
    return out;
  })() : undefined;

  return (
    <main className="practice">
      <header className="bar">
        <button className="link" onClick={onExit}>← {t("practice.back")}</button>
        <span className="crumb">{title}</span>
        {score.total > 0 && <span className="score">{t("practice.score", { score: fmt(score.got), total: fmt(score.total) })}</span>}
      </header>

      {error && <p className="notice" role="alert">{error}</p>}
      {done && <section className="card done"><p>{t("practice.done")}</p><button onClick={onExit}>{t("practice.back")}</button></section>}
      {!done && !item && !error && <p className="muted">{t("practice.loading")}</p>}

      {item && (
        <section className="card" key={item.versionId}>
          <AnswerInput item={item} disabled={!!result || busy} onChange={setResponse} marks={marks} />

          {!result && <button className="primary" disabled={response == null || busy} onClick={check}>{t("practice.check")}</button>}

          {result && (
            <div className={`feedback ${result.correct ? "ok" : result.fraction > 0 ? "partial" : "ko"}`} role="status">
              <p className="verdict">{result.correct ? t("practice.correct") : result.fraction > 0 ? t("practice.partial", { pct: Math.round(result.fraction * 100) }) : t("practice.incorrect")}</p>
              {!result.correct && item.type === "numeric" && <p>{t("practice.correctAnswer", { answer: String(result.answerKey.answer).replace(".", ",") + (result.answerKey.unit ? ` ${result.answerKey.unit.accepted[0]}` : "") })}</p>}
              {!result.correct && item.type === "short_text" && <p>{t("practice.correctAnswer", { answer: result.answerKey.accepted[0] })}</p>}
              {result.optionFeedback.map((f) => <div key={f.id} className="option-feedback"><strong>{LETTERS[(item.config.options ?? []).findIndex((o: any) => o.id === f.id)] ?? f.id}.</strong> <RichDoc doc={f.feedback} /></div>)}
              {result.explanation && <details open><summary>{t("practice.explanation")}</summary><RichDoc doc={result.explanation} /></details>}
              {!result.correct && result.resources.length > 0 && (
                <div className="resources">
                  <h3>{t("practice.review")}</h3>
                  <ul>{result.resources.map((r) => (
                    <li key={r.id}>
                      {r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer">{tr(r.title)}</a>
                        : r.body ? <details><summary>{tr(r.title)}</summary><RichDoc doc={r.body} /></details>
                        : <span>{tr(r.title)}</span>}
                      <small className="muted"> {tr(r.objective_title)}{r.approx_bytes ? ` · ${Math.max(1, Math.round(r.approx_bytes / 1024))} Ko` : ""}</small>
                    </li>))}
                  </ul>
                </div>)}
              <div className="row">
                <button className="primary" onClick={() => attemptId && loadNext(attemptId)}>{t("practice.next")}</button>
                <button className="link" disabled={reported} onClick={report}>{reported ? t("practice.reported") : t("practice.report")}</button>
              </div>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
