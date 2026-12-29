import { describe, expect, it } from "vitest";
import { toLogicalType } from "@/lib/convert";
import { validateLogical } from "@/lib/validate";
import { Diagram, summary } from "./helpers";

const errors = (m: Parameters<typeof validateLogical>[0]) => validateLogical(m).filter((i) => i.level === "error").map((i) => i.message);

describe("relacionamentos binários", () => {
  it("1:N leva a chave para o lado N, junto com os atributos do relacionamento", () => {
    const d = new Diagram();
    const c = d.entity("Cliente", "*codigo", "nome");
    const v = d.entity("Veiculo", "*placa");
    d.rel("Possui", [[c, "(1,1)"], [v, "(1,n)"]], "desde");
    const { model } = d.convert();
    expect(summary(model)).toEqual({
      tables: { Cliente: ["codigo PK", "nome NN"], Veiculo: ["placa PK", "desde NN", "Cliente_codigo NN"] },
      fks: ["Veiculo(Cliente_codigo) -> Cliente(codigo) RESTRICT"],
    });
    expect(model.foreignKeys[0].childMin).toBe(1);
  });

  it("lado 1 opcional gera FK que aceita nulo", () => {
    const d = new Diagram();
    const e = d.entity("Equipe", "*id"), m = d.entity("Mecanico", "*id");
    d.rel("Integra", [[e, "(0,1)"], [m, "(0,n)"]], "desde");
    expect(summary(d.convert().model)).toEqual({
      tables: { Equipe: ["id PK"], Mecanico: ["id PK", "desde", "Equipe_id"] },
      fks: ["Mecanico(Equipe_id) -> Equipe(id) SET NULL"],
    });
  });

  it("N:N cria tabela com chave composta sem perguntar", () => {
    const d = new Diagram();
    const a = d.entity("Aluno", "*matricula"), t = d.entity("Turma", "*id");
    d.rel("Cursa", [[a, "(0,n)"], [t, "(0,n)"]], "nota?");
    expect(d.questions()).toEqual([]);
    expect(summary(d.convert().model)).toEqual({
      tables: { Aluno: ["matricula PK"], Turma: ["id PK"], Cursa: ["Aluno_matricula PK", "Turma_id PK", "nota"] },
      fks: ["Cursa(Aluno_matricula) -> Aluno(matricula) CASCADE", "Cursa(Turma_id) -> Turma(id) CASCADE"],
    });
  });

  it("identificador no relacionamento N:N entra na chave", () => {
    const d = new Diagram();
    const a = d.entity("Medico", "*crm"), t = d.entity("Paciente", "*id");
    d.rel("Consulta", [[a, "(0,n)"], [t, "(0,n)"]], "*data");
    expect(summary(d.convert().model).tables.Consulta).toEqual(["Medico_crm PK", "Paciente_id PK", "data PK"]);
  });

  it("1:1 obrigatório recomenda fusão e absorve o lado opcional", () => {
    const d = new Diagram();
    const u = d.entity("Usuario", "*id", "nome"), e = d.entity("Endereco", "*id", "rua");
    const r = d.rel("Reside", [[e, "(0,1)"], [u, "(1,1)"]]);
    expect(summary(d.convert().model)).toEqual({ tables: { Usuario: ["id PK", "nome NN", "Endereco_id UQ", "rua"] }, fks: [] });
    // As alternativas também existem.
    expect(summary(d.convert({ [r]: "chave de \"Usuario\"" }).model)).toEqual({
      tables: { Usuario: ["id PK", "nome NN"], Endereco: ["id PK", "rua NN", "Usuario_id NN UQ"] },
      fks: ["Endereco(Usuario_id) -> Usuario(id) RESTRICT"],
    });
    expect(summary(d.convert({ [r]: "table" }).model).tables.Reside).toEqual(["Endereco_id PK", "Usuario_id NN UQ"]);
  });

  it("1:1 opcional dos dois lados não oferece fusão", () => {
    const d = new Diagram();
    const a = d.entity("A", "*id"), b = d.entity("B", "*id");
    d.rel("R", [[a, "(0,1)"], [b, "(0,1)"]]);
    expect(d.questions()[0].options.some((o) => o.id.startsWith("merge"))).toBe(false);
  });

  it("autorrelacionamento 1:N vira FK recursiva com o nome do papel", () => {
    const d = new Diagram();
    const e = d.entity("Empregado", "*id");
    d.rel("Supervisiona", [[e, "(0,1)", { role: "supervisor" }], [e, "(0,n)"]]);
    expect(summary(d.convert().model)).toEqual({
      tables: { Empregado: ["id PK", "supervisor_id"] }, fks: ["Empregado(supervisor_id) -> Empregado(id) SET NULL"],
    });
  });

  it("autorrelacionamento N:N distingue as duas chaves", () => {
    const d = new Diagram();
    const p = d.entity("Produto", "*id");
    d.rel("Compoe", [[p, "(0,n)"], [p, "(0,n)"]]);
    expect(summary(d.convert().model).tables.Compoe).toEqual(["Produto_id PK", "Produto_2_id PK"]);
  });

  it("dois relacionamentos entre as mesmas entidades geram campos com nomes próprios", () => {
    const d = new Diagram();
    const a = d.entity("Pessoa", "*id"), c = d.entity("Cidade", "*id");
    d.rel("Nasce", [[c, "(1,1)"], [a, "(0,n)"]]);
    d.rel("Mora", [[c, "(1,1)"], [a, "(0,n)"]]);
    expect(summary(d.convert().model).tables.Pessoa).toEqual(["id PK", "Nasce_id NN", "Mora_id NN"]);
  });

  it("ternário N:N:N usa as três chaves; com um lado 1, só as duas N", () => {
    const d = new Diagram();
    const a = d.entity("Medico", "*id"), b = d.entity("Paciente", "*id"), c = d.entity("Sala", "*id");
    d.rel("Usa", [[a, "(0,n)"], [b, "(0,n)"], [c, "(0,n)"]]);
    d.rel("Reserva", [[a, "(0,n)"], [b, "(0,n)"], [c, "(0,1)"]]);
    const { tables } = summary(d.convert().model);
    expect(tables.Usa).toEqual(["Medico_id PK", "Paciente_id PK", "Sala_id PK"]);
    expect(tables.Reserva).toEqual(["Medico_id PK", "Paciente_id PK", "Sala_id NN"]);
  });
});

