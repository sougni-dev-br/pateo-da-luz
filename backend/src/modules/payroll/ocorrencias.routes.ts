import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../config/database.js";
import { auditLog, getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { hojeEmSaoPaulo } from "./extras-comum.js";
import { apelidoDe, nomeCompleto } from "./nomes.js";
import crypto from "node:crypto";
import { cancelarSchema, cobrancaSchema, descricaoDaParte, erroDaDivisao, ocorrenciaSchema, pontosDaOcorrencia, resumirPorPessoa, tipoSchema } from "./ocorrencias.js";
import { cicloFechadoDaData } from "./ocorrencias.service.js";
import { tipPeriodBounds } from "./tip-commission.service.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { cobrancaParaTela, incluirParcelas } from "./tip-cobrancas.routes.js";

// ─── Ocorrências de funcionários (Pessoas → Ocorrências) ────────────────────────
// Montado em /payroll/ocorrencias; o controle de acesso resolve pelo módulo "employee-occurrences".
// Cada ocorrência desconta pontos do rateio da gorjeta do ciclo 26→25 que contém a data.
// Nada se apaga: corrigir e cancelar deixam autor, data e motivo. Ciclo fechado não aceita mudança.

export const ocorrenciasRouter = Router();

const auditoria = (request: Request) => ({ ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") || null });
const invalido = (erro: z.ZodError) => ({ message: erro.issues[0]?.message ?? "Dados inválidos." });
const paraData = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const isoDia = (d: Date) => d.toISOString().slice(0, 10);
const mm = (n: number) => String(n).padStart(2, "0");

async function barradoPorCicloFechado(datas: Date[], response: Response, acao: string) {
  for (const data of datas) {
    const ciclo = await cicloFechadoDaData(data);
    if (!ciclo) continue;
    response.status(409).json({
      message: `A gorjeta de ${mm(ciclo.competenceMonth)}/${ciclo.competenceYear} está fechada. ${acao} mudaria a gorjeta já fechada — reabra a apuração antes.`,
    });
    return true;
  }
  return false;
}

type LinhaOcorrencia = Awaited<ReturnType<typeof buscarOcorrencias>>[number];

function buscarOcorrencias(start: Date, end: Date) {
  return prisma.ocorrencia.findMany({
    where: { data: { gte: start, lte: end } },
    orderBy: [{ data: "desc" }, { createdAt: "desc" }],
    include: { tipo: { select: { nome: true, pontos: true } } },
  });
}

function ocorrenciaParaTela(o: LinhaOcorrencia) {
  return {
    id: o.id, employeeId: o.employeeId, tipoId: o.tipoId, tipoNome: o.tipo.nome, pontosDoTipo: Number(o.tipo.pontos),
    data: isoDia(o.data), pontos: Number(o.pontos), descricao: o.descricao, motivoPontos: o.motivoPontos,
    lancadoPor: o.createdByName, lancadoEm: o.createdAt.toISOString(),
    alteradoPor: o.updatedByName, alteradoEm: o.updatedById ? o.updatedAt.toISOString() : null,
    canceladoEm: o.canceledAt?.toISOString() ?? null, canceladoPor: o.canceledByName, motivoCancelamento: o.cancelReason,
  };
}

const competenciaSchema = z.object({
  ano: z.coerce.number().int().min(2020).max(2100),
  mes: z.coerce.number().int().min(1).max(12),
});

// ─── GET /payroll/ocorrencias?ano=&mes= — o ciclo da gorjeta, com tipos, pessoas e ocorrências ──
ocorrenciasRouter.get("/", async (request, response) => {
  const comp = competenciaSchema.safeParse(request.query);
  if (!comp.success) return response.status(400).json({ message: "Informe ano e mês válidos." });
  const { ano, mes } = comp.data;
  const periodo = await prisma.tipPeriod.findUnique({
    where: { competenceYear_competenceMonth: { competenceYear: ano, competenceMonth: mes } },
    select: { periodStart: true, periodEnd: true, status: true },
  });
  const bounds = tipPeriodBounds(ano, mes);
  const start = periodo?.periodStart ?? bounds.start;
  const end = periodo?.periodEnd ?? bounds.end;

  // As cobranças em R$ são dinheiro da gorjeta: só aparecem para quem pode ver a gorjeta.
  const sessao = await getSessionUser(request);
  const veGorjeta = sessao ? await userHasPermission(sessao as SessionUser, "payroll-tips", "view") : false;
  const [tipos, ocorrencias, cobrancas] = await Promise.all([
    prisma.ocorrenciaTipo.findMany({ orderBy: [{ ativo: "desc" }, { nome: "asc" }] }),
    buscarOcorrencias(start, end),
    // Ocorrências em R$: as cobranças erradas com data no ciclo (o desconto segue as regras da gorjeta).
    veGorjeta
      ? prisma.tipCobrancaErrada.findMany({
        where: { ocorrenciaEm: { gte: start, lte: end } }, include: incluirParcelas,
        orderBy: [{ ocorrenciaEm: "desc" }, { createdAt: "desc" }], take: 500,
      })
      : Promise.resolve([]),
  ]);
  const comOcorrencia = [...new Set([...ocorrencias.map((o) => o.employeeId), ...cobrancas.map((c) => c.employeeId)])];
  const funcionarios = await prisma.employee.findMany({
    where: { OR: [{ isActive: true }, { terminationDate: { gte: start } }, ...(comOcorrencia.length ? [{ id: { in: comOcorrencia } }] : [])] },
    select: { id: true, firstName: true, lastName: true, displayName: true, isActive: true, terminationDate: true, participaGorjeta: true },
  });
  const linhas = ocorrencias.map(ocorrenciaParaTela);

  return response.json({
    hoje: hojeEmSaoPaulo(),
    competencia: { ano, mes },
    ciclo: { inicio: isoDia(start), fim: isoDia(end), situacao: periodo ? (periodo.status === "CLOSED" ? "FECHADO" : "ABERTO") : "SEM_APURACAO" },
    tipos: tipos.map((t) => ({ id: t.id, nome: t.nome, pontos: Number(t.pontos), ativo: t.ativo })),
    funcionarios: funcionarios
      .map((f) => ({
        id: f.id, nome: nomeCompleto(f), apelido: apelidoDe(f), ativo: f.isActive,
        saidaEm: f.terminationDate ? isoDia(f.terminationDate) : null, participaGorjeta: f.participaGorjeta === true,
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
    ocorrencias: linhas,
    cobrancas: cobrancas.map(cobrancaParaTela),
    resumo: resumirPorPessoa(linhas.map((o) => ({ employeeId: o.employeeId, pontos: o.pontos, cancelada: o.canceladoEm != null }))),
  });
});

// Valida o corpo de lançar/corrigir: tipo ativo, funcionário existente, data até hoje e pontos com motivo.
type OcorrenciaGravada = { tipoId: string; pontos: unknown; motivoPontos: string | null };
async function lerOcorrencia(request: Request, response: Response, atual?: OcorrenciaGravada) {
  const dados = ocorrenciaSchema.safeParse(request.body ?? {});
  if (!dados.success) { response.status(400).json(invalido(dados.error)); return null; }
  if (dados.data.data > hojeEmSaoPaulo()) { response.status(400).json({ message: "A data não pode ser futura." }); return null; }
  const [tipo, funcionario] = await Promise.all([
    prisma.ocorrenciaTipo.findUnique({ where: { id: dados.data.tipoId } }),
    prisma.employee.findUnique({ where: { id: dados.data.employeeId }, select: { id: true } }),
  ]);
  // Tipo desativado só continua valendo na ocorrência que já era dele.
  if (!tipo || (!tipo.ativo && tipo.id !== atual?.tipoId)) { response.status(400).json({ message: "Tipo de ocorrência inválido ou desativado." }); return null; }
  if (!funcionario) { response.status(404).json({ message: "Funcionário não encontrado." }); return null; }
  const jaGravado = atual && atual.tipoId === tipo.id ? { pontos: Number(atual.pontos), motivoPontos: atual.motivoPontos } : undefined;
  const pontos = pontosDaOcorrencia(dados.data, Number(tipo.pontos), jaGravado);
  if ("erro" in pontos) { response.status(400).json({ message: pontos.erro }); return null; }
  return { ...dados.data, ...pontos, data: paraData(dados.data.data) };
}

// ─── POST /payroll/ocorrencias — lançar ─────────────────────────────────────────
ocorrenciasRouter.post("/", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const dados = await lerOcorrencia(request, response);
  if (!dados) return;
  if (await barradoPorCicloFechado([dados.data], response, "Lançar esta ocorrência")) return;
  const criada = await prisma.ocorrencia.create({
    data: {
      employeeId: dados.employeeId, tipoId: dados.tipoId, data: dados.data, pontos: dados.pontos,
      descricao: dados.descricao, motivoPontos: dados.motivoPontos, createdById: user.id, createdByName: user.name,
    },
  });
  await auditLog({ userId: user.id, action: "CREATE_EMPLOYEE_OCCURRENCE", entity: "Ocorrencia", entityId: criada.id, newValue: { ...dados, data: isoDia(dados.data) }, ...auditoria(request) });
  return response.status(201).json({ id: criada.id });
});

// ─── POST /payroll/ocorrencias/cobrancas — ocorrência em R$ dividida entre pessoas ──
// Cada parte vira uma cobrança errada da pessoa, descontada da gorjeta em parcelas com o teto
// do período (como em Gorjeta → Vales → Cobranças erradas, onde se corrige e cancela).
// Ciclo fechado não barra: a cobrança cai no próximo período aberto, como as lançadas lá.
const DIAS_PARA_TRAS = 366;
ocorrenciasRouter.post("/cobrancas", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  // Cria desconto em dinheiro da gorjeta (corrigir/cancelar já exigem a gorjeta): pede a mesma permissão.
  if (!(await userHasPermission(user as SessionUser, "payroll-tips", "create"))) {
    return response.status(403).json({ message: "Registrar cobrança em R$ exige a permissão de criar na gorjeta." });
  }
  const lido = cobrancaSchema.safeParse(request.body ?? {});
  if (!lido.success) return response.status(400).json(invalido(lido.error));
  const dados = lido.data;
  const hoje = hojeEmSaoPaulo();
  if (dados.data > hoje) return response.status(400).json({ message: "A data não pode ser futura." });
  if (paraData(dados.data).getTime() < paraData(hoje).getTime() - DIAS_PARA_TRAS * 86_400_000) {
    return response.status(400).json({ message: "A data passa de um ano: confira." });
  }
  const erroDivisao = erroDaDivisao(dados.valorTotal, dados.divisao);
  if (erroDivisao) return response.status(400).json({ message: erroDivisao });
  const ids = dados.divisao.map((d) => d.employeeId);
  const pessoas = await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true, displayName: true, participaGorjeta: true } });
  if (pessoas.length !== ids.length) return response.status(404).json({ message: "Funcionário não encontrado." });
  const fora = pessoas.filter((p) => !p.participaGorjeta).map((p) => nomeCompleto(p));
  if (fora.length) return response.status(400).json({ message: `${fora.join(", ")} não participa da gorjeta: a cobrança não teria de onde ser descontada.` });

  const ocorrenciaEm = paraData(dados.data);
  const descricao = descricaoDaParte(dados.descricao, dados.valorTotal, dados.divisao.length);
  const linhas = dados.divisao.map((d) => ({
    id: crypto.randomUUID(), employeeId: d.employeeId, ocorrenciaEm, referencia: dados.referencia, descricao,
    valorTotal: d.valor, createdById: user.id, createdByName: user.name,
  }));
  // Cobranças e auditoria na mesma transação: se a auditoria falhar, nada fica gravado (sem duplicar ao tentar de novo).
  await prisma.$transaction(async (tx) => {
    for (const l of linhas) {
      await tx.tipCobrancaErrada.create({ data: l });
      await auditLog({
        userId: user.id, action: "CREATE_TIP_COBRANCA", entity: "TipCobrancaErrada", entityId: l.id,
        newValue: { employeeId: l.employeeId, ocorrenciaEm: dados.data, descricao, referencia: dados.referencia, valorTotal: l.valorTotal, origem: "Ocorrências", totalDividido: dados.valorTotal },
        ...auditoria(request),
      }, tx);
    }
  });
  return response.status(201).json({ ids: linhas.map((l) => l.id) });
});

// ─── PUT /payroll/ocorrencias/:id — corrigir ────────────────────────────────────
ocorrenciasRouter.put("/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const atual = await prisma.ocorrencia.findUnique({ where: { id: request.params.id } });
  if (!atual) return response.status(404).json({ message: "Ocorrência não encontrada." });
  if (atual.canceledAt) return response.status(409).json({ message: "Ocorrência cancelada não se corrige." });
  const dados = await lerOcorrencia(request, response, atual);
  if (!dados) return;
  if (await barradoPorCicloFechado([atual.data, dados.data], response, "Corrigir esta ocorrência")) return;
  await prisma.ocorrencia.update({
    where: { id: atual.id },
    data: {
      employeeId: dados.employeeId, tipoId: dados.tipoId, data: dados.data, pontos: dados.pontos,
      descricao: dados.descricao, motivoPontos: dados.motivoPontos, updatedById: user.id, updatedByName: user.name,
    },
  });
  await auditLog({
    userId: user.id, action: "UPDATE_EMPLOYEE_OCCURRENCE", entity: "Ocorrencia", entityId: atual.id,
    previousValue: { ...atual, data: isoDia(atual.data), pontos: Number(atual.pontos) }, newValue: { ...dados, data: isoDia(dados.data) }, ...auditoria(request),
  });
  return response.json({ id: atual.id });
});

