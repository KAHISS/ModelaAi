import { attributeLabel, attributesOf, nodeById } from "../conceptual";
import { attributePath, fkRoutes, innerDiamond, labelOnLeft, type Point, type Rect } from "../geometry";
import { fkCardinality, tableBox } from "../logical";
import { conceptualRoutes } from "../router";
import type { Attribute, ConceptualModel, ConceptualNode, LogicalModel, Note, Specialization, Table, Union } from "../types";
import { JavaArray, JavaEnum, JavaObj, JavaStreamReader, JavaStreamWriter } from "./javaStream";
import { CONCEPTUAL, LOGICAL } from "./templates";

/*
 * Grava um .brM3 que o brModelo 3.x abre. Cada forma é uma cópia do mesmo tipo de objeto gravado pelo
 * próprio brModelo (templates.ts), com nome, posição e ligações trocados. O traçado das linhas é o
 * daqui até alguém mover a forma; depois o brModelo refaz o dele.
 */

/** Lados de uma forma no brModelo. */
const LEFT = 0, TOP = 1, RIGHT = 2, BOTTOM = 3;
interface Anchor { shape: JavaObj; x: number; y: number; side: number }

const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), Math.max(a, b));
const half = (v: number) => Math.trunc(v / 2);
const round = (r: Rect): Rect => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Largura aproximada em Arial 12 negrito; o brModelo ajusta ao desenhar. */
const textWidth = (s: string) => [...s].reduce((n, c) => n + (/[iljtfr.,:;()' ]/.test(c) ? 4.3 : /[mwMW]/.test(c) ? 11 : /[A-Z]/.test(c) ? 8.5 : 7), 0);

/* ---------- objetos Java ---------- */

const items = (list: JavaObj) => list.parts[0].extra.filter((x): x is JavaObj => x instanceof JavaObj);
function fill(list: JavaObj, values: unknown[]) {
  const capacity = new Uint8Array(4);
  new DataView(capacity.buffer).setInt32(0, values.length);
  list.parts[0].values.size = values.length;
  list.parts[0].extra = [capacity, ...values];
}

/** Cores, fontes e cursores não mudam depois de criados: as cópias usam os mesmos. */
const SHARED = new Set(["java.awt.Color", "java.awt.Font", "java.awt.Cursor"]);

/** Cópia profunda. O que está em `keep` não é copiado. */
function clone(root: JavaObj, keep: Set<unknown>): JavaObj {
  const done = new Map<unknown, unknown>();
  const copy = (v: unknown): unknown => {
    if (done.has(v)) return done.get(v);
    if (keep.has(v)) return v;
    if (v instanceof JavaArray && !(v.items instanceof Uint8Array)) {
      const list: unknown[] = [];
      const out = new JavaArray(v.desc, list);
      done.set(v, out);
      for (const x of v.items) list.push(copy(x));
      return out;
    }
    if (!(v instanceof JavaObj) || SHARED.has(v.desc.name)) return v;
    const out = new JavaObj(v.desc);
    done.set(v, out);
    for (const p of v.parts)
      out.parts.push({ desc: p.desc, values: Object.fromEntries(Object.entries(p.values).map(([k, x]) => [k, copy(x)])), extra: p.extra.map(copy) });
    return out;
  };
  return copy(root) as JavaObj;
}

function setEnum(o: JavaObj, field: string, name: string) {
  o.set({ [field]: new JavaEnum((o.get(field) as JavaEnum).desc, name) });
}

function place(o: JavaObj, { x, y, w, h }: Rect) {
  o.set({ left: x, top: y, width: w, height: h });
  o.obj("clientRectangle").set({ x, y, width: w, height: h });
  o.obj("size").set({ width: w, height: h });
}
const boxOf = (o: JavaObj): Rect => ({ x: o.get("left") as number, y: o.get("top") as number, w: o.get("width") as number, h: o.get("height") as number });

/* ---------- diagrama ---------- */

/** `tooDeep`: o diagrama é tão encadeado que o brModelo pode não conseguir abrir. */
export interface Brm3File { bytes: Uint8Array<ArrayBuffer>; tooDeep: boolean }
/** Maior sequência de formas ligadas que o brModelo abriu nos testes, com folga. */
const SAFE_DEPTH = 70;

/** Diagrama vazio e os objetos de cada tipo que servem de molde. */
class Builder {
  private guard: JavaObj;
  private diagram: JavaObj;
  private molds = new Map<string, JavaObj>();
  private point: JavaObj;
  private info: JavaObj;
  private lines: JavaObj[] = [];
  private shapes: JavaObj[] = [];
  private notes: JavaObj[] = [];
  private lastId = 1; // o InfoDiagrama é o 1

  private constructor(guard: JavaObj) {
    this.guard = guard;
    this.diagram = new JavaStreamReader((guard.get("diagrama") as JavaArray).items as Uint8Array).read() as JavaObj;
    this.info = this.diagram.obj("infoDiagrama");
    for (const o of items(this.diagram.obj("ListaDeItens"))) this.molds.set(o.desc.name.split(".").pop()!, o);

    // Solta os moldes uns dos outros, para cada um ser copiado sozinho.
    const line = (this.molds.get("Ligacao") ?? this.molds.get("LogicoLinha"))!;
    this.point = items(line.obj("Pontos"))[0].set({ em: null, linhaDona: null, criador: null });
    for (const card of ["Card", "CardA", "CardB"])
      if (line.parts.some((p) => card in p.values)) {
        line.obj(card).set({ Fixo: null, ligadoA: null });
        line.set({ [card]: null });
      }
    fill(line.obj("Pontos"), []);
    fill(line.obj("subItens"), []);
    for (const o of [this.point, ...this.molds.values()]) o.set({ listeners: null });
    const table = this.molds.get("Tabela");
    if (table) {
      // A última tabela do molde está vazia; o campo e a chave vêm da primeira.
      const first = items(this.diagram.obj("ListaDeItens")).find((o) => o.desc === table.desc)!;
      this.molds.set("Campo", items(first.obj("Campos"))[0].set({ tabela: null }));
      const constraint = items(first.obj("Constraints"))[0].set({ tabela: null });
      fill(constraint.obj("camposDeOrigem"), []);
      fill(constraint.obj("camposDeDestino"), []);
      this.molds.set("Constraint", constraint);
    }
  }

  static async open(template: string) {
    const packed = Uint8Array.from(atob(template), (c) => c.charCodeAt(0));
    const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Builder(new JavaStreamReader(new Uint8Array(await new Response(stream).arrayBuffer())).read() as JavaObj);
  }

  /** Cópia de um molde, ainda fora do diagrama. */
  copy(type: string): JavaObj { return clone(this.molds.get(type)!, new Set([this.diagram])); }
  list(values: unknown[]) {
    const list = clone(this.diagram.obj("itensSelecionados"), new Set());
    fill(list, values);
    return list;
  }

  numbered(o: JavaObj) { return o.set({ ID: ++this.lastId }); }

  shape(type: string, box: Rect, text: string, notes = ""): JavaObj {
    const o = this.numbered(this.copy(type)).set({ Texto: text, observacao: notes, needRecalPts: true });
    place(o, box);
    (type === "Texto" ? this.notes : this.shapes).push(o);
    return o;
  }

  note(n: Note) {
    this.shape("Texto", round(n), n.text).set({ titulo: "" });
  }

  /** `inner` são as dobras entre as duas pontas; `smart`: o brModelo refaz o traçado quando a forma se move. */
  line(a: Anchor, b: Anchor, inner: Point[], smart: boolean): JavaObj {
    const line = this.numbered(this.copy(this.molds.has("Ligacao") ? "Ligacao" : "LogicoLinha")).set({ inteligente: smart });
    const point = (p: Point, end?: Anchor) => {
      const pt = clone(this.point, new Set([this.diagram])).set({ em: end?.shape ?? null, linhaDona: line, criador: line, lado: end?.side ?? 0, IsTopOrBotton: !!end });
      place(pt, { x: Math.round(p.x) - 3, y: Math.round(p.y) - 3, w: 6, h: 6 });
      if (end) this.listen(end.shape, pt);
      return pt;
    };
    const points = [point(a, a), ...inner.map((p) => point(p)), point(b, b)];
    fill(line.obj("Pontos"), points);
    fill(line.obj("subItens"), points);
    const at = points.map(boxOf);
    const [x, y] = [Math.min(...at.map((p) => p.x)), Math.min(...at.map((p) => p.y))];
    place(line, { x, y, w: Math.max(...at.map((p) => p.x)) + 6 - x, h: Math.max(...at.map((p) => p.y)) + 6 - y });
    this.lines.push(line);
    return line;
  }

  /** Cada um avisa o outro quando se move ou é apagado. */
  listen(a: JavaObj, b: JavaObj) {
    for (const [from, to] of [[a, b], [b, a]]) {
      const now = from.get("listeners") as JavaObj | null;
      from.set({ listeners: this.list([...(now ? items(now) : []), to]) });
    }
  }

  /** Cardinalidade `field` da linha, junto da ponta `at` (0 ou -1). */
  card(line: JavaObj, field: string, type: string, at: 0 | -1, c: { min: number; max: number | null }, role = "") {
    const fixed = items(line.obj("Pontos")).at(at)!;
    const card = this.numbered(this.copy(type)).set({ Fixo: fixed, ligadoA: line, papel: role });
    setEnum(card, "Card", `C${c.min}${c.max ?? "N"}`);
    const p = boxOf(fixed);
    const [w, h] = [Math.round(textWidth(`(${c.min},${c.max ?? "n"}) ${role}`)) + 11, 15];
    const side = fixed.get("lado");
    const vertical = side === TOP || side === BOTTOM;
    place(card, {
      x: side === RIGHT ? p.x + 10 : p.x - w - (vertical ? -2 : 4),
      y: side === BOTTOM ? p.y + 10 : p.y - h - (vertical ? 4 : -2), w, h,
    });
    line.set({ [field]: card });
    this.lines.push(card);
  }

  /**
   * O Java lê o arquivo de objeto em objeto, seguindo as ligações: numa sequência longa demais a pilha dele
   * estoura e o brModelo não abre o arquivo. Escolhe por qual forma começar e em que ordem seguir para a
   * maior sequência ficar curta. Devolve o tamanho dela, em formas.
   */
  private shorten(): number {
    const holder = new Map<JavaObj, JavaObj>();
    for (const s of this.shapes) if (s.parts.some((p) => "interno" in p.values)) holder.set(s.obj("interno"), s);
    const nodes = [...this.shapes, ...holder.keys()];
    const index = new Map(nodes.map((n, i) => [n, i]));
    const other = (from: JavaObj, listener: JavaObj): JavaObj => {
      if (index.has(listener)) return listener;
      const ends = items((listener.get("linhaDona") as JavaObj).obj("Pontos"));
      const [a, b] = [ends[0].obj("em"), ends.at(-1)!.obj("em")];
      return a === from ? b : a;
    };
    const listeners = nodes.map((n) => { const l = n.get("listeners") as JavaObj | null; return l ? items(l) : []; });
    const links = nodes.map((n, i) => listeners[i].map((l) => index.get(other(n, l))!));
    const inside = nodes.map((n) => index.get(holder.has(n) ? holder.get(n)! : (nodes.find((x) => holder.get(x) === n) ?? n))!);

    /** Maior sequência começando em `root`, seguindo as ligações na ordem `order`. */
    const depth = (root: number, order: number[][], limit: number) => {
      const seen = new Uint8Array(nodes.length);
      let max = 0;
      const first = [root, ...nodes.keys()];
      for (const start of first) {
        if (seen[start]) continue;
        seen[start] = 1;
        const stack: [number, number][] = [[start, 0]];
        while (stack.length) {
          const top = stack.at(-1)!;
          const [n, k] = top;
          if (k > order[n].length) { stack.pop(); continue; }
          top[1]++;
          const next = k < order[n].length ? links[n][order[n][k]] : inside[n];
          if (seen[next]) continue;
          seen[next] = 1;
          stack.push([next, 0]);
          if (stack.length > max && (max = stack.length) >= limit) return limit;
        }
      }
      return max;
    };

    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const plain = links.map((l) => [...l.keys()]);
    let best = { root: 0, order: plain, depth: nodes.length ? depth(0, plain, Infinity) : 0 };
    const attempt = (root: number, order: number[][]) => {
      const d = depth(root, order, best.depth);
      if (d < best.depth) best = { root, order, depth: d };
    };
    // Diagramas comuns já ficam muito abaixo do limite: não vale a pena procurar.
    if (best.depth > SAFE_DEPTH / 2) {
      for (const root of nodes.keys()) attempt(root, plain);
      const until = Date.now() + 400;
      for (let i = 0; i < 3000 && Date.now() < until; i++) {
        const order = plain.map((o) => o.map((k) => [random(), k]).sort((a, b) => a[0] - b[0]).map((x) => x[1]));
        attempt(i % 2 ? best.root : Math.floor(random() * nodes.length), order);
      }
    }
    if (best.depth < Infinity && nodes.length) {
      nodes.forEach((n, i) => { if (listeners[i].length) fill(n.obj("listeners"), best.order[i].map((k) => listeners[i][k])); });
      const root = holder.get(nodes[best.root]) ?? nodes[best.root];
      this.shapes = [root, ...this.shapes.filter((s) => s !== root)];
    }
    return best.depth;
  }

  finish(): Brm3File {
    const depth = this.shorten();
    // O primeiro da lista é desenhado por cima.
    const all = [this.info, ...this.shapes, ...this.lines, ...this.notes];
    fill(this.diagram.obj("ListaDeItens"), all);
    fill(this.diagram.obj("subItens"), all);
    // A área do brModelo tem 4096 px; um diagrama maior precisa de mais.
    const boxes = [...this.shapes, ...this.notes].map(boxOf);
    this.diagram.set({
      TotalID: this.lastId,
      width: Math.max(4096, ...boxes.map((b) => b.x + b.w + 100)),
      heigth: Math.max(4096, ...boxes.map((b) => b.y + b.h + 100)),
    });
    (this.guard.get("diagrama") as JavaArray).items = JavaStreamWriter.encode(this.diagram);
    return { bytes: JavaStreamWriter.encode(this.guard), tooDeep: depth > SAFE_DEPTH };
  }
}

/** O brModelo não tem coordenadas negativas: quanto deslocar para tudo caber. */
function offset(points: Point[]) {
  const shift = (v: number) => (v < 10 ? 50 - Math.floor(v) : 0);
  return { dx: shift(Math.min(50, ...points.map((p) => p.x))), dy: shift(Math.min(50, ...points.map((p) => p.y))) };
}

/** Pontos das linhas, com espaço para a cardinalidade. */
const withLabels = (routes: { points: Point[] }[]) => routes.flatMap((r) => r.points.map((p) => ({ x: p.x - 45, y: p.y - 20 })));

/* ---------- pontas e dobras ---------- */

/** Ponto da borda de um retângulo mais próximo de `p`, longe das quinas. */
function onBox(shape: JavaObj, p: Point, margin = 4): Anchor {
  const { x, y, w, h } = boxOf(shape);
  const gaps = [Math.abs(p.x - x), Math.abs(p.y - y), Math.abs(p.x - x - w), Math.abs(p.y - y - h)];
  // Fora da faixa do lado, a distância que conta é até a ponta dele.
  const [ox, oy] = [Math.max(x - p.x, p.x - x - w, 0), Math.max(y - p.y, p.y - y - h, 0)];
  const cost = gaps.map((g, side) => Math.hypot(g, side % 2 ? ox : oy));
  const side = cost.indexOf(Math.min(...cost));
  const px = Math.round(clamp(p.x, x + margin, x + w - margin));
  const py = Math.round(clamp(p.y, y + margin, y + h - margin));
  switch (side) {
    case LEFT: return { shape, side, x: x - 1, y: py };
    case TOP: return { shape, side, x: px, y: y - 1 };
    case RIGHT: return { shape, side, x: x + w, y: py };
    default: return { shape, side, x: px, y: y + h };
  }
}

/** O losango do brModelo aceita linhas em 12 pontos: os vértices e dois em cada aresta. */
function onDiamond(shape: JavaObj, p: Point): Anchor {
  const { x, y, w, h } = boxOf(shape);
  const [mx, my] = [half(w), half(h)];
  const third = (v: number, n: number) => v - n * Math.trunc(v / 3);
  const [x1, x2, y1, y2] = [third(mx, 1), third(mx, 2), third(my, 2), third(my, 1)];
  const spots: [number, number, number][] = [
    [LEFT, x, y + my], [TOP, x + mx, y], [RIGHT, x + w, y + my], [BOTTOM, x + mx, y + h],
    [LEFT, x + x2, y + y2], [TOP, x + x1, y + y1], [RIGHT, x + mx + x1, y + y2], [BOTTOM, x + mx + x2, y + my + y2],
    [LEFT, x + x2, y + my + y1], [TOP, x + mx + x2, y + y1], [RIGHT, x + mx + x1, y + my + y1], [BOTTOM, x + x1, y + my + y2],
  ];
  const [side, sx, sy] = spots.reduce((a, b) => (dist({ x: b[1], y: b[2] }, p) < dist({ x: a[1], y: a[2] }, p) ? b : a));
  return { shape, side, x: sx, y: sy };
}

/** Dobras de `route` ajustadas para as pontas `a` e `b`, mantendo os trechos retos. */
function bends(route: Point[], a: Point, b: Point): Point[] {
  const flat = (p: Point, q: Point) => Math.abs(p.y - q.y) <= Math.abs(p.x - q.x);
  const inner = route.slice(1, -1).map((p) => ({ ...p }));
  if (!inner.length) {
    if (a.x === b.x || a.y === b.y) return [];
    if (flat(a, b)) { const x = (a.x + b.x) / 2; return [{ x, y: a.y }, { x, y: b.y }]; }
    const y = (a.y + b.y) / 2;
    return [{ x: a.x, y }, { x: b.x, y }];
  }
  const align = (p: Point, end: Point, was: Point, next: Point) => { if (flat(was, next)) p.y = end.y; else p.x = end.x; };
  const [first, last] = [route[1], route.at(-2)!];
  align(inner[0], a, route[0], first);
  align(inner.at(-1)!, b, route.at(-1)!, last);
  return inner;
}

/* ---------- modelo conceitual ---------- */

export async function exportConceptual(source: ConceptualModel): Promise<Brm3File> {
  const d = await Builder.open(CONCEPTUAL);
  const label = (n: Attribute) => (labelOnLeft(source, n) ? textWidth(attributeLabel(n)) + 20 : 8);
  const routes = conceptualRoutes(source);
  const { dx, dy } = offset([
    ...source.nodes.map((n) => (n.kind === "attribute" ? { x: n.x - label(n), y: n.y - 9 } : n)),
    ...withLabels([...routes.values()]),
  ]);
  const m: ConceptualModel = { ...source, nodes: source.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy })) };

  const shapes = new Map<string, JavaObj>();
  for (const n of m.nodes) if (n.kind === "note") d.note(n);
  for (const n of m.nodes) {
    if (n.kind === "entity") shapes.set(n.id, d.shape("Entidade", round(n), n.name, n.notes));
    else if (n.kind === "relationship") shapes.set(n.id, d.shape("Relacionamento", round(n), n.name, n.notes));
    else if (n.kind === "associative") {
      const o = d.shape("EntidadeAssociativa", round(n), n.name, n.notes);
      const inner = d.numbered(o.obj("interno")).set({ Texto: n.relName, needRecalPts: true });
      const b = boxOf(o);
      place(inner, { x: b.x + 8, y: b.y + 8, w: b.w - 18, h: b.h - 18 });
      shapes.set(n.id, o);
    } else if (n.kind === "attribute") shapes.set(n.id, attribute(d, m, n));
  }

  for (const n of m.nodes) if (n.kind === "attribute") attributeLine(d, m, n, shapes);

  for (const l of m.links) {
    const [rel, ent] = [nodeById(m, l.relId), nodeById(m, l.entityId)];
    const [relShape, entShape] = [shapes.get(l.relId), shapes.get(l.entityId)];
    const route = routes.get(l.id)?.points.map((p) => ({ x: p.x + dx, y: p.y + dy }));
    if (!rel || !ent || !relShape || !entShape || !route || rel.kind === "attribute") continue;
    // O traçado pode começar por qualquer uma das pontas.
    const diamond = rel.kind === "associative" ? innerDiamond(rel) : rel;
    const middle = { x: diamond.x + diamond.w / 2, y: diamond.y + diamond.h / 2 };
    const reach = (p: Point) => Math.abs(p.x - middle.x) / (diamond.w / 2) + Math.abs(p.y - middle.y) / (diamond.h / 2);
    const path = reach(route[0]) < reach(route.at(-1)!) ? route.toReversed() : route;
    const a = onBox(entShape, path[0]);
    const b = onDiamond(rel.kind === "associative" ? relShape.obj("interno") : relShape, path.at(-1)!);
    const line = d.line(a, b, bends(path, a, b), true);
    if (l.weak) line.set({ largura: 2 });
    d.card(line, "Card", "Cardinalidade", 0, l.card, l.role);
  }

  for (const n of m.nodes) {
    if (n.kind === "specialization") {
      const kids = n.childIds.filter((id) => shapes.has(id));
      // No brModelo, não exclusiva é um triângulo para cada especialização.
      if (n.exclusive || kids.length < 2) triangle(d, m, n, n, n.parentId, kids, shapes);
      else kids.toSorted((a, b) => middleX(m, a) - middleX(m, b)).forEach((id, i, all) =>
        triangle(d, m, n, { ...n, x: Math.max(4, n.x + (i - (all.length - 1) / 2) * (n.w + 10)) }, n.parentId, [id], shapes));
    } else if (n.kind === "union") triangle(d, m, n, n, n.resultId, n.sourceIds, shapes);
  }
  return d.finish();
}

