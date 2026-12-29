"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadExample, runShortcut } from "@/lib/actions";
import * as C from "@/lib/conceptual";
import { ATTR_R, fkRoutes, intersects, nodeBounds, unionRect, type Point, type Rect } from "@/lib/geometry";
import { conceptualRoutes } from "@/lib/router";
import * as L from "@/lib/logical";
import { useStore, type Tool, type Viewport } from "@/lib/store";
import type { ConceptualModel, LogicalModel } from "@/lib/types";
import { ConceptualLayer } from "./ConceptualLayer";
import { LogicalLayer } from "./LogicalLayer";

type Kind = "conceptual" | "logical";
const ZOOM = { min: 0.2, max: 3 };
const STEP = 5;

export function boundsById(view: Kind, c: ConceptualModel, l: LogicalModel): Map<string, Rect> {
  return view === "conceptual"
    ? new Map(c.nodes.map((n) => [n.id, nodeBounds(c, n)]))
    : new Map([...l.tables.map((t) => [t.id, L.tableBox(t)] as const), ...l.notes.map((n) => [n.id, { x: n.x, y: n.y, w: n.w, h: n.h }] as const)]);
}

type Drag =
  | { type: "pan"; sx: number; sy: number; from: Viewport }
  | { type: "move"; start: Point; anchor: Point; applied: Point; key: string; moved: boolean; clicked: string }
  | { type: "resize"; id: string; start: Point; w: number; h: number; key: string }
  | { type: "marquee"; start: Point; base: string[] }
  | { type: "connect"; from: string }
  | { type: "click"; at: Point };

let dragCount = 0;

