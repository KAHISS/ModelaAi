import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { providerById, type ProviderId } from "./catalog";
import { AiError, RUNNERS } from "./providers";
import { createModelServer, TOOL, type Draft } from "./server";
import type { Target } from "./spec";

export interface GenerateInput { provider: ProviderId; model: string; apiKey?: string; target: Target; rules: string[]; signal: AbortSignal }

/** Chave digitada na tela; sem ela, a do ambiente do servidor. */
export const resolveKey = (provider: ProviderId, typed?: string) => typed?.trim() || process.env[providerById(provider).env]?.trim() || undefined;

/** Conecta o provedor escolhido ao servidor MCP do modelador e devolve o modelo que a IA criou. */
export async function generate({ provider, model, apiKey, target, rules, signal }: GenerateInput): Promise<Draft> {
  if (!apiKey && (provider === "openai" || provider === "gemini")) throw new AiError("bad_key", "Informe a chave de API em Configurar.", 401);
  let draft: Draft | null = null;
  const server = createModelServer((d) => { draft = d; return "Modelo criado."; });
  const client = new Client({ name: "modelador-web", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    const tool = (await client.listTools()).tools.find((t) => t.name === TOOL[target])!;
    // Alguns provedores rejeitam a chave $schema dentro dos parâmetros.
    const { $schema: _, ...schema } = tool.inputSchema as Record<string, unknown>;
    await RUNNERS[provider]({
      apiKey, model, signal, system: client.getInstructions() ?? "",
      tool: { name: tool.name, description: tool.description ?? "", schema },
      prompt: `Regras de negócio:\n${rules.map((r, i) => `${i + 1}. ${r}`).join("\n")}\n\nCrie o modelo ${target === "conceptual" ? "conceitual" : "lógico"} com a ferramenta ${tool.name}.`,
      call: async (args) => {
        const r = await client.callTool({ name: tool.name, arguments: (args ?? {}) as Record<string, unknown> });
        const text = (r.content ?? []).map((c) => (c.type === "text" ? c.text : "")).join("\n");
        return { ok: !r.isError && draft !== null, text };
      },
    });
    if (!draft) throw new AiError("no_model", "A IA não criou o modelo.");
    return draft;
  } finally {
    await client.close();
    await server.close();
  }
}
