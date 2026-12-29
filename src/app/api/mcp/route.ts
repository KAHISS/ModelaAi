import { createMcpHandler } from "@modelcontextprotocol/server";
import { saveDraft } from "@/lib/ai/drafts";
import { foreign } from "@/lib/ai/http";
import { createModelServer } from "@/lib/ai/server";

/** O mesmo servidor MCP do botão Gerar, aberto a clientes como Claude Code e Gemini CLI. */
async function handle(request: Request) {
  const blocked = foreign(request);
  if (blocked) return blocked;
  const base = `${request.headers.get("x-forwarded-proto") ?? "http"}://${request.headers.get("host")}`;
  return createMcpHandler(() => createModelServer((draft) => {
    const notes = draft.assumptions.length ? `\nSuposições registradas:\n${draft.assumptions.map((a) => `- ${a}`).join("\n")}` : "";
    const id = saveDraft(draft);
    const app = (process as { parentPort?: { postMessage: (m: unknown) => void } }).parentPort;
    if (process.env.MODELADOR_DESKTOP && app) {
      app.postMessage({ draft: id });
      return `Modelo criado e aberto no aplicativo Modelador.${notes}`;
    }
    return `Modelo criado. Peça para a pessoa abrir este endereço no navegador, em até uma hora: ${base}/?modelo=${id}${notes}`;
  })).fetch(request);
}

export { handle as DELETE, handle as GET, handle as POST };
