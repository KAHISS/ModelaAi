"use client";
import { useState } from "react";
import { align } from "@/lib/actions";
import * as C from "@/lib/conceptual";
import * as L from "@/lib/logical";
import { useStore } from "@/lib/store";
import type { Attribute, ConceptualNode, Field, ForeignKey, Link, RefAction, Table } from "@/lib/types";
import { Check, Select, Text } from "./ui";

const KIND: Record<ConceptualNode["kind"], string> = {
  entity: "Entidade", relationship: "Relacionamento", associative: "Entidade associativa", attribute: "Atributo",
  specialization: "Especialização", union: "União", note: "Texto",
};
const CARD_OPTIONS = C.CARDINALITIES.map((c) => ({ id: C.cardText(c), label: C.cardText(c) }));

export function Inspector() {
  const { project, view, selection, remove } = useStore();
  if (selection.length > 1) return <MultiSelection count={selection.length} />;
  const id = selection[0];
  let body: React.ReactNode = null;
  let title = "";
  if (view === "conceptual") {
    const n = C.nodeById(project.conceptual, id);
    const l = project.conceptual.links.find((x) => x.id === id);
    if (n) { title = KIND[n.kind]; body = <NodeProps key={id} n={n} />; }
    else if (l) { title = "Ligação"; body = <LinkProps key={id} l={l} />; }
  } else {
    const t = L.tableById(project.logical, id);
    const fk = project.logical.foreignKeys.find((f) => f.id === id);
    const note = project.logical.notes.find((n) => n.id === id);
    if (t) { title = "Tabela"; body = <TableProps key={id} t={t} />; }
    else if (fk) { title = "Chave estrangeira"; body = <FkProps key={id} fk={fk} />; }
    else if (note) { title = "Texto"; body = <LogicalNote key={id} id={id} text={note.text} />; }
  }
  if (!body) return <ProjectProps />;
  return (
    <div className="props">
      <div className="props-head"><h2>{title}</h2><button className="btn danger small" onClick={remove}>Apagar</button></div>
      {body}
    </div>
  );
}

