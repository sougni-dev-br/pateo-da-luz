import { prisma } from "../../config/database.js";
import { auditLog } from "../security/security-utils.js";
import type { NovoComunicado } from "./avisos.schema.js";
import { OPCOES_DA_TRANSACAO } from "./gatilhos.service.js";
import { notifyUsers, type Destino } from "./notifications.service.js";

export class ErroDeComunicado extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function destinoDe(destino: NovoComunicado["destino"]): Destino {
  if (destino.tipo === "usuarios") return { userIds: destino.userIds };
  if (destino.tipo === "perfis") return { roles: destino.perfis };
  return { all: true };
}

type Autor = { userId: string; ipAddress: string; userAgent: string };

// Aqui o aviso é o próprio ato: sem salvaguarda, falha vira erro para quem publicou.
export async function publicarComunicado(dados: NovoComunicado, autor: Autor) {
  const dedupeKey = dados.chave ? `comunicado:${autor.userId}:${dados.chave}` : null;
  return prisma.$transaction(async (tx) => {
    if (dedupeKey && await tx.notification.findUnique({ where: { dedupeKey }, select: { id: true } })) {
      throw new ErroDeComunicado(409, "Este comunicado já foi publicado.");
    }
    const criado = await notifyUsers(tx, {
      ...destinoDe(dados.destino),
      type: "ANNOUNCEMENT",
      priority: dados.priority,
      title: dados.title,
      body: dados.body,
      link: dados.link ?? null,
      moduleKey: null,
      createdById: autor.userId,
      // Quem publica só recebe se tiver se escolhido pelo nome.
      excluirUserId: dados.destino.tipo === "usuarios" ? null : autor.userId,
      expiresAt: dados.expiresAt ?? null,
      dedupeKey,
    });
    if (!criado) throw new ErroDeComunicado(400, "Nenhum usuário ativo no destino escolhido.");
    await auditLog({
      userId: autor.userId,
      action: "PUBLISH_ANNOUNCEMENT",
      entity: "Notification",
      entityId: criado.id,
      newValue: { title: dados.title, priority: dados.priority, destino: dados.destino, destinatarios: criado.userIds.length },
      ipAddress: autor.ipAddress,
      userAgent: autor.userAgent,
    }, tx);
    return { id: criado.id, destinatarios: criado.userIds.length };
  }, OPCOES_DA_TRANSACAO);
}

export async function historicoDeComunicados({ cursor, limit }: { cursor?: string; limit: number }) {
  const linhas = await prisma.notification.findMany({
    where: { type: "ANNOUNCEMENT" },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    include: { _count: { select: { recipients: true } } },
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const pagina = linhas.slice(0, limit);
  const lidos = await prisma.notificationRecipient.groupBy({
    by: ["notificationId"],
    where: { notificationId: { in: pagina.map((linha) => linha.id) }, readAt: { not: null } },
    _count: { _all: true },
  });
  return {
    itens: pagina.map(({ id, priority, title, body, link, createdAt, expiresAt, _count }) => ({
      id, priority, title, body, link, createdAt, expiresAt,
      total: _count.recipients,
      lidos: lidos.find((linha) => linha.notificationId === id)?._count._all ?? 0,
    })),
    proximoCursor: linhas.length > limit ? pagina[pagina.length - 1].id : null,
  };
}

export function destinatariosPossiveis() {
  return prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
}
