// O lançador do PDV da loja (plano da atualização §4.3). É a única peça que o serviço do Windows liga: ele lê
// `atual.json`, escolhe a versão em uso e roda o programa dela. Fica FORA das pastas das versões (em C:\ShinePDV) e não
// depende de nada além do Node: por isso a troca de versão nunca mexe nele. Sai com o mesmo código do programa, para
// o serviço saber se deve religar. Com o argumento `atualizador`, roda o atualizador da versão em uso, com a mesma
// configuração (é o que a tarefa agendada chama).
import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const VERSAO = /^\d+\.\d+\.\d+$/;
const NOME_DA_VARIAVEL = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** KEY=valor por linha; `#` comenta; aspas simples ou duplas em volta do valor saem. Não expande nada. */
export function lerArquivoDeEnv(texto) {
  const variaveis = {};
  for (const bruta of texto.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha || linha.startsWith("#")) continue;
    const igual = linha.indexOf("=");
    if (igual < 1) continue;
    const nome = linha.slice(0, igual).trim();
    if (!NOME_DA_VARIAVEL.test(nome)) continue;
    let valor = linha.slice(igual + 1).trim();
    if (valor.length >= 2 && (valor[0] === '"' || valor[0] === "'") && valor.at(-1) === valor[0]) valor = valor.slice(1, -1);
    variaveis[nome] = valor;
  }
  return variaveis;
}

/** Onde estão o programa e o Node da versão apontada por `atual.json`. Erro claro se o ponteiro não serve. */
export function caminhosDaVersao(raiz, textoDoPonteiro, existe = existsSync, plataforma = process.platform, entrada = "loja") {
  let ponteiro;
  try {
    ponteiro = JSON.parse(textoDoPonteiro);
  } catch {
    throw new Error("atual.json está ilegível.");
  }
  if (typeof ponteiro?.versao !== "string" || !VERSAO.test(ponteiro.versao)) throw new Error("atual.json não tem uma versão válida.");
  const pasta = join(raiz, "versoes", ponteiro.versao);
  if (entrada !== "loja" && entrada !== "atualizador") throw new Error("O lançador liga a loja ou o atualizador.");
  const programa = join(pasta, "dist", `${entrada}.js`);
  if (!existe(programa)) throw new Error(`A versão ${ponteiro.versao} não está instalada (falta dist/${entrada}.js).`);
  const node = join(pasta, "node", plataforma === "win32" ? "node.exe" : "node");
  return { versao: ponteiro.versao, pasta, programa, node: existe(node) ? node : null };
}

/** O ambiente do programa: o arquivo de configuração da loja, com o que já estiver definido no serviço por cima. */
export const ambienteDoPrograma = (arquivo, atual, pastaDaVersao, instalacao = {}) => ({
  TZ: "UTC",
  // Cada versão traz as próprias telas: elas trocam junto com o programa.
  ...(pastaDaVersao ? { PDV_TELAS_DIR: join(pastaDaVersao, "telas") } : {}),
  // As raízes ICP-Brasil também vêm na versão: sem elas toda conexão com a SEFAZ falharia.
  ...(pastaDaVersao ? { FISCAL_SEFAZ_CA_ARQUIVO: join(pastaDaVersao, "certificados", "icp-brasil.pem") } : {}),
  ...arquivo,
  ...atual,
  // Onde está cada coisa da instalação (escrito pelo instalador, só administradores alteram): nada sobrepõe, porque o
  // atualizador roda como SYSTEM e não pode ser desviado por variável de ambiente.
  ...instalacao,
});

function principal() {
  const raiz = resolve(process.env.PDV_INSTALACAO_DIR ?? fileURLToPath(new URL(".", import.meta.url)));
  // Os dois arquivos ficam na raiz, que só administradores escrevem: o serviço (menos poder) apenas lê.
  const lerEnv = (caminho) => (existsSync(caminho) ? lerArquivoDeEnv(readFileSync(caminho, "utf8")) : {});
  const lido = lerEnv(process.env.PDV_ENV_ARQUIVO ?? join(raiz, "loja.env"));
  const daInstalacao = lerEnv(join(raiz, "instalacao.env"));
  const entrada = process.argv[2] ?? "loja";
  const { versao, pasta, programa, node } = caminhosDaVersao(raiz, readFileSync(join(raiz, "atual.json"), "utf8"), existsSync, process.platform, entrada);

  // O atualizador roda como SYSTEM: o registro dele fica onde a conta do serviço não escreve (senão um atalho plantado
  // em `dados` faria o SYSTEM gravar em qualquer arquivo do computador).
  const logs = entrada === "atualizador" ? join(raiz, "protegido", "logs") : join(raiz, "dados", "logs");
  mkdirSync(logs, { recursive: true });
  const log = createWriteStream(join(logs, `${entrada}-${new Date().toISOString().slice(0, 10)}.log`), { flags: "a" });
  log.write(`${new Date().toISOString()} ligando a versão ${versao}\n`);

  const filho = spawn(node ?? process.execPath, [programa], {
    cwd: pasta,
    env: ambienteDoPrograma(lido, { ...process.env, PDV_INSTALACAO_DIR: raiz }, pasta, daInstalacao),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  filho.stdout.pipe(log, { end: false });
  filho.stderr.pipe(log, { end: false });
  for (const sinal of ["SIGINT", "SIGTERM", "SIGBREAK"]) process.on(sinal, () => filho.kill());
  filho.on("exit", (codigo) => {
    log.write(`${new Date().toISOString()} o programa saiu (código ${codigo ?? "?"})\n`);
    log.end(() => process.exit(codigo ?? 1));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    principal();
  } catch (erro) {
    console.error(`O lançador do PDV não pode ligar: ${erro.message}`);
    process.exit(1);
  }
}
