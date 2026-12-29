"use client";
import { useMemo, useState } from "react";
import { attributesOf } from "@/lib/conceptual";
import { useStore, type SideTab } from "@/lib/store";
import type { ConceptualModel } from "@/lib/types";
import { validateConceptual, validateLogical, type Issue } from "@/lib/validate";
import { Inspector } from "./Inspector";
import { RulesPanel } from "./RulesPanel";

export function useIssues(): Issue[] {
  const { view, project } = useStore();
  return useMemo(
    () => (view === "conceptual" ? validateConceptual(project.conceptual) : validateLogical(project.logical, view === "physical" ? project.physical.dialect : undefined)),
    [view, project.conceptual, project.logical, project.physical.dialect],
  );
}

export function IssueList({ issues, onPick }: { issues: Issue[]; onPick: (id: string) => void }) {
  if (!issues.length) return <p className="hint pad">Nenhum problema encontrado.</p>;
  return (
    <ul className="issues">
      {issues.map((i, k) => (
        <li key={k}><button onClick={() => onPick(i.targetId)}><span className={`dot ${i.level}`} /><span><b>{i.level === "error" ? "Erro" : "Aviso"}</b> {i.message}</span></button></li>
      ))}
    </ul>
  );
}

export function SidePanel() {
  const issues = useIssues();
  const { reveal, set, sideTab: tab } = useStore();
  const tabs: [SideTab, string][] = [["props", "Propriedades"], ["rules", "Regras"], ["tree", "Objetos"], ["issues", "Problemas"]];
  return (
    <aside className="side" aria-label="Painel lateral">
      <div className="tabs" role="tablist">
        {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => set({ sideTab: id })}>{label}{id === "issues" && issues.length > 0 && <small> {issues.length > 99 ? "99+" : issues.length}</small>}</button>)}
      </div>
      <div className="side-body" role="tabpanel">
        {tab === "props" && <Inspector />}
        {tab === "rules" && <RulesPanel />}
        {tab === "tree" && <Tree />}
        {tab === "issues" && <IssueList issues={issues} onPick={reveal} />}
      </div>
    </aside>
  );
}

function Tree() {
  const { project, view, selection, reveal } = useStore();
  const [query, setQuery] = useState("");
  const match = (s: string) => s.toLowerCase().includes(query.trim().toLowerCase());
  const item = (id: string, label: string, badge = "") => (
    <button className={selection.includes(id) ? "on" : ""} onClick={() => reveal(id)}>{label}{badge && <small>{badge}</small>}</button>
  );
  const attrs = (m: ConceptualModel, owner: string): React.ReactNode => {
    const list = attributesOf(m, owner);
    return list.length > 0 && <ul>{list.map((a) => <li key={a.id}>{item(a.id, a.name, a.identifier ? "ID" : "")}{attrs(m, a.id)}</li>)}</ul>;
  };
  const roots = view === "conceptual"
    ? project.conceptual.nodes.flatMap((n) => (n.kind === "entity" || n.kind === "associative" || n.kind === "relationship") && match(n.name)
      ? [<li key={n.id}>{item(n.id, n.name, n.kind === "relationship" ? "relacionamento" : n.kind === "associative" ? "associativa" : "")}{attrs(project.conceptual, n.id)}</li>] : [])
    : project.logical.tables.filter((t) => match(t.name)).map((t) => (
      <li key={t.id}>{item(t.id, t.name)}<ul>{t.fields.map((f) => <li key={f.id}><button onClick={() => reveal(t.id)}>{f.name}<small>{f.type}</small></button></li>)}</ul></li>
    ));
  return (
    <div className="tree">
      <input data-draft type="search" placeholder="Buscar objeto" aria-label="Buscar objeto" value={query} onChange={(e) => setQuery(e.target.value)} />
      {roots.length ? <ul>{roots}</ul> : <p className="hint">Nenhum objeto encontrado.</p>}
    </div>
  );
}
