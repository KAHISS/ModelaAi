import { attributesOf, isEntityLike, isMultivalued } from "./conceptual";
import { isFkField, pkFields, tableById } from "./logical";
import type { ConceptualModel, Dialect, LogicalModel } from "./types";

export interface Issue { level: "error" | "warning"; message: string; targetId: string }

const duplicates = <T,>(items: T[], key: (t: T) => string) =>
  items.filter((a, i) => items.findIndex((b) => key(b).trim().toLowerCase() === key(a).trim().toLowerCase()) < i);

export function validateConceptual(m: ConceptualModel): Issue[] {
  const out: Issue[] = [];
  const add = (level: Issue["level"], targetId: string, message: string) => out.push({ level, targetId, message });
  for (const n of m.nodes) {
    if ("name" in n && !n.name.trim()) add("error", n.id, "Há um objeto sem nome.");
    if (n.kind === "entity") {
      const inherits = m.nodes.some((s) => s.kind === "specialization" && s.childIds.includes(n.id));
      const weak = m.links.some((l) => l.weak && l.entityId === n.id);
      if (!inherits && !weak && !hasIdentifier(m, n.id)) add("warning", n.id, `"${n.name}" não tem atributo identificador.`);
    }
    if (n.kind === "relationship" || n.kind === "associative") {
      const links = m.links.filter((l) => l.relId === n.id);
      if (links.length < 2) add("error", n.id, `"${n.name}" precisa ligar pelo menos duas entidades.`);
      const weak = links.filter((l) => l.weak);
      if (weak.length && (links.length !== 2 || links.some((l) => !l.weak && l.card.max !== 1)))
        add("error", n.id, `"${n.name}": a dona de uma entidade fraca precisa ter cardinalidade máxima 1.`);
    }
    if (n.kind === "attribute") {
      if (n.identifier && isMultivalued(n)) add("error", n.id, `"${n.name}" não pode ser identificador e multivalorado.`);
      if (n.identifier && n.min === 0) add("error", n.id, `"${n.name}" não pode ser identificador e opcional.`);
    }
    if (n.kind === "specialization") {
      if (!n.parentId) add("error", n.id, "Especialização sem entidade genérica.");
      else if (!n.childIds.length) add("error", n.id, "Especialização sem entidade especializada.");
    }
    if (n.kind === "union" && (!n.resultId || n.sourceIds.length < 2)) add("error", n.id, "A união precisa da entidade união e de pelo menos duas origens.");
  }
  for (const e of duplicates(m.nodes.filter(isEntityLike), (x) => x.name)) add("warning", e.id, `O nome "${e.name}" está repetido.`);
  return out;
}

const hasIdentifier = (m: ConceptualModel, id: string) => attributesOf(m, id).some((a) => a.identifier);

export function validateLogical(m: LogicalModel, dialect?: Dialect): Issue[] {
  const out: Issue[] = [];
  const add = (level: Issue["level"], targetId: string, message: string) => out.push({ level, targetId, message });
  for (const t of duplicates(m.tables, (x) => x.name)) add("error", t.id, `Há mais de uma tabela "${t.name}".`);
  for (const t of m.tables) {
    if (!t.name.trim()) add("error", t.id, "Há uma tabela sem nome.");
    if (!t.fields.length) add("error", t.id, `"${t.name}" não tem campos.`);
    else if (!pkFields(t).length) add("warning", t.id, `"${t.name}" não tem chave primária.`);
    for (const f of duplicates(t.fields, (x) => x.name)) add("error", t.id, `"${t.name}" tem o campo "${f.name}" repetido.`);
    for (const f of t.fields) {
      if (!f.name.trim()) add("error", t.id, `"${t.name}" tem um campo sem nome.`);
      if (!f.type.trim()) add("warning", t.id, `"${t.name}.${f.name}" está sem tipo.`);
      else if (f.type.split("(").length !== f.type.split(")").length) add("error", t.id, `"${t.name}.${f.name}": o tipo "${f.type}" tem parênteses sem par.`);
      const keyed = f.pk || f.unique || isFkField(m, f.id);
      if (keyed && /^(TEXT|CLOB|BLOB|JSON)$/i.test(f.type.trim()) && (!dialect || dialect === "mysql" || dialect === "oracle" || dialect === "sqlserver"))
        add("warning", t.id, `"${t.name}.${f.name}": ${f.type} não pode ser chave ou único em MySQL, Oracle e SQL Server.`);
    }
    const autos = t.fields.filter((f) => f.autoIncrement);
    if (autos.length > 1) add("error", t.id, `"${t.name}" tem mais de um campo com autoincremento.`);
    if (dialect === "mysql" && autos.some((f) => !f.unique && pkFields(t)[0]?.id !== f.id)) add("error", t.id, `"${t.name}": no MySQL o autoincremento precisa ser a primeira parte de uma chave.`);
  }
  for (const fk of m.foreignKeys) {
    const child = tableById(m, fk.tableId);
    const ref = tableById(m, fk.refTableId);
    if (!child || !ref) continue;
    const label = `FK de "${child.name}" para "${ref.name}"`;
    if (!fk.fieldIds.length || fk.fieldIds.length !== fk.refFieldIds.length) { add("error", fk.id, `${label}: quantidade de campos diferente.`); continue; }
    const same = (ids: string[]) => ids.length === fk.refFieldIds.length && ids.every((i) => fk.refFieldIds.includes(i));
    const isKey = same(pkFields(ref).map((f) => f.id)) || ref.uniques.some((u) => same(u.fieldIds)) ||
      (fk.refFieldIds.length === 1 && !!ref.fields.find((f) => f.id === fk.refFieldIds[0])?.unique);
    if (!isKey) add("error", fk.id, `${label}: os campos referenciados não formam a chave primária nem são únicos.`);
    fk.fieldIds.forEach((id, i) => {
      const a = child.fields.find((f) => f.id === id);
      const b = ref.fields.find((f) => f.id === fk.refFieldIds[i]);
      if (a && b && a.type.replace(/\s/g, "").toUpperCase() !== b.type.replace(/\s/g, "").toUpperCase())
        add("error", fk.id, `${label}: "${a.name}" (${a.type}) e "${b.name}" (${b.type}) têm tipos diferentes.`);
      if (a?.notNull && (fk.onDelete === "SET NULL" || fk.onUpdate === "SET NULL")) add("error", fk.id, `${label}: SET NULL exige que "${a.name}" aceite nulo.`);
    });
  }
  return out;
}

