// Lê o que a prévia precisa: turnos e contas do PDV, o faturamento que o ERP já tem e as vendas do Agile.
// Só leitura. Os números das vendas vêm do cálculo único do PDV (numerosDo): painel e ERP têm de bater.
import { prisma } from "../../../config/database.js";
import { comoTexto, somar, ZERO } from "../../../shared/dinheiro.js";
import { dataDaColuna, diaDaColuna, diaEmSaoPaulo, horaEmSaoPaulo } from "../../../shared/fuso-sp.js";
import { createCalendarDate } from "../../../shared/utils/calendar-date.js";
import { assertPeriodWritableForDate } from "../../cmv-real/cmv-real.service.js";
import { isPeriodLockedError } from "../../cmv-real/period-locked-error.js";
import { REVENUE_CHANNEL_SALON } from "../../monthly/revenue-channels.js";
import { numerosDo, type Numeros } from "../../pdv/relatorios/numeros.js";
import { SITUACAO_RECEBIDA } from "../agile/agile-situacao.js";
import { montarDia, suspeitasDeVendaDupla, type DiaDaPrevia, type LinhaDoSalao, type NumerosDoTurno } from "./previa.js";

const DIA_MS = 24 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** Cada turno são algumas consultas: em lotes, para não esgotar as conexões do banco. */
const TURNOS_POR_VEZ = 4;

export type PreviaDoPdv = { inicio: string; fim: string; contaDesde: string | null; dias: DiaDaPrevia[] };

/** Primeiro dia de operação real do PDV (P7). Sem a variável, ou com valor inválido, não há data. */
export function primeiroDiaDoPdv(valor = process.env.PDV_ERP_FATURAMENTO_DESDE): string | null {
  const dia = valor?.trim() ?? "";
  return ISO.test(dia) ? dia : null;
}

function paraNumerosDoTurno(n: Numeros): NumerosDoTurno {
  return {
    total: n.vendas.total,
    taxaServico: n.vendas.taxaServico,
    descontos: n.vendas.descontos.valor,
    cortesias: n.vendas.cortesias.valor,
    contas: n.contas,
    contasComPessoas: n.clientesInformados.contas,
    pessoas: n.clientesInformados.pessoas,
    formas: n.formas.map((f) => ({ forma: f.forma, valor: f.valor })),
    contasEmAberto: n.emAberto.contas,
  };
}

async function emLotes<T, R>(itens: T[], tamanho: number, de: (item: T) => Promise<R>): Promise<R[]> {
  const saida: R[] = [];
  for (let i = 0; i < itens.length; i += tamanho) saida.push(...(await Promise.all(itens.slice(i, i + tamanho).map(de))));
  return saida;
}

function porDia<T extends { dia: string }>(linhas: T[]): Map<string, T[]> {
  const mapa = new Map<string, T[]>();
  for (const l of linhas) mapa.set(l.dia, [...(mapa.get(l.dia) ?? []), l]);
  return mapa;
}

async function diaTravado(data: string): Promise<boolean> {
  const [ano, mes, dia] = data.split("-").map(Number);
  try {
    await assertPeriodWritableForDate(createCalendarDate(ano, mes, dia), "Prévia do PDV no faturamento (leitura)");
    return false;
  } catch (error: unknown) {
    if (isPeriodLockedError(error)) return true;
    throw error;
  }
}

async function linhasDoSalao(desde: Date, ate: Date) {
  const linhas = await prisma.$queryRaw<Array<{ dia: string; origem: string | null; bruto: unknown; servico: unknown; tickets: number | null }>>`
    SELECT to_char("date", 'YYYY-MM-DD') AS "dia", "sourcePlatform" AS "origem",
           "grossAmount" AS "bruto", "serviceAmount" AS "servico", "tickets"
    FROM "RevenueEntry"
    WHERE "channel" = ${REVENUE_CHANNEL_SALON} AND "status" <> 'CANCELLED'
      AND "date" >= ${desde} AND "date" < ${ate}
  `;
  return porDia(linhas.map((l) => ({ dia: l.dia, origem: l.origem, bruto: String(l.bruto ?? 0), servico: String(l.servico ?? 0), tickets: Number(l.tickets ?? 0) })));
}

async function vendasDoAgile(desde: Date, ate: Date) {
  const vendas = await prisma.$queryRaw<Array<{ dia: string; turno: string; total: unknown; hora: string | null }>>`
    SELECT to_char("movementDate", 'YYYY-MM-DD') AS "dia", "shift" AS "turno", "totalAmount" AS "total", "saleHour" AS "hora"
    FROM "AgileSale"
    WHERE "saleStatus" = ${SITUACAO_RECEBIDA} AND "movementDate" >= ${desde} AND "movementDate" < ${ate}
  `;
  return porDia(vendas.map((v) => ({ dia: v.dia, turno: v.turno, total: String(v.total ?? 0), hora: v.hora })));
}

async function contasDoPdv(turnoIds: string[]) {
  const contas = await prisma.pdvPedido.findMany({
    where: { turnoId: { in: turnoIds }, status: "FECHADO" },
    select: { total: true, fechadoEm: true, turno: { select: { numero: true, dataOperacional: true } } },
    orderBy: { fechadoEm: "asc" },
  });
  return porDia(
    contas.flatMap((c) => (c.fechadoEm ? [{ dia: diaDaColuna(c.turno.dataOperacional), turno: c.turno.numero, total: c.total, hora: horaEmSaoPaulo(c.fechadoEm) }] : [])),
  );
}

export async function previaDoPdv(inicio: string, fim: string): Promise<PreviaDoPdv> {
  const contaDesde = primeiroDiaDoPdv();
  const turnos = await prisma.turnoCaixa.findMany({
    where: { dataOperacional: { gte: dataDaColuna(inicio), lte: dataDaColuna(fim) } },
    select: { id: true, numero: true, status: true, dataOperacional: true },
    orderBy: [{ dataOperacional: "desc" }, { numero: "asc" }],
  });
  // Sem turno do PDV no período não há o que mostrar, e as outras tabelas nem são lidas.
  if (turnos.length === 0) return { inicio, fim, contaDesde, dias: [] };

  const desde = dataDaColuna(inicio);
  const ate = new Date(dataDaColuna(fim).getTime() + DIA_MS);
  const [numeros, linhas, vendas, contas] = await Promise.all([
    emLotes(turnos, TURNOS_POR_VEZ, async (t) => paraNumerosDoTurno(await numerosDo({ turnoId: t.id }))),
    linhasDoSalao(desde, ate),
    vendasDoAgile(desde, ate),
    contasDoPdv(turnos.map((t) => t.id)),
  ]);

  const turnosDoDia = porDia(
    turnos.map((t, i) => ({ dia: diaDaColuna(t.dataOperacional), numero: t.numero, conferido: t.status === "FECHADO", numeros: numeros[i] })),
  );

  const hoje = diaEmSaoPaulo(new Date());
  const dias: DiaDaPrevia[] = [];
  for (const [data, doDia] of turnosDoDia) {
    dias.push(
      montarDia({
        data,
        hoje,
        turnos: doDia,
        linhasSalao: (linhas.get(data) ?? []) as LinhaDoSalao[],
        travado: await diaTravado(data),
        inicio: contaDesde,
        suspeitas: suspeitasDeVendaDupla(contas.get(data) ?? [], vendas.get(data) ?? []),
      }),
    );
  }
  return { inicio, fim, contaDesde, dias };
}
