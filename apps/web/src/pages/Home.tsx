import { useEffect, useMemo, useState } from "react";
import { api } from "../api";
import { t, tr } from "../i18n";

interface Node { id: string; parent_id: string | null; kind: string; code: string; title: Record<string, string>; position: number }

export function Home({ me, onPractise, onOpenClass }: { me: any; onPractise: (nodeId: string, title: string) => void; onOpenClass: (id: string) => void }) {
  const [classes, setClasses] = useState<{ id: string; name: string; students: number }[] | null>(null);
  const teaches = me.permissions.includes("class:read");
  useEffect(() => { if (teaches) api<{ id: string; name: string; students: number }[]>("/classes").then(setClasses).catch(() => setClasses([])); }, [teaches]);
  const [nodes, setNodes] = useState<Node[] | null>(null);
  const [subject, setSubject] = useState<Node | null>(null);

  useEffect(() => {
    (async () => {
      const fws = await api<{ id: string }[]>("/curriculum/frameworks");
      if (!fws.length) return setNodes([]);
      setNodes((await api<{ nodes: Node[] }>(`/curriculum/frameworks/${fws[0]!.id}/nodes`)).nodes);
    })().catch(() => setNodes([]));
  }, []);

  const subjects = useMemo(() => (nodes ?? []).filter((n) => n.kind === "subject").sort((a, b) => a.position - b.position), [nodes]);
  const topics = useMemo(() => {
    if (!subject || !nodes) return [];
    const units = nodes.filter((n) => n.parent_id === subject.id);
    return units.flatMap((u) => nodes.filter((n) => n.parent_id === u.id).map((tp) => ({ unit: u, topic: tp })));
  }, [subject, nodes]);
  const isStaff = !teaches && me.platformRoles.length > 0;

  return (
    <main>
      <h2>{t("home.hello", { name: me.user.display_name })}</h2>
      {isStaff && <p className="notice">{t("home.staffNote")}</p>}
      {teaches && classes && classes.length > 0 && (
        <section>
          <h3>{t("report.myClasses")}</h3>
          <div className="grid">{classes.map((c) => (
            <button key={c.id} className="tile" onClick={() => onOpenClass(c.id)}>{c.name}<br /><small className="muted">{t("report.students", { n: c.students })}</small></button>))}
          </div>
        </section>)}
      {nodes === null && <p className="muted">{t("practice.loading")}</p>}
      {nodes?.length === 0 && <p className="muted">{t("home.noContent")}</p>}
      {!subject && subjects.length > 0 && (
        <section>
          <h3>{t("home.chooseSubject")}</h3>
          <div className="grid">{subjects.map((s) => <button key={s.id} className="tile" onClick={() => setSubject(s)}>{tr(s.title)}</button>)}</div>
        </section>)}
      {subject && (
        <section>
          <button className="link" onClick={() => setSubject(null)}>← {t("practice.back")}</button>
          <h3>{tr(subject.title)} — {t("home.chooseTopic")}</h3>
          <ul className="list">
            <li><button className="tile wide" onClick={() => onPractise(subject.id, tr(subject.title))}>{t("home.practiseAll")}</button></li>
            {topics.map(({ unit, topic }) => (
              <li key={topic.id}><button className="tile wide" onClick={() => onPractise(topic.id, tr(topic.title))}>
                <small className="muted">{tr(unit.title)}</small><br />{tr(topic.title)}</button></li>))}
          </ul>
        </section>)}
    </main>
  );
}
