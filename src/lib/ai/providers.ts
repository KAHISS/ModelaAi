import Anthropic from "@anthropic-ai/sdk";
import { FunctionCallingConfigMode, GoogleGenAI, type Content } from "@google/genai";
import OpenAI from "openai";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import type { ProviderId } from "./catalog";

export interface ToolSpec { name: string; description: string; schema: Record<string, unknown> }
export interface Job {
  apiKey: string | undefined;
  model: string;
  system: string;
  prompt: string;
  tool: ToolSpec;
  /** Executa a ferramenta no MCP. `ok: false` volta para a IA corrigir. */
  call: (args: unknown) => Promise<{ ok: boolean; text: string }>;
  signal: AbortSignal;
}

export class AiError extends Error {
  constructor(readonly code: string, message: string, readonly status = 502) { super(message); }
}

/** Primeira tentativa mais as correções pedidas pela ferramenta. */
const ATTEMPTS = 4;
const giveUp = (last: string) => new AiError("invalid_model", `A IA não chegou a um modelo válido em ${ATTEMPTS} tentativas. ${last}`);
const noCall = (text: string) => new AiError("no_model", text.trim() ? `A IA respondeu sem criar o modelo: ${text.trim().slice(0, 400)}` : "A IA não criou o modelo. Tente de novo ou use outro modelo.");
const truncated = () => new AiError("truncated", "A resposta da IA foi cortada antes do fim. Use menos regras ou outro modelo.");

function parseArgs(json: string): unknown {
  try { return JSON.parse(json); } catch { return { json_invalido: json.slice(0, 200) }; }
}

/** Modelos que aceitam `effort` e a troca automática quando um classificador recusa o pedido. */
const CURRENT_CLAUDE = /^claude-(opus-5(-[56])?|sonnet-5-[56]|fable-5-[12])$/;

async function anthropic(job: Job) {
  // Sem chave, o SDK procura ANTHROPIC_API_KEY ou o login do Claude Console nesta máquina.
  const client = new Anthropic(job.apiKey ? { apiKey: job.apiKey } : {});
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: job.prompt }];
  let last = "";
  for (let i = 0; i < ATTEMPTS; i++) {
    const response = await client.beta.messages.stream({
      model: job.model, max_tokens: 64000, system: job.system, messages,
      tools: [{ name: job.tool.name, description: job.tool.description, input_schema: job.tool.schema as Anthropic.Beta.BetaTool.InputSchema, eager_input_streaming: true }],
      ...(CURRENT_CLAUDE.test(job.model) && { output_config: { effort: "medium" as const }, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
    }, { signal: job.signal }).finalMessage();
    if (response.stop_reason === "refusal") throw new AiError("refused", "O Claude recusou este pedido. Revise as regras ou use outro modelo.");
    if (response.stop_reason === "max_tokens") throw truncated();
    const uses = response.content.filter((b) => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || !uses.length) throw noCall(response.content.map((b) => (b.type === "text" ? b.text : "")).join(""));
    messages.push({ role: "assistant", content: response.content });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const use of uses) {
      const r = await job.call(use.input);
      if (r.ok) return;
      last = r.text;
      results.push({ type: "tool_result", tool_use_id: use.id, is_error: true, content: r.text });
    }
    messages.push({ role: "user", content: results });
  }
  throw giveUp(last);
}

async function openai(job: Job) {
  const client = new OpenAI({ apiKey: job.apiKey });
  const input: OpenAI.Responses.ResponseInput = [{ role: "user", content: job.prompt }];
  let last = "";
  for (let i = 0; i < ATTEMPTS; i++) {
    const response = await client.responses.create({
      model: job.model, instructions: job.system, input, store: false, include: ["reasoning.encrypted_content"],
      tools: [{ type: "function", name: job.tool.name, description: job.tool.description, parameters: job.tool.schema, strict: false }],
      tool_choice: { type: "function", name: job.tool.name },
    }, { signal: job.signal });
    if (response.status === "incomplete") throw truncated();
    const calls = response.output.filter((o) => o.type === "function_call");
    if (!calls.length) throw noCall(response.output_text);
    input.push(...(response.output as OpenAI.Responses.ResponseInputItem[]));
    for (const c of calls) {
      const r = await job.call(parseArgs(c.arguments));
      if (r.ok) return;
      last = r.text;
      input.push({ type: "function_call_output", call_id: c.call_id, output: r.text });
    }
  }
  throw giveUp(last);
}

async function gemini(job: Job) {
  const client = new GoogleGenAI({ apiKey: job.apiKey });
  const contents: Content[] = [{ role: "user", parts: [{ text: job.prompt }] }];
  let last = "";
  for (let i = 0; i < ATTEMPTS; i++) {
    const response = await client.models.generateContent({
      model: job.model, contents,
      config: {
        systemInstruction: job.system, abortSignal: job.signal,
        tools: [{ functionDeclarations: [{ name: job.tool.name, description: job.tool.description, parametersJsonSchema: job.tool.schema }] }],
        toolConfig: { functionCallingConfig: { mode: FunctionCallingConfigMode.ANY, allowedFunctionNames: [job.tool.name] } },
      },
    });
    const candidate = response.candidates?.[0];
    if (candidate?.finishReason === "MAX_TOKENS") throw truncated();
    const calls = response.functionCalls ?? [];
    if (!calls.length || !candidate?.content) throw noCall(candidate?.content?.parts?.map((p) => p.text ?? "").join("") ?? "");
    // O conteúdo volta inteiro: ele carrega a assinatura do raciocínio, exigida na próxima rodada.
    contents.push(candidate.content);
    const parts: Content["parts"] = [];
    for (const c of calls) {
      const r = await job.call(c.args);
      if (r.ok) return;
      last = r.text;
      parts.push({ functionResponse: { id: c.id, name: c.name, response: { error: r.text } } });
    }
    contents.push({ role: "user", parts });
  }
  throw giveUp(last);
}

