"use client";
import { useMemo, useState } from "react";
import { defaultOptions, planConversion } from "@/lib/convert";
import { useStore } from "@/lib/store";
import { validateConceptual } from "@/lib/validate";
import { Check, Modal } from "./ui";

export function ConvertDialog() {
  const { project, set, runConversion } = useStore();
  const questions = useMemo(() => planConversion(project.conceptual), [project.conceptual]);
  const errors = useMemo(() => validateConceptual(project.conceptual).filter((i) => i.level === "error"), [project.conceptual]);
  const [options, setOptions] = useState(() => defaultOptions(questions));
  const close = () => set({ dialog: null });
  const existing = project.logical.tables.length;
  return (
    <Modal wide title="Converter para o modelo lógico" onClose={close} footer={
      <>
        {existing > 0 && <span className="foot-note">Substitui as {existing} tabelas atuais. Dá para desfazer.</span>}
        <button className="btn" onClick={close}>Cancelar</button>
        <button className="btn primary" autoFocus onClick={() => runConversion(options)}>Converter</button>
      </>
    }>
      {errors.length > 0 && (
        <div className="callout"><b>O diagrama tem {errors.length} {errors.length === 1 ? "erro" : "erros"}.</b> Partes mal formadas serão ignoradas:
          <ul>{errors.slice(0, 4).map((e, i) => <li key={i}>{e.message}</li>)}</ul></div>
      )}
      <div className="checks">
        <Check label="Remover acentos e caracteres especiais dos nomes" checked={options.sanitize} onChange={(sanitize) => setOptions({ ...options, sanitize })} />
        <Check label="Deduzir tipos pelo nome do atributo (data, valor, cpf…)" checked={options.inferTypes} onChange={(inferTypes) => setOptions({ ...options, inferTypes })} />
        <Check label="Copiar textos do diagrama" checked={options.copyNotes} onChange={(copyNotes) => setOptions({ ...options, copyNotes })} />
      </div>
      {questions.length === 0 && <p className="hint">Este diagrama não exige nenhuma decisão. As regras de conversão são diretas.</p>}
      {questions.map((q) => (
        <fieldset key={q.id} className="question">
          <legend>{q.title}</legend>
          <p>{q.description}</p>
          {q.options.map((o) => (
            <label key={o.id} className="check">
              <input type="radio" name={q.id} checked={options.answers[q.id] === o.id} onChange={() => setOptions({ ...options, answers: { ...options.answers, [q.id]: o.id } })} />
              <span>{o.label}{o.id === q.recommended && <em> recomendado</em>}{o.warn && <small>{o.warn}</small>}</span>
            </label>
          ))}
        </fieldset>
      ))}
    </Modal>
  );
}
