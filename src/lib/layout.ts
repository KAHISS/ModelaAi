import { organizeAttributes } from "./conceptual";
import { intersects, nodeBounds, unionRect, type Rect } from "./geometry";
import { conceptualRoutes, tangle } from "./router";
import type { ConceptualModel, ConceptualNode } from "./types";

type Shape = Exclude<ConceptualNode, { kind: "attribute" }>;
/** Lugar de uma forma: coluna e primeira linha do quadriculado. */
interface Cell { col: number; row: number }
interface Block { id: string; /** linhas ocupadas pela forma */ head: number; /** linhas com os atributos */ rows: number }
interface Tie { a: number; b: number; /** `b` deve ficar abaixo de `a` */ below: boolean }

const ROW_H = 90;
const GAP_X = 56;
const ORIGIN = 65;
/** A partir de quantas ligações a entidade ganha altura, para as linhas não chegarem espremidas. */
const HUB = 7;

/** Sorteio com semente: o mesmo modelo sempre dá o mesmo desenho. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/**
 * Posiciona o diagrama inteiro. As formas ocupam um quadriculado e trocam de lugar muitas vezes
 * (recozimento simulado), buscando ligações curtas, retas e sem cruzamento. Entre as melhores
 * tentativas, fica a que sai mais limpa depois de traçar as linhas de verdade.
 */
export function arrangeConceptual(model: ConceptualModel): ConceptualModel {
  const isShape = (n: ConceptualNode): n is Shape => n.kind !== "attribute";
  const degree = new Map<string, number>();
  for (const l of model.links) degree.set(l.entityId, (degree.get(l.entityId) ?? 0) + 1);
  let m: ConceptualModel = {
    ...model,
    nodes: model.nodes.map((n) => {
      if (!isShape(n)) return n;
      const hub = n.kind === "entity" && (degree.get(n.id) ?? 0) >= HUB;
      return { ...n, x: 0, y: 0, ...(hub && { w: Math.max(n.w, 160), h: Math.max(n.h, 58 + ROW_H) }) };
    }),
  };
  for (const n of m.nodes) if (isShape(n)) m = organizeAttributes(m, n.id);
  const shapes = m.nodes.filter(isShape);
  if (!shapes.length) return m;

  const owner = (n: ConceptualNode): string => {
    let cur: ConceptualNode | undefined = n;
    while (cur?.kind === "attribute") { const up: string = cur.ownerId; cur = m.nodes.find((x) => x.id === up); }
    return cur?.id ?? "";
  };
  const parts = Map.groupBy(m.nodes, owner);
  const size = new Map<string, Rect>(shapes.map((s) => [s.id, unionRect(parts.get(s.id)!.map((n) => nodeBounds(m, n)))!]));
  const blocks = shapes.map((s): Block => {
    const head = Math.max(1, Math.ceil((s.h - 70) / ROW_H + 1));
    // A forma fica no meio das suas linhas; os atributos continuam dali para baixo.
    const top = (head * ROW_H - s.h) / 2;
    return { id: s.id, head, rows: Math.max(head, Math.ceil((top + size.get(s.id)!.h + 14) / ROW_H)) };
  });
  const index = new Map(shapes.map((s, i) => [s.id, i]));
  const ties: Tie[] = [];
  const tie = (a: string | null, b: string | null, below = false) => {
    const [i, j] = [index.get(a ?? ""), index.get(b ?? "")];
    if (i !== undefined && j !== undefined) ties.push({ a: i, b: j, below });
  };
  for (const l of m.links) tie(l.relId, l.entityId);
  for (const s of shapes) {
    if (s.kind === "specialization") { tie(s.parentId, s.id, true); for (const c of s.childIds) tie(s.id, c, true); }
    if (s.kind === "union") { for (const c of s.sourceIds) tie(c, s.id, true); tie(s.id, s.resultId, true); }
  }

  const tries = shapes.length < 3 ? 1 : 5;
  // Diagramas pequenos se resolvem com poucas trocas; nos enormes, cada troca custa mais.
  const moves = Math.min(200_000, shapes.length * 5000, 11e6 / Math.max(1, ties.length));
  let best = m;
  let bestScore = Infinity;
  for (let seed = 1; seed <= tries; seed++) {
    const placed = place(m, shapes, blocks, size, parts, anneal(blocks, ties, seed, Math.round(moves / tries)));
    if (tries === 1) return placed;
    const score = mess(placed);
    if (score < bestScore) { bestScore = score; best = placed; }
  }
  return straighten(best);
}

