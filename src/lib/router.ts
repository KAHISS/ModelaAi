import { attributePath, innerDiamond, intersects, labelAt, nodeBounds, unionRect, type Point, type Rect, type Route, type Side } from "./geometry";
import { cardText, nodeById, textWidth } from "./conceptual";
import type { ConceptualModel, ConceptualNode, Link } from "./types";

/*
 * Traçado das ligações do modelo conceitual. O diagrama vira uma malha de 10 px e cada linha segue o
 * caminho mais barato até a entidade: andar custa pouco; dobrar, cruzar outra linha e passar perto de uma
 * forma custam mais; passar por cima de outra linha ou de uma forma, muito mais. Depois da primeira
 * rodada, cada linha é refeita sabendo por onde passam todas as outras.
 */
/** Acima disto a malha fica mais grossa, para um objeto arrastado para longe não consumir a memória. */
const MAX_POINTS = 300_000;
const MARGIN = 9;
const BEND = 38;
const CROSS = 55;
const OVERLAP = 220;
const LABEL = 26;
const SHAPE = 160;
const TEXT = 90;
const NEAR = 7;

const SIDES: Side[] = ["right", "bottom", "left", "top"];
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];
const horizontal = (d: number) => d % 2 === 0;

type Shape = Exclude<ConceptualNode, { kind: "attribute" }>;
interface Job { link: Link; rel: Shape; diamond: Rect; entity: Shape }
/** `stub`: pontos entre `at` e a borda, em linha reta. */
interface Port { side: number; slot: number; at: number; stub: number; cost: number }
interface Plan { cells: number[]; from: number; port: Port; labels: Rect[]; route: Route }

const boxOf = (n: Shape): Rect => ({ x: n.x, y: n.y, w: n.w, h: n.h });

class Heap {
  private keys: number[] = [];
  private values: number[] = [];
  get size() { return this.keys.length; }
  push(key: number, value: number) {
    const { keys, values } = this;
    let i = keys.length;
    keys.push(key); values.push(value);
    while (i) {
      const up = (i - 1) >> 1;
      if (keys[up] <= key) break;
      keys[i] = keys[up]; values[i] = values[up]; i = up;
    }
    keys[i] = key; values[i] = value;
  }
  pop(): [number, number] {
    const { keys, values } = this;
    const top: [number, number] = [keys[0], values[0]];
    const key = keys.pop()!;
    const value = values.pop()!;
    const n = keys.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        keys[i] = keys[c]; values[i] = values[c]; i = c;
      }
      keys[i] = key; values[i] = value;
    }
    return top;
  }
}

