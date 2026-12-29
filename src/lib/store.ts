import { create } from "zustand";
import * as C from "./conceptual";
import type { Draft } from "./ai/server";
import { convert, type ConvertOptions } from "./convert";
import { newId } from "./ids";
import { arrangeConceptual } from "./layout";
import * as L from "./logical";
import { newProject, parseProject } from "./project";
import type { ConceptualModel, LogicalModel, Note, PhysicalOptions, Project } from "./types";

export type View = "conceptual" | "logical" | "physical";
export type Tool =
  | "select" | "connect"
  | "entity" | "relationship" | "self" | "associative" | "attribute" | "identifier" | "composite" | "multivalued"
  | "specialization" | "specialization2" | "union" | "union2" | "note"
  | "table" | "field";
export interface Viewport { x: number; y: number; zoom: number }
export interface Toast { id: number; text: string; undo?: boolean; tone?: "error" }
export type Dialog = null | "convert" | "help" | "ai" | { warnings: string[] };
export type SideTab = "props" | "rules" | "tree" | "issues";

const HISTORY = 100;
const STORAGE = "model-ai:project";
const PREFS = "model-ai:prefs";

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  /** Edições seguidas com a mesma chave viram um único passo de desfazer. */
  mergeKey: string | null;
  view: View;
  selection: string[];
  tool: Tool;
  viewports: Record<"conceptual" | "logical", Viewport>;
  /** Incrementado para pedir ao canvas que enquadre o diagrama. */
  fitRequest: number;
  /** Pede ao canvas que centralize um objeto. */
  focusRequest: { id: string; n: number } | null;
  prefs: { grid: boolean; snap: boolean; theme: "light" | "dark" };
  editing: string | null;
  /** Objeto que acabou de ser criado e está com o nome aberto para edição. */
  created: string | null;
  toast: Toast | null;
  dialog: Dialog;
  sideTab: SideTab;
  /** Geração com IA em andamento (início, em ms) e a última falha. */
  generating: number | null;
  aiError: string;
  clipboard: { conceptual?: ConceptualModel; logical?: LogicalModel; pastes: number } | null;
  set: (patch: Partial<State>) => void;
  apply: (fn: (p: Project) => Project, key?: string) => void;
  conceptual: (fn: (m: ConceptualModel) => ConceptualModel, key?: string) => void;
  logical: (fn: (m: LogicalModel) => LogicalModel, key?: string) => void;
  physical: (patch: Partial<PhysicalOptions>) => void;
  undo: () => void;
  redo: () => void;
  notify: (text: string, extra?: Partial<Toast>) => void;
  setView: (v: View) => void;
  setPrefs: (p: Partial<State["prefs"]>) => void;
  reveal: (id: string) => void;
  /** Aplica o resultado de uma ligação ou mostra o motivo da recusa. */
  connect: (r: C.ConnectResult) => void;
  connectTables: (parent: string, child: string) => void;
  remove: () => void;
  copy: () => void;
  paste: () => void;
  selectAll: () => void;
  move: (dx: number, dy: number, key?: string) => void;
  organize: () => void;
  /** Reposiciona o diagrama conceitual inteiro. */
  arrange: () => void;
  runConversion: (o: ConvertOptions) => void;
  open: (p: Project, view: View, message: string) => void;
  /** Troca o modelo pelo que a IA criou e mostra o que ela precisou supor. */
  applyDraft: (d: Draft) => void;
}

