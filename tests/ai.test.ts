import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { GET as draftRoute } from "@/app/api/drafts/[id]/route";
import { POST as generateRoute } from "@/app/api/generate/route";
import { POST as mcpRoute } from "@/app/api/mcp/route";
import { GET as configuredRoute, POST as modelsRoute } from "@/app/api/models/route";
import { buildConceptual, buildLogical } from "@/lib/ai/build";
import type { ConceptualSpec, LogicalSpec } from "@/lib/ai/spec";
import { attributesOf, cardText } from "@/lib/conceptual";
import { convert, defaultOptions, planConversion } from "@/lib/convert";
import { generateDDL } from "@/lib/ddl";
import { intersects, nodeBounds } from "@/lib/geometry";
import { defaultPhysical } from "@/lib/ddl";
import { newProject, parseProject } from "@/lib/project";
import type { ConceptualModel } from "@/lib/types";
import { fakeProviders } from "./fakeProviders";

const attr = (name: string, more = {}) => ({ name, type: "", identifier: false, optional: false, multivalued: false, components: [], ...more });
const id = attr("id", { type: "Inteiro", identifier: true });
const part = (entity: string, cardinality: "(0,1)" | "(1,1)" | "(0,n)" | "(1,n)", more = {}) => ({ entity, cardinality, role: "", weak: false, ...more });
const usuarioEndereco: ConceptualSpec = {
  entities: [{ name: "Usuario", attributes: [id, attr("nome")] }, { name: "Endereco", attributes: [id, attr("rua")] }],
  relationships: [{ name: "possui", associative: false, participants: [part("Usuario", "(0,n)"), part("Endereco", "(1,1)")], attributes: [] }],
  specializations: [], assumptions: ["Todo usuário tem endereço."],
};
const field = (name: string, more = {}) => ({ name, type: "INT", primaryKey: false, notNull: true, unique: false, autoIncrement: false, ...more });
const logico: LogicalSpec = {
  tables: [
    { name: "endereco", fields: [field("id", { primaryKey: true })], uniqueKeys: [] },
    { name: "usuario", fields: [field("id", { primaryKey: true }), field("endereco_id")], uniqueKeys: [] },
  ],
  foreignKeys: [{ table: "usuario", fields: ["endereco_id"], refTable: "endereco", refFields: ["id"], onDelete: "NO ACTION", childRequired: false }],
  assumptions: [],
};
const overlaps = (m: ConceptualModel) => {
  const boxes = m.nodes.map((n) => ({ n, b: nodeBounds(m, n) }));
  return boxes.flatMap((a, i) => boxes.slice(i + 1).filter((c) => intersects(a.b, c.b)).map((c) => `${"name" in a.n ? a.n.name : a.n.kind} x ${"name" in c.n ? c.n.name : c.n.kind}`));
};

