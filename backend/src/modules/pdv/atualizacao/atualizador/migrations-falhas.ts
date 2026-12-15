// Uma migration que falhou numa atualização anterior fica registrada no banco como "não concluída", e o Prisma se
// recusa a aplicar qualquer outra enquanto ela estiver assim (erro P3009). Isso acontece quando a volta não restaura
// o banco (entrou venda depois do backup): o programa volta, mas a falha continua registrada, e toda atualização
// seguinte voltaria de novo. Aqui essas falhas são marcadas como revertidas, para a próxima tentativa aplicá-las do
// zero.
//
// Isso só é seguro porque uma migration do PostgreSQL roda numa transação só: a que falhou não deixou nada pela
// metade. Essa premissa é conferida, e não só suposta: só se libera uma falha que (1) é de uma migration que está no
// pacote novo e (2) tem um SQL que não sai da transação (CONCURRENTLY, BEGIN/COMMIT explícitos). Fora disso, nada é
// mexido e a troca volta, como antes desta correção.
import { ErroDeBackup } from "../../backup/executar.js";
import { descrever } from "./descrever.js";

/** O nome de uma pasta de migration do Prisma: data e hora + descrição. Vai como argumento de programa, então só isso passa. */
export const NOME_DE_MIGRATION = /^\d{14}_[A-Za-z0-9_]+$/;

/**
 * Comandos que fazem a migration sair da transação implícita. `BEGIN` sem ponto e vírgula é bloco PL/pgSQL (DO $$ BEGIN),
 * não transação: por isso só `BEGIN;` conta.
 */
const SAI_DA_TRANSACAO = /\bCONCURRENTLY\b|^\s*(?:BEGIN|COMMIT|START\s+TRANSACTION)\s*;/im;

/** Tira os comentários de linha para uma palavra citada num comentário não valer. */
const semComentarios = (sql: string) => sql.replace(/--[^\n]*/g, "");

export const migrationSaiDaTransacao = (sql: string): boolean => SAI_DA_TRANSACAO.test(semComentarios(sql));

/** O erro do Prisma para "a tabela _prisma_migrations não existe" (PostgreSQL 42P01): banco virgem, nada a liberar. */
export function tabelaDeMigrationsAusente(erro: unknown): boolean {
  const e = erro as { code?: unknown; meta?: { code?: unknown } } | null;
  return e?.code === "P2010" && e?.meta?.code === "42P01";
}

export type DependenciasDasMigrationsFalhas = {
  /** Nomes das migrations registradas como iniciadas e nunca concluídas nem revertidas (vazio se a tabela não existe). */
  listarFalhas: () => Promise<string[]>;
  /** O SQL da migration no pacote novo, ou null se ela não está lá. */
  lerSql: (nome: string) => Promise<string | null>;
  marcarComoRevertida: (nome: string) => Promise<void>;
  registrar: (linha: string) => void;
};

export async function liberarMigrationsFalhas(d: DependenciasDasMigrationsFalhas): Promise<void> {
  let falhas: string[];
  try {
    falhas = await d.listarFalhas();
  } catch (erro) {
    throw new ErroDeBackup(`Não consegui consultar as migrations do banco: ${descrever(erro)}`);
  }
  if (falhas.length === 0) return;

  // Tudo é conferido antes de mexer em qualquer uma: ou se liberam todas, ou nenhuma.
  for (const nome of falhas) {
    if (!NOME_DE_MIGRATION.test(nome)) throw new ErroDeBackup("Há uma migration falha com nome inesperado no banco. Não vou mexer nela; chame quem instalou o PDV.");
    const sql = await d.lerSql(nome);
    if (sql === null) throw new ErroDeBackup(`A migration ${nome} falhou antes e não existe nesta versão. Não vou mexer nela; chame quem instalou o PDV.`);
    if (migrationSaiDaTransacao(sql)) throw new ErroDeBackup(`A migration ${nome} falhou antes e roda fora de transação: pode ter deixado o banco pela metade. Não vou mexer nela; chame quem instalou o PDV.`);
  }

  for (const nome of falhas) {
    try {
      await d.marcarComoRevertida(nome);
    } catch (erro) {
      throw new ErroDeBackup(`Não consegui liberar a migration ${nome}, que falhou antes: ${descrever(erro)}`);
    }
    d.registrar(`a migration ${nome} tinha falhado numa tentativa anterior: marcada como revertida para tentar de novo`);
  }
}
