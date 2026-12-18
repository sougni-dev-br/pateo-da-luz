// GET /schedule/historico/:employeeId?from=AAAA-MM-DD&to=AAAA-MM-DD[&formato=csv]
//
// Consulta de leitura da escala de QUALQUER funcionário (ativo, desligado ou até excluído), dia a dia, com a
// situação e a origem de cada dia. Não escreve nada. As observações da escala não saem daqui: podem conter
// motivo médico, e a prova pede só o tipo e o dia do atestado.
import { Router } from "express";
import { prisma } from "../../config/database.js";
import { getSessionUser } from "../security/security-utils.js";
import { holidaysForYear } from "./holidays.js";
import { fimDoGozo } from "./schedule-ferias.js";
import { escalaHistoricaCsv, montarEscalaHistorica, type IntervaloFerias } from "./escala-historica.js";

export const escalaHistoricaRouter = Router();

const MAX_DIAS = 800;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dia = (s: string) => new Date(`${s}T00:00:00.000Z`);
const dataValida = (s: unknown): s is string => typeof s === "string" && ISO.test(s) && iso(dia(s)) === s;
const nomeDe = (e: { firstName: string; lastName: string; displayName: string | null }) => e.displayName?.trim() || `${e.firstName} ${e.lastName}`.trim();

function feriadosDoPeriodo(from: string, to: string): Map<string, string> {
  const out = new Map<string, string>();
  for (let ano = Number(from.slice(0, 4)); ano <= Number(to.slice(0, 4)); ano++) {
    for (const [mmdd, nome] of holidaysForYear(ano)) out.set(`${ano}-${mmdd}`, nome);
  }
  return out;
}

escalaHistoricaRouter.get("/:employeeId", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });

  const { from, to, formato } = request.query as { from?: unknown; to?: unknown; formato?: unknown };
  if (!dataValida(from) || !dataValida(to)) return response.status(400).json({ message: "Informe o período em from e to (AAAA-MM-DD)." });
  if (from > to) return response.status(400).json({ message: "A data inicial não pode ser depois da final." });
  if ((dia(to).getTime() - dia(from).getTime()) / 86_400_000 + 1 > MAX_DIAS) {
    return response.status(400).json({ message: `Período grande demais: no máximo ${MAX_DIAS} dias por consulta.` });
  }

  const emp = await prisma.employee.findUnique({
    where: { id: request.params.employeeId },
    select: { id: true, firstName: true, lastName: true, displayName: true, sector: true, admissionDate: true, terminationDate: true, isActive: true },
  });
  if (!emp) return response.status(404).json({ message: "Funcionário não encontrado." });

  const faixa = { gte: dia(from), lte: dia(to) };
  const [marcas, ponto, feriasFolha, feriasProg] = await Promise.all([
    prisma.employeeScheduleDay.findMany({ where: { employeeId: emp.id, date: faixa }, select: { date: true, type: true } }),
    prisma.pontoDia.findMany({ where: { employeeId: emp.id, date: faixa }, select: { date: true, origem: true, marcacoes: true, abonoMin: true } }),
    prisma.payrollItem.findMany({
      where: { employeeId: emp.id, type: "FERIAS", deletedAt: null, periodStart: { lte: dia(to) }, periodEnd: { gte: dia(from) } },
      select: { periodStart: true, periodEnd: true },
    }),
    prisma.feriasProgramacao.findMany({
      where: { employeeId: emp.id, status: { in: ["PROGRAMADA", "GOZADA"] }, gozoInicio: { gte: new Date(dia(from).getTime() - 29 * 86_400_000), lte: dia(to) } },
      select: { gozoInicio: true, dias: true },
    }),
  ]);

  const ferias: IntervaloFerias[] = [
    ...feriasFolha.flatMap((f) => (f.periodStart && f.periodEnd ? [{ inicio: iso(f.periodStart), fim: iso(f.periodEnd), origem: "FOLHA" as const }] : [])),
    ...feriasProg.flatMap((g) => (g.gozoInicio ? [{ inicio: iso(g.gozoInicio), fim: iso(fimDoGozo(g.gozoInicio, g.dias)), origem: "PROGRAMACAO" as const }] : [])),
  ];

  const { dias, resumo } = montarEscalaHistorica({
    from, to,
    admissao: emp.admissionDate ? iso(emp.admissionDate) : null,
    desligamento: emp.terminationDate ? iso(emp.terminationDate) : null,
    marcas: marcas.map((m) => ({ date: iso(m.date), type: m.type })),
    ponto: ponto.map((p) => ({ date: iso(p.date), origem: p.origem, marcacoes: p.marcacoes, abonoMin: p.abonoMin })),
    ferias,
    feriados: feriadosDoPeriodo(from, to),
  });

  const nome = nomeDe(emp);
  if (formato === "csv") {
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", `attachment; filename="escala-historica-${from}-a-${to}.csv"`);
    return response.send(escalaHistoricaCsv(nome, dias));
  }
  return response.json({
    funcionario: {
      id: emp.id, nome, setor: emp.sector ?? null, ativo: emp.isActive,
      admissao: emp.admissionDate ? iso(emp.admissionDate) : null,
      desligamento: emp.terminationDate ? iso(emp.terminationDate) : null,
    },
    from, to, dias, resumo,
  });
});