export const useStore = create<State>()((set, get) => ({
  project: newProject(),
  past: [], future: [], mergeKey: null,
  view: "conceptual", selection: [], tool: "select",
  viewports: { conceptual: { x: 0, y: 0, zoom: 1 }, logical: { x: 0, y: 0, zoom: 1 } },
  fitRequest: 0, focusRequest: null, prefs: { grid: true, snap: true, theme: "light" }, editing: null, created: null, toast: null, dialog: null, sideTab: "props", generating: null, aiError: "", clipboard: null,

  set: (patch) => set(patch),
  apply: (fn, key) => {
    const { project, past, mergeKey, toast } = get();
    const next = fn(project);
    if (next === project) return;
    const merge = !!key && key === mergeKey;
    // O "Desfazer" do aviso só vale para a ação que ele anuncia.
    if (toast?.undo) set({ toast: null });
    set({ project: next, future: [], mergeKey: key ?? null, past: merge ? past : [...past, project].slice(-HISTORY) });
  },
  conceptual: (fn, key) => get().apply((p) => { const m = fn(p.conceptual); return m === p.conceptual ? p : { ...p, conceptual: m }; }, key),
  logical: (fn, key) => get().apply((p) => { const m = fn(p.logical); return m === p.logical ? p : { ...p, logical: m }; }, key),
  physical: (patch) => get().apply((p) => ({ ...p, physical: { ...p.physical, ...patch } }), `physical:${Object.keys(patch)}`),

  undo: () => {
    const { past, future, project, selection } = get();
    if (past.length) set({ project: past.at(-1)!, past: past.slice(0, -1), future: [project, ...future], mergeKey: null, selection: stillThere(past.at(-1)!, selection), editing: null, toast: null });
  },
  redo: () => {
    const { past, future, project, selection } = get();
    if (future.length) set({ project: future[0], future: future.slice(1), past: [...past, project], mergeKey: null, selection: stillThere(future[0], selection), editing: null });
  },
  notify: (text, extra) => set({ toast: { id: Date.now(), text, ...extra } }),
  setView: (view) => set({ view, selection: [], tool: "select", editing: null, mergeKey: null }),

  setPrefs: (p) => {
    const prefs = { ...get().prefs, ...p };
    set({ prefs });
    try { localStorage.setItem(PREFS, JSON.stringify(prefs)); } catch { /* preferência só desta sessão */ }
  },
  reveal: (id) => set({ selection: [id], focusRequest: { id, n: (get().focusRequest?.n ?? 0) + 1 } }),

  connect: (r) => {
    if ("error" in r) return get().notify(r.error, { tone: "error" });
    get().conceptual(() => r.model);
    set({ selection: [r.select] });
  },
  connectTables: (parent, child) => {
    const r = L.connectTables(get().project.logical, parent, child);
    if ("error" in r) return get().notify(r.error, { tone: "error" });
    get().logical(() => r.model);
    set({ selection: [r.select] });
  },

  remove: () => {
    const { selection, view } = get();
    if (!selection.length || view === "physical") return;
    if (view === "conceptual") get().conceptual((m) => C.removeConceptual(m, selection));
    else get().logical((m) => L.removeLogical(m, selection));
    set({ selection: [] });
  },
  copy: () => {
    const { selection, view, project } = get();
    if (!selection.length) return;
    if (view === "conceptual") {
      const conceptual = C.sliceConceptual(project.conceptual, selection);
      if (conceptual.nodes.length) set({ clipboard: { conceptual, pastes: 0 } });
    } else if (view === "logical") {
      const m = project.logical;
      const has = (id: string) => selection.includes(id);
      const logical = { tables: m.tables.filter((t) => has(t.id)), notes: m.notes.filter((n) => has(n.id)), foreignKeys: m.foreignKeys.filter((f) => has(f.tableId) && has(f.refTableId)) };
      if (logical.tables.length || logical.notes.length) set({ clipboard: { logical, pastes: 0 } });
    }
  },
  paste: () => {
    const { clipboard, view, selection, project } = get();
    if (!clipboard) return;
    const d = 30 * (clipboard.pastes + 1);
    let ids: string[] = [];
    if (view === "conceptual" && clipboard.conceptual) {
      const clip = clipboard.conceptual;
      let owner: string | null = null;
      if (clip.nodes.every((n) => n.kind === "attribute")) {
        // Só atributos: vão para o objeto selecionado (ou o dono do atributo selecionado); sem isso, para o dono original.
        const of = (id: string) => { const n = C.nodeById(project.conceptual, id); return n?.kind === "attribute" ? n.ownerId : n && C.canOwnAttributes(n) ? n.id : null; };
        const root = clip.nodes.find((n) => n.kind === "attribute" && !clip.nodes.some((o) => o.id === n.ownerId));
        const original = root?.kind === "attribute" && C.nodeById(project.conceptual, root.ownerId) ? root.ownerId : null;
        owner = (selection.length ? of(selection[0]) : null) ?? original;
        if (!owner) return get().notify("Selecione a entidade ou o relacionamento que receberá o atributo.", { tone: "error" });
      }
      get().conceptual((m) => { const [next, added] = C.pasteConceptual(m, clip, d, d, owner); ids = added; return next; });
    } else if (view === "logical" && clipboard.logical) {
      get().logical((m) => { const [next, added] = pasteLogical(m, clipboard.logical!, d); ids = added; return next; });
    } else return get().notify("O conteúdo copiado é de outro tipo de modelo.", { tone: "error" });
    set({ selection: ids, clipboard: { ...clipboard, pastes: clipboard.pastes + 1 } });
  },
  selectAll: () => {
    const { view, project: p } = get();
    if (view === "conceptual") set({ selection: p.conceptual.nodes.map((n) => n.id) });
    if (view === "logical") set({ selection: [...p.logical.tables, ...p.logical.notes].map((n) => n.id) });
  },
  move: (dx, dy, key) => {
    const { selection, view } = get();
    if (view === "conceptual") get().conceptual((m) => C.moveConceptual(m, selection, dx, dy), key);
    if (view === "logical") get().logical((m) => L.moveLogical(m, selection, dx, dy), key);
  },
  arrange: () => {
    get().conceptual(arrangeConceptual);
    set({ fitRequest: get().fitRequest + 1 });
    get().notify("Diagrama organizado.", { undo: true });
  },
  organize: () => {
    const { view, selection } = get();
    if (view === "logical") get().logical(L.organizeTables);
    if (view === "conceptual")
      get().conceptual((m) => {
        const owners = m.nodes.filter((n) => (C.isEntityLike(n) || n.kind === "relationship") && C.attributesOf(m, n.id).length);
        const chosen = owners.filter((n) => selection.includes(n.id));
        return (chosen.length ? chosen : owners).reduce((acc, n) => C.organizeAttributes(acc, n.id), m);
      });
    if (view === "logical") set({ fitRequest: get().fitRequest + 1 });
  },

  runConversion: (options) => {
    const { model, warnings } = convert(get().project.conceptual, options);
    get().logical(() => model);
    set({ view: "logical", selection: [], tool: "select", editing: null, fitRequest: get().fitRequest + 1, dialog: warnings.length ? { warnings } : null });
    get().notify(`Modelo lógico criado com ${model.tables.length} tabela${model.tables.length === 1 ? "" : "s"}.`, { undo: true });
  },
  applyDraft: (d) => {
    get().apply((p) => (d.kind === "conceptual" ? { ...p, conceptual: d.model } : { ...p, logical: d.model }));
    set({ view: d.kind, selection: [], tool: "select", editing: null, fitRequest: get().fitRequest + 1, dialog: d.assumptions.length ? { warnings: d.assumptions } : null });
    get().notify(`Modelo ${d.kind === "conceptual" ? "conceitual" : "lógico"} criado a partir das regras.`, { undo: true });
  },
  open: (project, view, message) => {
    get().apply(() => project);
    set({ view, selection: [], tool: "select", editing: null, dialog: null, fitRequest: get().fitRequest + 1 });
    get().notify(message, { undo: true });
  },
}));

