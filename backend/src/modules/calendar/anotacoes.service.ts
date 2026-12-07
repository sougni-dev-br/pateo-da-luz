import { Prisma, type CalendarVisibility } from "@prisma/client";

import { prisma } from "../../config/database.js";
import { auditLog } from "../security/security-utils.js";
import { dataDoDia, diaDe, hojeEmSaoPaulo, ocorrencias } from "./calendario.datas.js";
import { ANOTACAO_NAO_ENCONTRADA, ErroDoCalendario, type Autor } from "./calendario.erros.js";
import type { DadosDaAnotacao } from "./calendario.schema.js";
import { alcancaOutros, conferirDestinatarios, SEM_DESTINATARIOS, type Destinatarios } from "./destinatarios.js";
import { conferirCriacao, conferirTrocaDeVisibilidade, exigir, podeNaAnotacao, visiveisPara, type Quem } from "./visibilidade.js";

/** Cada série vira várias linhas na listagem: o teto mantém a resposta de um período pequena. */
const MAX_SERIES_ATIVAS = 200;
/** Quem só vê o Calendário também cria as privadas: o teto é por pessoa e não gasta o das compartilhadas. */
const MAX_SERIES_PRIVADAS = 50;
const MAX_PRIVADAS_POR_PESSOA = 500;
const MAX_CONCLUSOES_NA_FICHA = 100;

const comCategoria = {
  category: { select: { id: true, name: true, color: true, icon: true, effect: true } },
} satisfies Prisma.CalendarNoteInclude;

const comDestinatarios = {
  ...comCategoria, sharedGroups: { select: { groupId: true } }, sharedUsers: { select: { userId: true } },
} satisfies Prisma.CalendarNoteInclude;

type Registro = Prisma.CalendarNoteGetPayload<{ include: typeof comCategoria }>;

const diaOuNulo = (data: Date | null) => (data ? diaDe(data) : null);
const periodoDe = (r: Registro) => ({
  startDate: diaDe(r.startDate), endDate: diaDe(r.endDate), recurrence: r.recurrence, weekdays: r.weekdays,
  recurrenceUntil: diaOuNulo(r.recurrenceUntil),
});

function paraTela(r: Registro) {
  const { category, title, description, categoryId, allDay, startTime, endTime, shift, areaId, priority, showOnBoard, visibility, id } = r;
  return { id, title, description, categoryId, category, ...periodoDe(r), allDay, startTime, endTime, shift, areaId, priority, showOnBoard, visibility };
}

type ComDestinatarios = Prisma.CalendarNoteGetPayload<{ include: typeof comDestinatarios }>;
const destinatariosDe = (r: ComDestinatarios): Destinatarios => ({
  groupIds: (r.sharedGroups ?? []).map((g) => g.groupId), userIds: (r.sharedUsers ?? []).map((u) => u.userId),
});

/**
 * Quem lê a Auditoria não é necessariamente quem vê a anotação: do que não é público vai só a
 * identificação e, no grupo, quem vê. O texto livre da descrição fica fora sempre.
 */
function paraAuditoria(r: ComDestinatarios) {
  if (r.visibility === "PRIVADA") return { id: r.id, visibility: r.visibility };
  if (r.visibility === "GRUPO") return { id: r.id, visibility: r.visibility, ...destinatariosDe(r) };
  const { description: _texto, category: _categoria, ...dados } = paraTela(r);
  return { ...dados, ...destinatariosDe(r) };
}

const paraGravar = ({ startDate, endDate, recurrenceUntil, visibility: _quem, groupIds: _grupos, userIds: _pessoas, ...dados }: DadosDaAnotacao) => ({
  ...dados,
  startDate: dataDoDia(startDate),
  endDate: dataDoDia(endDate),
  recurrenceUntil: recurrenceUntil ? dataDoDia(recurrenceUntil) : null,
});

/** O que a pessoa não enxerga responde igual ao que não existe. */
async function buscar(id: string, userId: string) {
  const registro = await prisma.calendarNote.findFirst({
    where: { id, deletedAt: null, AND: [visiveisPara(userId)] },
    include: { ...comDestinatarios, completions: { orderBy: { date: "desc" }, take: MAX_CONCLUSOES_NA_FICHA } },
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

async function nomesDe(userIds: string[]) {
  if (!userIds.length) return new Map<string, string>();
  const usuarios = await prisma.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, name: true } });
  return new Map(usuarios.map((u) => [u.id, u.name]));
}