/** Nota do desenho já com as linhas traçadas; quanto menor, mais limpo. */
function mess(m: ConceptualModel): number {
  const t = tangle(m, conceptualRoutes(m, 0));
  const area = unionRect(m.nodes.map((n) => nodeBounds(m, n)))!;
  return t.crossings * 90 + t.overlaps * 200 + t.through * 200 + t.bends * 25 + t.length * 0.3 + (area.w + area.h * 1.5) * 0.6;
}

/** Losango logo abaixo de uma entidade: alinha com o corredor à esquerda dos atributos dela, se isso limpar o desenho. */
function straighten(m: ConceptualModel): ConceptualModel {
  let score = mess(m);
  for (const link of m.links) {
    const rel = m.nodes.find((n) => n.id === link.relId);
    const e = m.nodes.find((n) => n.id === link.entityId);
    if (rel?.kind !== "relationship" || !e || e.kind === "attribute" || rel.y < e.y + e.h || rel.x + rel.w / 2 !== e.x + e.w / 2) continue;
    if (m.nodes.some((n) => n.kind === "attribute" && n.ownerId === rel.id)) continue;
    const moved = { ...rel, x: e.x + 10 - rel.w / 2 };
    const room = { x: moved.x - 24, y: moved.y - 8, w: moved.w + 48, h: moved.h + 16 };
    if (m.nodes.some((n) => n.id !== rel.id && intersects(room, nodeBounds(m, n)))) continue;
    const next = { ...m, nodes: m.nodes.map((n) => (n.id === rel.id ? moved : n)) };
    const after = mess(next);
    if (after < score) { m = next; score = after; }
  }
  return m;
}

