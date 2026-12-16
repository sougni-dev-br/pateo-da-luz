// Gera os arquivos da instalação do PDV da loja numa pasta (servico.xml, tarefa.xml, instalar.ps1, chave-fiscal.ps1 e lancador.mjs, mais atalho.ps1 e o ícone).
// Uso: npx tsx scripts/pdv/gerar-instalacao.ts --saida <pasta> [--raiz C:\ShinePDV]
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { gerarEnvDaInstalacao, gerarRoteiro, gerarRoteiroDaChaveFiscal, gerarRoteiroDoAtalho, gerarXmlDaTarefa, gerarXmlDoServico, padrao } from "../../src/instalacao/gerar.js";

const arg = (nome: string) => { const n = process.argv.indexOf(`--${nome}`); return n > 0 ? process.argv[n + 1] : undefined; };
const saida = arg("saida");
if (!saida) {
  console.error("Informe --saida <pasta vazia ou nova>.");
  process.exit(1);
}
const instalacao = padrao(arg("raiz"));
const pasta = resolve(saida);
mkdirSync(pasta, { recursive: true });
writeFileSync(join(pasta, "instalacao.env"), gerarEnvDaInstalacao(instalacao), "utf8");
writeFileSync(join(pasta, "servico.xml"), gerarXmlDoServico(instalacao), "utf8");
writeFileSync(join(pasta, "tarefa.xml"), `\uFEFF${gerarXmlDaTarefa(instalacao)}`, "utf16le");
writeFileSync(join(pasta, "instalar.ps1"), `\uFEFF${gerarRoteiro(instalacao)}`, "utf8");
writeFileSync(join(pasta, "atalho.ps1"), `\uFEFF${gerarRoteiroDoAtalho(instalacao)}`, "utf8");
writeFileSync(join(pasta, "chave-fiscal.ps1"), `\uFEFF${gerarRoteiroDaChaveFiscal(instalacao)}`, "utf8");
copyFileSync(join(import.meta.dirname, "../../src/instalacao/lancador.mjs"), join(pasta, "lancador.mjs"));
copyFileSync(join(import.meta.dirname, "../../src/instalacao/shine-pdv.ico"), join(pasta, "shine-pdv.ico"));
console.log(`Arquivos da instalação em ${pasta}. Copie também o WinSW-x64.exe (v2.14.2) para lá.`);
