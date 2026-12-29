import { memo } from "react";
import { fkRoutes, pathOf } from "@/lib/geometry";
import { fkCardinality, HEADER_H, ROW_H, tableBox } from "@/lib/logical";
import { cardText } from "@/lib/conceptual";
import type { LogicalModel, Table } from "@/lib/types";
import { NoteShape } from "./ConceptualLayer";

function TableShape({ t, fkFields, cls }: { t: Table; fkFields: Set<string>; cls: string }) {
  const b = tableBox(t);
  return (
    <g data-id={t.id} className={`table movable ${cls}`}>
      <rect className="shape" x={b.x} y={b.y} width={b.w} height={b.h} />
      <rect className="head" x={b.x + 1} y={b.y + 1} width={b.w - 2} height={HEADER_H - 2} />
      <line className="rule" x1={b.x} x2={b.x + b.w} y1={b.y + HEADER_H - 1} y2={b.y + HEADER_H - 1} />
      <text className="name" x={b.x + b.w / 2} y={b.y + 18} textAnchor="middle">{t.name}</text>
      {t.fields.map((f, i) => {
        const y = b.y + HEADER_H + i * ROW_H;
        const fk = fkFields.has(f.id);
        const unique = f.unique || t.uniques.some((u) => u.fieldIds.includes(f.id));
        return (
          <g key={f.id} data-field={f.id}>
            <rect x={b.x + 1} y={y} width={b.w - 2} height={ROW_H} fill="transparent" />
            <text className={f.pk ? "pk" : "fk"} x={b.x + 8} y={y + 15}>{f.pk ? (fk ? "PFK" : "PK") : fk ? "FK" : unique ? "UQ" : ""}</text>
            <text className="mono" x={b.x + 36} y={y + 15}>{f.name}{f.notNull && !f.pk ? "*" : ""}</text>
            <text className="mono type" x={b.x + b.w - 8} y={y + 15} textAnchor="end">{f.type}</text>
            <title>{[f.name, f.type, f.notNull ? "obrigatório" : "aceita nulo", unique && "único", f.notes].filter(Boolean).join(" · ")}</title>
          </g>
        );
      })}
      {!t.fields.length && <text className="mark" x={b.x + b.w / 2} y={b.y + HEADER_H + 15} textAnchor="middle">sem campos</text>}
    </g>
  );
}

export const LogicalLayer = memo(function LogicalLayer({ m, selection, target }: { m: LogicalModel; selection: string[]; target: string | null }) {
  const routes = fkRoutes(m);
  const fkFields = new Set(m.foreignKeys.flatMap((f) => f.fieldIds));
  const cls = (id: string) => `${selection.includes(id) ? "selected" : ""} ${target === id ? "target" : ""}`;
  return (
    <>
      {m.notes.map((n) => <NoteShape key={n.id} n={n} cls={cls(n.id)} />)}
      {m.tables.map((t) => <TableShape key={t.id} t={t} fkFields={fkFields} cls={cls(t.id)} />)}
      {m.foreignKeys.map((fk) => {
        const r = routes.get(fk.id);
        if (!r) return null;
        const card = fkCardinality(m, fk);
        const d = pathOf(r.points);
        const end = r.points.at(-1)!;
        const dir = r.parentAnchor === "start" ? 1 : -1;
        return (
          <g key={fk.id} data-id={fk.id} className={cls(fk.id)}>
            <path className="hit" d={d} />
            <path className="fkline" d={d} />
            <path className="fkend" d={`M${end.x} ${end.y}l${7 * dir} -4v8Z`} />
            <text className="card" x={r.childLabel.x} y={r.childLabel.y} textAnchor={r.childAnchor}>{cardText(card.child)}</text>
            <text className="card" x={r.parentLabel.x + 5 * dir} y={r.parentLabel.y} textAnchor={r.parentAnchor}>{cardText(card.parent)}</text>
          </g>
        );
      })}
    </>
  );
});