/** No aplicativo de desktop, o endereço salvo na tela; lido a cada uso para valer sem reiniciar. */
function savedBaseUrl(): string | undefined {
  const file = process.env.MODELADOR_DESKTOP && process.env.MODELADOR_ENV_FILE;
  if (!file) return undefined;
  try { return parseEnv(readFileSync(/* turbopackIgnore: true */ file, "utf8")).COMPATIBLE_BASE_URL; } catch { return undefined; }
}
export const compatibleUrl = () => (savedBaseUrl() || process.env.COMPATIBLE_BASE_URL)?.trim();

/**
 * O endereço vem só do ambiente: aceitar um do navegador deixaria a página mandar o servidor acessar a rede interna.
 * No aplicativo, quem usa é o dono da máquina, então dá para testar um endereço (`typed`) antes de salvar.
 */
function compatibleClient(apiKey: string | undefined, typed?: string) {
  const app = !!process.env.MODELADOR_DESKTOP;
  const baseURL = (app && typed?.trim()) || compatibleUrl();
  if (!baseURL) throw new AiError("not_configured", app ? "Informe o endereço do provedor em Configurar." : "Defina COMPATIBLE_BASE_URL no servidor (arquivo .env) com o endereço do provedor.", 400);
  if (!/^https?:\/\//i.test(baseURL) || !URL.canParse(baseURL)) throw new AiError("bad_url", "O endereço do provedor deve começar com http:// ou https://. Ex.: http://localhost:11434/v1", 400);
  return new OpenAI({ apiKey: apiKey ?? "sem-chave", baseURL });
}

async function compatible(job: Job) {
  const client = compatibleClient(job.apiKey);
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: "system", content: job.system }, { role: "user", content: job.prompt }];
  let last = "";
  for (let i = 0; i < ATTEMPTS; i++) {
    const response = await client.chat.completions.create({
      model: job.model, messages,
      tools: [{ type: "function", function: { name: job.tool.name, description: job.tool.description, parameters: job.tool.schema } }],
      tool_choice: { type: "function", function: { name: job.tool.name } },
    }, { signal: job.signal });
    const choice = response.choices[0];
    if (choice?.finish_reason === "length") throw truncated();
    const calls = choice?.message.tool_calls?.filter((c) => c.type === "function") ?? [];
    if (!calls.length) throw noCall(choice?.message.content ?? "");
    messages.push(choice.message);
    for (const c of calls) {
      const r = await job.call(parseArgs(c.function.arguments));
      if (r.ok) return;
      last = r.text;
      messages.push({ role: "tool", tool_call_id: c.id, content: r.text });
    }
  }
  throw giveUp(last);
}

export const RUNNERS: Record<ProviderId, (job: Job) => Promise<void>> = { anthropic, openai, gemini, compatible };

/** Modelos disponíveis para a chave, para a lista de sugestões. */
export async function listModels(provider: ProviderId, apiKey: string | undefined, baseUrl?: string): Promise<string[]> {
  const out: string[] = [];
  if (provider === "anthropic") for await (const m of new Anthropic(apiKey ? { apiKey } : {}).models.list()) out.push(m.id);
  else if (provider === "gemini") {
    for await (const m of await new GoogleGenAI({ apiKey }).models.list())
      if (m.name && m.supportedActions?.includes("generateContent")) out.push(m.name.replace(/^models\//, ""));
  } else {
    const client = provider === "openai" ? new OpenAI({ apiKey }) : compatibleClient(apiKey, baseUrl);
    try { for await (const m of client.models.list()) out.push(m.id); }
    catch (e) {
      if (provider === "compatible" && (e as { status?: unknown })?.status === 404) throw new AiError("bad_url", "Não há uma API compatível com a OpenAI neste endereço. Confira-o; ele costuma terminar em /v1.", 400);
      throw e;
    }
    // A OpenAI lista também modelos de imagem, áudio e busca, que não criam o diagrama.
    if (provider === "openai") return out.filter((id) => /^(gpt|o)[-\d]/.test(id) && !/image|audio|realtime|transcribe|tts|search|instruct/.test(id)).sort().reverse();
  }
  return out;
}

/** Traduz a falha do provedor numa mensagem útil, sem deixar a chave vazar. */
export function explain(e: unknown, apiKey: string | undefined): AiError {
  if (e instanceof AiError) return e;
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : 0;
  const raw = e instanceof Error ? e.message : String(e);
  const detail = (apiKey ? raw.replaceAll(apiKey, "•••") : raw).slice(0, 300);
  if (status === 401 || status === 403 || /api key not valid|authentication method|missing credentials/i.test(raw)) return new AiError("bad_key", "O provedor recusou a chave, ou nenhuma foi informada. Confira em Configurar.", 401);
  if (status === 404) return new AiError("unknown_model", "O provedor não encontrou este modelo. Escolha outro em Configurar.", 400);
  if (status === 429) return new AiError("rate_limit", "O provedor recusou por limite de uso ou falta de crédito. Tente mais tarde ou confira sua conta.", 429);
  if (status >= 500) return new AiError("provider_down", "O provedor está fora do ar ou sobrecarregado. Tente de novo em instantes.");
  if (status) return new AiError("provider_error", `O provedor recusou o pedido: ${detail}`);
  if (/connection|fetch failed|ECONN|ENOTFOUND/i.test(raw)) return new AiError("unreachable", "O servidor não conseguiu falar com o provedor. Confira a conexão com a internet ou, se o provedor for seu, se ele está aberto e com o endereço certo.");
  return new AiError("unexpected", `Falha ao gerar: ${detail}`);
}
