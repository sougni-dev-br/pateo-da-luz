import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { Router } from "express";
import { prisma } from "../../config/database.js";
import { auditLog, getSessionUser, requestIp } from "../security/security-utils.js";
import { holidaysForYear } from "./holidays.js";
import { carregarHistorico } from "./cadastro-historico.service.js";
import { valorVigenteEm } from "./cadastro-historico.js";
import { PontoFechadoError, chaveTravaMes, exigirPontoAberto, travarMeses } from "./ponto-trava.js";
import { diasDeFeriasNoMes, fimDoGozo } from "./schedule-ferias.js";

// A escala que a tela abriu mudou antes de ela salvar (outra pessoa, ou o Ponto lançando falta ou folga do banco).
class EscalaMudouError extends Error {}

/**
 * "Versão" da escala de um mês: um resumo de todas as marcas (pessoa, dia, tipo). A tela guarda o valor
 * ao abrir e o devolve ao salvar; se mudou no meio, o salvamento é recusado em vez de apagar o que entrou.
 */
export async function versaoDaEscala(
  cliente: Pick<typeof prisma, "employeeScheduleDay">,
  monthStart: Date,
  nextMonthStart: Date,
): Promise<string> {
  const marcas = await cliente.employeeScheduleDay.findMany({
    where: { date: { gte: monthStart, lt: nextMonthStart } },
    select: { employeeId: true, date: true, type: true },
  });
  const linhas = marcas.map((m) => `${m.employeeId}|${m.date.toISOString().slice(0, 10)}|${m.type}`).sort();
  return crypto.createHash("sha1").update(linhas.join("\n")).digest("hex");
}

export const scheduleRouter = Router();

const SCHEDULE_TYPES = ["FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS", "TURNO", "EVENTO", "FERIAS", "FALTA", "ATESTADO", "AFASTAMENTO"] as const;
type ScheduleType = (typeof SCHEDULE_TYPES)[number];

const EVENT_SIZES = ["PEQUENO", "MEDIO", "GRANDE"] as const;
type EventSize = (typeof EVENT_SIZES)[number];

function parseYearMonth(q: { year?: unknown; month?: unknown }) {
  const now = new Date();
  const year = parseInt(String(q.year ?? ""), 10) || now.getFullYear();
  let month = parseInt(String(q.month ?? ""), 10) || now.getMonth() + 1;
  if (month < 1) month = 1;
  if (month > 12) month = 12;
  return { year, month };
}

const pad = (n: number) => String(n).padStart(2, "0");

// ─── Saldo de folga por feriado trabalhado ──────────────────────────────────
//
// O saldo é CALCULADO, não acumulado:
//
//     saldo = ajuste manual  +  feriados trabalhados  −  folgas FF tiradas
//
// Guardar um contador e somar/subtrair a cada gravação da escala seria o
// caminho óbvio e estaria errado: a escala é regravada inteira toda vez que se
// salva o mês, e o mesmo feriado creditaria de novo a cada salvada. Recalcular
// da escala é idempotente por construção — salvar dez vezes dá o mesmo número.
//
// A data de corte vale só para o CRÉDITO (feriados trabalhados): tudo que
// aconteceu antes dela já está embutido no ajuste manual que vinha sendo mantido
// na mão, e ligar o automático sem corte somaria de uma vez todos os feriados
// históricos.
//
// O DÉBITO (folgas FF) não precisa de corte e não pode ter: a marca FOLGA_FERIADO
// nasceu hoje, então não existe nenhuma no passado para contar em dobro — e com
// corte a folga marcada neste mês não abateria nada, que é justamente o uso.
const CORTE_SALDO_FERIADO = new Date(Date.UTC(2026, 9, 1)); // 01/10/2026

const TIPOS_NAO_TRABALHADOS = ["FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS", "FALTA", "ATESTADO", "FERIAS", "AFASTAMENTO"] as const;
const TIPOS_DE_FOLGA = ["FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS"] as const;