async function gruposDe(groupIds: string[]) {
  if (!groupIds.length) return [];
  const grupos = await prisma.calendarGroup.findMany({ where: { id: { in: groupIds } }, select: { id: true, name: true }, orderBy: { name: "asc" } });
  return grupos.map(({ id, name }) => ({ id, name }));
}

export async function fichaDaAnotacao(id: string, quem: Quem, ocorrencia?: string) {
  const r = await buscar(id, quem.userId);
  // Numa série a conclusão é de cada ocorrência (completedDates), nunca do registro.
  const concluida = r.recurrence === "NENHUMA" && r.doneAt !== null;
  const { groupIds, userIds } = destinatariosDe(r);
  const nomes = await nomesDe([r.createdById, r.updatedById, r.doneById, ...userIds].filter((v): v is string => Boolean(v)));
  const nomeDe = (userId: string | null) => (userId ? nomes.get(userId) ?? null : null);
  return {
    ...paraTela(r),
    mine: r.createdById === quem.userId,
    can: podeNaAnotacao(quem, r),
    sharedGroups: await gruposDe(groupIds),
    sharedUsers: userIds.map((userId) => ({ id: userId, name: nomeDe(userId) })),
    done: concluida,
    doneByName: concluida ? nomeDe(r.doneById) : null,
    completedDates: await conclusoesDaFicha(r, ocorrencia),
    createdByName: nomeDe(r.createdById),
    updatedByName: nomeDe(r.updatedById),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** Uma linha por ocorrência que toca o período. Sem usuário, só as públicas. */
export async function listarAnotacoes(inicio: string, fim: string, userId: string | null) {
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
      AND: [visiveisPara(userId)],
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
      mine: userId !== null && r.createdById === userId,
      hasDescription: description !== null,
      date: o.inicio,
      dateEnd: o.fim,
      done: r.recurrence === "NENHUMA" ? r.doneAt !== null : concluidas.has(o.inicio),
    }));
  }).sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
}

async function conferirCategoria(categoryId: string, visibility: CalendarVisibility, atual?: string) {
  const categoria = await prisma.calendarCategory.findUnique({ where: { id: categoryId } });
  if (!categoria || (!categoria.isActive && categoryId !== atual)) {
    throw new ErroDoCalendario(400, "Escolha uma categoria ativa.");
  }
  // Ninguém fecha o dia sem os outros enxergarem o motivo.
  if (visibility !== "PUBLICA" && categoria.effect !== "NENHUM") {
    throw new ErroDoCalendario(400, "Categoria que fecha o dia ou bloqueia ambiente só vale em anotação pública.");
  }
}

async function conferirAmbiente(areaId: string | null, atual?: string | null) {
  if (!areaId) return;
  const ambiente = await prisma.reservationArea.findUnique({ where: { id: areaId }, select: { id: true, isActive: true } });
  if (!ambiente || (!ambiente.isActive && areaId !== atual)) throw new ErroDoCalendario(400, "Escolha um ambiente ativo.");
}

function conferirLousa(visibility: CalendarVisibility, showOnBoard: boolean) {
  if (showOnBoard && visibility !== "PUBLICA") throw new ErroDoCalendario(400, "Só a anotação pública pode ir para o Modo Lousa.");
}

async function conferirTetoDePrivadas(userId: string) {
  const total = await prisma.calendarNote.count({ where: { deletedAt: null, createdById: userId, visibility: "PRIVADA" } });
  if (total >= MAX_PRIVADAS_POR_PESSOA) {
    throw new ErroDoCalendario(409, `Você tem ${MAX_PRIVADAS_POR_PESSOA} anotações só suas, o máximo. Exclua alguma antes de criar outra.`);
  }
}

async function conferirTetoDeSeries(visibility: CalendarVisibility, userId: string) {
  const privada = visibility === "PRIVADA";
  const maximo = privada ? MAX_SERIES_PRIVADAS : MAX_SERIES_ATIVAS;
  const ativas = await prisma.calendarNote.count({
    where: {
      deletedAt: null, recurrence: { not: "NENHUMA" }, OR: [{ recurrenceUntil: null }, { recurrenceUntil: { gte: dataDoDia(hojeEmSaoPaulo()) } }],
      ...(privada ? { createdById: userId, visibility: "PRIVADA" } : { visibility: { not: "PRIVADA" } }),
    },
  });
  if (ativas >= maximo) {
    throw new ErroDoCalendario(409, `Há ${maximo} anotações recorrentes ativas, o máximo. Encerre alguma antes de criar outra.`);
  }
}