function ProjectProps() {
  const { project, apply, view } = useStore();
  const c = project.conceptual;
  const l = project.logical;
  const count = (k: ConceptualNode["kind"]) => c.nodes.filter((n) => n.kind === k).length;
  const stats: [string, number][] = view === "conceptual"
    ? [["Entidades", count("entity") + count("associative")], ["Relacionamentos", count("relationship")], ["Atributos", count("attribute")], ["Especializações", count("specialization")]]
    : [["Tabelas", l.tables.length], ["Campos", l.tables.reduce((n, t) => n + t.fields.length, 0)], ["Chaves estrangeiras", l.foreignKeys.length]];
  return (
    <div className="props">
      <div className="props-head"><h2>Projeto</h2></div>
      <Text label="Nome" value={project.name} onChange={(name) => apply((p) => ({ ...p, name }), "project:name")} />
      <dl className="stats">{stats.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <p className="hint">Selecione um objeto do diagrama para editar suas propriedades.</p>
    </div>
  );
}

function MultiSelection({ count }: { count: number }) {
  const { remove, view } = useStore();
  return (
    <div className="props">
      <div className="props-head"><h2>{count} objetos</h2><button className="btn danger small" onClick={remove}>Apagar</button></div>
      <p className="hint">O alinhamento usa o primeiro objeto selecionado como referência.</p>
      <div className="grid2">
        <button className="btn" onClick={() => align("left")}>Borda esquerda</button>
        <button className="btn" onClick={() => align("right")}>Borda direita</button>
        <button className="btn" onClick={() => align("top")}>Borda superior</button>
        <button className="btn" onClick={() => align("bottom")}>Borda inferior</button>
        {view === "conceptual" && <><button className="btn" onClick={() => align("width")}>Igualar largura</button><button className="btn" onClick={() => align("height")}>Igualar altura</button></>}
      </div>
    </div>
  );
}

/* ---------- conceitual ---------- */

function NodeProps({ n }: { n: ConceptualNode }) {
  const { conceptual, connect, project, reveal, set } = useStore();
  const m = project.conceptual;
  const patch = (p: object, field: string) => conceptual((x) => C.updateNode(x, n.id, p), `${n.id}:${field}`);
  const name = "name" in n && <Text label="Nome" value={n.name} onChange={(v) => patch({ name: v }, "name")} />;
  const notes = "notes" in n && <Text label="Observações" area value={n.notes} onChange={(v) => patch({ notes: v }, "notes")} />;

  switch (n.kind) {
    case "entity":
      return (
        <>
          {name}
          <AttributeList ownerId={n.id} />
          <Links list={m.links.filter((l) => l.entityId === n.id)} show="rel" />
          {notes}
        </>
      );
    case "relationship":
      return (
        <>
          {name}
          <Links list={m.links.filter((l) => l.relId === n.id)} show="entity" />
          <AttributeList ownerId={n.id} />
          <button className="btn" onClick={() => connect(C.toAssociative(m, n.id))}>Converter em entidade associativa</button>
          {notes}
        </>
      );
    case "associative":
      return (
        <>
          {name}
          <Text label="Relacionamento interno" value={n.relName} onChange={(v) => patch({ relName: v }, "relName")} />
          <Links list={m.links.filter((l) => l.relId === n.id)} show="entity" />
          <AttributeList ownerId={n.id} />
          <button className="btn" onClick={() => connect(C.toRelationship(m, n.id))}>Converter em relacionamento</button>
          {notes}
        </>
      );
    case "attribute":
      return <AttributeProps a={n} name={name} notes={notes} />;
    case "specialization":
    case "union": {
      const isSpec = n.kind === "specialization";
      const main = C.nodeById(m, isSpec ? n.parentId : n.resultId);
      const rest = isSpec ? n.childIds : n.sourceIds;
      const label = (x?: ConceptualNode) => (x && "name" in x ? x.name : "não definida");
      const drop = (id: string) => conceptual((x) => C.updateNode(x, n.id, isSpec ? { childIds: n.childIds.filter((c) => c !== id) } : { sourceIds: (n as { sourceIds: string[] }).sourceIds.filter((c) => c !== id) }));
      return (
        <>
          <fieldset><legend>Participação</legend>
            <Radio name="total" value={n.total} options={[[true, "Total", isSpec ? "Toda ocorrência genérica pertence a alguma especializada." : "Toda ocorrência de origem participa da união."], [false, "Parcial", "Pode haver ocorrências fora do conjunto."]]} onChange={(total) => patch({ total }, "total")} />
          </fieldset>
          {isSpec && (
            <fieldset><legend>Sobreposição</legend>
              <Radio name="excl" value={n.exclusive} options={[[true, "Exclusiva (disjunta)", "Cada ocorrência pertence a no máximo uma especializada."], [false, "Não exclusiva (sobreposta)", "Uma ocorrência pode pertencer a várias."]]} onChange={(exclusive) => patch({ exclusive }, "exclusive")} />
            </fieldset>
          )}
          <h3>{isSpec ? "Entidade genérica" : "Entidade união"}</h3>
          <div className="row"><span className="grow">{label(main)}</span>{main && <button className="btn small" onClick={() => patch(isSpec ? { parentId: null } : { resultId: null }, "main")}>Desligar</button>}</div>
          <h3>{isSpec ? "Especializadas" : "Origens"}</h3>
          {rest.map((id) => <div className="row" key={id}><button className="link grow" onClick={() => reveal(id)}>{label(C.nodeById(m, id))}</button><button className="btn small" onClick={() => drop(id)}>Desligar</button></div>)}
          <button className="btn" onClick={() => set({ tool: "connect" })}>Ligar entidade</button>
        </>
      );
    }
    case "note":
      return <Text label="Texto" area value={n.text} onChange={(v) => patch({ text: v }, "text")} />;
  }
}

function Radio({ name, value, options, onChange }: { name: string; value: boolean; options: [boolean, string, string][]; onChange: (v: boolean) => void }) {
  return <>{options.map(([v, label, hint]) => (
    <label className="check" key={label}><input type="radio" name={name} checked={value === v} onChange={() => onChange(v)} /><span>{label}<small>{hint}</small></span></label>
  ))}</>;
}

function AttributeProps({ a, name, notes }: { a: Attribute; name: React.ReactNode; notes: React.ReactNode }) {
  const { conceptual } = useStore();
  const patch = (p: Partial<Attribute>, key: string) => conceptual((m) => C.updateNode(m, a.id, p), `${a.id}:${key}`);
  const multi = C.isMultivalued(a);
  return (
    <>
      {name}
      <Text label="Domínio / tipo" value={a.type} placeholder="Texto(50), Número(10,2), Data…" onChange={(type) => patch({ type }, "type")} />
      <div className="checks">
        <Check label="Identificador" checked={a.identifier} onChange={(v) => patch(v ? { identifier: true, min: 1, max: 1 } : { identifier: false }, "id")} />
        <Check label="Opcional" checked={a.min === 0} disabled={a.identifier} onChange={(v) => patch({ min: v ? 0 : 1 }, "min")} />
        <Check label="Multivalorado" checked={multi} disabled={a.identifier} onChange={(v) => patch({ max: v ? null : 1 }, "max")} />
      </div>
      {multi && (
        <div className="field">
          <label htmlFor="attr-max">Máximo de valores</label>
          <input id="attr-max" type="number" min={2} value={a.max ?? ""} placeholder="n (sem limite)" onChange={(e) => { const v = Number.parseInt(e.target.value, 10); patch({ max: Number.isFinite(v) && v > 1 ? v : null }, "max"); }} />
        </div>
      )}
      <AttributeList ownerId={a.id} title="Componentes" />
      {notes}
    </>
  );
}

function AttributeList({ ownerId, title = "Atributos" }: { ownerId: string; title?: string }) {
  const { project, conceptual, reveal } = useStore();
  const [name, setName] = useState("");
  const list = C.attributesOf(project.conceptual, ownerId);
  const owner = C.nodeById(project.conceptual, ownerId);
  return (
    <section>
      <h3>{title}</h3>
      {list.map((a) => (
        <div className="row" key={a.id}>
          {owner?.kind !== "attribute" && (
            <button className={`tag ${a.identifier ? "on key" : ""}`} aria-pressed={a.identifier} title="Identificador"
              onClick={() => conceptual((m) => C.updateNode(m, a.id, a.identifier ? { identifier: false } : { identifier: true, min: 1, max: 1 }))}>ID</button>
          )}
          <input className="grow" aria-label={`Nome do atributo ${a.name}`} value={a.name} onChange={(e) => conceptual((m) => C.updateNode(m, a.id, { name: e.target.value }), `${a.id}:name`)} />
          <button className="icon" title="Detalhes" aria-label={`Detalhes de ${a.name}`} onClick={() => reveal(a.id)}>›</button>
          <button className="icon" title="Apagar" aria-label={`Apagar ${a.name}`} onClick={() => conceptual((m) => C.removeConceptual(m, [a.id]))}>×</button>
        </div>
      ))}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; conceptual((m) => C.addAttribute(m, ownerId, { name: name.trim() })[0]); setName(""); }}>
        <input data-draft className="grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="Novo atributo" aria-label="Nome do novo atributo" />
        <button className="btn small">Adicionar</button>
      </form>
    </section>
  );
}