// ─── Domingos anteriores ao mês exibido ─────────────────────────────────────
//
// A folga precisa cair em domingo de tempos em tempos: a cada 15 dias para a
// mulher (CLT art. 386, não revogado pela reforma de 2017) e a cada 7 semanas na
// regra geral (Decreto 27.048/49 + Portaria MTPS 417/66). Para saber há quanto
// tempo alguém não folga num domingo, a tela precisa de histórico — o mês
// exibido sozinho não conta essa história.
//
// O status vem calculado daqui porque só o servidor sabe distinguir "trabalhou
// no domingo" de "esse mês nunca foi montado". Ausência de marcação significa
// dia trabalhado apenas dentro de um mês com escala; fora dele é desconhecido, e
// tratar como trabalhado acusaria todo mundo por meses que ninguém preencheu.
const SEMANAS_DE_HISTORICO = 10;

async function domingosAnteriores(
  empIds: string[],
  monthStart: Date,
): Promise<Array<{ employeeId: string; date: string; status: "FOLGA" | "TRABALHOU" | "SEM_ESCALA" }>> {
  if (empIds.length === 0) return [];
  const inicio = new Date(monthStart.getTime() - SEMANAS_DE_HISTORICO * 7 * 86400000);

  const rows = await prisma.employeeScheduleDay.findMany({
    where: { employeeId: { in: empIds }, date: { gte: inicio, lt: monthStart } },
    select: { employeeId: true, date: true, type: true },
  });
  const mesesComEscala = new Set(rows.map((r) => `${r.employeeId}|${r.date.getUTCFullYear()}-${r.date.getUTCMonth()}`));
  const porDia = new Map<string, string>();
  for (const r of rows) porDia.set(`${r.employeeId}|${r.date.toISOString().slice(0, 10)}`, r.type);

  const out: Array<{ employeeId: string; date: string; status: "FOLGA" | "TRABALHOU" | "SEM_ESCALA" }> = [];
  for (let t = inicio.getTime(); t < monthStart.getTime(); t += 86400000) {
    const dia = new Date(t);
    if (dia.getUTCDay() !== 0) continue;
    const iso = dia.toISOString().slice(0, 10);
    for (const id of empIds) {
      const temEscala = mesesComEscala.has(`${id}|${dia.getUTCFullYear()}-${dia.getUTCMonth()}`);
      const tipo = porDia.get(`${id}|${iso}`);
      // Afastamento não remunerado não é folga nem trabalho: o domingo fica fora da conta.
      const status = !temEscala || tipo === "AFASTAMENTO"
        ? "SEM_ESCALA"
        : tipo && ((TIPOS_DE_FOLGA as readonly string[]).includes(tipo) || tipo === "FERIAS")
          ? "FOLGA"
          : "TRABALHOU";
      out.push({ employeeId: id, date: iso, status });
    }
  }
  return out;
}

// Fora da escala (só ocorrências) não ganha crédito automático: lá "sem marca" não
// quer dizer "trabalhou", e uma falta marcada no mês faria cada feriado dele
// virar feriado trabalhado. Continua com o ajuste manual, e a folga de feriado
// marcada debita normalmente.
// O saldo e de onde ele vem: a Escala lista quem tem folga de feriado a tirar.
type SaldoFolgaFeriado = { saldo: number; trabalhados: string[]; tiradas: string[] };

