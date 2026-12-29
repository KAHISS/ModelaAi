import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bringOldData, readSettings, saveBaseUrl } from "../desktop/settings.cjs";
import { GET, POST } from "@/app/api/models/route";
import { fakeProviders } from "./fakeProviders";

let dir: string;
let file: string;
let fake: Awaited<ReturnType<typeof fakeProviders>> | undefined;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "modelaai-"));
  file = join(dir, "modelaai.env");
  vi.stubEnv("COMPATIBLE_BASE_URL", "");
  vi.stubEnv("COMPATIBLE_API_KEY", "");
});
afterEach(async () => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); await fake?.close(); fake = undefined; });

const list = async (body: object) => {
  const res = await POST(new Request("http://127.0.0.1:23710/api/models", { method: "POST", headers: { host: "127.0.0.1:23710" }, body: JSON.stringify({ provider: "compatible", ...body }) }));
  return res.json();
};

describe("dados de quando o aplicativo se chamava Modelador", () => {
  it("copia uma vez só, sem mexer na pasta antiga nem no que já é novo", () => {
    const [from, to] = [join(dir, "Modelador"), join(dir, "ModelaAi")];
    expect(bringOldData(from, to)).toBe(false);
    mkdirSync(join(from, "Local Storage/leveldb"), { recursive: true });
    writeFileSync(join(from, "Local Storage/leveldb/1.log"), "projeto");
    writeFileSync(join(from, "modelador.env"), "GEMINI_API_KEY=abc\n");
    expect(bringOldData(from, to)).toBe(true);
    expect(readFileSync(join(to, "Local Storage/leveldb/1.log"), "utf8")).toBe("projeto");
    expect(readSettings(join(to, "modelaai.env"))).toEqual({ GEMINI_API_KEY: "abc" });
    expect(readdirSync(from).sort()).toEqual(["Local Storage", "modelador.env"]);
    writeFileSync(join(to, "Local Storage/leveldb/1.log"), "projeto novo");
    expect(bringOldData(from, to)).toBe(false);
    expect(readFileSync(join(to, "Local Storage/leveldb/1.log"), "utf8")).toBe("projeto novo");
  });
});

describe("endereço do provedor no aplicativo de desktop", () => {
  it("cria, troca e remove a linha sem mexer no resto do arquivo", () => {
    expect(saveBaseUrl(file, " http://localhost:11434/v1 ")).toBe("");
    expect(readSettings(file)).toEqual({ COMPATIBLE_BASE_URL: "http://localhost:11434/v1" });
    writeFileSync(file, "# minhas chaves\r\nGEMINI_API_KEY=abc\r\nexport COMPATIBLE_BASE_URL=http://velho/v1\r\nOPENAI_API_KEY='x y'\r\n");
    expect(saveBaseUrl(file, "https://openrouter.ai/api/v1")).toBe("");
    expect(readSettings(file)).toEqual({ GEMINI_API_KEY: "abc", OPENAI_API_KEY: "x y", COMPATIBLE_BASE_URL: "https://openrouter.ai/api/v1" });
    expect(readFileSync(file, "utf8")).toContain("# minhas chaves");
    expect(saveBaseUrl(file, "")).toBe("");
    expect(readSettings(file)).toEqual({ GEMINI_API_KEY: "abc", OPENAI_API_KEY: "x y" });
    expect(readdirSync(dir)).toEqual(["modelaai.env"]);
  });
  it("recusa o que não é endereço e não altera o arquivo", () => {
    writeFileSync(file, "GEMINI_API_KEY=abc\n");
    for (const bad of ["localhost:11434", "file:///etc/passwd", "http://a/v1\nOPENAI_API_KEY=z", 'http://a/"', "http://"]) expect(saveBaseUrl(file, bad), bad).toContain("http://");
    expect(readFileSync(file, "utf8")).toBe("GEMINI_API_KEY=abc\n");
  });
  it("o servidor usa o endereço salvo sem reiniciar, e testa um digitado antes de salvar", async () => {
    fake = await fakeProviders([]);
    vi.stubEnv("MODELAAI_DESKTOP", "1");
    vi.stubEnv("MODELAAI_ENV_FILE", file);
    expect((await list({})).error.code).toBe("not_configured");
    expect((await list({ baseUrl: `${fake.url}/v1` })).models).toContain("gpt-9");
    expect((await list({ baseUrl: "localhost:11434" })).error.code).toBe("bad_url");
    saveBaseUrl(file, `${fake.url}/v1`);
    expect((await list({})).models).toContain("gpt-9");
    expect((await (await GET()).json()).configured.compatible).toBe(true);
  });
  it("fora do aplicativo, o endereço enviado pela página é ignorado", async () => {
    fake = await fakeProviders([]);
    vi.stubEnv("MODELAAI_DESKTOP", "");
    vi.stubEnv("MODELAAI_ENV_FILE", file);
    saveBaseUrl(file, `${fake.url}/v1`);
    expect((await list({ baseUrl: `${fake.url}/v1` })).error.code).toBe("not_configured");
    expect(fake.seen).toHaveLength(0);
  });
});
