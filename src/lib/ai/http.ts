import { AiError } from "./providers";

export const fail = (e: AiError) => Response.json({ error: { code: e.code, message: e.message } }, { status: e.status });

/** Só a própria página pode usar as rotas que gastam a chave: outro site aberto no navegador é barrado. */
export function foreign(request: Request): Response | null {
  const origin = request.headers.get("origin");
  let same = true;
  // No aplicativo só existe o endereço local; outro nome apontando para cá seria um site tentando se passar por ele.
  if (process.env.MODELADOR_DESKTOP && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(request.headers.get("host") ?? "")) return fail(new AiError("forbidden_origin", "Pedido vindo de outro site.", 403));
  try { same = !origin || new URL(origin).host === request.headers.get("host"); } catch { same = false; }
  return same ? null : fail(new AiError("forbidden_origin", "Pedido vindo de outro site.", 403));
}

const MAX_BODY = 512 * 1024;

export async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > MAX_BODY) throw new AiError("too_large", "O pedido é grande demais.", 413);
  try { return JSON.parse(text); } catch { throw new AiError("bad_request", "O pedido não é um JSON válido.", 400); }
}
