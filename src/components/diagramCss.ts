/** Estilo do diagrama. É texto para poder ir junto na exportação de SVG/PNG. */
const LIGHT = `--d-bg:#ffffff;--d-ink:#1b2230;--d-stroke:#2b3546;--d-fill:#ffffff;--d-rel:#fff7e6;--d-assoc:#eef6f6;--d-note:#fffbe0;--d-muted:#5d6778;--d-head:#e4eeee;--d-line:#c9d0da;--d-key:#96590a;--d-fk:#0b6e6e;--d-sel:#0b7a75;`;
const DARK = `--d-bg:#161b22;--d-ink:#e6eaf0;--d-stroke:#aeb8c6;--d-fill:#212833;--d-rel:#33301f;--d-assoc:#1f3336;--d-note:#38351f;--d-muted:#97a3b4;--d-head:#23393b;--d-line:#3a4453;--d-key:#e5ae5b;--d-fk:#5cc4bd;--d-sel:#4cc9c0;`;

const RULES = `
.diagram text{font-family:"Segoe UI",system-ui,-apple-system,"Noto Sans","Liberation Sans",sans-serif;font-size:12px;fill:var(--d-ink)}
.diagram .shape{fill:var(--d-fill);stroke:var(--d-stroke);stroke-width:1.2}
.diagram .rel .shape,.diagram .inner{fill:var(--d-rel);stroke:var(--d-stroke);stroke-width:1.2}
.diagram .assoc .shape{fill:var(--d-assoc)}
.diagram .note .shape{fill:var(--d-note);stroke:var(--d-muted)}
.diagram .name{font-weight:600}
.diagram .line{fill:none;stroke:var(--d-stroke);stroke-width:1.2}
.diagram .line.weak{stroke-width:4.4}
.diagram .line.weak-gap{stroke:var(--d-bg);stroke-width:1.8}
.diagram .attr circle{fill:var(--d-bg);stroke:var(--d-stroke);stroke-width:1.2}
.diagram .attr.id circle{fill:var(--d-stroke)}
.diagram .attr.id text{font-weight:600;text-decoration:underline}
.diagram .arrow{fill:var(--d-stroke)}
.diagram .card{font-weight:600}
.diagram .role{fill:var(--d-muted);font-style:italic}
.diagram .mark{font-size:11px;fill:var(--d-muted)}
.diagram .mono{font-family:ui-monospace,"Cascadia Mono","SF Mono",Menlo,Consolas,"Liberation Mono",monospace;font-size:12px}
.diagram .head{fill:var(--d-head);stroke:none}
.diagram .rule{stroke:var(--d-line);stroke-width:1}
.diagram .type{fill:var(--d-muted)}
.diagram .pk{fill:var(--d-key);font-weight:700;font-size:10px}
.diagram .fk{fill:var(--d-fk);font-weight:700;font-size:10px}
.diagram .fkline{fill:none;stroke:var(--d-fk);stroke-width:1.3}
.diagram .fkend{fill:var(--d-fk)}
.diagram .hit{fill:none;stroke:transparent;stroke-width:12}
`;
const UI = `
.diagram [data-id]{cursor:pointer}
.diagram .movable{cursor:move}
.diagram .selected .shape,.diagram .selected .inner,.diagram .selected circle{stroke:var(--d-sel);stroke-width:2.4}
.diagram .selected .line,.diagram .selected .fkline{stroke:var(--d-sel);stroke-width:2.4}
.diagram .selected .line.weak{stroke-width:5.4}
.diagram .selected .card,.diagram .attr.selected text{fill:var(--d-sel)}
.diagram .target .shape,.diagram .target circle{stroke:var(--d-sel);stroke-width:3;stroke-dasharray:5 3}
.diagram .handle{fill:var(--d-sel);stroke:var(--d-bg);stroke-width:1.5;cursor:nwse-resize}
.diagram .marquee,.diagram .rubber{pointer-events:none}
.diagram .marquee{fill:var(--d-sel);fill-opacity:.1;stroke:var(--d-sel);stroke-width:1}
.diagram .rubber{fill:none;stroke:var(--d-sel);stroke-width:1.6;stroke-dasharray:6 4}
`;

export const PAGE_DIAGRAM_CSS = `.diagram{${LIGHT}}[data-theme=dark] .diagram{${DARK}}${RULES}${UI}`;
export const EXPORT_DIAGRAM_CSS = `.diagram{${LIGHT}}${RULES}`;