const middleX = (m: ConceptualModel, id: string) => { const n = nodeById(m, id); return !n ? 0 : n.kind === "attribute" ? n.x : n.x + n.w / 2; };

function attribute(d: Builder, m: ConceptualModel, n: Attribute): JavaObj {
  const multi = n.max === null || n.max > 1;
  const w = Math.round(textWidth(n.name + (multi ? ` (${n.min}, ${n.max ?? "n"})` : ""))) + 22;
  const left = labelOnLeft(m, n);
  const o = d.shape("Atributo", round({ x: left ? n.x + 7 - w : n.x - 7, y: n.y - 7, w, h: 14 }), n.name, n.notes);
  setEnum(o, "direcao", left ? "Right" : "Left");
  return o.set({
    identificador: n.identifier, opcional: n.min === 0 && !n.identifier, multivalorado: multi,
    cardMinima: n.min, cardMaxima: multi ? (n.max ?? -1) : 1, tipoAtributo: n.type,
  });
}

/** A linha do dono chega na bolinha; as dos componentes saem da ponta oposta. */
function attributeAnchor(shape: JavaObj, ball: boolean): Anchor {
  const b = boxOf(shape);
  const right = ((shape.get("direcao") as JavaEnum).name === "Right") === ball;
  return { shape, side: right ? RIGHT : LEFT, x: right ? b.x + b.w : b.x, y: b.y + half(b.h) };
}

