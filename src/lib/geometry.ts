import { attributeLabel, nodeById, textWidth } from "./conceptual";
import { HEADER_H, ROW_H, tableBox } from "./logical";
import type { Associative, Attribute, ConceptualModel, ConceptualNode, ForeignKey, LogicalModel, Table } from "./types";

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type Side = "left" | "right" | "top" | "bottom";

export const ATTR_R = 6;
const cx = (r: Rect) => r.x + r.w / 2;
const cy = (r: Rect) => r.y + r.h / 2;
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), Math.max(a, b));

export const innerDiamond = (a: Associative): Rect => ({ x: a.x + 8, y: a.y + 17, w: a.w - 16, h: a.h - 22 });

/** Atributo ao lado esquerdo do dono: o nome fica à esquerda da bolinha, longe da linha. */
export function labelOnLeft(m: ConceptualModel, a: Attribute): boolean {
  const o = nodeById(m, a.ownerId);
  if (!o) return false;
  // Componente de um atributo composto que também abre para a esquerda.
  if (o.kind === "attribute") return a.x < o.x && labelOnLeft(m, o);
  return a.x < o.x && a.y >= o.y && a.y <= o.y + o.h;
}

export function nodeBounds(m: ConceptualModel, n: ConceptualNode): Rect {
  if (n.kind !== "attribute") return { x: n.x, y: n.y, w: n.w, h: n.h };
  const w = ATTR_R * 2 + 8 + textWidth(attributeLabel(n));
  return { x: labelOnLeft(m, n) ? n.x + ATTR_R + 2 - w : n.x - ATTR_R - 2, y: n.y - 9, w, h: 18 };
}

export function unionRect(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}
export const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export const pathOf = (pts: Point[]) => pts.map((p, i) => `${i ? "L" : "M"}${p.x} ${p.y}`).join("");

/** `role` é onde o papel é escrito, ao lado ou abaixo da cardinalidade. */
export interface Route { points: Point[]; label: Point; anchor: "start" | "end"; side: Side; role: Point & { anchor: "start" | "end" } }

/** Texto da cardinalidade ao lado da ponta `end`, afastado da linha e da forma. */
export function labelAt(end: Point, side: Side): Pick<Route, "label" | "anchor"> {
  switch (side) {
    case "top": return { label: { x: end.x - 6, y: end.y - 9 }, anchor: "end" };
    case "bottom": return { label: { x: end.x - 6, y: end.y + 17 }, anchor: "end" };
    case "left": return { label: { x: end.x - 6, y: end.y - 6 }, anchor: "end" };
    case "right": return { label: { x: end.x + 6, y: end.y - 6 }, anchor: "start" };
  }
}

const segmentRect = (p: Point, q: Point): Rect => ({ x: Math.min(p.x, q.x) - 2, y: Math.min(p.y, q.y) - 2, w: Math.abs(p.x - q.x) + 4, h: Math.abs(p.y - q.y) + 4 });

/** Linha do dono até a bolinha do atributo. */
export function attributePath(m: ConceptualModel, owner: ConceptualNode, a: Attribute): Point[] {
  const ownerLeft = owner.kind === "attribute" && labelOnLeft(m, owner);
  if (owner.kind === "attribute") {
    const label = textWidth(attributeLabel(owner));
    if (ownerLeft && a.x < owner.x - label) {
      const bus = a.x + 22;
      return [{ x: owner.x - ATTR_R - 6 - label, y: owner.y }, { x: bus, y: owner.y }, { x: bus, y: a.y }, { x: a.x + ATTR_R, y: a.y }];
    }
    if (a.x > owner.x + label) {
      const start = { x: owner.x + ATTR_R + 6 + label, y: owner.y };
      const bus = a.x - 22;
      return [start, { x: bus, y: owner.y }, { x: bus, y: a.y }, { x: a.x - ATTR_R, y: a.y }];
    }
    const down = a.y > owner.y;
    const y = owner.y + (down ? ATTR_R : -ATTR_R);
    return [{ x: owner.x, y }, { x: owner.x, y: a.y }, { x: a.x + (a.x < owner.x ? ATTR_R : -ATTR_R), y: a.y }];
  }
  const diamond = owner.kind === "relationship";
  /** Altura da borda superior/inferior em `x` (o losango é inclinado). */
  const edge = (x: number, below: boolean) => {
    const half = diamond ? (owner.h / 2) * (1 - Math.min(1, Math.abs(x - cx(owner)) / (owner.w / 2))) : owner.h / 2;
    return cy(owner) + (below ? half : -half);
  };
  if (a.y > owner.y + owner.h || a.y < owner.y) {
    const below = a.y > cy(owner);
    const pad = diamond ? owner.w * 0.2 : 4;
    const x = clamp(a.x - 16, owner.x + pad, owner.x + owner.w - pad);
    if (Math.abs(x - a.x) <= ATTR_R + 1) return [{ x: a.x, y: edge(a.x, below) }, { x: a.x, y: a.y + (below ? -ATTR_R : ATTR_R) }];
    return [{ x, y: edge(x, below) }, { x, y: a.y }, { x: a.x + (x < a.x ? -ATTR_R : ATTR_R), y: a.y }];
  }
  const right = a.x > cx(owner);
  const reach = diamond ? (owner.w / 2) * (1 - Math.min(1, Math.abs(a.y - cy(owner)) / (owner.h / 2))) : owner.w / 2;
  return [{ x: cx(owner) + (right ? reach : -reach), y: a.y }, { x: a.x + (right ? -ATTR_R : ATTR_R), y: a.y }];
}