function Links({ list, show }: { list: Link[]; show: "rel" | "entity" }) {
  const { project, conceptual, reveal } = useStore();
  if (!list.length) return null;
  return (
    <section>
      <h3>{show === "rel" ? "Participa de" : "Entidades ligadas"}</h3>
      {list.map((l) => {
        const n = C.nodeById(project.conceptual, show === "rel" ? l.relId : l.entityId);
        const name = n && "name" in n ? n.name : "?";
        return (
          <div className="row" key={l.id}>
            <button className="link grow" onClick={() => reveal(l.id)}>{name}{l.role && ` (${l.role})`}</button>
            <select aria-label={`Cardinalidade com ${name}`} value={C.cardText(l.card)} onChange={(e) => conceptual((m) => C.updateLink(m, l.id, { card: C.parseCard(e.target.value) }))}>
              {CARD_OPTIONS.map((o) => <option key={o.id}>{o.id}</option>)}
            </select>
          </div>
        );
      })}
    </section>
  );
}

function LinkProps({ l }: { l: Link }) {
  const { project, conceptual } = useStore();
  const e = C.nodeById(project.conceptual, l.entityId);
  const r = C.nodeById(project.conceptual, l.relId);
  const nm = (n?: ConceptualNode) => (n && "name" in n ? n.name : "?");
  const patch = (p: Partial<Link>, key: string) => conceptual((m) => C.updateLink(m, l.id, p), `${l.id}:${key}`);
  return (
    <>
      <p className="hint"><b>{nm(e)}</b> em <b>{nm(r)}</b></p>
      <Select label={`Quantas ocorrências de ${nm(e)}`} value={C.cardText(l.card)} options={CARD_OPTIONS} onChange={(v) => patch({ card: C.parseCard(v) }, "card")} />
      <Text label="Papel" value={l.role} placeholder="Ex.: supervisor" onChange={(role) => patch({ role }, "role")} />
      <Check label={`${nm(e)} é entidade fraca`} checked={l.weak} hint="A chave da outra entidade fará parte da chave desta." onChange={(weak) => patch({ weak }, "weak")} />
      <p className="hint">Duplo clique na linha alterna a cardinalidade.</p>
    </>
  );
}

