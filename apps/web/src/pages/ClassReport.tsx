import { useEffect, useState } from "react";
import { api } from "../api";
import { getLocale, t, tr } from "../i18n";

interface Report {
  class: { name: string; code: string; track_title: Record<string, string> | null };
  summary: { students: number; active_7d: number; answers_7d: number; offline_pct: number; as_of: string };
  objectives: { id: string; code: string; title: Record<string, string>; subject: string; students_seen: number; mastered_pct: number; avg_mastery: number }[];
  students: { id: string; display_name: string; username: string; answers: number; pct_correct: number | null; last_active: string | null; weakest: { code: string; title: Record<string, string> }[] | null }[];
  mocks: { day: string; students: number; avg_pct: number }[];
}

const date = (s: string) => new Intl.DateTimeFormat(getLocale(), { day: "numeric", month: "short" }).format(new Date(s));

function Bar({ pct }: { pct: number }) {
  const tone = pct >= 60 ? "good" : pct >= 35 ? "mid" : "low";
  return <span className="meter" aria-hidden="true"><span className={`fill ${tone}`} style={{ width: `${Math.max(2, pct)}%` }} /></span>;
}

export function ClassReport({ classId, onBack }: { classId: string; onBack: () => void }) {
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState(false);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => { api<Report>(`/classes/${classId}/report`).then(setR).catch(() => setError(true)); }, [classId]);
  if (error) return <main><p className="notice">{t("error.generic")}</p></main>;
  if (!r) return <main><p className="muted">{t("practice.loading")}</p></main>;

  const weakest = r.objectives.slice(0, 5);
  const needHelp = r.students.filter((s) => (s.pct_correct ?? 0) < 50).slice(0, 8);
  return (
    <main className="report">
      <button className="link" onClick={onBack}>← {t("practice.back")}</button>
      <h2>{r.class.name}</h2>
      <p className="muted">{tr(r.class.track_title)} · {t("report.code")} <strong>{r.class.code}</strong> · {t("report.asOf", { date: date(r.summary.as_of) })}</p>

      <div className="tiles">
        <div className="tile-stat"><strong>{r.summary.active_7d}/{r.summary.students}</strong><span>{t("report.active")}</span></div>
        <div className="tile-stat"><strong>{r.summary.answers_7d}</strong><span>{t("report.answers")}</span></div>
        {r.mocks.length > 0 && <div className="tile-stat"><strong>{r.mocks.at(-1)!.avg_pct} %</strong><span>{t("report.lastMock")}{r.mocks.length > 1 ? ` (${r.mocks.at(-1)!.avg_pct - r.mocks.at(-2)!.avg_pct >= 0 ? "+" : ""}${r.mocks.at(-1)!.avg_pct - r.mocks.at(-2)!.avg_pct})` : ""}</span></div>}
        <div className="tile-stat"><strong>{r.summary.offline_pct} %</strong><span>{t("report.offline")}</span></div>
      </div>

      <section className="card">
        <h3>{t("report.weakest")}</h3>
        <p className="muted small">{t("report.weakestHelp")}</p>
        <ul className="rows">
          {weakest.map((o) => (
            <li key={o.id}>
              <div><small className="muted">{o.code}</small><br />{tr(o.title)}</div>
              <div className="num"><Bar pct={o.mastered_pct} /> {o.mastered_pct} %</div>
            </li>))}
        </ul>
      </section>

      <section className="card">
        <h3>{t("report.needHelp")}</h3>
        {needHelp.length === 0 ? <p className="muted">{t("report.nobody")}</p> : (
          <ul className="rows">
            {needHelp.map((s) => (
              <li key={s.id}>
                <div><strong>{s.display_name}</strong> <small className="muted">@{s.username}</small><br />
                  <small className="muted">{(s.weakest ?? []).map((w) => tr(w.title)).join(" · ") || "—"}</small></div>
                <div className="num">{s.pct_correct ?? "—"} %<br /><small className="muted">{t("report.nAnswers", { n: s.answers })}</small></div>
              </li>))}
          </ul>)}
      </section>

      <section className="card">
        <h3>{t("report.allObjectives")}</h3>
        <ul className="rows">
          {(showAll ? r.objectives : r.objectives.slice(-6).reverse()).map((o) => (
            <li key={o.id}><div><small className="muted">{o.code}</small><br />{tr(o.title)}</div><div className="num"><Bar pct={o.mastered_pct} /> {o.mastered_pct} %</div></li>))}
        </ul>
        <button className="link" onClick={() => setShowAll(!showAll)}>{showAll ? t("report.showLess") : t("report.showAll", { n: r.objectives.length })}</button>
      </section>
    </main>
  );
}