function attributeLine(d: Builder, m: ConceptualModel, n: Attribute, shapes: Map<string, JavaObj>) {
  const owner = nodeById(m, n.ownerId);
  const ownerShape = shapes.get(n.ownerId);
  if (!owner || !ownerShape) return;
  const path = attributePath(m, owner, n);
  const b = attributeAnchor(shapes.get(n.id)!, true);
  let a: Anchor;
  let inner: Point[];
  if (owner.kind === "attribute") {
    a = attributeAnchor(ownerShape, false);
    const out = (p: Anchor) => p.x + (p.side === RIGHT ? 10 : -10);
    const y = (a.y + b.y) / 2;
    inner = path.length === 4 ? bends(path, a, b) : [{ x: out(a), y: a.y }, { x: out(a), y }, { x: out(b), y }, { x: out(b), y: b.y }];
  } else {
    a = owner.kind === "relationship" ? onDiamond(ownerShape, path[0]) : onBox(ownerShape, path[0]);
    inner = bends(path, a, b);
  }
  const line = d.line(a, b, inner, true);
  if (n.min === 0 && !n.identifier) line.set({ dashed: true });
}

/** Especialização ou união: a ponta fica na entidade principal e as demais, na base. */
function triangle(d: Builder, m: ConceptualModel, n: Specialization | Union, at: Rect, mainId: string | null, restIds: string[], shapes: Map<string, JavaObj>) {
  const type = n.kind === "union" ? "Uniao" : "Especializacao";
  const o = d.shape(type, round(at), "").set({ parcial: !n.total });
  const box = boxOf(o);
  const isBox = (x: ConceptualNode | undefined): x is Exclude<ConceptualNode, Attribute> => !!x && x.kind !== "attribute";
  const main = nodeById(m, mainId);
  const down = isBox(main) && main.y + main.h / 2 > box.y + box.h / 2;
  setEnum(o, "direcao", down ? "Down" : "Up");

  const [tipY, baseY] = down ? [box.y + box.h, box.y] : [box.y, box.y + box.h];
  const center = box.x + half(box.w);
  const slots: (JavaObj | null)[] = [null, null, null];
  const connect = (id: string, p: Point, side: number, slot: number | null) => {
    const target = shapes.get(id);
    if (!target) return;
    const line = d.line(onBox(target, p), { shape: o, side, ...p }, [], false);
    if (slot !== null) slots[slot] = items(line.obj("Pontos")).at(-1)!;
  };
  if (mainId) connect(mainId, { x: center, y: tipY }, down ? BOTTOM : TOP, 0);
  const rest = restIds.toSorted((a, b) => middleX(m, a) - middleX(m, b));
  rest.forEach((id, i) => {
    if (rest.length > 1 && i === 0) connect(id, { x: box.x, y: baseY }, LEFT, down ? 1 : 2);
    else if (rest.length > 1 && i === rest.length - 1) connect(id, { x: box.x + box.w, y: baseY }, RIGHT, down ? 2 : 1);
    else connect(id, { x: center, y: baseY }, down ? TOP : BOTTOM, null);
  });
  (o.get("ocupados") as JavaArray).items = slots;
}

