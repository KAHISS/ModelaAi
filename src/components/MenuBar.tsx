"use client";
import { useEffect, useRef, useState } from "react";
import * as A from "@/lib/actions";
import { useStore } from "@/lib/store";

type Item = { label: string; keys?: string; run: () => void; disabled?: boolean; checked?: boolean } | "-";

export function MenuBar() {
  const s = useStore();
  const [open, setOpen] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const diagram = s.view !== "physical";
  const none = !s.selection.length;
  const zoom = (f: number) => {
    if (s.view === "physical") return;
    const v = s.viewports[s.view];
    const el = document.querySelector(".canvas")!.getBoundingClientRect();
    const z = Math.min(3, Math.max(0.2, f ? v.zoom * f : 1));
    const [cx, cy] = [el.width / 2, el.height / 2];
    s.set({ viewports: { ...s.viewports, [s.view]: { zoom: z, x: cx - ((cx - v.x) / v.zoom) * z, y: cy - ((cy - v.y) / v.zoom) * z } } });
  };

  const menus: [string, Item[]][] = [
    ["Arquivo", [
      { label: "Novo projeto", run: A.createNew },
      { label: "Abrir projeto ou .brM3…", keys: "Ctrl+O", run: A.pickFile },
      { label: "Salvar projeto", keys: "Ctrl+S", run: A.saveProject },
      "-",
      { label: "Exportar imagem PNG", run: () => void A.exportPng(), disabled: !diagram },
      { label: "Exportar imagem SVG", run: A.exportSvg, disabled: !diagram },
      { label: "Exportar SQL", run: A.exportSql },
      { label: "Exportar para brModelo (.brM3)", run: () => void A.exportBrm3(), disabled: !diagram },
      { label: "Imprimir diagrama…", keys: "Ctrl+P", run: A.printDiagram, disabled: !diagram },
      "-",
      { label: "Carregar exemplo", run: A.loadExample },
    ]],
    ["Editar", [
      { label: "Desfazer", keys: "Ctrl+Z", run: s.undo, disabled: !s.past.length },
      { label: "Refazer", keys: "Ctrl+Y", run: s.redo, disabled: !s.future.length },
      "-",
      { label: "Recortar", keys: "Ctrl+X", run: () => { s.copy(); s.remove(); }, disabled: none },
      { label: "Copiar", keys: "Ctrl+C", run: s.copy, disabled: none },
      { label: "Colar", keys: "Ctrl+V", run: s.paste, disabled: !s.clipboard || !diagram },
      { label: "Apagar", keys: "Del", run: s.remove, disabled: none },
      "-",
      { label: "Selecionar tudo", keys: "Ctrl+A", run: s.selectAll, disabled: !diagram },
    ]],
    ["Exibir", [
      { label: "Enquadrar diagrama", keys: "Ctrl+0", run: () => s.set({ fitRequest: s.fitRequest + 1 }), disabled: !diagram },
      { label: "Aproximar", keys: "Ctrl++", run: () => zoom(1.25), disabled: !diagram },
      { label: "Afastar", keys: "Ctrl+-", run: () => zoom(0.8), disabled: !diagram },
      { label: "Tamanho real", run: () => zoom(0), disabled: !diagram },
      "-",
      { label: "Mostrar grade", checked: s.prefs.grid, run: () => s.setPrefs({ grid: !s.prefs.grid }) },
      { label: "Ajustar à grade", checked: s.prefs.snap, run: () => s.setPrefs({ snap: !s.prefs.snap }) },
      { label: "Tema escuro", checked: s.prefs.theme === "dark", run: () => s.setPrefs({ theme: s.prefs.theme === "dark" ? "light" : "dark" }) },
    ]],
    ["Diagrama", [
      ...(s.view === "conceptual" ? [{ label: "Organizar diagrama", run: s.arrange, disabled: !s.project.conceptual.nodes.length }] : []),
      { label: s.view === "logical" ? "Organizar tabelas" : "Organizar atributos", run: s.organize, disabled: !diagram },
      { label: "Gerar a partir de regras…", run: () => s.set({ sideTab: "rules", ...(diagram ? {} : { view: "conceptual" }) }) },
      { label: "Configurar IA…", run: () => s.set({ dialog: "ai" }) },
      { label: "Converter para lógico…", run: () => s.set({ dialog: "convert" }), disabled: !s.project.conceptual.nodes.length },
      { label: "Ver modelo físico (SQL)", run: () => s.setView("physical") },
    ]],
    ["Ajuda", [{ label: "Atalhos e notação", keys: "F1", run: () => s.set({ dialog: "help" }) }]],
  ];

  useEffect(() => {
    if (open === null) return;
    const close = (e: PointerEvent) => { if (!bar.current?.contains(e.target as Node)) setOpen(null); };
    window.addEventListener("pointerdown", close);
    bar.current?.querySelector<HTMLButtonElement>("[role=menu] button:not(:disabled)")?.focus();
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);

  const onKey = (e: React.KeyboardEvent) => {
    if (open === null) return;
    e.stopPropagation();
    const items = [...bar.current!.querySelectorAll<HTMLButtonElement>("[role=menu] button:not(:disabled)")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => { e.preventDefault(); items[(i + items.length) % items.length]?.focus(); };
    if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "ArrowRight") { e.preventDefault(); setOpen((open + 1) % menus.length); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); setOpen((open + menus.length - 1) % menus.length); }
    else if (e.key === "Escape") { setOpen(null); bar.current!.querySelectorAll<HTMLButtonElement>(".menu > button")[open]?.focus(); }
  };

  return (
    <nav className="menubar" ref={bar} onKeyDown={onKey} aria-label="Menu principal">
      {menus.map(([title, items], i) => (
        <div className="menu" key={title}>
          <button aria-haspopup="menu" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)} onPointerEnter={() => open !== null && setOpen(i)}>{title}</button>
          {open === i && (
            <div role="menu" className="menu-list">
              {items.map((it, k) => it === "-" ? <hr key={k} /> : (
                <button key={it.label} role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={it.checked} disabled={it.disabled} onClick={() => { setOpen(null); it.run(); }}>
                  <span className="tick">{it.checked ? "✓" : ""}</span><span className="grow">{it.label}</span>{it.keys && <kbd>{it.keys}</kbd>}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}
