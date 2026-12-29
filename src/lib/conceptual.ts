import { newId, uniqueName } from "./ids";
import type {
  Associative, Attribute, Cardinality, ConceptualModel, ConceptualNode, Entity, Link,
  Note, Relationship, Specialization, Union,
} from "./types";

export const emptyConceptual = (): ConceptualModel => ({ nodes: [], links: [] });

export const CARDINALITIES: Cardinality[] = [
  { min: 0, max: 1 }, { min: 1, max: 1 }, { min: 0, max: null }, { min: 1, max: null },
];
export const cardText = (c: { min: number; max: number | null }) => `(${c.min},${c.max ?? "n"})`;
export const parseCard = (s: string): Cardinality =>
  CARDINALITIES.find((c) => cardText(c) === s) ?? { min: 0, max: null };

export const nodeById = (m: ConceptualModel, id: string | null | undefined) =>
  id ? m.nodes.find((n) => n.id === id) : undefined;

export const isEntityLike = (n: ConceptualNode | undefined): n is Entity | Associative =>
  n?.kind === "entity" || n?.kind === "associative";
export const isRelationLike = (n: ConceptualNode | undefined): n is Relationship | Associative =>
  n?.kind === "relationship" || n?.kind === "associative";
export const canOwnAttributes = (
  n: ConceptualNode | undefined,
): n is Entity | Associative | Relationship | Attribute =>
  isEntityLike(n) || n?.kind === "relationship" || n?.kind === "attribute";

export const attributesOf = (m: ConceptualModel, ownerId: string): Attribute[] =>
  m.nodes.filter((n): n is Attribute => n.kind === "attribute" && n.ownerId === ownerId);
export const isMultivalued = (a: Attribute) => a.max === null || a.max > 1;

const names = (m: ConceptualModel) => m.nodes.map((n) => ("name" in n ? n.name : ""));

/* ---------- criação: x,y = ponto clicado (centro da forma) ---------- */

export function makeEntity(m: ConceptualModel, x: number, y: number, name = "Entidade"): Entity {
  return { kind: "entity", id: newId("e"), name: uniqueName(name, names(m)), notes: "", x: x - 60, y: y - 29, w: 120, h: 58 };
}
export function makeRelationship(m: ConceptualModel, x: number, y: number, name = "Relacao"): Relationship {
  return { kind: "relationship", id: newId("r"), name: uniqueName(name, names(m)), notes: "", x: x - 75, y: y - 25, w: 150, h: 50 };
}
export function makeAssociative(m: ConceptualModel, x: number, y: number): Associative {
  return {
    kind: "associative", id: newId("a"), name: uniqueName("E_Assoc", names(m)), relName: "Relacao",
    notes: "", x: x - 79, y: y - 34, w: 158, h: 68,
  };
}
export function makeSpecialization(x: number, y: number): Specialization {
  return { kind: "specialization", id: newId("s"), x: x - 20, y: y - 16, w: 40, h: 32, parentId: null, childIds: [], total: false, exclusive: true };
}
export function makeUnion(x: number, y: number): Union {
  return { kind: "union", id: newId("u"), x: x - 18, y: y - 18, w: 36, h: 36, resultId: null, sourceIds: [], total: false };
}
export function makeNote(x: number, y: number, text = "Observação"): Note {
  return { kind: "note", id: newId("n"), x: x - 80, y: y - 25, w: 160, h: 50, text };
}
export function makeLink(relId: string, entityId: string, card?: Cardinality): Link {
  return { id: newId("l"), relId, entityId, card: card ?? { min: 0, max: null }, role: "", weak: false };
}

/** Acrescenta um atributo ao dono e reorganiza a pilha de atributos dele. */
export function addAttribute(m: ConceptualModel, ownerId: string, init: Partial<Attribute> = {}): [ConceptualModel, Attribute] {
  const siblings = attributesOf(m, ownerId);
  const attr: Attribute = {
    kind: "attribute", id: newId("t"), ownerId, x: 0, y: 0, identifier: false, min: 1, max: 1, type: "", notes: "",
    ...init,
    name: uniqueName(init.name ?? "Atributo", siblings.map((s) => s.name)),
  };
  const next = organizeAttributes({ ...m, nodes: [...m.nodes, attr] }, rootOwner(m, ownerId));
  return [next, nodeById(next, attr.id) as Attribute];
}

/** Sobe pelos atributos compostos até a entidade/relacionamento dono. */
export function rootOwner(m: ConceptualModel, id: string): string {
  let node = nodeById(m, id);
  const seen = new Set<string>();
  while (node?.kind === "attribute" && !seen.has(node.id)) {
    seen.add(node.id);
    node = nodeById(m, node.ownerId);
  }
  return node?.id ?? id;
}

