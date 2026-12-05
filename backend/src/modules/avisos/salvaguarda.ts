import type { Prisma } from "@prisma/client";

/**
 * Executa o aviso dentro da transação de quem mudou o acesso, sem poder derrubá-la: no PostgreSQL um
 * comando que falha invalida a transação inteira, então a falha volta só até o ponto salvo.
 * Se a alteração principal falhar depois, o aviso é desfeito junto.
 */
export async function comSalvaguarda<T>(tx: Prisma.TransactionClient, etapa: string, executar: () => Promise<T>): Promise<T | null> {
  await tx.$executeRaw`SAVEPOINT aviso_salvaguarda`;
  try {
    // O aviso gasta o tempo da mesma transação: se travar, desiste antes de ela expirar.
    await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
    await tx.$executeRaw`SET LOCAL statement_timeout = '8s'`;
    const resultado = await executar();
    await tx.$executeRaw`SET LOCAL lock_timeout TO DEFAULT`;
    await tx.$executeRaw`SET LOCAL statement_timeout TO DEFAULT`;
    await tx.$executeRaw`RELEASE SAVEPOINT aviso_salvaguarda`;
    return resultado;
  } catch (error) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT aviso_salvaguarda`;
    await tx.$executeRaw`RELEASE SAVEPOINT aviso_salvaguarda`;
    console.error(`[avisos] falha em "${etapa}"; a alteração principal segue:`, error);
    return null;
  }
}
