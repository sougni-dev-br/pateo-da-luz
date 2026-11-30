// Cobranças erradas dos funcionários (cobrou a menos, esqueceu item). Lançar, corrigir e
// cancelar deixam autor, data e motivo; o desconto em parcelas é feito pela apuração.
// Montado dentro de tipCommissionRouter (/payroll/tip).
import crypto from "node:crypto";
import { Router } from "express";
import { prisma } from "../../config/database.js";
import { auditLog, getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { round2 } from "./vt-calc.js";
import { saldoDaCobranca } from "./tip-cobranca.js";
import { nomeCompleto } from "./nomes.js";

export const tipCobrancasRouter = Router();

const VALOR_MAXIMO = 100_000;
const STATUS = ["ABERTA", "QUITADA", "CANCELADA"] as const;

function dataValida(v: unknown): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v ?? "").slice(0, 10));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3]) ? null : d;
}

export function lerCobranca(b: Record<string, unknown>) {
  const ocorrenciaEm = dataValida(b.ocorrenciaEm);
  const valorTotal = Number(b.valorTotal);
  const descricao = String(b.descricao ?? "").trim().slice(0, 200);
  const referencia = b.referencia == null ? null : String(b.referencia).trim().slice(0, 60) || null;
  if (!ocorrenciaEm) return { erro: "Data da ocorrência inválida." };
  if (ocorrenciaEm.getTime() > Date.now() + 86_400_000) return { erro: "A data da ocorrência não pode estar no futuro." };
  if (descricao.length < 3) return { erro: "Descreva o que foi cobrado errado (item, quantidade)." };
  if (!Number.isFinite(valorTotal) || valorTotal <= 0 || valorTotal > VALOR_MAXIMO) return { erro: "Valor da cobrança inválido." };
  return { dados: { ocorrenciaEm, descricao, referencia, valorTotal: Math.round(valorTotal * 100) / 100 } };
}

const incluirParcelas = {
  employee: { select: { displayName: true, firstName: true, lastName: true } },
  parcelas: {
    where: { canceledAt: null },
    select: { amount: true, participant: { select: { period: { select: { code: true, competenceYear: true, competenceMonth: true, status: true } } } } },
  },
} as const;

type CobrancaComParcelas = Awaited<ReturnType<typeof buscar>>;
const buscar = (id: string) => prisma.tipCobrancaErrada.findUnique({ where: { id }, include: incluirParcelas });

function paraTela(c: NonNullable<CobrancaComParcelas>) {
  const jaDescontado = round2(c.parcelas.reduce((a, p) => a + Number(p.amount), 0));
  const perdoado = Number(c.perdoadoValor);
  return {
    id: c.id, employeeId: c.employeeId, nome: nomeCompleto(c.employee),
    ocorrenciaEm: c.ocorrenciaEm.toISOString().slice(0, 10), referencia: c.referencia, descricao: c.descricao,
    valorTotal: Number(c.valorTotal), jaDescontado, perdoado,
    saldo: c.status === "ABERTA" ? saldoDaCobranca({ valorTotal: Number(c.valorTotal), jaDescontado, perdoado }) : 0,
    status: c.status,
    parcelas: c.parcelas.map((p) => ({
      valor: Number(p.amount), periodo: p.participant.period.code,
      competencia: `${String(p.participant.period.competenceMonth).padStart(2, "0")}/${p.participant.period.competenceYear}`,
    })),
    lancadoEm: c.createdAt.toISOString(), lancadoPor: c.createdByName,
    canceladoEm: c.canceledAt?.toISOString() ?? null, canceladoPor: c.canceledByName, motivoCancelamento: c.cancelReason,
  };
}

