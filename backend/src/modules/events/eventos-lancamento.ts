import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type EventOrigin } from "@prisma/client";
import { MAXIMO_NA_COLIGACAO, semLigacao } from "./eventos-coligacao.js";
import { chaveDoEvento, nomeDaSerie } from "./eventos-nome.js";

// Lançar a circular: um ou vários eventos de uma vez, dizendo quem é feito junto. É tudo ou
// nada: se o segundo evento falhar, o primeiro não fica lançado pela metade.

export type EventoNovo = {
  seriesId?: string | null;
  newSeriesName?: string | null;
  newSeriesOrigin?: EventOrigin;
  title: string;
  startDate: string;
  endDate: string;
  announcedAudience?: number | null;
  floor: string | null;
  contact: string | null;
  notes: string | null;
  /** Faz parte da coligação deste lançamento. */
  junto: boolean;
};

type Criada = Prisma.EventEditionGetPayload<object>;
export type ResultadoDoLancamento =
  | { ok: true; criadas: Criada[]; coalitionId: string | null; juntadas: Array<{ id: string; coalitionId: string | null }> }
  | { ok: false; status: number; message: string };

class Recusa extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const dataUtc = (s: string) => new Date(`${s}T00:00:00Z`);

export function datasEntre(inicio: string, fim: string): string[] {
  const datas: string[] = [];
  for (let t = Date.parse(`${inicio}T00:00:00Z`); t <= Date.parse(`${fim}T00:00:00Z`); t += 86400000) datas.push(new Date(t).toISOString().slice(0, 10));
  return datas;
}

/** As edições marcadas e, se alguma já é coligação, todo o grupo dela: ninguém fica para trás. */
async function comOGrupo(prisma: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return [];
  const include = { days: { select: { date: true } } } as const;
  const marcadas = await prisma.eventEdition.findMany({ where: { id: { in: ids } }, include });
  if (marcadas.length !== ids.length) throw new Recusa(404, "Um dos eventos marcados não existe mais. Recarregue a tela.");
  const grupos = [...new Set(marcadas.flatMap((e) => (e.coalitionId ? [e.coalitionId] : [])))];
  if (!grupos.length) return marcadas;
  const resto = await prisma.eventEdition.findMany({ where: { coalitionId: { in: grupos }, id: { notIn: ids } }, include });
  return [...marcadas, ...resto];
}

function conferirColigacao(novos: EventoNovo[], jaLancadas: Awaited<ReturnType<typeof comOGrupo>>) {
  const juntos = novos.filter((e) => e.junto);
  if (!juntos.length) {
    if (jaLancadas.length) throw new Recusa(400, "Marque qual dos eventos novos é feito junto com os já lançados.");
    return;
  }
  const membros = [
    ...juntos.map((e, i) => ({ id: `novo-${i}`, title: e.title, days: datasEntre(e.startDate, e.endDate).map((d) => ({ date: dataUtc(d) })) })),
    ...jaLancadas,
  ];
  if (membros.length < 2) throw new Recusa(400, "Para ser coligação, marque pelo menos dois eventos.");
  if (membros.length > MAXIMO_NA_COLIGACAO) throw new Recusa(400, `No máximo ${MAXIMO_NA_COLIGACAO} eventos juntos.`);
  const solto = semLigacao(membros[0], membros);
  if (solto) throw new Recusa(400, `"${solto.title}" não tem nenhum dia em comum com os outros eventos da coligação.`);
}

async function serieDe(tx: Prisma.TransactionClient, e: EventoNovo): Promise<string> {
  if (e.seriesId) {
    if (!(await tx.eventSeries.findUnique({ where: { id: e.seriesId } }))) throw new Recusa(404, "Evento não encontrado.");
    return e.seriesId;
  }
  const nome = nomeDaSerie(e.newSeriesName || e.title);
  const chave = chaveDoEvento(nome);
  if (!chave) throw new Recusa(400, "Nome do evento inválido.");
  const existente = await tx.eventSeries.findFirst({ where: { OR: [{ nameKey: chave }, { aliasKeys: { has: chave } }] } });
  if (existente) return existente.id;
  return (await tx.eventSeries.create({ data: { name: nome, nameKey: chave, origin: e.newSeriesOrigin ?? "CENTRO_CONVENCOES" } })).id;
}