export function Canvas({ view }: { view: Kind }) {
  const store = useStore();
  const { project, selection, tool, editing, prefs } = store;
  const vp = store.viewports[view];
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<Drag | null>(null);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [cursor, setCursor] = useState<Point | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);

  const bounds = useMemo(() => boundsById(view, project.conceptual, project.logical), [view, project.conceptual, project.logical]);

  const setVp = useCallback((next: Viewport) => useStore.setState((s) => ({ viewports: { ...s.viewports, [view]: next } })), [view]);
  const world = (e: { clientX: number; clientY: number }): Point => {
    const r = svg.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - vp.x) / vp.zoom, y: (e.clientY - r.top - vp.y) / vp.zoom };
  };
  /** Com o ponteiro capturado o alvo do evento é sempre o SVG; por isso o teste é por coordenada. */
  const hit = (e: { clientX: number; clientY: number }) => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return {
      id: el?.closest<SVGElement>("[data-id]")?.dataset.id ?? null,
      field: el?.closest<SVGElement>("[data-field]")?.dataset.field ?? null,
      handle: el?.closest<SVGElement>("[data-handle]")?.dataset.handle ?? null,
    };
  };

  /* ---------- enquadramento ---------- */
  const fit = useCallback(() => {
    const el = svg.current;
    if (!el) return;
    const { project: p } = useStore.getState();
    const box = unionRect([...boundsById(view, p.conceptual, p.logical).values()]);
    const { width, height } = el.getBoundingClientRect();
    if (!box) return setVp({ x: 0, y: 0, zoom: 1 });
    const zoom = Math.min(1.1, Math.max(ZOOM.min, Math.min((width - 110) / box.w, (height - 110) / box.h)));
    setVp({ zoom, x: (width - box.w * zoom) / 2 - box.x * zoom, y: (height - box.h * zoom) / 2 - box.y * zoom });
  }, [view, setVp]);

  useEffect(() => { fit(); }, [fit, store.fitRequest]);

  const focus = store.focusRequest;
  useEffect(() => {
    if (!focus || !svg.current) return;
    const { project: p, viewports } = useStore.getState();
    let b = boundsById(view, p.conceptual, p.logical).get(focus.id);
    if (!b) {
      const route = view === "conceptual" ? conceptualRoutes(p.conceptual).get(focus.id) : fkRoutes(p.logical).get(focus.id);
      if (!route) return;
      b = { ...route.points[1], w: 0, h: 0 };
    }
    const { width, height } = svg.current.getBoundingClientRect();
    const zoom = Math.max(0.8, viewports[view].zoom);
    setVp({ zoom, x: width / 2 - (b.x + b.w / 2) * zoom, y: height / 2 - (b.y + b.h / 2) * zoom });
  }, [focus, view, setVp]);

  useEffect(() => {
    const el = svg.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = useStore.getState().viewports[view];
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        const zoom = Math.min(ZOOM.max, Math.max(ZOOM.min, cur.zoom * Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0018))));
        setVp({ zoom, x: px - ((px - cur.x) / cur.zoom) * zoom, y: py - ((py - cur.y) / cur.zoom) * zoom });
      } else {
        const k = e.deltaMode ? 30 : 1;
        setVp({ ...cur, x: cur.x - (e.shiftKey ? e.deltaY : e.deltaX) * k, y: cur.y - (e.shiftKey ? 0 : e.deltaY) * k });
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement).closest("input,textarea,select,button")) return;
      e.preventDefault();
      setSpace(e.type === "keydown");
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      el.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  }, [view, setVp]);

  useEffect(() => { setSource(null); setCursor(null); setHover(null); }, [tool, view]);

  /* ---------- ferramentas ---------- */
  const finish = (id: string, keep: boolean, rename = true) =>
    useStore.setState({ selection: [id], editing: rename && !keep ? id : null, created: rename && !keep ? id : null, ...(keep ? {} : { tool: "select" as Tool }) });

  const connectConceptual = (r: C.ConnectResult, keep: boolean) => {
    if ("error" in r) return store.notify(r.error, { tone: "error" });
    store.connect(r);
    if (!keep) store.set({ tool: "select" });
  };

  const applyTool = (at: Point, target: string | null, keep: boolean) => {
    const m = useStore.getState().project.conceptual;
    const node = C.nodeById(m, target);
    switch (tool) {
      case "entity": case "relationship": case "note": case "associative": {
        if (view === "logical") {
          const n = C.makeNote(at.x, at.y);
          store.logical((l) => ({ ...l, notes: [...l.notes, n] }));
          return finish(n.id, keep);
        }
        if (tool === "associative" && node?.kind === "relationship") return connectConceptual(C.toAssociative(m, node.id), keep);
        const n = tool === "entity" ? C.makeEntity(m, at.x, at.y) : tool === "relationship" ? C.makeRelationship(m, at.x, at.y)
          : tool === "associative" ? C.makeAssociative(m, at.x, at.y) : C.makeNote(at.x, at.y);
        store.conceptual((x) => ({ ...x, nodes: [...x.nodes, n] }));
        return finish(n.id, keep);
      }
      case "attribute": case "identifier": case "multivalued": case "composite": {
        if (!node || !C.canOwnAttributes(node)) return store.notify("Clique na entidade, relacionamento ou atributo que receberá o atributo.", { tone: "error" });
        let id = "";
        store.conceptual((x) => {
          let [next, a] = C.addAttribute(x, node.id, { identifier: tool === "identifier", max: tool === "multivalued" ? null : 1, name: tool === "identifier" ? "codigo" : "Atributo" });
          id = a.id;
          if (tool === "composite") for (let i = 0; i < 2; i++) [next] = C.addAttribute(next, id);
          return next;
        });
        return finish(id, keep);
      }
      case "self": return connectConceptual(C.selfRelationship(m, target ?? ""), keep);
      case "specialization": case "specialization2": case "union": case "union2": {
        const isSpec = tool.startsWith("spec");
        if (C.isEntityLike(node)) return connectConceptual(isSpec ? C.specialize(m, node.id, tool === "specialization2" ? 2 : 0) : C.unite(m, node.id, tool === "union2" ? 2 : 0), keep);
        const n = isSpec ? C.makeSpecialization(at.x, at.y) : C.makeUnion(at.x, at.y);
        store.conceptual((x) => ({ ...x, nodes: [...x.nodes, n] }));
        return finish(n.id, keep, false);
      }
      case "table": {
        const [next, t] = L.addTable(useStore.getState().project.logical, at.x - 75, at.y - 20);
        store.logical(() => next);
        return finish(t.id, keep);
      }
      case "field": {
        if (!L.tableById(project.logical, target)) return store.notify("Clique na tabela que receberá o campo.", { tone: "error" });
        const [next, f] = L.addField(useStore.getState().project.logical, target!);
        store.logical(() => next);
        return useStore.setState({ selection: [target!], editing: keep ? null : f.id, ...(keep ? {} : { tool: "select" as Tool }) });
      }
    }
  };

  const link = (a: string, b: string, keep: boolean) => {
    setSource(null);
    if (view === "conceptual") connectConceptual(C.connect(useStore.getState().project.conceptual, a, b), keep);
    else {
      store.connectTables(a, b);
      if (!keep) store.set({ tool: "select" });
    }
  };

  /* ---------- ponteiro ---------- */
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) return;
    svg.current!.focus({ preventScroll: true });
    svg.current!.setPointerCapture(e.pointerId);
    const at = world(e);
    const h = hit(e);
    if (e.button === 1 || space) {
      e.preventDefault();
      setPanning(true);
      drag.current = { type: "pan", sx: e.clientX, sy: e.clientY, from: vp };
      return;
    }
    if (tool === "connect") {
      if (source && h.id && h.id !== source) return link(source, h.id, e.shiftKey);
      if (h.id && bounds.has(h.id)) { drag.current = { type: "connect", from: h.id }; setSource(h.id); setCursor(at); }
      else setSource(null);
      return;
    }
    if (tool !== "select") { drag.current = { type: "click", at }; return; }

    if (h.handle) {
      const b = bounds.get(h.handle)!;
      drag.current = { type: "resize", id: h.handle, start: at, w: b.w, h: b.h, key: `resize:${++dragCount}` };
      return;
    }
    if (h.id) {
      const has = selection.includes(h.id);
      if (e.shiftKey || e.ctrlKey) store.set({ selection: has ? selection.filter((i) => i !== h.id) : [...selection, h.id] });
      else if (!has) store.set({ selection: [h.id] });
      if (bounds.has(h.id) && !(has && e.shiftKey)) {
        const b = view === "conceptual" ? C.nodeById(project.conceptual, h.id)! : bounds.get(h.id)!;
        drag.current = { type: "move", start: at, anchor: { x: b.x, y: b.y }, applied: { x: 0, y: 0 }, key: `move:${++dragCount}`, moved: false, clicked: h.id };
      }
      return;
    }
    drag.current = { type: "marquee", start: at, base: e.shiftKey ? selection : [] };
    if (!e.shiftKey) store.set({ selection: [] });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (tool !== "select" && !d) {
      const h = hit(e).id;
      setHover(h && bounds.has(h) ? h : null);
    }
    if (source) { setCursor(world(e)); const h = hit(e).id; setHover(h !== source && h && bounds.has(h) ? h : null); }
    if (!d) return;
    if (d.type === "pan") return setVp({ ...d.from, x: d.from.x + e.clientX - d.sx, y: d.from.y + e.clientY - d.sy });
    const at = world(e);
    if (d.type === "move") {
      let dx = at.x - d.start.x;
      let dy = at.y - d.start.y;
      if (!d.moved && Math.hypot(dx, dy) * vp.zoom < 4) return;
      d.moved = true;
      if (e.altKey === prefs.snap) { dx = Math.round(dx); dy = Math.round(dy); }
      else { dx = Math.round((d.anchor.x + dx) / STEP) * STEP - d.anchor.x; dy = Math.round((d.anchor.y + dy) / STEP) * STEP - d.anchor.y; }
      if (dx === d.applied.x && dy === d.applied.y) return;
      store.move(dx - d.applied.x, dy - d.applied.y, d.key);
      d.applied = { x: dx, y: dy };
    } else if (d.type === "resize") {
      const size = { w: Math.max(50, Math.round((d.w + at.x - d.start.x) / STEP) * STEP), h: Math.max(30, Math.round((d.h + at.y - d.start.y) / STEP) * STEP) };
      if (view === "conceptual") store.conceptual((m) => C.updateNode(m, d.id, size), d.key);
      else store.logical((m) => ({ ...m, notes: m.notes.map((n) => (n.id === d.id ? { ...n, ...size } : n)) }), d.key);
    } else if (d.type === "marquee") {
      const r = { x: Math.min(at.x, d.start.x), y: Math.min(at.y, d.start.y), w: Math.abs(at.x - d.start.x), h: Math.abs(at.y - d.start.y) };
      setMarquee(r);
      store.set({ selection: [...new Set([...d.base, ...[...bounds].filter(([, b]) => intersects(b, r)).map(([id]) => id)])] });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setMarquee(null);
    setPanning(false);
    if (!d) return;
    if (d.type === "click") applyTool(d.at, hit(e).id, e.shiftKey);
    else if (d.type === "connect") {
      // Soltar sobre outro objeto conclui; soltar no mesmo mantém o modo "clique e clique".
      const h = hit(e).id;
      if (h && h !== d.from && bounds.has(h)) link(d.from, h, e.shiftKey);
    } else if (d.type === "move" && !d.moved && !e.shiftKey && !e.ctrlKey && selection.length > 1) store.set({ selection: [d.clicked] });
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (tool !== "select") return;
    const h = hit(e);
    if (h.field) return store.set({ editing: h.field });
    if (!h.id) return;
    const l = view === "conceptual" ? project.conceptual.links.find((x) => x.id === h.id) : undefined;
    if (l) {
      const i = C.CARDINALITIES.findIndex((c) => C.cardText(c) === C.cardText(l.card));
      return store.conceptual((m) => C.updateLink(m, l.id, { card: C.CARDINALITIES[(i + 1) % 4] }));
    }
    const n = C.nodeById(project.conceptual, h.id);
    if (view === "logical" ? bounds.has(h.id) : n && n.kind !== "specialization" && n.kind !== "union") store.set({ editing: h.id });
  };

  const src = source ? bounds.get(source) : null;
  const single = selection.length === 1 ? bounds.get(selection[0]) : undefined;
  const singleNode = view === "conceptual" ? C.nodeById(project.conceptual, selection[0]) : project.logical.notes.find((n) => n.id === selection[0]);
  const resizable = single && singleNode && !["attribute", "specialization", "union"].includes(singleNode.kind);
  const empty = bounds.size === 0;

  return (
    <div className="canvas-wrap">
      <svg
        ref={svg}
        className={`diagram canvas ${panning ? "panning" : space ? "pan" : tool !== "select" ? "placing" : ""}`}
        tabIndex={0}
        role="application"
        aria-label={view === "conceptual" ? "Diagrama conceitual" : "Diagrama lógico"}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => { drag.current = null; setMarquee(null); setPanning(false); }}
        onDoubleClick={onDoubleClick}
      >
        <defs>
          <pattern id="grid" width={20 * vp.zoom} height={20 * vp.zoom} x={vp.x} y={vp.y} patternUnits="userSpaceOnUse">
            <circle cx={1} cy={1} r={vp.zoom < 0.5 ? 0.5 : 0.9} className="grid-dot" />
          </pattern>
        </defs>
        {prefs.grid && <rect width="100%" height="100%" fill="url(#grid)" />}
        <g transform={`translate(${vp.x} ${vp.y}) scale(${vp.zoom})`}>
          <g id="diagram-content">
            {view === "conceptual"
              ? <ConceptualLayer m={project.conceptual} selection={selection} target={tool !== "select" ? hover ?? source : null} />
              : <LogicalLayer m={project.logical} selection={selection} target={tool !== "select" ? hover ?? source : null} />}
          </g>
          {resizable && <rect data-handle={selection[0]} className="handle" x={single.x + single.w - 5} y={single.y + single.h - 5} width={10} height={10} />}
          {src && cursor && <path className="rubber" d={`M${src.x + src.w / 2} ${src.y + src.h / 2}L${cursor.x} ${cursor.y}`} />}
          {marquee && <rect className="marquee" x={marquee.x} y={marquee.y} width={marquee.w} height={marquee.h} />}
        </g>
      </svg>
      {editing && <InlineEditor key={editing} view={view} id={editing} vp={vp} />}
      {empty && tool === "select" && <EmptyHint view={view} />}
    </div>
  );
}

