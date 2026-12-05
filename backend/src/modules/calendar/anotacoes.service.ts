import type { Prisma } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { auditLog } from "../security/security-utils.js";
import { dataDoDia, diaDe, hojeEmSaoPaulo, ocorrencias } from "./calendario.datas.js";
import { ANOTACAO_NAO_ENCONTRADA, ErroDoCalendario, type Autor } from "./calendario.erros.js";
import type { DadosDaAnotacao } from "./calendario.schema.js";

/** Cada série vira várias linhas na listagem: o teto mantém a resposta de um período pequena. */
const MAX_SERIES_ATIVAS = 200;
const MAX_CONCLUSOES_NA_FICHA = 100;

const comCategoria = {
  category: { select: { id: true, name: true, color: true, icon: true, effect: true } },
} satisfies Prisma.CalendarNoteInclude;

type Registro = Prisma.CalendarNoteGetPayload<{ include: typeof comCategoria }>;

const diaOuNulo = (data: Date | null) => (data ? diaDe(data) : null);
const periodoDe = (r: Registro) => ({
  startDate: diaDe(r.startDate), endDate: diaDe(r.endDate), recurrence: r.recurrence, weekdays: r.weekdays,
  recurrenceUntil: diaOuNulo(r.recurrenceUntil),
});

function paraTela(r: Registro) {
  const { category, title, description, categoryId, allDay, startTime, endTime, shift, areaId, priority, showOnBoard, id } = r;
  return { id, title, description, categoryId, category, ...periodoDe(r), allDay, startTime, endTime, shift, areaId, priority, showOnBoard };
}

/** O texto livre da descrição fica fora do log de auditoria. */
function paraAuditoria(r: Registro) {
  const { description: _texto, category: _categoria, ...dados } = paraTela(r);
  return dados;
}

const paraGravar = ({ startDate, endDate, recurrenceUntil, ...dados }: DadosDaAnotacao) => ({
  ...dados,
  startDate: dataDoDia(startDate),
  endDate: dataDoDia(endDate),
  recurrenceUntil: recurrenceUntil ? dataDoDia(recurrenceUntil) : null,
});

async function buscar(id: string) {
  const registro = await prisma.calendarNote.findFirst({
    where: { id, deletedAt: null },
    include: { ...comCategoria, completions: { orderBy: { date: "desc" }, take: MAX_CONCLUSOES_NA_FICHA } },
  });
  if (!registro) throw new ErroDoCalendario(404, ANOTACAO_NAO_ENCONTRADA);
  return registro;
}

/** As conclusões mais recentes e, se pedida, a da ocorrência aberta, por mais antiga que seja. */
async function conclusoesDaFicha(r: Awaited<ReturnType<typeof buscar>>, ocorrencia?: string) {
  const datas = r.completions.map((c) => diaDe(c.date));
  if (ocorrencia && r.recurrence !== "NENHUMA" && !datas.includes(ocorrencia)) {
    const antiga = await prisma.calendarNoteCompletion.findUnique({ where: { noteId_date: { noteId: r.id, date: dataDoDia(ocorrencia) } } });
    if (antiga) datas.push(ocorrencia);
  }
  return datas.sort();
}

