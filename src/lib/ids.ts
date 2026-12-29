/** `crypto.randomUUID` só existe em contexto seguro (https/localhost); getRandomValues existe sempre. */
export function newId(prefix = ""): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Devolve `base`, ou `base_2`, `base_3`... se já existir (sem diferenciar maiúsculas). */
export function uniqueName(base: string, taken: Iterable<string>): string {
  const used = new Set(Array.from(taken, (n) => n.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const name = `${base}_${i}`;
    if (!used.has(name.toLowerCase())) return name;
  }
}