async function saldosDeFolgaFeriado(
  employees: Array<{ id: string; holidayCompBalance: number; admissionDate: Date | null; terminationDate: Date | null; includeInSchedule: boolean }>,
): Promise<Map<string, SaldoFolgaFeriado>> {
  const ids = employees.map((e) => e.id);
  const saldos = new Map<string, SaldoFolgaFeriado>();
  if (ids.length === 0) return saldos;

  const [rows, ffRows] = await Promise.all([
    // Para o crédito: só a partir do corte.
    prisma.employeeScheduleDay.findMany({
      where: { employeeId: { in: ids }, date: { gte: CORTE_SALDO_FERIADO } },
      select: { employeeId: true, date: true, type: true },
    }),
    // Para o débito: todas as folgas de feriado, sem corte.
    prisma.employeeScheduleDay.findMany({
      where: { employeeId: { in: ids }, type: "FOLGA_FERIADO" },
      select: { employeeId: true, date: true },
    }),
  ]);

  // Meses que têm escala salva. Um mês sem NENHUMA marcação não foi montado, e
  // contar os feriados dele como "trabalhados" daria crédito por um mês que
  // ninguém preencheu.
  const mesesComEscala = new Set(rows.map((r) => `${r.employeeId}|${r.date.getUTCFullYear()}-${r.date.getUTCMonth()}`));
  const naoTrabalhado = new Set<string>();
  for (const r of rows) {
    if (!(TIPOS_NAO_TRABALHADOS as readonly string[]).includes(r.type)) continue;
    naoTrabalhado.add(`${r.employeeId}|${r.date.toISOString().slice(0, 10)}`);
  }
  const ffTiradas = new Map<string, string[]>();
  for (const r of ffRows) ffTiradas.set(r.employeeId, [...(ffTiradas.get(r.employeeId) ?? []), r.date.toISOString().slice(0, 10)]);

  const hoje = new Date();
  const anos = new Set<number>();
  for (let a = CORTE_SALDO_FERIADO.getUTCFullYear(); a <= hoje.getUTCFullYear(); a++) anos.add(a);
  const feriados: Date[] = [];
  for (const ano of anos) {
    for (const chave of holidaysForYear(ano).keys()) {
      const [m, d] = chave.split("-").map(Number);
      const data = new Date(Date.UTC(ano, m - 1, d));
      if (data >= CORTE_SALDO_FERIADO && data <= hoje) feriados.push(data);
    }
  }

  for (const emp of employees) {
    const trabalhados: string[] = [];
    for (const f of emp.includeInSchedule ? feriados : []) {
      if (!mesesComEscala.has(`${emp.id}|${f.getUTCFullYear()}-${f.getUTCMonth()}`)) continue;
      if (emp.admissionDate && f < emp.admissionDate) continue;
      if (emp.terminationDate && f > emp.terminationDate) continue;
      if (naoTrabalhado.has(`${emp.id}|${f.toISOString().slice(0, 10)}`)) continue;
      trabalhados.push(f.toISOString().slice(0, 10));
    }
    const tiradas = [...(ffTiradas.get(emp.id) ?? [])].sort();
    saldos.set(emp.id, { saldo: emp.holidayCompBalance + trabalhados.length - tiradas.length, trabalhados: trabalhados.sort(), tiradas });
  }
  return saldos;
}

// ─── Quem aparece na escala de um mês ───────────────────────────────────────────
//
// Ativos E os desligados cujo desligamento cai dentro do mês ou depois dele. O
// desligamento grava isActive=false no mesmo instante, e filtrar só por isActive
// fazia a pessoa sumir da escala no dia em que era lançado — levando junto as
// folgas do mês e os meses anteriores, que ela trabalhou de verdade e alimentam
// o VT e a rescisão.
//
// Quem tem "Entra na escala" desligado também vem, marcado como "só
// ocorrências": não tem turno nem entra na conta de descanso, mas falta,
// atestado, férias e folga dele precisam ser marcados em algum lugar para a
// gorjeta e o VT lerem igual aos demais.
//
// Inativo SEM data de desligamento (o "Inativar" simples) continua fora: não há
// data para saber até quando ele conta.
function empregadosDaEscala(monthStart: Date): Prisma.EmployeeWhereInput {
  return {
    deletedAt: null,
    OR: [{ isActive: true }, { isActive: false, terminationDate: { gte: monthStart } }],
  };
}

// O que se marca para quem está fora da escala. Turno e evento não existem para
// quem não tem escala: aceitar seria inventar um dia trabalhado que ninguém montou.
const TIPOS_SO_OCORRENCIA: readonly ScheduleType[] = ["FALTA", "ATESTADO", "FERIAS", "FOLGA", "FOLGA_FERIADO", "FOLGA_BANCO_HORAS", "AFASTAMENTO"];

// Marcação depois do desligamento não existe: a pessoa já saiu. Sobra de folga
// planejada antes do desligamento seria lida pelo mural e por quem somar a
// escala — descartada no salvamento.
function depoisDoDesligamento(terminationDate: Date | null, dia: Date): boolean {
  return terminationDate != null && dia.getTime() > terminationDate.getTime();
}