export async function fichaDaAnotacao(id: string, ocorrencia?: string) {
  const r = await buscar(id);
  // Numa série a conclusão é de cada ocorrência (completedDates), nunca do registro.
  const concluida = r.recurrence === "NENHUMA" && r.doneAt !== null;
  const ids = [r.createdById, r.updatedById, r.doneById].filter((v): v is string => Boolean(v));
  const usuarios = await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } });
  const nomeDe = (userId: string | null) => usuarios.find((u) => u.id === userId)?.name ?? null;
  return {
    ...paraTela(r),
    done: concluida,
    doneByName: concluida ? nomeDe(r.doneById) : null,
    completedDates: await conclusoesDaFicha(r, ocorrencia),
    createdByName: nomeDe(r.createdById),
    updatedByName: nomeDe(r.updatedById),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** Uma linha por ocorrência que toca o período. */
export async function listarAnotacoes(inicio: string, fim: string) {
  const de = dataDoDia(inicio);
  const ate = dataDoDia(fim);
  const registros = await prisma.calendarNote.findMany({
    where: {
      deletedAt: null,
      startDate: { lte: ate },
      OR: [
        { recurrence: "NENHUMA", endDate: { gte: de } },
        // A última ocorrência de uma série encerrada ainda pode avançar no período (até 1 ano de duração).
        { recurrence: { not: "NENHUMA" }, OR: [{ recurrenceUntil: null }, { recurrenceUntil: { gte: dataDoDia(`${Number(inicio.slice(0, 4)) - 1}-01-01`) } }] },
      ],
    },
    // Só as conclusões que podem pertencer a uma ocorrência deste período.
    include: { ...comCategoria, completions: { where: { date: { gte: dataDoDia(`${Number(inicio.slice(0, 4)) - 1}-01-01`), lte: ate } } } },
    orderBy: [{ startDate: "asc" }, { startTime: "asc" }, { title: "asc" }],
  });
  return registros.flatMap((r) => {
    const concluidas = new Set(r.completions.map((c) => diaDe(c.date)));
    // A descrição só vai na ficha: repetida a cada ocorrência, incharia a resposta.
    const { description, ...resumo } = paraTela(r);
    return ocorrencias(periodoDe(r), inicio, fim).map((o) => ({
      ...resumo,
      hasDescription: description !== null,
      date: o.inicio,
      dateEnd: o.fim,
      done: r.recurrence === "NENHUMA" ? r.doneAt !== null : concluidas.has(o.inicio),
    }));
  }).sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
}

async function conferirCategoria(categoryId: string, atual?: string) {
  const categoria = await prisma.calendarCategory.findUnique({ where: { id: categoryId } });
  if (!categoria || (!categoria.isActive && categoryId !== atual)) {
    throw new ErroDoCalendario(400, "Escolha uma categoria ativa.");
  }
}

async function conferirAmbiente(areaId: string | null, atual?: string | null) {
  if (!areaId) return;
  const ambiente = await prisma.reservationArea.findUnique({ where: { id: areaId }, select: { id: true, isActive: true } });
  if (!ambiente || (!ambiente.isActive && areaId !== atual)) throw new ErroDoCalendario(400, "Escolha um ambiente ativo.");
}

async function conferirTetoDeSeries() {
  const ativas = await prisma.calendarNote.count({
    where: { deletedAt: null, recurrence: { not: "NENHUMA" }, OR: [{ recurrenceUntil: null }, { recurrenceUntil: { gte: dataDoDia(hojeEmSaoPaulo()) } }] },
  });
  if (ativas >= MAX_SERIES_ATIVAS) {
    throw new ErroDoCalendario(409, `Há ${MAX_SERIES_ATIVAS} anotações recorrentes ativas, o máximo. Encerre alguma antes de criar outra.`);
  }
}

export async function criarAnotacao(dados: DadosDaAnotacao, autor: Autor) {
  await conferirCategoria(dados.categoryId);
  await conferirAmbiente(dados.areaId);
  if (dados.recurrence !== "NENHUMA") await conferirTetoDeSeries();
  const id = await prisma.$transaction(async (tx) => {
    const criada = await tx.calendarNote.create({ data: { ...paraGravar(dados), createdById: autor.userId }, include: comCategoria });
    await auditLog({ ...autor, action: "CREATE_CALENDAR_NOTE", entity: "CalendarNote", entityId: criada.id, newValue: paraAuditoria(criada) }, tx);
    return criada.id;
  });
  return fichaDaAnotacao(id);
}

export async function editarAnotacao(id: string, dados: DadosDaAnotacao, autor: Autor) {
  const anterior = await buscar(id);
  await conferirCategoria(dados.categoryId, anterior.categoryId);
  await conferirAmbiente(dados.areaId, anterior.areaId);
  if (dados.recurrence !== "NENHUMA" && anterior.recurrence === "NENHUMA") await conferirTetoDeSeries();
  await prisma.$transaction(async (tx) => {
    const gravada = await tx.calendarNote.update({
      where: { id, deletedAt: null },
      data: { ...paraGravar(dados), updatedById: autor.userId, ...(dados.recurrence === "NENHUMA" ? {} : { doneAt: null, doneById: null }) },
      include: comCategoria,
    });
    await auditLog({
      ...autor, action: "UPDATE_CALENDAR_NOTE", entity: "CalendarNote", entityId: id,
      previousValue: paraAuditoria(anterior), newValue: paraAuditoria(gravada),
    }, tx);
  });
  return fichaDaAnotacao(id);
}

export async function excluirAnotacao(id: string, autor: Autor) {
  const anterior = await buscar(id);
  await prisma.$transaction(async (tx) => {
    await tx.calendarNote.update({ where: { id, deletedAt: null }, data: { deletedAt: new Date(), deletedById: autor.userId } });
    await auditLog({ ...autor, action: "DELETE_CALENDAR_NOTE", entity: "CalendarNote", entityId: id, previousValue: paraAuditoria(anterior) }, tx);
  });
  return { ok: true };
}

export async function concluirAnotacao(id: string, { done, date }: { done: boolean; date?: string }, autor: Autor) {
  const r = await buscar(id);
  const recorrente = r.recurrence !== "NENHUMA";
  if (recorrente && (!date || !ocorrencias(periodoDe(r), date, date).some((o) => o.inicio === date))) {
    throw new ErroDoCalendario(400, "Informe a data de uma ocorrência desta anotação.");
  }
  await prisma.$transaction(async (tx) => {
    if (!recorrente) {
      await tx.calendarNote.update({ where: { id, deletedAt: null }, data: { doneAt: done ? new Date() : null, doneById: done ? autor.userId : null } });
    } else if (done) {
      const chave = { noteId: id, date: dataDoDia(date!) };
      await tx.calendarNoteCompletion.upsert({ where: { noteId_date: chave }, update: {}, create: { ...chave, userId: autor.userId } });
    } else {
      await tx.calendarNoteCompletion.deleteMany({ where: { noteId: id, date: dataDoDia(date!) } });
    }
    await auditLog({ ...autor, action: "COMPLETE_CALENDAR_NOTE", entity: "CalendarNote", entityId: id, newValue: { done, date: date ?? null } }, tx);
  });
  return fichaDaAnotacao(id, date);
}
