import { McpServer } from "@modelcontextprotocol/server";
import type { ConceptualModel, LogicalModel } from "../types";
import { buildConceptual, buildLogical, type Built } from "./build";
import { conceptualSpec, logicalSpec } from "./spec";

export type Draft =
  | { kind: "conceptual"; model: ConceptualModel; assumptions: string[] }
  | { kind: "logical"; model: LogicalModel; assumptions: string[] };

export const TOOL = { conceptual: "criar_modelo_conceitual", logical: "criar_modelo_logico" } as const;

const INSTRUCTIONS = `Você transforma regras de negócio em modelos de banco de dados, em português, na notação do brModelo (Peter Chen/Heuser).

Como ler as regras:
- Elas podem vir em tópicos ou como texto corrido. No texto corrido, leia até o fim antes de modelar, use tudo o que ele diz sobre dados, quantidades e obrigatoriedade, e deixe de fora o que é só contexto (história da empresa, objetivos, telas, tecnologia). Se dois trechos se contradizem, siga o mais específico e registre em assumptions.
- Substantivos com dados próprios viram entidades; verbos entre eles viram relacionamentos; características viram atributos.
- Termos diferentes para a mesma coisa (usuário e pessoa, por exemplo) são uma entidade só, com o nome mais usado nas regras.
- Regras sobre o mesmo par de entidades descrevem lados do mesmo relacionamento: junte-as.
- Modele o que as regras dizem. Acrescente só o mínimo para o modelo funcionar: um identificador por entidade e os atributos óbvios do que foi citado (nome, rua, cidade). Não invente entidades.
- Quando a regra não disser o mínimo ou o máximo, escolha o mais comum e registre em assumptions.

Cardinalidade no modelo conceitual: use sempre a leitura cruzada. O par ao lado de uma entidade diz quantas ocorrências DELA se ligam a UMA ocorrência do outro lado. Para saber com quantos B um A se relaciona, leia o par que está ao lado de B, não o que está ao lado de A.
Exemplo: "usuário tem um endereço" e "um endereço pode ser usado por mais de um usuário" viram um relacionamento em que Endereco leva (1,1), pois cada usuário tem um endereço, e Usuario leva (0,n), pois cada endereço serve a vários usuários.

Nomes: entidades no singular e com inicial maiúscula; atributos e campos em minúsculas, com _ entre as palavras.

No modelo lógico: N:N vira tabela com chave primária composta pelas chaves estrangeiras; 1:N vira chave estrangeira no lado N; 1:1 vira chave estrangeira única. Uma chave estrangeira tem o mesmo tipo da chave que referencia.

Envie o modelo completo em uma única chamada da ferramenta. Se ela apontar erros, corrija todos e chame de novo com o modelo completo.`;

/** Servidor MCP do modelador. `deliver` recebe cada modelo válido e devolve o texto de resposta à IA. */
export function createModelServer(deliver: (d: Draft) => string): McpServer {
  const server = new McpServer({ name: "modelador", title: "Modelador de banco de dados", version: "1.0.0" }, { instructions: INSTRUCTIONS });
  const reply = <T>({ model, errors }: Built<T>, ok: (model: T) => string) => errors.length
    ? { isError: true, content: [{ type: "text" as const, text: `O modelo não foi criado. Corrija e envie de novo, completo:\n${errors.map((e) => `- ${e}`).join("\n")}` }] }
    : { content: [{ type: "text" as const, text: ok(model) }] };
  const annotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  server.registerTool(TOOL.conceptual, {
    title: "Criar modelo conceitual", annotations, inputSchema: conceptualSpec,
    description: "Cria o modelo conceitual (entidades, relacionamentos, atributos e especializações) a partir das regras de negócio. Recebe o modelo completo, confere se é consistente e desenha o diagrama. As cardinalidades seguem a leitura cruzada: se um cliente faz vários pedidos e cada pedido é de um só cliente, Pedido leva (0,n) e Cliente leva (1,1).",
  }, async (spec) => reply(buildConceptual(spec), (model) => deliver({ kind: "conceptual", model, assumptions: spec.assumptions })));

  server.registerTool(TOOL.logical, {
    title: "Criar modelo lógico", annotations, inputSchema: logicalSpec,
    description: "Cria o modelo lógico (tabelas, campos, chaves primárias, únicas e estrangeiras) a partir das regras de negócio. Recebe o modelo completo, confere se é consistente e desenha o diagrama.",
  }, async (spec) => reply(buildLogical(spec), (model) => deliver({ kind: "logical", model, assumptions: spec.assumptions })));
  return server;
}