// ─── GET /schedule?year=&month= ─────────────────────────────────────────────────
scheduleRouter.get("/", async (request, response) => {
  const { year, month } = parseYearMonth(request.query as { year?: unknown; month?: unknown });
  const daysInMonth = new Date(year, month, 0).getDate();
  const holidays = holidaysForYear(year);

  const days = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    const holidayName = holidays.get(`${pad(month)}-${pad(d)}`) ?? null;
    days.push({ day: d, dow, isSunday: dow === 0, isHoliday: holidayName != null, holidayName });
  }

  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const nextMonthStart = new Date(Date.UTC(year, month, 1));

  const employees = await prisma.employee.findMany({
    where: empregadosDaEscala(monthStart),
    select: {
      id: true, firstName: true, lastName: true, displayName: true, sector: true, subgroup: true, position: true,
      shiftStart: true, shiftEnd: true, scheduleRegime: true, admissionDate: true, terminationDate: true, gender: true,
      holidayCompBalance: true, isActive: true, includeInSchedule: true,
    },
    orderBy: [{ sector: "asc" }, { firstName: "asc" }, { lastName: "asc" }],
  });
  const empIds = employees.map((e) => e.id);
  // Só quem monta escala entra no histórico de domingos: para quem está fora não há
  // descanso a validar.
  const idsNaEscala = employees.filter((e) => e.includeInSchedule).map((e) => e.id);
  const desligamentoPorId = new Map(employees.map((e) => [e.id, e.terminationDate]));

  const rows = await prisma.employeeScheduleDay.findMany({
    where: { date: { gte: monthStart, lt: nextMonthStart }, employeeId: { in: empIds } },
    select: { employeeId: true, date: true, type: true },
  });
  const entries = rows
    .filter((r) => !depoisDoDesligamento(desligamentoPorId.get(r.employeeId) ?? null, r.date))
    .map((r) => ({ employeeId: r.employeeId, day: r.date.getUTCDate(), type: r.type }));

  // Férias (PayrollItem type FERIAS) que tocam este mês → dias para a grade sombrear.
  const feriasItems = await prisma.payrollItem.findMany({
    where: {
      type: "FERIAS", deletedAt: null,
      employeeId: { in: empIds },
      periodStart: { lt: nextMonthStart }, periodEnd: { gte: monthStart },
    },
    select: { employeeId: true, periodStart: true, periodEnd: true },
  });
  // Férias combinadas em RH > Férias (programadas ou já gozadas, com data) também ocupam a escala, mesmo antes de irem para a folha.
  // O gozo dura no máximo 30 dias: quem começou até 29 dias antes do mês ainda pode estar de férias nele.
  const programadas = await prisma.feriasProgramacao.findMany({
    where: {
      employeeId: { in: empIds }, status: { in: ["PROGRAMADA", "GOZADA"] },
      gozoInicio: { gte: new Date(monthStart.getTime() - 29 * 86400000), lt: nextMonthStart },
    },
    select: { employeeId: true, gozoInicio: true, dias: true },
  });
  const vacationDays = diasDeFeriasNoMes(
    feriasItems.flatMap((f) => (f.periodStart && f.periodEnd ? [{ employeeId: f.employeeId, inicio: f.periodStart, fim: f.periodEnd }] : [])),
    programadas.flatMap((g) => (g.gozoInicio ? [{ employeeId: g.employeeId, inicio: g.gozoInicio, fim: fimDoGozo(g.gozoInicio, g.dias) }] : [])),
    monthStart, nextMonthStart,
  );

  // Eventos por data (do dia inteiro) — Pequeno/Médio/Grande, marcados no cabeçalho.
  const eventRows = await prisma.scheduleDayEvent.findMany({
    where: { date: { gte: monthStart, lt: nextMonthStart } },
    select: { date: true, size: true },
  });
  const dateEvents = eventRows.map((e) => ({ day: e.date.getUTCDate(), size: e.size }));

  // Dias das bordas (10 antes e 10 depois do mês). A regra de descanso não
  // enxerga o calendário: quem trabalha 27 a 30 de setembro e 1º a 4 de outubro
  // emendou 8 dias seguidos, e olhando só o mês exibido cada metade parece
  // inofensiva. A tela precisa desses dias para validar a virada.
  const bordaInicio = new Date(monthStart.getTime() - 10 * 86400000);
  const bordaFim = new Date(nextMonthStart.getTime() + 10 * 86400000);
  const bordaRows = await prisma.employeeScheduleDay.findMany({
    where: {
      employeeId: { in: empIds },
      OR: [
        { date: { gte: bordaInicio, lt: monthStart } },
        { date: { gte: nextMonthStart, lt: bordaFim } },
      ],
    },
    select: { employeeId: true, date: true, type: true },
  });
  const borderDays = bordaRows.map((r) => ({
    employeeId: r.employeeId,
    date: r.date.toISOString().slice(0, 10),
    type: r.type,
  }));

  const cfg = await prisma.payrollSettings.findUnique({ where: { id: "singleton" }, select: { dsrDomingoMulherSemanas: true, dsrDomingoGeralSemanas: true } });
  const regraDomingo = { mulher: cfg?.dsrDomingoMulherSemanas ?? 2, geral: cfg?.dsrDomingoGeralSemanas ?? 3 };
  const sundayHistory = await domingosAnteriores(idsNaEscala, monthStart);
  const saldos = await saldosDeFolgaFeriado(employees);
  // Regime vigente no 1º dia do mês (histórico do cadastro): a troca para 5×2 vale desde 01/12/2026 (início no Pateo). O `scheduleRegime` continua o do cadastro atual.
  const historico = await carregarHistorico(empIds);
  const regimeNoMes = (e: { id: string; scheduleRegime: string }) =>
    valorVigenteEm((historico.get(e.id) ?? []).filter((l) => l.campo === "scheduleRegime"), e.scheduleRegime, monthStart) ?? e.scheduleRegime;
  const employeesComSaldo = employees.map(({ includeInSchedule, ...e }) => ({
    ...e,
    regimeNoMes: regimeNoMes(e),
    /** Fora da escala: a tela mostra numa seção à parte, sem turno. */
    somenteOcorrencias: !includeInSchedule,
    holidayCompBalance: saldos.get(e.id)?.saldo ?? e.holidayCompBalance,
    /** Feriados trabalhados (crédito, desde o corte) e folgas de feriado tiradas (débito), AAAA-MM-DD. */
    folgaFeriado: { trabalhados: saldos.get(e.id)?.trabalhados ?? [], tiradas: saldos.get(e.id)?.tiradas ?? [] },
    /** A parte lançada à mão, para a tela poder explicar de onde vem o saldo. */
    holidayCompManual: e.holidayCompBalance,
  }));

  const version = await versaoDaEscala(prisma, monthStart, nextMonthStart);
  response.json({ year, month, daysInMonth, days, version, employees: employeesComSaldo, entries, vacationDays, dateEvents, borderDays, sundayHistory, regraDomingo });
});

