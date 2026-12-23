import type { Prisma } from "@prisma/client";
import { assertPeriodWritableForDate } from "../cmv-real/cmv-real.service.js";
import { safeErrorMessage } from "../../shared/http-error.js";
import { chaveUnicaViolada, registroNaoEncontrado } from "./folha-baixa.js";
import { rotuloLivre } from "./folha-duplicidade.js";
import { travarFolhaDaPessoa } from "./folha-trava.js";
import { computeStatus } from "./payroll.service.js";

// A Escala pinta as férias da programação E as do título da Folha. Mudar as datas só na
// programação deixa as antigas na escala; aqui o título em aberto acompanha.

/** Até quantos dias de distância um título sem programação ainda é reconhecido como destas férias. */
export const DIAS_PARA_RECONHECER_TITULO = 60;

const UM_DIA = 86_400_000;
const somar = (d: Date, dias: number) => new Date(d.getTime() + dias * UM_DIA);
const distancia = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / UM_DIA;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const duracao = (inicio: string, fim: string) => Math.round(distancia(inicio, fim)) + 1;

export type TituloEmAberto = { id: string; inicio: string; fim: string; vencimento: string };

/**
 * Título em aberto que ficou com datas antigas: não bate com o início de nenhuma programação da
 * pessoa. Cada um é entregue à programação (ainda por gozar) de início mais próximo. Só vale
 * título com a mesma quantidade de dias e cujo gozo ainda não começou: o resto é de outras férias.
 */
export function titulosForaDaData(
  programacoes: Array<{ id: string; gozoInicio: string | null; status: string; dias: number }>,
  titulos: TituloEmAberto[],
  hoje: string,
  /** Inícios que já têm título, pago ou não: essas férias não precisam de outro. */
  comTitulo: Set<string>,
): Map<string, TituloEmAberto> {
  const inicios = new Set(programacoes.map((g) => g.gozoInicio));
  const semTitulo = programacoes.filter((g) => g.status === "PROGRAMADA" && g.gozoInicio && !comTitulo.has(g.gozoInicio));
  const achados = new Map<string, TituloEmAberto>();
  for (const t of titulos) {
    if (inicios.has(t.inicio) || t.inicio <= hoje) continue;
    const [perto] = semTitulo
      .filter((g) => !achados.has(g.id) && g.dias === duracao(t.inicio, t.fim) && distancia(g.gozoInicio as string, t.inicio) <= DIAS_PARA_RECONHECER_TITULO)
      .sort((a, b) => distancia(a.gozoInicio as string, t.inicio) - distancia(b.gozoInicio as string, t.inicio));
    if (perto) achados.set(perto.id, t);
  }
  return achados;
}

export class TituloNaoMovido extends Error {
  constructor(public status: number, message: string) { super(message); }
}

type Pedido = {
  tituloId: string; employeeId: string; gozoInicio: string; dias: number; userId: string;
  /** Inícios das OUTRAS programações da pessoa: o título de uma delas não pode ser levado por esta. */
  iniciosDeOutras: Array<string | null>;
  /** Como a programação estava antes desta gravação. */
  antes: { gozoInicio: string | null; dias: number };
  hoje: string;
};

/**
 * Leva o título em aberto para as datas novas, dentro da transação da programação: se não der, nada
 * é gravado. O valor não muda; o vencimento anda o mesmo número de dias que o início.
 */
