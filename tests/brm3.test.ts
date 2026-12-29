import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { importBrm3 } from "@/lib/brm3/import";
import { cardText, nodeById } from "@/lib/conceptual";
import { convert, defaultOptions, planConversion } from "@/lib/convert";
import { newProject, parseProject } from "@/lib/project";
import { validateLogical } from "@/lib/validate";
import { summary } from "./helpers";

const load = (f: string) => importBrm3(new Uint8Array(readFileSync(new URL(`./fixtures/${f}`, import.meta.url))));

describe("importação de .brM3 (gravados pelo brModelo 3.2.0)", () => {
  it("lê o diagrama conceitual completo", () => {
    const r = load("conceitual.brM3");
    if (r.type !== "conceptual") throw new Error("tipo");
    const m = r.model;
    const count = (k: string) => m.nodes.filter((n) => n.kind === k).length;
    expect([count("entity"), count("attribute"), count("associative"), count("relationship"), count("note")]).toEqual([7, 31, 2, 4, 1]);
    const name = (id: string) => (nodeById(m, id) as { name: string }).name;
    const possui = m.nodes.find((n) => n.kind === "relationship" && n.name === "Possui")!;
    expect(m.links.filter((l) => l.relId === possui.id).map((l) => `${name(l.entityId)} ${cardText(l.card)}`).sort()).toEqual(["Cliente (1,1)", "Veiculo (1,n)"]);
    const endereco = m.nodes.filter((n) => n.kind === "attribute" && n.name === "endereco");
    expect(endereco.map((e) => m.nodes.filter((n) => n.kind === "attribute" && n.ownerId === e.id).length)).toEqual([3, 3]);

    const project = { ...newProject("x"), conceptual: m };
    expect(parseProject(JSON.stringify(project))).toEqual(project);

    const logical = convert(m, defaultOptions(planConversion(m)));
    expect(validateLogical(logical.model).filter((i) => i.level === "error")).toEqual([]);
    const full = { ...project, logical: logical.model };
    expect(parseProject(JSON.stringify(full))).toEqual(full);
    expect(summary(logical.model).tables.Veiculo).toContain("Cliente_codigo NN");
  });

  it("lê o diagrama lógico com chaves e tipos", () => {
    const r = load("logico.brM3");
    if (r.type !== "logical") throw new Error("tipo");
    const [cliente, pedido] = r.model.tables;
    expect(cliente.fields.map((f) => [f.name, f.type, f.pk, f.notNull, f.unique])).toEqual([
      ["codigo", "INT", true, true, false], ["nome", "VARCHAR(80)", false, true, true],
    ]);
    expect(r.model.foreignKeys).toMatchObject([{ tableId: pedido.id, refTableId: cliente.id, onDelete: "CASCADE" }]);
  });

  it("recusa arquivos inválidos e truncados com mensagem clara", () => {
    expect(() => importBrm3(new TextEncoder().encode("nada disso"))).toThrow(/não é um .brM3/);
    const bytes = new Uint8Array(readFileSync(new URL("./fixtures/logico.brM3", import.meta.url)));
    expect(() => importBrm3(bytes.slice(0, 3000))).toThrow(/truncado|corrompido/);
  });
});