describe("entidades fracas e associativas", () => {
  it("entidade fraca tem chave composta pela dona, inclusive em cadeia", () => {
    const d = new Diagram();
    // Declaradas fora de ordem para exercitar a resolução de dependências.
    const item = d.entity("Item", "*seq");
    const ped = d.entity("Pedido", "*num");
    const loja = d.entity("Loja", "*id");
    d.rel("Tem", [[ped, "(1,1)"], [item, "(1,n)", { weak: true }]]);
    d.rel("Faz", [[loja, "(1,1)"], [ped, "(0,n)", { weak: true }]]);
    expect(summary(d.convert().model)).toEqual({
      tables: { Item: ["Pedido_Loja_id PK", "Pedido_num PK", "seq PK"], Pedido: ["Loja_id PK", "num PK"], Loja: ["id PK"] },
      fks: ["Item(Pedido_Loja_id,Pedido_num) -> Pedido(Loja_id,num) CASCADE", "Pedido(Loja_id) -> Loja(id) CASCADE"],
    });
  });

  it("associativa pode participar de outro relacionamento", () => {
    const d = new Diagram();
    const m = d.entity("Medico", "*crm"), p = d.entity("Paciente", "*id"), r = d.entity("Remedio", "*id");
    const c = d.assoc("Consulta", [[m, "(0,n)"], [p, "(0,n)"]], "data");
    d.rel("Prescreve", [[c, "(0,n)"], [r, "(0,n)"]]);
    const s = summary(d.convert().model);
    expect(s.tables.Consulta).toEqual(["Medico_crm PK", "Paciente_id PK", "data NN"]);
    expect(s.tables.Prescreve).toEqual(["Consulta_Medico_crm PK", "Consulta_Paciente_id PK", "Remedio_id PK"]);
    expect(s.fks).toContain("Prescreve(Consulta_Medico_crm,Consulta_Paciente_id) -> Consulta(Medico_crm,Paciente_id) CASCADE");
  });
});

