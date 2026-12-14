// Liga o backup ao banco e ao disco reais: configuração do ambiente, espaço, tamanho do banco e movimento.
import { prisma } from "../../../config/database.js";
import { espacoLivreEm } from "../atualizacao/condicoes-da-loja.js";
import { VERSAO_DO_PDV } from "../loja/versao.js";
import { fazerBackup, type Dependencias } from "./backup.js";
import { configDoBackup } from "./configuracao.js";
import { criarBackupDiario } from "./diario.js";
import { executarProgramaDoPg } from "./executar.js";
import type { ContarMovimento } from "./restaurar.js";

async function tamanhoDoBanco(): Promise<number> {
  const [{ tamanho }] = await prisma.$queryRaw<{ tamanho: bigint }[]>`select pg_database_size(current_database()) as tamanho`;
  return Number(tamanho);
}

/** Tudo o que entrou depois do instante do backup: pedido, pagamento, nota ou turno. */
export const contarMovimentoDaLoja: ContarMovimento = async (desde) => {
  const [pedidos, pagamentos, notas, turnos] = await Promise.all([
    prisma.pdvPedido.count({ where: { createdAt: { gt: desde } } }),
    prisma.pdvPagamento.count({ where: { lancadoEm: { gt: desde } } }),
    prisma.notaFiscal.count({ where: { createdAt: { gt: desde } } }),
    prisma.turnoCaixa.count({ where: { createdAt: { gt: desde } } }),
  ]);
  return { pedidos, pagamentos, notas, turnos };
};

export function dependenciasDoBackup(env: NodeJS.ProcessEnv = process.env): { dependencias: Dependencias | null; problema: string | null } {
  const { config, problema } = configDoBackup(env);
  if (!config) return { dependencias: null, problema };
  if (!env.DATABASE_URL) return { dependencias: null, problema: "Defina DATABASE_URL com o banco da loja." };
  return {
    problema: null,
    dependencias: {
      config, databaseUrl: env.DATABASE_URL, versaoDoPrograma: VERSAO_DO_PDV, executar: executarProgramaDoPg, agora: () => new Date(),
      espacoLivre: espacoLivreEm, tamanhoDoBanco, env,
    },
  };
}

/** O backup diário do programa em funcionamento, ou null se o backup está desligado. */
export function criarBackupDiarioDaLoja(env: NodeJS.ProcessEnv = process.env) {
  const { dependencias, problema } = dependenciasDoBackup(env);
  if (problema) console.warn(`Backup do PDV desligado: ${problema}`);
  else if (!dependencias) console.warn("Backup do PDV desligado: defina PDV_BACKUP_DIR para ligar o backup diário.");
  if (!dependencias) return null;
  return criarBackupDiario({ pasta: dependencias.config.pasta, fazer: () => fazerBackup("diario", dependencias), agora: Date.now });
}