/* ---------- lógico ---------- */

function LogicalNote({ id, text }: { id: string; text: string }) {
  const logical = useStore((s) => s.logical);
  return <Text label="Texto" area value={text} onChange={(v) => logical((m) => ({ ...m, notes: m.notes.map((n) => (n.id === id ? { ...n, text: v } : n)) }), `${id}:text`)} />;
}

function TableProps({ t }: { t: Table }) {
  const { logical, project, reveal } = useStore();
  const m = project.logical;
  const [open, setOpen] = useState<string | null>(null);
  const fks = m.foreignKeys.filter((f) => f.tableId === t.id || f.refTableId === t.id);
  return (
    <>
      <Text label="Nome" value={t.name} onChange={(name) => logical((x) => L.updateTable(x, t.id, { name }), `${t.id}:name`)} />
      <section>
        <h3>Campos</h3>
        <datalist id="types">{L.COMMON_TYPES.map((x) => <option key={x} value={x} />)}</datalist>
        {t.fields.map((f, i) => <FieldRow key={f.id} t={t} f={f} first={i === 0} last={i === t.fields.length - 1} open={open === f.id} toggle={() => setOpen(open === f.id ? null : f.id)} fk={L.isFkField(m, f.id)} />)}
        <button className="btn" onClick={() => logical((x) => L.addField(x, t.id)[0])}>Adicionar campo</button>
      </section>
      <Uniques t={t} />
      {fks.length > 0 && (
        <section><h3>Chaves estrangeiras</h3>
          {fks.map((f) => <div className="row" key={f.id}><button className="link grow" onClick={() => reveal(f.id)}>{L.tableById(m, f.tableId)?.name} → {L.tableById(m, f.refTableId)?.name}</button></div>)}
        </section>
      )}
      <Text label="Observações" area value={t.notes} onChange={(notes) => logical((x) => L.updateTable(x, t.id, { notes }), `${t.id}:notes`)} />
    </>
  );
}

function FieldRow({ t, f, first, last, open, toggle, fk }: { t: Table; f: Field; first: boolean; last: boolean; open: boolean; toggle: () => void; fk: boolean }) {
  const { logical } = useStore();
  const patch = (p: Partial<Field>, key?: string) => logical((m) => L.updateField(m, t.id, f.id, p), key && `${f.id}:${key}`);
  const flag = (label: string, on: boolean, title: string, next: Partial<Field>, disabled = false) => (
    <button className={`tag ${on ? "on" : ""} ${label === "PK" ? "key" : ""}`} aria-pressed={on} aria-label={`${title}: ${f.name}`} title={title} disabled={disabled} onClick={() => patch(next)}>{label}</button>
  );
  return (
    <div className="field-card">
      <div className="row">
        <input className="grow mono" aria-label="Nome do campo" value={f.name} onChange={(e) => patch({ name: e.target.value }, "name")} />
        <input className="type mono" aria-label={`Tipo de ${f.name}`} list="types" value={f.type} onChange={(e) => patch({ type: e.target.value }, "type")} />
      </div>
      <div className="row">
        {flag("PK", f.pk, "Chave primária", { pk: !f.pk })}
        {flag("NN", f.notNull, "Obrigatório (NOT NULL)", { notNull: !f.notNull }, f.pk)}
        {flag("UQ", f.unique, "Único (UNIQUE)", { unique: !f.unique })}
        {flag("AI", f.autoIncrement, "Autoincremento", { autoIncrement: !f.autoIncrement })}
        {fk && <span className="fk-mark">FK</span>}
        <span className="grow" />
        <button className="icon" disabled={first} aria-label={`Mover ${f.name} para cima`} title="Para cima" onClick={() => logical((m) => L.moveField(m, t.id, f.id, -1))}>↑</button>
        <button className="icon" disabled={last} aria-label={`Mover ${f.name} para baixo`} title="Para baixo" onClick={() => logical((m) => L.moveField(m, t.id, f.id, 1))}>↓</button>
        <button className="icon" aria-expanded={open} aria-label={`Mais opções de ${f.name}`} title="Valor padrão e observações" onClick={toggle}>⋯</button>
        <button className="icon" aria-label={`Apagar ${f.name}`} title="Apagar" onClick={() => logical((m) => L.removeField(m, t.id, f.id))}>×</button>
      </div>
      {open && (
        <div className="field-more">
          <Text label="Valor padrão (expressão SQL)" mono value={f.default} placeholder="0, 'texto', CURRENT_TIMESTAMP" onChange={(v) => patch({ default: v }, "default")} />
          <Text label="Observações" value={f.notes} onChange={(v) => patch({ notes: v }, "notes")} />
        </div>
      )}
    </div>
  );
}

