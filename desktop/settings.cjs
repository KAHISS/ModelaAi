/* modelaai.env: chaves e endereço do provedor lidos pelo servidor do aplicativo. */
const { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { dirname, join } = require("node:path");
const { parseEnv } = require("node:util");

const NAME = "COMPATIBLE_BASE_URL";

function text(file) {
  try { return readFileSync(file, "utf8"); }
  catch (e) { if (e.code === "ENOENT") return ""; throw e; }
}

const readSettings = (file) => parseEnv(text(file));

/** Grava o endereço do provedor compatível e mantém o resto do arquivo. Vazio remove. Devolve a mensagem de erro, se houver. */
function saveBaseUrl(file, value) {
  const url = String(value ?? "").trim();
  if (url && !(/^https?:\/\/[^\s"'`\\?#]+$/i.test(url) && URL.canParse(url))) return "O endereço deve começar com http:// ou https://. Ex.: http://localhost:11434/v1";
  try {
    const lines = text(file).split(/\r?\n/).filter((l) => !new RegExp(`^\\s*(export\\s+)?${NAME}\\s*=`).test(l));
    while (lines.at(-1) === "") lines.pop();
    if (url) lines.push(`${NAME}="${url}"`);
    // Troca o arquivo de uma vez: se o disco encher no meio, as chaves que já estavam nele não se perdem.
    const temp = `${file}.novo`;
    mkdirSync(dirname(file), { recursive: true });
    try { writeFileSync(temp, lines.length ? `${lines.join("\n")}\n` : "", { mode: 0o600 }); renameSync(temp, file); }
    catch (e) { rmSync(temp, { force: true }); throw e; }
    return "";
  } catch (e) { return `Não foi possível gravar ${file}: ${e.message}`; }
}

/**
 * O aplicativo se chamava Modelador e guardava tudo em outra pasta. Na primeira abertura, copia de lá o projeto em
 * andamento, as preferências e as chaves. A pasta antiga fica como está. `janela.json` vai por último e marca o fim.
 */
function bringOldData(from, to) {
  if (!existsSync(from) || existsSync(join(to, "janela.json"))) return false;
  mkdirSync(to, { recursive: true });
  const storage = join(from, "Local Storage");
  if (existsSync(storage)) {
    rmSync(join(to, "Local Storage"), { recursive: true, force: true });
    cpSync(storage, join(to, "Local Storage"), { recursive: true });
  }
  const env = text(join(from, "modelador.env"));
  if (env && !existsSync(join(to, "modelaai.env"))) writeFileSync(join(to, "modelaai.env"), env, { mode: 0o600 });
  writeFileSync(join(to, "janela.json"), text(join(from, "janela.json")) || "{}");
  return true;
}

module.exports = { NAME, bringOldData, readSettings, saveBaseUrl };