const serieAtiva = (recurrence: string, ate: string | null) => recurrence !== "NENHUMA" && (!ate || ate >= hojeEmSaoPaulo());

const ANOTACAO_MUDOU = "A anotação mudou enquanto você mexia nela. Abra de novo e repita.";

/** Para escritas condicionadas ao "quem vê" que foi lido: quem editava não desfaz um recolhimento feito no meio. */
async function seNaoMudou<T>(escrita: Promise<T>) {
  try {
    return await escrita;
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2025") throw new ErroDoCalendario(409, ANOTACAO_MUDOU);
    throw erro;
  }
}

/** Deixar uma anotação de grupo sem ninguém além do autor é recolhê-la, como virar "só eu": exige poder excluir. */
async function conferirRecolhimentoPorGrupo(quem: Quem, anterior: ComDestinatarios, novos: Destinatarios) {
  if (quem.podeExcluir || anterior.visibility !== "GRUPO") return;
  const autorId = anterior.createdById;
  if (!(await alcancaOutros(destinatariosDe(anterior), autorId)) || (await alcancaOutros(novos, autorId))) return;
  exigir(false, "Para deixar só sua uma anotação compartilhada é preciso poder excluir no Calendário.");
}

const compartilhar = ({ groupIds, userIds }: Destinatarios) => ({
  sharedGroups: { create: groupIds.map((groupId) => ({ groupId })) },
  sharedUsers: { create: userIds.map((userId) => ({ userId })) },
});

export async function criarAnotacao(dados: DadosDaAnotacao, autor: Autor, quem: Quem) {
  const visibility = dados.visibility ?? "PUBLICA";
  conferirCriacao(quem, visibility);
  conferirLousa(visibility, dados.showOnBoard);
  const destinatarios = await conferirDestinatarios(visibility, { groupIds: dados.groupIds ?? [], userIds: dados.userIds ?? [] }, autor.userId);
  await conferirCategoria(dados.categoryId, visibility);
  await conferirAmbiente(dados.areaId);
  if (visibility === "PRIVADA") await conferirTetoDePrivadas(autor.userId);
  if (dados.recurrence !== "NENHUMA") await conferirTetoDeSeries(visibility, autor.userId);
  const id = await prisma.$transaction(async (tx) => {
    const criada = await tx.calendarNote.create({
      data: { ...paraGravar(dados), visibility, ...compartilhar(destinatarios), createdById: autor.userId }, include: comDestinatarios,
    });
    await auditLog({ ...autor, action: "CREATE_CALENDAR_NOTE", entity: "CalendarNote", entityId: criada.id, newValue: paraAuditoria(criada) }, tx);
    return criada.id;
  });
  return fichaDaAnotacao(id, quem);
}

