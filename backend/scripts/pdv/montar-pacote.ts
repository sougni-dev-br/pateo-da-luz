// (Teste da instalação, sem assinar: npx tsx scripts/pdv/montar-pacote.ts --so-pasta <pasta nova>)
// Monta e assina o pacote de uma versão da loja (plano da atualização §4.1 e §5). Não publica nada.
//   npx tsx scripts/pdv/montar-pacote.ts --chave D:\chaves\shine-pdv.pem --node D:\node-22 --raizes D:\icp.pem
//     --saida D:\versoes --canal piloto --versao-minima 0.1.0 --mudanca "..." (--anterior <manifesto.json> | --primeira)
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CHAVE_PUBLICA_DO_PDV } from "../../src/modules/pdv/atualizacao/chave-publica.js";
import { abrirManifesto, esquemaDoManifesto, nomeDoPacote, sha256DoArquivo } from "../../src/modules/pdv/atualizacao/manifesto.js";
import { VERSAO_DO_PDV } from "../../src/modules/pdv/loja/versao.js";
import { assinar } from "./chaves.js";
import { alcancados, certificadosDe, dependenciasDoPacote } from "./conteudo.js";
import { migrationsDaPasta, migrationsQueQuebram } from "./migrations.js";
import { criarPerguntaDeSenha, lerOpcoes } from "./terminal.js";

const BACKEND = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FRONTEND = resolve(BACKEND, "..", "frontend");
const NODE_DA_LOJA = "22.";
const TAR = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";

const opcoes = lerOpcoes(process.argv.slice(2));
const uma = (nome: string) => {
  const valor = opcoes.get(nome)?.[0];
  if (!valor) throw new Error(`Falta --${nome}.`);
  return valor;
};
const rodar = (programa: string, args: string[], cwd: string) => execFileSync(programa, args, { cwd, stdio: "inherit" });

function conferirPedido() {
  const canal = uma("canal");
  if (canal !== "piloto" && canal !== "estavel") throw new Error("--canal é piloto ou estavel.");
  const anterior = opcoes.get("anterior")?.[0];
  if (!anterior && !opcoes.has("primeira")) throw new Error("Passe --anterior <manifesto da última versão> ou --primeira.");
  // A anterior também é conferida: é dela que sai até onde as migrations já foram publicadas.
  const publicada = anterior
    ? abrirManifesto(readFileSync(anterior), readFileSync(`${anterior}.sig`, "utf8"), CHAVE_PUBLICA_DO_PDV)
    : null;
  const quebram = migrationsQueQuebram(join(BACKEND, "prisma", "migrations"), publicada?.migrations ?? null);
  if (quebram.length > 0) {
    throw new Error(`Estas migrations quebram a versão anterior (plano §4.4): ${quebram.join(", ")}.`);
  }
  const git = execFileSync("git", ["status", "--porcelain"], { cwd: BACKEND, encoding: "utf8" }).trim();
  if (git && !opcoes.has("permitir-alterado")) throw new Error("Há mudança sem commit: publique só o que está registrado.");
  // O git status não mostra os ignorados, e estas pastas são copiadas para o pacote público.
  const ignorados = execFileSync("git", ["status", "--porcelain", "--ignored", "--", "backend/prisma", "backend/src", "frontend/src", "frontend/public"],
    { cwd: resolve(BACKEND, ".."), encoding: "utf8" }).split("\n").filter((linha) => linha.startsWith("!!"));
  if (ignorados.length > 0) throw new Error(`Há arquivo ignorado pelo git que iria para o pacote:\n${ignorados.join("\n")}`);

  const node = resolve(uma("node"), process.platform === "win32" ? "node.exe" : "node");
  const versaoDoNode = execFileSync(node, ["--version"], { encoding: "utf8" }).trim().replace(/^v/, "");
  if (!versaoDoNode.startsWith(NODE_DA_LOJA) && !opcoes.has("permitir-outro-node")) {
    throw new Error(`O Node da loja é o ${NODE_DA_LOJA}x (o mesmo do ERP); o informado é ${versaoDoNode}.`);
  }
  const raizes = certificadosDe(readFileSync(uma("raizes"), "utf8"));
  return { canal, node, raizes, saida: resolve(uma("saida")), chave: readFileSync(uma("chave"), "utf8") } as const;
}

function copiarPrograma(destino: string, trabalho: string) {
  const build = join(trabalho, "build");
  rodar(process.execPath, [join(BACKEND, "node_modules/typescript/bin/tsc"), "-p", ".", "--outDir", build], BACKEND);
  const { arquivos, pacotes } = alcancados(build, ["loja.js", "loja-comando.js", "loja-backup.js", "atualizador.js"]);
  for (const arquivo of arquivos) cpSync(join(build, arquivo), join(destino, "dist", arquivo));
  // O lançador que o serviço liga: o instalador o copia para fora das pastas das versões (ele não troca com elas).
  cpSync(join(BACKEND, "src/instalacao/lancador.mjs"), join(destino, "instalacao", "lancador.mjs"));
  cpSync(join(BACKEND, "src/modules/fiscal/xsd"), join(destino, "dist/modules/fiscal/xsd"), { recursive: true });
  cpSync(join(BACKEND, "prisma/schema.prisma"), join(destino, "prisma/schema.prisma"));
  cpSync(join(BACKEND, "prisma/migrations"), join(destino, "prisma/migrations"), { recursive: true });

  const lock = JSON.parse(readFileSync(join(BACKEND, "package-lock.json"), "utf8")).packages;
  // O Prisma vai porque é ele que aplica as migrations na loja.
  for (const caminho of dependenciasDoPacote(lock, [...pacotes, "prisma"])) {
    const origem = join(BACKEND, caminho);
    if (!existsSync(origem)) continue; // opcional de outro sistema
    cpSync(origem, join(destino, caminho), { recursive: true, filter: (item) => !item.slice(origem.length).includes("node_modules") });
  }
  writeFileSync(join(destino, "package.json"), JSON.stringify({ name: "shine-pdv", version: VERSAO_DO_PDV, private: true, type: "module" }, null, 2));
  rodar(process.execPath, [join(destino, "node_modules/prisma/build/index.js"), "generate", "--schema", "prisma/schema.prisma"], destino);
}