export async function moverTituloDeFerias(tx: Prisma.TransactionClient, p: Pedido) {
  // A mesma trava do lançamento manual e da importação do recibo: ninguém cria título no meio.
  await travarFolhaDaPessoa(tx, p.employeeId);
  const titulo = await tx.payrollItem.findFirst({
    where: { id: p.tituloId, employeeId: p.employeeId, type: "FERIAS", deletedAt: null, status: { not: "CANCELED" } },
  });
  if (!titulo?.periodStart) throw new TituloNaoMovido(404, "Título de férias não encontrado. Atualize a tela e tente de novo.");
  if (p.iniciosDeOutras.includes(iso(titulo.periodStart))) {
    throw new TituloNaoMovido(409, "Esse título é de outras férias dessa pessoa.");
  }
  if (titulo.paymentDate) throw new TituloNaoMovido(409, "O título já foi pago: as datas dele não podem mudar.");
  if (titulo.folhaLoteId) throw new TituloNaoMovido(409, "O título está em uma folha liberada para pagamento. Desfaça a liberação antes, ou salve sem atualizar a escala.");

  const doTitulo = iso(titulo.periodStart);
  const mesmasFerias = doTitulo === p.antes.gozoInicio
    || (doTitulo > p.hoje && titulo.periodEnd !== null && duracao(doTitulo, iso(titulo.periodEnd)) === p.antes.dias);
  if (!mesmasFerias) throw new TituloNaoMovido(409, "Esse título não parece ser destas férias. Atualize a tela, ou ajuste o título na Folha.");

  const inicio = new Date(`${p.gozoInicio}T00:00:00.000Z`);
  const repetido = await tx.payrollItem.findFirst({
    where: { id: { not: titulo.id }, employeeId: p.employeeId, type: "FERIAS", deletedAt: null, status: { not: "CANCELED" }, periodStart: inicio },
    select: { id: true },
  });
  if (repetido) throw new TituloNaoMovido(409, "Já existe outro título de férias começando nessa data. Exclua o antigo na Folha, ou salve sem atualizar a escala.");
  const afastado = await tx.employeeScheduleDay.findFirst({
    where: { employeeId: p.employeeId, type: "AFASTAMENTO", date: { gte: inicio, lte: somar(inicio, p.dias - 1) } }, select: { date: true },
  });
  if (afastado) throw new TituloNaoMovido(409, "Há afastamento não remunerado dentro das datas novas. Ajuste o afastamento antes.");

  const competencia = { competenceYear: inicio.getUTCFullYear(), competenceMonth: inicio.getUTCMonth() + 1 };
  try {
    await assertPeriodWritableForDate(new Date(titulo.competenceYear, titulo.competenceMonth - 1, 1), "Mudanca de datas de ferias");
    await assertPeriodWritableForDate(new Date(competencia.competenceYear, competencia.competenceMonth - 1, 1), "Mudanca de datas de ferias");
  } catch (error) {
    throw new TituloNaoMovido(400, safeErrorMessage(error, "Período fechado."));
  }

  const vencimento = somar(titulo.dueDate, Math.round((inicio.getTime() - titulo.periodStart.getTime()) / UM_DIA));
  const mudouDeMes = competencia.competenceYear !== titulo.competenceYear || competencia.competenceMonth !== titulo.competenceMonth;
  // O rótulo faz parte da chave única do mês: no mês novo ele pode já estar ocupado.
  const periodLabel = mudouDeMes
    ? rotuloLivre("Férias", (await tx.payrollItem.findMany({ where: { employeeId: p.employeeId, type: "FERIAS", ...competencia }, select: { periodLabel: true } })).map((f) => f.periodLabel))
    : titulo.periodLabel;
  const data = { periodStart: inicio, periodEnd: somar(inicio, p.dias - 1), dueDate: vencimento, ...competencia, periodLabel };
  try {
    await tx.payrollItem.update({
      where: { id: titulo.id, paymentDate: null, folhaLoteId: null },
      data: { ...data, status: computeStatus(vencimento, null), updatedById: p.userId },
    });
  } catch (err) {
    // Pago, liberado ou renomeado por outra gravação nesse meio-tempo.
    if (!registroNaoEncontrado(err) && !chaveUnicaViolada(err)) throw err;
    throw new TituloNaoMovido(409, "O título mudou enquanto você salvava. Atualize a tela e tente de novo.");
  }
  return {
    id: titulo.id,
    antes: { periodStart: titulo.periodStart, periodEnd: titulo.periodEnd, dueDate: titulo.dueDate },
    depois: { periodStart: data.periodStart, periodEnd: data.periodEnd, dueDate: data.dueDate },
  };
}