/** `lidaEm`: o updatedAt da ficha que a pessoa abriu. Sem ele (tela antiga), vale a última gravação. */
export async function editarAnotacao(id: string, dados: DadosDaAnotacao, autor: Autor, quem: Quem, lidaEm?: Date) {
  const anterior = await buscar(id, quem.userId);
  exigir(podeNaAnotacao(quem, anterior).edit);
  if (lidaEm && lidaEm.getTime() !== anterior.updatedAt.getTime()) throw new ErroDoCalendario(409, ANOTACAO_MUDOU);
  const visibility = dados.visibility ?? anterior.visibility;
  conferirTrocaDeVisibilidade(quem, anterior, visibility);
  conferirLousa(visibility, dados.showOnBoard);
  const mantidos = visibility === anterior.visibility ? destinatariosDe(anterior) : SEM_DESTINATARIOS;
  const destinatarios = await conferirDestinatarios(
    visibility, { groupIds: dados.groupIds ?? mantidos.groupIds, userIds: dados.userIds ?? mantidos.userIds }, anterior.createdById, destinatariosDe(anterior),
  );
  if (visibility === "GRUPO") await conferirRecolhimentoPorGrupo(quem, anterior, destinatarios);
  await conferirCategoria(dados.categoryId, visibility, anterior.categoryId);
  await conferirAmbiente(dados.areaId, anterior.areaId);
  const virouPrivada = visibility === "PRIVADA" && anterior.visibility !== "PRIVADA";
  const mudouDeTeto = (visibility === "PRIVADA") !== (anterior.visibility === "PRIVADA");
  if (virouPrivada) await conferirTetoDePrivadas(quem.userId);
  const reativada = serieAtiva(dados.recurrence, dados.recurrenceUntil)
    && !serieAtiva(anterior.recurrence, anterior.recurrenceUntil ? diaDe(anterior.recurrenceUntil) : null);
  if (dados.recurrence !== "NENHUMA" && (anterior.recurrence === "NENHUMA" || mudouDeTeto || reativada)) await conferirTetoDeSeries(visibility, quem.userId);
  const novos = compartilhar(destinatarios);
  await seNaoMudou(prisma.$transaction(async (tx) => {
    const gravada = await tx.calendarNote.update({
      where: { id, deletedAt: null, visibility: anterior.visibility, ...(lidaEm ? { updatedAt: lidaEm } : {}) },
      data: {
        ...paraGravar(dados), visibility, updatedById: autor.userId,
        sharedGroups: { deleteMany: {}, ...novos.sharedGroups }, sharedUsers: { deleteMany: {}, ...novos.sharedUsers },
        ...(dados.recurrence === "NENHUMA" ? {} : { doneAt: null, doneById: null }),
      },
      include: comDestinatarios,
    });
    await auditLog({
      ...autor, action: "UPDATE_CALENDAR_NOTE", entity: "CalendarNote", entityId: id,
      previousValue: paraAuditoria(anterior), newValue: paraAuditoria(gravada),
    }, tx);
  }));
  return fichaDaAnotacao(id, quem);
}

export async function excluirAnotacao(id: string, autor: Autor, quem: Quem) {
  const anterior = await buscar(id, quem.userId);
  exigir(podeNaAnotacao(quem, anterior).remove);
  await seNaoMudou(prisma.$transaction(async (tx) => {
    await tx.calendarNote.update({ where: { id, deletedAt: null, visibility: anterior.visibility }, data: { deletedAt: new Date(), deletedById: autor.userId } });
    await auditLog({ ...autor, action: "DELETE_CALENDAR_NOTE", entity: "CalendarNote", entityId: id, previousValue: paraAuditoria(anterior) }, tx);
  }));
  return { ok: true };
}

export async function concluirAnotacao(id: string, { done, date }: { done: boolean; date?: string }, autor: Autor, quem: Quem) {
  const r = await buscar(id, quem.userId);
  exigir(podeNaAnotacao(quem, r).complete);
  const recorrente = r.recurrence !== "NENHUMA";
  if (recorrente && (!date || !ocorrencias(periodoDe(r), date, date).some((o) => o.inicio === date))) {
    throw new ErroDoCalendario(400, "Informe a data de uma ocorrência desta anotação.");
  }
  // Quem vê a anotação pode ter mudado desde a leitura (recolhida, excluída, grupo trocado): conclui só se ainda vale.
  const aindaVale = { id, deletedAt: null, visibility: r.visibility, AND: [visiveisPara(quem.userId)] } satisfies Prisma.CalendarNoteWhereInput;
  await seNaoMudou(prisma.$transaction(async (tx) => {
    if (!recorrente) {
      await tx.calendarNote.update({ where: aindaVale, data: { doneAt: done ? new Date() : null, doneById: done ? autor.userId : null } });
    } else if (!(await tx.calendarNote.findFirst({ where: aindaVale, select: { id: true } }))) {
      throw new ErroDoCalendario(409, ANOTACAO_MUDOU);
    } else if (done) {
      const chave = { noteId: id, date: dataDoDia(date!) };
      await tx.calendarNoteCompletion.upsert({ where: { noteId_date: chave }, update: {}, create: { ...chave, userId: autor.userId } });
    } else {
      await tx.calendarNoteCompletion.deleteMany({ where: { noteId: id, date: dataDoDia(date!) } });
    }
    const registrado = r.visibility === "PRIVADA" || r.visibility === "GRUPO" ? { done } : { done, date: date ?? null };
    await auditLog({ ...autor, action: "COMPLETE_CALENDAR_NOTE", entity: "CalendarNote", entityId: id, newValue: registrado }, tx);
  }));
  return fichaDaAnotacao(id, quem, date);
}
