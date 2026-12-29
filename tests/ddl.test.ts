import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { cascadeConflicts, defaultPhysical, DIALECTS, generateDDL, mapType } from "@/lib/ddl";
import { emptyLogical, makeField, makeFk, makeTable } from "@/lib/logical";
import type { LogicalModel, RefAction } from "@/lib/types";
import { Diagram } from "./helpers";

function store(): LogicalModel {
  const d = new Diagram();
  const c = d.entity("Cliente", "*codigo", "nome", "email?");
  const o = d.entity("Order", "data_emissao");
  const p = d.entity("Produto", "*codigo", "preço");
  d.attrs(c, { name: "telefone", max: null });
  d.rel("Faz", [[c, "(1,1)"], [o, "(0,n)"]]);
  d.assoc("Item", [[o, "(0,n)"], [p, "(1,n)"]], "quantidade");
  const f = d.entity("Fisica", "*cpf"), j = d.entity("Juridica", "*cnpj");
  d.spec(c, [f, j]);
  d.rel("Indica", [[c, "(0,1)", { role: "padrinho" }], [c, "(0,n)"]]);
  const m = d.convert().model;
  m.tables[0].notes = "Clientes da loja d'água\nsegunda linha";
  return m;
}

describe("DDL", () => {
  it.each(DIALECTS.map((d) => d.id))("%s: gera todas as tabelas e chaves", (dialect) => {
    const m = store();
    const sql = generateDDL(m, { ...defaultPhysical(), dialect, drop: true });
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(m.tables.length);
    expect(sql.match(/FOREIGN KEY/g)).toHaveLength(m.foreignKeys.length);
    expect(sql).not.toMatch(/undefined|\?\?/);
  });

  it("SQLite executa o script e aplica a integridade referencial", () => {
    const db = new DatabaseSync(":memory:");
    const sql = generateDDL(store(), { ...defaultPhysical(), dialect: "sqlite", drop: true });
    db.exec(sql);
    db.exec(sql); // o DROP permite reexecutar
    db.exec("INSERT INTO Cliente (codigo, nome) VALUES (1, 'Ana')");
    expect(() => db.exec("INSERT INTO Fisica (codigo, cpf) VALUES (99, 'x')")).toThrow(/FOREIGN KEY/);
    db.exec("INSERT INTO Fisica (codigo, cpf) VALUES (1, 'x')");
    db.exec("DELETE FROM Cliente");
    expect(db.prepare("SELECT count(*) AS n FROM Fisica").get()!.n).toBe(0);
  });

  it("cita palavras reservadas e nomes especiais no estilo do SGBD", () => {
    const m = emptyLogical();
    const t = makeTable("order", 0, 0);
    t.fields.push(makeField({ name: "nome completo", type: "INT", pk: true }));
    m.tables.push(t);
    const gen = (dialect: "postgresql" | "mysql" | "sqlserver") => generateDDL(m, { ...defaultPhysical(), dialect });
    expect(gen("postgresql")).toContain('CREATE TABLE "order" (\n    "nome completo" INTEGER NOT NULL');
    expect(gen("mysql")).toContain("CREATE TABLE `order`");
    expect(gen("sqlserver")).toContain("[nome completo]");
  });

  it("aplica esquema e prefixo", () => {
    const sql = generateDDL(store(), { ...defaultPhysical(), schema: "loja", prefix: "tb_" });
    expect(sql).toContain("CREATE TABLE loja.tb_Cliente");
    expect(sql).toMatch(/REFERENCES loja\.tb_Cliente/);
  });

  it("mapeia tipos por SGBD e preserva os desconhecidos", () => {
    expect(mapType("VARCHAR(80)", "oracle")).toBe("VARCHAR2(80)");
    expect(mapType("BOOLEAN", "sqlserver")).toBe("BIT");
    expect(mapType("timestamp", "mysql")).toBe("DATETIME");
    expect(mapType("GEOMETRY(Point,4326)", "postgresql")).toBe("GEOMETRY(Point,4326)");
  });

  it("SQL Server: troca cascata múltipla e recursiva por NO ACTION", () => {
    const m = emptyLogical();
    const mk = (n: string) => { const t = makeTable(n, 0, 0); t.fields.push(makeField({ name: "id", type: "INT", pk: true })); m.tables.push(t); return t; };
    const [a, b, c, d] = ["A", "B", "C", "D"].map(mk);
    const fk = (x: typeof a, y: typeof a, onDelete: RefAction = "CASCADE") => {
      const f = makeFk({ tableId: x.id, fieldIds: [x.fields[0].id], refTableId: y.id, refFieldIds: [y.fields[0].id], onDelete });
      m.foreignKeys.push(f);
      return f.id;
    };
    fk(b, a); fk(c, a); fk(d, b);
    const second = fk(d, c), self = fk(a, a);
    fk(d, a, "NO ACTION");
    expect(cascadeConflicts(m)).toEqual(new Set([second, self]));
    expect(generateDDL(m, { ...defaultPhysical(), dialect: "sqlserver" }).match(/trocado por NO ACTION/g)).toHaveLength(2);
  });

  it("Oracle omite ações não suportadas", () => {
    const m = store();
    m.foreignKeys.forEach((f) => (f.onUpdate = "CASCADE"));
    const sql = generateDDL(m, { ...defaultPhysical(), dialect: "oracle" });
    expect(sql).not.toMatch(/ON UPDATE CASCADE;|ON DELETE RESTRICT/);
    expect(sql).toContain("foi omitido");
  });
});
