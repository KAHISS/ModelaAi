import { emptyConceptual, parseCard } from "../conceptual";
import { newId } from "../ids";
import { emptyLogical, makeField, makeFk } from "../logical";
import type { ConceptualModel, ConceptualNode, ForeignKey, LogicalModel, RefAction, Table } from "../types";
import { flatten, JavaStreamReader, type JavaObject } from "./javaStream";

export type Brm3Result =
  | { type: "conceptual"; model: ConceptualModel; warnings: string[] }
  | { type: "logical"; model: LogicalModel; warnings: string[] };

const isObj = (v: unknown): v is JavaObject => typeof v === "object" && v !== null && "$class" in v;
const list = (v: unknown): JavaObject[] => (isObj(v) ? v.$extra.filter(isObj) : Array.isArray(v) ? v.filter(isObj) : []);
const is = (o: JavaObject | null | undefined, cls: string) => !!o?.$chain.some((c) => c.endsWith(`.${cls}`));
const str = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" ? v : 0);
const box = (o: JavaObject) => ({ x: num(o.left), y: num(o.top), w: num(o.width), h: num(o.height) });

/** Abre um .brM3 do brModelo 3.x (diagrama conceitual ou lógico). */
export function importBrm3(bytes: Uint8Array): Brm3Result {
  let root: unknown;
  try {
    root = flatten(new JavaStreamReader(bytes).read());
    const inner = isObj(root) ? root.diagrama : null;
    if (inner instanceof Uint8Array) root = flatten(new JavaStreamReader(inner).read());
  } catch (e) {
    if (e instanceof RangeError) throw new Error("O arquivo .brM3 está truncado ou corrompido.");
    throw e;
  }
  if (!isObj(root)) throw new Error("O arquivo não contém um diagrama do brModelo.");
  if (is(root, "DiagramaConceitual")) return conceptual(root);
  if (is(root, "DiagramaLogico")) return logical(root);
  throw new Error("Só é possível abrir diagramas conceituais ou lógicos do brModelo.");
}

/** Objetos nas duas pontas de uma linha. */
function ends(line: JavaObject): [JavaObject | null, JavaObject | null] {
  const pts = list(line.Pontos);
  const at = (p?: JavaObject) => (isObj(p?.em) ? p.em : null);
  return [at(pts[0]), at(pts.at(-1))];
}

function conceptual(d: JavaObject): Brm3Result {
  const items = list(d.ListaDeItens);
  const model = emptyConceptual();
  const warnings: string[] = [];
  const ids = new Map<JavaObject, string>();
  /** Losango interno -> entidade associativa que o contém. */
  const inner = new Map<JavaObject, JavaObject>();
  const add = (o: JavaObject, node: ConceptualNode) => { ids.set(o, node.id); model.nodes.push(node); };

  for (const o of items) if (is(o, "PreEntidadeAssociativa") && isObj(o.interno)) inner.set(o.interno, o);

  for (const o of items) {
    const common = { ...box(o), notes: str(o.observacao) };
    if (is(o, "PreEntidadeAssociativa")) {
      // Um pouco mais alta que no brModelo, para o nome não cobrir o losango.
      const grow = Math.max(0, 68 - common.h);
      Object.assign(common, { y: common.y - grow / 2, h: common.h + grow });
      add(o, { kind: "associative", id: newId("a"), name: str(o.Texto), relName: isObj(o.interno) ? str(o.interno.Texto) : "", ...common });
    }
    else if (is(o, "PreEntidade")) add(o, { kind: "entity", id: newId("e"), name: str(o.Texto), ...common });
    else if (is(o, "PreRelacionamento")) { if (!inner.has(o)) add(o, { kind: "relationship", id: newId("r"), name: str(o.Texto), ...common }); }
    else if (is(o, "PreTexto")) add(o, { kind: "note", id: newId("n"), text: str(o.Texto), ...box(o) });
    if (str(o.atributosOcultos).trim()) warnings.push(`"${str(o.Texto)}" tem atributos ocultos no brModelo, que não foram importados.`);
  }

  const lines = items.filter((o) => is(o, "PreLigacao"));
  const other = (line: JavaObject, self: JavaObject) => { const [a, b] = ends(line); return a === self ? b : a; };

  // Atributos: percorre a partir dos donos, porque a linha não diz quem é o componente.
  const attrs = new Set(items.filter((o) => is(o, "PreAtributo")));
  let frontier: [JavaObject, string][] = [
    ...[...ids].filter(([o]) => is(o, "PreEntidade") || is(o, "PreRelacionamento")),
    ...[...inner].map(([rel, assoc]): [JavaObject, string] => [rel, ids.get(assoc)!]),
  ];
  while (frontier.length) {
    const next: typeof frontier = [];
    for (const [owner, ownerId] of frontier)
      for (const line of lines) {
        if (!ends(line).includes(owner)) continue;
        const a = other(line, owner);
        if (!a || !attrs.has(a)) continue;
        attrs.delete(a);
        const b = box(a);
        const max = num(a.cardMaxima);
        const multi = a.multivalorado === true;
        // À esquerda do dono, o brModelo põe a bolinha na ponta direita do texto.
        const o = box(owner);
        const onLeft = b.x + b.w <= o.x && (is(owner, "PreAtributo") || (b.y + b.h / 2 >= o.y && b.y + b.h / 2 <= o.y + o.h));
        add(a, {
          kind: "attribute", id: newId("t"), ownerId, name: str(a.Texto), x: onLeft ? b.x + b.w - 7 : b.x + 7, y: b.y + b.h / 2,
          identifier: a.identificador === true, min: a.opcional === true || (multi && num(a.cardMinima) === 0) ? 0 : 1,
          max: multi ? (max > 1 ? max : null) : 1, type: str(a.tipoAtributo), notes: str(a.observacao),
        });
        next.push([a, ids.get(a)!]);
      }
    frontier = next;
  }
  if (attrs.size) warnings.push(`${attrs.size} atributo(s) sem dono não foram importados.`);

  for (const line of lines) {
    const pair = ends(line);
    const rel = pair.find((o) => is(o, "PreRelacionamento"));
    const ent = pair.find((o) => is(o, "PreEntidade"));
    if (!rel || !ent) continue;
    const relId = ids.get(inner.get(rel) ?? rel);
    const entityId = ids.get(ent);
    if (!relId || !entityId) continue;
    const card = isObj(line.Card) ? line.Card : null;
    const code = str(card?.Card); // C01, C11, C0N, C1N
    model.links.push({
      id: newId("l"), relId, entityId, role: str(card?.papel),
      card: parseCard(`(${code[1]},${code[2]?.toLowerCase()})`),
      weak: num(line.largura) > 1, // "entidade fraca" é gravada como linha dupla
    });
  }

  for (const o of items) {
    if (!is(o, "PreEspecializacao")) continue;
    const slots = Array.isArray(o.ocupados) ? o.ocupados : [];
    // O primeiro ponto ocupado é o vértice principal do triângulo.
    const main = isObj(slots[0]) && isObj(slots[0].linhaDona) ? other(slots[0].linhaDona, o) : null;
    const rest = lines.filter((l) => ends(l).includes(o)).map((l) => other(l, o)).filter((x): x is JavaObject => !!x && x !== main);
    const mainId = (main && ids.get(main)) ?? null;
    const restIds = [...new Set(rest.flatMap((x) => ids.get(x) ?? []))];
    if (is(o, "PreUniao")) add(o, { kind: "union", id: newId("u"), ...box(o), resultId: mainId, sourceIds: restIds, total: o.parcial !== true });
    else add(o, { kind: "specialization", id: newId("s"), ...box(o), parentId: mainId, childIds: restIds, total: o.parcial !== true, exclusive: restIds.length > 1 });
  }
  return { type: "conceptual", model, warnings };
}

