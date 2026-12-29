/**
 * Conversão do modelo conceitual para o lógico, seguindo as regras de Heuser usadas pelo
 * brModelo. `planConversion` lista as decisões do projetista; `convert` aplica as respostas.
 */
import { attributesOf, cardText, isEntityLike, isMultivalued, nodeById } from "./conceptual";
import { newId, uniqueName } from "./ids";
import { fkFieldName, makeField, makeFk, makeTable, organizeTables, pkFields } from "./logical";
import type {
  Associative, Attribute, ConceptualModel, Entity, Field, ForeignKey, Link, LogicalModel,
  RefAction, Relationship, Specialization, Table, Union,
} from "./types";

export interface Choice { id: string; label: string; warn?: string }
export interface Question {
  id: string;
  nodeId: string;
  title: string;
  description: string;
  options: Choice[];
  recommended: string;
}
export interface ConvertOptions {
  /** Remove acentos e troca caracteres especiais por "_". */
  sanitize: boolean;
  /** Deduz o tipo pelo nome quando o atributo não tem domínio informado. */
  inferTypes: boolean;
  copyNotes: boolean;
  answers: Record<string, string>;
}
export interface ConvertResult { model: LogicalModel; warnings: string[] }

type EntityLike = Entity | Associative;

export const sanitizeName = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/[^A-Za-z0-9_]+/g, "_") || "sem_nome";

/* ---------- tipos ---------- */

