// Comandos do servidor da loja: instalar, emergencia e parear (A3, PR (c)). Roda no próprio computador da loja, com o
// mesmo ambiente do programa (DATABASE_URL).
//   node dist/loja-comando.js instalar --gestor "Nome 1" --gestor "Nome 2"
import { prisma } from "./config/database.js";
import { ehAdministradorDoComputador } from "./modules/pdv/loja/administrador.js";
import { executarComando } from "./modules/pdv/loja/comando.js";
import { codigoDeEmergencia, codigoDePareamento, instalar } from "./modules/pdv/loja/instalacao.js";
import { usarPonte } from "./modules/pdv/erp/ponte.js";
import { ponteVazia } from "./modules/pdv/erp/ponte-vazia.js";

usarPonte(ponteVazia);

executarComando(process.argv.slice(2), {
  operacoes: { instalar, codigoDeEmergencia, codigoDePareamento },
  ehAdministrador: ehAdministradorDoComputador,
  escrever: (linha) => process.stdout.write(`${linha}\n`),
})
  .then((codigo) => { process.exitCode = codigo; })
  .finally(() => prisma.$disconnect());
