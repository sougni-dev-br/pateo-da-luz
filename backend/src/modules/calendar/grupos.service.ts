// Grupos de usuários do Calendário. Nada é apagado: desativa-se, e o grupo inativo deixa de dar acesso.
import { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { auditLog } from "../security/security-utils.js";
import { ErroDoCalendario, type Autor } from "./calendario.erros.js";
import type { DadosDoGrupo } from "./calendario.schema.js";

const MAX_GRUPOS = 50;
const comMembros = { members: { select: { userId: true } } } satisfies Prisma.CalendarGroupInclude;
type Grupo = Prisma.CalendarGroupGetPayload<{ include: typeof comMembros }>;

const paraTela = ({ id, name, isActive, members }: Grupo) => ({ id, name, isActive, userIds: members.map((m) => m.userId) });

export async function listarGrupos() {
  const grupos = await prisma.calendarGroup.findMany({ include: comMembros, orderBy: { name: "asc" } });
  return grupos.map(paraTela);
}

/** Para escolher com quem compartilhar: só o nome, nada do cadastro de usuários. */
export function listarPessoas() {
  return prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" } });
}

async function conferirMembros(userIds: string[], jaEstavam: string[]) {
  const novos = userIds.filter((id) => !jaEstavam.includes(id));
  if (!novos.length) return;
  const achados = new Set((await prisma.user.findMany({ where: { id: { in: novos }, isActive: true }, select: { id: true } })).map((u) => u.id));
  if (!novos.every((id) => achados.has(id))) throw new ErroDoCalendario(400, "Escolha usuários ativos.");
}

async function buscarAnterior(id: string) {
  const grupo = await prisma.calendarGroup.findUnique({ where: { id }, include: comMembros });
  if (!grupo) throw new ErroDoCalendario(404, "Grupo não encontrado.");
  return paraTela(grupo);
}

export async function salvarGrupo(dados: DadosDoGrupo, autor: Autor, id?: string) {
  const anterior = id ? await buscarAnterior(id) : null;
  if (!id && (await prisma.calendarGroup.count()) >= MAX_GRUPOS) throw new ErroDoCalendario(409, `Há ${MAX_GRUPOS} grupos, o máximo.`);
  const userIds = [...new Set(dados.userIds)];
  await conferirMembros(userIds, anterior?.userIds ?? []);
  const base = { name: dados.name, nameKey: normalizeText(dados.name), isActive: dados.isActive };
  const membros = userIds.map((userId) => ({ userId }));
  try {
    return await prisma.$transaction(async (tx) => {
      const gravado = id
        ? await tx.calendarGroup.update({ where: { id }, data: { ...base, members: { deleteMany: {}, create: membros } }, include: comMembros })
        : await tx.calendarGroup.create({ data: { ...base, members: { create: membros } }, include: comMembros });
      await auditLog({
        ...autor, action: id ? "UPDATE_CALENDAR_CONFIG" : "CREATE_CALENDAR_CONFIG", entity: "CalendarGroup", entityId: gravado.id,
        ...(anterior ? { previousValue: anterior } : {}), newValue: paraTela(gravado),
      }, tx);
      return paraTela(gravado);
    });
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2002") throw new ErroDoCalendario(409, "Já existe um grupo com este nome.");
    throw erro;
  }
}
