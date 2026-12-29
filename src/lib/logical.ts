import { newId, uniqueName } from "./ids";
import type { Field, ForeignKey, LogicalModel, RefAction, Table } from "./types";

export const emptyLogical = (): LogicalModel => ({ tables: [], foreignKeys: [], notes: [] });

export const REF_ACTIONS: RefAction[] = ["", "NO ACTION", "RESTRICT", "CASCADE", "SET NULL", "SET DEFAULT"];
export const COMMON_TYPES = [
  "INT", "BIGINT", "SMALLINT", "DECIMAL(10,2)", "FLOAT", "DOUBLE", "BOOLEAN", "CHAR(1)", "VARCHAR(255)",
  "TEXT", "DATE", "TIME", "TIMESTAMP", "BLOB", "UUID", "JSON",
];

export const tableById = (m: LogicalModel, id: string | null | undefined) =>
  id ? m.tables.find((t) => t.id === id) : undefined;
export const pkFields = (t: Table) => t.fields.filter((f) => f.pk);
export const isFkField = (m: LogicalModel, fieldId: string) =>
  m.foreignKeys.some((fk) => fk.fieldIds.includes(fieldId));

export const makeField = (init: Partial<Field> = {}): Field => ({
  id: newId("f"), name: "campo", type: "VARCHAR(255)", pk: false, unique: false, autoIncrement: false,
  default: "", notes: "", ...init, notNull: init.notNull ?? init.pk ?? false,
});
export const makeTable = (name: string, x: number, y: number): Table => ({
  kind: "table", id: newId("tb"), name, x, y, fields: [], uniques: [], notes: "",
});
export const makeFk = (init: Pick<ForeignKey, "tableId" | "fieldIds" | "refTableId" | "refFieldIds"> & Partial<ForeignKey>): ForeignKey => ({
  kind: "fk", id: newId("fk"), name: "", onDelete: "", onUpdate: "", childMin: 0, ...init,
});

/* ---------- medidas do desenho ---------- */
export const HEADER_H = 28;
export const ROW_H = 21;
export function tableBox(t: Table) {
  const longest = Math.max(t.name.length + 2, ...t.fields.map((f) => f.name.length + f.type.length + 3));
  return { x: t.x, y: t.y, w: Math.max(150, Math.round(longest * 7.1 + 62)), h: HEADER_H + Math.max(1, t.fields.length) * ROW_H + 6 };
}

/* ---------- edição ---------- */
const mapTable = (m: LogicalModel, id: string, fn: (t: Table) => Table): LogicalModel => ({
  ...m, tables: m.tables.map((t) => (t.id === id ? fn(t) : t)),
});
export const updateTable = (m: LogicalModel, id: string, patch: Partial<Table>) => mapTable(m, id, (t) => ({ ...t, ...patch }));
export const updateFk = (m: LogicalModel, id: string, patch: Partial<ForeignKey>): LogicalModel => ({
  ...m, foreignKeys: m.foreignKeys.map((f) => (f.id === id ? { ...f, ...patch } : f)),
});

export function addTable(m: LogicalModel, x: number, y: number): [LogicalModel, Table] {
  const t = makeTable(uniqueName("Tabela", m.tables.map((t) => t.name)), Math.round(x), Math.round(y));
  t.fields.push(makeField({ name: "id", type: "INT", pk: true }));
  return [{ ...m, tables: [...m.tables, t] }, t];
}

export function addField(m: LogicalModel, tableId: string, init: Partial<Field> = {}): [LogicalModel, Field] {
  const f = makeField(init);
  return [mapTable(m, tableId, (t) => {
    f.name = uniqueName(f.name, t.fields.map((x) => x.name));
    return { ...t, fields: [...t.fields, f] };
  }), f];
}

