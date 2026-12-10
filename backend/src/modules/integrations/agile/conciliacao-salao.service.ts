import { prisma } from "../../../config/database.js";
import { assertPeriodWritableForDate } from "../../cmv-real/cmv-real.service.js";
import { isPeriodLockedError } from "../../cmv-real/period-locked-error.js";
import { REVENUE_CHANNEL_SALON } from "../../monthly/revenue-channels.js";
import { createCalendarDate } from "../../../shared/utils/calendar-date.js";
import { SITUACAO_RECEBIDA } from "./agile-situacao.js";
import { conciliarDia, resumirConciliacao, type ConciliacaoDoDia, type DadosDoDia, type LinhaDoSalao } from "./conciliacao-salao.js";

export const MAX_DIAS_DA_CONCILIACAO = 93;
const DIA_MS = 24 * 60 * 60 * 1000;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export class PeriodoDeConciliacaoInvalido extends Error {}

function hojeEmSaoPaulo(agora: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
}

function diasDoIntervalo(inicio: string, fim: string): string[] {
  const dias: string[] = [];
  for (let t = Date.parse(`${inicio}T00:00:00Z`); t <= Date.parse(`${fim}T00:00:00Z`); t += DIA_MS) {
    dias.push(new Date(t).toISOString().slice(0, 10));
  }
  return dias;
}

export function validarPeriodo(inicio: unknown, fim: unknown, agora = new Date()): { inicio: string; fim: string } {
  if (typeof inicio !== "string" || typeof fim !== "string" || !ISO.test(inicio) || !ISO.test(fim)) {
    throw new PeriodoDeConciliacaoInvalido("Informe inicio e fim no formato AAAA-MM-DD.");
  }
  const existe = (d: string) => {
    const t = Date.parse(`${d}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d;
  };
  if (!existe(inicio) || !existe(fim)) {
    throw new PeriodoDeConciliacaoInvalido("Data inválida.");
  }
  if (fim < inicio) throw new PeriodoDeConciliacaoInvalido("O fim vem antes do início.");
  // Dia futuro não tem o que conferir.
  const hoje = hojeEmSaoPaulo(agora);
  const fimEfetivo = fim > hoje ? hoje : fim;
  if (fimEfetivo < inicio) throw new PeriodoDeConciliacaoInvalido("O período ainda não começou.");
  if (diasDoIntervalo(inicio, fimEfetivo).length > MAX_DIAS_DA_CONCILIACAO) {
    throw new PeriodoDeConciliacaoInvalido(`Período maior que ${MAX_DIAS_DA_CONCILIACAO} dias.`);
  }
  return { inicio, fim: fimEfetivo };
}

async function diaTravado(data: string): Promise<boolean> {
  const [ano, mes, dia] = data.split("-").map(Number);
  try {
    await assertPeriodWritableForDate(createCalendarDate(ano, mes, dia), "Conciliação do Salão (leitura)");
    return false;
  } catch (error: unknown) {
    if (isPeriodLockedError(error)) return true;
    throw error;
  }
}

export async function conciliarSalao(inicio: string, fim: string, agora = new Date()) {
  const desde = new Date(`${inicio}T00:00:00Z`);
  const ate = new Date(Date.parse(`${fim}T00:00:00Z`) + DIA_MS);

  const linhas = await prisma.$queryRaw<Array<{ dia: string; origem: string | null; bruto: unknown; tickets: number | null }>>`
    SELECT to_char("date", 'YYYY-MM-DD') AS "dia", "sourcePlatform" AS "origem", "grossAmount" AS "bruto", "tickets"
    FROM "RevenueEntry"
    WHERE "channel" = ${REVENUE_CHANNEL_SALON} AND "status" <> 'CANCELLED'
      AND "date" >= ${desde} AND "date" < ${ate}
  `;
  const vendas = await prisma.$queryRaw<Array<{ dia: string; guardadas: bigint; recebidas: bigint; total: unknown }>>`
    SELECT to_char("movementDate", 'YYYY-MM-DD') AS "dia",
           COUNT(*) AS "guardadas",
           COUNT(*) FILTER (WHERE "saleStatus" = ${SITUACAO_RECEBIDA}) AS "recebidas",
           COALESCE(SUM("totalAmount") FILTER (WHERE "saleStatus" = ${SITUACAO_RECEBIDA}), 0) AS "total"
    FROM "AgileSale"
    WHERE "movementDate" >= ${desde} AND "movementDate" < ${ate}
    GROUP BY 1
  `;

  const linhasPorDia = new Map<string, LinhaDoSalao[]>();
  for (const l of linhas) {
    const doDia = linhasPorDia.get(l.dia) ?? [];
    linhasPorDia.set(l.dia, [...doDia, { origem: l.origem, bruto: Number(l.bruto ?? 0), tickets: Number(l.tickets ?? 0) }]);
  }
  const vendasPorDia = new Map(vendas.map((v) => [v.dia, v]));
  const hoje = hojeEmSaoPaulo(agora);

  const dias: ConciliacaoDoDia[] = [];
  for (const data of diasDoIntervalo(inicio, fim)) {
    const v = vendasPorDia.get(data);
    const dados: DadosDoDia = {
      data,
      passado: data < hoje,
      linhasSalao: linhasPorDia.get(data) ?? [],
      agile: v && Number(v.guardadas) > 0 ? { vendasRecebidas: Number(v.recebidas), totalRecebido: Number(v.total ?? 0) } : null,
      travado: false
    };
    let resultado = conciliarDia(dados);
    // A trava só é consultada onde explica alguma coisa: no dia em que o Agile não bate.
    if (resultado.achados.some((a) => a.codigo === "AGILE_DIVERGENTE" || a.codigo === "SEM_LINHA_DO_AGILE") && await diaTravado(data)) {
      resultado = conciliarDia({ ...dados, travado: true });
    }
    dias.push(resultado);
  }

  return { inicio, fim, resumo: resumirConciliacao(dias), dias: [...dias].reverse() };
}
