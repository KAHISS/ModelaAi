import { addAttribute, connect, emptyConceptual, makeEntity, makeNote, organizeAttributes, parseCard, specialize, updateLink, updateNode } from "./conceptual";
import { newProject } from "./project";
import type { Attribute, ConceptualModel, Project } from "./types";

/** Pequena locadora: cobre 1:N, N:N com atributo, composto, multivalorado e especialização. */
export function exampleProject(): Project {
  let m: ConceptualModel = emptyConceptual();
  const entity = (name: string, x: number, y: number) => {
    const e = makeEntity(m, x, y, name);
    m = { ...m, nodes: [...m.nodes, e] };
    return e.id;
  };
  const attr = (owner: string, name: string, extra: Partial<Attribute> = {}) => {
    const [next, a] = addAttribute(m, owner, { name, ...extra });
    m = next;
    return a.id;
  };
  const relate = (a: string, b: string, name: string, ca: string, cb: string) => {
    const r = connect(m, a, b);
    if ("error" in r) throw new Error(r.error);
    m = updateNode(r.model, r.select, { name });
    const [la, lb] = m.links.slice(-2);
    m = updateLink(updateLink(m, la.id, { card: parseCard(ca) }), lb.id, { card: parseCard(cb) });
    return r.select;
  };

  const cliente = entity("Cliente", 140, 110);
  const locacao = entity("Locacao", 640, 110);
  const veiculo = entity("Veiculo", 1140, 110);
  const categoria = entity("Categoria", 1140, 460);

  attr(cliente, "codigo", { identifier: true });
  attr(cliente, "nome");
  const endereco = attr(cliente, "endereco");
  attr(endereco, "rua");
  attr(endereco, "cidade");
  attr(cliente, "telefone", { max: null });
  attr(locacao, "numero", { identifier: true });
  attr(locacao, "data_retirada");
  attr(locacao, "data_devolucao", { min: 0 });
  attr(veiculo, "placa", { identifier: true, type: "CHAR(7)" });
  attr(veiculo, "modelo");
  attr(categoria, "id", { identifier: true });
  attr(categoria, "nome");
  attr(categoria, "valor_diaria");

  relate(cliente, locacao, "Realiza", "(1,1)", "(0,n)");
  const inclui = relate(locacao, veiculo, "Inclui", "(0,n)", "(1,n)");
  attr(inclui, "quilometragem", { type: "INT" });
  relate(categoria, veiculo, "Classifica", "(1,1)", "(0,n)");

  const s = specialize(m, cliente, 2);
  if ("error" in s) throw new Error(s.error);
  m = updateNode(s.model, s.select, { total: true });
  const spec = m.nodes.find((n) => n.id === s.select);
  if (spec?.kind === "specialization") {
    const [pf, pj] = spec.childIds;
    m = updateNode(updateNode(m, pf, { name: "Pessoa_fisica" }), pj, { name: "Pessoa_juridica" });
    attr(pf, "cpf", { identifier: true });
    attr(pj, "cnpj", { identifier: true });
  }
  for (const id of [cliente, locacao, veiculo, categoria]) m = organizeAttributes(m, id);
  // O losango entre Categoria e Veículo desvia dos atributos do veículo.
  const classifica = m.nodes.find((n) => "name" in n && n.name === "Classifica")!;
  m = updateNode(m, classifica.id, { x: 1240, y: 270 });
  const note = { ...makeNote(660, 430, "Cada locação pode incluir vários veículos"), w: 180 };
  m = { ...m, nodes: [...m.nodes, note] };
  return { ...newProject("Locadora de veículos"), conceptual: m };
}
