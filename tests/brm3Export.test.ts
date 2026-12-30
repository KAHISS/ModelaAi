import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { exportConceptual, exportLogical } from "@/lib/brm3/export";
import { importBrm3 } from "@/lib/brm3/import";
import { JavaArray, JavaObj, JavaStreamReader, JavaStreamWriter } from "@/lib/brm3/javaStream";
import { CONCEPTUAL, LOGICAL } from "@/lib/brm3/templates";
import { cardText, emptyConceptual, nodeById } from "@/lib/conceptual";
import { convert, defaultOptions, planConversion } from "@/lib/convert";
import { exampleProject } from "@/lib/example";
import { emptyLogical, makeField, makeFk, makeTable } from "@/lib/logical";
import type { ConceptualModel, LogicalModel } from "@/lib/types";
import { Diagram } from "./helpers";

const fixture = (f: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));
const conceptual = async (m: ConceptualModel) => {
  const r = importBrm3((await exportConceptual(m)).bytes);
  if (r.type !== "conceptual") throw new Error("tipo");
  expect(r.warnings).toEqual([]);
  return r.model;
};
const logical = async (m: LogicalModel) => {
  const r = importBrm3((await exportLogical(m)).bytes);
  if (r.type !== "logical") throw new Error("tipo");
  expect(r.warnings).toEqual([]);
  return r.model;
};

/** O modelo sem ids nem posições, em texto comparável. */
function describeModel(m: ConceptualModel) {
  const name = (id: string | null): string => {
    const n = nodeById(m, id);
    return !n ? "-" : n.kind === "attribute" ? `${name(n.ownerId)}.${n.name}` : "name" in n ? n.name : n.kind;
  };
  return [
    ...m.nodes.map((n) => {
      switch (n.kind) {
        case "attribute": return `${name(n.id)} ${n.identifier} ${n.min} ${n.max} ${n.type} ${n.notes}`;
        case "specialization": return `esp ${name(n.parentId)}>${n.childIds.map(name).sort()} ${n.total} ${n.exclusive}`;
        case "union": return `uniao ${name(n.resultId)}<${n.sourceIds.map(name).sort()} ${n.total}`;
        case "note": return `nota ${n.text}`;
        case "associative": return `${n.kind} ${n.name} ${n.relName} ${n.notes}`;
        default: return `${n.kind} ${n.name} ${n.notes}`;
      }
    }),
    ...m.links.map((l) => `${name(l.relId)}-${name(l.entityId)} ${cardText(l.card)} ${l.role} ${l.weak}`),
  ].sort();
}
function describeTables(m: LogicalModel) {
  const table = (id: string) => m.tables.find((t) => t.id === id)!;
  const cols = (t: string, ids: string[]) => ids.map((id) => table(t).fields.find((f) => f.id === id)!.name);
  return {
    tables: m.tables.map((t) => ({ name: t.name, notes: t.notes, fields: t.fields.map(({ id: _, ...f }) => f), uniques: t.uniques.map((u) => [u.name, cols(t.id, u.fieldIds)]) })),
    fks: m.foreignKeys.map((f) => [f.name, table(f.tableId).name, cols(f.tableId, f.fieldIds), table(f.refTableId).name, cols(f.refTableId, f.refFieldIds), f.onDelete, f.onUpdate]).sort(),
  };
}
const place = (m: ConceptualModel, name: string) => { const n = m.nodes.find((x) => "name" in x && x.name === name)!; return [n.x, n.y]; };

