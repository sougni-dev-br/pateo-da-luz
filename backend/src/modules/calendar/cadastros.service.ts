// Categorias e datas comemorativas. Nada é apagado: desativa-se.
import { Prisma, type CalendarCategory, type CalendarDate } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { normalizeText } from "../../shared/utils/normalize-text.js";
import { auditLog } from "../security/security-utils.js";
import { dataDoDia, datasDoPeriodo, diaDe, type RegraDeData } from "./calendario.datas.js";
import { ErroDoCalendario, type Autor } from "./calendario.erros.js";
import type { DadosDaCategoria, DadosDaRegra } from "./calendario.schema.js";

const categoriaParaTela = ({ nameKey: _chave, createdAt: _criada, updatedAt: _alterada, ...c }: CalendarCategory) => c;

function regraParaTela(r: CalendarDate): RegraDeData & { isActive: boolean } {
  const { id, name, scope, rule, month, day, weekday, nth, offsetDays, date, isHoliday, highDemand, isActive } = r;
  return { id, name, scope, rule, month, day, weekday, nth, offsetDays, date: date ? diaDe(date) : null, isHoliday, highDemand, isActive };
}

export async function listarCategorias(soAtivas = false) {
  const categorias = await prisma.calendarCategory.findMany({
    where: soAtivas ? { isActive: true } : {}, orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return categorias.map(categoriaParaTela);
}

/** Ambientes vêm das Reservas: o Calendário só lê. Os desativados seguem na lista para anotações antigas. */
export const listarAmbientes = () =>
  prisma.reservationArea.findMany({ select: { id: true, name: true, isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });

export async function listarDatas(periodo?: { inicio: string; fim: string }) {
  const regras = (await prisma.calendarDate.findMany({ orderBy: { name: "asc" } })).map(regraParaTela);
  if (!periodo) return { regras };
  return { regras, datas: datasDoPeriodo(regras.filter((r) => r.isActive), periodo.inicio, periodo.fim) };
}

async function gravar<T extends { id: string }>(
  entidade: "CalendarCategory" | "CalendarDate", novo: boolean, dados: object, autor: Autor,
  acao: (tx: Prisma.TransactionClient) => Promise<T>,
  lerAnterior?: (tx: Prisma.TransactionClient) => Promise<object | null>,
) {
  try {
    return await prisma.$transaction(async (tx) => {
      const anterior = lerAnterior ? await lerAnterior(tx) : null;
      const gravado = await acao(tx);
      await auditLog({
        ...autor, action: novo ? "CREATE_CALENDAR_CONFIG" : "UPDATE_CALENDAR_CONFIG", entity: entidade, entityId: gravado.id,
        ...(anterior ? { previousValue: anterior } : {}), newValue: dados,
      }, tx);
      return gravado;
    });
  } catch (erro) {
    if (!(erro instanceof Prisma.PrismaClientKnownRequestError)) throw erro;
    if (erro.code === "P2002") throw new ErroDoCalendario(409, "Já existe um cadastro com este nome.");
    if (erro.code === "P2025") throw new ErroDoCalendario(404, "Registro não encontrado.");
    throw erro;
  }
}

export async function salvarCategoria(dados: DadosDaCategoria, autor: Autor, id?: string) {
  const data = { ...dados, nameKey: normalizeText(dados.name) };
  const gravada = await gravar("CalendarCategory", !id, dados, autor, (tx) =>
    id ? tx.calendarCategory.update({ where: { id }, data }) : tx.calendarCategory.create({ data }),
  id ? (tx) => tx.calendarCategory.findUnique({ where: { id } }).then((c) => c && categoriaParaTela(c)) : undefined);
  return categoriaParaTela(gravada);
}

export async function salvarData(dados: DadosDaRegra, autor: Autor, id?: string) {
  const data = { ...dados, date: dados.date ? dataDoDia(dados.date) : null, nameKey: normalizeText(dados.name) };
  const gravada = await gravar("CalendarDate", !id, dados, autor, (tx) =>
    id ? tx.calendarDate.update({ where: { id }, data }) : tx.calendarDate.create({ data }),
  id ? (tx) => tx.calendarDate.findUnique({ where: { id } }).then((r) => r && regraParaTela(r)) : undefined);
  return regraParaTela(gravada);
}