function copiarTelas(destino: string) {
  rodar(process.execPath, [join(FRONTEND, "node_modules/vite/bin/vite.js"), "build", "-c", "vite.loja.config.ts"], FRONTEND);
  cpSync(join(FRONTEND, "dist-loja"), join(destino, "telas"), { recursive: true });
}

/** Só para a Parte A do roteiro de teste: a pasta da versão, sem Node, com um arquivo de raízes de teste, sem manifesto e SEM assinatura. */
function montarSoPasta(saida: string) {
  const destino = resolve(saida);
  if (existsSync(destino)) throw new Error(`${destino} já existe; indique uma pasta nova.`);
  const trabalho = mkdtempSync(join(tmpdir(), "shine-pdv-teste-"));
  try {
    mkdirSync(destino, { recursive: true });
    copiarPrograma(destino, trabalho);
    copiarTelas(destino);
    // Com a loja em produção o programa exige o arquivo das raízes: um vazio basta para o teste de instalação (sem SEFAZ).
    mkdirSync(join(destino, "certificados"));
    writeFileSync(join(destino, "certificados", "icp-brasil.pem"), "# arquivo de teste: sem raízes de verdade\n");
    console.log(`Pasta de teste (NÃO assinada, NÃO serve para publicar): ${destino}`);
  } finally {
    rmSync(trabalho, { recursive: true, force: true });
  }
}

async function montar() {
  const soPasta = opcoes.get("so-pasta")?.[0];
  if (soPasta) return montarSoPasta(soPasta);
  const pedido = conferirPedido();
  const terminal = criarPerguntaDeSenha(opcoes.has("senha-pela-entrada"));
  const senha = await terminal.perguntar("Senha da chave: ");
  terminal.fechar();
  // Falha aqui, antes de gastar minutos montando, se a senha estiver errada.
  assinar(Buffer.from("teste"), pedido.chave, senha);

  const trabalho = mkdtempSync(join(tmpdir(), "shine-pdv-"));
  try {
    const destino = join(trabalho, "pacote");
    mkdirSync(destino, { recursive: true });
    copiarPrograma(destino, trabalho);
    copiarTelas(destino);
    cpSync(pedido.node, join(destino, "node", process.platform === "win32" ? "node.exe" : "node"));
    mkdirSync(join(destino, "certificados"));
    writeFileSync(join(destino, "certificados", "icp-brasil.pem"), pedido.raizes);

    mkdirSync(pedido.saida, { recursive: true });
    const nome = nomeDoPacote(VERSAO_DO_PDV);
    const arquivo = join(pedido.saida, nome);
    if (existsSync(arquivo)) throw new Error(`${arquivo} já existe: publicada, a versão não muda.`);
    rodar(TAR, ["-czf", arquivo, "-C", destino, "."], trabalho);

    const manifesto = esquemaDoManifesto.parse({
      formato: 1,
      versao: VERSAO_DO_PDV,
      canal: pedido.canal,
      publicadaEm: new Date().toISOString(),
      mudancas: opcoes.get("mudanca") ?? [],
      arquivo: { nome, tamanho: statSync(arquivo).size, sha256: await sha256DoArquivo(arquivo) },
      versaoMinima: uma("versao-minima"),
      obrigatoriaAte: opcoes.get("obrigatoria-ate")?.[0],
      migrations: migrationsDaPasta(join(BACKEND, "prisma", "migrations")),
    });
    const bytes = Buffer.from(`${JSON.stringify(manifesto, null, 2)}\n`);
    const caminhoDoManifesto = join(pedido.saida, `manifesto-${VERSAO_DO_PDV}-${pedido.canal}.json`);
    writeFileSync(caminhoDoManifesto, bytes);
    writeFileSync(`${caminhoDoManifesto}.sig`, assinar(bytes, pedido.chave, senha));
    // A loja usa a chave que vai dentro do programa: conferir já com ela evita publicar o que ninguém aceitaria.
    if (CHAVE_PUBLICA_DO_PDV) abrirManifesto(bytes, readFileSync(`${caminhoDoManifesto}.sig`, "utf8"), CHAVE_PUBLICA_DO_PDV);
    else console.warn("ATENÇÃO: o programa ainda não tem chave pública (gerar-chave.ts). A loja recusaria este pacote.");
    console.log(`Pacote: ${arquivo}\nManifesto: ${caminhoDoManifesto}`);
  } finally {
    rmSync(trabalho, { recursive: true, force: true });
  }
}

montar().catch((erro: Error) => { console.error(erro.message); process.exitCode = 1; });