// ─── DELETE /payroll/ocorrencias/:id — cancelar (não apaga; para de descontar) ──
ocorrenciasRouter.delete("/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const corpo = cancelarSchema.safeParse(request.body ?? {});
  if (!corpo.success) return response.status(400).json(invalido(corpo.error));
  const atual = await prisma.ocorrencia.findUnique({ where: { id: request.params.id } });
  if (!atual) return response.status(404).json({ message: "Ocorrência não encontrada." });
  if (atual.canceledAt) return response.status(409).json({ message: "Esta ocorrência já foi cancelada." });
  if (await barradoPorCicloFechado([atual.data], response, "Cancelar esta ocorrência")) return;
  await prisma.ocorrencia.update({
    where: { id: atual.id },
    data: { canceledAt: new Date(), canceledById: user.id, canceledByName: user.name, cancelReason: corpo.data.motivo },
  });
  await auditLog({ userId: user.id, action: "CANCEL_EMPLOYEE_OCCURRENCE", entity: "Ocorrencia", entityId: atual.id, newValue: { motivo: corpo.data.motivo }, ...auditoria(request) });
  return response.json({ id: atual.id });
});

// ─── Tipos (criar/editar pedem "Administrar" do módulo — ver menu-permissions.ts) ──
ocorrenciasRouter.post("/tipos", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const dados = tipoSchema.safeParse(request.body ?? {});
  if (!dados.success) return response.status(400).json(invalido(dados.error));
  const existente = await prisma.ocorrenciaTipo.findFirst({ where: { nome: { equals: dados.data.nome, mode: "insensitive" } } });
  if (existente) return response.status(409).json({ message: `Já existe o tipo "${existente.nome}".` });
  const criado = await prisma.ocorrenciaTipo.create({ data: { nome: dados.data.nome, pontos: dados.data.pontos, ativo: dados.data.ativo ?? true } });
  await auditLog({ userId: user.id, action: "CREATE_OCCURRENCE_TYPE", entity: "OcorrenciaTipo", entityId: criado.id, newValue: dados.data, ...auditoria(request) });
  return response.status(201).json({ id: criado.id });
});

