import { beforeEach, describe, expect, it } from "vitest";
import { attributesOf } from "@/lib/conceptual";
import { useStore } from "@/lib/store";
import { newProject } from "@/lib/project";
import { Diagram } from "./helpers";

const s = () => useStore.getState();
const names = (owner: string) => attributesOf(s().project.conceptual, owner).map((a) => a.name);
let a: string, b: string;
beforeEach(() => {
  const d = new Diagram();
  a = d.entity("A", "*id", "nome");
  b = d.entity("B", "*id");
  useStore.setState({ project: { ...newProject(), conceptual: d.m }, past: [], future: [], selection: [], clipboard: null, view: "conceptual", toast: null });
});
const nome = () => attributesOf(s().project.conceptual, a).find((x) => x.name === "nome")!.id;

describe("copiar, colar e desfazer", () => {
  it("cola um atributo no mesmo dono, com nome livre, e repete", () => {
    s().set({ selection: [nome()] });
    s().copy(); s().paste(); s().paste();
    expect(names(a)).toHaveLength(4);
    expect(new Set(names(a)).size).toBe(4);
  });
  it("cola o atributo na entidade selecionada", () => {
    s().set({ selection: [nome()] });
    s().copy();
    s().set({ selection: [b] });
    s().paste();
    expect(names(b)).toEqual(["id", "nome"]);
    expect(names(a)).toEqual(["id", "nome"]);
  });
  it("avisa quando o dono do atributo não existe mais", () => {
    s().set({ selection: [nome()] });
    s().copy();
    s().set({ selection: [a] });
    s().remove(); s().paste();
    expect(s().toast?.tone).toBe("error");
  });
  it("copia a entidade com os atributos", () => {
    s().set({ selection: [a] });
    s().copy(); s().paste();
    expect(names(s().selection[0])).toEqual(["id", "nome"]);
  });
  it("desfazer mantém a seleção do que ainda existe", () => {
    s().conceptual((m) => ({ ...m, nodes: m.nodes.map((n) => (n.id === a ? { ...n, x: 999 } : n)) }));
    s().set({ selection: [a] });
    s().undo();
    expect(s().selection).toEqual([a]);
    s().redo();
    expect(s().selection).toEqual([a]);
  });
});
