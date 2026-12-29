"use client";
import { useEffect, useState } from "react";
import * as A from "@/lib/actions";
import { startAutosave, useStore, type View } from "@/lib/store";
import { AiDialog } from "./AiDialog";
import { Canvas } from "./Canvas";
import { ConvertDialog } from "./ConvertDialog";
import { PAGE_DIAGRAM_CSS } from "./diagramCss";
import { MenuBar } from "./MenuBar";
import { PhysicalView } from "./PhysicalView";
import { SidePanel } from "./SidePanel";
import { TOOLS } from "./tools";
import { Modal } from "./ui";

const STAGES: [View, string][] = [["conceptual", "Conceitual"], ["logical", "Lógico"], ["physical", "Físico"]];

export default function Editor() {
  const { view, setView, project, apply, dialog, set, prefs, tool } = useStore();
  const [dropping, setDropping] = useState(false);

  useEffect(() => startAutosave(), []);
  useEffect(() => { void A.openSharedDraft(); A.listenDesktop(); }, []);
  useEffect(() => { document.documentElement.dataset.theme = prefs.theme; }, [prefs.theme]);
  useEffect(() => { document.title = `${project.name || "Sem título"} · Modelador de banco de dados`; }, [project.name]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      const el = e.target as HTMLElement;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (ctrl && k === "s") { e.preventDefault(); return A.saveProject(); }
      if (s.dialog) return;
      if (ctrl && k === "o") { e.preventDefault(); return A.pickFile(); }
      if (e.key === "F1") { e.preventDefault(); return s.set({ dialog: "help" }); }
      // Caixas de marcar e listas não editam texto: nelas os atalhos com Ctrl valem como no diagrama.
      const text = el.closest<HTMLInputElement>("textarea,input:not([type=checkbox],[type=radio])");
      if (ctrl && !e.altKey) {
        if (text) {
          // Copiar, colar etc. agem sobre o texto; desfazer usa o histórico do projeto, onde o campo já gravou.
          if (k !== "z" && k !== "y") return;
          if (text.dataset.draft !== undefined && text.value) return;
        }
        if (A.runShortcut(k, e.shiftKey)) e.preventDefault();
        return;
      }
      if (el.closest("input,textarea,select")) return;
      if (s.view === "physical" || e.altKey) return;
      if (e.key === "Escape") return s.set({ tool: "select", selection: [] });
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); return s.remove(); }
      if (e.key === "F2" && s.selection.length === 1) { e.preventDefault(); return s.set({ editing: s.selection[0] }); }
      if (e.key.startsWith("Arrow") && s.selection.length && !el.closest("button,[role=tab]")) {
        e.preventDefault();
        const d = e.shiftKey ? 20 : 5;
        return s.move(e.key === "ArrowLeft" ? -d : e.key === "ArrowRight" ? d : 0, e.key === "ArrowUp" ? -d : e.key === "ArrowDown" ? d : 0, `nudge:${s.selection.join()}`);
      }
      const def = TOOLS[s.view].flat().find((t) => t.key?.toLowerCase() === k);
      if (def && !e.shiftKey) { e.preventDefault(); s.set({ tool: def.id }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const current = view === "physical" ? null : TOOLS[view].flat().find((t) => t.id === tool);
  return (
    <div
      className="app"
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false); }}
      onDrop={(e) => { e.preventDefault(); setDropping(false); if (e.dataTransfer.files[0]) void A.openFile(e.dataTransfer.files[0]); }}
    >
      <style>{PAGE_DIAGRAM_CSS}</style>
      <header className="top">
        <MenuBar />
        <input className="project-name" aria-label="Nome do projeto" value={project.name} onChange={(e) => apply((p) => ({ ...p, name: e.target.value }), "project:name")} />
        <div className="stages" role="tablist" aria-label="Etapas do projeto">
          {STAGES.map(([id, label], i) => (
            <button key={id} role="tab" aria-selected={view === id} onClick={() => setView(id)}><span>{i + 1}</span>{label}</button>
          ))}
        </div>
        {view === "conceptual" && <button className="btn primary next" disabled={!project.conceptual.nodes.length} onClick={() => set({ dialog: "convert" })}>Converter para lógico</button>}
        {view === "logical" && <button className="btn primary next" disabled={!project.logical.tables.length} onClick={() => setView("physical")}>Gerar SQL</button>}
        {view === "physical" && <span className="next" />}
      </header>

      {view === "physical" ? <PhysicalView /> : (
        <main className="work">
          <div className="palette" role="toolbar" aria-label="Ferramentas" aria-orientation="vertical">
            {TOOLS[view].map((group, i) => (
              <div className="group" key={i}>
                {group.map((t) => (
                  <button key={t.id} aria-pressed={tool === t.id} title={`${t.hint}${t.key ? ` Atalho: ${t.key}` : ""}`} onClick={() => set({ tool: t.id, editing: null })}>
                    {t.icon}<span>{t.label}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <Canvas key={view} view={view} />
          <SidePanel />
        </main>
      )}

      <footer className="status">
        <span className="grow">{current && tool !== "select" ? <><b>{current.label}:</b> {current.hint} Shift mantém a ferramenta; Esc cancela.</> : "Salvo automaticamente neste navegador"}</span>
        {view !== "physical" && <Zoom view={view} />}
      </footer>

      {dropping && <div className="drop">Solte para abrir o arquivo</div>}
      <ToastView />
      {dialog === "convert" && <ConvertDialog />}
      {dialog === "help" && <Help />}
      {dialog === "ai" && <AiDialog />}
      {dialog && typeof dialog === "object" && (
        <Modal title="Pontos de atenção" onClose={() => set({ dialog: null })} footer={<button className="btn primary" autoFocus onClick={() => set({ dialog: null })}>Entendi</button>}>
          <ul className="plain">{dialog.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </Modal>
      )}
    </div>
  );
}

function Zoom({ view }: { view: "conceptual" | "logical" }) {
  const zoom = useStore((s) => s.viewports[view].zoom);
  const fit = useStore((s) => s.fitRequest);
  return <button className="link" title="Enquadrar diagrama" onClick={() => useStore.setState({ fitRequest: fit + 1 })}>{Math.round(zoom * 100)}%</button>;
}

function ToastView() {
  const { toast, set, undo } = useStore();
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => { if (useStore.getState().toast?.id === toast.id) set({ toast: null }); }, toast.undo ? 8000 : 4500);
    return () => clearTimeout(t);
  }, [toast, set]);
  return (
    <div className="toast-area" role="status">
      {toast && <div className={`toast ${toast.tone ?? ""}`}><span>{toast.text}</span>{toast.undo && <button onClick={undo}>Desfazer</button>}</div>}
    </div>
  );
}

function Help() {
  const close = () => useStore.setState({ dialog: null });
  const keys: [string, string][] = [
    ["Duplo clique ou F2", "Renomear; na ligação, alternar a cardinalidade"], ["Arrastar no vazio", "Selecionar vários"], ["Shift + clique", "Somar à seleção"],
    ["Espaço + arrastar", "Mover a tela"], ["Ctrl + rolagem", "Zoom"], ["Setas", "Mover a seleção (Shift: passo maior)"], ["Alt ao arrastar", "Inverter o ajuste à grade"],
    ["Ctrl+Z / Ctrl+Y", "Desfazer / refazer"], ["Ctrl+0", "Enquadrar o diagrama"], ["Del", "Apagar"], ["V, L, E, R, A…", "Ferramentas; a letra aparece na dica de cada botão"],
  ];
  return (
    <Modal wide title="Atalhos e notação" onClose={close} footer={<button className="btn primary" autoFocus onClick={close}>Fechar</button>}>
      <dl className="keys">{keys.map(([k, v]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{v}</dd></div>)}</dl>
      <h3>Cardinalidade</h3>
      <p>O par fica ao lado da entidade e diz quantas ocorrências <b>dela</b> se associam a uma ocorrência do outro lado, como no brModelo. Em Cliente (1,1) e Pedido (0,n), cada pedido tem exatamente um cliente, e cada cliente tem de zero a vários pedidos.</p>
      <h3>Conceitual</h3>
      <p>Bolinha cheia é identificador. (0,1) no atributo indica opcional; (1,n), multivalorado. Linha dupla marca a entidade fraca. Ao lado do triângulo: T total, P parcial, D disjunta, S sobreposta.</p>
      <h3>Lógico</h3>
      <p>PK é chave primária, FK estrangeira, PFK as duas, UQ único. O asterisco marca campo obrigatório. A seta aponta para a tabela referenciada.</p>
    </Modal>
  );
}
