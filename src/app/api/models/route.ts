import { z } from "zod";
import { PROVIDERS } from "@/lib/ai/catalog";
import { resolveKey } from "@/lib/ai/generate";
import { fail, foreign, readJson } from "@/lib/ai/http";
import { AiError, compatibleUrl, explain, listModels } from "@/lib/ai/providers";

const body = z.object({ provider: z.enum(PROVIDERS.map((p) => p.id)), apiKey: z.string().max(500).optional(), baseUrl: z.string().max(2000).optional() });

/** Diz quais provedores já têm chave no servidor, sem revelar nenhuma. */
export async function GET() {
  return Response.json({
    configured: Object.fromEntries(PROVIDERS.map((p) => [p.id, p.id === "compatible" ? !!compatibleUrl() : !!resolveKey(p.id)])),
  });
}

/** Lista os modelos da chave. É POST para a chave não ir parar na URL. */
export async function POST(request: Request) {
  const blocked = foreign(request);
  if (blocked) return blocked;
  let key: string | undefined;
  try {
    const parsed = body.safeParse(await readJson(request));
    if (!parsed.success) throw new AiError("bad_request", parsed.error.issues[0].message, 400);
    key = resolveKey(parsed.data.provider, parsed.data.apiKey);
    return Response.json({ models: await listModels(parsed.data.provider, key, parsed.data.baseUrl) });
  } catch (e) {
    return fail(explain(e, key));
  }
}
