// Vínculos do funcionário (número de registro interno). Montado sob /payroll/vinculos:
// mesma permissão de lançar folha e rescisão (módulo payroll).
//   GET    /:employeeId               lista (cria o vínculo atual de quem ainda não tem)
//   POST   /:employeeId               registra um vínculo anterior
//   DELETE /item/:id                  exclui um vínculo anterior sem rescisão
//   POST   /item/:id/rescisao         lança a rescisão de um vínculo anterior
//   POST   /item/:id/devolver-rescisao desfaz a mudança de uma rescisão para o vínculo
// Mover título e lançar um segundo acerto na mesma competência pedem confirmação (409 CONFIRMAR).
import crypto from "node:crypto";
import { Router, type Response } from "express";
import { prisma } from "../../config/database.js";
import { assertPeriodWritableForDate } from "../cmv-real/cmv-real.service.js";
import { auditLog, getSessionUser, requestIp } from "../security/security-utils.js";
import { safeErrorMessage } from "../../shared/http-error.js";
import { hojeEmSaoPaulo } from "./extras-comum.js";
import { rotuloLivre } from "./folha-duplicidade.js";
import { computeStatus, RESCISAO_CATEGORY } from "./payroll.service.js";
import { ehChaveUnicaDuplicada, rotulosDeRescisaoNoMes, travarRescisao, MSG_ROTULO_OCUPADO, RecusaRescisao } from "./rescisao-trava.js";
import { competenciasDoVinculo, lancadaPeloVinculo, montarListaVinculos, validarRescisaoVinculo, validarVinculoAnterior } from "./vinculos.js";

export const vinculosRouter = Router();

const CADASTRO = {
  id: true, companyId: true, admissionDate: true, admissaoCarteira: true, terminationDate: true, terminationReason: true,
} as const;
const RESCISAO_VIVA = { type: "RESCISAO" as const, deletedAt: null, status: { not: "CANCELED" as const } };
const MSG_JA_LANCADA = "Este vínculo já tem rescisão lançada.";

// Não é recusa: a tela mostra a mensagem e reenvia com a confirmação.
class PedeConfirmacao extends Error {}

function responderErro(response: Response, err: unknown) {
  if (err instanceof PedeConfirmacao) return response.status(409).json({ code: "CONFIRMAR", message: err.message });
  if (err instanceof RecusaRescisao) return response.status(err.status).json({ message: err.message });
  if (ehChaveUnicaDuplicada(err)) return response.status(409).json({ message: MSG_ROTULO_OCUPADO });
  throw err;
}

const emReais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const buscarPessoa = (id: string) => prisma.employee.findFirst({ where: { id, deletedAt: null }, select: CADASTRO });
const buscarVinculo = (id: string) => prisma.employeeVinculo.findFirst({ where: { id, deletedAt: null } });

// Quem entrou depois da migração ganha o número na primeira consulta.
async function garantirVinculoAtual(employeeId: string, userId: string) {
  const existe = await prisma.employeeVinculo.findFirst({ where: { employeeId, atual: true, deletedAt: null }, select: { id: true } });
  if (existe) return;
  try {
    await prisma.employeeVinculo.create({ data: { employeeId, atual: true, createdById: userId } });
  } catch (err) {
    // Outra tela criou ao mesmo tempo (índice único do atual).
    if (!ehChaveUnicaDuplicada(err)) throw err;
  }
}

vinculosRouter.get("/:employeeId", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const emp = await buscarPessoa(request.params.employeeId);
  if (!emp) return response.status(404).json({ message: "Funcionário não encontrado." });
  await garantirVinculoAtual(emp.id, user.id);

  const [linhas, itens, empresas] = await Promise.all([
    prisma.employeeVinculo.findMany({ where: { employeeId: emp.id, deletedAt: null } }),
    prisma.payrollItem.findMany({
      where: { ...RESCISAO_VIVA, employeeId: emp.id }, orderBy: { dueDate: "asc" },
      select: { id: true, vinculoId: true, amount: true, dueDate: true, paymentDate: true, details: true },
    }),
    prisma.company.findMany({ select: { id: true, tradeName: true } }),
  ]);
  response.json({ vinculos: montarListaVinculos(emp, linhas, new Map(empresas.map((c) => [c.id, c.tradeName])), itens), empresas });
});

