import { PROVIDERS, providerById, type ProviderId } from "./catalog";
import type { Draft } from "./server";
import type { Target } from "./spec";

/** Escolhas de IA deste navegador. Ficam fora do projeto, para a chave nunca ir no arquivo salvo. */
export interface AiConfig {
  provider: ProviderId;
  models: Partial<Record<ProviderId, string>>;
  keys: Partial<Record<ProviderId, string>>;
  remember: boolean;
}

const STORAGE = "model-ai:ai";
const empty: AiConfig = { provider: "anthropic", models: {}, keys: {}, remember: false };

export function loadConfig(): AiConfig {
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORAGE) ?? localStorage.getItem(STORAGE) ?? "null");
    if (!raw || !PROVIDERS.some((p) => p.id === raw.provider)) return empty;
    return { ...empty, ...raw };
  } catch { return empty; }
}

/** Sem "lembrar", as chaves somem ao fechar a aba; provedor e modelo continuam guardados. */
export function saveConfig(c: AiConfig) {
  try {
    sessionStorage.setItem(STORAGE, JSON.stringify(c));
    localStorage.setItem(STORAGE, JSON.stringify(c.remember ? c : { ...c, keys: {} }));
  } catch { /* vale só até recarregar a página */ }
}

export const modelOf = (c: AiConfig) => c.models[c.provider]?.trim() || providerById(c.provider).model;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const started = Date.now();
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, init);
    text = await response.text();
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    const seconds = Math.round((Date.now() - started) / 1000);
    throw new Error(seconds > 2 ? `A conexão com o servidor do modelador caiu depois de ${seconds} s. Tente de novo.` : "Não foi possível falar com o servidor do modelador. Confira se ele está rodando e recarregue a página.");
  }
  let data = null;
  try { data = JSON.parse(text); } catch { /* tratado abaixo */ }
  if (!response.ok || !data) throw new Error(data?.error?.message ?? "O servidor respondeu com um erro inesperado.");
  return data as T;
}
const post = (body: unknown, signal?: AbortSignal): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });

export const fetchDraft = (url: string) => request<Draft>(url);
export const requestModel = (c: AiConfig, target: Target, rules: string[], signal: AbortSignal) =>
  request<Draft>("/api/generate", post({ provider: c.provider, model: modelOf(c), apiKey: c.keys[c.provider] || undefined, target, rules }, signal));
export const requestModelList = (provider: ProviderId, apiKey?: string, baseUrl?: string) =>
  request<{ models: string[] }>("/api/models", post({ provider, apiKey: apiKey || undefined, baseUrl: baseUrl || undefined })).then((r) => r.models);
export const requestConfigured = () => request<{ configured: Record<ProviderId, boolean> }>("/api/models").then((r) => r.configured);
