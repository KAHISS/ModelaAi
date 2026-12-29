"use client";
import { useEffect, useState } from "react";
import { PROVIDERS, providerById, type ProviderId } from "@/lib/ai/catalog";
import { loadConfig, requestConfigured, requestModelList, saveConfig } from "@/lib/ai/client";
import { desktop } from "@/lib/desktop";
import { useStore } from "@/lib/store";
import { Check, Modal, Select } from "./ui";

export function AiDialog() {
  const set = useStore((s) => s.set);
  const [c, setC] = useState(loadConfig);
  const [ready, setReady] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [list, setList] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [urlError, setUrlError] = useState("");
  const app = desktop();
  const p = providerById(c.provider);
  const close = () => set({ dialog: null });

  useEffect(() => { requestConfigured().then(setReady, () => {}); }, []);
  useEffect(() => { desktop()?.baseUrl().then(setBaseUrl, () => {}); }, []);
  useEffect(() => { setList([]); setStatus(""); }, [c.provider]);

  const search = async () => {
    setStatus("Buscando…");
    try {
      const models = await requestModelList(c.provider, c.keys[c.provider], app && c.provider === "compatible" ? baseUrl?.trim() : undefined);
      setList(models);
      setStatus(models.length ? `Conexão funcionando: ${models.length === 1 ? "1 modelo disponível" : `${models.length} modelos disponíveis`}.` : "O provedor não listou nenhum modelo.");
    } catch (e) { setStatus(e instanceof Error ? e.message : "Não foi possível buscar os modelos."); }
  };
  const save = async () => {
    if (app && c.provider === "compatible" && baseUrl !== null) {
      const error = await app.saveBaseUrl(baseUrl).catch(() => "Não foi possível gravar o endereço.");
      if (error) return setUrlError(error);
    }
    saveConfig(c);
    set({ dialog: null, aiError: "" });
  };
  const url = `${window.location.origin}/api/mcp`;

  return (
    <Modal wide title="Configurar IA" onClose={close} footer={
      <>
        <button className="btn" onClick={close}>Cancelar</button>
        <button className="btn primary" onClick={() => void save()}>Salvar</button>
      </>
    }>
      <Select label="Provedor" value={c.provider} options={PROVIDERS.map(({ id, label }) => ({ id, label }))} onChange={(provider: ProviderId) => setC({ ...c, provider })} />
      {c.provider === "compatible" && !app && !ready.compatible && <p className="callout">Defina <b>COMPATIBLE_BASE_URL</b> no <b>.env</b> do servidor e reinicie-o.</p>}
      {c.provider === "compatible" && app && (
        <div className="field">
          <label htmlFor="ai-url">Endereço do provedor</label>
          <input id="ai-url" className="mono" autoComplete="off" spellCheck={false} value={baseUrl ?? ""} placeholder="Ex.: http://localhost:11434/v1"
            aria-invalid={!!urlError} aria-describedby={urlError ? "ai-url-error" : undefined} onChange={(e) => { setBaseUrl(e.target.value); setUrlError(""); }} />
          {urlError && <span className="hint bad" id="ai-url-error" role="alert">{urlError}</span>}
        </div>
      )}
      <div className="field">
        <label htmlFor="ai-key">Chave de API</label>
        <input id="ai-key" type="password" autoComplete="off" spellCheck={false} value={c.keys[c.provider] ?? ""}
          placeholder={ready[c.provider] && c.provider !== "compatible" ? "Já configurada no servidor" : c.provider === "compatible" ? "Só se o provedor exigir" : ""}
          onChange={(e) => setC({ ...c, keys: { ...c.keys, [c.provider]: e.target.value } })} />
        {p.keysUrl && <span className="hint"><a className="link" href={p.keysUrl} target="_blank" rel="noreferrer">Criar uma chave</a>. O uso é cobrado pelo provedor.</span>}
      </div>
      <Check label={app ? "Lembrar as chaves neste computador" : "Lembrar as chaves neste navegador"} checked={c.remember} onChange={(remember) => setC({ ...c, remember })} />
      <div className="field">
        <label htmlFor="ai-model">Modelo de IA</label>
        <div className="row">
          <input id="ai-model" className="grow mono" list="ai-models" spellCheck={false} value={c.models[c.provider] ?? ""} placeholder={p.model || "Ex.: qwen3"} onChange={(e) => setC({ ...c, models: { ...c.models, [c.provider]: e.target.value } })} />
          <datalist id="ai-models">{list.map((m) => <option key={m} value={m} />)}</datalist>
          <button className="btn" onClick={() => void search()}>Testar e listar modelos</button>
        </div>
        <span className="hint" role="status">{status}</span>
      </div>
      <section>
        <h3>Usar sem chave, por um cliente MCP</h3>
        <code className="code">{url}</code>
        <p className="hint">No Claude Code:</p>
        <code className="code">claude mcp add --transport http modelaai {url}</code>
      </section>
    </Modal>
  );
}
