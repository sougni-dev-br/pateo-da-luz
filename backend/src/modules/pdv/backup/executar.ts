// Roda um programa do PostgreSQL e devolve só o que interessa. O que o programa escreve no erro pode citar o banco, o
// usuário ou o endereço: a mensagem que sai daqui tira a senha e é cortada.
import { execFile } from "node:child_process";

export class ErroDeBackup extends Error {}

export type Executar = (programa: string, args: string[], env: NodeJS.ProcessEnv, cwd?: string) => Promise<string>;

const ESPERA_MAXIMA_MS = 60 * 60_000;
const TAMANHO_DA_MENSAGEM = 300;

export const limpar = (texto: string, senha: string) => (senha ? texto.split(senha).join("***").split(encodeURIComponent(senha)).join("***") : texto).replace(/\s+/g, " ").trim().slice(0, TAMANHO_DA_MENSAGEM);

export const executarProgramaDoPg: Executar = (programa, args, env, cwd) =>
  new Promise((resolver, rejeitar) => {
    execFile(programa, args, { env, cwd, timeout: ESPERA_MAXIMA_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (erro, saida, erroDoPrograma) => {
      if (!erro) return resolver(saida);
      const nome = programa.split(/[\\/]/).pop() ?? programa;
      const detalhe = limpar(erroDoPrograma || erro.message, env.PGPASSWORD ?? "");
      rejeitar(new ErroDeBackup(`${nome} não terminou: ${detalhe}`, { cause: erro }));
    });
  });
