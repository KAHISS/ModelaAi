const { contextBridge, ipcRenderer } = require("electron");

/** O mínimo que a página precisa do aplicativo: receber arquivos abertos pelo sistema e modelos criados por MCP, e guardar o endereço do provedor. */
contextBridge.exposeInMainWorld("desktop", {
  envFile: process.argv.find((a) => a.startsWith("--modelador-env="))?.slice("--modelador-env=".length) ?? "",
  baseUrl: () => ipcRenderer.invoke("base-url"),
  saveBaseUrl: (url) => ipcRenderer.invoke("save-base-url", url),
  listen: (onFile, onDraft) => {
    ipcRenderer.removeAllListeners("file").removeAllListeners("draft");
    ipcRenderer.on("file", (_, f) => onFile(f.name, f.bytes));
    ipcRenderer.on("draft", (_, id) => onDraft(id));
    ipcRenderer.send("ready");
  },
});
