import type { Prisma, UserRole } from "@prisma/client";

import type { ConteudoDoAviso } from "./textos.js";

export type Destino = { userIds: string[] } | { roles: UserRole[] } | { all: true };

export type NovoAviso = Destino & ConteudoDoAviso & {
  createdById: string | null;
  /** Usuário que fica de fora (quem fez a alteração). */
  excluirUserId?: string | null;
  expiresAt?: Date | null;
  /** Impede repetir o mesmo aviso em reprocessamento. */
  dedupeKey?: string | null;
};

function filtroDeDestino(destino: Destino): Prisma.UserWhereInput {
  if ("userIds" in destino) return { id: { in: destino.userIds } };
  if ("roles" in destino) return { role: { in: destino.roles } };
  return {};
}

/**
 * Grava o aviso para os usuários ativos do destino. Recebe sempre o cliente da transação de quem gerou o
 * fato: se a alteração for desfeita, o aviso some junto. Devolve null quando não há o que gravar.
 */
export async function notifyUsers(tx: Prisma.TransactionClient, aviso: NovoAviso) {
  if (aviso.dedupeKey) {
    const repetido = await tx.notification.findUnique({ where: { dedupeKey: aviso.dedupeKey }, select: { id: true } });
    if (repetido) return null;
  }
  const usuarios = await tx.user.findMany({
    where: { AND: [filtroDeDestino(aviso), { isActive: true }, aviso.excluirUserId ? { id: { not: aviso.excluirUserId } } : {}] },
    select: { id: true },
  });
  if (usuarios.length === 0) return null;

  const { type, priority, title, body, link, moduleKey, createdById } = aviso;
  const criado = await tx.notification.create({
    data: {
      type, priority, title, body, link, moduleKey, createdById,
      moduleKeys: aviso.moduleKeys ?? (moduleKey ? [moduleKey] : []),
      expiresAt: aviso.expiresAt ?? null,
      dedupeKey: aviso.dedupeKey ?? null,
      recipients: { createMany: { data: usuarios.map((usuario) => ({ userId: usuario.id })) } },
    },
    select: { id: true },
  });
  return { id: criado.id, userIds: usuarios.map((usuario) => usuario.id) };
}

/**
 * Quem perdeu módulos não deve ser interrompido por um aviso antigo que os oferece. Se a pessoa não vê mais
 * nenhum dos módulos do aviso, ele fica lido; se ainda vê algum, continua não lido, mas sem janela nem toast.
 * A troca de perfil conta mais que os módulos: perde a interrupção, mas nunca é dada como lida.
 */
export async function encerrarAvisosDeModulos(
  tx: Prisma.TransactionClient, userIds: string[], ocultados: string[], aindaVe: (userId: string, moduleKey: string) => boolean
) {
  if (userIds.length === 0 || ocultados.length === 0) return;
  const pendentes = await tx.notificationRecipient.findMany({
    where: {
      userId: { in: userIds }, readAt: null,
      notification: { type: { in: ["MODULE_RELEASED", "PERMISSION_GRANTED", "PROFILE_CHANGED"] }, moduleKeys: { hasSome: ocultados } },
    },
    select: { id: true, userId: true, notification: { select: { type: true, moduleKeys: true } } },
  });
  if (pendentes.length === 0) return;
  const semUso = pendentes
    .filter((linha) => linha.notification.type !== "PROFILE_CHANGED"
      && !linha.notification.moduleKeys.some((chave) => aindaVe(linha.userId, chave)))
    .map((linha) => linha.id);
  const agora = new Date();
  await tx.notificationRecipient.updateMany({ where: { id: { in: pendentes.map((linha) => linha.id) }, seenAt: null }, data: { seenAt: agora } });
  await tx.notificationRecipient.updateMany({ where: { id: { in: semUso } }, data: { readAt: agora } });
}

/** Selo "NOVO": nasce (ou renasce) quando o módulo é liberado. */
export async function marcarModulosNovos(tx: Prisma.TransactionClient, userIds: string[], moduleKeys: string[]) {
  if (userIds.length === 0 || moduleKeys.length === 0) return;
  await removerSelos(tx, userIds, moduleKeys);
  await tx.userModuleBadge.createMany({
    data: userIds.flatMap((userId) => moduleKeys.map((moduleKey) => ({ userId, moduleKey }))),
  });
}

export async function removerSelos(tx: Prisma.TransactionClient, userIds: string[], moduleKeys: string[]) {
  if (userIds.length === 0 || moduleKeys.length === 0) return;
  await tx.userModuleBadge.deleteMany({ where: { userId: { in: userIds }, moduleKey: { in: moduleKeys } } });
}
