import { emptyConceptual, removeConceptual } from "./conceptual";
import { defaultPhysical, DIALECTS } from "./ddl";
import { emptyLogical, REF_ACTIONS } from "./logical";
import type { ConceptualModel, ConceptualNode, Field, ForeignKey, Link, LogicalModel, Note, Project, Table } from "./types";

export const newProject = (name = "Sem título"): Project => ({
  format: "model-ai", version: 1, name, rules: [], conceptual: emptyConceptual(), logical: emptyLogical(), physical: defaultPhysical(),
});

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown): Raw[] => (Array.isArray(v) ? v.map(obj) : []);
const s = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const n = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const b = (v: unknown) => v === true;
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const bit = (v: unknown): 0 | 1 => (v === 1 ? 1 : 0);

/** Lê um projeto salvo, descartando o que não for reconhecido e as referências quebradas. */
export function parseProject(json: string): Project {
  let raw: Raw;
  try { raw = obj(JSON.parse(json)); } catch { throw new Error("O arquivo não é um projeto válido."); }
  if (raw.format !== "model-ai") throw new Error("O arquivo não é um projeto deste modelador.");
  if (n(raw.version) > 1) throw new Error("O projeto foi salvo por uma versão mais nova do modelador.");
  const base = newProject(s(raw.name, "Sem título"));
  const ph = obj(raw.physical);
  return {
    ...base,
    rules: arr(raw.rules).filter((r) => s(r.id) && s(r.text).trim()).map((r) => ({ id: s(r.id), text: s(r.text) })),
    conceptual: parseConceptual(obj(raw.conceptual)),
    logical: parseLogical(obj(raw.logical)),
    physical: {
      dialect: DIALECTS.find((d) => d.id === ph.dialect)?.id ?? base.physical.dialect,
      schema: s(ph.schema), prefix: s(ph.prefix), drop: b(ph.drop), comments: ph.comments !== false, quoteAll: b(ph.quoteAll), fkInline: b(ph.fkInline),
    },
  };
}

const box = (r: Raw, w: number, h: number) => ({ id: s(r.id), x: n(r.x), y: n(r.y), w: Math.max(10, n(r.w, w)), h: Math.max(10, n(r.h, h)) });
const note = (r: Raw): Note => ({ kind: "note", ...box(r, 160, 50), text: s(r.text) });

function parseConceptual(raw: Raw): ConceptualModel {
  const nodes = arr(raw.nodes).flatMap((r): ConceptualNode[] => {
    if (!s(r.id)) return [];
    const named = { name: s(r.name), notes: s(r.notes) };
    switch (r.kind) {
      case "entity": return [{ kind: "entity", ...box(r, 120, 58), ...named }];
      case "relationship": return [{ kind: "relationship", ...box(r, 150, 50), ...named }];
      case "associative": return [{ kind: "associative", ...box(r, 158, 68), ...named, relName: s(r.relName) }];
      case "attribute": return [{
        kind: "attribute", id: s(r.id), x: n(r.x), y: n(r.y), ...named, ownerId: s(r.ownerId), identifier: b(r.identifier),
        min: bit(r.min), max: r.max === null ? null : Math.max(1, n(r.max, 1)), type: s(r.type),
      }];
      case "specialization": return [{ kind: "specialization", ...box(r, 40, 32), parentId: s(r.parentId) || null, childIds: strs(r.childIds), total: b(r.total), exclusive: b(r.exclusive) }];
      case "union": return [{ kind: "union", ...box(r, 36, 36), resultId: s(r.resultId) || null, sourceIds: strs(r.sourceIds), total: b(r.total) }];
      case "note": return [note(r)];
      default: return [];
    }
  });
  const links = arr(raw.links).map((r): Link => {
    const c = obj(r.card);
    return { id: s(r.id), relId: s(r.relId), entityId: s(r.entityId), card: { min: bit(c.min), max: c.max === 1 ? 1 : null }, role: s(r.role), weak: b(r.weak) };
  });
  const known = new Set(nodes.map((x) => x.id));
  // Remover um id inexistente faz a limpeza padrão de tudo o que dependia dele.
  const missing = [
    ...nodes.flatMap((x) => (x.kind === "attribute" ? [x.ownerId] : x.kind === "specialization" ? [x.parentId, ...x.childIds] : x.kind === "union" ? [x.resultId, ...x.sourceIds] : [])),
    ...links.flatMap((l) => [l.relId, l.entityId]),
  ].filter((id): id is string => id !== null && !known.has(id));
  return removeConceptual({ nodes, links }, missing);
}

function parseLogical(raw: Raw): LogicalModel {
  const tables = arr(raw.tables).filter((r) => s(r.id)).map((r): Table => {
    const fields = arr(r.fields).filter((f) => s(f.id)).map((f): Field => ({
      id: s(f.id), name: s(f.name), type: s(f.type), pk: b(f.pk), notNull: b(f.notNull), unique: b(f.unique),
      autoIncrement: b(f.autoIncrement), default: s(f.default), notes: s(f.notes),
    }));
    const ids = new Set(fields.map((f) => f.id));
    return {
      kind: "table", id: s(r.id), name: s(r.name), x: n(r.x), y: n(r.y), notes: s(r.notes), fields,
      uniques: arr(r.uniques).map((u) => ({ id: s(u.id), name: s(u.name), fieldIds: strs(u.fieldIds).filter((i) => ids.has(i)) })).filter((u) => u.fieldIds.length),
    };
  });
  const has = (tableId: string, ids: string[]) => { const t = tables.find((x) => x.id === tableId); return !!t && ids.every((i) => t.fields.some((f) => f.id === i)); };
  const act = (v: unknown) => REF_ACTIONS.find((a) => a === v) ?? "";
  return {
    tables,
    notes: arr(raw.notes).filter((r) => s(r.id)).map(note),
    foreignKeys: arr(raw.foreignKeys).map((r): ForeignKey => ({
      kind: "fk", id: s(r.id), name: s(r.name), tableId: s(r.tableId), fieldIds: strs(r.fieldIds), refTableId: s(r.refTableId),
      refFieldIds: strs(r.refFieldIds), onDelete: act(r.onDelete), onUpdate: act(r.onUpdate), childMin: bit(r.childMin),
    })).filter((f) => has(f.tableId, f.fieldIds) && has(f.refTableId, f.refFieldIds)),
  };
}
