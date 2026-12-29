import type { ConceptualSpec } from "@/lib/ai/spec";

/** Oficina mecânica: 19 entidades e 28 relacionamentos, com OrdemServico no centro de dez ligações. */
type Card = "(0,1)" | "(1,1)" | "(0,n)" | "(1,n)";
/** Notação curta: `*` identifica, `?` é opcional, `+` é multivalorado, `nome:a|b` é composto. */
const attrs = (text: string) => text.split(" ").filter(Boolean).map((t) => {
  const [head, parts] = t.split(":");
  return { name: head.replace(/[*?+]/g, ""), type: "", identifier: head.includes("*"), optional: head.includes("?"), multivalued: head.includes("+"), components: parts?.split("|") ?? [] };
});
const entity = (name: string, list: string) => ({ name, attributes: attrs(list) });
const rel = (name: string, a: [string, Card, string?], b: [string, Card, string?], list = "") => ({
  name, associative: false, attributes: attrs(list),
  participants: [a, b].map(([e, cardinality, role = ""]) => ({ entity: e, cardinality, role, weak: false })),
});

export const oficina: ConceptualSpec = {
  entities: [
    entity("Cliente", "id_cliente* nome cpf_cnpj telefone email endereco:rua|numero|complemento|bairro|cidade|uf|cep limite_credito?"),
    entity("Veiculo", "id_veiculo* placa marca modelo ano cilindrada cor quilometragem_atual ativo"),
    entity("HistoricoPropriedade", "id_historico_propriedade* data_inicio data_fim?"),
    entity("Mecanico", "id_mecanico* nome especialidade+ tipo_remuneracao valor_remuneracao status"),
    entity("Servico", "codigo_servico* descricao tempo_padrao_horas preco_base regra_cobranca garantia_dias? garantia_quilometragem?"),
    entity("Peca", "codigo_peca* descricao fabricante custo preco_venda estoque_minimo localizacao_estoque saldo_estoque peca_desgaste"),
    entity("Perfil", "id_perfil* nome limite_desconto_percentual"),
    entity("Usuario", "id_usuario* nome ativo"),
    entity("Orcamento", "id_orcamento* data_emissao data_validade status data_aprovacao? canal_aprovacao? desconto_total?"),
    entity("ItemOrcamento", "id_item_orcamento* quantidade valor_unitario desconto?"),
    entity("OrdemServico", "id_os* data_abertura status quilometragem_entrada estado_geral itens_deixados? foto_entrada?+ tipo_os justificativa_alteracao?"),
    entity("ItemOS", "id_item_os* quantidade valor_unitario desconto? status tipo_fornecimento motivo_cancelamento?"),
    entity("MovimentacaoEstoque", "id_movimentacao* data_hora tipo quantidade motivo"),
    entity("Pagamento", "id_pagamento* data_hora forma valor autorizado"),
    entity("Estorno", "id_estorno* data_hora valor motivo"),
    entity("Comissao", "id_comissao* valor data_geracao status periodo_estorno?"),
    entity("NotaFiscal", "id_nota_fiscal* numero tipo data_emissao valor"),
    entity("LembreteRevisao", "id_lembrete* data_sugerida quilometragem_sugerida? data_envio? status"),
    entity("Auditoria", "id_auditoria* data_hora entidade_afetada identificador_registro acao valor_anterior? valor_novo?"),
  ],
  relationships: [
    rel("possui", ["Cliente", "(1,1)", "proprietario_atual"], ["Veiculo", "(0,n)"]),
    rel("registra_propriedade", ["Veiculo", "(1,1)"], ["HistoricoPropriedade", "(1,n)"]),
    rel("foi_propriedade_de", ["HistoricoPropriedade", "(0,n)"], ["Cliente", "(1,1)", "proprietario"]),
    rel("possui_perfil", ["Usuario", "(0,n)"], ["Perfil", "(1,1)"]),
    rel("solicita", ["Cliente", "(1,1)"], ["Orcamento", "(0,n)"]),
    rel("contem", ["Orcamento", "(1,1)"], ["ItemOrcamento", "(1,n)"]),
    rel("orca_servico", ["Servico", "(0,1)"], ["ItemOrcamento", "(0,n)"]),
    rel("orca_peca", ["Peca", "(0,1)"], ["ItemOrcamento", "(0,n)"]),
    rel("registra_aprovacao", ["Usuario", "(0,1)"], ["Orcamento", "(0,n)"]),
    rel("origina", ["Orcamento", "(0,1)"], ["OrdemServico", "(0,1)"]),
    rel("recebe", ["Veiculo", "(1,1)"], ["OrdemServico", "(0,n)"]),
    rel("tem_responsavel", ["OrdemServico", "(0,n)"], ["Mecanico", "(1,1)", "responsavel_tecnico"]),
    rel("contem_item", ["OrdemServico", "(1,1)"], ["ItemOS", "(1,n)"]),
    rel("executa_servico", ["ItemOS", "(0,n)"], ["Mecanico", "(0,n)"], "horas_apontadas? data_inicio? data_fim?"),
    rel("refere_se_a_servico", ["ItemOS", "(0,n)"], ["Servico", "(0,1)"]),
    rel("refere_se_a_peca", ["ItemOS", "(0,n)"], ["Peca", "(0,1)"]),
    rel("referencia_os", ["OrdemServico", "(0,1)"], ["MovimentacaoEstoque", "(0,n)"]),
    rel("movimenta", ["Peca", "(1,1)"], ["MovimentacaoEstoque", "(0,n)"]),
    rel("recebe_pagamento", ["OrdemServico", "(1,1)"], ["Pagamento", "(0,n)"]),
    rel("sofre_estorno", ["Pagamento", "(1,1)"], ["Estorno", "(0,n)"]),
    rel("autoriza_estorno", ["Usuario", "(1,1)"], ["Estorno", "(0,n)"]),
    rel("gera_comissao", ["OrdemServico", "(1,1)"], ["Comissao", "(0,n)"]),
    rel("recebe_comissao", ["Mecanico", "(1,1)"], ["Comissao", "(0,n)"]),
    rel("origina_garantia", ["OrdemServico", "(0,1)", "os_original"], ["OrdemServico", "(0,n)", "os_garantia"]),
    rel("emite", ["OrdemServico", "(1,1)"], ["NotaFiscal", "(0,n)"]),
    rel("agenda", ["Veiculo", "(1,1)"], ["LembreteRevisao", "(0,n)"]),
    rel("destina_se_a", ["Cliente", "(1,1)"], ["LembreteRevisao", "(0,n)"]),
    rel("registra_auditoria", ["Usuario", "(1,1)"], ["Auditoria", "(0,n)"]),
  ],
  specializations: [], assumptions: [],
};
