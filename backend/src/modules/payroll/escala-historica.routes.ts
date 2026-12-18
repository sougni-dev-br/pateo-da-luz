// GET /schedule/historico/:employeeId?from=AAAA-MM-DD&to=AAAA-MM-DD[&formato=csv]
//
// Consulta de leitura da escala de QUALQUER funcionário (ativo, desligado ou até excluído), dia a dia, com a
// situação e a origem de cada dia. Não escreve nada. As observações da escala não saem daqui: podem conter
// motivo médico, e a prova pede só o tipo e o dia do atestado.
import { Router } from "express";
import { prisma } from "../../config/database.js";
import { getSessionUser } from "../security/security-utils.js";
import { escalaHistoricaCsv } from "./escala-historica.js";
import { carregarEscalaHistorica, diaDate as dia, isoDia as iso } from "./escala-historica.service.js";

export const escalaHistoricaRouter = Router();

const MAX_DIAS = 800;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const dataValida = (s: unknown): s is string => typeof s === "string" && ISO.test(s) && iso(dia(s)) === s;
const nomeDe = (e: { firstName: string; lastName: string; displayName: string | null }) => e.displayName?.trim() || `${e.firstName} ${e.lastName}`.trim();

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

  const { dias, resumo } = await carregarEscalaHistorica(prisma, emp, from, to);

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
