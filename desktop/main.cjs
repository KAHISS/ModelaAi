/* Aplicativo de desktop: sobe o servidor do ModelaAi só nesta máquina e o mostra em uma janela. */
const { app, BrowserWindow, Menu, dialog, ipcMain, screen, session, shell, utilityProcess } = require("electron");
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:net");
const { basename, dirname, isAbsolute, join, resolve } = require("node:path");
const { NAME: BASE_URL, bringOldData, readSettings, saveBaseUrl } = require("./settings.cjs");

/*
 * Porta fixa: o projeto em andamento fica no armazenamento do endereço, então outra porta abriria um
 * ModelaAi vazio. Também é o endereço do MCP. Está abaixo da faixa que os sistemas sorteiam.
 */
const PORT = 23710;
const HOME = `http://127.0.0.1:${PORT}`;
const ENV_FILE = join(app.getPath("userData"), "modelaai.env");
const STATE_FILE = join(app.getPath("userData"), "janela.json");

let win = null;
let server = null;
let quitting = false;
let ready = false;
/** O que chegou antes de a página estar pronta para receber. */
let waiting = [];

const send = (channel, data) => {
  if (ready && win) win.webContents.send(channel, data);
  else waiting.push([channel, data]);
};
const focus = () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
};

/** Arquivos passados na linha de comando, como faz o sistema no duplo clique. */
function openFiles(argv, cwd) {
  const path = argv.filter((a) => /\.(mdai|json|brm3)$/i.test(a)).map((a) => (isAbsolute(a) ? a : resolve(cwd, a))).find((a) => existsSync(a));
  if (!path) return;
  try { send("file", { name: basename(path), bytes: new Uint8Array(readFileSync(path)) }); }
  catch (e) { dialog.showErrorBox("Não foi possível abrir o arquivo", `${path}\n\n${e.message}`); }
}

const portIsFree = () => new Promise((ok) => {
  const probe = createServer().once("error", () => ok(false)).once("listening", () => probe.close(() => ok(true)));
  probe.listen(PORT, "127.0.0.1");
});

function settings() {
  try { return readSettings(ENV_FILE); } catch { return {}; }
}

async function startServer() {
  if (!(await portIsFree())) throw new Error(`A porta ${PORT} está em uso por outro programa. Feche-o e abra o ModelaAi de novo.`);
  // Só com a porta livre: a versão antiga ainda aberta estaria gravando nos arquivos copiados.
  const data = app.getPath("userData");
  if (dirname(data) === app.getPath("appData")) bringOldData(join(app.getPath("appData"), "Modelador"), data);
  // O endereço do provedor pode mudar com o aplicativo aberto: o servidor o lê do arquivo a cada uso.
  const { [BASE_URL]: _, ...fixed } = settings();
  const dir = app.isPackaged ? join(process.resourcesPath, "server") : join(__dirname, "server");
  server = utilityProcess.fork(join(dir, "server.js"), [], {
    cwd: dir, stdio: "pipe", serviceName: "Servidor do ModelaAi",
    env: { ...process.env, ...fixed, MODELAAI_ENV_FILE: ENV_FILE, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", HOSTNAME: "127.0.0.1", PORT: String(PORT), MODELAAI_DESKTOP: "1" },
  });
  let log = "";
  const keep = (chunk) => { log = (log + chunk).slice(-2000); };
  server.stdout.on("data", keep);
  server.stderr.on("data", keep);
  // Um cliente MCP criou um modelo: mostra na janela, sem depender de um link.
  server.on("message", (m) => { if (typeof m?.draft === "string") { send("draft", m.draft); focus(); } });
  let ended = false;
  server.once("exit", (code) => {
    ended = true;
    if (quitting || !win) return;
    dialog.showErrorBox("O ModelaAi parou", `O servidor interno foi encerrado (código ${code}). Seu projeto está salvo; abra o aplicativo de novo.\n\n${log}`);
    app.quit();
  });
  for (let i = 0; i < 150 && !ended; i++) {
    try { if ((await fetch(HOME, { signal: AbortSignal.timeout(5000) })).ok) return; } catch { /* ainda subindo */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`O servidor interno não iniciou.\n\n${log}`);
}

function lastBounds() {
  try {
    const b = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    const { workArea: a } = screen.getDisplayMatching(b);
    // O monitor pode ter mudado desde a última vez.
    return b.x < a.x + a.width - 100 && b.x + b.width > a.x + 100 && b.y >= a.y - 10 && b.y < a.y + a.height - 100 ? b : { width: b.width, height: b.height };
  } catch { return { width: 1400, height: 900 }; }
}

function createWindow() {
  const saved = lastBounds();
  win = new BrowserWindow({
    ...saved, minWidth: 900, minHeight: 600, show: false, backgroundColor: "#ffffff", title: "ModelaAi",
    icon: process.platform === "linux" ? join(process.resourcesPath, "icon.png") : undefined,
    webPreferences: { preload: join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, additionalArguments: [`--modelaai-env=${ENV_FILE}`] },
  });
  if (saved.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  // Só o ModelaAi abre aqui dentro; qualquer outro endereço vai para o navegador.
  const outside = (url) => { if (/^https?:/.test(url)) void shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (new URL(url).origin !== HOME) { e.preventDefault(); outside(url); } });
  win.webContents.on("did-start-navigation", (d) => { if (d.isMainFrame && !d.isSameDocument) ready = false; });
  win.on("close", () => {
    try { writeFileSync(STATE_FILE, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* só a posição da janela */ }
  });
  win.on("closed", () => { win = null; ready = false; });
  void win.loadURL(HOME);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", (_, argv, cwd) => { openFiles(argv.slice(1), cwd); focus(); });
  ipcMain.on("ready", (e) => {
    if (e.sender !== win?.webContents) return;
    ready = true;
    for (const [channel, data] of waiting.splice(0)) send(channel, data);
  });
  ipcMain.handle("base-url", (e) => (e.sender === win?.webContents ? settings()[BASE_URL] ?? "" : ""));
  ipcMain.handle("save-base-url", (e, url) => (e.sender === win?.webContents ? saveBaseUrl(ENV_FILE, url) : "Pedido recusado."));
  app.on("window-all-closed", () => app.quit());
  app.on("before-quit", () => { quitting = true; session.defaultSession.flushStorageData(); });
  app.on("quit", () => server?.kill());
  app.whenReady().then(async () => {
    app.setAppUserModelId("app.modelador.desktop"); // o mesmo appId do electron-builder.yml
    // A página tem o próprio menu; o padrão do Electron tomaria atalhos como Ctrl+R e Ctrl+0.
    Menu.setApplicationMenu(null);
    try {
      await startServer();
      session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(permission === "clipboard-sanitized-write"));
      openFiles(process.argv.slice(1), process.cwd());
      createWindow();
    } catch (e) {
      dialog.showErrorBox("Não foi possível abrir o ModelaAi", e.message);
      app.exit(1);
    }
  });
}