describe("exportação para .brM3", () => {
  it("regrava byte a byte o que o brModelo gravou", () => {
    const bytes = (guard: JavaObj) => (guard.get("diagrama") as JavaArray).items as Uint8Array;
    const rewrite = (b: Uint8Array) => Buffer.from(JavaStreamWriter.encode(new JavaStreamReader(b).read()));
    const files = [CONCEPTUAL, LOGICAL].map((t) => new Uint8Array(gunzipSync(Buffer.from(t, "base64"))));
    for (const f of [...files, bytes(new JavaStreamReader(fixture("logico.brM3")).read() as JavaObj)]) expect(rewrite(f).equals(f)).toBe(true);
    for (const f of files) { const inner = bytes(new JavaStreamReader(f).read() as JavaObj); expect(rewrite(inner).equals(inner)).toBe(true); }
  });

  it("o conceitual volta igual, na mesma disposição", async () => {
    const example = exampleProject().conceptual;
    const r = importBrm3(fixture("conceitual.brM3"));
    if (r.type !== "conceptual") throw new Error("tipo");
    for (const m of [example, r.model]) {
      const back = await conceptual(m);
      expect(describeModel(back)).toEqual(describeModel(m));
      const [a, b] = m.nodes.filter((n) => n.kind === "entity").map((e) => e.name);
      const gap = (x: ConceptualModel) => place(x, b).map((v, i) => v - place(x, a)[i]);
      gap(back).forEach((v, i) => expect(Math.abs(v - gap(m)[i])).toBeLessThanOrEqual(1));
    }
  });

  it("leva papel, entidade fraca, atributos, especialização, união e textos especiais", async () => {
    const d = new Diagram();
    const [a, b, c] = ["Ação €", "Dependente", "Título"].map((n) => d.entity(n, "*codigo"));
    d.attrs(a, { name: "fone", min: 0, max: null }, { name: "obs", min: 0, notes: "linha 1\nlinha 2" }, { name: "tel", max: 3, type: "CHAR(9)" });
    d.rel("possui", [[a, "(1,1)", { role: "dono" }], [b, "(0,n)", { weak: true }]], "desde");
    d.rel("chefia", [[a, "(0,1)", { role: "chefe" }], [a, "(0,n)", { role: "sub" }]]);
    const box = { w: 40, h: 32 };
    d.m.nodes.push(
      { kind: "specialization", id: "s", x: 200, y: 400, ...box, parentId: a, childIds: [b, c], total: false, exclusive: true },
      { kind: "union", id: "u", x: 400, y: 100, ...box, resultId: c, sourceIds: [a, b], total: true },
      { kind: "note", id: "n", x: 600, y: 500, w: 120, h: 50, text: "Olá\nmundo" },
    );
    expect(describeModel(await conceptual(d.m))).toEqual(describeModel(d.m));
  });

  it("especialização não exclusiva vira um triângulo por entidade, como no brModelo", async () => {
    const d = new Diagram();
    const [a, b, c] = ["A", "B", "C"].map((n) => d.entity(n));
    d.m.nodes.push({ kind: "specialization", id: "s", x: 200, y: 400, w: 40, h: 32, parentId: a, childIds: [b, c], total: false, exclusive: false });
    const back = await conceptual(d.m);
    expect(describeModel(back).filter((l) => l.startsWith("esp"))).toEqual(["esp A>B false false", "esp A>C false false"]);
  });

  it("desloca para dentro da folha o que está em posição negativa", async () => {
    const d = new Diagram();
    d.entity("A");
    d.entity("B");
    d.m.nodes = d.m.nodes.map((n) => ({ ...n, x: n.x - 900, y: n.y - 900 }));
    const back = await conceptual(d.m);
    const [a, b] = [place(back, "A"), place(back, "B")];
    expect(Math.min(...a, ...b)).toBeGreaterThanOrEqual(0);
    expect(b[0] - a[0]).toBe(200);
  });

  it("nenhuma linha sai da folha", async () => {
    const r = importBrm3(fixture("conceitual.brM3"));
    if (r.type !== "conceptual") throw new Error("tipo");
    const stacked = convert(r.model, defaultOptions(planConversion(r.model))).model;
    stacked.tables = stacked.tables.map((t, i) => ({ ...t, x: 12, y: 12 + i * 300 }));
    for (const { bytes } of [await exportConceptual(r.model), await exportLogical(stacked)]) {
      const guard = new JavaStreamReader(bytes).read() as JavaObj;
      const diagram = new JavaStreamReader((guard.get("diagrama") as JavaArray).items as Uint8Array).read() as JavaObj;
      const all = diagram.obj("ListaDeItens").parts[0].extra.filter((o): o is JavaObj => o instanceof JavaObj);
      expect(Math.min(...all.flatMap((o) => [o.get("left") as number, o.get("top") as number]))).toBeGreaterThanOrEqual(0);
    }
  });

  it("o lógico volta igual, com chaves, unicidade e autorrelacionamento", async () => {
    const example = exampleProject().conceptual;
    const converted = convert(example, defaultOptions(planConversion(example))).model;
    expect(describeTables(await logical(converted))).toEqual(describeTables(converted));

    const p = makeTable("pessoa", 50, 50);
    p.fields = [
      makeField({ name: "id", type: "INT", pk: true, autoIncrement: true }), makeField({ name: "cpf", type: "CHAR(11)", unique: true, notNull: true }),
      makeField({ name: "tipo", type: "CHAR(1)", default: "'F'", notes: "F ou J" }), makeField({ name: "chefe", type: "INT" }),
    ];
    p.uniques = [{ id: "u", name: "uq_doc", fieldIds: [p.fields[1].id, p.fields[2].id] }];
    const m: LogicalModel = {
      ...emptyLogical(), tables: [p],
      foreignKeys: [makeFk({ name: "fk_chefe", tableId: p.id, refTableId: p.id, fieldIds: [p.fields[3].id], refFieldIds: [p.fields[0].id], onDelete: "SET NULL" })],
    };
    expect(describeTables(await logical(m))).toEqual(describeTables(m));
  });

  it("exporta diagramas vazios e avisa quando o encadeamento é grande demais", async () => {
    expect(await conceptual(emptyConceptual())).toEqual(emptyConceptual());
    expect(await logical(emptyLogical())).toEqual(emptyLogical());
    const chain = async (n: number) => {
      const m = emptyLogical();
      m.tables = Array.from({ length: n }, (_, i) => ({ ...makeTable(`t${i}`, 300 * i, 50), fields: [makeField({ name: "id", type: "INT", pk: true }), makeField({ name: "pai", type: "INT" })] }));
      m.foreignKeys = m.tables.slice(1).map((t, i) => makeFk({ tableId: t.id, fieldIds: [t.fields[1].id], refTableId: m.tables[i].id, refFieldIds: [m.tables[i].fields[0].id] }));
      return (await exportLogical(m)).tooDeep;
    };
    expect(await chain(100)).toBe(false);
    expect(await chain(200)).toBe(true);
  });
});
