// Backup e restauração do banco da loja. Roda no próprio computador, com o mesmo ambiente do programa (DATABASE_URL,
// PDV_BACKUP_DIR). Exemplos:
//   node dist/loja-backup.js fazer --motivo antes-de-atualizar
//   node dist/loja-backup.js listar
import { prisma } from "./config/database.js";
import { ehAdministradorDoComputador } from "./modules/pdv/loja/administrador.js";
import { executarBackup } from "./modules/pdv/backup/comando.js";
import { contarMovimentoDaLoja, dependenciasDoBackup } from "./modules/pdv/backup/servico.js";

const { dependencias, problema } = dependenciasDoBackup();

executarBackup(process.argv.slice(2), {
  dependencias,
  problemaDaConfiguracao: problema,
  contarMovimento: contarMovimentoDaLoja,
  ehAdministrador: ehAdministradorDoComputador,
  escrever: (linha) => process.stdout.write(`${linha}\n`),
})
  .then((codigo) => { process.exitCode = codigo; })
  .finally(() => prisma.$disconnect());
