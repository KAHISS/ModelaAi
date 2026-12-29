import { memo } from "react";
import { attributeLabel, attributesOf, cardText, nodeById } from "@/lib/conceptual";
import { ATTR_R, attributePath, innerDiamond, labelOnLeft, nodeBounds, pathOf, type Point, type Rect } from "@/lib/geometry";
import { conceptualRoutes } from "@/lib/router";
import type { ConceptualModel, ConceptualNode, Note } from "@/lib/types";

const diamond = (r: Rect) => `M${r.x} ${r.y + r.h / 2}L${r.x + r.w / 2} ${r.y}L${r.x + r.w} ${r.y + r.h / 2}L${r.x + r.w / 2} ${r.y + r.h}Z`;
const mid = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
const cut = (s: string, w: number) => { const max = Math.max(3, Math.floor(w / 6.6)); return s.length > max ? `${s.slice(0, max - 1)}…` : s; };

/** Reta entre um ponto do triângulo/círculo e a borda da entidade voltada para ele. */
function toEntity(p: Point, e: Rect): Point[] {
  if (p.y >= e.y && p.y <= e.y + e.h) return [p, { x: p.x < mid(e).x ? e.x : e.x + e.w, y: clamp(p.y, e.y + 6, e.y + e.h - 6) }];
  // Desce reto quando está sobre a entidade; senão, mira entre a quina e o centro.
  const inside = p.x >= e.x + 4 && p.x <= e.x + e.w - 4;
  const x = inside ? p.x : (clamp(p.x, e.x + 8, e.x + e.w - 8) + mid(e).x) / 2;
  return [p, { x, y: p.y < e.y ? e.y : e.y + e.h }];
}

export function NoteShape({ n, cls }: { n: Note; cls: string }) {
  const fold = 10;
  return (
    <g data-id={n.id} className={`note movable ${cls}`}>
      <path className="shape" d={`M${n.x} ${n.y}H${n.x + n.w - fold}L${n.x + n.w} ${n.y + fold}V${n.y + n.h}H${n.x}Z`} />
      {wrap(n.text, n.w - 16, Math.max(1, Math.floor((n.h - 4) / 15))).map((line, i, all) => (
        <text key={i} x={n.x + n.w / 2} y={n.y + n.h / 2 + 4 + (i - (all.length - 1) / 2) * 15} textAnchor="middle">{line}</text>
      ))}
    </g>
  );
}