/** Ao mudar o tipo de um campo, as chaves estrangeiras que o referenciam acompanham. */
export function updateField(m: LogicalModel, tableId: string, fieldId: string, patch: Partial<Field>): LogicalModel {
  const p = { ...patch };
  if (p.pk) p.notNull = true;
  let next = mapTable(m, tableId, (t) => ({ ...t, fields: t.fields.map((f) => (f.id === fieldId ? { ...f, ...p } : f)) }));
  if (p.type === undefined) return next;
  const done = new Set([fieldId]);
  const queue = [fieldId];
  while (queue.length) {
    const ref = queue.pop()!;
    for (const fk of next.foreignKeys) {
      fk.refFieldIds.forEach((r, i) => {
        const child = fk.fieldIds[i];
        if (r !== ref || !child || done.has(child)) return;
        done.add(child);
        queue.push(child);
        next = mapTable(next, fk.tableId, (t) => ({ ...t, fields: t.fields.map((f) => (f.id === child ? { ...f, type: p.type! } : f)) }));
      });
    }
  }
  return next;
}

export function removeField(m: LogicalModel, tableId: string, fieldId: string): LogicalModel {
  const next = mapTable(m, tableId, (t) => ({
    ...t,
    fields: t.fields.filter((f) => f.id !== fieldId),
    uniques: t.uniques.map((u) => ({ ...u, fieldIds: u.fieldIds.filter((i) => i !== fieldId) })).filter((u) => u.fieldIds.length > 0),
  }));
  return { ...next, foreignKeys: next.foreignKeys.filter((fk) => !fk.fieldIds.includes(fieldId) && !fk.refFieldIds.includes(fieldId)) };
}

export function moveField(m: LogicalModel, tableId: string, fieldId: string, delta: number): LogicalModel {
  return mapTable(m, tableId, (t) => {
    const fields = [...t.fields];
    const i = fields.findIndex((f) => f.id === fieldId);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= fields.length) return t;
    [fields[i], fields[j]] = [fields[j], fields[i]];
    return { ...t, fields };
  });
}

export function removeLogical(m: LogicalModel, ids: string[]): LogicalModel {
  const gone = new Set(ids);
  return {
    tables: m.tables.filter((t) => !gone.has(t.id)),
    notes: m.notes.filter((n) => !gone.has(n.id)),
    foreignKeys: m.foreignKeys.filter((f) => !gone.has(f.id) && !gone.has(f.tableId) && !gone.has(f.refTableId)),
  };
}

export const moveLogical = (m: LogicalModel, ids: string[], dx: number, dy: number): LogicalModel => {
  const s = new Set(ids);
  const mv = <T extends { id: string; x: number; y: number }>(o: T): T => (s.has(o.id) ? { ...o, x: o.x + dx, y: o.y + dy } : o);
  return { ...m, tables: m.tables.map(mv), notes: m.notes.map(mv) };
};

/** Nome do campo FK: `cliente_codigo`, ou o próprio nome quando ele já cita a tabela (`id_cliente`). */
export function fkFieldName(refTable: string, refField: string, prefix = ""): string {
  if (prefix) return `${prefix}_${refField}`;
  return refField.toLowerCase().includes(refTable.toLowerCase()) ? refField : `${refTable}_${refField}`;
}

/** Liga duas tabelas: copia a PK do pai para o filho e cria a chave estrangeira. */
export function connectTables(m: LogicalModel, parentId: string, childId: string): { model: LogicalModel; select: string } | { error: string } {
  const parent = tableById(m, parentId);
  const child = tableById(m, childId);
  if (!parent || !child) return { error: "Ligue uma tabela a outra." };
  const pks = pkFields(parent);
  if (!pks.length) return { error: `A tabela "${parent.name}" não tem chave primária para ser referenciada.` };
  const taken = child.fields.map((f) => f.name);
  const added = pks.map((pk) => {
    const name = uniqueName(fkFieldName(parent.name, pk.name), taken);
    taken.push(name);
    return makeField({ name, type: pk.type });
  });
  const fk = makeFk({ tableId: childId, fieldIds: added.map((f) => f.id), refTableId: parentId, refFieldIds: pks.map((f) => f.id) });
  const next = mapTable(m, childId, (t) => ({ ...t, fields: [...t.fields, ...added] }));
  return { model: { ...next, foreignKeys: [...next.foreignKeys, fk] }, select: fk.id };
}