export function descendants(m: ConceptualModel, id: string): string[] {
  const out: string[] = [];
  const walk = (owner: string) => {
    for (const a of attributesOf(m, owner)) {
      if (out.includes(a.id)) continue;
      out.push(a.id);
      walk(a.id);
    }
  };
  walk(id);
  return out;
}

const ROW = 19;

export const attributeLabel = (a: Attribute) =>
  a.name + (a.min === 1 && a.max === 1 ? "" : ` ${cardText(a)}`);
/** Largura aproximada do texto na fonte de 12px do diagrama. */
export const textWidth = (s: string, px = 7.2) => s.length * px;

/**
 * Dispõe os atributos em "escada" abaixo do dono, como no brModelo: a linha mais à
 * esquerda desce mais, então nenhuma cruza outra. Compostos abrem à direita.
 */
export function organizeAttributes(m: ConceptualModel, ownerId: string): ConceptualModel {
  const owner = nodeById(m, ownerId);
  if (!owner || owner.kind === "attribute" || !canOwnAttributes(owner)) return m;
  const pos = new Map<string, { x: number; y: number }>();

  const rowsOf = (a: Attribute): number =>
    Math.max(1, attributesOf(m, a.id).reduce((sum, c) => sum + rowsOf(c), 0));

  const place = (a: Attribute, x: number, row: number, top: number) => {
    const rows = rowsOf(a);
    pos.set(a.id, { x, y: top + (row + (rows - 1) / 2) * ROW });
    const kids = attributesOf(m, a.id);
    const kidX = x + textWidth(attributeLabel(a)) + 52;
    let r = row;
    for (const k of kids) {
      place(k, kidX, r, top);
      r += rowsOf(k);
    }
  };

  const attrs = attributesOf(m, ownerId);
  // À esquerda sobra um corredor, por onde uma ligação ainda chega à borda de baixo.
  const indent = owner.kind === "relationship" ? 12 : 28;
  const step = Math.min(15, (owner.w - 12 - indent) / Math.max(1, attrs.length));
  // No losango a borda inferior é só um vértice; a escada parte do centro.
  const left = owner.kind === "relationship" ? owner.x + owner.w / 2 - 8 : owner.x + indent;
  const top = owner.y + owner.h + 22;
  let row = 0;
  attrs.forEach((a, i) => {
    place(a, left + step * (attrs.length - 1 - i) + 16, row, top);
    row += rowsOf(a);
  });
  return { ...m, nodes: m.nodes.map((n) => (pos.has(n.id) ? { ...n, ...pos.get(n.id)! } as ConceptualNode : n)) };
}

export const updateNode = (m: ConceptualModel, id: string, patch: object): ConceptualModel => ({
  ...m,
  nodes: m.nodes.map((n) => (n.id === id ? ({ ...n, ...patch } as ConceptualNode) : n)),
});
export const updateLink = (m: ConceptualModel, id: string, patch: Partial<Link>): ConceptualModel => ({
  ...m,
  links: m.links.map((l) => (l.id === id ? { ...l, ...patch } : l)),
});

/** Remove nós/ligações e tudo o que dependia deles. */
export function removeConceptual(m: ConceptualModel, ids: string[]): ConceptualModel {
  const gone = new Set(ids);
  for (const id of ids) for (const d of descendants(m, id)) gone.add(d);
  return {
    links: m.links.filter((l) => !gone.has(l.id) && !gone.has(l.relId) && !gone.has(l.entityId)),
    nodes: m.nodes
      .filter((n) => !gone.has(n.id))
      .map((n) => {
        if (n.kind === "specialization")
          return {
            ...n,
            parentId: n.parentId && gone.has(n.parentId) ? null : n.parentId,
            childIds: n.childIds.filter((c) => !gone.has(c)),
          };
        if (n.kind === "union")
          return {
            ...n,
            resultId: n.resultId && gone.has(n.resultId) ? null : n.resultId,
            sourceIds: n.sourceIds.filter((c) => !gone.has(c)),
          };
        return n;
      }),
  };
}