function wrap(text: string, width: number, maxLines: number): string[] {
  const max = Math.max(4, Math.floor(width / 6.3));
  const lines: string[] = [];
  for (const par of text.split("\n")) {
    let line = "";
    for (const word of par.split(" ")) {
      if (line && line.length + word.length + 1 > max) { lines.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
    }
    lines.push(line);
  }
  return lines.length > maxLines ? [...lines.slice(0, maxLines - 1), `${lines[maxLines - 1].slice(0, max - 1)}…`] : lines;
}

function NodeShape({ n, m, cls }: { n: ConceptualNode; m: ConceptualModel; cls: string }) {
  const c = n.kind === "attribute" ? n : mid(n);
  switch (n.kind) {
    case "entity":
      return (
        <g data-id={n.id} className={`entity movable ${cls}`}>
          <rect className="shape" x={n.x} y={n.y} width={n.w} height={n.h} />
          <text className="name" x={c.x} y={c.y + 4} textAnchor="middle">{cut(n.name, n.w - 8)}</text>
        </g>
      );
    case "relationship":
      return (
        <g data-id={n.id} className={`rel movable ${cls}`}>
          <path className="shape" d={diamond(n)} />
          <text className="name" x={c.x} y={c.y + 4} textAnchor="middle">{cut(n.name, n.w * 0.9)}</text>
        </g>
      );
    case "associative": {
      const d = innerDiamond(n);
      return (
        <g data-id={n.id} className={`assoc movable ${cls}`}>
          <rect className="shape" x={n.x} y={n.y} width={n.w} height={n.h} />
          <path className="inner" d={diamond(d)} />
          <text className="name" x={n.x + 6} y={n.y + 13}>{cut(n.name, n.w - 10)}</text>
          <text x={c.x} y={mid(d).y + 4} textAnchor="middle">{cut(n.relName, d.w * 0.9)}</text>
        </g>
      );
    }
    case "attribute": {
      const composite = attributesOf(m, n.id);
      const label = attributeLabel(n);
      const left = labelOnLeft(m, n);
      const b = nodeBounds(m, n);
      return (
        <g data-id={n.id} className={`attr movable ${n.identifier ? "id" : ""} ${cls}`}>
          <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="transparent" />
          <circle cx={n.x} cy={n.y} r={ATTR_R} />
          <text x={left ? n.x - ATTR_R - 5 : n.x + ATTR_R + 5} y={n.y + 4} textAnchor={left ? "end" : "start"}>{label}</text>
          {composite.length > 0 && <title>Atributo composto</title>}
        </g>
      );
    }
    case "specialization": {
      const parent = nodeById(m, n.parentId);
      const flip = !!parent && parent.kind !== "attribute" && mid(parent).y > c.y;
      const d = flip
        ? `M${n.x} ${n.y}H${n.x + n.w}L${c.x} ${n.y + n.h}Z`
        : `M${c.x} ${n.y}L${n.x + n.w} ${n.y + n.h}H${n.x}Z`;
      return (
        <g data-id={n.id} className={`spec movable ${cls}`}>
          <path className="shape" d={d} />
          <text className="mark" x={n.x + n.w + 4} y={c.y + 2}>({n.total ? "T" : "P"},{n.exclusive ? "D" : "S"})</text>
          <title>{`Especialização ${n.total ? "total" : "parcial"} e ${n.exclusive ? "exclusiva (disjunta)" : "não exclusiva (sobreposta)"}`}</title>
        </g>
      );
    }
    case "union":
      return (
        <g data-id={n.id} className={`union movable ${cls}`}>
          <circle className="shape" cx={c.x} cy={c.y} r={Math.min(n.w, n.h) / 2} />
          <text className="name" x={c.x} y={c.y + 4} textAnchor="middle">U</text>
          <text className="mark" x={n.x + n.w + 4} y={c.y + 2}>({n.total ? "T" : "P"})</text>
          <title>{`União ${n.total ? "total" : "parcial"}`}</title>
        </g>
      );
    case "note":
      return <NoteShape n={n} cls={cls} />;
  }
}

/** Linhas da especialização e da união até suas entidades. */
function GroupLines({ n, m }: { n: ConceptualNode; m: ConceptualModel }) {
  if (n.kind !== "specialization" && n.kind !== "union") return null;
  const c = mid(n);
  const main = nodeById(m, n.kind === "specialization" ? n.parentId : n.resultId);
  const rest = (n.kind === "specialization" ? n.childIds : n.sourceIds).map((id) => nodeById(m, id));
  const box = (e?: ConceptualNode): e is Exclude<ConceptualNode, { kind: "attribute" }> => !!e && e.kind !== "attribute";
  const lines: Point[][] = [];
  if (n.kind === "specialization") {
    const flip = box(main) && mid(main).y > c.y;
    if (box(main)) lines.push(toEntity({ x: c.x, y: flip ? n.y + n.h : n.y }, main));
    const baseY = flip ? n.y : n.y + n.h;
    for (const e of rest) if (box(e)) lines.push(toEntity({ x: clamp(mid(e).x, n.x, n.x + n.w), y: baseY }, e));
  } else {
    const r = Math.min(n.w, n.h) / 2;
    for (const [e, isMain] of [[main, true], ...rest.map((x) => [x, false])] as [ConceptualNode | undefined, boolean][]) {
      if (!box(e)) continue;
      const t = mid(e);
      const len = Math.hypot(t.x - c.x, t.y - c.y) || 1;
      const p = { x: c.x + ((t.x - c.x) / len) * r, y: c.y + ((t.y - c.y) / len) * r };
      const pts = toEntity(p, e);
      lines.push(pts);
      if (isMain) lines.push([{ x: p.x + (pts[1].x - p.x) * 0.45 - 6, y: p.y + (pts[1].y - p.y) * 0.45 }, { x: p.x + (pts[1].x - p.x) * 0.45 + 6, y: p.y + (pts[1].y - p.y) * 0.45 }]);
    }
  }
  return <>{lines.map((pts, i) => <path key={i} className="line" d={pathOf(pts)} />)}</>;
}

export const ConceptualLayer = memo(function ConceptualLayer({ m, selection, target }: { m: ConceptualModel; selection: string[]; target: string | null }) {
  const routes = conceptualRoutes(m);
  const cls = (id: string) => `${selection.includes(id) ? "selected" : ""} ${target === id ? "target" : ""}`;
  // Associativas e notas ficam atrás para não cobrir atributos próximos.
  const order = (n: ConceptualNode) => (n.kind === "note" ? 0 : n.kind === "attribute" ? 2 : 1);
  return (
    <>
      {m.nodes.map((n) => {
        if (n.kind !== "attribute") return <GroupLines key={n.id} n={n} m={m} />;
        const owner = nodeById(m, n.ownerId);
        if (!owner) return null;
        const pts = attributePath(m, owner, n);
        const p = pts[0];
        const dir = pts.length === 4 && pts[1].x < p.x ? -1 : 1;
        return (
          <g key={n.id}>
            <path className="line" d={pathOf(pts)} />
            {owner.kind === "attribute" && pts.length === 4 && <path className="arrow" d={`M${p.x} ${p.y - 4}l${6 * dir} 4l${-6 * dir} 4Z`} />}
          </g>
        );
      })}
      {m.nodes.toSorted((a, b) => order(a) - order(b)).map((n) => <NodeShape key={n.id} n={n} m={m} cls={cls(n.id)} />)}
      {m.links.map((l) => {
        const r = routes.get(l.id);
        if (!r) return null;
        const d = pathOf(r.points);
        return (
          <g key={l.id} data-id={l.id} className={cls(l.id)}>
            <path className="hit" d={d} />
            <path className={`line ${l.weak ? "weak" : ""}`} d={d} />
            {l.weak && <path className="line weak-gap" d={d} />}
            <text className="card" x={r.label.x} y={r.label.y} textAnchor={r.anchor}>{cardText(l.card)}</text>
            {l.role && (
              <text className="role" x={r.role.x} y={r.role.y} textAnchor={r.role.anchor}>{l.role}</text>
            )}
          </g>
        );
      })}
    </>
  );
});