// ─── POST /schedule/bulk ─────────────────────────────────────────────────────────
// Substitui a escala do mês (delete + insert em transação) apenas para os
// funcionários ativos. Payload: { year, month, entries: [{employeeId, day, type}] }.
scheduleRouter.post("/bulk", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });

  const b = request.body as { year?: unknown; month?: unknown; entries?: unknown; dateEvents?: unknown; version?: unknown };
  const versaoDaTela = typeof b.version === "string" ? b.version : undefined;
  const { year, month } = parseYearMonth(b);
  const daysInMonth = new Date(year, month, 0).getDate();
  // O ponto do mês já fechado foi apurado e pago com base nesta escala: mudar a escala agora faria as duas divergirem.
  const pontoFechado = await prisma.pontoFechamento.findFirst({ where: { year, month, status: "FECHADO" }, select: { id: true } });
  if (pontoFechado) {
    return response.status(409).json({ message: `O ponto de ${String(month).padStart(2, "0")}/${year} já está fechado (RH → Ponto). Reabra o ponto do mês para mudar a escala.` });
  }
  const rawEntries = Array.isArray(b.entries) ? b.entries : [];
  const rawEvents = Array.isArray(b.dateEvents) ? b.dateEvents : [];

  const seenDays = new Set<number>();
  const dateEvents = rawEvents
    .map((raw) => raw as { day?: unknown; size?: unknown })
    .map((e) => ({ day: parseInt(String(e.day), 10), size: String(e.size) as EventSize }))
    .filter((e) => {
      if (!(e.day >= 1 && e.day <= daysInMonth)) return false;
      if (!(EVENT_SIZES as readonly string[]).includes(e.size)) return false;
      if (seenDays.has(e.day)) return false;
      seenDays.add(e.day);
      return true;
    });

  const monthStart = new Date(Date.UTC(year, month - 1, 1));
  const nextMonthStart = new Date(Date.UTC(year, month, 1));

  // Quem este salvamento pode reescrever: exatamente quem a tela mostra neste mês
  // (inclusive a seção "só ocorrências"). Quem não aparece não manda marcação, e
  // incluí-lo aqui apagaria as marcações dele em silêncio.
  const editaveis = await prisma.employee.findMany({
    where: empregadosDaEscala(monthStart),
    select: { id: true, terminationDate: true, includeInSchedule: true, firstName: true, lastName: true, displayName: true },
  });
  const activeIds = new Set(editaveis.map((e) => e.id));
  const desligamentoPorId = new Map(editaveis.map((e) => [e.id, e.terminationDate]));
  const foraDaEscala = new Map(editaveis.filter((e) => !e.includeInSchedule).map((e) => [e.id, e]));

  const seen = new Set<string>();
  const doMes = rawEntries
    .map((raw) => raw as { employeeId?: unknown; day?: unknown; type?: unknown })
    .filter((e) => typeof e.employeeId === "string" && activeIds.has(e.employeeId));
  // Tipo desconhecido virava FOLGA em silêncio: uma marca de férias ou atestado mal
  // enviada saía gravada como folga, e o VT e a gorjeta mudavam sem ninguém ver. Recusa.
  const tipoInvalido = doMes.find((e) => !(SCHEDULE_TYPES as readonly string[]).includes(String(e.type)));
  if (tipoInvalido) {
    return response.status(400).json({ message: `Tipo de dia inválido na escala (dia ${String(tipoInvalido.day)}): "${String(tipoInvalido.type).slice(0, 30)}". Nada foi salvo.` });
  }
  const entries = doMes
    .map((e) => ({
      employeeId: String(e.employeeId),
      day: parseInt(String(e.day), 10),
      type: String(e.type) as ScheduleType,
    }))
    .filter((e) => {
      if (!(e.day >= 1 && e.day <= daysInMonth)) return false;
      if (depoisDoDesligamento(desligamentoPorId.get(e.employeeId) ?? null, new Date(Date.UTC(year, month - 1, e.day)))) return false;
      const k = `${e.employeeId}|${e.day}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

  // Recusa inteira em vez de descartar: sumir com a marcação em silêncio faria quem
  // marcou achar que salvou.
  const invalida = entries.find((e) => foraDaEscala.has(e.employeeId) && !TIPOS_SO_OCORRENCIA.includes(e.type));
  if (invalida) {
    const emp = foraDaEscala.get(invalida.employeeId)!;
    const nome = emp.displayName?.trim() || `${emp.firstName} ${emp.lastName}`.trim();
    return response.status(400).json({
      message: `${nome} está fora da escala (só ocorrências): no dia ${invalida.day} só dá para marcar falta, atestado, férias, afastamento ou folga — turno e evento não.`,
    });
  }

  // Afastamento não remunerado é da Folha (intervalo, motivo, trava de período, auditoria): a
  // escala não cria, não troca nem apaga esses dias. Eles ficam intocados no salvamento (com o
  // motivo), e a marca AF que vem da tela só é aceita onde já é afastamento.
  const diasDeAfastamento = new Set((await prisma.employeeScheduleDay.findMany({
    where: { employeeId: { in: [...activeIds] }, type: "AFASTAMENTO", date: { gte: monthStart, lt: nextMonthStart } },
    select: { employeeId: true, date: true },
  })).map((r) => `${r.employeeId}|${r.date.getUTCDate()}`));
  const afastamentoNovo = entries.find((e) => e.type === "AFASTAMENTO" && !diasDeAfastamento.has(`${e.employeeId}|${e.day}`));
  if (afastamentoNovo) {
    return response.status(400).json({
      message: `Dia ${afastamentoNovo.day}: afastamento não remunerado não se marca pela escala — lance o intervalo e o motivo em Folha → Lançar afastamento. Nada foi salvo.`,
    });
  }
  const sobreAfastamento = entries.find((e) => e.type !== "AFASTAMENTO" && diasDeAfastamento.has(`${e.employeeId}|${e.day}`));
  if (sobreAfastamento) {
    return response.status(400).json({
      message: `Dia ${sobreAfastamento.day} é afastamento não remunerado: para mudar, edite ou exclua o afastamento em Folha → Lançar afastamento. Nada foi salvo.`,
    });
  }
  const gravaveis = entries.filter((e) => e.type !== "AFASTAMENTO");

  try {
    await prisma.$transaction(async (tx) => {
      // Mesma trava do Ponto: o fechamento do mês não acontece no meio deste salvamento.
      await travarMeses(tx, [chaveTravaMes(year, month)]);
      await exigirPontoAberto(tx, monthStart, monthStart);
      if (versaoDaTela !== undefined && (await versaoDaEscala(tx, monthStart, nextMonthStart)) !== versaoDaTela) throw new EscalaMudouError();

      // As anotações (por exemplo o tipo que o Ponto guardou para desfazer uma folga do banco) acompanham a marca que continua igual.
      const anteriores = await tx.employeeScheduleDay.findMany({
        where: { date: { gte: monthStart, lt: nextMonthStart }, employeeId: { in: [...activeIds] }, type: { not: "AFASTAMENTO" } },
        select: { employeeId: true, date: true, type: true, notes: true },
      });
      const notasAnteriores = new Map(anteriores.map((a) => [`${a.employeeId}|${a.date.getUTCDate()}|${a.type}`, a.notes]));

      await tx.employeeScheduleDay.deleteMany({
        where: { date: { gte: monthStart, lt: nextMonthStart }, employeeId: { in: [...activeIds] }, type: { not: "AFASTAMENTO" } },
      });
      if (gravaveis.length > 0) {
        await tx.employeeScheduleDay.createMany({
          data: gravaveis.map((e) => ({
            id: crypto.randomUUID(),
            employeeId: e.employeeId,
            date: new Date(Date.UTC(year, month - 1, e.day)),
            type: e.type,
            notes: notasAnteriores.get(`${e.employeeId}|${e.day}|${e.type}`) ?? null,
            createdById: user.id,
          })),
          skipDuplicates: true,
        });
      }
      // Eventos por data do mês: replace completo (delete + insert).
      await tx.scheduleDayEvent.deleteMany({
        where: { date: { gte: monthStart, lt: nextMonthStart } },
      });
      if (dateEvents.length > 0) {
        await tx.scheduleDayEvent.createMany({
          data: dateEvents.map((e) => ({
            id: crypto.randomUUID(),
            date: new Date(Date.UTC(year, month - 1, e.day)),
            size: e.size,
          })),
          skipDuplicates: true,
        });
      }
    });
  } catch (err) {
    if (err instanceof PontoFechadoError) return response.status(409).json({ message: err.message });
    if (err instanceof EscalaMudouError) {
      return response.status(409).json({
        message: "A escala deste mês mudou desde que você a abriu (outra pessoa, ou o Ponto lançou faltas ou folgas do banco). Recarregue a tela para ver as mudanças antes de salvar.",
        codigo: "ESCALA_MUDOU",
      });
    }
    throw err;
  }

  await auditLog({
    userId: user.id,
    action: "SAVE_SCHEDULE",
    entity: "EmployeeScheduleDay",
    newValue: { year, month, count: entries.length, events: dateEvents.length },
    ipAddress: requestIp(request),
    userAgent: String(request.headers["user-agent"] ?? ""),
  });

  // A tela usa esta versão no próximo salvamento: o que acabou de ser gravado não pode contar como "mudança de outra pessoa".
  const version = await versaoDaEscala(prisma, monthStart, nextMonthStart);
  response.json({ ok: true, year, month, count: entries.length, events: dateEvents.length, version });
});
