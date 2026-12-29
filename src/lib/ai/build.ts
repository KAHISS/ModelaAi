import { addAttribute, emptyConceptual, makeAssociative, makeEntity, makeLink, makeRelationship, makeSpecialization, parseCard, textWidth } from "../conceptual";
import { newId } from "../ids";
import { arrangeConceptual } from "../layout";
import { emptyLogical, makeField, makeFk, makeTable, organizeTables } from "../logical";
import type { ConceptualModel, LogicalModel } from "../types";
import { validateConceptual, validateLogical } from "../validate";
import type { ConceptualSpec, LogicalSpec } from "./spec";

export interface Built<T> { model: T; errors: string[] }

/** Alarga a forma quando o nome não cabe na largura padrão. */
const fit = <T extends { name: string; w: number }>(n: T, factor = 1): T => ({ ...n, w: Math.max(n.w, Math.round((textWidth(n.name) + 24) * factor)) });
const norm = (s: string) => s.trim().toLowerCase();
const repeated = (names: string[]) => [...new Set(names.filter((n, i) => names.findIndex((x) => norm(x) === norm(n)) < i))];

/** Monta o diagrama a partir da descrição por nomes. `errors` traz o que a IA precisa corrigir. */
export function buildConceptual(spec: ConceptualSpec): Built<ConceptualModel> {
  const errors: string[] = [];
  let m = emptyConceptual();
  const ids = new Map<string, string>();
  if (!spec.entities.length) errors.push("Informe ao menos uma entidade.");

  const attributes = (owner: string, ownerName: string, list: ConceptualSpec["entities"][number]["attributes"]) => {
    for (const n of repeated(list.map((a) => a.name))) errors.push(`"${ownerName}" tem o atributo "${n}" repetido.`);
    for (const a of list) {
      const [next, attr] = addAttribute(m, owner, { name: a.name.trim(), type: a.type.trim(), identifier: a.identifier, min: a.optional ? 0 : 1, max: a.multivalued ? null : 1 });
      m = next;
      for (const c of a.components) [m] = addAttribute(m, attr.id, { name: c.trim() });
    }
  };

  for (const n of repeated([...spec.entities.map((e) => e.name), ...spec.relationships.filter((r) => r.associative).map((r) => r.name)]))
    errors.push(`O nome "${n}" está repetido entre as entidades.`);
  for (const e of spec.entities) {
    const node = fit(makeEntity(m, 0, 0, e.name.trim()));
    m = { ...m, nodes: [...m.nodes, node] };
    ids.set(norm(e.name), node.id);
    attributes(node.id, e.name, e.attributes);
  }
  // Primeiro todos os relacionamentos, para que um associativo possa participar de outro.
  const rels = spec.relationships.map((r) => {
    const name = r.name.trim();
    const node = r.associative ? fit({ ...makeAssociative(m, 0, 0), name, relName: name }, 1.35) : fit({ ...makeRelationship(m, 0, 0), name }, 1.35);
    m = { ...m, nodes: [...m.nodes, node] };
    if (r.associative) ids.set(norm(r.name), node.id);
    attributes(node.id, r.name, r.attributes);
    return { r, id: node.id };
  });
  for (const { r, id } of rels)
    for (const p of r.participants) {
      const entity = ids.get(norm(p.entity));
      if (!entity) errors.push(`Relacionamento "${r.name}": a entidade "${p.entity}" não foi declarada.`);
      else if (entity === id) errors.push(`Relacionamento "${r.name}" não pode participar de si mesmo.`);
      else m = { ...m, links: [...m.links, { ...makeLink(id, entity, parseCard(p.cardinality)), role: p.role.trim(), weak: p.weak }] };
    }
  for (const s of spec.specializations) {
    const parentId = ids.get(norm(s.parent));
    if (!parentId) errors.push(`Especialização: a entidade "${s.parent}" não foi declarada.`);
    const childIds = s.children.flatMap((c) => {
      const id = ids.get(norm(c));
      if (!id) errors.push(`Especialização de "${s.parent}": a entidade "${c}" não foi declarada.`);
      else if (id === parentId) errors.push(`"${c}" não pode ser especialização de si mesma.`);
      else return [id];
      return [];
    });
    m = { ...m, nodes: [...m.nodes, { ...makeSpecialization(0, 0), parentId: parentId ?? null, childIds, total: s.total, exclusive: s.exclusive }] };
  }
  if (!errors.length) errors.push(...validateConceptual(m).filter((i) => i.level === "error" || i.message.includes("identificador")).map((i) => i.message));
  return { model: arrangeConceptual(m), errors };
}

export function buildLogical(spec: LogicalSpec): Built<LogicalModel> {
  const errors: string[] = [];
  const m = emptyLogical();
  if (!spec.tables.length) errors.push("Informe ao menos uma tabela.");
  for (const t of spec.tables) {
    const table = makeTable(t.name.trim(), 0, m.tables.length);
    table.fields = t.fields.map((f) => makeField({
      name: f.name.trim(), type: f.type.trim(), pk: f.primaryKey, notNull: f.notNull || f.primaryKey, unique: f.unique, autoIncrement: f.autoIncrement,
    }));
    for (const names of t.uniqueKeys) {
      const fieldIds = pick(table.fields, names, (n) => errors.push(`"${t.name}": a chave única usa o campo "${n}", que não existe.`));
      if (fieldIds.length === 1) table.fields.find((f) => f.id === fieldIds[0])!.unique = true;
      else if (fieldIds.length) table.uniques.push({ id: newId("u"), name: "", fieldIds });
    }
    m.tables.push(table);
  }
  const find = (name: string) => m.tables.find((t) => norm(t.name) === norm(name));
  for (const f of spec.foreignKeys) {
    const child = find(f.table);
    const ref = find(f.refTable);
    if (!child || !ref) { errors.push(`Chave estrangeira de "${f.table}" para "${f.refTable}": a tabela "${child ? f.refTable : f.table}" não foi declarada.`); continue; }
    const missing = (table: string) => (n: string) => errors.push(`Chave estrangeira de "${f.table}" para "${f.refTable}": o campo "${n}" não existe em "${table}".`);
    m.foreignKeys.push(makeFk({
      tableId: child.id, fieldIds: pick(child.fields, f.fields, missing(child.name)), refTableId: ref.id, refFieldIds: pick(ref.fields, f.refFields, missing(ref.name)),
      onDelete: f.onDelete === "NO ACTION" ? "" : f.onDelete, childMin: f.childRequired ? 1 : 0,
    }));
  }
  if (!errors.length) errors.push(...validateLogical(m).filter((i) => i.level === "error" || i.message.includes("chave primária")).map((i) => i.message));
  return { model: organizeTables(m), errors };
}

function pick(fields: { id: string; name: string }[], names: string[], missing: (name: string) => void): string[] {
  return names.flatMap((n) => {
    const f = fields.find((x) => norm(x.name) === norm(n));
    if (!f) missing(n);
    return f ? [f.id] : [];
  });
}