export function toLogicalType(attr: { name: string; type: string; identifier: boolean }, infer: boolean): string {
  const raw = attr.type.replace(/\(\s*\)/, "").trim();
  if (raw) {
    const t = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const size = /\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\)/.exec(t);
    const base = t.replace(/[([].*$/, "").trim();
    if (["texto", "string", "alfanumerico", "literal"].includes(base)) return size ? `VARCHAR(${size[1]})` : "VARCHAR(255)";
    if (["inteiro", "integer"].includes(base)) return "INT";
    if (["numero", "numerico"].includes(base)) return size ? `DECIMAL(${size[1]},${size[2] ?? 0})` : "INT";
    if (["real", "decimal", "moeda", "monetario"].includes(base)) return size ? `DECIMAL(${size[1]},${size[2] ?? 0})` : "DECIMAL(10,2)";
    if (["logico", "booleano", "bool"].includes(base)) return "BOOLEAN";
    if (base === "data") return "DATE";
    if (base === "hora") return "TIME";
    if (/^data ?[/e]? ?hora$/.test(base) || base === "datetime") return "TIMESTAMP";
    if (base === "varchar" && !size) return "VARCHAR(255)";
    return raw.toUpperCase();
  }
  if (infer) {
    const n = sanitizeName(attr.name).toLowerCase();
    const has = (...w: string[]) => w.some((x) => n.split("_").includes(x));
    if (has("cpf")) return "VARCHAR(14)";
    if (has("cnpj")) return "VARCHAR(18)";
    if (has("cep")) return "VARCHAR(9)";
    if (has("uf")) return "CHAR(2)";
    if (has("telefone", "celular", "fone", "rg", "placa", "matricula")) return "VARCHAR(20)";
    if (has("descricao", "observacao", "obs", "comentario")) return "TEXT";
    if (has("data", "dt", "nascimento", "validade")) return has("hora") ? "TIMESTAMP" : "DATE";
    if (has("hora", "horario")) return "TIME";
    if (has("valor", "preco", "salario", "total", "custo", "desconto", "saldo")) return "DECIMAL(10,2)";
    if (has("quantidade", "qtd", "qtde", "idade", "ano", "duracao")) return "INT";
    if (has("ativo", "ativa")) return "BOOLEAN";
    if (has("id", "codigo", "cod")) return "INT";
    if (attr.identifier && !has("nome", "email", "login", "sigla")) return "INT";
  }
  return "VARCHAR(255)";
}

/* ---------- perguntas ---------- */

const entity = (m: ConceptualModel, id: string) => nodeById(m, id) as EntityLike;
const linksOf = (m: ConceptualModel, relId: string) =>
  m.links.filter((l) => l.relId === relId && isEntityLike(nodeById(m, l.entityId)));

/** Entidades cuja chave depende de outra estrutura não podem ser absorvidas numa fusão. */
const isFusible = (m: ConceptualModel, id: string) =>
  nodeById(m, id)?.kind === "entity" &&
  !m.links.some((l) => l.weak && (l.entityId === id || linksOf(m, l.relId).some((o) => o.entityId === id))) &&
  !m.nodes.some((n) =>
    (n.kind === "specialization" && (n.parentId === id || n.childIds.includes(id))) ||
    (n.kind === "union" && (n.resultId === id || n.sourceIds.includes(id))));

/** Só dá para eliminar a tabela da entidade genérica se nada precisar de uma chave única dela. */
const canDropParent = (m: ConceptualModel, id: string) =>
  nodeById(m, id)?.kind === "entity" &&
  !m.nodes.some((n) => n.kind === "union" && (n.resultId === id || n.sourceIds.includes(id))) &&
  !m.links.some((l) => {
    const ls = linksOf(m, l.relId);
    return ls.some((o) => o.entityId === id) && (nodeById(m, l.relId)?.kind === "associative" || ls.some((o) => o.weak));
  });

/** Ligação fraca válida: o lado dono precisa ter máximo 1. */
const weakLink = (ls: Link[]) => (ls.length === 2 ? ls.find((l, i) => l.weak && ls[1 - i].card.max === 1 && ls[1 - i].entityId !== l.entityId) : undefined);

export function planConversion(m: ConceptualModel): Question[] {
  const qs: Question[] = [];
  for (const n of m.nodes) {
    if (n.kind === "attribute") {
      const composite = attributesOf(m, n.id).length > 0;
      const multi = isMultivalued(n);
      if (!composite && !multi) continue;
      const options: Choice[] = [];
      if (multi) options.push({ id: "table", label: `Criar uma tabela para "${n.name}"` });
      if (multi && n.max !== null && n.max <= 10) options.push({ id: "columns", label: `Criar ${n.max} campos numerados na tabela dona` });
      if (!multi) options.push({ id: "columns", label: "Um campo para cada atributo componente" });
      options.push({
        id: "single", label: "Um único campo",
        warn: multi ? "Guarda vários valores em um só campo e viola a 1ª forma normal." : undefined,
      });
      if (!multi) options.push({ id: "table", label: `Criar uma tabela para "${n.name}"` });
      const traits = [composite && "composto", multi && `multivalorado ${cardText(n)}`].filter(Boolean).join(" e ");
      const owner = nodeById(m, n.ownerId);
      qs.push({
        id: n.id, nodeId: n.id, options, recommended: options[0].id,
        title: `Atributo ${n.name}`,
        description: `Atributo ${traits} de "${owner && "name" in owner ? owner.name : "?"}".`,
      });
    } else if (n.kind === "specialization") {
      if (!n.parentId || !n.childIds.length) continue;
      const options: Choice[] = [
        { id: "perEntity", label: "Uma tabela para cada entidade" },
        { id: "single", label: "Uma única tabela para toda a hierarquia" },
      ];
      if (canDropParent(m, n.parentId))
        options.push({
          id: "childrenOnly", label: "Tabelas apenas para as entidades especializadas",
          warn: n.total ? undefined : "Desaconselhado em especialização parcial: ocorrências só da entidade genérica ficam sem tabela.",
        });
      qs.push({
        id: n.id, nodeId: n.id, options, recommended: "perEntity",
        title: `Especialização de ${entity(m, n.parentId).name}`,
        description: `${n.total ? "Total" : "Parcial"} e ${n.exclusive ? "exclusiva" : "não exclusiva"}: ${n.childIds.map((c) => entity(m, c).name).join(", ")}.`,
      });
    } else if (n.kind === "union") {
      if (!n.resultId || !n.sourceIds.length) continue;
      const name = entity(m, n.resultId).name;
      qs.push({
        id: n.id, nodeId: n.id, recommended: "keyInSources",
        title: `União em ${name}`,
        description: `Reúne ${n.sourceIds.map((c) => entity(m, c).name).join(", ")}.`,
        options: [
          { id: "keyInSources", label: `As tabelas de origem recebem a chave de "${name}"` },
          { id: "keysInUnion", label: `"${name}" recebe uma chave opcional de cada origem` },
        ],
      });
    } else if (n.kind === "relationship") {
      const ls = linksOf(m, n.id);
      if (ls.length !== 2 || weakLink(ls)) continue;
      const q = relationshipQuestion(m, n, ls as [Link, Link]);
      if (q) qs.push(q);
    }
  }
  return qs;
}

function relationshipQuestion(m: ConceptualModel, r: Relationship, ls: [Link, Link]): Question | null {
  const [a, b] = ls;
  const nm = (l: Link) => entity(m, l.entityId).name;
  if (a.card.max === null && b.card.max === null) return null; // N:N é sempre tabela própria
  const self = a.entityId === b.entityId;
  const options: Choice[] = [];
  const oneToOne = a.card.max === 1 && b.card.max === 1;

  if (oneToOne && !self)
    for (const [gone, keep] of [[a, b], [b, a]])
      if (keep.card.min === 1 && isFusible(m, gone.entityId) && nodeById(m, keep.entityId)?.kind === "entity")
        options.push({ id: `merge:${gone.id}`, label: `Fundir "${nm(gone)}" na tabela "${nm(keep)}"` });
  // Entre dois lados obrigatórios, manter o primeiro; senão, absorver o lado opcional.
  const merge = options.length === 2 ? options[1].id : options[0]?.id;

  for (const [child, ref] of [[a, b], [b, a]])
    if (ref.card.max === 1 && !(self && oneToOne && child === b))
      options.push({
        id: `fk:${child.id}`,
        label: self ? `Criar chave estrangeira recursiva em "${nm(child)}"` : `Adicionar a chave de "${nm(ref)}" em "${nm(child)}"`,
      });
  options.push({ id: "table", label: `Criar uma tabela para "${r.name}"` });

  return {
    id: r.id, nodeId: r.id, options,
    recommended: merge ?? options.find((o) => o.id.startsWith("fk:"))!.id,
    title: `Relacionamento ${r.name}`,
    description: self
      ? `Autorrelacionamento de ${nm(a)}, ${cardText(a.card)} e ${cardText(b.card)}.`
      : `${nm(a)} ${cardText(a.card)} e ${nm(b)} ${cardText(b.card)}.`,
  };
}

export const defaultOptions = (qs: Question[] = []): ConvertOptions => ({
  sanitize: true, inferTypes: true, copyNotes: true,
  answers: Object.fromEntries(qs.map((q) => [q.id, q.recommended])),
});

/* ---------- conversão ---------- */

export function convert(m: ConceptualModel, opts: ConvertOptions): ConvertResult {
  return new Converter(m, opts).run();
}

interface FkSpec { pk?: boolean; nullable?: boolean; unique?: boolean; prefix?: string; sameName?: boolean; onDelete: RefAction; childMin?: 0 | 1; front?: boolean }

class Converter {
  private warnings: string[] = [];
  private tables: Table[] = [];
  private fks: ForeignKey[] = [];
  /** Entidade -> tabela própria. */
  private own = new Map<string, Table>();
  /** Entidade sem tabela própria -> entidades que a representam. */
  private redirect = new Map<string, string[]>();
  /** Passos que completam a chave primária de cada tabela com chaves de outras. */
  private keySteps = new Map<string, (() => void)[]>();
  private keyState = new Map<string, "visiting" | "done">();
  /** De qual entidade veio a PK; identificadores de outra viram UNIQUE. */
  private pkOrigin = new Map<string, string>();
  private frontCount = new Map<string, number>();
  private later: (() => void)[] = [];
  private answers: Record<string, string>;
  private m: ConceptualModel;
  private opts: ConvertOptions;

  constructor(m: ConceptualModel, opts: ConvertOptions) {
    this.m = m;
    this.opts = opts;
    // Resposta ausente ou que não existe mais cai na recomendada.
    this.answers = Object.fromEntries(planConversion(m).map((q) => {
      const a = opts.answers[q.id];
      return [q.id, q.options.some((o) => o.id === a) ? a : q.recommended];
    }));
  }

  run(): ConvertResult {
    const entities = this.m.nodes.filter(isEntityLike);
    const specs = this.m.nodes.filter((n): n is Specialization => n.kind === "specialization" && !!n.parentId && n.childIds.length > 0);

    for (const n of this.m.nodes) {
      if (n.kind === "specialization" && (!n.parentId || !n.childIds.length)) this.warnings.push("Especialização mal formada ignorada: falta a entidade genérica ou uma especializada.");
      if (n.kind === "union" && (!n.resultId || !n.sourceIds.length)) this.warnings.push("União mal formada ignorada: falta a entidade união ou uma origem.");
    }

    const mode = this.resolveSpecializations(specs);
    this.resolveMerges();

    const ordered = this.parentsFirst(entities, specs);
    for (const e of ordered) if (!this.redirect.has(e.id)) this.own.set(e.id, this.newTable(e.name, e));

    // PK herdada: identificadores próprios da especializada não formam a chave.
    for (const s of specs)
      if (mode.get(s.id) === "perEntity")
        for (const c of s.childIds) {
          const t = this.own.get(c);
          if (t && !this.pkOrigin.has(t.id)) {
            this.pkOrigin.set(t.id, s.parentId!);
            this.addKeyStep(t, () => this.inherit(t, s.parentId!));
          } else if (t) {
            this.later.push(() => this.refer([t], this.tablesOf(s.parentId!), { unique: true, onDelete: "CASCADE" }));
          }
        }

    for (const e of ordered) this.fillEntity(e, entities, specs, mode);
    for (const s of specs) if (mode.get(s.id) === "single") this.addDiscriminator(s);
    for (const n of this.m.nodes) {
      if (n.kind === "relationship" || n.kind === "associative") this.relation(n);
      if (n.kind === "union" && n.resultId && n.sourceIds.length) this.union(n);
    }

    // A lista cresce durante o laço quando um passo cria novas tabelas.
    for (let i = 0; i < this.tables.length; i++) this.ensureKey(this.tables[i]);
    this.later.forEach((fn) => fn());

    const notes = this.opts.copyNotes ? this.m.nodes.filter((n) => n.kind === "note").map((n) => ({ ...n, id: newId("n") })) : [];
    return {
      warnings: [...new Set(this.warnings)],
      model: organizeTables({ tables: this.tables, foreignKeys: this.fks, notes }),
    };
  }

  /* ----- preparação ----- */

  private name(s: string) { return this.opts.sanitize ? sanitizeName(s) : s.trim() || "sem_nome"; }

  private newTable(name: string, at: { x: number; y: number; notes?: string }): Table {
    const wanted = this.name(name);
    const t = makeTable(uniqueName(wanted, this.tables.map((x) => x.name)), at.x, at.y);
    if (t.name !== wanted) this.warnings.push(`Já existia uma tabela "${wanted}"; a nova recebeu o nome "${t.name}".`);
    t.notes = at.notes ?? "";
    this.tables.push(t);
    return t;
  }

  private tablesOf(id: string, seen = new Set<string>()): Table[] {
    if (seen.has(id)) return [];
    seen.add(id);
    const own = this.own.get(id);
    if (own) return [own];
    return [...new Set((this.redirect.get(id) ?? []).flatMap((r) => this.tablesOf(r, seen)))];
  }

  /** Quem representa a entidade no fim dos redirecionamentos (antes de existirem tabelas). */
  private targets(id: string, seen = new Set<string>()): string[] {
    if (seen.has(id)) return [];
    seen.add(id);
    const r = this.redirect.get(id);
    return r ? [...new Set(r.flatMap((x) => this.targets(x, seen)))] : [id];
  }

  private resolveSpecializations(specs: Specialization[]) {
    const mode = new Map(specs.map((s) => [s.id, this.answers[s.id] ?? "perEntity"]));
    for (const s of specs) {
      const siblings = specs.filter((o) => o.parentId === s.parentId);
      if (mode.get(s.id) === "childrenOnly" && siblings.some((o) => mode.get(o.id) !== "childrenOnly")) {
        mode.set(s.id, "perEntity");
        this.warnings.push(`"${entity(this.m, s.parentId!).name}" mantém tabela própria porque outra especialização dela depende disso.`);
      }
    }
    for (const s of specs) {
      const parent = s.parentId!;
      if (mode.get(s.id) === "single") {
        for (const c of s.childIds) {
          if (this.redirect.has(c) || this.targets(parent).includes(c)) {
            this.warnings.push(`"${entity(this.m, c).name}" tem mais de uma entidade genérica; foi unida apenas à primeira.`);
            continue;
          }
          this.redirect.set(c, [parent]);
        }
      } else if (mode.get(s.id) === "childrenOnly") {
        const kids = s.childIds.filter((c) => !this.targets(c).includes(parent));
        const already = this.redirect.get(parent);
        const fromSibling = specs.some((o) => o !== s && o.parentId === parent);
        if (!kids.length || (already && !fromSibling)) mode.set(s.id, "perEntity");
        else this.redirect.set(parent, [...(already ?? []), ...kids]);
      }
    }
    return mode;
  }

  private resolveMerges() {
    for (const n of this.m.nodes) {
      const answer = n.kind === "relationship" ? this.answers[n.id] : undefined;
      if (!answer?.startsWith("merge:")) continue;
      const ls = linksOf(this.m, n.id);
      const gone = ls.find((l) => `merge:${l.id}` === answer)!;
      const keep = ls.find((l) => l !== gone)!;
      const target = this.targets(keep.entityId);
      if (this.redirect.has(gone.entityId) || target.length !== 1 || target[0] === gone.entityId) {
        this.answers[n.id] = `fk:${gone.id}`;
        this.warnings.push(`Não foi possível fundir as tabelas de "${(n as Relationship).name}"; foi criada uma chave estrangeira.`);
        continue;
      }
      this.redirect.set(gone.entityId, [keep.entityId]);
    }
  }

  private parentsFirst(entities: EntityLike[], specs: Specialization[]) {
    const depth = (id: string, seen: string[] = []): number =>
      seen.includes(id) ? 0 : Math.max(0, ...specs.filter((s) => s.childIds.includes(id)).map((s) => 1 + depth(s.parentId!, [...seen, id])));
    // Entidades absorvidas por fusão entram depois da que as recebe.
    const rank = (e: EntityLike) => depth(e.id) * 2 + (this.redirect.has(e.id) && !specs.some((s) => s.parentId === e.id) ? 1 : 0);
    return entities.map((e, i) => ({ e, i, r: rank(e) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.e);
  }

  /* ----- atributos ----- */

  private fillEntity(e: EntityLike, entities: EntityLike[], specs: Specialization[], mode: Map<string, string>) {
    const tables = this.tablesOf(e.id);
    if (e.kind === "associative") return; // preenchida em relation(), depois das chaves
    // Campos de uma especializada na tabela única só valem para parte das linhas.
    const intoParent = specs.some((s) => mode.get(s.id) === "single" && s.childIds.includes(e.id)) && this.redirect.has(e.id);
    const mergedBy = this.m.nodes.find((n) => n.kind === "relationship" && this.answers[n.id]?.startsWith("merge:") &&
      this.m.links.some((l) => `merge:${l.id}` === this.answers[n.id] && l.entityId === e.id));
    const mergeLink = mergedBy && this.m.links.find((l) => `merge:${l.id}` === this.answers[mergedBy.id]);
    const nullable = intoParent || mergeLink?.card.min === 0;
    for (const t of tables) this.attach(t, attributesOf(this.m, e.id), { origin: e.id, label: e.name, nullable });
    if (mergedBy) for (const t of tables) this.attach(t, attributesOf(this.m, mergedBy.id), { origin: mergedBy.id, label: (mergedBy as Relationship).name, nullable, demote: true });
    if (this.redirect.has(e.id) && e.notes) for (const t of tables) t.notes = [t.notes, e.notes].filter(Boolean).join("\n");
  }

  private put(t: Table, f: Field, label = "", front = false): Field {
    const taken = t.fields.map((x) => x.name);
    if (label && taken.some((n) => n.toLowerCase() === f.name.toLowerCase())) f.name = `${this.name(label)}_${f.name}`;
    f.name = uniqueName(f.name, taken);
    if (front) {
      // Chaves herdadas abrem a tabela, na ordem em que chegam, antes da parte própria.
      const at = this.frontCount.get(t.id) ?? 0;
      t.fields.splice(at, 0, f);
      this.frontCount.set(t.id, at + 1);
    } else t.fields.push(f);
    return f;
  }

  private attach(t: Table, attrs: Attribute[], ctx: { origin: string; label: string; nullable?: boolean; demote?: boolean }) {
    const ids: Field[] = [];
    const hasOther = this.pkOrigin.has(t.id) && this.pkOrigin.get(t.id) !== ctx.origin;
    for (const a of attrs) {
      const asId = a.identifier && !isMultivalued(a);
      const made = this.column(t, a, "", ctx.label, !!ctx.nullable);
      if (asId) ids.push(...made);
    }
    if (!ids.length) return;
    if (hasOther || ctx.demote) {
      if (ids.length === 1) ids[0].unique = true;
      else t.uniques.push({ id: newId("uq"), name: "", fieldIds: ids.map((f) => f.id) });
      return;
    }
    this.pkOrigin.set(t.id, ctx.origin);
    for (const f of ids) Object.assign(f, { pk: true, notNull: true });
  }

  /** Cria o(s) campo(s) de um atributo e devolve os que ficaram na própria tabela. */
  private column(t: Table, a: Attribute, prefix: string, label: string, nullable: boolean): Field[] {
    const kids = attributesOf(this.m, a.id);
    const base = prefix + this.name(a.name);
    const optional = nullable || a.min === 0;
    const answer = this.answers[a.id];
    const make = (name: string, opt: boolean, type = toLogicalType(a, this.opts.inferTypes)) =>
      this.put(t, makeField({ name, type, notNull: !opt, notes: a.notes }), label);

    if (answer === "table") {
      this.attributeTable(t, a, base);
      return [];
    }
    if (answer === "single") return [make(base, optional, a.type.trim() ? undefined : isMultivalued(a) ? "TEXT" : "VARCHAR(255)")];
    if (isMultivalued(a)) {
      const out: Field[] = [];
      for (let i = 1; i <= (a.max ?? 1); i++) {
        const opt = optional || i > 1;
        if (kids.length) for (const k of kids) out.push(...this.column(t, k, `${base}_${i}_`, label, opt));
        else out.push(make(`${base}_${i}`, opt));
      }
      return out;
    }
    if (kids.length) return kids.flatMap((k) => this.column(t, k, `${base}_`, label, optional));
    return [make(base, optional)];
  }

  private attributeTable(owner: Table, a: Attribute, base: string) {
    const kids = attributesOf(this.m, a.id);
    const t = this.newTable(`${owner.name}_${base}`, { x: owner.x + 200, y: owner.y + 60 * (1 + this.tables.length % 4), notes: a.notes });
    const multi = isMultivalued(a);
    const values = kids.length
      ? kids.flatMap((k) => this.column(t, k, "", "", false).map((f) => ({ f, id: k.identifier })))
      : [{ f: this.put(t, makeField({ name: this.name(a.name), type: toLogicalType(a, this.opts.inferTypes), notNull: true })), id: true }];
    this.pkOrigin.set(t.id, a.id);
    this.addKeyStep(t, () => {
      this.foreignKey(t, owner, { pk: true, front: true, onDelete: "CASCADE", childMin: a.min });
      if (!multi) return;
      // Sem identificador entre os componentes, um sequencial distingue as ocorrências.
      const key = values.filter((v) => v.id).map((v) => v.f);
      if (key.length) for (const f of key) Object.assign(f, { pk: true, notNull: true });
      else this.put(t, makeField({ name: "sequencia", type: "INT", pk: true }), "", true);
    });
  }

  private addDiscriminator(s: Specialization) {
    const names = s.childIds.map((c) => entity(this.m, c).name);
    for (const t of this.tablesOf(s.parentId!)) {
      if (s.exclusive)
        this.put(t, makeField({
          name: `tipo_${this.name(entity(this.m, s.parentId!).name)}`.toLowerCase(), type: "VARCHAR(60)", notNull: s.total,
          notes: `Tipo da especialização: ${names.join(", ")}.`,
        }));
      else
        for (const n of names)
          this.put(t, makeField({ name: `eh_${this.name(n)}`.toLowerCase(), type: "BOOLEAN", notNull: true, default: "FALSE", notes: `Indica se a ocorrência é "${n}".` }));
    }
  }

  /* ----- chaves ----- */

  private addKeyStep(t: Table, fn: () => void) {
    this.keySteps.set(t.id, [...(this.keySteps.get(t.id) ?? []), fn]);
  }

  private ensureKey(t: Table) {
    const state = this.keyState.get(t.id);
    if (state === "done") return;
    if (state === "visiting") {
      if (pkFields(t).length) return;
      this.warnings.push(`Dependência circular entre chaves em "${t.name}"; foi criada uma chave artificial.`);
      this.surrogate(t);
      return;
    }
    this.keyState.set(t.id, "visiting");
    for (const step of this.keySteps.get(t.id) ?? []) step();
    if (!pkFields(t).length) {
      this.surrogate(t);
      this.warnings.push(`"${t.name}" não tem atributo identificador; foi criada a chave "${pkFields(t)[0].name}".`);
    }
    this.keyState.set(t.id, "done");
  }

  private surrogate(t: Table) {
    this.put(t, makeField({ name: `id_${t.name}`.toLowerCase(), type: "INT", pk: true, autoIncrement: true, notes: "Campo criado no processo de conversão." }), "", true);
  }

  private inherit(t: Table, parentId: string) {
    for (const p of this.tablesOf(parentId)) if (p !== t) this.foreignKey(t, p, { pk: true, front: true, sameName: true, onDelete: "CASCADE" });
  }

  private foreignKey(child: Table, parent: Table, spec: FkSpec): Field[] {
    this.ensureKey(parent);
    const pks = pkFields(parent);
    const added = pks.map((pk) => this.put(child, makeField({
      name: spec.sameName ? pk.name : fkFieldName(parent.name, pk.name, spec.prefix),
      type: pk.type, pk: !!spec.pk, notNull: !!spec.pk || !spec.nullable,
      unique: !!spec.unique && pks.length === 1,
    }), spec.sameName ? parent.name : "", spec.front));
    if (spec.unique && pks.length > 1) child.uniques.push({ id: newId("uq"), name: "", fieldIds: added.map((f) => f.id) });
    this.fks.push(makeFk({
      tableId: child.id, fieldIds: added.map((f) => f.id), refTableId: parent.id, refFieldIds: pks.map((f) => f.id),
      onDelete: spec.onDelete, childMin: spec.childMin ?? 0,
    }));
    return added;
  }

  private refer(children: Table[], parents: Table[], spec: FkSpec) {
    for (const c of children)
      for (const p of parents)
        this.foreignKey(c, p, parents.length > 1 ? { ...spec, nullable: true, onDelete: "SET NULL" } : spec);
  }

  /* ----- relacionamentos ----- */

  private relation(r: Relationship | Associative) {
    const ls = linksOf(this.m, r.id);
    const attrs = attributesOf(this.m, r.id);
    if (r.kind === "associative") {
      if (ls.length < 2) this.warnings.push(`A entidade associativa "${r.name}" liga menos de duas entidades.`);
      this.relationTable(this.own.get(r.id)!, ls, ls.map((l) => this.tablesOf(l.entityId)[0]), attrs, r.id);
      return;
    }
    if (ls.length < 2) {
      this.warnings.push(`O relacionamento "${r.name}" está mal formado (liga menos de duas entidades) e foi ignorado.`);
      return;
    }
    if (ls.some((l) => l.weak) && !weakLink(ls))
      this.warnings.push(`"${r.name}": a entidade dona de uma entidade fraca precisa ter cardinalidade máxima 1. Tratado como relacionamento comum.`);

    const weak = weakLink(ls);
    if (weak) {
      const owner = ls.find((l) => l !== weak)!;
      const parent = this.tablesOf(owner.entityId)[0];
      for (const t of this.tablesOf(weak.entityId)) {
        const spec: FkSpec = { front: true, onDelete: "CASCADE", childMin: weak.card.min, unique: weak.card.max === 1 };
        // Se a chave já é herdada de uma generalização, o vínculo fica fora da PK.
        const inherited = this.pkOrigin.has(t.id) && this.pkOrigin.get(t.id) !== weak.entityId;
        if (inherited) this.later.push(() => this.foreignKey(t, parent, { ...spec, front: false }));
        else this.addKeyStep(t, () => this.foreignKey(t, parent, { ...spec, pk: true, unique: false }));
        this.attach(t, attrs, { origin: r.id, label: r.name, demote: true });
      }
      return;
    }

    const answer = this.answers[r.id];
    if (answer?.startsWith("merge:")) return; // já tratado em fillEntity
    if (answer?.startsWith("fk:")) {
      const child = ls.find((l) => `fk:${l.id}` === answer)!;
      const ref = ls.find((l) => l !== child)!;
      const self = child.entityId === ref.entityId;
      const nullable = ref.card.min === 0;
      const children = this.tablesOf(child.entityId);
      for (const t of children) this.attach(t, attrs, { origin: r.id, label: r.name, nullable, demote: true });
      this.later.push(() => this.refer(children, this.tablesOf(ref.entityId), {
        nullable, unique: child.card.max === 1, childMin: child.card.min,
        prefix: ref.role ? this.name(ref.role) : self || this.isParallel(r, ls) ? this.name(r.name) : undefined,
        // Autorreferência obrigatória com CASCADE apagaria a hierarquia inteira.
        onDelete: nullable ? "SET NULL" : "RESTRICT",
      }));
      return;
    }

    // Tabela própria: uma por combinação quando a genérica foi dividida entre as especializadas.
    const combos = ls.reduce<Table[][]>((acc, l) => acc.flatMap((c) => this.tablesOf(l.entityId).map((t) => [...c, t])), [[]]);
    for (const combo of combos) {
      const suffix = combos.length > 1 ? `_${combo.filter((t, i) => this.tablesOf(ls[i].entityId).length > 1).map((t) => t.name).join("_")}` : "";
      this.relationTable(this.newTable(r.name + suffix, r), ls, combo, attrs, r.id);
    }
  }

  /** Há outro relacionamento entre as mesmas entidades? O nome dele diferencia os campos. */
  private isParallel(r: Relationship, ls: Link[]) {
    const key = (x: Link[]) => x.map((l) => l.entityId).sort().join();
    return this.m.nodes.some((n) => n.kind === "relationship" && n.id !== r.id && key(linksOf(this.m, n.id)) === key(ls));
  }

  private relationTable(t: Table, ls: Link[], targets: Table[], attrs: Attribute[], origin: string) {
    // Chave: todos os lados "n"; se faltarem, completa até grau - 1.
    const inKey = new Set(ls.filter((l) => l.card.max === null));
    for (const l of ls) if (inKey.size < Math.max(1, ls.length - 1)) inKey.add(l);
    this.pkOrigin.set(t.id, origin);
    const inherited = (this.keySteps.get(t.id)?.length ?? 0) > 0;

    this.addKeyStep(t, () => {
      ls.forEach((l, i) => {
        const parent = targets[i];
        if (!parent) return;
        const others = ls.filter((o) => o !== l);
        const repeated = targets.filter((x) => x === parent).length > 1;
        const pk = inKey.has(l) && !inherited;
        this.foreignKey(t, parent, {
          pk, front: true, onDelete: "CASCADE",
          unique: !pk && ls.length === 2 && ls.every((x) => x.card.max === 1),
          childMin: others.length && others.every((o) => o.card.min === 1) ? 1 : 0,
          prefix: l.role ? this.name(l.role) : repeated && targets.indexOf(parent) !== i ? `${parent.name}_${i + 1}` : undefined,
        });
      });
    });
    this.attach(t, attrs, { origin, label: "", demote: inherited });
  }

  private union(u: Union) {
    const target = this.tablesOf(u.resultId!);
    const nullable = !u.total;
    for (const s of u.sourceIds) {
      const source = this.tablesOf(s);
      this.later.push(() =>
        this.answers[u.id] === "keysInUnion"
          ? this.refer(target, source, { nullable: true, unique: true, onDelete: "CASCADE" })
          : this.refer(source, target, { nullable, unique: true, onDelete: nullable ? "SET NULL" : "RESTRICT" }));
    }
  }
}