vinculosRouter.post("/:employeeId", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const emp = await buscarPessoa(request.params.employeeId);
  if (!emp) return response.status(404).json({ message: "Funcionário não encontrado." });
  // Primeiro o atual, para ele não ficar com número depois do que está sendo registrado.
  await garantirVinculoAtual(emp.id, user.id);

  const corpo = (request.body ?? {}) as Record<string, unknown>;
  let feito;
  try {
    // Tudo sob a trava: dois registros ao mesmo tempo não passam pela validação juntos.
    feito = await prisma.$transaction(async (tx) => {
      await travarRescisao(tx, emp.id);
      const anteriores = await tx.employeeVinculo.findMany({ where: { employeeId: emp.id, atual: false, deletedAt: null } });
      const lido = validarVinculoAnterior(corpo, { hojeIso: hojeEmSaoPaulo(), admissaoCarteiraAtual: emp.admissaoCarteira, anteriores });
      if (!lido.ok) throw new RecusaRescisao(400, lido.erro);
      const empresa = await tx.company.findUnique({ where: { id: lido.dados.companyId }, select: { id: true } });
      if (!empresa) throw new RecusaRescisao(400, "Empresa não encontrada.");

      // Rescisão já lançada daquele período (antes de a pessoa voltar) passa para este vínculo:
      // sem isso ela travaria o próximo desligamento e poderia ser lançada de novo aqui. As
      // excluídas vão junto, para uma restauração não as devolver ao cadastro atual.
      const noPeriodo = competenciasDoVinculo(lido.dados.admissao, lido.dados.saida, emp.terminationDate);
      const soltas = await tx.payrollItem.findMany({
        where: { type: "RESCISAO", status: { not: "CANCELED" }, employeeId: emp.id, vinculoId: null },
        select: { id: true, competenceYear: true, competenceMonth: true, amount: true, deletedAt: true },
      });
      const doPeriodo = soltas.filter((i) => noPeriodo(i.competenceYear, i.competenceMonth));
      const vivas = doPeriodo.filter((i) => !i.deletedAt);
      if (vivas.length > 0 && corpo.confirmaMoverRescisao !== true) {
        const total = vivas.reduce((a, i) => a + Number(i.amount), 0);
        throw new PedeConfirmacao(
          `Já há rescisão lançada neste período (${emReais(total)}). Ela passa para este vínculo e sai de RH → Rescisões. Dá para devolver depois. Confira as datas e confirme.`,
        );
      }
      const criado = await tx.employeeVinculo.create({ data: { ...lido.dados, employeeId: emp.id, atual: false, createdById: user.id } });
      const adotadas = doPeriodo.map((i) => i.id);
      if (adotadas.length > 0) await tx.payrollItem.updateMany({ where: { id: { in: adotadas } }, data: { vinculoId: criado.id } });
      return { criado, adotadas, algumaViva: vivas.length > 0 };
    });
  } catch (err) {
    return responderErro(response, err);
  }
  const { criado, adotadas, algumaViva } = feito;
  await auditLog({
    userId: user.id, action: "CREATE_EMPLOYEE_VINCULO", entity: "EmployeeVinculo", entityId: criado.id,
    newValue: { ...criado, rescisoesAdotadas: adotadas }, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""),
  });
  response.status(201).json({ id: criado.id, numero: criado.numero, rescisaoAdotada: algumaViva });
});

vinculosRouter.delete("/item/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const vinculo = await buscarVinculo(request.params.id);
  if (!vinculo) return response.status(404).json({ message: "Vínculo não encontrado." });
  if (vinculo.atual) return response.status(400).json({ message: "O vínculo atual vem do cadastro e não pode ser excluído." });
  // Mesma trava do lançamento: não dá para excluir enquanto a rescisão dele é gravada.
  try {
    await prisma.$transaction(async (tx) => {
      await travarRescisao(tx, vinculo.employeeId);
      const rescisao = await tx.payrollItem.findFirst({ where: { ...RESCISAO_VIVA, vinculoId: vinculo.id }, select: { id: true } });
      if (rescisao) throw new RecusaRescisao(409, "Exclua antes a rescisão deste vínculo (Contas a Pagar).");
      const antigas = await tx.payrollItem.findMany({ where: { type: "RESCISAO", vinculoId: vinculo.id }, select: { id: true, details: true } });
      const movidas = antigas.filter((i) => !lancadaPeloVinculo(i.details)).map((i) => i.id);
      if (movidas.length > 0) await tx.payrollItem.updateMany({ where: { id: { in: movidas } }, data: { vinculoId: null } });
      await tx.employeeVinculo.update({ where: { id: vinculo.id }, data: { deletedAt: new Date(), deletedById: user.id } });
    });
  } catch (err) {
    if (err instanceof RecusaRescisao) return response.status(err.status).json({ message: err.message });
    throw err;
  }
  await auditLog({
    userId: user.id, action: "DELETE_EMPLOYEE_VINCULO", entity: "EmployeeVinculo", entityId: vinculo.id,
    previousValue: vinculo, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""),
  });
  response.json({ ok: true });
});

