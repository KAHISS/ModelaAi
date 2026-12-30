/**
 * Leitor e escritor do Java Object Serialization Stream (protocolo 2), o formato dos arquivos
 * .brM3. Nenhuma classe é instanciada: os objetos viram dados, então abrir um arquivo não executa nada.
 */
export interface ClassDesc {
  name: string;
  uid: bigint;
  flags: number;
  /** `sig` é o tipo completo, só para campos de objeto e array. */
  fields: { type: string; name: string; sig: string }[];
  notes: unknown[];
  parent: ClassDesc | null;
}

/** Campos que uma classe da hierarquia grava, e o que o writeObject() dela acrescenta. */
interface Part { desc: ClassDesc; values: Record<string, unknown>; extra: unknown[] }

export class JavaObj {
  /** Da classe mais genérica para a mais específica, como no arquivo. */
  parts: Part[] = [];
  desc: ClassDesc;
  constructor(desc: ClassDesc) { this.desc = desc; }

  private owner(field: string): Part {
    const part = this.parts.findLast((p) => field in p.values);
    if (!part) throw new Error(`${this.desc.name} não tem o campo ${field}.`);
    return part;
  }
  get(field: string): unknown { return this.owner(field).values[field]; }
  obj(field: string): JavaObj { return this.get(field) as JavaObj; }
  set(values: Record<string, unknown>): this {
    for (const [k, v] of Object.entries(values)) this.owner(k).values[k] = v;
    return this;
  }
}
export class JavaArray {
  desc: ClassDesc;
  items: unknown[] | Uint8Array;
  constructor(desc: ClassDesc, items: unknown[] | Uint8Array) { this.desc = desc; this.items = items; }
}
export class JavaEnum {
  desc: ClassDesc;
  name: string;
  constructor(desc: ClassDesc, name: string) { this.desc = desc; this.name = name; }
}
/** Referência a uma classe (`Foo.class`). */
export class JavaClass {
  desc: ClassDesc | null;
  constructor(desc: ClassDesc | null) { this.desc = desc; }
}

const FIRST_HANDLE = 0x7e0000;
const EXTERNALIZABLE = 4;
const WRITE_METHOD = 1;
const END = Symbol("endBlockData");

export class JavaStreamReader {
  private pos = 0;
  private view: DataView;
  private handles: unknown[] = [];

