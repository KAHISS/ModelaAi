import { addAttribute, connect, emptyConceptual, makeEntity, makeRelationship, makeAssociative, makeSpecialization, makeUnion, parseCard } from "@/lib/conceptual";
import { convert, defaultOptions, planConversion } from "@/lib/convert";
import type { Attribute, ConceptualModel, LogicalModel, Specialization, Union } from "@/lib/types";

/** Montador de diagramas conceituais para os testes. */
export class Diagram {
  m: ConceptualModel = emptyConceptual();
  private n = 0;
  private at() { this.n++; return [200 * this.n, 200] as const; }

  entity(name: string, ...attrs: (string | Partial<Attribute>)[]) {
    const e = makeEntity(this.m, ...this.at(), name);
    this.m = { ...this.m, nodes: [...this.m.nodes, e] };
    this.attrs(e.id, ...attrs);
    return e.id;
  }
  /** "*nome" = identificador; "nome?" = opcional. */
  attrs(owner: string, ...attrs: (string | Partial<Attribute>)[]) {
    return attrs.map((a) => {
      const init = typeof a === "string"
        ? { name: a.replace(/[*?]/g, ""), identifier: a.startsWith("*"), min: (a.endsWith("?") ? 0 : 1) as 0 | 1 }
        : a;
      const [m, attr] = addAttribute(this.m, owner, init);
      this.m = m;
      return attr.id;
    });
  }
  /** links: [entidade, "(0,n)", {papel, fraca}] */
  rel(name: string, links: [string, string, { role?: string; weak?: boolean }?][], ...attrs: (string | Partial<Attribute>)[]) {
    const r = makeRelationship(this.m, ...this.at(), name);
    this.m = { ...this.m, nodes: [...this.m.nodes, r] };
    this.link(r.id, links);
    this.attrs(r.id, ...attrs);
    return r.id;
  }
  assoc(name: string, links: [string, string, { role?: string; weak?: boolean }?][], ...attrs: string[]) {
    const r = { ...makeAssociative(this.m, ...this.at()), name };
    this.m = { ...this.m, nodes: [...this.m.nodes, r] };
    this.link(r.id, links);
    this.attrs(r.id, ...attrs);
    return r.id;
  }
  private link(relId: string, links: [string, string, { role?: string; weak?: boolean }?][]) {
    for (const [e, card, extra] of links) {
      const res = connect(this.m, relId, e);
      if ("error" in res) throw new Error(res.error);
      this.m = { ...res.model, links: res.model.links.map((l) => (l.id === res.select ? { ...l, card: parseCard(card), ...extra } : l)) };
    }
  }
  spec(parentId: string, childIds: string[], extra: Partial<Specialization> = {}) {
    const s = { ...makeSpecialization(...this.at()), parentId, childIds, ...extra };
    this.m = { ...this.m, nodes: [...this.m.nodes, s] };
    return s.id;
  }
  union(resultId: string, sourceIds: string[], extra: Partial<Union> = {}) {
    const u = { ...makeUnion(...this.at()), resultId, sourceIds, ...extra };
    this.m = { ...this.m, nodes: [...this.m.nodes, u] };
    return u.id;
  }
  questions() { return planConversion(this.m); }
  /** `answers`: id do nó -> prefixo da opção desejada (ou parte do rótulo). */
  convert(answers: Record<string, string> = {}) {
    const qs = this.questions();
    const opts = defaultOptions(qs);
    for (const [id, want] of Object.entries(answers)) {
      const opt = qs.find((q) => q.id === id)?.options.find((o) => o.id === want || o.label.includes(want));
      if (!opt) throw new Error(`Opção "${want}" inexistente: ${JSON.stringify(qs.find((q) => q.id === id)?.options)}`);
      opts.answers[id] = opt.id;
    }
    return convert(this.m, opts);
  }
}

/** Resumo legível: "Tabela(campo PK, campo NN UQ, ...)" e "Filha.campos -> Pai.campos". */
export function summary(m: LogicalModel) {
  const tables = Object.fromEntries(m.tables.map((t) => [
    t.name,
    t.fields.map((f) => [f.name, f.pk ? "PK" : f.notNull ? "NN" : "", f.unique ? "UQ" : ""].filter(Boolean).join(" ")),
  ]));
  const name = (tid: string, ids: string[]) => {
    const t = m.tables.find((x) => x.id === tid)!;
    return `${t.name}(${ids.map((i) => t.fields.find((f) => f.id === i)!.name).join(",")})`;
  };
  const fks = m.foreignKeys.map((f) => `${name(f.tableId, f.fieldIds)} -> ${name(f.refTableId, f.refFieldIds)}${f.onDelete ? ` ${f.onDelete}` : ""}`).sort();
  return { tables, fks };
}