// Mudar os pontos do tipo vale para as próximas ocorrências; as lançadas guardam os pontos delas.
ocorrenciasRouter.put("/tipos/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const dados = tipoSchema.safeParse(request.body ?? {});
  if (!dados.success) return response.status(400).json(invalido(dados.error));
  const atual = await prisma.ocorrenciaTipo.findUnique({ where: { id: request.params.id } });
  if (!atual) return response.status(404).json({ message: "Tipo não encontrado." });
  const repetido = await prisma.ocorrenciaTipo.findFirst({ where: { id: { not: atual.id }, nome: { equals: dados.data.nome, mode: "insensitive" } } });
  if (repetido) return response.status(409).json({ message: `Já existe o tipo "${repetido.nome}".` });
  await prisma.ocorrenciaTipo.update({ where: { id: atual.id }, data: { nome: dados.data.nome, pontos: dados.data.pontos, ativo: dados.data.ativo ?? atual.ativo } });
  await auditLog({
    userId: user.id, action: "UPDATE_OCCURRENCE_TYPE", entity: "OcorrenciaTipo", entityId: atual.id,
    previousValue: { nome: atual.nome, pontos: Number(atual.pontos), ativo: atual.ativo }, newValue: dados.data, ...auditoria(request),
  });
  return response.json({ id: atual.id });
});
