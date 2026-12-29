import { z } from "zod";

/*
 * Formato que a IA preenche: só nomes, sem ids nem posições. Todos os campos são obrigatórios
 * porque os provedores tratam campos opcionais de maneiras diferentes.
 */
const CARD = ["(0,1)", "(1,1)", "(0,n)", "(1,n)"] as const;

const attribute = z.strictObject({
  name: z.string().describe("Nome curto, sem espaços. Ex.: data_nascimento"),
  type: z.string().describe("Domínio em português, como Texto(80), Inteiro, Número(10,2), Data. Vazio se não der para saber."),
  identifier: z.boolean().describe("true se identifica a entidade"),
  optional: z.boolean(),
  multivalued: z.boolean().describe("true se a mesma ocorrência pode ter vários valores"),
  components: z.array(z.string()).describe("Partes de um atributo composto; vazio se for simples"),
});

const assumptions = z.array(z.string()).describe("Em português: o que as regras não diziam e você precisou supor, uma frase por item. Vazio se nada.");

export const conceptualSpec = z.strictObject({
  entities: z.array(z.strictObject({ name: z.string(), attributes: z.array(attribute) })),
  relationships: z.array(z.strictObject({
    name: z.string().describe("Verbo que liga as entidades. Ex.: possui"),
    associative: z.boolean().describe("true para entidade associativa: um relacionamento N:N que também participa de outros relacionamentos"),
    participants: z.array(z.strictObject({
      entity: z.string().describe("Nome de uma entidade ou de um relacionamento associativo"),
      cardinality: z.enum(CARD).describe("Leitura cruzada: quantas ocorrências DESTA entidade se ligam a UMA ocorrência do outro lado"),
      role: z.string().describe("Papel, necessário em autorrelacionamento. Ex.: supervisor. Senão, vazio"),
      weak: z.boolean().describe("true se esta é uma entidade fraca, identificada pela entidade do outro lado"),
    })).describe("Duas ou mais participações"),
    attributes: z.array(attribute),
  })),
  specializations: z.array(z.strictObject({
    parent: z.string(),
    children: z.array(z.string()),
    total: z.boolean().describe("true se toda ocorrência do pai pertence a algum filho"),
    exclusive: z.boolean().describe("true se pertence a no máximo um filho"),
  })),
  assumptions,
});

export const logicalSpec = z.strictObject({
  tables: z.array(z.strictObject({
    name: z.string().describe("Sem espaços nem acentos"),
    fields: z.array(z.strictObject({
      name: z.string().describe("Sem espaços nem acentos"),
      type: z.string().describe("Tipo SQL: INT, BIGINT, VARCHAR(80), CHAR(11), DECIMAL(10,2), DATE, TIMESTAMP, BOOLEAN, TEXT"),
      primaryKey: z.boolean(),
      notNull: z.boolean(),
      unique: z.boolean().describe("true só se este campo, sozinho, não se repete"),
      autoIncrement: z.boolean(),
    })),
    uniqueKeys: z.array(z.array(z.string())).describe("Combinações de dois ou mais campos que não se repetem"),
  })),
  foreignKeys: z.array(z.strictObject({
    table: z.string().describe("Tabela que contém a chave estrangeira"),
    fields: z.array(z.string()),
    refTable: z.string(),
    refFields: z.array(z.string()).describe("Chave primária ou única da tabela referenciada, na mesma ordem de fields"),
    onDelete: z.enum(["NO ACTION", "CASCADE", "SET NULL"]),
    childRequired: z.boolean().describe("true se cada linha referenciada tem ao menos uma linha aqui"),
  })),
  assumptions,
});

export type ConceptualSpec = z.infer<typeof conceptualSpec>;
export type LogicalSpec = z.infer<typeof logicalSpec>;
export type Target = "conceptual" | "logical";