describe("montagem do modelo", () => {
  it("cria o conceitual e ele converte com a FK do lado certo", () => {
    const { model, errors } = buildConceptual(usuarioEndereco);
    expect(errors).toEqual([]);
    const sql = generateDDL(convert(model, defaultOptions(planConversion(model))).model, { ...defaultPhysical(), comments: false }, "t");
    expect(sql).toMatch(/ALTER TABLE Usuario[\s\S]*REFERENCES Endereco/i);
  });
  it("aponta nomes que não existem e a falta de identificador", () => {
    const bad = { ...usuarioEndereco, relationships: [{ ...usuarioEndereco.relationships[0], participants: [part("Usuario", "(0,n)"), part("Casa", "(1,1)")] }] };
    expect(buildConceptual(bad).errors.join()).toContain('"Casa" não foi declarada');
    expect(buildConceptual({ ...usuarioEndereco, entities: [{ name: "Usuario", attributes: [] }, usuarioEndereco.entities[1]] }).errors.join()).toContain("identificador");
  });
  it("aceita composto, multivalorado, papel, associativa e especialização, sem sobreposição", () => {
    const E = (name: string, ...a: string[]) => ({ name, attributes: [id, ...a.map((x) => attr(x))] });
    const big: ConceptualSpec = {
      entities: [
        { name: "Cliente", attributes: [id, attr("telefone", { multivalued: true }), attr("endereco", { components: ["rua", "cidade", "cep"] })] },
        { name: "PessoaFisica", attributes: [attr("cpf", { identifier: true })] }, { name: "PessoaJuridica", attributes: [attr("cnpj", { identifier: true })] },
        E("Pedido", "data", "status"), E("Produto", "nome", "preco"), E("Categoria", "nome"), E("Fornecedor", "razao_social"), E("Funcionario", "nome", "cargo"), E("Entrega", "data_prevista"), E("ConfiguracaoDeNotificacaoDoCliente", "canal"),
      ],
      relationships: [
        { name: "realiza", associative: false, participants: [part("Cliente", "(1,1)"), part("Pedido", "(0,n)")], attributes: [] },
        { name: "Item", associative: true, participants: [part("Pedido", "(0,n)"), part("Produto", "(1,n)")], attributes: [attr("quantidade"), attr("valor_unitario")] },
        { name: "classifica", associative: false, participants: [part("Categoria", "(1,1)"), part("Produto", "(0,n)")], attributes: [] },
        { name: "fornece", associative: false, participants: [part("Fornecedor", "(1,n)"), part("Produto", "(0,n)")], attributes: [attr("prazo")] },
        { name: "supervisiona", associative: false, participants: [part("Funcionario", "(0,1)", { role: "supervisor" }), part("Funcionario", "(0,n)", { role: "supervisionado" })], attributes: [] },
        { name: "atende", associative: false, participants: [part("Funcionario", "(1,1)"), part("Pedido", "(0,n)")], attributes: [] },
        { name: "gera", associative: false, participants: [part("Item", "(1,n)"), part("Entrega", "(0,1)")], attributes: [] },
        { name: "configura", associative: false, participants: [part("Cliente", "(1,1)"), part("ConfiguracaoDeNotificacaoDoCliente", "(0,1)")], attributes: [] },
      ],
      specializations: [{ parent: "Cliente", children: ["PessoaFisica", "PessoaJuridica"], total: true, exclusive: true }], assumptions: [],
    };
    const { model, errors } = buildConceptual(big);
    expect(errors).toEqual([]);
    expect(overlaps(model)).toEqual([]);
    const cliente = model.nodes.find((n) => "name" in n && n.name === "Cliente")!;
    const spec = model.nodes.find((n) => n.kind === "specialization")!;
    expect(spec.y).toBeGreaterThan(cliente.y);
    const line = { x: (spec as { x: number }).x + 20, y: cliente.y + 58, w: 1, h: spec.y - cliente.y - 58 };
    expect(model.nodes.filter((n) => n.kind === "attribute" && intersects(line, nodeBounds(model, n)))).toEqual([]);
    expect(attributesOf(model, attributesOf(model, cliente.id).find((a) => a.name === "endereco")!.id)).toHaveLength(3);
    expect(model.links.map((l) => cardText(l.card))).toContain("(0,1)");
  });
  it("cria o lógico e aponta FK inválida", () => {
    expect(buildLogical(logico).errors).toEqual([]);
    expect(buildLogical({ ...logico, foreignKeys: [{ ...logico.foreignKeys[0], fields: ["x"] }] }).errors.join()).toContain('"x" não existe');
  });
  it("guarda as regras no projeto e abre projetos antigos sem elas", () => {
    const p = { ...newProject(), rules: [{ id: "a", text: "Regra" }] };
    expect(parseProject(JSON.stringify(p)).rules).toEqual(p.rules);
    const { rules: _, ...old } = p;
    expect(parseProject(JSON.stringify(old)).rules).toEqual([]);
  });
});

