// Da Escala: quem está fora (marcas, férias da folha e programação do RH) e o porte do buffet de cada data.
// O motivo da ausência (falta, atestado, afastamento) nunca sai daqui.
import { prisma } from "../../../config/database.js";
import { fimDoGozo } from "../../payroll/schedule-ferias.js";
import { dataDoDia, diaDe, diasEntre, somarDias } from "../calendario.datas.js";
import type { Adaptador, Item, Periodo, PorteDoDia } from "./tipos.js";

type Situacao = "ferias" | "folga" | "ausencia";
const ROTULO: Record<Situacao, string> = { ferias: "Férias", folga: "Folga", ausencia: "Ausente" };
const COR: Record<Situacao, string> = { ferias: "#067647", folga: "#667085", ausencia: "#B54708" };
const DAS_MARCAS: Record<string, Situacao> = {
  FERIAS: "ferias", FOLGA: "folga", FOLGA_FERIADO: "folga", FOLGA_BANCO_HORAS: "folga",
  FALTA: "ausencia", ATESTADO: "ausencia", AFASTAMENTO: "ausencia",
};
/** O gozo dura no máximo 30 dias: quem começou até 29 dias antes ainda pode estar de férias. */
const MAIOR_GOZO_ANTES = 29;

type Intervalo = { employeeId: string; inicio: Date; fim: Date };

async function lerFontes({ inicio, fim }: Periodo) {
  const de = dataDoDia(inicio);
  const ate = dataDoDia(fim);
  const pessoas = await prisma.employee.findMany({
    where: { deletedAt: null, OR: [{ isActive: true }, { isActive: false, terminationDate: { gte: de } }] },
    select: { id: true, firstName: true, lastName: true, displayName: true, terminationDate: true },
  });
  const employeeId = { in: pessoas.map((p) => p.id) };
  const [marcas, daFolha, programadas] = await Promise.all([
    prisma.employeeScheduleDay.findMany({
      where: { employeeId, date: { gte: de, lte: ate }, type: { in: ["FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS", "FERIAS", "FALTA", "ATESTADO", "AFASTAMENTO"] } },
      select: { employeeId: true, date: true, type: true },
    }),
    prisma.payrollItem.findMany({
      where: { employeeId, type: "FERIAS", deletedAt: null, status: { not: "CANCELED" }, periodStart: { lte: ate }, periodEnd: { gte: de } },
      select: { employeeId: true, periodStart: true, periodEnd: true },
    }),
    prisma.feriasProgramacao.findMany({
      where: { employeeId, status: { in: ["PROGRAMADA", "GOZADA"] }, gozoInicio: { gte: dataDoDia(somarDias(inicio, -MAIOR_GOZO_ANTES)), lte: ate } },
      select: { employeeId: true, gozoInicio: true, dias: true },
    }),
  ]);
  const ferias: Intervalo[] = [
    ...daFolha.flatMap((f) => (f.periodStart && f.periodEnd ? [{ employeeId: f.employeeId, inicio: f.periodStart, fim: f.periodEnd }] : [])),
    ...programadas.flatMap((g) => (g.gozoInicio ? [{ employeeId: g.employeeId, inicio: g.gozoInicio, fim: fimDoGozo(g.gozoInicio, g.dias) }] : [])),
  ];
  return { pessoas, marcas, ferias };
}

function diasDoIntervalo(i: Intervalo, { inicio, fim }: Periodo) {
  const de = diaDe(i.inicio) > inicio ? diaDe(i.inicio) : inicio;
  const ate = diaDe(i.fim) < fim ? diaDe(i.fim) : fim;
  return Array.from({ length: Math.max(0, diasEntre(de, ate) + 1) }, (_v, n) => somarDias(de, n));
}

export async function lerPorte({ inicio, fim }: Periodo): Promise<PorteDoDia[]> {
  const marcados = await prisma.scheduleDayEvent.findMany({
    where: { date: { gte: dataDoDia(inicio), lte: dataDoDia(fim) } }, orderBy: { date: "asc" }, select: { date: true, size: true },
  });
  return marcados.map((m) => ({ data: diaDe(m.date), tamanho: m.size }));
}

export const folgasAdapter: Adaptador = {
  camada: "folgas",
  permissao: "schedule",
  async carregar(periodo) {
    const [{ pessoas, marcas, ferias }, porte] = await Promise.all([lerFontes(periodo), lerPorte(periodo)]);
    const porPessoaDia = new Map<string, { employeeId: string; data: string; situacao: Situacao }>();
    for (const m of marcas) {
      const data = diaDe(m.date);
      porPessoaDia.set(`${m.employeeId}|${data}`, { employeeId: m.employeeId, data, situacao: DAS_MARCAS[m.type] });
    }
    // Férias lançadas valem sobre a marca do dia.
    for (const f of ferias) {
      for (const data of diasDoIntervalo(f, periodo)) porPessoaDia.set(`${f.employeeId}|${data}`, { employeeId: f.employeeId, data, situacao: "ferias" });
    }
    const porId = new Map(pessoas.map((p) => [p.id, p]));
    const itens = [...porPessoaDia.values()].flatMap(({ employeeId, data, situacao }): Item[] => {
      const pessoa = porId.get(employeeId);
      if (!pessoa || (pessoa.terminationDate && data > diaDe(pessoa.terminationDate))) return [];
      return [{
        id: `folgas:${employeeId}:${data}`, origem: "folgas", tipo: situacao, titulo: `${pessoa.displayName?.trim() || `${pessoa.firstName} ${pessoa.lastName}`.trim()} · ${ROTULO[situacao]}`,
        inicio: data, fim: data, diaInteiro: true, turno: "DIA_TODO", ambiente: null, pessoas: null, status: null,
        cor: COR[situacao], prioridade: "NORMAL", linkOrigem: "/rh/escala", sensivel: true,
      }];
    });
    return { itens: itens.sort((a, b) => a.inicio.localeCompare(b.inicio) || a.titulo.localeCompare(b.titulo, "pt-BR")), porte };
  },
};
