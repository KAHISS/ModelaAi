"use client";
import dynamic from "next/dynamic";

/** O editor depende de localStorage e das medidas da janela, então só existe no navegador. */
const Editor = dynamic(() => import("./Editor"), { ssr: false, loading: () => <p className="loading">Abrindo o modelador…</p> });

export function EditorLoader() {
  return <Editor />;
}
