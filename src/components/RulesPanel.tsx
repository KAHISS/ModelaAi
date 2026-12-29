"use client";
import { useEffect, useRef, useState } from "react";
import { MAX_RULE_LENGTH, MAX_RULES, providerById } from "@/lib/ai/catalog";
import { cancelGeneration, generateModel } from "@/lib/actions";
import { loadConfig, modelOf } from "@/lib/ai/client";
import type { Target } from "@/lib/ai/spec";
import { newId } from "@/lib/ids";
import { useStore } from "@/lib/store";
import type { Rule } from "@/lib/types";

/** Uma regra por linha; tira os marcadores de lista de textos colados. */
const split = (text: string) => text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean);

/** O que está no campo e ainda não virou regra; sobrevive à troca de aba. */
let unsaved = "";

export function RulesPanel() {
  const { project, view, apply, set, dialog, generating, aiError } = useStore();
  const { rules } = project;
  const [text, setDraft] = useState(unsaved);
  const setText = (v: string) => { unsaved = v; setDraft(v); };
  const [target, setTarget] = useState<Target>(view === "logical" ? "logical" : "conceptual");
  const [config, setConfig] = useState(loadConfig);
  const field = useRef<HTMLTextAreaElement>(null);

  // A configuração muda no diálogo; relê quando ele fecha.
  useEffect(() => { if (!dialog) setConfig(loadConfig()); }, [dialog]);

  const change = (fn: (r: Rule[]) => Rule[], key?: string) => apply((p) => ({ ...p, rules: fn(p.rules) }), key);
  const lines = split(text);
  const several = lines.length > 1;
  const tooLong = text.trim().length > MAX_RULE_LENGTH;
  const room = MAX_RULES - rules.length;
  const add = (items: string[]) => {
    if (!items.length || items.length > room || items.some((t) => t.length > MAX_RULE_LENGTH)) return;
    change((r) => [...r, ...items.map((t) => ({ id: newId("rg"), text: t }))]);
    setText("");
    field.current?.focus();
  };

  const run = () => {
    // O que ainda está no campo entra como um texto só: a IA lê tudo junto de qualquer forma.
    const pending = several ? [text.trim()] : lines;
    const list = [...rules.map((r) => r.text.trim()), ...pending].filter(Boolean);
    add(pending);
    void generateModel(target, list);
  };

  const busy = generating !== null;
  const replaces = target === "conceptual" ? project.conceptual.nodes.length > 0 : project.logical.tables.length > 0;
  return (
    <div className="props">
      <section>
        <h2>Regras de negócio</h2>
        <form className="new-rule" onSubmit={(e) => { e.preventDefault(); add(several ? [text.trim()] : lines); }}>
          <textarea ref={field} data-draft rows={3} value={text} placeholder="Escreva uma regra ou cole um texto inteiro" aria-label="Nova regra de negócio"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !text.includes("\n")) { e.preventDefault(); add(lines); } }} />
          <div className="row">
            <button className="btn" disabled={!lines.length || tooLong || room < 1}>{several ? "Adicionar texto inteiro" : "Adicionar"}</button>
            {several && <button type="button" className="btn" disabled={lines.length > room || lines.some((l) => l.length > MAX_RULE_LENGTH)} onClick={() => add(lines)}>Separar em {lines.length} regras</button>}
          </div>
          {tooLong && <p className="failure" role="alert">O texto tem {text.trim().length.toLocaleString("pt-BR")} caracteres e o limite por regra é {MAX_RULE_LENGTH.toLocaleString("pt-BR")}. Divida em partes.</p>}
          {lines.length > room && <p className="hint">Cabem até {MAX_RULES} regras; restam {room}.</p>}
        </form>
        {rules.length === 0 ? <p className="hint">Vale uma regra por vez, uma lista ou um texto corrido, sem tópicos. Quanto mais as regras disserem sobre quantidades e obrigatoriedade, melhor o modelo.</p> : (
          <ol className="rules">
            {rules.map((r, i) => (
              <li key={r.id}>
                <textarea rows={Math.min(8, r.text.split("\n").length)} aria-label={`Regra ${i + 1}`} value={r.text} maxLength={MAX_RULE_LENGTH}
                  onChange={(e) => { const v = e.target.value; change((all) => all.map((x) => (x.id === r.id ? { ...x, text: v } : x)), `rule:${r.id}`); }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !r.text.includes("\n")) { e.preventDefault(); field.current?.focus(); } }}
                  onBlur={() => { if (!r.text.trim()) change((all) => all.filter((x) => x.id !== r.id)); }} />
                <button type="button" className="icon" aria-label={`Apagar regra ${i + 1}`} title="Apagar regra" onClick={() => change((all) => all.filter((x) => x.id !== r.id))}>×</button>
              </li>
            ))}
          </ol>
        )}
      </section>
      <fieldset disabled={busy}>
        <legend>Gerar</legend>
        <label className="check"><input type="radio" name="target" checked={target === "conceptual"} onChange={() => setTarget("conceptual")} /><span>Modelo conceitual</span></label>
        <label className="check"><input type="radio" name="target" checked={target === "logical"} onChange={() => setTarget("logical")} /><span>Modelo lógico</span></label>
      </fieldset>
      <section>
        {busy ? <Progress since={generating} cancel={cancelGeneration} />
          : <button className="btn primary wide" disabled={(!rules.length && !lines.length) || tooLong || (lines.length > 0 && room < 1)} onClick={run}>Gerar modelo</button>}
        <p className="hint">
          {providerById(config.provider).label}{modelOf(config) && `, ${modelOf(config)}`}. <button className="link" onClick={() => set({ dialog: "ai" })}>Configurar</button>
        </p>
        {replaces && !busy && <p className="hint">Substitui o modelo {target === "conceptual" ? "conceitual" : "lógico"} atual. Dá para desfazer.</p>}
        {aiError && !busy && <p className="failure" role="alert">{aiError}</p>}
      </section>
    </div>
  );
}

function Progress({ since, cancel }: { since: number; cancel: () => void }) {
  const [now, setNow] = useState(since);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return (
    <div className="row">
      <span className="grow" role="status">Gerando o modelo… <span aria-hidden>{Math.max(0, Math.round((now - since) / 1000))} s</span></span>
      <button className="btn" onClick={cancel}>Cancelar</button>
    </div>
  );
}
