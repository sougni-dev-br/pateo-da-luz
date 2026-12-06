// Acessos de exibição da lousa: um código aleatório por TV, que o banco só guarda em hash.
import type { CalendarBoardAccess } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { codigoBemFormado, gerarCodigo, hashCodigo } from "../payroll/ficha-cadastral-acesso.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { auditLog } from "../security/security-utils.js";
import { ErroDoCalendario, type Autor } from "./calendario.erros.js";

export const VALIDADE_DO_ACESSO_DIAS = 90;
export const MAX_ACESSOS_ATIVOS = 10;
const INTERVALO_DO_ULTIMO_USO_MS = 60_000;
const ENCERRADOS_NA_LISTA = 20;

const situacaoDe = (a: CalendarBoardAccess, agora: Date) => (a.revokedAt ? "revogado" : a.expiresAt <= agora ? "vencido" : "ativo");

/** Nunca devolve o hash. */
const paraTela = (a: CalendarBoardAccess, agora = new Date(), responsaveis?: Set<string>) => {
  const situacao = situacaoDe(a, agora);
  // O link de quem foi desativado, ou perdeu o acesso ao Modo Lousa, não abre mais (ver acessoVale): a lista diz o porquê.
  const parado = situacao === "ativo" && responsaveis !== undefined && !responsaveis.has(a.createdById);
  return { id: a.id, label: a.label, createdAt: a.createdAt, expiresAt: a.expiresAt, revokedAt: a.revokedAt, lastSeenAt: a.lastSeenAt, situacao: parado ? "sem-responsavel" : situacao };
};

const registrar = (autor: Autor, action: string, entityId: string, newValue: unknown) =>
  auditLog({ userId: autor.userId, action, entity: "CalendarBoardAccess", entityId, newValue, ipAddress: autor.ipAddress, userAgent: autor.userAgent });

type Criador = { id: string; isActive: boolean; role: Parameters<typeof userHasPermission>[0]["role"] };

/** O link é de quem o gerou: vale enquanto essa pessoa está ativa e ainda pode ver o Modo Lousa. */
const criadorAindaPode = async (criador: Criador | null | undefined) =>
  Boolean(criador?.isActive) && userHasPermission({ id: criador!.id, role: criador!.role }, "calendar-board", "view");

/** Todos os que ainda valem (para sempre dar para revogar) e os últimos encerrados. */
export async function listarAcessos() {
  const agora = new Date();
  const orderBy = { createdAt: "desc" } as const;
  const [ativos, encerrados] = await Promise.all([
    prisma.calendarBoardAccess.findMany({ where: { revokedAt: null, expiresAt: { gt: agora } }, orderBy }),
    prisma.calendarBoardAccess.findMany({ where: { OR: [{ revokedAt: { not: null } }, { expiresAt: { lte: agora } }] }, orderBy, take: ENCERRADOS_NA_LISTA }),
  ]);
  const usuarios = await prisma.user.findMany({ where: { id: { in: ativos.map((a) => a.createdById) } }, select: { id: true, isActive: true, role: true } });
  const podem = await Promise.all(usuarios.map(async (u) => ((await criadorAindaPode(u)) ? u.id : null)));
  const responsaveis = new Set(podem.filter((id): id is string => id !== null));
  return { acessos: [...ativos, ...encerrados].map((a) => paraTela(a, agora, responsaveis)) };
}

export async function criarAcesso({ label }: { label: string }, autor: Autor) {
  const agora = new Date();
  const ativos = await prisma.calendarBoardAccess.count({ where: { revokedAt: null, expiresAt: { gt: agora } } });
  if (ativos >= MAX_ACESSOS_ATIVOS) throw new ErroDoCalendario(409, `Já há ${MAX_ACESSOS_ATIVOS} acessos ativos. Revogue um antes de gerar outro.`);
  const { codigo, hash } = gerarCodigo();
  const expiresAt = new Date(agora.getTime() + VALIDADE_DO_ACESSO_DIAS * 86_400_000);
  const criado = await prisma.calendarBoardAccess.create({ data: { label, tokenHash: hash, createdById: autor.userId, expiresAt } });
  await registrar(autor, "CALENDAR_BOARD_ACCESS_CREATED", criado.id, { label, expiresAt });
  // O código aparece só nesta resposta: depois não há como recuperá-lo.
  return { codigo, acesso: paraTela(criado, agora) };
}

export async function revogarAcesso(id: string, autor: Autor) {
  const { count } = await prisma.calendarBoardAccess.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } });
  const acesso = await prisma.calendarBoardAccess.findUnique({ where: { id } });
  if (!acesso) throw new ErroDoCalendario(404, "Registro não encontrado.");
  if (count > 0) await registrar(autor, "CALENDAR_BOARD_ACCESS_REVOKED", id, { label: acesso.label });
  return { acesso: paraTela(acesso) };
}

/** O código vale agora? Anota o último uso, sem gravar a cada atualização da TV. */
export async function acessoVale(codigo: unknown, agora = new Date()) {
  if (!codigoBemFormado(codigo)) return false;
  const acesso = await prisma.calendarBoardAccess.findUnique({ where: { tokenHash: hashCodigo(codigo) } });
  if (!acesso || situacaoDe(acesso, agora) !== "ativo") return false;
  // Quem foi desativado, ou perdeu o acesso ao Modo Lousa, não segue vendo a agenda por um link que guardou.
  const criador = await prisma.user.findUnique({ where: { id: acesso.createdById }, select: { isActive: true, role: true } });
  if (!(await criadorAindaPode(criador && { id: acesso.createdById, ...criador }))) return false;
  if (!acesso.lastSeenAt || agora.getTime() - acesso.lastSeenAt.getTime() >= INTERVALO_DO_ULTIMO_USO_MS) {
    await prisma.calendarBoardAccess.updateMany({ where: { id: acesso.id }, data: { lastSeenAt: agora } });
  }
  return true;
}
