import { z } from "zod";
import { MAX_RULE_LENGTH, MAX_RULES, PROVIDERS } from "@/lib/ai/catalog";
import { generate, resolveKey } from "@/lib/ai/generate";
import { fail, foreign, readJson } from "@/lib/ai/http";
import { AiError, explain } from "@/lib/ai/providers";

const body = z.object({
  provider: z.enum(PROVIDERS.map((p) => p.id)),
  model: z.string().trim().min(1, "Escolha um modelo de IA em Configurar.").max(200),
  apiKey: z.string().max(500).optional(),
  target: z.enum(["conceptual", "logical"]),
  rules: z.array(z.string().trim().min(1).max(MAX_RULE_LENGTH, `Cada regra pode ter até ${MAX_RULE_LENGTH} caracteres.`)).min(1, "Adicione ao menos uma regra.").max(MAX_RULES, `São aceitas até ${MAX_RULES} regras.`),
});

/** Tempo total para a IA, somando as correções. */
const LIMIT_MS = 4 * 60_000;

export async function POST(request: Request) {
  const blocked = foreign(request);
  if (blocked) return blocked;
  const limit = AbortSignal.timeout(LIMIT_MS);
  const started = Date.now();
  let label = "";
  // Sem regras nem chave: só o bastante para entender uma falha pelo terminal.
  const log = (result: string) => { if (label) console.info(`[gerar] ${label}: ${result} em ${((Date.now() - started) / 1000).toFixed(1)} s`); };
  let key: string | undefined;
  try {
    const parsed = body.safeParse(await readJson(request));
    if (!parsed.success) throw new AiError("bad_request", parsed.error.issues[0].message, 400);
    const { apiKey, ...input } = parsed.data;
    key = resolveKey(input.provider, apiKey);
    label = `${input.provider}, ${input.model}, ${input.target}`;
    const draft = await generate({ ...input, apiKey: key, signal: AbortSignal.any([request.signal, limit]) });
    log("modelo criado");
    return Response.json(draft);
  } catch (e) {
    const error = limit.aborted ? new AiError("timeout", `A IA não respondeu em ${LIMIT_MS / 60_000} minutos. Tente de novo ou escolha outro modelo em Configurar.`, 504) : explain(e, key);
    log(request.signal.aborted ? "cancelado" : `falhou (${error.code})`);
    return fail(error);
  }
}
