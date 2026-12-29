/** Cardinalidade (mínima, máxima). `null` no máximo significa "n". */
export interface Cardinality {
  min: 0 | 1;
  max: 1 | null;
}

interface Box {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Entity extends Box {
  kind: "entity";
  name: string;
  notes: string;
}

export interface Relationship extends Box {
  kind: "relationship";
  name: string;
  notes: string;
}

/** Retângulo com um relacionamento dentro: participa de relações nos dois papéis. */
export interface Associative extends Box {
  kind: "associative";
  name: string;
  relName: string;
  notes: string;
}

/** `x`/`y` são o centro da bolinha. O dono pode ser entidade, relacionamento ou outro atributo (composto). */
export interface Attribute {
  kind: "attribute";
  id: string;
  ownerId: string;
  name: string;
  x: number;
  y: number;
  identifier: boolean;
  min: 0 | 1;
  /** `null` = n; maior que 1 = multivalorado. */
  max: number | null;
  type: string;
  notes: string;
}

export interface Specialization extends Box {
  kind: "specialization";
  parentId: string | null;
  childIds: string[];
  total: boolean;
  exclusive: boolean;
}

/** União (categoria): `resultId` é a entidade união; `sourceIds`, as entidades de origem. */
export interface Union extends Box {
  kind: "union";
  resultId: string | null;
  sourceIds: string[];
  total: boolean;
}

export interface Note extends Box {
  kind: "note";
  text: string;
}

export type ConceptualNode =
  | Entity
  | Relationship
  | Associative
  | Attribute
  | Specialization
  | Union
  | Note;

/**
 * Participação de `entityId` no relacionamento `relId`.
 * A cardinalidade é desenhada ao lado da entidade e segue a leitura do brModelo/Heuser:
 * quantas ocorrências de `entityId` se associam a UMA ocorrência do outro lado.
 */
export interface Link {
  id: string;
  relId: string;
  entityId: string;
  card: Cardinality;
  role: string;
  /** Relacionamento identificador: `entityId` é entidade fraca. */
  weak: boolean;
}

export interface ConceptualModel {
  nodes: ConceptualNode[];
  links: Link[];
}

export interface Field {
  id: string;
  name: string;
  type: string;
  pk: boolean;
  notNull: boolean;
  unique: boolean;
  autoIncrement: boolean;
  default: string;
  notes: string;
}

export interface UniqueKey {
  id: string;
  name: string;
  fieldIds: string[];
}

export interface Table {
  kind: "table";
  id: string;
  name: string;
  x: number;
  y: number;
  fields: Field[];
  uniques: UniqueKey[];
  notes: string;
}

export type RefAction = "" | "NO ACTION" | "RESTRICT" | "CASCADE" | "SET NULL" | "SET DEFAULT";

export interface ForeignKey {
  kind: "fk";
  id: string;
  name: string;
  tableId: string;
  fieldIds: string[];
  refTableId: string;
  refFieldIds: string[];
  onDelete: RefAction;
  onUpdate: RefAction;
  /** Mínimo de linhas da tabela filha para cada linha da tabela pai. */
  childMin: 0 | 1;
}

export interface LogicalModel {
  tables: Table[];
  foreignKeys: ForeignKey[];
  notes: Note[];
}

export type Dialect = "postgresql" | "mysql" | "sqlserver" | "oracle" | "sqlite" | "ansi";

export interface PhysicalOptions {
  dialect: Dialect;
  schema: string;
  prefix: string;
  drop: boolean;
  comments: boolean;
  quoteAll: boolean;
  fkInline: boolean;
}

/** Regra de negócio em texto livre, usada para gerar o modelo com IA. */
export interface Rule { id: string; text: string }

export interface Project {
  format: "model-ai";
  version: 1;
  name: string;
  rules: Rule[];
  conceptual: ConceptualModel;
  logical: LogicalModel;
  physical: PhysicalOptions;
}
