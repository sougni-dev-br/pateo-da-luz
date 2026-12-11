// Gera a chave de assinatura das versões, uma vez. A privada vai para fora do repositório; a pública, para o código.
//   npx tsx scripts/pdv/gerar-chave.ts --saida D:\chaves\shine-pdv.pem
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CHAVE_PUBLICA_DO_PDV } from "../../src/modules/pdv/atualizacao/chave-publica.js";
import { gerarChaves, TAMANHO_MINIMO_DA_SENHA } from "./chaves.js";
import { estaDentroDeRepositorio } from "./conteudo.js";
import { criarPerguntaDeSenha, lerOpcoes } from "./terminal.js";

const ARQUIVO_DA_PUBLICA = fileURLToPath(new URL("../../src/modules/pdv/atualizacao/chave-publica.ts", import.meta.url));

async function gerar() {
  const opcoes = lerOpcoes(process.argv.slice(2));
  const saida = opcoes.get("saida")?.[0];
  if (!saida) throw new Error("Diga onde guardar a chave privada: --saida <arquivo>, fora do repositório.");
  if (estaDentroDeRepositorio(resolve(saida))) throw new Error("A chave privada não pode ficar dentro de um repositório.");
  if (CHAVE_PUBLICA_DO_PDV && !opcoes.has("trocar")) {
    throw new Error("Já existe uma chave. Trocar sem cuidado deixa as lojas sem atualização (plano §4.2). Use --trocar.");
  }
  const terminal = criarPerguntaDeSenha(opcoes.has("senha-pela-entrada"));
  try {
    const senha = await terminal.perguntar(`Senha da chave (mínimo ${TAMANHO_MINIMO_DA_SENHA} caracteres): `);
    if (senha !== (await terminal.perguntar("Repita a senha: "))) throw new Error("As senhas não são iguais.");
    const { publica, privada } = gerarChaves(senha);
    // "wx": nunca por cima de um arquivo que já existe.
    writeFileSync(resolve(saida), privada, { flag: "wx", mode: 0o600 });
    gravarPublica(publica);
    console.log(`Chave privada gravada em ${resolve(saida)}. Guarde uma cópia em outro lugar.`);
    console.log("Chave pública gravada em src/modules/pdv/atualizacao/chave-publica.ts: faça o commit.");
  } finally {
    terminal.fechar();
  }
}

function gravarPublica(publica: string) {
  writeFileSync(ARQUIVO_DA_PUBLICA, [
    "/**",
    " * Chave que confere a assinatura das versões (docs/pdv/PLANO_ATUALIZACAO.md §4.2). Gravada por",
    " * `scripts/pdv/gerar-chave.ts`; a privada correspondente fica só com quem publica.",
    " */",
    `export const CHAVE_PUBLICA_DO_PDV: string | null = ${JSON.stringify(publica)};`,
    "",
  ].join("\n"));
}

gerar().catch((erro: Error) => { console.error(erro.message); process.exitCode = 1; });
