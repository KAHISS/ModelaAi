/**
 * Leitor somente-leitura do Java Object Serialization Stream (protocolo 2), o formato
 * dos arquivos .brM3. Não instancia classes: cada objeto vira um JavaObject com os
 * campos de toda a hierarquia, então abrir um arquivo não executa nada.
 */
export interface JavaObject {
  $class: string;
  /** Superclasses, da mais específica para a mais genérica (inclui a própria). */
  $chain: string[];
  /** Objetos gravados por writeObject() customizado (ex.: os itens de um ArrayList). */
  $extra: unknown[];
  [field: string]: unknown;
}

interface ClassDesc {
  name: string;
  flags: number;
  fields: { type: string; name: string }[];
  parent: ClassDesc | null;
}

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

  get done() {
    return this.pos >= this.bytes.length;
  }

  read(): unknown {
    const v = this.content();
    if (v === END) throw new Error("Arquivo .brM3 corrompido.");
    return v;
  }

  private u8() { return this.view.getUint8(this.pos++); }
  private u16() { const v = this.view.getUint16(this.pos); this.pos += 2; return v; }
  private i32() { const v = this.view.getInt32(this.pos); this.pos += 4; return v; }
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
        const index = this.i32() - 0x7e0000;
        if (!(index in this.handles)) throw new Error("Referência inválida no .brM3.");
        return this.handles[index];
      }
      case 0x72: case 0x7d: this.pos--; return this.classDesc();
      case 0x73: return this.object();
      case 0x74: { const s = this.utf(); this.handles.push(s); return s; }
      case 0x7c: {
        const hi = this.i32();
        const s = this.utf(hi * 2 ** 32 + (this.i32() >>> 0));
        this.handles.push(s);
        return s;
      }
      case 0x75: return this.array();
      case 0x76: { const d = this.classDesc(); this.handles.push(d); return d; }
      case 0x77: return this.take(this.u8());
      case 0x7a: return this.take(this.i32());
      case 0x78: return END;
      case 0x7e: {
        this.classDesc();
        const slot = this.handles.push(null) - 1;
        const name = this.content();
        this.handles[slot] = name;
        return name;
      }
      default: throw new Error(`Marcador desconhecido 0x${tag.toString(16)} no .brM3.`);
    }
  }

  private classDesc(): ClassDesc | null {
    const tag = this.u8();
    if (tag === 0x70) return null;
    if (tag === 0x71) return this.handles[this.i32() - 0x7e0000] as ClassDesc;
    if (tag === 0x7d) {
      const proxy: ClassDesc = { name: "$Proxy", flags: 2, fields: [], parent: null };
      this.handles.push(proxy);
      for (let n = this.i32(); n > 0; n--) this.utf();
      this.annotations();
      proxy.parent = this.classDesc();
      return proxy;
    }
    if (tag !== 0x72) throw new Error("Descritor de classe inválido no .brM3.");
    const desc: ClassDesc = { name: this.utf(), flags: 0, fields: [], parent: null };
    this.take(8); // serialVersionUID
    this.handles.push(desc);
    desc.flags = this.u8();
    for (let n = this.u16(); n > 0; n--) {
      const type = String.fromCharCode(this.u8());
      desc.fields.push({ type, name: this.utf() });
      if (type === "L" || type === "[") this.content();
    }
    this.annotations();
    desc.parent = this.classDesc();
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
      case "J": { const v = this.view.getBigInt64(this.pos); this.pos += 8; return v; }
      case "S": { const v = this.view.getInt16(this.pos); this.pos += 2; return v; }
      case "Z": return this.u8() !== 0;
      default: return this.content();
    }
  }

  private object(): JavaObject {
    const desc = this.classDesc();
    if (!desc) throw new Error("Objeto sem classe no .brM3.");
    const chain: ClassDesc[] = [];
    for (let d: ClassDesc | null = desc; d; d = d.parent) chain.push(d);
    const obj: JavaObject = { $class: desc.name, $chain: chain.map((d) => d.name), $extra: [] };
    this.handles.push(obj);
    for (const d of chain.toReversed()) {
      if (d.flags & 4) { // Externalizable
        obj.$extra.push(...this.annotations());
        continue;
      }
      // Campos homônimos: a subclasse é lida por último e prevalece (se não nula).
      for (const f of d.fields) {
        const v = this.value(f.type);
        if (v !== null || !(f.name in obj)) obj[f.name] = v;
      }
      if (d.flags & 1) obj.$extra.push(...this.annotations());
    }
    return obj;
  }

  private array(): unknown {
    const desc = this.classDesc();
    const slot = this.handles.push(null) - 1;
    const size = this.i32();
    const type = desc?.name[1] ?? "L";
    if (type === "B") return (this.handles[slot] = this.take(size));
    const out: unknown[] = [];
    this.handles[slot] = out;
    for (let i = 0; i < size; i++) out.push(this.value(type));
    return out;
  }
}
