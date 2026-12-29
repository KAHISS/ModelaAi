import { describe, expect, it } from "vitest";
import { fkRoutes } from "@/lib/geometry";
import { buildConceptual } from "@/lib/ai/build";
import { intersects, nodeBounds } from "@/lib/geometry";
import { arrangeConceptual } from "@/lib/layout";
import { conceptualRoutes, tangle } from "@/lib/router";
import { oficina } from "./fixtures/oficina";
import { tableBox } from "@/lib/logical";
import { Diagram } from "./helpers";

const orthogonal = (pts: { x: number; y: number }[]) => pts.every((p, i) => !i || p.x === pts[i - 1].x || p.y === pts[i - 1].y);

describe("rotas", () => {
  it("vai reto quando as formas estão alinhadas e contorna o que estiver no caminho", () => {
    const d = new Diagram();
    const e = d.entity("A", "*id");
    const f = d.entity("B", "*id");
    d.rel("R", [[e, "(1,1)"], [f, "(0,n)"]]);
    const at = new Map([[e, { x: 0, y: 100 }], [f, { x: 600, y: 100 }], [d.m.links[0].relId, { x: 235, y: 104 }]]);
    const m = { ...d.m, nodes: d.m.nodes.filter((n) => at.has(n.id)).map((n) => ({ ...n, ...at.get(n.id)! })) };
    for (const r of conceptualRoutes(m).values()) expect(r.points).toHaveLength(2);
    const blocked = { ...m, nodes: [...m.nodes, { ...m.nodes[0], id: "w", x: 440, y: 100, w: 60, h: 58 }] } as typeof m;
    expect([...conceptualRoutes(blocked).values()].some((r) => r.points.length > 2)).toBe(true);
    expect(tangle(blocked).through).toBe(0);
  });
  it("autorrelação usa pontas diferentes", () => {
    const d = new Diagram();
    const e = d.entity("E", "*id");
    d.rel("R", [[e, "(0,1)"], [e, "(0,n)"]]);
    const [a, b] = [...conceptualRoutes(d.m).values()];
    expect(a.points.at(-1)).not.toEqual(b.points.at(-1));
    expect(a.points[0]).not.toEqual(b.points[0]);
  });
  it("chegadas múltiplas à mesma tabela não coincidem e ficam na borda", () => {
    const d = new Diagram();
    const p = d.entity("Pai", "*id");
    for (let i = 0; i < 6; i++) d.rel(`R${i}`, [[p, "(1,1)"], [d.entity(`F${i}`, "*id"), "(0,n)"]]);
    const { model } = d.convert();
    const box = tableBox(model.tables.find((t) => t.name === "Pai")!);
    const ends = [...fkRoutes(model).values()].map((r) => r.points.at(-1)!);
    expect(new Set(ends.map((e) => `${e.x},${e.y}`)).size).toBe(6);
    for (const e of ends) {
      expect(e.y).toBeGreaterThanOrEqual(box.y);
      expect(e.y).toBeLessThanOrEqual(box.y + box.h);
    }
  });
});

describe("rotas lado a lado", () => {
  it("ligações no mesmo lado da entidade não compartilham a ponta", () => {
    const d = new Diagram();
    const e = d.entity("Centro", "*id");
    for (let i = 0; i < 8; i++) d.rel(`R${i}`, [[e, "(1,1)"], [d.entity(`X${i}`, "*id"), "(0,n)"]]);
    const ends = d.m.links.filter((l) => l.entityId === e).map((l) => conceptualRoutes(d.m).get(l.id)!.points.at(-1)!);
    expect(new Set(ends.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)).size).toBe(8);
  });
  it("tabelas convertidas não se sobrepõem", () => {
    const d = new Diagram();
    const a = d.entity("A", "*id"), b = d.entity("B", "*id", "x", "y", "z"), c = d.entity("C", "*id");
    d.rel("AB", [[a, "(0,n)"], [b, "(0,n)"]]);
    d.rel("BC", [[b, "(1,1)"], [c, "(0,n)"]]);
    const boxes = d.convert().model.tables.map(tableBox);
    for (const [i, p] of boxes.entries()) for (const q of boxes.slice(i + 1)) expect(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).toBe(false);
  });
});

describe("diagrama grande", () => {
  const { model, errors } = buildConceptual(oficina);
  const routes = conceptualRoutes(model);
  it("sai legível: sem linha sobre linha, forma ou atributo, e com poucos cruzamentos", () => {
    expect(errors).toEqual([]);
    const t = tangle(model, routes);
    expect(t).toMatchObject({ overlaps: 0, through: 0 });
    expect(t.crossings).toBeLessThanOrEqual(12);
    for (const r of routes.values()) expect(orthogonal(r.points)).toBe(true);
    const shapes = model.nodes.map((n) => nodeBounds(model, n));
    expect(shapes.flatMap((a, i) => shapes.slice(i + 1).filter((b) => intersects(a, b)))).toEqual([]);
  });
  it("cada linha vai da ponta do losango à borda da entidade", () => {
    for (const l of model.links) {
      const { points, side } = routes.get(l.id)!;
      const [r, e] = [l.relId, l.entityId].map((id) => model.nodes.find((n) => n.id === id) as { x: number; y: number; w: number; h: number });
      const [a, b] = [points[0], points.at(-1)!];
      expect(a.x === r.x + r.w / 2 || a.y === r.y + r.h / 2).toBe(true);
      expect({ left: b.x === e.x, right: b.x === e.x + e.w, top: b.y === e.y, bottom: b.y === e.y + e.h }[side]).toBe(true);
    }
  });
  it("organizar de novo dá o mesmo desenho", () => {
    expect(arrangeConceptual(model)).toEqual(model);
  });
  it("um objeto levado para muito longe não trava o traçado", () => {
    const far = { ...model, nodes: model.nodes.map((n, i) => (i ? n : { ...n, x: 90_000, y: 70_000 })) };
    expect(conceptualRoutes(far).size).toBe(model.links.length);
  });
});
