// O atualizador do PDV da loja (plano da atualização §4.3). Roda como tarefa agendada do Windows, fora do programa da
// loja (que ele precisa parar para trocar). Ao rodar: termina ou desfaz uma troca interrompida e, se a loja pediu,
// aplica a atualização baixada. Nada aqui é chamado pela internet.
import { prisma } from "./config/database.js";
import { criarAmbienteReal, problemasDoAtualizador } from "./modules/pdv/atualizacao/atualizador/ambiente-real.js";
import { aplicarPedido, comBloqueio, recuperarTroca } from "./modules/pdv/atualizacao/atualizador/troca.js";

async function rodar(): Promise<number> {
  const problemas = problemasDoAtualizador(process.env);
  if (problemas.length > 0) {
    console.error(`O atualizador não pode rodar:\n- ${problemas.join("\n- ")}`);
    return 1;
  }
  const ambiente = criarAmbienteReal();
  const resultado = await comBloqueio(ambiente, async () => (await recuperarTroca(ambiente)) ?? (await aplicarPedido(ambiente)));
  return resultado?.resultado === "falhou" ? 2 : 0;
}

rodar()
  .then((codigo) => { process.exitCode = codigo; })
  .catch((erro) => { console.error("O atualizador falhou:", erro instanceof Error ? erro.message : erro); process.exitCode = 2; })
  .finally(() => prisma.$disconnect());