/** Realinha a FK com a PK atual da tabela de origem, criando ou removendo os campos necessários. */
export function syncForeignKey(m: LogicalModel, fkId: string): LogicalModel {
  const fk = m.foreignKeys.find((f) => f.id === fkId);
  const parent = tableById(m, fk?.refTableId);
  const child = tableById(m, fk?.tableId);
  if (!fk || !parent || !child || !pkFields(parent).length) return m;
  const taken = child.fields.map((f) => f.name);
  const added: Field[] = [];
  const pairs = pkFields(parent).map((pk) => {
    const at = fk.refFieldIds.indexOf(pk.id);
    if (at >= 0 && fk.fieldIds[at]) return [fk.fieldIds[at], pk.id];
    const f = makeField({ name: uniqueName(fkFieldName(parent.name, pk.name), taken), type: pk.type });
    taken.push(f.name);
    added.push(f);
    return [f.id, pk.id];
  });
  const kept = new Set(pairs.map((p) => p[0]));
  const orphans = fk.fieldIds.filter((id) => !kept.has(id) && !m.foreignKeys.some((o) => o.id !== fkId && o.fieldIds.includes(id)));
  let next = updateFk(m, fkId, { fieldIds: pairs.map((p) => p[0]), refFieldIds: pairs.map((p) => p[1]) });
  next = mapTable(next, child.id, (t) => ({ ...t, fields: [...t.fields, ...added] }));
  for (const id of orphans) next = removeField(next, child.id, id);
  return next;
}

/** Cardinalidades desenhadas nas pontas da ligação, derivadas da própria FK. */
export function fkCardinality(m: LogicalModel, fk: ForeignKey) {
  const child = tableById(m, fk.tableId)!;
  const cols = child.fields.filter((f) => fk.fieldIds.includes(f.id));
  const same = (ids: string[]) => ids.length === fk.fieldIds.length && ids.every((i) => fk.fieldIds.includes(i));
  const one =
    (cols.length === 1 && cols[0].unique) ||
    same(pkFields(child).map((f) => f.id)) ||
    child.uniques.some((u) => same(u.fieldIds));
  return {
    parent: { min: (cols.every((f) => f.notNull) ? 1 : 0) as 0 | 1, max: 1 as const },
    child: { min: fk.childMin, max: one ? (1 as const) : null },
  };
}

/* ---------- disposição ---------- */

/** Organiza em colunas: tabelas referenciadas à esquerda, dependentes à direita, textos no fim. */
export function organizeTables(m: LogicalModel): LogicalModel {
  if (!m.tables.length) return m;
  const level = new Map<string, number>();
  const visit = (id: string, path: Set<string>): number => {
    if (level.has(id)) return level.get(id)!;
    if (path.has(id)) return 0;
    path.add(id);
    const parents = m.foreignKeys.filter((f) => f.tableId === id && f.refTableId !== id);
    const v = parents.length ? 1 + Math.max(...parents.map((f) => visit(f.refTableId, path))) : 0;
    path.delete(id);
    level.set(id, v);
    return v;
  };
  m.tables.forEach((t) => visit(t.id, new Set()));
  const cols: Table[][] = [];
  for (const t of m.tables) (cols[level.get(t.id)!] ??= []).push(t);
  const pos = new Map<string, { x: number; y: number }>();
  let x = 60;
  for (const col of cols.filter(Boolean)) {
    const weight = (t: Table) => {
      const ys = m.foreignKeys.filter((f) => f.tableId === t.id && pos.has(f.refTableId)).map((f) => pos.get(f.refTableId)!.y);
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : t.y;
    };
    let y = 60;
    let width = 0;
    for (const t of [...col].sort((a, b) => weight(a) - weight(b))) {
      const box = tableBox(t);
      pos.set(t.id, { x, y });
      y += box.h + 50;
      width = Math.max(width, box.w);
    }
    x += width + 130;
  }
  let noteY = 60;
  const notes = m.notes.map((n) => {
    const placed = { ...n, x, y: noteY };
    noteY += n.h + 24;
    return placed;
  });
  return { ...m, notes, tables: m.tables.map((t) => ({ ...t, ...pos.get(t.id)! })) };
}