describe("atributos", () => {
  it("composto vira um campo por componente; multivalorado vira tabela", () => {
    const d = new Diagram();
    const c = d.entity("Cliente", "*codigo");
    const [end] = d.attrs(c, "endereço");
    d.attrs(end, "rua", "número?");
    const [tel] = d.attrs(c, { name: "telefone", max: null });
    expect(summary(d.convert().model)).toEqual({
      tables: { Cliente: ["codigo PK", "endereco_rua NN", "endereco_numero"], Cliente_telefone: ["Cliente_codigo PK", "telefone PK"] },
      fks: ["Cliente_telefone(Cliente_codigo) -> Cliente(codigo) CASCADE"],
    });
    expect(summary(d.convert({ [end]: "single" }).model).tables.Cliente).toEqual(["codigo PK", "endereco NN"]);
    expect(summary(d.convert({ [tel]: "single" }).model).tables.Cliente).toContain("telefone NN");
  });

  it("multivalorado limitado pode virar campos numerados", () => {
    const d = new Diagram();
    const c = d.entity("Cliente", "*id");
    const [t] = d.attrs(c, { name: "fone", max: 3 });
    expect(summary(d.convert({ [t]: "columns" }).model).tables.Cliente).toEqual(["id PK", "fone_1 NN", "fone_2", "fone_3"]);
  });

  it("multivalorado composto sem identificador recebe sequencial", () => {
    const d = new Diagram();
    const c = d.entity("Cliente", "*id");
    const [t] = d.attrs(c, { name: "contato", max: null });
    d.attrs(t, "nome", "ramal");
    expect(summary(d.convert().model).tables.Cliente_contato).toEqual(["Cliente_id PK", "sequencia PK", "nome NN", "ramal NN"]);
  });

  it("entidade sem identificador recebe chave artificial e aviso", () => {
    const d = new Diagram();
    d.entity("Peça", "nome");
    const { model, warnings } = d.convert();
    expect(summary(model).tables.Peca).toEqual(["id_peca PK", "nome NN"]);
    expect(model.tables[0].fields[0].autoIncrement).toBe(true);
    expect(warnings[0]).toContain("id_peca");
  });

  it("deduz tipos por domínio informado ou pelo nome", () => {
    const t = (name: string, type = "", infer = true) => toLogicalType({ name, type, identifier: false }, infer);
    expect(t("x", "Texto(80)")).toBe("VARCHAR(80)");
    expect(t("x", "Número(8,2)")).toBe("DECIMAL(8,2)");
    expect(t("x", "varchar(10)")).toBe("VARCHAR(10)");
    expect(t("x", "varchar()")).toBe("VARCHAR(255)");
    expect(t("data_emissao")).toBe("DATE");
    expect(t("preço")).toBe("DECIMAL(10,2)");
    expect(t("data_emissao", "", false)).toBe("VARCHAR(255)");
  });
});