const action = (v: unknown): RefAction => {
  const s = str(v).trim().toUpperCase();
  return (["NO ACTION", "RESTRICT", "CASCADE", "SET NULL", "SET DEFAULT"] as const).find((a) => a === s) ?? "";
};

function logical(d: JavaObject): Brm3Result {
  const model = emptyLogical();
  const items = list(d.ListaDeItens);
  const tables = new Map<JavaObject, Table>();
  const fields = new Map<JavaObject, string>();

  for (const o of items) {
    if (is(o, "PreTexto")) model.notes.push({ kind: "note", id: newId("n"), text: str(o.Texto), ...box(o) });
    if (!is(o, "Tabela")) continue;
    const t: Table = { kind: "table", id: newId("tb"), name: str(o.Texto), x: num(o.left), y: num(o.top), fields: [], uniques: [], notes: str(o.observacao) };
    for (const c of list(o.Campos)) {
      if (c.separador === true) continue;
      const extra = str(c.complemento);
      const def = /\bDEFAULT\s+('[^']*'|\S+)/i.exec(extra)?.[1] ?? "";
      const f = makeField({
        name: str(c.texto), type: str(c.tipo).trim().toUpperCase() || "VARCHAR(255)", pk: c.key === true,
        notNull: c.key === true || /\bNOT\s+NULL\b/i.test(extra), unique: c.Unique === true && c.key !== true,
        autoIncrement: /\b(AUTO_INCREMENT|IDENTITY)\b/i.test(extra), default: def,
        notes: [str(c.observacao), str(c.dicionario)].filter(Boolean).join("\n"),
      });
      fields.set(c, f.id);
      t.fields.push(f);
    }
    tables.set(o, t);
    model.tables.push(t);
  }

  const warnings: string[] = [];
  const fieldIds = (v: unknown) => list(v).flatMap((c) => fields.get(c) ?? []);
  for (const [o, t] of tables) {
    // Campos com unicidade própria, mesmo que também participem de uma composta.
    const alone = new Set(list(o.Constraints).filter((c) => c.tipo === "tpUNIQUE").map((c) => fieldIds(c.camposDeOrigem)).filter((ids) => ids.length === 1).flat());
    for (const c of list(o.Constraints)) {
      const name = c.nomeada === true ? str(c.nome) : "";
      const from = fieldIds(c.camposDeOrigem);
      const to = fieldIds(c.camposDeDestino);
      if (c.tipo === "tpUNIQUE") {
        const own = [...new Set([...from, ...to])].filter((id) => t.fields.some((f) => f.id === id));
        if (own.length < 2) continue; // unicidade de um campo só já está no próprio campo
        t.uniques.push({ id: newId("uq"), name, fieldIds: own });
        for (const f of t.fields) if (own.includes(f.id) && !alone.has(f.id)) f.unique = false;
      } else if (c.tipo === "tpFK") {
        const originTable = isObj(c.constraintOrigem) ? c.constraintOrigem.tabela : list(c.camposDeOrigem)[0]?.tabela;
        const ref = isObj(originTable) ? tables.get(originTable) : undefined;
        if (!ref || !to.length || from.length !== to.length) {
          warnings.push(`Uma chave estrangeira incompleta de "${t.name}" não foi importada.`);
          continue;
        }
        const fk: ForeignKey = makeFk({
          name, tableId: t.id, fieldIds: to, refTableId: ref.id, refFieldIds: from,
          onDelete: action(c.ddlOnDelete), onUpdate: action(c.ddlOnUpdate),
        });
        model.foreignKeys.push(fk);
      }
    }
  }
  return { type: "logical", model, warnings };
}