const post = (url: string, body: unknown, headers = {}) => new Request(`http://app.local${url}`, { method: "POST", headers: { host: "app.local", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
let fake: Awaited<ReturnType<typeof fakeProviders>>;
const start = async (...answers: unknown[]) => {
  fake = await fakeProviders(answers);
  vi.stubEnv("ANTHROPIC_BASE_URL", fake.url);
  vi.stubEnv("OPENAI_BASE_URL", `${fake.url}/v1`);
  vi.stubEnv("GOOGLE_GEMINI_BASE_URL", fake.url);
  vi.stubEnv("COMPATIBLE_BASE_URL", `${fake.url}/v1`);
};
beforeEach(() => { for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "COMPATIBLE_API_KEY"]) vi.stubEnv(k, ""); });
afterEach(async () => { vi.unstubAllEnvs(); await fake?.close(); });

const invalid = { ...usuarioEndereco, relationships: [{ ...usuarioEndereco.relationships[0], participants: [part("Usuario", "(0,n)"), part("Casa", "(1,1)")] }] };
const ask = { model: "claude-opus-5-6", apiKey: "chave-secreta", target: "conceptual", rules: ["Usuário tem um endereço"] };

describe("geração com cada provedor (APIs simuladas)", () => {
  for (const provider of ["anthropic", "openai", "gemini", "compatible"]) {
    it(`${provider}: devolve o erro da ferramenta à IA e aceita a correção`, async () => {
      await start(invalid, usuarioEndereco);
      const res = await generateRoute(post("/api/generate", { ...ask, provider }));
      const out = await res.json();
      expect(out.error).toBeUndefined();
      expect(out).toMatchObject({ kind: "conceptual", assumptions: ["Todo usuário tem endereço."] });
      expect(fake.seen).toHaveLength(2);
      const [first, second] = fake.seen.map((s) => JSON.stringify(s.body));
      expect(first).toContain("1. Usuário tem um endereço");
      expect(first).toContain("Heuser");
      expect(first).not.toContain("$schema");
      expect(second).toContain("não foi declarada");
      expect(JSON.stringify(fake.seen[0].headers)).toContain("chave-secreta");
    });
  }
  it("gera o lógico", async () => {
    await start(logico);
    const out = await (await generateRoute(post("/api/generate", { ...ask, provider: "openai", target: "logical" }))).json();
    expect(out.kind).toBe("logical");
    expect(out.model.foreignKeys).toHaveLength(1);
  });
  it("argumentos fora do formato voltam como erro, e desiste depois de quatro tentativas", async () => {
    await start({ entities: "nada" });
    const res = await generateRoute(post("/api/generate", { ...ask, provider: "openai" }));
    expect((await res.json()).error.code).toBe("invalid_model");
    expect(fake.seen).toHaveLength(4);
  });
  it("chave recusada: mensagem clara e sem a chave", async () => {
    await start(usuarioEndereco);
    for (const provider of ["anthropic", "openai", "gemini", "compatible"]) {
      const res = await generateRoute(post("/api/generate", { ...ask, provider, apiKey: "chave-ruim" }));
      const text = await res.text();
      expect(res.status, provider).toBe(401);
      expect(text).toContain("bad_key");
      expect(text).not.toContain("chave-ruim");
    }
  });
  it("texto corrido chega inteiro à IA, e o que passa do limite é recusado em vez de cortado", async () => {
    await start(usuarioEndereco);
    const text = `Somos uma escola.\n\n${"Cada usuário mora em um endereço. ".repeat(600)}FIM`;
    expect((await generateRoute(post("/api/generate", { ...ask, provider: "gemini", rules: [text] }))).status).toBe(200);
    expect(JSON.stringify(fake.seen[0].body)).toContain(JSON.stringify(text).slice(1, -1));
    expect((await generateRoute(post("/api/generate", { ...ask, provider: "gemini", rules: ["x".repeat(30_001)] }))).status).toBe(400);
  });
  it("sem chave, sem regra e de outro site", async () => {
    await start(usuarioEndereco);
    expect((await generateRoute(post("/api/generate", { ...ask, provider: "gemini", apiKey: "" }))).status).toBe(401);
    expect((await generateRoute(post("/api/generate", { ...ask, provider: "openai", rules: [] }))).status).toBe(400);
    expect((await generateRoute(post("/api/generate", { ...ask, provider: "openai" }, { origin: "http://outro.site" }))).status).toBe(403);
    expect(fake.seen).toHaveLength(0);
  });
  it("lista modelos e diz o que está configurado sem mostrar a chave", async () => {
    await start();
    expect(await (await modelsRoute(post("/api/models", { provider: "openai", apiKey: "k" }))).json()).toEqual({ models: ["gpt-9"] });
    expect(await (await modelsRoute(post("/api/models", { provider: "gemini", apiKey: "k" }))).json()).toEqual({ models: ["gemini-x"] });
    vi.stubEnv("OPENAI_API_KEY", "segredo");
    const text = await (await configuredRoute()).text();
    expect(JSON.parse(text).configured).toMatchObject({ openai: true, gemini: false });
    expect(text).not.toContain("segredo");
  });
});

describe("servidor MCP em /api/mcp", () => {
  it("lista as ferramentas, recusa modelo inválido e entrega o link do modelo", async () => {
    const client = new Client({ name: "teste", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(new URL("http://app.local/api/mcp"), {
      fetch: async (url, init) => { const r = new Request(url, init); r.headers.set("host", "app.local"); return r.method === "POST" ? mcpRoute(r) : new Response(null, { status: 405 }); },
    }));
    expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["criar_modelo_conceitual", "criar_modelo_logico"]);
    // A leitura da cardinalidade precisa chegar à IA mesmo em clientes que ignoram as instruções gerais.
    const conceptual = (await client.listTools()).tools[0];
    for (const text of [client.getInstructions(), conceptual.description, JSON.stringify(conceptual.inputSchema)]) expect(text).toMatch(/leitura cruzada/i);
    const bad = await client.callTool({ name: "criar_modelo_conceitual", arguments: invalid });
    expect(bad.isError).toBe(true);
    const good = await client.callTool({ name: "criar_modelo_conceitual", arguments: usuarioEndereco });
    const link = JSON.stringify(good.content).match(/http:\/\/app\.local\/\?modelo=([\w-]+)/)!;
    const draft = await (await draftRoute(new Request("http://app.local"), { params: Promise.resolve({ id: link[1] }) })).json();
    expect(draft.kind).toBe("conceptual");
    expect((await draftRoute(new Request("http://app.local"), { params: Promise.resolve({ id: "x" }) })).status).toBe(404);
    await client.close();
  });
});