vinculosRouter.post("/item/:id/rescisao", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const vinculo = await buscarVinculo(request.params.id);
  if (!vinculo) return response.status(404).json({ message: "Vínculo não encontrado." });
  if (vinculo.atual || !vinculo.saida) {
    return response.status(400).json({ message: "A rescisão do vínculo atual é lançada em RH → Rescisões." });
  }
  if (!(await buscarPessoa(vinculo.employeeId))) return response.status(404).json({ message: "Funcionário não encontrado." });
  const corpo = (request.body ?? {}) as Record<string, unknown>;
  const lido = validarRescisaoVinculo(corpo);
  if (!lido.ok) return response.status(400).json({ message: lido.erro });
  const { bruto, desconto, rotuloDesconto, liquido, gorjeta, vencimento, notas } = lido.dados;

  // O DRE posiciona pela competência: o mês da saída precisa estar aberto.
  try {
    await assertPeriodWritableForDate(vinculo.saida, "Lancamento de rescisao de vinculo anterior");
  } catch (error) {
    return response.status(400).json({ message: safeErrorMessage(error, "Período fechado.") });
  }
  const competenceYear = vinculo.saida.getUTCFullYear();
  const competenceMonth = vinculo.saida.getUTCMonth() + 1;
  const dre = await prisma.dRECategory.findFirst({ where: { name: RESCISAO_CATEGORY } });
  const id = crypto.randomUUID();
  try {
    await prisma.$transaction(async (tx) => {
      await travarRescisao(tx, vinculo.employeeId);
      const ainda = await tx.employeeVinculo.findFirst({ where: { id: vinculo.id, deletedAt: null }, select: { id: true } });
      if (!ainda) throw new RecusaRescisao(409, "O vínculo foi excluído enquanto você lançava.");
      const viva = await tx.payrollItem.findFirst({ where: { ...RESCISAO_VIVA, vinculoId: vinculo.id }, select: { id: true } });
      if (viva) throw new RecusaRescisao(400, MSG_JA_LANCADA);
      const doCadastro = await tx.payrollItem.findFirst({
        where: { ...RESCISAO_VIVA, employeeId: vinculo.employeeId, vinculoId: null, competenceYear, competenceMonth }, select: { id: true },
      });
      if (doCadastro && corpo.confirmaOutraRescisao !== true) {
        throw new PedeConfirmacao("Já existe rescisão desta pessoa em RH → Rescisões nesta mesma competência. Se for o mesmo acerto, não lance de novo. Lançar outra mesmo assim?");
      }
      const ocupados = await rotulosDeRescisaoNoMes(tx, vinculo.employeeId, competenceYear, competenceMonth);
      await tx.payrollItem.create({
        data: {
          id, employeeId: vinculo.employeeId, vinculoId: vinculo.id, type: "RESCISAO", competenceYear, competenceMonth,
          periodLabel: rotuloLivre(`Rescisão (registro ${vinculo.numero})`, ocupados),
          dueDate: vencimento, amount: liquido, status: computeStatus(vencimento, null),
          dreCategoryId: dre?.id ?? null, source: "MANUAL", notes: notas, createdById: user.id,
          details: { grupoRescisao: id, grossAmount: bruto, vtDiscount: 0, otherDiscount: desconto, otherDiscountLabel: rotuloDesconto, vinculoNumero: vinculo.numero, ...(gorjeta > 0 ? { gorjeta } : {}) },
        },
      });
    });
  } catch (err) {
    return responderErro(response, err);
  }
  await auditLog({
    userId: user.id, action: "RELEASE_TERMINATION", entity: "PayrollItem", entityId: id,
    newValue: { employeeId: vinculo.employeeId, vinculoId: vinculo.id, gross: bruto, otherDiscount: desconto, net: liquido, gorjeta, dueDate: vencimento.toISOString().slice(0, 10), notes: notas },
    ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""),
  });
  response.status(201).json({ id, amount: liquido });
});

vinculosRouter.post("/item/:id/devolver-rescisao", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const vinculo = await buscarVinculo(request.params.id);
  if (!vinculo || vinculo.atual) return response.status(404).json({ message: "Vínculo anterior não encontrado." });

  let devolvidas: string[];
  try {
    devolvidas = await prisma.$transaction(async (tx) => {
      await travarRescisao(tx, vinculo.employeeId);
      const itens = await tx.payrollItem.findMany({ where: { type: "RESCISAO", vinculoId: vinculo.id }, select: { id: true, details: true } });
      const movidas = itens.filter((i) => !lancadaPeloVinculo(i.details)).map((i) => i.id);
      if (movidas.length === 0) throw new RecusaRescisao(400, "Este vínculo não tem rescisão movida para devolver.");
      const doCadastro = await tx.payrollItem.findFirst({ where: { ...RESCISAO_VIVA, employeeId: vinculo.employeeId, vinculoId: null }, select: { id: true } });
      if (doCadastro) throw new RecusaRescisao(409, "O cadastro atual já tem outra rescisão lançada: não dá para devolver esta.");
      await tx.payrollItem.updateMany({ where: { id: { in: movidas } }, data: { vinculoId: null } });
      return movidas;
    });
  } catch (err) {
    return responderErro(response, err);
  }
  await auditLog({
    userId: user.id, action: "RETURN_TERMINATION_FROM_VINCULO", entity: "EmployeeVinculo", entityId: vinculo.id,
    newValue: { rescisoesDevolvidas: devolvidas }, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""),
  });
  response.json({ ok: true });
});
