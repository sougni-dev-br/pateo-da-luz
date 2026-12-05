// Quem enxerga e quem altera cada anotação. O requireMenuAccess só exige "ver" nas escritas de uma
// anotação, porque a privada é de quem vê o Calendário: o restante da permissão é conferido aqui.
import type { CalendarVisibility, Prisma } from "@prisma/client";

import { getEffectiveModulePermissions, hasModulePermission } from "../security/menu-permissions.js";
import type { SessionUser } from "../security/security-utils.js";
import { ErroDoCalendario } from "./calendario.erros.js";

export type Quem = { userId: string; podeCriar: boolean; podeEditar: boolean; podeExcluir: boolean };

export async function quemE(user: Pick<SessionUser, "id" | "role">): Promise<Quem> {
  const permissoes = (await getEffectiveModulePermissions(user)).calendar;
  return {
    userId: user.id,
    podeCriar: hasModulePermission(permissoes, "create"),
    podeEditar: hasModulePermission(permissoes, "edit"),
    podeExcluir: hasModulePermission(permissoes, "delete"),
  };
}

/** Filtro de leitura. Sem usuário (a TV), só o que é público: na dúvida, esconde. */
export function visiveisPara(userId: string | null): Prisma.CalendarNoteWhereInput {
  if (!userId) return { visibility: "PUBLICA" };
  return {
    OR: [
      { visibility: "PUBLICA" },
      { createdById: userId },
      { visibility: "GRUPO", sharedUsers: { some: { userId } } },
      { visibility: "GRUPO", sharedGroups: { some: { group: { isActive: true, members: { some: { userId } } } } } },
    ],
  };
}

/** Vale para uma anotação que a pessoa já enxerga. */
export function podeNaAnotacao(quem: Quem, nota: { visibility: CalendarVisibility; createdById: string }) {
  const autor = nota.createdById === quem.userId;
  if (nota.visibility === "PRIVADA") return { edit: autor, remove: autor, complete: autor };
  if (nota.visibility === "GRUPO") return { edit: autor && quem.podeEditar, remove: autor && quem.podeExcluir, complete: true };
  return { edit: quem.podeEditar, remove: quem.podeExcluir, complete: quem.podeEditar };
}

export function exigir(permitido: boolean, mensagem = "Você não pode alterar esta anotação.") {
  if (!permitido) throw new ErroDoCalendario(403, mensagem);
}

export function conferirCriacao(quem: Quem, visibility: CalendarVisibility) {
  exigir(visibility === "PRIVADA" || quem.podeCriar, "Você só pode criar anotações visíveis apenas para você.");
}

export function conferirTrocaDeVisibilidade(
  quem: Quem, anterior: { visibility: CalendarVisibility; createdById: string }, nova: CalendarVisibility,
) {
  if (anterior.visibility === nova) return;
  exigir(anterior.createdById === quem.userId, "Só quem criou a anotação pode mudar quem a vê.");
  conferirCriacao(quem, nova);
  // Recolher tira a anotação dos outros, e a privada o autor apaga sozinho: vale a mesma permissão de excluir.
  exigir(nova !== "PRIVADA" || quem.podeExcluir, "Para deixar só sua uma anotação compartilhada é preciso poder excluir no Calendário.");
}