/* ---------- modelo lógico ---------- */

const ROW = 22;

export async function exportLogical(source: LogicalModel): Promise<Brm3File> {
  const d = await Builder.open(LOGICAL);
  const routes = fkRoutes(source);
  const { dx, dy } = offset([...source.tables, ...source.notes, ...withLabels([...routes.values()])]);
  const move = <T extends Point>(o: T): T => ({ ...o, x: o.x + dx, y: o.y + dy });
  const m: LogicalModel = { ...source, tables: source.tables.map(move), notes: source.notes.map(move) };
  for (const n of m.notes) d.note(n);

  const foreign = new Set(m.foreignKeys.flatMap((f) => f.fieldIds));
  const fields = new Map<string, JavaObj>();
  interface Key { ids: string[]; obj: JavaObj }
  interface Built { table: Table; obj: JavaObj; keys: Key[]; all: JavaObj[] }
  const built = new Map<string, Built>();

  const constraint = (b: Built, tipo: string, name: string, origin: string[], own: (string | null)[]) => {
    const c = d.copy("Constraint").set({ tabela: b.obj, nomeada: !!name, nome: name });
    setEnum(c, "tipo", tipo);
    fill(c.obj("camposDeOrigem"), origin.map((id) => fields.get(id) ?? null));
    fill(c.obj("camposDeDestino"), own.map((id) => (id && fields.get(id)) || null));
    b.all.push(c);
    return c;
  };

  for (const table of m.tables) {
    const obj = d.shape("Tabela", round(tableBox(table)), table.name, table.notes);
    const b: Built = { table, obj, keys: [], all: [] };
    built.set(table.id, b);
    const pk = table.fields.filter((f) => f.pk).map((f) => f.id);
    const grouped = new Set(table.uniques.flatMap((u) => u.fieldIds));
    const alone = table.fields.filter((f) => f.unique && !(f.pk && pk.length === 1)).map((f) => f.id);
    fill(obj.obj("Campos"), table.fields.map((f) => {
      const extra = [f.notNull && "NOT NULL", f.default && `DEFAULT ${f.default}`, f.autoIncrement && "AUTO_INCREMENT"];
      const o = d.copy("Campo").set({
        tabela: obj, texto: f.name, tipo: f.type, complemento: extra.filter(Boolean).join(" "), observacao: f.notes,
        key: f.pk, fkey: foreign.has(f.id), Unique: alone.includes(f.id) || grouped.has(f.id),
      });
      fields.set(f.id, o);
      return o;
    }));
    const key = (tipo: string, name: string, ids: string[]) => b.keys.push({ ids, obj: constraint(b, tipo, name, ids, ids.map(() => null)) });
    if (pk.length) key("tpPK", "", pk);
    for (const id of alone) key("tpUNIQUE", "", [id]);
    for (const u of table.uniques) key("tpUNIQUE", u.name, u.fieldIds);
  }

  const lines: (() => void)[] = [];
  for (const fk of m.foreignKeys) {
    const [child, parent] = [built.get(fk.tableId), built.get(fk.refTableId)];
    if (!child || !parent) continue;
    const same = (ids: string[]) => ids.length === fk.refFieldIds.length && ids.every((id) => fk.refFieldIds.includes(id));
    const origin = parent.keys.find((k) => same(k.ids)) ?? parent.keys[0];
    const c = constraint(child, "tpFK", fk.name, fk.refFieldIds, fk.fieldIds)
      .set({ constraintOrigem: origin?.obj ?? null, ddlOnDelete: fk.onDelete, ddlOnUpdate: fk.onUpdate });
    const tipo = (id: string) => fields.get(id)?.get("tipo");
    // Os mesmos motivos que o brModelo dá: sem chave de origem, quantidade de campos e tipos diferentes.
    const problem = !origin ? 1 : origin.ids.length !== fk.refFieldIds.length ? 2 : fk.refFieldIds.some((id, i) => tipo(id) !== tipo(fk.fieldIds[i])) ? 3 : 0;
    c.set({ validado: !problem, motivoValidade: problem });
    if (child === parent) continue; // o brModelo não desenha o autorrelacionamento
    d.listen(child.obj, parent.obj);
    lines.push(() => {
      const route = routes.get(fk.id)!.points.map(move).toReversed();
      const [a, b] = [onBox(parent.obj, route[0], 12), onBox(child.obj, route.at(-1)!, 12)];
      const line = d.line(a, b, bends(route, a, b), true);
      const card = fkCardinality(m, fk);
      d.card(line, "CardA", "LogicoCardinalidade", 0, card.parent);
      d.card(line, "CardB", "LogicoCardinalidade", -1, card.child);
      // A seta aponta para o lado que tem mais ocorrências.
      const rank = (k: { min: number; max: number | null }) => (k.max === null ? 2 : 0) + (k.min ? 0 : 1);
      const diff = rank(card.parent) - rank(card.child);
      line.set({ temSetaPontaA: diff >= 0, temSetaPontaB: diff <= 0 });
      c.set({ ligacao: line });
    });
  }
  for (const b of built.values()) {
    fill(b.obj.obj("Constraints"), b.all);
    const rows = b.table.fields.length * ROW + (b.all.length ? ROW + 4 : 0);
    place(b.obj, { ...boxOf(b.obj), h: Math.max(60, rows + 38) });
    b.obj.set({ altura: rows, margemTitulo: 25 });
  }
  for (const draw of lines) draw();
  return d.finish();
}
