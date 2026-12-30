import { fetchDraft, loadConfig, requestModel } from "./ai/client";
import type { Target } from "./ai/spec";
import { importBrm3 } from "./brm3/import";
import { generateDDL } from "./ddl";
import { exampleProject } from "./example";
import { moveConceptual, updateNode } from "./conceptual";
import { desktop } from "./desktop";
import { tableBox } from "./logical";
import { newProject, parseProject } from "./project";
import { useStore } from "./store";
import type { Table } from "./types";
import { EXPORT_DIAGRAM_CSS } from "@/components/diagramCss";

const state = () => useStore.getState();
const fail = (e: unknown, fallback: string) => state().notify(e instanceof Error && e.message ? e.message : fallback, { tone: "error" });
const fileName = (ext: string, suffix = "") =>
  `${state().project.name.trim().replace(/[\\/:*?"<>|]+/g, "_") || "modelo"}${suffix}.${ext}`;

function download(data: Blob, name: string) {
  const url = URL.createObjectURL(data);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const createNew = () => state().open(newProject(), "conceptual", "Projeto novo criado.");
export const loadExample = () => state().open(exampleProject(), "conceptual", "Exemplo carregado.");

export function saveProject() {
  download(new Blob([JSON.stringify(state().project, null, 2)], { type: "application/json" }), fileName(desktop() ? "mdai" : "json"));
}

export function pickFile() {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: ".mdai,.json,.brM3,.brm3" });
  input.onchange = () => { if (input.files?.[0]) void openFile(input.files[0]); };
  input.click();
}

export async function openFile(file: File) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const base = file.name.replace(/\.[^.]+$/, "");
    if (bytes[0] === 0xac && bytes[1] === 0xed) {
      const r = importBrm3(bytes);
      const project = r.type === "conceptual"
        ? { ...newProject(base), conceptual: r.model }
        : { ...newProject(base), logical: r.model };
      state().open(project, r.type, `"${file.name}" importado do brModelo.`);
      if (r.warnings.length) state().set({ dialog: { warnings: r.warnings } });
      return;
    }
    if (/\.xml$/i.test(file.name)) throw new Error("Abra o XML no brModelo e salve como .brM3 para importar aqui.");
    const project = parseProject(new TextDecoder().decode(bytes));
    state().open(project, project.conceptual.nodes.length || !project.logical.tables.length ? "conceptual" : "logical", `"${file.name}" aberto.`);
  } catch (e) {
    fail(e, "Não foi possível abrir o arquivo.");
  }
}

/** SVG independente, no tema claro, só com o conteúdo do diagrama. */
export function diagramSvg(): { svg: string; w: number; h: number } | null {
  const content = document.getElementById("diagram-content") as SVGGElement | null;
  if (!content?.childElementCount) return null;
  const pad = 24;
  const b = content.getBBox();
  const [x, y, w, h] = [Math.floor(b.x - pad), Math.floor(b.y - pad), Math.ceil(b.width + pad * 2), Math.ceil(b.height + pad * 2)];
  const clone = content.cloneNode(true) as SVGGElement;
  clone.removeAttribute("id");
  clone.querySelectorAll(".hit").forEach((el) => el.remove());
  clone.querySelectorAll(".selected,.target").forEach((el) => el.classList.remove("selected", "target"));
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" class="diagram" width="${w}" height="${h}" viewBox="${x} ${y} ${w} ${h}">` +
    `<style>${EXPORT_DIAGRAM_CSS}</style><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#ffffff"/>` +
    `${new XMLSerializer().serializeToString(clone)}</svg>`;
  return { svg, w, h };
}

const suffix = () => (state().view === "conceptual" ? "_conceitual" : "_logico");
function currentSvg() {
  const r = diagramSvg();
  if (!r) state().notify("Não há diagrama para exportar.", { tone: "error" });
  return r;
}

export function exportSvg() {
  const r = currentSvg();
  if (r) download(new Blob([r.svg], { type: "image/svg+xml" }), fileName("svg", suffix()));
}

