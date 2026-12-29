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
      {c.provider === "compatible" && !app && !ready.compatible && <p className="callout">Defina <b>COMPATIBLE_BASE_URL</b> no arquivo <b>.env</b> do servidor com o endereço do provedor e reinicie o modelador.</p>}
      {c.provider === "compatible" && app && (
        <div className="field">
          <label htmlFor="ai-url">Endereço do provedor</label>
          <input id="ai-url" className="mono" autoComplete="off" spellCheck={false} value={baseUrl ?? ""} placeholder="Ex.: http://localhost:11434/v1"
            aria-invalid={!!urlError} aria-describedby="ai-url-hint" onChange={(e) => { setBaseUrl(e.target.value); setUrlError(""); }} />
          <span className={urlError ? "hint bad" : "hint"} id="ai-url-hint" role="status">{urlError || <>Ao salvar, fica gravado como COMPATIBLE_BASE_URL em {app.envFile}.</>}</span>
        </div>
      )}
      <div className="field">
        <label htmlFor="ai-key">Chave de API</label>
        <input id="ai-key" type="password" autoComplete="off" spellCheck={false} value={c.keys[c.provider] ?? ""}
          placeholder={ready[c.provider] && c.provider !== "compatible" ? "Já configurada no servidor" : c.provider === "compatible" ? "Só se o provedor exigir" : ""}
          onChange={(e) => setC({ ...c, keys: { ...c.keys, [c.provider]: e.target.value } })} />
        <span className="hint">
          {p.keysUrl && <><a className="link" href={p.keysUrl} target="_blank" rel="noreferrer">Criar uma chave</a>. </>}
          O uso da API é cobrado pelo provedor, à parte de assinaturas como Claude Pro ou ChatGPT Plus.
        </span>
      </div>
      <Check label={app ? "Lembrar as chaves neste computador" : "Lembrar as chaves neste navegador"} checked={c.remember} onChange={(remember) => setC({ ...c, remember })} hint={`Sem marcar, elas somem ao fechar ${app ? "o aplicativo" : "a aba"}.`} />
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
        <h3>Usar sem chave, pelo seu cliente de IA</h3>
        <p>O modelador também é um servidor MCP. Conecte-o ao Claude Code, ao Gemini CLI ou a outro cliente que aceite MCP por HTTP e peça para criar o modelo a partir das suas regras. O cliente devolve um link que abre o diagrama aqui.</p>
        <code className="code">{url}</code>
        <p className="hint">No Claude Code:</p>
        <code className="code">claude mcp add --transport http modelador {url}</code>
      </section>
    </Modal>
  );
}