const codigo = (x: unknown) => (x instanceof Prisma.PrismaClientKnownRequestError ? x.code : null);
/** Duas pessoas mexendo ao mesmo tempo: a coligação mudou no meio, ou a série nova nasceu na outra. */
const concorrencia = (x: unknown) => codigo(x) === "P2034" || (codigo(x) === "P2002" && String((x as Prisma.PrismaClientKnownRequestError).meta?.target).includes("nameKey"));

export async function lancarEventos(prisma: PrismaClient, novos: EventoNovo[], joinWith: string[] = []): Promise<ResultadoDoLancamento> {
  let titulo = novos[0]?.title ?? "";
  // O grupo é lido e gravado na mesma transação: ninguém muda a coligação entre uma coisa e outra.
  const gravar = () => prisma.$transaction(async (tx) => {
    const jaLancadas = await comOGrupo(tx, [...new Set(joinWith)]);
    conferirColigacao(novos, jaLancadas);
    const coalitionId = novos.some((e) => e.junto) ? (jaLancadas.find((e) => e.coalitionId)?.coalitionId ?? randomUUID()) : null;
    const criadas: Criada[] = [];
    for (const e of novos) {
      titulo = e.title;
      criadas.push(await tx.eventEdition.create({
        data: {
          seriesId: await serieDe(tx, e),
          title: e.title,
          startDate: dataUtc(e.startDate),
          endDate: dataUtc(e.endDate),
          announcedAudience: e.announcedAudience ?? null,
          floor: e.floor,
          contact: e.contact,
          notes: e.notes,
          source: "CIRCULAR",
          coalitionId: e.junto ? coalitionId : null,
          days: { create: datasEntre(e.startDate, e.endDate).map((d) => ({ date: dataUtc(d) })) },
        },
      }));
    }
    if (jaLancadas.length) await tx.eventEdition.updateMany({ where: { id: { in: jaLancadas.map((e) => e.id) } }, data: { coalitionId } });
    return { ok: true as const, criadas, coalitionId, juntadas: jaLancadas.map((e) => ({ id: e.id, coalitionId: e.coalitionId })) };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  try {
    try {
      return await gravar();
    } catch (x) {
      if (!concorrencia(x)) throw x;
      return await gravar();
    }
  } catch (x) {
    if (x instanceof Recusa) return { ok: false, status: x.status, message: x.message };
    if (concorrencia(x)) return { ok: false, status: 409, message: "Outra pessoa estava mexendo nesses eventos agora. Tente de novo." };
    if (codigo(x) === "P2002") return { ok: false, status: 409, message: `"${titulo}": esse evento já tem uma edição começando nessa data.` };
    throw x;
  }
}

/** O que já está lançado num período: para ver quem cai nos mesmos dias antes de lançar. */
export async function eventosNoPeriodo(prisma: PrismaClient, de: string, ate: string) {
  const include = { series: { select: { name: true } }, days: { select: { date: true }, orderBy: { date: "asc" } } } as const;
  const noPeriodo = await prisma.eventEdition.findMany({ where: { days: { some: { date: { gte: dataUtc(de), lte: dataUtc(ate) } } } }, include, orderBy: { startDate: "asc" } });
  const grupos = [...new Set(noPeriodo.flatMap((e) => (e.coalitionId ? [e.coalitionId] : [])))];
  const resto = grupos.length
    ? await prisma.eventEdition.findMany({ where: { coalitionId: { in: grupos }, id: { notIn: noPeriodo.map((e) => e.id) } }, include })
    : [];
  return [...noPeriodo, ...resto].map((e) => ({
    editionId: e.id,
    seriesId: e.seriesId,
    seriesName: e.series.name,
    title: e.title,
    coalitionId: e.coalitionId,
    dates: e.days.map((d) => d.date.toISOString().slice(0, 10)),
  }));
}
