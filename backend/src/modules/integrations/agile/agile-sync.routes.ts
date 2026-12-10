import { Router } from "express";
import { requireRole } from "../../security/security-utils.js";
import { requireAgileToken } from "./agile-token.middleware.js";
import { agileSyncPayloadSchema } from "./agile-sync.types.js";
import { heartbeatPayloadSchema } from "./agile-heartbeat.types.js";
import { getAgileSyncStatus, importAgileSync } from "./agile-sync.service.js";
import { registrarHeartbeat } from "./agile-heartbeat.service.js";
import { agileAnaliseRouter } from "./agile-analise.routes.js";
import { conciliarSalao, PeriodoDeConciliacaoInvalido, validarPeriodo } from "./conciliacao-salao.service.js";

export const agileIntegrationRouter = Router();

// Relatórios para gestão (cancelamentos, vendas por pessoa). Autenticação por sessão e
// permissão do módulo "analise-salao"; o token do agente NÃO vale aqui.
agileIntegrationRouter.use("/analise", agileAnaliseRouter);

agileIntegrationRouter.post("/sync", requireAgileToken, async (request, response) => {
  const parsed = agileSyncPayloadSchema.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({
      message: "Payload inválido para /integrations/agile/sync.",
      errors: parsed.error.flatten()
    });
    return;
  }
  try {
    const report = await importAgileSync(parsed.data);
    response.json(report);
  } catch (error: unknown) {
    // O detalhe (host e porta do banco, por exemplo) fica no log do servidor. O agente so
    // precisa saber que deve tentar de novo: 5xx e retentavel, e o proximo sync cobre os
    // ultimos 5 dias.
    console.error("Falha ao importar sync do Agile PDV", error);
    response.status(500).json({ message: "Erro interno na sincronização. Tente novamente." });
  }
});

// Sinal de vida do agente, enviado ao fim de cada execução (ok ou erro). O corpo de
// erro é { erro } — contrato combinado com o agente, diferente do { message } do /sync.
agileIntegrationRouter.post("/heartbeat", requireAgileToken, async (request, response) => {
  const parsed = heartbeatPayloadSchema.safeParse(request.body);
  if (!parsed.success) {
    const primeiro = parsed.error.issues[0];
    const campo = primeiro?.path.join(".") || "corpo";
    response.status(400).json({ erro: `Heartbeat inválido (${campo}): ${primeiro?.message ?? "formato incorreto"}` });
    return;
  }
  try {
    response.json(await registrarHeartbeat(parsed.data));
  } catch (error: unknown) {
    console.error("Falha ao registrar heartbeat do Agile PDV", error);
    response.status(500).json({ erro: "Não foi possível registrar o heartbeat." });
  }
});

// GET /status é para usuários (Eli abre a tela de Faturamento Salão).
// Usa JWT normal, gated pela permissão de "revenue" já registrada em menu-permissions.
agileIntegrationRouter.get("/status", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;
  const status = await getAgileSyncStatus();
  response.json(status);
});

// Conciliação diária do Salão: confere o faturamento do Salão no ERP contra as vendas do
// Agile, dia a dia. Só leitura; mesma permissão da tela "Salão (Agile PDV)".
agileIntegrationRouter.get("/conciliacao", async (request, response) => {
  const user = await requireRole(request, response, ["ADMIN", "GESTAO_COMPLETA", "VISUALIZACAO"]);
  if (!user) return;
  let periodo: { inicio: string; fim: string };
  try {
    periodo = validarPeriodo(request.query.inicio, request.query.fim);
  } catch (error: unknown) {
    if (error instanceof PeriodoDeConciliacaoInvalido) {
      response.status(400).json({ message: error.message });
      return;
    }
    throw error;
  }
  try {
    response.json(await conciliarSalao(periodo.inicio, periodo.fim));
  } catch (error: unknown) {
    console.error("Falha na conciliação do Salão", error);
    response.status(500).json({ message: "Não foi possível conferir o Salão agora." });
  }
});