/** Procura um lugar para cada bloco no quadriculado. */
function anneal(blocks: Block[], ties: Tie[], seed: number, moves: number): Cell[] {
  const n = blocks.length;
  const total = blocks.reduce((sum, b) => sum + b.rows, 0);
  const tallest = Math.max(...blocks.map((b) => b.rows));
  const R = Math.max(tallest + 3, Math.ceil(Math.sqrt((total * 1.7) / 0.42)));
  const C = Math.max(5, Math.ceil((total * 1.7) / R) + 1);
  const rand = random(seed * 7919);
  const pick = (k: number) => Math.floor(rand() * k);

  const grid = new Int16Array(C * R).fill(-1);
  const at: Cell[] = blocks.map(() => ({ col: 0, row: 0 }));
  const fits = (i: number, c: Cell) => {
    if (c.col < 0 || c.row < 0 || c.col >= C || c.row + blocks[i].rows > R) return false;
    for (let k = 0; k < blocks[i].rows; k++) { const g = grid[(c.row + k) * C + c.col]; if (g >= 0 && g !== i) return false; }
    return true;
  };
  const fill = (i: number, value: number) => { for (let k = 0; k < blocks[i].rows; k++) grid[(at[i].row + k) * C + at[i].col] = value; };
  const near: number[][] = blocks.map(() => []);
  for (const t of ties) { near[t.a].push(t.b); near[t.b].push(t.a); }

  // Começo: em ordem, cada um no primeiro espaço livre.
  let scan = 0;
  for (let i = 0; i < n; i++) {
    let done = false;
    for (let k = 0; k < C * R && !done; k++) {
      const c = { col: (scan + k) % C, row: Math.floor(((scan + k) % (C * R)) / C) };
      if (fits(i, c)) { at[i] = c; fill(i, i); scan = (scan + k + 1) % (C * R); done = true; }
    }
  }

  const flow = [new Uint8Array(C * R), new Uint8Array(C * R)];
  const sides = new Uint8Array(n * 4);
  const lane = (i: number, col: number, row: number, dir: 0 | 1, t: Tie, write: boolean) => {
    const k = row * C + col;
    const g = grid[k];
    let cost = 0;
    // Por cima de outra forma; os atributos da própria ponta podem ser contornados.
    if (g >= 0 && g !== t.a && g !== t.b) cost += 7;
    else if (g >= 0) cost += 1;
    cost += flow[1 - dir][k] * 1.6 + flow[dir][k] * 0.5;
    if (write) flow[dir][k]++;
    return cost;
  };
  /** Custo de um caminho em L (ou reto) entre as duas formas, dobrando no canto indicado. */
  const walk = (t: Tie, ra: number, rb: number, corner: boolean, write: boolean) => {
    const [a, b] = [at[t.a], at[t.b]];
    let cost = 0;
    const [cx, cy] = corner ? [b.col, ra] : [a.col, rb];
    const dc = Math.sign(b.col - a.col);
    const dr = Math.sign(rb - ra);
    const bend = dc !== 0 && dr !== 0;
    if (dc) for (let c = a.col + dc; c !== b.col; c += dc) cost += lane(t.a, c, corner ? ra : rb, 0, t, write);
    if (dr) for (let r = ra + dr; r !== rb; r += dr) cost += lane(t.a, corner ? b.col : a.col, r, 1, t, write);
    if (bend) { cost += 0.9 + lane(t.a, cx, cy, 0, t, write); if (write) flow[1][cy * C + cx]++; }
    return cost;
  };
  const evaluate = () => {
    flow[0].fill(0); flow[1].fill(0); sides.fill(0);
    let cost = 0;
    let [minC, maxC, minR, maxR] = [C, 0, R, 0];
    for (let i = 0; i < n; i++) {
      const { col, row } = at[i];
      if (col < minC) minC = col;
      if (col > maxC) maxC = col;
      if (row < minR) minR = row;
      if (row + blocks[i].rows > maxR) maxR = row + blocks[i].rows;
    }
    cost += (maxC - minC) * 2.4 + (maxR - minR) * 0.6;
    for (const t of ties) {
      const [a, b] = [at[t.a], at[t.b]];
      const [ha, hb] = [blocks[t.a].head, blocks[t.b].head];
      // Entre as linhas que a forma alta oferece, usa a mais próxima.
      let ra = a.row, rb = b.row;
      if (b.row >= a.row + ha) ra = a.row + ha - 1;
      else if (a.row >= b.row + hb) rb = b.row + hb - 1;
      else ra = rb = Math.max(a.row, b.row);
      const dc = Math.abs(a.col - b.col);
      const dr = Math.abs(ra - rb);
      const far = dc * 2.3 + dr;
      cost += far + far * far * 0.05;
      if (t.below) cost += (b.row <= a.row ? 9 : 0) + far * 1.2 + (blocks[t.b].head && dc ? 0.6 * dc : 0);
      const one = walk(t, ra, rb, true, false);
      const two = dc && dr ? walk(t, ra, rb, false, false) : Infinity;
      const corner = one <= two;
      cost += Math.min(one, two);
      walk(t, ra, rb, corner, true);
      // Lado por onde chega em cada ponta: 0 direita, 1 baixo, 2 esquerda, 3 cima.
      const across = b.col > a.col ? 0 : 2;
      const down = rb > ra ? 1 : 3;
      const sa = !dc ? down : !dr || corner ? across : down;
      const sb = !dc ? down : !dr || !corner ? across : down;
      sides[t.a * 4 + sa]++;
      sides[t.b * 4 + ((sb + 2) % 4)]++;
    }
    for (let i = 0; i < n; i++)
      for (let s = 0; s < 4; s++) {
        const used = sides[i * 4 + s];
        // Embaixo ficam os atributos; dos lados cabem três linhas por altura de forma.
        const room = s === 1 ? (blocks[i].rows > blocks[i].head ? 1 : 2) : s === 3 ? 3 : 3 * blocks[i].head;
        if (used > room) cost += (used - room) * 1.6;
      }
    return cost;
  };

  let now = evaluate();
  let best = now;
  let answer = at.map((c) => ({ ...c }));
  const hot = 6;
  for (let step = 0; step < moves; step++) {
    const heat = hot * (0.012 ** (step / moves));
    const i = pick(n);
    const old = at[i];
    let to: Cell;
    const mates = near[i];
    if (mates.length && rand() < 0.7) {
      const mate = at[mates[pick(mates.length)]];
      to = { col: mate.col + pick(3) - 1, row: mate.row + pick(5) - 2 };
    } else if (rand() < 0.5) to = { col: old.col + pick(3) - 1, row: old.row + pick(3) - 1 };
    else to = { col: pick(C), row: pick(R) };
    if (to.col < 0 || to.row < 0 || to.col >= C || to.row >= R || (to.col === old.col && to.row === old.row)) continue;

    fill(i, -1);
    let other = -1;
    let back: Cell | null = null;
    if (!fits(i, to)) {
      // Ocupado: tenta trocar os dois de lugar.
      for (let k = 0; k < blocks[i].rows && other < 0 && to.row + k < R; k++) other = grid[(to.row + k) * C + to.col];
      if (other < 0) { fill(i, i); continue; }
      back = at[other];
      fill(other, -1);
      at[i] = { col: back.col, row: back.row };
      if (!fits(i, at[i])) { at[i] = old; fill(other, other); fill(i, i); continue; }
      fill(i, i);
      at[other] = old;
      if (!fits(other, old)) { fill(i, -1); at[i] = old; at[other] = back; fill(other, other); fill(i, i); continue; }
      fill(other, other);
    } else { at[i] = to; fill(i, i); }

    const next = evaluate();
    if (next <= now || rand() < Math.exp((now - next) / heat)) {
      now = next;
      if (now < best - 1e-9) { best = now; answer = at.map((c) => ({ ...c })); }
      continue;
    }
    fill(i, -1);
    if (other >= 0) { fill(other, -1); at[other] = back!; fill(other, other); }
    at[i] = old;
    fill(i, i);
  }
  return answer;
}

