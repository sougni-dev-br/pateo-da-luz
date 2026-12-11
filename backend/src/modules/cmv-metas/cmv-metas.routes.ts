import { type Request, type Response, Router } from "express";
import { z } from "zod";
import { userHasPermission } from "../security/menu-permissions.js";
import { auditLog, getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { impactoDoPedido, PedidoNaoEncontradoError } from "./cmv-metas-pedido.service.js";
import { montarVisoes } from "./cmv-metas-visoes.service.js";
import { montarAnaliseDoPeriodo } from "./cmv-metas-analise.service.js";
import { DIVISOES } from "./cmv-divisoes.logic.js";
import { cadastroDasDivisoes, RegraInvalidaError, removerRegra, salvarRegra, SemPermissaoParaEditarRegraError } from "./cmv-divisoes.service.js";
import { hojeEmSaoPaulo } from "../payroll/extras-comum.js";
import { listarMetas, MetaInvalidaError, montarPainel, montarPeriodo, PeriodoInvalidoError, removerMeta, salvarMeta, SemPermissaoParaEditarMetaError } from "./cmv-metas.service.js";

// Montado em /monthly/cmv-real/metas: o controle de acesso resolve pelo prefixo /monthly/cmv-real
// (módulo "CMV Real"), então quem enxerga o CMV enxerga as metas, sem permissão nova nem checagem de cargo.
export const cmvMetasRouter = Router();

const auditoria = (request: Parameters<typeof requestIp>[0]) => ({ ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") || null });
const mesSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Mês inválido (use aaaa-mm).");

const metaSchema = z.object({
  escopo: z.enum(["GERAL", "DIVISAO"]),
  divisao: z.enum(DIVISOES).nullish().transform((v) => v ?? null),
  alvoPercentual: z.number().finite(),
  alertaPercentual: z.number().finite(),
  inicio: mesSchema,
  observacao: z.string().trim().max(300).nullish().transform((v) => (v ? v : null)),
});

cmvMetasRouter.get("/", async (_request, response) => {
  response.json(await listarMetas());
});

cmvMetasRouter.get("/painel", async (request, response) => {
  const consulta = mesSchema.safeParse(request.query.mes);
  if (!consulta.success) return response.status(400).json({ message: consulta.error.issues[0]?.message ?? "Mês inválido." });
  const [ano, mes] = consulta.data.split("-").map(Number);
  return response.json(await montarPainel(ano, mes));
});

// Vários meses de uma vez (trimestre, semestre, ano ou de/até): meta geral × realizado mês a mês e o período somado.
const rotaDoPeriodo = (montar: (de: string, ate: string) => Promise<unknown>) => async (request: Request, response: Response) => {
  const de = mesSchema.safeParse(request.query.de);
  const ate = mesSchema.safeParse(request.query.ate);
  if (!de.success || !ate.success) return response.status(400).json({ message: "Informe o mês inicial e o final (aaaa-mm)." });
  try {
    return response.json(await montar(de.data, ate.data));
  } catch (error) {
    if (error instanceof PeriodoInvalidoError) return response.status(400).json({ message: error.message });
    throw error;
  }
};
cmvMetasRouter.get("/periodo", rotaDoPeriodo(montarPeriodo));
// Para decisão: divisões no período (com o desvio em R$), maiores altas das compras e comparativos.
cmvMetasRouter.get("/periodo/analise", rotaDoPeriodo(montarAnaliseDoPeriodo));

// Visões no estilo do Dashboard: ritmo do mês contra o teto e distribuição das compras de CMV.
cmvMetasRouter.get("/visoes", async (request, response) => {
  const consulta = mesSchema.safeParse(request.query.mes);
  if (!consulta.success) return response.status(400).json({ message: consulta.error.issues[0]?.message ?? "Mês inválido." });
  const [ano, mes] = consulta.data.split("-").map(Number);
  return response.json(await montarVisoes(ano, mes));
});

// Aviso no pedido de compra. Fica aqui (e não em /purchase-orders) de propósito: só quem vê o CMV Real
// enxerga faturamento e meta; quem só compra continua sem esses números (decisão do dono, 26/11/2026).
cmvMetasRouter.get("/impacto-pedido/:id", async (request, response) => {
  try {
    return response.json(await impactoDoPedido(String(request.params.id)));
  } catch (error) {
    if (error instanceof PedidoNaoEncontradoError) return response.status(404).json({ message: error.message });
    throw error;
  }
});

cmvMetasRouter.post("/", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const dados = metaSchema.safeParse(request.body);
  if (!dados.success) return response.status(400).json({ message: dados.error.issues[0]?.message ?? "Dados inválidos." });
  try {
    // O POST cria (permissão "criar", checada pelo prefixo da rota); salvar por cima de uma meta que já existe
    // é edição e exige também "editar".
    const podeEditar = await userHasPermission(user as SessionUser, "cmv-metas", "edit");
    const { meta, atual, anterior } = await salvarMeta({ ...dados.data, userId: user.id, podeEditar });
    const mudouAlgo = anterior.editada || anterior.encerradas.length > 0;
    await auditLog({
      userId: user.id,
      action: anterior.editada ? "UPDATE_CMV_GOAL" : "SAVE_CMV_GOAL",
      entity: "CmvMeta",
      entityId: meta.id,
      previousValue: mudouAlgo ? anterior : undefined,
      newValue: atual,
      ...auditoria(request),
    });
    return response.status(anterior.editada ? 200 : 201).json({ id: meta.id });
  } catch (error) {
    if (error instanceof MetaInvalidaError) return response.status(400).json({ message: error.message });
    if (error instanceof SemPermissaoParaEditarMetaError) return response.status(403).json({ message: error.message });
    throw error;
  }
});

// ─── Divisões do CMV: regras de rateio do custo por produto ─────────────────────
// Mesmo controle de acesso do CMV Real (prefixo): GET ver, POST criar, DELETE excluir. Como nas metas,
// o POST que troca uma regra existente exige também "editar".

cmvMetasRouter.get("/divisoes", async (request, response) => {
  const mes = request.query.mes == null ? null : mesSchema.safeParse(request.query.mes);
  if (mes && !mes.success) return response.status(400).json({ message: mes.error.issues[0]?.message ?? "Mês inválido." });
  return response.json(await cadastroDasDivisoes(hojeEmSaoPaulo(), mes?.data));
});

const regraSchema = z.object({
  nivel: z.enum(["PRODUTO", "SUBCATEGORIA", "CATEGORIA", "CATEGORIA_DRE"]),
  referenciaId: z.string().min(1),
  cotas: z.record(z.unknown()),
});

cmvMetasRouter.post("/divisoes/regras", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const dados = regraSchema.safeParse(request.body);
  if (!dados.success) return response.status(400).json({ message: dados.error.issues[0]?.message ?? "Dados inválidos." });
  try {
    const podeEditar = await userHasPermission(user as SessionUser, "cmv-metas", "edit");
    const { regra, anterior } = await salvarRegra({ ...dados.data, userId: user.id, podeEditar });
    await auditLog({ userId: user.id, action: "SAVE_CMV_DIVISION_RULE", entity: "CmvDivisaoRegra", entityId: regra.id, previousValue: anterior ?? undefined, newValue: dados.data, ...auditoria(request) });
    return response.status(anterior ? 200 : 201).json({ id: regra.id });
  } catch (error) {
    if (error instanceof RegraInvalidaError) return response.status(400).json({ message: error.message });
    if (error instanceof SemPermissaoParaEditarRegraError) return response.status(403).json({ message: error.message });
    throw error;
  }
});

cmvMetasRouter.delete("/divisoes/regras/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const removida = await removerRegra(String(request.params.id));
  if (!removida) return response.status(404).json({ message: "Regra não encontrada." });
  await auditLog({ userId: user.id, action: "DELETE_CMV_DIVISION_RULE", entity: "CmvDivisaoRegra", entityId: removida.id, previousValue: removida, ...auditoria(request) });
  return response.json({ ok: true });
});

cmvMetasRouter.delete("/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return response.status(401).json({ message: "Sessão obrigatória." });
  const removida = await removerMeta(String(request.params.id));
  if (!removida) return response.status(404).json({ message: "Meta não encontrada." });
  await auditLog({ userId: user.id, action: "DELETE_CMV_GOAL", entity: "CmvMeta", entityId: removida.id, previousValue: { escopo: removida.escopo, divisao: removida.divisao, sectorId: removida.sectorId, alvo: Number(removida.alvoPercentual) }, ...auditoria(request) });
  return response.json({ ok: true });
});