function Uniques({ t }: { t: Table }) {
  const { logical } = useStore();
  const save = (uniques: Table["uniques"]) => logical((m) => L.updateTable(m, t.id, { uniques }));
  if (t.fields.length < 2) return null;
  return (
    <section>
      <h3>Únicos compostos</h3>
      {t.uniques.map((u) => (
        <div className="field-card" key={u.id}>
          <div className="row"><span className="grow">Combinação única</span><button className="icon" aria-label="Apagar unicidade" onClick={() => save(t.uniques.filter((x) => x.id !== u.id))}>×</button></div>
          {t.fields.map((f) => (
            <Check key={f.id} label={f.name} checked={u.fieldIds.includes(f.id)} disabled={u.fieldIds.length === 1 && u.fieldIds[0] === f.id}
              onChange={(v) => save(t.uniques.map((x) => (x.id === u.id ? { ...x, fieldIds: v ? [...x.fieldIds, f.id] : x.fieldIds.filter((i) => i !== f.id) } : x)))} />
          ))}
        </div>
      ))}
      <button className="btn" onClick={() => save([...t.uniques, { id: `uq${Date.now()}`, name: "", fieldIds: t.fields.slice(0, 2).map((f) => f.id) }])}>Adicionar combinação</button>
    </section>
  );
}

function FkProps({ fk }: { fk: ForeignKey }) {
  const { logical, project, reveal } = useStore();
  const m = project.logical;
  const child = L.tableById(m, fk.tableId)!;
  const parent = L.tableById(m, fk.refTableId)!;
  const patch = (p: Partial<ForeignKey>, key?: string) => logical((x) => L.updateFk(x, fk.id, p), key && `${fk.id}:${key}`);
  const actions = L.REF_ACTIONS.map((a) => ({ id: a, label: a || "Padrão do banco" }));
  const inSync = L.pkFields(parent).map((f) => f.id).join() === fk.refFieldIds.join();
  return (
    <>
      <p className="hint"><button className="link" onClick={() => reveal(child.id)}>{child.name}</button> referencia <button className="link" onClick={() => reveal(parent.id)}>{parent.name}</button></p>
      <section>
        <h3>Campos</h3>
        {fk.fieldIds.map((id, i) => (
          <div className="row" key={`${id}${i}`}>
            <select className="grow mono" aria-label={`Campo de ${child.name}`} value={id} onChange={(e) => patch({ fieldIds: fk.fieldIds.map((x, j) => (j === i ? e.target.value : x)) })}>
              {child.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
            <span aria-hidden="true">→</span>
            <select className="grow mono" aria-label={`Campo de ${parent.name}`} value={fk.refFieldIds[i]} onChange={(e) => patch({ refFieldIds: fk.refFieldIds.map((x, j) => (j === i ? e.target.value : x)) })}>
              {parent.fields.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          </div>
        ))}
        {!inSync && <button className="btn" onClick={() => logical((x) => L.syncForeignKey(x, fk.id))}>Alinhar com a chave primária de {parent.name}</button>}
      </section>
      <Select<RefAction> label="Ao apagar (ON DELETE)" value={fk.onDelete} options={actions} onChange={(onDelete) => patch({ onDelete })} />
      <Select<RefAction> label="Ao atualizar (ON UPDATE)" value={fk.onUpdate} options={actions} onChange={(onUpdate) => patch({ onUpdate })} />
      <Check label={`Cada ${parent.name} tem ao menos um registro em ${child.name}`} checked={fk.childMin === 1} hint="Só documenta a cardinalidade; não gera SQL." onChange={(v) => patch({ childMin: v ? 1 : 0 })} />
      <Text label="Nome da restrição" mono value={fk.name} placeholder={`fk_${child.name}_${parent.name}`} onChange={(name) => patch({ name }, "name")} />
    </>
  );
}