/** Campo de texto sobre o objeto, para renomear direto no diagrama. */
function InlineEditor({ view, id, vp }: { view: Kind; id: string; vp: Viewport }) {
  const { project, conceptual, logical, set } = useStore();
  const target = useMemo((): { rect: Rect; value: string; multiline?: boolean; save: (v: string) => void } | null => {
    if (view === "conceptual") {
      const n = C.nodeById(project.conceptual, id);
      if (!n || n.kind === "specialization" || n.kind === "union") return null;
      if (n.kind === "note") return { rect: n, value: n.text, multiline: true, save: (text) => conceptual((m) => C.updateNode(m, id, { text })) };
      const b = nodeBounds(project.conceptual, n);
      const rect = n.kind === "attribute" ? { x: b.x < n.x - ATTR_R - 2 ? b.x : n.x + ATTR_R + 2, y: n.y - 11, w: Math.max(110, b.w), h: 22 }
        : n.kind === "associative" ? { x: n.x, y: n.y - 2, w: n.w, h: 22 } : { x: n.x, y: n.y + n.h / 2 - 13, w: n.w, h: 26 };
      return {
        rect, value: n.name,
        save: (name) => conceptual((m) => {
          const need = Math.round(C.textWidth(name) + 24);
          const w = n.kind === "relationship" ? Math.round(need * 1.35) : need;
          // Alarga a forma, mantendo o centro, quando o nome não cabe.
          const grow = n.kind !== "attribute" && w > n.w ? { w, x: n.x - (w - n.w) / 2 } : {};
          return C.updateNode(m, id, { name, ...grow });
        }),
      };
    }
    const m = project.logical;
    const note = m.notes.find((n) => n.id === id);
    if (note) return { rect: note, value: note.text, multiline: true, save: (text) => logical((x) => ({ ...x, notes: x.notes.map((n) => (n.id === id ? { ...n, text } : n)) })) };
    for (const t of m.tables) {
      const b = L.tableBox(t);
      if (t.id === id) return { rect: { x: b.x, y: b.y, w: b.w, h: L.HEADER_H }, value: t.name, save: (name) => logical((x) => L.updateTable(x, id, { name })) };
      const i = t.fields.findIndex((f) => f.id === id);
      if (i >= 0) return { rect: { x: b.x + 32, y: b.y + L.HEADER_H + i * L.ROW_H, w: b.w - 32, h: L.ROW_H }, value: t.fields[i].name, save: (name) => logical((x) => L.updateField(x, t.id, id, { name })) };
    }
    return null;
  }, [view, id, project, conceptual, logical]);

  const cancelled = useRef(false);
  if (!target) return null;
  const { rect, value, multiline, save } = target;
  const done = (v: string) => {
    if (!cancelled.current && v.trim() && v !== value) save(multiline ? v : v.trim());
    set({ editing: null, created: null });
  };
  const props = {
    defaultValue: value,
    className: "inline-editor",
    "aria-label": "Nome",
    autoFocus: true,
    onFocus: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => e.target.select(),
    onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => done(e.target.value),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      e.stopPropagation();
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.currentTarget.value === value) {
        // Nome ainda intocado: desfazer é do projeto e, em objeto recém-criado, copiar e recortar são do objeto.
        const created = useStore.getState().created === id;
        if (k === "z" || k === "y" || (created && (k === "c" || k === "x"))) {
          e.preventDefault();
          cancelled.current = true;
          set({ editing: null, created: null });
          runShortcut(k, e.shiftKey);
          return;
        }
      }
      if (e.key === "Escape") { cancelled.current = true; e.currentTarget.blur(); }
      if (e.key === "Enter" && !(multiline && e.shiftKey)) { e.preventDefault(); e.currentTarget.blur(); }
    },
    style: { left: rect.x * vp.zoom + vp.x, top: rect.y * vp.zoom + vp.y, width: Math.max(90, rect.w * vp.zoom), height: Math.max(24, rect.h * vp.zoom), fontSize: Math.max(12, 12 * vp.zoom) },
  };
  return multiline ? <textarea {...props} /> : <input {...props} />;
}

function EmptyHint({ view }: { view: Kind }) {
  return (
    <div className="empty">
      {view === "conceptual" ? (
        <>
          <h2>Comece pelo modelo conceitual</h2>
          <p>Escolha <b>Entidade</b> na paleta e clique aqui para posicioná-la. Você também pode abrir um arquivo <b>.brM3</b> do brModelo pelo menu Arquivo.</p>
          <p>Ou descreva suas regras de negócio e deixe a IA montar o diagrama.</p>
          <div className="row">
            <button className="btn" onClick={() => useStore.getState().set({ sideTab: "rules" })}>Escrever regras</button>
            <button className="btn" onClick={loadExample}>Carregar exemplo</button>
          </div>
        </>
      ) : (
        <>
          <h2>Nenhuma tabela ainda</h2>
          <p>Converta o modelo conceitual ou escolha <b>Tabela</b> na paleta para montar o modelo lógico do zero.</p>
          <button className="btn" onClick={() => useStore.getState().set({ dialog: "convert" })} disabled={!useStore.getState().project.conceptual.nodes.length}>Converter modelo conceitual</button>
        </>
      )}
    </div>
  );
}