/** Transforma os lugares do quadriculado em coordenadas, com cada coluna alinhada pelo centro das formas. */
function place(m: ConceptualModel, shapes: Shape[], blocks: Block[], size: Map<string, Rect>, parts: Map<string, ConceptualNode[]>, cells: Cell[]): ConceptualModel {
  const left = new Map<number, number>();
  const right = new Map<number, number>();
  shapes.forEach((s, i) => {
    const r = size.get(s.id)!;
    const middle = s.x + s.w / 2;
    const { col } = cells[i];
    left.set(col, Math.max(left.get(col) ?? 0, middle - r.x));
    right.set(col, Math.max(right.get(col) ?? 0, r.x + r.w - middle));
  });
  const axis = new Map<number, number>();
  let x = ORIGIN;
  for (const col of [...left.keys()].sort((a, b) => a - b)) {
    // Centros em múltiplos de 10, para as linhas saírem retas na malha.
    const centre = Math.ceil((x + left.get(col)!) / 10) * 10;
    axis.set(col, centre);
    x = centre + right.get(col)! + GAP_X;
  }
  const first = Math.min(...cells.map((c) => c.row));
  const shift = new Map<string, { dx: number; dy: number }>();
  shapes.forEach((s, i) => {
    const { col, row } = cells[i];
    shift.set(s.id, { dx: axis.get(col)! - s.x - s.w / 2, dy: ORIGIN + (row - first + blocks[i].head / 2) * ROW_H - s.y - s.h / 2 });
  });
  // Triângulo logo abaixo do pai: a linha desce rente à borda esquerda, onde não há atributos.
  shapes.forEach((s, i) => {
    const up = s.kind === "specialization" && s.parentId ? shapes.findIndex((x) => x.id === s.parentId) : -1;
    if (up < 0 || cells[i].col !== cells[up].col || cells[i].row <= cells[up].row) return;
    const parent = shapes[up];
    shift.get(s.id)!.dx = parent.x + shift.get(parent.id)!.dx + 5 - s.w / 2 - s.x;
  });
  const moved = new Map<string, ConceptualNode>();
  for (const [id, list] of parts) {
    const d = shift.get(id);
    if (d) for (const n of list) moved.set(n.id, { ...n, x: n.x + d.dx, y: n.y + d.dy });
  }
  return { ...m, nodes: m.nodes.map((n) => moved.get(n.id) ?? n) };
}
