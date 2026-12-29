import type { ReactNode } from "react";
import type { Tool, View } from "@/lib/store";

export interface ToolDef { id: Tool; label: string; hint: string; key?: string; icon: ReactNode }

const ico = (children: ReactNode) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">{children}</svg>
);
const select: ToolDef = { id: "select", label: "Selecionar", key: "V", hint: "Seleciona, move e renomeia (duplo clique).", icon: ico(<path d="M6 3l12 9-5.2 1L16 19.5l-2.6 1.2-3-6.6L6 17.6z" />) };
const note: ToolDef = { id: "note", label: "Texto", key: "T", hint: "Anotação livre no diagrama.", icon: ico(<><path d="M4 5h12l4 4v10H4z" /><path d="M8 11h8M8 15h5" /></>) };

export const TOOLS: Record<Exclude<View, "physical">, ToolDef[][]> = {
  conceptual: [
    [select, { id: "connect", label: "Ligar", key: "L", hint: "Clique em dois objetos. Entre duas entidades, cria o relacionamento.", icon: ico(<><circle cx="5" cy="18" r="2.2" /><circle cx="19" cy="6" r="2.2" /><path d="M7 16.5L17 7.5" /></>) }],
    [
      { id: "entity", label: "Entidade", key: "E", hint: "Clique no diagrama para criar.", icon: ico(<rect x="3" y="6.5" width="18" height="11" />) },
      { id: "relationship", label: "Relacionamento", key: "R", hint: "Clique no diagrama para criar.", icon: ico(<path d="M2.5 12L12 6l9.5 6L12 18z" />) },
      { id: "self", label: "Autorrelação", hint: "Clique na entidade que se relaciona consigo mesma.", icon: ico(<><rect x="6" y="13" width="12" height="7" /><path d="M12 3l5 3-5 3-5-3zM7 6H3v10h3M17 6h4v10h-3" /></>) },
      { id: "associative", label: "Associativa", key: "S", hint: "Clique no diagrama, ou em um relacionamento para convertê-lo.", icon: ico(<><rect x="2.5" y="5" width="19" height="14" /><path d="M5 12l7-4 7 4-7 4z" /></>) },
    ],
    [
      { id: "attribute", label: "Atributo", key: "A", hint: "Clique no dono do atributo.", icon: ico(<><path d="M3 12h7" /><circle cx="14" cy="12" r="3.6" /></>) },
      { id: "identifier", label: "Identificador", key: "I", hint: "Atributo que identifica a entidade.", icon: ico(<><path d="M3 12h7" /><circle cx="14" cy="12" r="3.6" fill="currentColor" /></>) },
      { id: "composite", label: "Composto", hint: "Atributo formado por outros atributos.", icon: ico(<><circle cx="5" cy="12" r="2.6" /><path d="M8 12h4M12 6v12M12 6h3M12 18h3" /><circle cx="18" cy="6" r="2.6" /><circle cx="18" cy="18" r="2.6" /></>) },
      { id: "multivalued", label: "Multivalorado", key: "M", hint: "Atributo com vários valores.", icon: ico(<><path d="M2 12h4" /><circle cx="9.5" cy="12" r="3.4" /><path d="M15.5 7.5v9M18.5 7.5v9" /></>) },
    ],
    [
      { id: "specialization", label: "Especialização", key: "P", hint: "Clique na entidade genérica e depois ligue as especializadas.", icon: ico(<path d="M12 5l8 13H4z" />) },
      { id: "specialization2", label: "Especial. dupla", hint: "Cria duas entidades especializadas.", icon: ico(<><path d="M12 3l4.5 7h-9z" /><path d="M9 10l-4 5M15 10l4 5" /><rect x="2" y="15" width="7" height="5" /><rect x="15" y="15" width="7" height="5" /></>) },
      { id: "union", label: "União", key: "U", hint: "Clique na entidade união e depois ligue as origens.", icon: ico(<><circle cx="12" cy="12" r="7.5" /><path d="M9 9v3.5a3 3 0 006 0V9" /></>) },
      { id: "union2", label: "União dupla", hint: "Cria duas entidades de origem.", icon: ico(<><circle cx="12" cy="14.5" r="4.5" /><path d="M5.5 9l4 3M18.5 9l-4 3M12 19v3" /><rect x="2" y="3.5" width="7" height="5" /><rect x="15" y="3.5" width="7" height="5" /></>) },
    ],
    [note],
  ],
  logical: [
    [select, { id: "connect", label: "Relacionar", key: "L", hint: "Clique na tabela de origem (chave primária) e depois na que recebe a chave estrangeira.", icon: ico(<><circle cx="5" cy="18" r="2.2" /><circle cx="19" cy="6" r="2.2" /><path d="M7 16.5L17 7.5" /></>) }],
    [
      { id: "table", label: "Tabela", key: "E", hint: "Clique no diagrama para criar.", icon: ico(<><rect x="3" y="4" width="18" height="16" /><path d="M3 9h18M3 14.5h18M9 9v11" /></>) },
      { id: "field", label: "Campo", key: "A", hint: "Clique na tabela que receberá o campo.", icon: ico(<><rect x="3" y="8.5" width="18" height="7" /><path d="M9 8.5v7M13 12h5" /></>) },
    ],
    [note],
  ],
};
