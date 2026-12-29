/* modelador.env: chaves e endereço do provedor lidos pelo servidor do aplicativo. */
const { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { dirname } = require("node:path");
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

module.exports = { NAME, readSettings, saveBaseUrl };