  private bytes: Uint8Array;

  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 4 || this.u16() !== 0xaced || this.u16() !== 5)
      throw new Error("O arquivo não é um .brM3 válido.");
  }

  read(): unknown {
    const v = this.content();
    if (v === END) throw new Error("Arquivo .brM3 corrompido.");
    return v;
  }

  private u8() { return this.view.getUint8(this.pos++); }
  private u16() { const v = this.view.getUint16(this.pos); this.pos += 2; return v; }
  private i32() { const v = this.view.getInt32(this.pos); this.pos += 4; return v; }
  private i64() { const v = this.view.getBigInt64(this.pos); this.pos += 8; return v; }
  private take(n: number) {
    if (n < 0 || this.pos + n > this.bytes.length) throw new Error("Arquivo .brM3 truncado.");
    const s = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return s;
  }

  /** "Modified UTF-8" do Java: até 3 bytes por unidade UTF-16. */
  private utf(len = this.u16()): string {
    const b = this.take(len);
    let out = "";
    for (let i = 0; i < b.length; ) {
      const c = b[i++];
      if (c < 0x80) out += String.fromCharCode(c);
      else if (c >> 5 === 6) out += String.fromCharCode(((c & 31) << 6) | (b[i++] & 63));
      else out += String.fromCharCode(((c & 15) << 12) | ((b[i++] & 63) << 6) | (b[i++] & 63));
    }
    return out;
  }

  private content(): unknown {
    const tag = this.u8();
    switch (tag) {
      case 0x70: return null;
      case 0x71: {
        const index = this.i32() - FIRST_HANDLE;
        if (!(index in this.handles)) throw new Error("Referência inválida no .brM3.");
        return this.handles[index];
      }
      case 0x72: case 0x7d: this.pos--; return this.classDesc();
      case 0x73: return this.object();
      case 0x74: { const s = this.utf(); this.handles.push(s); return s; }
      case 0x7c: { const s = this.utf(Number(this.i64())); this.handles.push(s); return s; }
      case 0x75: return this.array();
      case 0x76: { const c = new JavaClass(this.classDesc()); this.handles.push(c); return c; }
      case 0x77: return this.take(this.u8());
      case 0x7a: return this.take(this.i32());
      case 0x78: return END;
      case 0x7e: {
        const desc = this.someClass();
        const slot = this.handles.push(null) - 1;
        const e = new JavaEnum(desc, this.content() as string);
        this.handles[slot] = e;
        return e;
      }
      default: throw new Error(`Marcador desconhecido 0x${tag.toString(16)} no .brM3.`);
    }
  }

  private classDesc(): ClassDesc | null {
    const tag = this.u8();
    if (tag === 0x70) return null;
    if (tag === 0x71) return this.handles[this.i32() - FIRST_HANDLE] as ClassDesc;
    const desc: ClassDesc = { name: "$Proxy", uid: 0n, flags: 2, fields: [], notes: [], parent: null };
    if (tag === 0x7d) {
      this.handles.push(desc);
      for (let n = this.i32(); n > 0; n--) this.utf();
    } else {
      if (tag !== 0x72) throw new Error("Descritor de classe inválido no .brM3.");
      desc.name = this.utf();
      desc.uid = this.i64();
      this.handles.push(desc);
      desc.flags = this.u8();
      for (let n = this.u16(); n > 0; n--) {
        const type = String.fromCharCode(this.u8());
        const name = this.utf();
        desc.fields.push({ type, name, sig: type === "L" || type === "[" ? (this.content() as string) : "" });
      }
    }
    desc.notes = this.annotations();
    desc.parent = this.classDesc();
    return desc;
  }

  private someClass(): ClassDesc {
    const desc = this.classDesc();
    if (!desc) throw new Error("Objeto sem classe no .brM3.");
    return desc;
  }

  private annotations(): unknown[] {
    const out: unknown[] = [];
    for (;;) {
      const v = this.content();
      if (v === END) return out;
      out.push(v);
    }
  }

  private value(type: string): unknown {
    switch (type) {
      case "B": return this.view.getInt8(this.pos++);
      case "C": return String.fromCharCode(this.u16());
      case "D": { const v = this.view.getFloat64(this.pos); this.pos += 8; return v; }
      case "F": { const v = this.view.getFloat32(this.pos); this.pos += 4; return v; }
      case "I": return this.i32();
      case "J": return this.i64();
      case "S": { const v = this.view.getInt16(this.pos); this.pos += 2; return v; }
      case "Z": return this.u8() !== 0;
      default: return this.content();
    }
  }

  private object(): JavaObj {
    const obj = new JavaObj(this.someClass());
    this.handles.push(obj);
    for (const desc of hierarchy(obj.desc)) {
      const part: Part = { desc, values: {}, extra: [] };
      obj.parts.push(part);
      if (!(desc.flags & EXTERNALIZABLE)) for (const f of desc.fields) part.values[f.name] = this.value(f.type);
      if (desc.flags & (EXTERNALIZABLE | WRITE_METHOD)) part.extra = this.annotations();
    }
    return obj;
  }

  private array(): JavaArray {
    const array = new JavaArray(this.someClass(), []);
    this.handles.push(array);
    const size = this.i32();
    const type = array.desc.name[1];
    if (type === "B") { array.items = this.take(size); return array; }
    const out: unknown[] = [];
    array.items = out;
    for (let i = 0; i < size; i++) out.push(this.value(type));
    return array;
  }
}

/** Da classe mais genérica para a mais específica. */
function hierarchy(desc: ClassDesc): ClassDesc[] {
  const out: ClassDesc[] = [];
  for (let d: ClassDesc | null = desc; d; d = d.parent) out.unshift(d);
  return out;
}

export class JavaStreamWriter {
  private bytes = new Uint8Array(1 << 16);
  private view = new DataView(this.bytes.buffer);
  private pos = 0;
  private handles = new Map<unknown, number>();
  private enums = new Map<string, JavaEnum>();

  /** Grava o objeto com o cabeçalho do formato e devolve o arquivo inteiro. */
  static encode(root: unknown): Uint8Array<ArrayBuffer> {
    const w = new JavaStreamWriter();
    w.u16(0xaced);
    w.u16(5);
    w.content(root);
    return w.bytes.slice(0, w.pos);
  }

  private room(n: number) {
    if (this.pos + n > this.bytes.length) {
      const next = new Uint8Array(Math.max(this.bytes.length * 2, this.pos + n));
      next.set(this.bytes);
      this.bytes = next;
      this.view = new DataView(next.buffer);
    }
    const at = this.pos;
    this.pos += n;
    return at;
  }
  private u8(v: number) { const at = this.room(1); this.view.setUint8(at, v); }
  private u16(v: number) { const at = this.room(2); this.view.setUint16(at, v); }
  private i32(v: number) { const at = this.room(4); this.view.setInt32(at, v); }
  private i64(v: bigint) { const at = this.room(8); this.view.setBigInt64(at, v); }
  private raw(b: Uint8Array) { const at = this.room(b.length); this.bytes.set(b, at); }
  private track(v: unknown) { this.handles.set(v, this.handles.size); }

