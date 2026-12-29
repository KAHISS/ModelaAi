/** Provedores aceitos. Este arquivo vai para o navegador: nada de segredos ou SDKs aqui. */
export const PROVIDERS = [
  { id: "anthropic", label: "Claude (Anthropic)", model: "claude-opus-5-6", env: "ANTHROPIC_API_KEY", keysUrl: "https://platform.claude.com/settings/keys" },
  { id: "openai", label: "OpenAI", model: "gpt-6.3-astra", env: "OPENAI_API_KEY", keysUrl: "https://platform.openai.com/api-keys" },
  { id: "gemini", label: "Gemini (Google)", model: "gemini-3.8-flash", env: "GEMINI_API_KEY", keysUrl: "https://aistudio.google.com/apikey" },
  { id: "compatible", label: "Compatível com OpenAI (Ollama, OpenRouter…)", model: "", env: "COMPATIBLE_API_KEY", keysUrl: "" },
] as const;

export type ProviderId = (typeof PROVIDERS)[number]["id"];
export const providerById = (id: string) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

export const MAX_RULES = 200;
/** Cabe um texto corrido de umas dez páginas em uma regra só. */
export const MAX_RULE_LENGTH = 30_000;