tipCobrancasRouter.get("/cobrancas", async (request, response) => {
  const status = String(request.query.status ?? "");
  const lista = await prisma.tipCobrancaErrada.findMany({
    where: STATUS.includes(status as (typeof STATUS)[number]) ? { status } : {},
    include: incluirParcelas,
    orderBy: [{ ocorrenciaEm: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
  response.json({ cobrancas: lista.map(paraTela) });
});

tipCobrancasRouter.post("/cobrancas", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const b = request.body as Record<string, unknown>;
  const lido = lerCobranca(b);
  if ("erro" in lido) return response.status(422).json({ message: lido.erro });
  const employeeId = String(b.employeeId ?? "");
  const funcionario = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true } });
  if (!funcionario) return response.status(422).json({ message: "Escolha o funcionário." });
  const criada = await prisma.tipCobrancaErrada.create({
    data: { id: crypto.randomUUID(), employeeId, ...lido.dados, createdById: user.id, createdByName: user.name },
  });
  await auditLog({
    userId: user.id, action: "CREATE_TIP_COBRANCA", entity: "TipCobrancaErrada", entityId: criada.id,
    newValue: { employeeId, ...lido.dados }, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""),
  });
  response.status(201).json({ id: criada.id });
});

// Corrigir: só aberta, e o valor não fica abaixo do que já foi descontado em períodos fechados.
tipCobrancasRouter.put("/cobrancas/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const lido = lerCobranca(request.body as Record<string, unknown>);
  if ("erro" in lido) return response.status(422).json({ message: lido.erro });
  const antes = await buscar(request.params.id);
  if (!antes) return response.status(404).json({ message: "Cobrança não encontrada." });
  if (antes.status !== "ABERTA") return response.status(409).json({ message: "Só a cobrança em aberto pode ser corrigida." });
  const tela = paraTela(antes);
  if (lido.dados.valorTotal < tela.jaDescontado) {
    return response.status(422).json({ message: `Já foram descontados R$ ${tela.jaDescontado.toFixed(2).replace(".", ",")} desta cobrança: o valor não pode ficar abaixo disso.` });
  }
  await prisma.tipCobrancaErrada.update({ where: { id: antes.id }, data: { ...lido.dados, updatedById: user.id, updatedAt: new Date() } });
  await auditLog({
    userId: user.id, action: "UPDATE_TIP_COBRANCA", entity: "TipCobrancaErrada", entityId: antes.id,
    previousValue: { ocorrenciaEm: antes.ocorrenciaEm, descricao: antes.descricao, referencia: antes.referencia, valorTotal: Number(antes.valorTotal) },
    newValue: lido.dados, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""),
  });
  response.json({ ok: true });
});

// Cancelar (com motivo): para de descontar. O que já foi descontado em período fechado fica;
// para devolver, lance um crédito na gorjeta.
tipCobrancasRouter.post("/cobrancas/:id/cancelar", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  if (!(await userHasPermission(user as SessionUser, "payroll-tips", "delete"))) {
    return response.status(403).json({ message: "Cancelar cobrança exige a permissão de excluir na gorjeta." });
  }
  const motivo = String((request.body as { motivo?: unknown } | undefined)?.motivo ?? "").trim().slice(0, 300);
  if (motivo.length < 5) return response.status(422).json({ message: "Escreva o motivo do cancelamento (pelo menos 5 letras)." });
  const antes = await buscar(request.params.id);
  if (!antes) return response.status(404).json({ message: "Cobrança não encontrada." });
  if (antes.status !== "ABERTA") return response.status(409).json({ message: "Só a cobrança em aberto pode ser cancelada." });
  await prisma.tipCobrancaErrada.update({
    where: { id: antes.id },
    data: { status: "CANCELADA", canceledAt: new Date(), canceledById: user.id, canceledByName: user.name, cancelReason: motivo },
  });
  const tela = paraTela(antes);
  await auditLog({
    userId: user.id, action: "CANCEL_TIP_COBRANCA", entity: "TipCobrancaErrada", entityId: antes.id,
    previousValue: { employeeId: antes.employeeId, valorTotal: tela.valorTotal, jaDescontado: tela.jaDescontado, saldo: tela.saldo },
    newValue: { motivo }, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? ""),
  });
  response.json({ ok: true, jaDescontado: tela.jaDescontado });
});
