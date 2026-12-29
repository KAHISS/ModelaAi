/*
 * Gera os instaladores em desktop/dist.
 *   npm run desktop                 os do sistema atual (no Linux: .deb, .rpm e o .exe do Windows)
 *   npm run desktop -- --win        só o do Windows
 *   npm run desktop -- --linux rpm  só o .rpm
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";

const here = import.meta.dirname;
const root = join(here, "..");
const server = join(here, "server");
const run = (script, args, cwd) => {
  const { status } = spawnSync(process.execPath, [script, ...args], { cwd, stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" } });
  if (status) process.exit(status);
};

run(join(root, "node_modules/next/dist/bin/next"), ["build"], root);

/* O servidor vai inteiro para o pacote, menos o que é desta máquina: o .env (com as chaves) e o sharp, que não é usado. */
const skip = (path) => /^\.env/.test(basename(path)) || /[\\/]node_modules[\\/](sharp|@img)([\\/]|$)/.test(path);
rmSync(server, { recursive: true, force: true });
cpSync(join(root, ".next/standalone"), server, { recursive: true, dereference: true, filter: (from) => !skip(from) });
cpSync(join(root, ".next/static"), join(server, ".next/static"), { recursive: true });
for (const extra of ["desktop", "tests", "src"]) rmSync(join(server, extra), { recursive: true, force: true });

const files = readdirSync(server, { recursive: true });
const leaked = files.filter((f) => /^\.env/.test(basename(f)));
if (leaked.length) throw new Error(`Arquivos de ambiente não podem ir no instalador: ${leaked.join(", ")}`);
// Um módulo nativo daqui não funcionaria no outro sistema.
const native = files.filter((f) => f.endsWith(".node"));
if (native.length) throw new Error(`Módulos nativos no servidor: ${native.join(", ")}`);

const asked = process.argv.slice(2);
const targets = asked.length ? asked : process.platform === "linux" ? ["--linux", "--win"] : [];
if (!existsSync(join(here, "node_modules/electron-builder"))) throw new Error("Rode antes: npm --prefix desktop ci");
// O empacotador de .deb e .rpm usa uma biblioteca que o Fedora não traz mais; sem ela, o erro dele não diz o que fazer.
if (process.platform === "linux" && targets.includes("--linux") && !process.env.LD_LIBRARY_PATH) {
  const libs = spawnSync("/sbin/ldconfig", ["-p"], { encoding: "utf8" }).stdout ?? "";
  if (libs && !libs.includes("libcrypt.so.1 ")) throw new Error("Falta a biblioteca libcrypt.so.1. No Fedora: sudo dnf install libxcrypt-compat");
}
run(join(here, "node_modules/electron-builder/cli.js"), [...targets, "--x64", "--publish", "never"], here);
rmSync(server, { recursive: true, force: true });