/** `rounds`: quantas vezes refazer cada linha conhecendo as demais. */
export function conceptualRoutes(m: ConceptualModel, rounds = 1): Map<string, Route> {
  const jobs = m.links.flatMap((link): Job[] => {
    const rel = nodeById(m, link.relId);
    const entity = nodeById(m, link.entityId);
    if (!rel || !entity || rel.kind === "attribute" || entity.kind === "attribute") return [];
    return [{ link, rel, entity, diamond: rel.kind === "associative" ? innerDiamond(rel) : boxOf(rel) }];
  });
  if (!jobs.length) return new Map();

  /* Malha: cada ponto guarda quanto custa passar por ele. */
  const bounds = m.nodes.map((n) => nodeBounds(m, n));
  const extent = unionRect(bounds)!;
  let CELL = 10;
  while ((extent.w / CELL + 2 * MARGIN) * (extent.h / CELL + 2 * MARGIN) > MAX_POINTS) CELL *= 2;
  const x0 = Math.floor(Math.min(...bounds.map((b) => b.x)) / CELL) - MARGIN;
  const y0 = Math.floor(Math.min(...bounds.map((b) => b.y)) / CELL) - MARGIN;
  const W = Math.ceil(Math.max(...bounds.map((b) => b.x + b.w)) / CELL) + MARGIN - x0 + 1;
  const H = Math.ceil(Math.max(...bounds.map((b) => b.y + b.h)) / CELL) + MARGIN - y0 + 1;
  const col = (x: number) => Math.min(W - 1, Math.max(0, x));
  const row = (y: number) => Math.min(H - 1, Math.max(0, y));
  const px = (c: number) => (c + x0) * CELL;
  const py = (r: number) => (r + y0) * CELL;
  const ground = new Uint16Array(W * H);
  const lines = [new Uint8Array(W * H), new Uint8Array(W * H)];
  const texts = new Uint8Array(W * H);
  const cover = (r: Rect, pad: number, fn: (i: number) => void) => {
    const [ca, cb] = [col(Math.ceil((r.x - pad) / CELL) - x0), col(Math.floor((r.x + r.w + pad) / CELL) - x0)];
    const [ra, rb] = [row(Math.ceil((r.y - pad) / CELL) - y0), row(Math.floor((r.y + r.h + pad) / CELL) - y0)];
    for (let y = ra; y <= rb; y++) for (let x = ca; x <= cb; x++) fn(y * W + x);
  };
  const raise = (r: Rect, pad: number, cost: number) => cover(r, pad, (i) => { if (ground[i] < cost) ground[i] = cost; });
  for (const n of m.nodes) {
    if (n.kind === "note") { raise(boxOf(n), 0, 30); continue; }
    if (n.kind === "attribute") {
      const owner = nodeById(m, n.ownerId);
      const path = owner ? attributePath(m, owner, n) : [];
      // A escada inteira conta como ocupada: uma linha entre os traços dos atributos se confundiria com eles.
      const area = unionRect([nodeBounds(m, n), ...path.map((p) => ({ ...p, w: 1, h: 1 }))])!;
      raise(area, 9, NEAR);
      raise(area, 2, TEXT);
      continue;
    }
    raise(boxOf(n), 11, NEAR);
    raise(boxOf(n), 0, SHAPE);
  }

  /** Pontos da borda onde uma linha pode chegar, do centro para as pontas. */
  const slots = new Map<string, Port[]>();
  const slotsOf = (e: Shape): Port[] => {
    let list = slots.get(e.id);
    if (list) return list;
    list = [];
    for (let side = 0; side < 4; side++) {
      const h = horizontal(side);
      const [start, size] = h ? [e.y, e.h] : [e.x, e.w];
      const middle = start + size / 2;
      let a = Math.ceil((start + 7) / CELL);
      let b = Math.floor((start + size - 7) / CELL);
      if (a > b) a = b = Math.round(middle / CELL);
      // Primeiro ponto livre fora da forma. A partir dele a linha segue reta, para não cortar a cardinalidade.
      const edge = [Math.ceil((e.x + e.w) / CELL), Math.ceil((e.y + e.h) / CELL), Math.floor(e.x / CELL), Math.floor(e.y / CELL)][side];
      const reach = h ? 4 : 2;
      for (let s = a; s <= b; s++) {
        let cost = Math.abs(s * CELL - middle) * 0.5;
        for (let k = 1; k <= reach; k++) {
          const at = row((h ? s : edge + DY[side] * k) - y0) * W + col((h ? edge + DX[side] * k : s) - x0);
          // O trecho reto também não pode passar por cima de nada.
          cost += ground[at] === TEXT ? 400 : ground[at];
          // Mais perto que o ideal só vale a pena quando falta espaço.
          list.push({ side, slot: s, at, stub: k - 1, cost: cost + (reach - k) * 15 });
        }
      }
    }
    slots.set(e.id, list);
    return list;
  };

  /* Chegadas que sairiam retas do losango: as outras linhas da mesma entidade evitam ocupá-las. */
  const aligned = new Map<string, { id: string; side: number; slot: number }[]>();
  for (const { link, entity, diamond, rel } of jobs) {
    const [cx, cy] = [diamond.x + diamond.w / 2, diamond.y + diamond.h / 2];
    const inX = cx > entity.x + 6 && cx < entity.x + entity.w - 6;
    const inY = cy > entity.y + 6 && cy < entity.y + entity.h - 6;
    const side = inY ? (rel.x > entity.x ? 0 : 2) : inX ? (rel.y > entity.y ? 1 : 3) : -1;
    if (side < 0) continue;
    if (!aligned.has(entity.id)) aligned.set(entity.id, []);
    aligned.get(entity.id)!.push({ id: link.id, side, slot: Math.round((inY ? cy : cx) / CELL) });
  }

  const plans = new Map<string, Plan>();
  const ports = new Map<string, { id: string; port: Port; role: boolean }[]>(jobs.map((j) => [j.entity.id, []]));
  const mark = (p: Plan, by: 1 | -1) => {
    for (let i = 0; i < p.cells.length; i++) {
      const at = p.cells[i];
      // Uma dobra ocupa as duas direções.
      const before = i ? Math.abs(at - p.cells[i - 1]) === 1 : horizontal(p.from);
      const after = i < p.cells.length - 1 ? Math.abs(at - p.cells[i + 1]) === 1 : horizontal(p.port.side);
      if (before || after) lines[0][at] += by;
      if (!before || !after) lines[1][at] += by;
    }
    const h = horizontal(p.port.side);
    for (let k = 1; k <= p.port.stub; k++) lines[h ? 0 : 1][p.port.at - (DY[p.port.side] * W + DX[p.port.side]) * k] += by;
    for (const l of p.labels) cover(l, 0, (i) => { texts[i] += by; });
  };

  const cost = new Float64Array(W * H * 4);
  const from = new Int32Array(W * H * 4);
  const seen = new Int32Array(W * H * 4);
  let turn = 0;

  const search = (job: Job): Plan => {
    const { link, rel, diamond, entity } = job;
    turn++;
    const taken = ports.get(entity.id)!;
    const goals = new Map<number, Port>();
    for (const p of slotsOf(entity)) {
      let extra = p.cost;
      for (const t of taken) {
        if (t.port.side !== p.side) continue;
        const gap = Math.abs(t.port.slot - p.slot);
        // O papel é escrito abaixo da linha, então só pede espaço para a chegada seguinte.
        const upper = t.port.slot < p.slot ? t.role : !!link.role;
        const need = horizontal(p.side) ? (upper ? 4 : 2) : 4;
        extra += gap < need ? (gap ? 300 : 900) : 6;
      }
      for (const a of aligned.get(entity.id) ?? []) if (a.id !== link.id && a.side === p.side && Math.abs(a.slot - p.slot) < 2) extra += BEND;
      const old = goals.get(p.at);
      if (!old || old.cost > extra) goals.set(p.at, { ...p, cost: extra });
    }

    const heap = new Heap();
    const [ea, eb] = [entity.x / CELL - x0 - 2, (entity.x + entity.w) / CELL - x0 + 3];
    const [ec, ed] = [entity.y / CELL - y0 - 2, (entity.y + entity.h) / CELL - y0 + 2];
    const rest = (i: number) => { const x = i % W; const y = (i / W) | 0; return (Math.max(ea - x, 0, x - eb) + Math.max(ec - y, 0, y - ed)) * CELL; };
    const open = (i: number, d: number, g: number, back: number) => {
      const s = i * 4 + d;
      if (seen[s] === turn && cost[s] <= g) return;
      seen[s] = turn; cost[s] = g; from[s] = back;
      heap.push(g + rest(i), s);
    };
    const box = boxOf(rel);
    for (let side = 0; side < 4; side++) {
      const c = col([Math.ceil((box.x + box.w) / CELL) + 1, Math.round((diamond.x + diamond.w / 2) / CELL), Math.floor(box.x / CELL) - 1, Math.round((diamond.x + diamond.w / 2) / CELL)][side] - x0);
      const r = row([Math.round((diamond.y + diamond.h / 2) / CELL), Math.ceil((box.y + box.h) / CELL) + 1, Math.round((diamond.y + diamond.h / 2) / CELL), Math.floor(box.y / CELL) - 1][side] - y0);
      let g = ground[r * W + c];
      for (const other of jobs) if (other !== job && other.rel === rel && plans.get(other.link.id)?.from === side) g += 600;
      open(r * W + c, side, g, -1);
    }

    let end = -1;
    let port: Port | null = null;
    let best = Infinity;
    while (heap.size) {
      const [f, s] = heap.pop();
      if (f >= best) break;
      const i = s >> 2;
      const d = s & 3;
      const g = cost[s];
      if (f > g + rest(i) + 1e-6) continue;
      const goal = goals.get(i);
      if (goal && goal.side !== d) {
        const total = g + goal.cost + ((d + 2) % 4 === goal.side ? 0 : BEND);
        if (total < best) { best = total; end = s; port = goal; }
      }
      const x = i % W;
      const y = (i / W) | 0;
      for (let turnBy = -1; turnBy <= 1; turnBy++) {
        const nd = (d + turnBy + 4) % 4;
        const nx = x + DX[nd];
        const ny = y + DY[nd];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        const along = lines[horizontal(nd) ? 0 : 1];
        const across = lines[horizontal(nd) ? 1 : 0];
        const step = horizontal(nd) ? W : 1;
        let add = CELL + ground[j] + (turnBy ? BEND : 0) + across[j] * CROSS + along[j] * OVERLAP + texts[j] * LABEL;
        // Vizinha paralela colada: prefere deixar um respiro.
        if ((j >= step && along[j - step]) || along[j + step]) add += 4;
        // Dobrar em cima de outra linha pareceria uma junção.
        if (turnBy && (lines[0][i] || lines[1][i])) add += OVERLAP;
        open(j, nd, g + add, s);
      }
    }
    // Só acontece se a malha for menor que as formas; a linha direta ainda mostra a ligação.
    if (!port) port = slotsOf(entity)[0];
    const cells: number[] = [];
    let first = end;
    for (let s = end; s >= 0; s = from[s]) { if (cells.at(-1) !== s >> 2) cells.push(s >> 2); first = s; }
    cells.reverse();
    const side = first >= 0 ? first & 3 : 0;
    return finish(job, cells, side, port);
  };

  /** Converte os pontos da malha em coordenadas exatas: sai da ponta do losango e chega à borda. */
  const finish = ({ link, diamond, entity }: Job, cells: number[], side: number, port: Port): Plan => {
    const start: Point = {
      x: diamond.x + [diamond.w, diamond.w / 2, 0, diamond.w / 2][side],
      y: diamond.y + [diamond.h / 2, diamond.h, diamond.h / 2, 0][side],
    };
    const h = horizontal(port.side);
    const centre = h ? entity.y + entity.h / 2 : entity.x + entity.w / 2;
    // A menos de meia célula do centro, chega exatamente no centro.
    let level = Math.abs(centre - port.slot * CELL) <= CELL / 2 ? centre : port.slot * CELL;
    const pts = cells.map((i) => ({ x: px(i % W), y: py((i / W) | 0) }));
    const straight = pts.every((p) => (h ? p.y === pts[0].y : p.x === pts[0].x)) && horizontal(side) === h;
    if (straight) {
      const wanted = h ? start.y : start.x;
      const [a, b] = h ? [entity.y, entity.y + entity.h] : [entity.x, entity.x + entity.w];
      if (wanted > a + 3 && wanted < b - 3) level = wanted;
    }
    const tip: Point = h ? { x: port.side === 0 ? entity.x + entity.w : entity.x, y: level } : { x: level, y: port.side === 1 ? entity.y + entity.h : entity.y };

    const raw: Point[] = [start, ...pts, tip];
    // Primeiro e último trechos retos assumem a coordenada exata da ponta.
    const slide = (list: Point[], sideways: boolean, value: number) => {
      const key = sideways ? "y" : "x";
      const base = list[1]?.[key];
      for (let i = 1; i < list.length - 1 && list[i][key] === base; i++) list[i] = { ...list[i], [key]: value };
    };
    if (pts.length) {
      const last = pts.length;
      if (straight) slide(raw, h, level);
      else {
        slide(raw, horizontal(side), horizontal(side) ? start.y : start.x);
        const back = raw.toReversed();
        // O trecho final só desliza se não for o mesmo que sai do losango.
        if (last > 1 || horizontal(side) !== h) slide(back, h, level);
        raw.splice(0, raw.length, ...back.toReversed());
      }
    }
    const points = tidy(raw);
    const label = labelAt(points.at(-1)!, SIDES[port.side]);
    // Dos lados, abaixo da linha; em cima, do outro lado dela; embaixo, sob a cardinalidade, longe dos atributos.
    const role: Route["role"] = port.side === 3 ? { x: points.at(-1)!.x + 6, y: label.label.y, anchor: "start" } : { x: label.label.x, y: label.label.y + (h ? 20 : 14), anchor: label.anchor };
    const area = (at: Point & { anchor: string }, w: number): Rect => ({ x: at.anchor === "end" ? at.x - w : at.x, y: at.y - 11, w, h: 13 });
    const labels = [area({ ...label.label, anchor: label.anchor }, textWidth(cardText(link.card), 7))];
    if (link.role) labels.push(area(role, textWidth(link.role, 6.4)));
    return { cells, from: side, port, labels, route: { points, side: SIDES[port.side], ...label, role } };
  };

  const settle = (job: Job) => {
    const list = ports.get(job.entity.id)!;
    const old = plans.get(job.link.id);
    if (old) {
      mark(old, -1);
      plans.delete(job.link.id);
      list.splice(list.findIndex((p) => p.id === job.link.id), 1);
    }
    const plan = search(job);
    mark(plan, 1);
    plans.set(job.link.id, plan);
    list.push({ id: job.link.id, port: plan.port, role: !!job.link.role });
  };
  // As curtas têm menos opções, então escolhem primeiro.
  const reach = ({ rel, entity }: Job) => Math.abs(rel.x + rel.w / 2 - entity.x - entity.w / 2) + Math.abs(rel.y + rel.h / 2 - entity.y - entity.h / 2);
  const order = jobs.toSorted((a, b) => reach(a) - reach(b));
  for (let k = 0; k <= rounds; k++) for (const job of order) settle(job);
  return new Map([...plans].map(([id, p]) => [id, p.route]));
}

