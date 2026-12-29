"use client";
import { useMemo } from "react";
import { copySql, exportSql } from "@/lib/actions";
import { DIALECTS, generateDDL } from "@/lib/ddl";
import { useStore } from "@/lib/store";
import { IssueList, useIssues } from "./SidePanel";
import { Check, Select, Text } from "./ui";

const KEYWORDS = /^(CREATE|TABLE|ALTER|ADD|CONSTRAINT|PRIMARY|FOREIGN|KEY|REFERENCES|NOT|NULL|UNIQUE|DEFAULT|ON|DELETE|UPDATE|CASCADE|SET|RESTRICT|NO|ACTION|DROP|IF|EXISTS|COMMENT|COLUMN|IS|INDEX|WHERE|GENERATED|BY|AS|IDENTITY|AUTO_INCREMENT|AUTOINCREMENT|ENGINE|PRAGMA|BEGIN|END|EXCEPTION|WHEN|OTHERS|THEN|RAISE|EXECUTE|IMMEDIATE|DECLARE|SELECT|FROM|IN|EXEC|CONSTRAINTS)$/;
const TOKEN = /(--[^\n]*)|('(?:[^']|'')*')|("[^"]*"|`[^`]*`|\[[^\]\n]*\])|([A-Za-z_][A-Za-z0-9_]*)|([\s\S])/g;

function highlight(line: string) {
  return [...line.matchAll(TOKEN)].map((m, i) => {
    const cls = m[1] ? "c" : m[2] ? "s" : m[4] && KEYWORDS.test(m[4]) ? "k" : "";
    return cls ? <span key={i} className={cls}>{m[0]}</span> : m[0];
  });
}

export function PhysicalView() {
  const { project, physical, set, setView } = useStore();
  const { logical, physical: o, name } = project;
  const sql = useMemo(() => generateDDL(logical, o, name), [logical, o, name]);
  const issues = useIssues();

  if (!logical.tables.length)
    return (
      <div className="physical-empty">
        <h2>O modelo físico nasce do lógico</h2>
        <p>Converta o modelo conceitual ou crie tabelas no modelo lógico. O SQL aparece aqui automaticamente.</p>
        <button className="btn primary" disabled={!project.conceptual.nodes.length} onClick={() => set({ dialog: "convert" })}>Converter modelo conceitual</button>
        <button className="btn" onClick={() => setView("logical")}>Ir para o lógico</button>
      </div>
    );
  return (
    <div className="physical">
      <aside className="side left" aria-label="Opções do modelo físico">
        <div className="side-body props">
          <Select label="Banco de dados" value={o.dialect} options={DIALECTS} onChange={(dialect) => physical({ dialect })} />
          {o.dialect !== "sqlite" && <Text label="Esquema" value={o.schema} placeholder="Ex.: public" onChange={(schema) => physical({ schema })} />}
          <Text label="Prefixo das tabelas" value={o.prefix} placeholder="Ex.: tb_" onChange={(prefix) => physical({ prefix })} />
          <div className="checks">
            <Check label="Incluir DROP TABLE" hint="Apaga as tabelas existentes antes de criar." checked={o.drop} onChange={(drop) => physical({ drop })} />
            <Check label="Incluir comentários" checked={o.comments} onChange={(comments) => physical({ comments })} />
            <Check label="Citar todos os identificadores" checked={o.quoteAll} onChange={(quoteAll) => physical({ quoteAll })} />
            {o.dialect !== "sqlite" && <Check label="Chaves estrangeiras no CREATE TABLE" checked={o.fkInline} onChange={(fkInline) => physical({ fkInline })} />}
          </div>
          <h3>Verificação</h3>
          <IssueList issues={issues} onPick={(id) => { setView("logical"); useStore.getState().reveal(id); }} />
        </div>
      </aside>
      <section className="sql">
        <div className="sql-bar">
          <span>{logical.tables.length} tabelas, {logical.foreignKeys.length} chaves estrangeiras</span>
          <button className="btn" onClick={() => void copySql()}>Copiar</button>
          <button className="btn primary" onClick={exportSql}>Baixar .sql</button>
        </div>
        <pre tabIndex={0} aria-label="Código SQL"><code>{sql.trimEnd().split("\n").map((l, i) => <span className="ln" key={i}>{highlight(l)}{"\n"}</span>)}</code></pre>
      </section>
    </div>
  );
}
