import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { setLocale, t, useLocale } from "./i18n";
import { Login } from "./pages/Login";
import { Home } from "./pages/Home";
import { Practice } from "./pages/Practice";
import { ClassReport } from "./pages/ClassReport";

type View = { name: "home" } | { name: "practice"; nodeId: string; title: string } | { name: "class"; id: string };

export function App() {
  const locale = useLocale();
  const [me, setMe] = useState<any | undefined>(undefined);
  const [view, setView] = useState<View>({ name: "home" });

  const [demo, setDemo] = useState(false);
  useEffect(() => { if (me) api<{ is_sample: boolean }[]>("/curriculum/frameworks").then((f) => setDemo(!!f[0]?.is_sample)).catch(() => {}); }, [me]);
  const refresh = useCallback(() => api("/me").then(setMe).catch(() => setMe(null)), []);
  useEffect(() => { void refresh(); }, [refresh]);

  async function logout() { await api("/auth/logout", { body: {} }).catch(() => {}); setMe(null); setView({ name: "home" }); }

  return (
    <div className="app">
      <nav className="top">
        <strong>{t("app.name")}</strong>
        <span className="spacer" />
        <button className="link" onClick={() => setLocale(locale === "fr" ? "en" : "fr")}>{t("lang.switch")}</button>
        {me && <button className="link" onClick={logout}>{t("nav.logout")}</button>}
      </nav>
      {demo && <div className="demo-banner" role="note">{t("demo.banner")}</div>}
      {me === undefined ? <p className="muted center">{t("practice.loading")}</p>
        : me === null ? <Login onDone={refresh} />
        : view.name === "practice" ? <Practice nodeId={view.nodeId} title={view.title} onExit={() => setView({ name: "home" })} />
        : view.name === "class" ? <ClassReport classId={view.id} onBack={() => setView({ name: "home" })} />
        : <Home me={me} onPractise={(nodeId, title) => setView({ name: "practice", nodeId, title })} onOpenClass={(id) => setView({ name: "class", id })} />}
    </div>
  );
}
