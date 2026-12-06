// Com quem uma anotação de grupo é compartilhada.
import type { CalendarVisibility } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { ErroDoCalendario } from "./calendario.erros.js";

export type Destinatarios = { groupIds: string[]; userIds: string[] };

export const SEM_DESTINATARIOS: Destinatarios = { groupIds: [], userIds: [] };

/** Quem já estava na anotação continua aceito mesmo que tenha sido desativado depois. */
async function conferirNovos(ids: string[], jaEstavam: string[], ativos: (novos: string[]) => Promise<{ id: string }[]>, mensagem: string) {
  const novos = ids.filter((id) => !jaEstavam.includes(id));
  if (!novos.length) return;
  const achados = new Set((await ativos(novos)).map((r) => r.id));
  if (!novos.every((id) => achados.has(id))) throw new ErroDoCalendario(400, mensagem);
}

/** Alguém além do autor enxerga? Grupo desativado ou sem membros e usuário inativo não contam. */
export async function alcancaOutros({ groupIds, userIds }: Destinatarios, autorId: string) {
  const grupos = groupIds.length
    ? await prisma.calendarGroup.findMany({ where: { id: { in: groupIds }, isActive: true }, select: { members: { select: { userId: true } } } })
    : [];
  const candidatos = [...new Set([...userIds, ...grupos.flatMap((g) => g.members.map((m) => m.userId))])].filter((id) => id !== autorId);
  if (!candidatos.length) return false;
  const ativos = await prisma.user.findMany({ where: { id: { in: candidatos }, isActive: true }, select: { id: true }, take: 1 });
  return ativos.length > 0;
}

export async function conferirDestinatarios(
  visibility: CalendarVisibility, pedidos: Destinatarios, autorId: string, anteriores: Destinatarios = SEM_DESTINATARIOS,
): Promise<Destinatarios> {
  const groupIds = [...new Set(pedidos.groupIds)];
  // O autor sempre vê: não entra na lista.
  const userIds = [...new Set(pedidos.userIds)].filter((id) => id !== autorId);
  if (visibility !== "GRUPO") {
    if (groupIds.length || pedidos.userIds.length) throw new ErroDoCalendario(400, "Só a anotação de grupo tem pessoas ou grupos escolhidos.");
    return SEM_DESTINATARIOS;
  }
  if (!groupIds.length && !userIds.length) throw new ErroDoCalendario(400, "Escolha pelo menos um grupo ou outra pessoa.");
  await conferirNovos(groupIds, anteriores.groupIds,
    (novos) => prisma.calendarGroup.findMany({ where: { id: { in: novos }, isActive: true }, select: { id: true } }),
    "Escolha grupos ativos.");
  await conferirNovos(userIds, anteriores.userIds,
    (novos) => prisma.user.findMany({ where: { id: { in: novos }, isActive: true }, select: { id: true } }),
    "Escolha usuários ativos.");
  return { groupIds, userIds };
}