/** Mantém selecionado o que continua existindo, para o painel não fechar ao desfazer. */
function stillThere({ conceptual: c, logical: l }: Project, ids: string[]): string[] {
  const all = new Set([...c.nodes, ...c.links, ...l.tables, ...l.foreignKeys, ...l.notes].map((x) => x.id));
  return ids.filter((id) => all.has(id));
}

function pasteLogical(m: LogicalModel, clip: LogicalModel, d: number): [LogicalModel, string[]] {
  const ids = new Map<string, string>();
  const re = (id: string) => { if (!ids.has(id)) ids.set(id, newId("c")); return ids.get(id)!; };
  const taken = m.tables.map((t) => t.name);
  const tables = clip.tables.map((t) => {
    let name = t.name;
    for (let i = 2; taken.some((x) => x.toLowerCase() === name.toLowerCase()); i++) name = `${t.name}_${i}`;
    taken.push(name);
    return {
      ...t, id: re(t.id), name, x: t.x + d, y: t.y + d, fields: t.fields.map((f) => ({ ...f, id: re(f.id) })),
      uniques: t.uniques.map((u) => ({ ...u, id: re(u.id), fieldIds: u.fieldIds.map(re) })),
    };
  });
  const foreignKeys = clip.foreignKeys.map((f) => ({ ...f, id: re(f.id), name: "", tableId: re(f.tableId), refTableId: re(f.refTableId), fieldIds: f.fieldIds.map(re), refFieldIds: f.refFieldIds.map(re) }));
  const notes: Note[] = clip.notes.map((n) => ({ ...n, id: re(n.id), x: n.x + d, y: n.y + d }));
  return [
    { tables: [...m.tables, ...tables], foreignKeys: [...m.foreignKeys, ...foreignKeys], notes: [...m.notes, ...notes] },
    [...tables, ...notes].map((x) => x.id),
  ];
}

/** Restaura o último projeto e passa a gravar cada alteração neste navegador. */
export function startAutosave(): () => void {
  try {
    const prefs = JSON.parse(localStorage.getItem(PREFS) ?? "null");
    const dark = prefs ? prefs.theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
    useStore.setState({ prefs: { grid: prefs?.grid !== false, snap: prefs?.snap !== false, theme: dark ? "dark" : "light" } });
    const saved = localStorage.getItem(STORAGE);
    if (saved) useStore.setState((s) => ({ project: parseProject(saved), fitRequest: s.fitRequest + 1 }));
  } catch (e) {
    console.warn("Não foi possível restaurar o projeto salvo:", e);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let warned = false;
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    try {
      localStorage.setItem(STORAGE, JSON.stringify(useStore.getState().project));
    } catch {
      if (!warned) useStore.getState().notify("O navegador não permitiu o salvamento automático. Salve o projeto em arquivo.", { tone: "error" });
      warned = true;
    }
  };
  const flush = () => { if (timer) save(); };
  const unsub = useStore.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  });
  window.addEventListener("pagehide", flush);
  return () => { flush(); unsub(); window.removeEventListener("pagehide", flush); };
}