export async function exportPng() {
  const r = currentSvg();
  if (!r) return;
  const url = URL.createObjectURL(new Blob([r.svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // Navegadores limitam o tamanho do canvas; diagramas enormes saem em escala menor.
    const scale = Math.min(2, 12_000 / Math.max(r.w, r.h));
    const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(r.w * scale), height: Math.round(r.h * scale) });
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/png"));
    if (!blob) throw new Error("Não foi possível gerar a imagem.");
    download(blob, fileName("png", suffix()));
  } catch (e) {
    fail(e, "Não foi possível gerar a imagem. Tente exportar em SVG.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function printDiagram() {
  const r = currentSvg();
  if (!r) return;
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;width:0;height:0;border:0";
  document.body.append(frame);
  const doc = frame.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><style>@page{size:${r.w > r.h ? "landscape" : "portrait"};margin:10mm}body{margin:0}svg{width:100%;height:auto;max-height:95vh}</style>${r.svg}`);
  doc.close();
  doc.title = state().project.name;
  frame.contentWindow!.onafterprint = () => frame.remove();
  frame.contentWindow!.print();
}

/** Grava o diagrama aberto no formato do brModelo. */
export async function exportBrm3() {
  const { view, project } = state();
  const { exportConceptual, exportLogical } = await import("./brm3/export");
  const empty = view === "logical" ? !project.logical.tables.length : !project.conceptual.nodes.length;
  if (empty) return state().notify("Não há diagrama para exportar.", { tone: "error" });
  try {
    const { bytes, tooDeep } = await (view === "logical" ? exportLogical(project.logical) : exportConceptual(project.conceptual));
    download(new Blob([bytes], { type: "application/octet-stream" }), fileName("brM3", suffix()));
    if (tooDeep) state().set({ dialog: { warnings: ["O diagrama é muito grande e o brModelo pode não conseguir abrir. Se isso acontecer, divida em partes."] } });
  } catch (e) {
    fail(e, "Não foi possível gerar o arquivo do brModelo.");
  }
}

export const currentSql = () => generateDDL(state().project.logical, state().project.physical, state().project.name);
export function exportSql() {
  if (!state().project.logical.tables.length) return state().notify("Crie ou converta o modelo lógico antes de exportar o SQL.", { tone: "error" });
  download(new Blob([currentSql()], { type: "application/sql" }), fileName("sql"));
}
export async function copySql() {
  const text = currentSql();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Sem https a API de área de transferência não existe.
    const ta = Object.assign(document.createElement("textarea"), { value: text });
    ta.style.cssText = "position:fixed;opacity:0";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) return state().notify("O navegador bloqueou a cópia. Use Baixar .sql.", { tone: "error" });
  }
  state().notify("SQL copiado.");
}

type Edge = "left" | "right" | "top" | "bottom" | "width" | "height";
/** Iguala bordas ou dimensões da seleção às do primeiro objeto selecionado. */
export function align(edge: Edge) {
  const { view, selection, project } = state();
  if (view === "physical" || selection.length < 2) return;
  if (view === "conceptual") {
    const base = project.conceptual.nodes.find((n) => n.id === selection[0]);
    if (!base || base.kind === "attribute") return;
    const moves: [string, number, number][] = [];
    const sizes = new Map<string, { w?: number; h?: number }>();
    for (const id of selection.slice(1)) {
      const n = project.conceptual.nodes.find((x) => x.id === id);
      if (!n || n.kind === "attribute") continue;
      if (edge === "width") sizes.set(id, { w: base.w });
      else if (edge === "height") sizes.set(id, { h: base.h });
      else moves.push([id, edge === "left" ? base.x - n.x : edge === "right" ? base.x + base.w - n.x - n.w : 0, edge === "top" ? base.y - n.y : edge === "bottom" ? base.y + base.h - n.y - n.h : 0]);
    }
    state().conceptual((m) => {
      let next = m;
      for (const [id, dx, dy] of moves) next = moveConceptual(next, [id], dx, dy);
      for (const [id, s] of sizes) next = updateNode(next, id, s);
      return next;
    });
  } else {
    state().logical((m) => {
      const base = m.tables.find((t) => t.id === selection[0]);
      if (!base) return m;
      const b = tableBox(base);
      const place = (t: Table): Table => {
        const c = tableBox(t);
        switch (edge) {
          case "left": return { ...t, x: b.x };
          case "right": return { ...t, x: b.x + b.w - c.w };
          case "top": return { ...t, y: b.y };
          case "bottom": return { ...t, y: b.y + b.h - c.h };
          default: return t; // a largura e a altura das tabelas seguem o conteúdo
        }
      };
      return { ...m, tables: m.tables.map((t) => (t.id !== base.id && selection.includes(t.id) ? place(t) : t)) };
    });
  }
}

/** Executa o atalho Ctrl+tecla no diagrama; devolve false quando a tecla não é um atalho daqui. */
export function runShortcut(key: string, shift: boolean): boolean {
  const s = useStore.getState();
  const run: Record<string, () => void> = {
    z: shift ? s.redo : s.undo, y: s.redo,
    ...(s.view !== "physical" && {
      c: s.copy, x: () => { s.copy(); s.remove(); }, v: s.paste, a: s.selectAll, p: printDiagram,
      "0": () => s.set({ fitRequest: s.fitRequest + 1 }),
    }),
  };
  if (!Object.hasOwn(run, key)) return false;
  run[key]();
  return true;
}

/** Abre o modelo criado por um cliente MCP externo, quando a página vem com `?modelo=`. */
export async function openSharedDraft() {
  const url = new URL(window.location.href);
  const id = url.searchParams.get("modelo");
  if (!id) return;
  // Sai da URL antes de buscar: recarregar a página não deve trocar o modelo de novo.
  url.searchParams.delete("modelo");
  window.history.replaceState(null, "", url);
  await openDraft(id);
}

async function openDraft(id: string) {
  const s = useStore.getState();
  try { s.applyDraft(await fetchDraft(`/api/drafts/${encodeURIComponent(id)}`)); }
  catch (e) { s.notify(e instanceof Error ? e.message : "Não foi possível abrir o modelo.", { tone: "error" }); }
}

/** No aplicativo, recebe os arquivos abertos pelo sistema e os modelos criados por clientes MCP. */
export function listenDesktop() {
  desktop()?.listen((name, bytes) => void openFile(new File([bytes], name)), (id) => void openDraft(id));
}

let generation: AbortController | null = null;

/** Gera o modelo a partir das regras. Continua mesmo que a pessoa troque de aba ou de etapa. */
export async function generateModel(target: Target, rules: string[]) {
  if (generation) return;
  const { set, applyDraft } = useStore.getState();
  const control = (generation = new AbortController());
  set({ generating: Date.now(), aiError: "" });
  try {
    const draft = await requestModel(loadConfig(), target, rules, control.signal);
    if (generation === control) applyDraft(draft);
  } catch (e) {
    if (generation === control) set({ aiError: e instanceof Error ? e.message : "Falha ao gerar o modelo." });
  } finally {
    if (generation === control) { generation = null; set({ generating: null }); }
  }
}

export function cancelGeneration() {
  generation?.abort();
  generation = null;
  useStore.setState({ generating: null });
}