/** Move os itens e, junto com cada dono, os seus atributos. */
export function moveConceptual(m: ConceptualModel, ids: string[], dx: number, dy: number): ConceptualModel {
  const moving = new Set(ids);
  for (const id of ids) for (const d of descendants(m, id)) moving.add(d);
  return { ...m, nodes: m.nodes.map((n) => (moving.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) };
}

const center = (n: { x: number; y: number; w: number; h: number }) => ({ x: n.x + n.w / 2, y: n.y + n.h / 2 });

export type ConnectResult = { model: ConceptualModel; select: string } | { error: string };

/** Liga dois itens escolhendo o tipo de ligação pelo que eles são. */
export function connect(m: ConceptualModel, aId: string, bId: string): ConnectResult {
  const a = nodeById(m, aId);
  const b = nodeById(m, bId);
  if (!a || !b) return { error: "Selecione dois objetos do diagrama." };

  if (a.kind === "attribute" || b.kind === "attribute") {
    const [attr, owner] = a.kind === "attribute" ? [a, b] : [b as Attribute, a];
    if (attr.id === owner.id || !canOwnAttributes(owner) || descendants(m, attr.id).includes(owner.id))
      return { error: "Um atributo só pode ser ligado a entidade, relacionamento ou outro atributo." };
    return { model: updateNode(m, attr.id, { ownerId: owner.id }), select: attr.id };
  }

  for (const [group, other] of [[a, b], [b, a]] as const) {
    if (group.kind !== "specialization" && group.kind !== "union") continue;
    if (!isEntityLike(other)) return { error: "Especialização e união só se ligam a entidades." };
    const main = group.kind === "specialization" ? group.parentId : group.resultId;
    const rest = group.kind === "specialization" ? group.childIds : group.sourceIds;
    if (main === other.id || rest.includes(other.id)) return { error: "Esses objetos já estão ligados." };
    const patch =
      group.kind === "specialization"
        ? main ? { childIds: [...rest, other.id] } : { parentId: other.id }
        : main ? { sourceIds: [...rest, other.id] } : { resultId: other.id };
    return { model: updateNode(m, group.id, patch), select: group.id };
  }

  if (a.kind === "entity" && b.kind === "entity") {
    if (a.id === b.id) return selfRelationship(m, a.id);
    const ca = center(a);
    const cb = center(b);
    const rel = makeRelationship(m, (ca.x + cb.x) / 2, (ca.y + cb.y) / 2);
    return {
      model: { nodes: [...m.nodes, rel], links: [...m.links, makeLink(rel.id, a.id, { min: 1, max: 1 }), makeLink(rel.id, b.id)] },
      select: rel.id,
    };
  }
  if (a.id === b.id) return { error: "Não é possível ligar um objeto a ele mesmo." };

  let link: Link | null = null;
  if (a.kind === "relationship" && isEntityLike(b)) link = makeLink(a.id, b.id);
  else if (b.kind === "relationship" && isEntityLike(a)) link = makeLink(b.id, a.id);
  else if (a.kind === "associative" && isEntityLike(b)) link = makeLink(a.id, b.id);
  else if (b.kind === "associative" && a.kind === "entity") link = makeLink(b.id, a.id);
  if (!link) return { error: "Esses objetos não podem ser ligados diretamente." };
  return { model: { ...m, links: [...m.links, link] }, select: link.id };
}

export function selfRelationship(m: ConceptualModel, entityId: string): ConnectResult {
  const e = nodeById(m, entityId);
  if (!isEntityLike(e)) return { error: "O autorrelacionamento parte de uma entidade." };
  const rel = makeRelationship(m, e.x + e.w / 2, e.y - 85);
  return {
    model: { nodes: [...m.nodes, rel], links: [...m.links, makeLink(rel.id, e.id, { min: 0, max: 1 }), makeLink(rel.id, e.id)] },
    select: rel.id,
  };
}

/** Cria a especialização já ligada à entidade, com `children` novas entidades abaixo. */
export function specialize(m: ConceptualModel, entityId: string, children: number): ConnectResult {
  const e = nodeById(m, entityId);
  if (!isEntityLike(e)) return { error: "A especialização parte de uma entidade." };
  // Desvia dos atributos empilhados abaixo da entidade.
  const attrs = descendants(m, e.id).map((id) => nodeById(m, id) as Attribute);
  const bottom = Math.max(e.y + e.h, ...attrs.filter((a) => a.x < e.x + e.w + 20).map((a) => a.y));
  // Com atributos abaixo, desce rente à borda esquerda, onde nenhuma linha deles passa.
  const cx = bottom > e.y + e.h ? e.x + 5 : e.x + e.w / 2;
  const spec: Specialization = { ...makeSpecialization(cx, bottom + 55), parentId: e.id };
  let next: ConceptualModel = { ...m, nodes: [...m.nodes, spec] };
  for (let i = 0; i < children; i++) {
    const child = makeEntity(next, cx + (i - (children - 1) / 2) * 180, bottom + 155);
    spec.childIds.push(child.id);
    next = { ...next, nodes: [...next.nodes, child] };
  }
  return { model: next, select: spec.id };
}

export function unite(m: ConceptualModel, entityId: string, sources: number): ConnectResult {
  const e = nodeById(m, entityId);
  if (!isEntityLike(e)) return { error: "A união parte da entidade resultante." };
  const cx = e.x + e.w / 2;
  const union: Union = { ...makeUnion(cx, e.y - 55), resultId: e.id };
  let next: ConceptualModel = { ...m, nodes: [...m.nodes, union] };
  for (let i = 0; i < sources; i++) {
    const src = makeEntity(next, cx + (i - (sources - 1) / 2) * 180, e.y - 155);
    union.sourceIds.push(src.id);
    next = { ...next, nodes: [...next.nodes, src] };
  }
  return { model: next, select: union.id };
}

/** Relacionamento -> entidade associativa, mantendo ligações e atributos. */
export function toAssociative(m: ConceptualModel, relId: string): ConnectResult {
  const r = nodeById(m, relId);
  if (r?.kind !== "relationship") return { error: "Selecione um relacionamento para converter." };
  const { x, y } = center(r);
  const assoc: Associative = {
    kind: "associative", id: r.id, name: uniqueName(`${r.name}_assoc`, names(m)), relName: r.name, notes: r.notes,
    x: x - 79, y: y - 34, w: 158, h: 68,
  };
  return { model: { ...m, nodes: m.nodes.map((n) => (n.id === relId ? assoc : n)) }, select: relId };
}

export function toRelationship(m: ConceptualModel, assocId: string): ConnectResult {
  const a = nodeById(m, assocId);
  if (a?.kind !== "associative") return { error: "Selecione uma entidade associativa para converter." };
  const usedAsEntity =
    m.links.some((l) => l.entityId === assocId) ||
    m.nodes.some((n) =>
      (n.kind === "specialization" && (n.parentId === assocId || n.childIds.includes(assocId))) ||
      (n.kind === "union" && (n.resultId === assocId || n.sourceIds.includes(assocId))));
  if (usedAsEntity)
    return { error: "Remova antes as ligações em que ela participa como entidade." };
  const { x, y } = center(a);
  const rel: Relationship = { kind: "relationship", id: a.id, name: a.relName, notes: a.notes, x: x - 75, y: y - 25, w: 150, h: 50 };
  return { model: { ...m, nodes: m.nodes.map((n) => (n.id === assocId ? rel : n)) }, select: assocId };
}

/** Copia os itens com novos ids; ligações só vão junto quando as duas pontas são copiadas. */
/** Cola a cópia deslocada. `ownerId` recebe os atributos copiados sem o dono deles. */
export function pasteConceptual(m: ConceptualModel, clip: ConceptualModel, dx: number, dy: number, ownerId: string | null = null): [ConceptualModel, string[]] {
  const map = new Map(clip.nodes.map((n) => [n.id, newId(n.kind[0])]));
  const taken = names(m);
  const siblings = ownerId ? attributesOf(m, ownerId).map((a) => a.name) : [];
  const nodes = clip.nodes
    .filter((n) => n.kind !== "attribute" || map.has(n.ownerId) || ownerId)
    .map((n): ConceptualNode => {
      const c = { ...n, id: map.get(n.id)!, x: n.x + dx, y: n.y + dy } as ConceptualNode;
      if (c.kind === "attribute") {
        const inside = map.get(c.ownerId);
        c.ownerId = inside ?? ownerId!;
        if (!inside) {
          c.name = uniqueName(c.name, siblings);
          siblings.push(c.name);
        }
      }
      else if (c.kind === "specialization") {
        c.parentId = (c.parentId && map.get(c.parentId)) || null;
        c.childIds = c.childIds.flatMap((i) => map.get(i) ?? []);
      } else if (c.kind === "union") {
        c.resultId = (c.resultId && map.get(c.resultId)) || null;
        c.sourceIds = c.sourceIds.flatMap((i) => map.get(i) ?? []);
      } else if ("name" in c) {
        c.name = uniqueName(c.name, taken);
        taken.push(c.name);
      }
      return c;
    });
  const links = clip.links
    .filter((l) => map.has(l.relId) && map.has(l.entityId))
    .map((l) => ({ ...l, id: newId("l"), relId: map.get(l.relId)!, entityId: map.get(l.entityId)! }));
  const next = { nodes: [...m.nodes, ...nodes], links: [...m.links, ...links] };
  return [ownerId ? organizeAttributes(next, rootOwner(next, ownerId)) : next, nodes.map((n) => n.id)];
}

/** Subconjunto selecionado (com os atributos dos donos), para copiar. */
export function sliceConceptual(m: ConceptualModel, ids: string[]): ConceptualModel {
  const keep = new Set(ids);
  for (const id of ids) for (const d of descendants(m, id)) keep.add(d);
  return {
    nodes: m.nodes.filter((n) => keep.has(n.id)),
    links: m.links.filter((l) => keep.has(l.relId) && keep.has(l.entityId)),
  };
}