describe("especialização e união", () => {
  const base = (extra = {}) => {
    const d = new Diagram();
    const p = d.entity("Pessoa", "*id", "nome");
    const f = d.entity("Fisica", "*cpf"), j = d.entity("Juridica", "cnpj");
    const s = d.spec(p, [f, j], extra);
    return { d, p, f, j, s };
  };

  it("uma tabela por entidade herda a chave", () => {
    const { d } = base();
    expect(summary(d.convert().model)).toEqual({
      tables: { Pessoa: ["id PK", "nome NN"], Fisica: ["id PK", "cpf NN UQ"], Juridica: ["id PK", "cnpj NN"] },
      fks: ["Fisica(id) -> Pessoa(id) CASCADE", "Juridica(id) -> Pessoa(id) CASCADE"],
    });
  });

  it("tabela única ganha discriminador e campos opcionais; relacionamentos seguem para ela", () => {
    const { d, f, s } = base({ total: true });
    const c = d.entity("Carteira", "*num");
    d.rel("Tem", [[f, "(1,1)"], [c, "(0,n)"]]);
    expect(summary(d.convert({ [s]: "single" }).model)).toEqual({
      tables: { Pessoa: ["id PK", "nome NN", "cpf UQ", "cnpj", "tipo_pessoa NN"], Carteira: ["num PK", "Pessoa_id NN"] },
      fks: ["Carteira(Pessoa_id) -> Pessoa(id) RESTRICT"],
    });
  });

  it("não exclusiva em tabela única usa um indicador por especializada", () => {
    const { d, s } = base({ exclusive: false });
    expect(summary(d.convert({ [s]: "single" }).model).tables.Pessoa.slice(-2)).toEqual(["eh_fisica NN", "eh_juridica NN"]);
  });

  it("só especializadas: copia os campos e replica os relacionamentos da genérica", () => {
    const { d, p, s } = base({ total: true });
    const c = d.entity("Conta", "*num"), g = d.entity("Grupo", "*id");
    d.rel("Tem", [[p, "(1,1)"], [c, "(0,n)"]]);
    d.rel("Participa", [[p, "(0,n)"], [g, "(0,n)"]]);
    const { model } = d.convert({ [s]: "childrenOnly" });
    const r = summary(model);
    expect(r.tables.Pessoa).toBeUndefined();
    expect(r.tables.Fisica).toEqual(["id PK", "nome NN", "cpf NN UQ"]);
    expect(r.tables.Conta).toEqual(["num PK", "Fisica_id", "Juridica_id"]);
    expect(Object.keys(r.tables)).toEqual(expect.arrayContaining(["Participa_Fisica", "Participa_Juridica"]));
    expect(errors(model)).toEqual([]);
  });

  it("hierarquia em vários níveis propaga a chave até o fim", () => {
    const { d, f } = base();
    const e = d.entity("Estudante", "ra");
    d.spec(f, [e]);
    expect(summary(d.convert().model).fks).toContain("Estudante(id) -> Fisica(id) CASCADE");
  });

  it("união: as origens recebem a chave da entidade união", () => {
    const d = new Diagram();
    const p = d.entity("Pessoa", "*cpf"), e = d.entity("Empresa", "*cnpj"), o = d.entity("Proprietario");
    const u = d.union(o, [p, e]);
    expect(summary(d.convert().model)).toEqual({
      tables: { Pessoa: ["cpf PK", "id_proprietario UQ"], Empresa: ["cnpj PK", "id_proprietario UQ"], Proprietario: ["id_proprietario PK"] },
      fks: ["Empresa(id_proprietario) -> Proprietario(id_proprietario) SET NULL", "Pessoa(id_proprietario) -> Proprietario(id_proprietario) SET NULL"],
    });
    expect(summary(d.convert({ [u]: "keysInUnion" }).model).tables.Proprietario).toEqual(["id_proprietario PK", "Pessoa_cpf UQ", "Empresa_cnpj UQ"]);
  });
});

describe("robustez", () => {
  it("diagramas mal formados geram avisos, não exceções", () => {
    const d = new Diagram();
    const a = d.entity("A", "*id");
    d.rel("Solto", [[a, "(1,1)"]]);
    d.spec(a, []);
    d.union(a, []);
    const { model, warnings } = d.convert();
    expect(model.tables).toHaveLength(1);
    expect(warnings).toHaveLength(3);
  });

  it("nomes repetidos são diferenciados e tabelas não se sobrepõem", () => {
    const d = new Diagram();
    const a = d.entity("A", "*id"), b = d.entity("B", "*id"), c = d.entity("C", "*id");
    d.assoc("Item", [[a, "(0,n)"], [b, "(0,n)"]]);
    d.assoc("Item", [[a, "(0,n)"], [c, "(0,n)"]]);
    const { model } = d.convert();
    expect(model.tables.map((t) => t.name)).toEqual(expect.arrayContaining(["Item", "Item_2"]));
    expect(errors(model)).toEqual([]);
  });

  it("toda combinação de respostas produz um modelo lógico válido", () => {
    const d = new Diagram();
    const p = d.entity("Pessoa", "*id"), f = d.entity("Fisica", "*cpf"), j = d.entity("Juridica");
    const e = d.entity("Endereco", "*id", "rua"), c = d.entity("Conta", "*num"), dep = d.entity("Dependente", "*seq");
    d.attrs(p, { name: "fone", max: null });
    d.spec(p, [f, j], { total: true });
    d.rel("Mora", [[e, "(1,1)"], [c, "(1,1)"]]);
    d.rel("Tem", [[p, "(0,1)"], [c, "(0,n)"]], "desde");
    d.rel("Chefia", [[j, "(0,1)"], [f, "(0,1)"]]);
    d.rel("DependeDe", [[f, "(1,1)"], [dep, "(0,n)", { weak: true }]]);
    const qs = d.questions();
    let combos: Record<string, string>[] = [{}];
    for (const q of qs) combos = combos.flatMap((x) => q.options.map((o) => ({ ...x, [q.id]: o.id })));
    expect(combos.length).toBeGreaterThan(100);
    for (const x of combos) {
      const { model } = d.convert(x);
      expect(errors(model), JSON.stringify(x)).toEqual([]);
      expect(model.tables.every((t) => t.fields.some((q) => q.pk))).toBe(true);
    }
  });
});