  private static utf(s: string): Uint8Array {
    const out: number[] = [];
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      if (c && c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
  }
  private shortUtf(s: string) { const b = JavaStreamWriter.utf(s); this.u16(b.length); this.raw(b); }

  /** Objeto já gravado vira referência. */
  private known(v: unknown): boolean {
    const handle = this.handles.get(v);
    if (handle === undefined) return false;
    this.u8(0x71);
    this.i32(FIRST_HANDLE + handle);
    return true;
  }

  private content(v: unknown): void {
    if (v === null) return this.u8(0x70);
    if (v instanceof Uint8Array) {
      if (v.length < 256) { this.u8(0x77); this.u8(v.length); }
      else { this.u8(0x7a); this.i32(v.length); }
      return this.raw(v);
    }
    if (this.known(v)) return;
    if (typeof v === "string") {
      this.track(v);
      const b = JavaStreamWriter.utf(v);
      if (b.length < 65536) { this.u8(0x74); this.u16(b.length); }
      else { this.u8(0x7c); this.i64(BigInt(b.length)); }
      this.raw(b);
    } else if (v instanceof JavaObj) {
      this.u8(0x73);
      this.classDesc(v.desc);
      this.track(v);
      for (const { desc, values, extra } of v.parts) {
        if (!(desc.flags & EXTERNALIZABLE)) for (const f of desc.fields) this.value(f.type, values[f.name]);
        if (desc.flags & (EXTERNALIZABLE | WRITE_METHOD)) this.annotations(extra);
      }
    } else if (v instanceof JavaArray) {
      this.u8(0x75);
      this.classDesc(v.desc);
      this.track(v);
      this.i32(v.items.length);
      if (v.items instanceof Uint8Array) this.raw(v.items);
      else for (const item of v.items) this.value(v.desc.name[1], item);
    } else if (v instanceof JavaEnum) {
      // Cada constante é única em Java: a segunda vez tem que ser referência à primeira.
      const key = `enum ${v.desc.name} ${v.name}`;
      const first = this.enums.get(key);
      if (first) { this.known(first); return; }
      this.enums.set(key, v);
      this.u8(0x7e);
      this.classDesc(v.desc);
      this.track(v);
      this.content(v.name);
    } else if (v instanceof JavaClass) {
      this.u8(0x76);
      this.classDesc(v.desc);
      this.track(v);
    } else throw new Error("Valor sem representação no .brM3.");
  }

  private classDesc(desc: ClassDesc | null): void {
    if (!desc) return this.u8(0x70);
    if (this.known(desc)) return;
    this.u8(0x72);
    this.shortUtf(desc.name);
    this.i64(desc.uid);
    this.track(desc);
    this.u8(desc.flags);
    this.u16(desc.fields.length);
    for (const f of desc.fields) {
      this.u8(f.type.charCodeAt(0));
      this.shortUtf(f.name);
      if (f.sig) this.content(f.sig);
    }
    this.annotations(desc.notes);
    this.classDesc(desc.parent);
  }

  private annotations(list: unknown[]) {
    for (const v of list) this.content(v);
    this.u8(0x78);
  }

  private value(type: string, v: unknown): void {
    switch (type) {
      case "B": { const at = this.room(1); this.view.setInt8(at, v as number); return; }
      case "C": return this.u16((v as string).charCodeAt(0));
      case "D": { const at = this.room(8); this.view.setFloat64(at, v as number); return; }
      case "F": { const at = this.room(4); this.view.setFloat32(at, v as number); return; }
      case "I": return this.i32(v as number);
      case "J": return this.i64(v as bigint);
      case "S": { const at = this.room(2); this.view.setInt16(at, v as number); return; }
      case "Z": return this.u8(v ? 1 : 0);
      default: return this.content(v);
    }
  }
}

/** Visão simples de um objeto, para leitura: os campos de toda a hierarquia juntos. */
export interface JavaObject {
  $class: string;
  /** Superclasses, da mais específica para a mais genérica (inclui a própria). */
  $chain: string[];
  /** Objetos gravados por writeObject() customizado (ex.: os itens de um ArrayList). */
  $extra: unknown[];
  [field: string]: unknown;
}

/** Converte o grafo lido na visão simples: enums viram o nome, arrays viram listas. */
export function flatten(root: unknown): unknown {
  const seen = new Map<object, unknown>();
  const pending: (() => void)[] = [];
  const convert = (v: unknown): unknown => {
    if (v instanceof JavaEnum) return v.name;
    if (v instanceof JavaArray) {
      if (v.items instanceof Uint8Array) return v.items;
      let out = seen.get(v) as unknown[] | undefined;
      if (!out) {
        const { items } = v;
        const list: unknown[] = (out = []);
        seen.set(v, list);
        pending.push(() => { for (const x of items) list.push(convert(x)); });
      }
      return out;
    }
    if (!(v instanceof JavaObj)) return v;
    let out = seen.get(v) as JavaObject | undefined;
    if (!out) {
      const obj: JavaObject = (out = { $class: v.desc.name, $chain: v.parts.map((p) => p.desc.name).reverse(), $extra: [] });
      seen.set(v, obj);
      pending.push(() => {
        for (const { values, extra } of v.parts) {
          // Campos homônimos: a subclasse vem por último e prevalece (se não nula).
          for (const [k, x] of Object.entries(values)) if (x !== null || !(k in obj)) obj[k] = convert(x);
          for (const x of extra) obj.$extra.push(convert(x));
        }
      });
    }
    return out;
  };
  const out = convert(root);
  while (pending.length) pending.pop()!();
  return out;
}
