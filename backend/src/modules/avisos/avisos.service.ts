import type { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { getEffectiveModulePermissions, isMenuId } from "../security/menu-permissions.js";
import type { SessionUser } from "../security/security-utils.js";

const MAXIMO_DE_CRITICOS = 20;
const MAXIMO_DE_DESTAQUES = 5;

const vigente = (): Prisma.NotificationWhereInput => ({
  OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
});

const comAviso = { notification: true } satisfies Prisma.NotificationRecipientInclude;
const maisRecentes = [{ createdAt: "desc" }, { id: "desc" }] satisfies Prisma.NotificationRecipientOrderByWithRelationInput[];

function paraATela({ notification, readAt, seenAt }: Prisma.NotificationRecipientGetPayload<{ include: typeof comAviso }>) {
  const { id, type, priority, title, body, link, moduleKey, createdAt, expiresAt } = notification;
  return { id, type, priority, title, body, link, moduleKey, createdAt, expiresAt, readAt, seenAt };
}

export async function listarAvisos(userId: string, { cursor, limit }: { cursor?: string; limit: number }) {
  // Continua a partir da posição do cursor, e não do registro: ele pode ter vencido entre uma página e outra.
  const marco = cursor
    ? await prisma.notificationRecipient.findFirst({ where: { id: cursor, userId }, select: { id: true, createdAt: true } })
    : null;
  if (cursor && !marco) return { itens: [], proximoCursor: null };
  const depoisDoMarco: Prisma.NotificationRecipientWhereInput = marco
    ? { OR: [{ createdAt: { lt: marco.createdAt } }, { createdAt: marco.createdAt, id: { lt: marco.id } }] }
    : {};
  const linhas = await prisma.notificationRecipient.findMany({
    where: { userId, notification: vigente(), ...depoisDoMarco },
    include: comAviso,
    orderBy: maisRecentes,
    take: limit + 1,
  });
  const pagina = linhas.slice(0, limit);
  return { itens: pagina.map(paraATela), proximoCursor: linhas.length > limit ? pagina[pagina.length - 1].id : null };
}

export async function resumoDeNaoLidos(userId: string) {
  const pendentes = (priority: "CRITICAL" | "HIGHLIGHT", take: number) => prisma.notificationRecipient.findMany({
    where: { userId, readAt: null, seenAt: null, notification: { ...vigente(), priority } },
    include: comAviso,
    orderBy: maisRecentes,
    take,
  });
  const naoLidos = { userId, readAt: null, notification: vigente() };
  const [total, ultimo, criticos, destaques] = await Promise.all([
    prisma.notificationRecipient.count({ where: naoLidos }),
    // O total sozinho não denuncia chegada: um aviso pode nascer enquanto outro é encerrado.
    prisma.notificationRecipient.findFirst({ where: naoLidos, orderBy: maisRecentes, select: { createdAt: true } }),
    pendentes("CRITICAL", MAXIMO_DE_CRITICOS),
    pendentes("HIGHLIGHT", MAXIMO_DE_DESTAQUES),
  ]);
  return { total, ultimoEm: ultimo?.createdAt ?? null, criticos: criticos.map(paraATela), destaques: destaques.map(paraATela) };
}

// O destinatário é sempre procurado pelo par (aviso, usuário da sessão): o aviso de outra pessoa não existe aqui.
function destinatario(userId: string, notificationId: string) {
  return prisma.notificationRecipient.findUnique({ where: { notificationId_userId: { notificationId, userId } } });
}

export async function marcarComoLido(userId: string, notificationId: string) {
  const linha = await destinatario(userId, notificationId);
  if (!linha) return false;
  const agora = new Date();
  await prisma.notificationRecipient.update({
    where: { id: linha.id },
    data: { readAt: linha.readAt ?? agora, seenAt: linha.seenAt ?? agora },
  });
  return true;
}

export async function marcarComoVisto(userId: string, notificationId: string, dispensado: boolean) {
  const linha = await destinatario(userId, notificationId);
  if (!linha) return false;
  const agora = new Date();
  await prisma.notificationRecipient.update({
    where: { id: linha.id },
    data: { seenAt: linha.seenAt ?? agora, ...(dispensado ? { dismissedAt: linha.dismissedAt ?? agora } : {}) },
  });
  return true;
}

export async function marcarTodosComoLidos(userId: string) {
  const agora = new Date();
  const [, lidos] = await prisma.$transaction([
    prisma.notificationRecipient.updateMany({ where: { userId, seenAt: null }, data: { seenAt: agora } }),
    prisma.notificationRecipient.updateMany({ where: { userId, readAt: null }, data: { readAt: agora } }),
  ]);
  return lidos.count;
}

export async function modulosComSelo(user: SessionUser) {
  const selos = await prisma.userModuleBadge.findMany({ where: { userId: user.id, visitedAt: null }, select: { moduleKey: true } });
  if (selos.length === 0) return [];
  const permissoes = await getEffectiveModulePermissions(user);
  return selos.map((selo) => selo.moduleKey).filter((chave) => isMenuId(chave) && permissoes[chave].view);
}

export async function registrarVisita(userId: string, moduleKey: string) {
  await prisma.userModuleBadge.updateMany({ where: { userId, moduleKey, visitedAt: null }, data: { visitedAt: new Date() } });
}
