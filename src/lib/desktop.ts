/** Ponte do aplicativo de desktop (desktop/preload.cjs). No navegador não existe. */
interface DesktopBridge {
  /** Arquivo de configuração lido pelo servidor do aplicativo. */
  envFile: string;
  /** Endereço do provedor compatível gravado nesse arquivo. */
  baseUrl: () => Promise<string>;
  /** Grava o endereço, já valendo na próxima geração. Devolve a mensagem de erro ou vazio. */
  saveBaseUrl: (url: string) => Promise<string>;
  listen: (onFile: (name: string, bytes: Uint8Array<ArrayBuffer>) => void, onDraft: (id: string) => void) => void;
}

export const desktop = () => (typeof window === "undefined" ? undefined : (window as { desktop?: DesktopBridge }).desktop);
