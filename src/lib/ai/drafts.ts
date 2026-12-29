import { randomUUID } from "node:crypto";
import type { Draft } from "./server";

/*
 * Modelos criados por clientes MCP externos, à espera de serem abertos no navegador.
 * Ficam só na memória, por uma hora. O globalThis os mantém entre rotas e recargas do `next dev`.
 */
const TTL = 60 * 60_000;
const LIMIT = 50;
const store = ((globalThis as { __modelDrafts?: Map<string, { draft: Draft; at: number }> }).__modelDrafts ??= new Map());

export function saveDraft(draft: Draft): string {
  for (const [id, d] of store) if (Date.now() - d.at > TTL || store.size >= LIMIT) store.delete(id);
  const id = randomUUID();
  store.set(id, { draft, at: Date.now() });
  return id;
}

export function getDraft(id: string): Draft | null {
  const d = store.get(id);
  return d && Date.now() - d.at <= TTL ? d.draft : null;
}
