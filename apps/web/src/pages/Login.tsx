import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../api";
import { t } from "../i18n";

export function Login({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<"student" | "staff">("student");
  const [f, setF] = useState({ classCode: "", username: "", password: "", email: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState<Awaited<ReturnType<typeof import("../static/mock").demoAccounts>> | null>(null);
  useEffect(() => { if (import.meta.env.VITE_STATIC) import("../static/mock").then((m) => m.demoAccounts()).then(setDemo).catch(() => {}); }, []);
  async function quick(kind: "teacher" | "student", a: { email?: string; classCode?: string; username?: string }) {
    setBusy(true); setError(null);
    try {
      if (kind === "teacher") await api("/auth/login", { body: { email: a.email, password: demo!.passwords.staff } });
      else await api("/auth/student-login", { body: { classCode: a.classCode, username: a.username, password: demo!.passwords.student } });
      onDone();
    } catch { setError(t("error.generic")); } finally { setBusy(false); }
  }
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (mode === "student") await api("/auth/student-login", { body: { classCode: f.classCode.trim(), username: f.username.trim(), password: f.password } });
      else await api("/auth/login", { body: { email: f.email.trim(), password: f.password } });
      onDone();
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(code === "rate_limited" ? t("login.rateLimited") : code === "network" ? t("error.network") : t("login.error"));
    } finally { setBusy(false); }
  }

  return (
    <main className="login">
      <h1>{t("app.name")}</h1>
      <p className="muted">{t("app.tagline")}</p>
      <div className="tabs" role="tablist">
        {(["student", "staff"] as const).map((m) => (
          <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
            {t(m === "student" ? "login.student" : "login.staff")}
          </button>))}
      </div>
      <form onSubmit={submit} className="card">
        {mode === "student" ? (
          <>
            <label>{t("login.classCode")}<input required autoCapitalize="characters" autoComplete="off" maxLength={6} value={f.classCode} onChange={set("classCode")} /></label>
            <label>{t("login.username")}<input required autoCapitalize="none" autoComplete="username" value={f.username} onChange={set("username")} /></label>
            <label>{t("login.pin")}<input required type="password" inputMode="numeric" autoComplete="current-password" value={f.password} onChange={set("password")} /></label>
          </>
        ) : (
          <>
            <label>{t("login.email")}<input required type="email" autoComplete="username" value={f.email} onChange={set("email")} /></label>
            <label>{t("login.password")}<input required type="password" autoComplete="current-password" value={f.password} onChange={set("password")} /></label>
          </>
        )}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{t("login.submit")}</button>
      </form>
      {demo && (
        <section className="card demo-accounts">
          <h3>{t("demo.accounts")}</h3>
          <p className="muted small">{t("demo.accountsHelp", { pw: demo.passwords.staff, pin: demo.passwords.student })}</p>
          <h4>{t("login.staff")}</h4>
          <ul className="rows">{demo.teachers.slice(0, 3).map((a) => (
            <li key={a.email}><div><strong>{a.email}</strong><br /><small className="muted">{a.label}</small></div>
              <button disabled={busy} onClick={() => quick("teacher", a)}>{t("demo.enter")}</button></li>))}</ul>
          <h4>{t("login.student")}</h4>
          <ul className="rows">{demo.students.slice(0, 3).map((a) => (
            <li key={a.classCode + a.username}><div><strong>{a.classCode} · {a.username}</strong><br /><small className="muted">{a.label}</small></div>
              <button disabled={busy} onClick={() => quick("student", a)}>{t("demo.enter")}</button></li>))}</ul>
        </section>)}
    </main>
  );
}
