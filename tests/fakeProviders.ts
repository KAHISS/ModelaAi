import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface Seen { url: string; headers: IncomingMessage["headers"]; body: any }

/** Imita as APIs dos provedores: devolve cada item de `answers` como uma chamada de ferramenta. */
export async function fakeProviders(answers: unknown[], port = 0, delay = 0) {
  const seen: Seen[] = [];
  let turn = 0;
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const c of req) text += c;
    const url = req.url ?? "";
    const body = text ? JSON.parse(text) : null;
    seen.push({ url, headers: req.headers, body });
    const auth = `${req.headers["x-api-key"] ?? ""}${req.headers.authorization ?? ""}${req.headers["x-goog-api-key"] ?? ""}`;
    if (auth.includes("ruim")) return json(res, 401, { type: "error", error: { type: "authentication_error", message: `chave invalida ${auth}` } });
    if (req.method === "GET") return json(res, 200, req.headers["x-goog-api-key"] ? { models: [{ name: "models/gemini-x", supportedActions: ["generateContent"], supportedGenerationMethods: ["generateContent"] }] } : { object: "list", data: [{ id: "gpt-9", type: "model" }, { id: "gpt-9-audio", type: "model" }], has_more: false });
    if (delay) await new Promise((r) => setTimeout(r, delay));
    const args = answers[Math.min(turn++, answers.length - 1)];
    const id = `call_${turn}`;
    if (url.includes("/messages")) return anthropic(res, body, id, args);
    if (url.includes("/responses")) return json(res, 200, { id: "r", object: "response", status: "completed", output: [{ type: "reasoning", id: "rs", summary: [], encrypted_content: "x" }, { type: "function_call", id: `f${turn}`, call_id: id, name: body.tools[0].name, arguments: JSON.stringify(args) }] });
    if (url.includes("/chat/completions")) return json(res, 200, { id: "c", object: "chat.completion", choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: body.tools[0].function.name, arguments: JSON.stringify(args) } }] } }] });
    if (url.includes(":generateContent")) return json(res, 200, { candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ thoughtSignature: "c2ln", functionCall: { id, name: body.tools[0].functionDeclarations[0].name, args } }] } }] });
    return json(res, 404, { error: { message: "rota desconhecida" } });
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function anthropic(res: ServerResponse, body: any, id: string, args: unknown) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send("message_start", { message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
  send("content_block_start", { index: 0, content_block: { type: "tool_use", id, name: body.tools[0].name, input: {} } });
  const text = JSON.stringify(args);
  for (let i = 0; i < text.length; i += 200) send("content_block_delta", { index: 0, delta: { type: "input_json_delta", partial_json: text.slice(i, i + 200) } });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: "tool_use", stop_sequence: null }, usage: { output_tokens: 5 } });
  send("message_stop", {});
  res.end();
}