/** Tira pontos repetidos e no meio de trechos retos; põe um canto onde dois trechos não se alinham. */
function tidy(raw: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of raw) {
    const last = out.at(-1);
    if (last && last.x !== p.x && last.y !== p.y) {
      const before = out.at(-2);
      out.push(before && before.x === last.x ? { x: last.x, y: p.y } : { x: p.x, y: last.y });
    }
    if (last && last.x === p.x && last.y === p.y) continue;
    out.push(p);
  }
  return out.filter((p, i) => {
    const [a, b] = [out[i - 1], out[i + 1]];
    return !a || !b || !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}

export interface Tangle { crossings: number; overlaps: number; through: number; length: number; bends: number }

/** Mede a confusão do desenho: linhas que se cruzam, que correm uma sobre a outra ou que passam por cima de algo. */
export function tangle(m: ConceptualModel, routes = conceptualRoutes(m)): Tangle {
  const out: Tangle = { crossings: 0, overlaps: 0, through: 0, length: 0, bends: 0 };
  const segments = [...routes].flatMap(([id, r]) => r.points.slice(1).map((q, i) => ({ id, p: r.points[i], q, h: r.points[i].y === q.y })));
  for (const [i, a] of segments.entries()) {
    out.length += Math.abs(a.p.x - a.q.x) + Math.abs(a.p.y - a.q.y);
    for (const b of segments.slice(i + 1)) {
      if (a.id === b.id) continue;
      const [ra, rb] = [span(a), span(b)];
      if (a.h !== b.h) { if (intersects(ra, rb)) out.crossings++; }
      else if (a.h ? Math.abs(a.p.y - b.p.y) < 3 && Math.min(ra.x + ra.w, rb.x + rb.w) - Math.max(ra.x, rb.x) > 4 : Math.abs(a.p.x - b.p.x) < 3 && Math.min(ra.y + ra.h, rb.y + rb.h) - Math.max(ra.y, rb.y) > 4) out.overlaps++;
    }
  }
  const byLink = new Map(m.links.map((l) => [l.id, l]));
  for (const s of segments) {
    const l = byLink.get(s.id)!;
    for (const n of m.nodes) if (n.id !== l.relId && n.id !== l.entityId && n.kind !== "note" && intersects(span(s), nodeBounds(m, n))) out.through++;
  }
  for (const r of routes.values()) out.bends += r.points.length - 2;
  return out;
}
const span = ({ p, q }: { p: Point; q: Point }): Rect => ({ x: Math.min(p.x, q.x), y: Math.min(p.y, q.y), w: Math.abs(p.x - q.x) + 0.1, h: Math.abs(p.y - q.y) + 0.1 });
