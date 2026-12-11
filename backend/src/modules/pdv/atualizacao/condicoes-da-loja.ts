// Lê da loja o que as condições de atualizar pedem: turno, notas, comandas e espaço. Só leitura.
import { statfs } from "node:fs/promises";

import { prisma } from "../../../config/database.js";
import { avaliarCondicoes, type Condicoes } from "./condicoes.js";

/** Pacote baixado, pasta da versão nova descompactada e uma sobra. */
const VEZES_O_PACOTE = 3;
/** O backup é uma cópia do banco, e a restauração precisa de outra ao lado. */
const VEZES_O_BANCO = 2;

export async function espacoLivreEm(pasta: string): Promise<number> {
  const { bavail, bsize } = await statfs(pasta);
  return Number(bavail) * Number(bsize);
}

async function tamanhoDoBanco(): Promise<number> {
  const [{ tamanho }] = await prisma.$queryRaw<{ tamanho: bigint }[]>`select pg_database_size(current_database()) as tamanho`;
  return Number(tamanho);
}

/** O mesmo número do painel: baixar já só começa se, depois de tudo, ainda couber a troca com o backup. */
export async function espacoNecessarioParaAtualizar(tamanhoDoPacote: number): Promise<number> {
  return tamanhoDoPacote * VEZES_O_PACOTE + (await tamanhoDoBanco()) * VEZES_O_BANCO;
}

export async function lerCondicoesDaLoja(pasta: string, tamanhoDoPacote: number): Promise<Condicoes> {
  const [turno, notasPendentes, impressoesPendentes, espacoNecessario, espacoLivre] = await Promise.all([
    prisma.turnoCaixa.count({ where: { status: { in: ["ABERTO", "EM_CONFERENCIA"] } } }),
    prisma.notaFiscal.count({ where: { estado: "CONTINGENCIA_PENDENTE" } }),
    prisma.pdvImpressao.count({ where: { status: { in: ["PENDENTE", "IMPRIMINDO"] } } }),
    espacoNecessarioParaAtualizar(tamanhoDoPacote),
    espacoLivreEm(pasta),
  ]);
  return avaliarCondicoes({
    turnoAberto: turno > 0,
    notasPendentes,
    impressoesPendentes,
    espacoLivre,
    espacoNecessario,
  });
}