export interface FkRoute { points: Point[]; childLabel: Point; parentLabel: Point; childAnchor: "start" | "end"; parentAnchor: "start" | "end" }

export function fkRoutes(m: LogicalModel): Map<string, FkRoute> {
  const out = new Map<string, FkRoute>();
  const tables = new Map(m.tables.map((t) => [t.id, t]));
  const rowY = (t: Table, id: string) => t.y + HEADER_H + (Math.max(0, t.fields.findIndex((f) => f.id === id)) + 0.5) * ROW_H;

  const boxes = m.tables.map((t) => ({ id: t.id, rect: tableBox(t) }));
  /** Tabelas (fora as duas pontas) atravessadas pelo caminho. */
  const crossings = (pts: Point[], skip: string[]) => {
    let n = 0;
    for (let i = 1; i < pts.length; i++) {
      const seg = segmentRect(pts[i - 1], pts[i]);
      for (const b of boxes) if (!skip.includes(b.id) && intersects(seg, b.rect)) n++;
    }
    return n;
  };

  interface Plan { fk: ForeignKey; cb: Rect; pb: Rect; childY: number; pkY: number; self: boolean; gap: [number, number] | null; childRight: boolean; arriveRight: boolean }
  const plans = m.foreignKeys.flatMap((fk): Plan[] => {
    const c = tables.get(fk.tableId);
    const p = tables.get(fk.refTableId);
    if (!c || !p) return [];
    const cb = tableBox(c);
    const pb = tableBox(p);
    const childY = rowY(c, fk.fieldIds[0]);
    const pkY = rowY(p, fk.refFieldIds[0]);
    const self = c.id === p.id;
    const parentLeft = !self && cb.x > pb.x + pb.w + 36;
    const parentRight = !self && pb.x > cb.x + cb.w + 36;
    const base = { fk, cb, pb, childY, pkY, self };
    if (parentLeft) return [{ ...base, gap: [pb.x + pb.w, cb.x], childRight: false, arriveRight: true }];
    if (parentRight) return [{ ...base, gap: [cb.x + cb.w, pb.x], childRight: true, arriveRight: false }];
    // Uma acima da outra: contorna pelo lado com menos tabelas no caminho.
    const around = (right: boolean) => {
      const x = right ? Math.max(cb.x + cb.w, pb.x + pb.w) + 38 : Math.min(cb.x, pb.x) - 38;
      return crossings([{ x: right ? cb.x + cb.w : cb.x, y: childY }, { x, y: childY }, { x, y: pkY }, { x: right ? pb.x + pb.w : pb.x, y: pkY }], [c.id, p.id]);
    };
    const right = around(true) <= around(false);
    return [{ ...base, gap: null, childRight: right, arriveRight: right }];
  });

  // Reparte as chegadas ao longo do lado da tabela para as cardinalidades não se sobreporem.
  const arrival = new Map<string, number>();
  for (const list of Map.groupBy(plans, (p) => `${p.fk.refTableId}:${p.arriveRight}`).values()) {
    const sorted = list.toSorted((a, b) => a.childY - b.childY);
    const { pb, pkY } = sorted[0];
    const step = Math.min(17, (pb.h - 20) / Math.max(1, sorted.length - 1));
    const first = clamp(pkY - ((sorted.length - 1) * step) / 2, pb.y + 14, pb.y + pb.h - 6 - (sorted.length - 1) * step);
    sorted.forEach((p, i) => arrival.set(p.fk.id, first + i * step));
  }

  plans.forEach((p, index) => {
    const { cb, pb, gap, childRight, arriveRight } = p;
    let y = arrival.get(p.fk.id)!;
    if (p.self && Math.abs(y - p.childY) < 14) y = p.childY - 17;
    const a = { x: childRight ? cb.x + cb.w : cb.x, y: p.childY };
    const b = { x: arriveRight ? pb.x + pb.w : pb.x, y };
    const path = (mid: number) => [a, { x: mid, y: a.y }, { x: mid, y: b.y }, b];
    const lane = ((index % 7) - 3) * 8;
    let mids: number[];
    if (gap) {
      const half = (gap[1] - gap[0]) / 2;
      // Perto do meio, do filho ou do pai: muda qual trecho horizontal fica longo.
      mids = [gap[0] + half, childRight ? gap[0] + 65 : gap[1] - 65, childRight ? gap[1] - 65 : gap[0] + 65].map((x) => clamp(x + lane, gap[0] + Math.min(half, 14), gap[1] - Math.min(half, 14)));
    } else {
      const off = 38 + (index % 4) * 9;
      mids = [childRight ? Math.max(cb.x + cb.w, pb.x + pb.w) + off : Math.min(cb.x, pb.x) - off];
    }
    const cost = mids.map((x) => crossings(path(x), [p.fk.tableId, p.fk.refTableId]));
    const points = path(mids[cost.indexOf(Math.min(...cost))]);
    out.set(p.fk.id, {
      points,
      childLabel: { x: a.x + (childRight ? 4 : -4), y: a.y - 4 }, childAnchor: childRight ? "start" : "end",
      parentLabel: { x: b.x + (arriveRight ? 4 : -4), y: b.y - 4 }, parentAnchor: arriveRight ? "start" : "end",
    });
  });
  return out;
}
