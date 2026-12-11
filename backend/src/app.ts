import "express-async-errors";
import cors from "cors";
import express from "express";
import { auditRouter } from "./modules/audit/audit.routes.js";
import { avisosRouter } from "./modules/avisos/avisos.routes.js";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes.js";
import { importConflictRouter } from "./modules/import-conflicts/import-conflict.routes.js";
import { importRouter } from "./modules/imports/import.routes.js";
import { docIntakeRouter } from "./modules/doc-intake/doc-intake.routes.js";
import { agileIntegrationRouter } from "./modules/integrations/agile/agile-sync.routes.js";
import { pdvNativoIntegrationRouter } from "./modules/integrations/pdv-nativo/previa.routes.js";
import { ifoodDeliveryRouter } from "./modules/integrations/delivery/ifood/ifood.routes.js";
import { noventaNoveDeliveryRouter, noventaNovePublicRouter } from "./modules/integrations/delivery/noventa-nove/noventa-nove.routes.js";
import { keetaDeliveryRouter } from "./modules/integrations/delivery/keeta/keeta.routes.js";
import { keetaAgenteRouter } from "./modules/integrations/delivery/keeta/keeta-agente.routes.js";
import { notificationsAdminRouter, notificationsPublicRouter } from "./modules/notifications/notifications.routes.js";
import { receivableRouter } from "./modules/receivables/receivable.routes.js";
import { ifoodExpenseRouter } from "./modules/ifood-expenses/ifood-expense.routes.js";
import { inventoryRouter } from "./modules/inventory/inventory.routes.js";
import { conversoesPendentesRouter } from "./modules/inventory/conversoes-pendentes.routes.js";
import { cmvRealRouter } from "./modules/cmv-real/cmv-real.routes.js";
import { cmvMetasRouter } from "./modules/cmv-metas/cmv-metas.routes.js";
import { cardsRouter } from "./modules/cards/cards.routes.js";
import { masterDataRouter } from "./modules/master-data/master-data.routes.js";
import { dishesRouter } from "./modules/dishes/dishes.routes.js";
import { wasteRouter } from "./modules/waste/waste.routes.js";
import { buffetPlatesRouter } from "./modules/buffet-plates/buffet-plates.routes.js";
import { eventsRouter } from "./modules/events/eventos.routes.js";
import { calendarioRouter } from "./modules/calendar/calendario.routes.js";
import { pdvRouter } from "./modules/pdv/pdv.routes.js";
import { usarPonte } from "./modules/pdv/erp/ponte.js";
import { ponteErp } from "./modules/pdv/erp/ponte-erp.js";
import { pdvAparelhoRouter } from "./modules/pdv/pdv.acesso.js";
import { lousaPublicaRouter } from "./modules/calendar/lousa-publica.routes.js";
import { dreRouter } from "./modules/dre/dre.routes.js";
import { monthlyRouter } from "./modules/monthly/monthly.routes.js";
import { monthlyClosureRouter } from "./modules/monthly-closure/monthly-closure.routes.js";
import { paymentMethodRouter } from "./modules/payment-methods/payment-method.routes.js";
import { productRouter } from "./modules/products/product.routes.js";
import { purchaseOrderRouter } from "./modules/purchase-orders/purchase-order.routes.js";
import { purchaseRouter } from "./modules/purchases/purchase.routes.js";
import { parcelamentoRouter } from "./modules/parcelamentos/parcelamento.routes.js";
import { supplierRouter } from "./modules/suppliers/supplier.routes.js";
import { supplierCyclesRouter } from "./modules/suppliers/supplier-cycles.routes.js";
import { reimbursementsRouter } from "./modules/reimbursements/reimbursement.routes.js";
import { oilCollectionsRouter } from "./modules/oil-collections/oil-collection.routes.js";
import { planningRouter } from "./modules/planning/planejamento.routes.js";
import { taxPaymentRouter } from "./modules/tax-payments/tax-payment.routes.js";
import { companyRouter } from "./modules/companies/company.routes.js";
import { customersRouter } from "./modules/customers/customers.routes.js";
import { reservationEventsRouter } from "./modules/reservation-events/events.routes.js";
import { reservationsRouter } from "./modules/reservations/reservations.routes.js";
import { employeeRouter } from "./modules/payroll/employee.routes.js";
import { fichaImportacaoRouter } from "./modules/payroll/ficha-importacao.routes.js";
import { fichaCadastralRouter } from "./modules/payroll/ficha-cadastral.routes.js";
import { fichaCadastralPublicoRouter } from "./modules/payroll/ficha-cadastral-publico.routes.js";
import { scheduleRouter } from "./modules/payroll/schedule.routes.js";
import { payrollRouter } from "./modules/payroll/payroll.routes.js";
import { pontoRouter } from "./modules/payroll/ponto.routes.js";
import { rescisoesRouter } from "./modules/payroll/rescisoes.routes.js";
import { brindeRouter } from "./modules/payroll/brinde.routes.js";
import { ocorrenciasRouter } from "./modules/payroll/ocorrencias.routes.js";
import { feriasRouter } from "./modules/payroll/ferias.routes.js";
import { vtFareRouter } from "./modules/payroll/vt-fare.routes.js";
import { extrasRouter } from "./modules/payroll/extras.routes.js";
import { extrasPagamentosRouter } from "./modules/payroll/extras-pagamentos.routes.js";
import { extrasPainelRouter } from "./modules/payroll/extras-painel.routes.js";
import { tipCommissionRouter } from "./modules/payroll/tip-commission.routes.js";
import { authRouter, userRouter } from "./modules/security/auth.routes.js";
import { requireMenuAccess } from "./modules/security/menu-permissions.js";
import { describeHttpError } from "./shared/http-error.js";
import { jsonSafe } from "./shared/utils/json-safe.js";
import { normalizarBarrasDuplas } from "./shared/middleware/normalizar-barras.js";

export const app = express();

// Dentro do ERP o PDV usa as contas, os avisos e a trilha do ERP (o servidor da loja usa a ponte vazia).
usarPonte(ponteErp);

// PRIMEIRO de todos, antes do CORS, dos roteadores publicos e do portao de acesso: "//" no meio
// do caminho nao pode fazer o portao e o roteador enxergarem caminhos diferentes.
app.use(normalizarBarrasDuplas);

const ALLOWED_ORIGINS = [
  "https://pateo.sougni.com",
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:3000",
];
// Em dev (NODE_ENV != production) qualquer origem localhost/127.0.0.1 é aceita
// para acomodar portas dinâmicas do preview MCP e outras ferramentas locais.
// Em produção, apenas o whitelist explícito.
const LOCALHOST_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const IS_PRODUCTION = process.env.NODE_ENV === "production";
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    if (ALLOWED_ORIGINS.includes(origin)) return callback(null, true);
    if (!IS_PRODUCTION && LOCALHOST_PATTERN.test(origin)) return callback(null, true);
    callback(new Error(`CORS: origin não permitida: ${origin}`));
  },
  credentials: true,
  // Cabeçalhos que a tela lê da resposta (sem isto o navegador os esconde em outra origem).
  exposedHeaders: ["X-Payables-Truncado", "X-Purchases-Truncado"],
}));
// A ficha cadastral pública é aberta por qualquer um que tenha o link: corpo JSON pequeno (o
// formulário inteiro tem poucos KB). Vem antes do parser geral, que então pula o corpo já lido.
app.use("/public/ficha-cadastral", express.json({ limit: "100kb" }));
// O webhook da 99 é público e recebe pedidos (poucos KB): corpo pequeno, para ninguém encher o banco e a memória com
// POSTs de megabytes. Também guarda o corpo original para validar a assinatura. Vem antes do parser geral, que então
// pula o corpo já lido.
app.use("/public/delivery/noventa-nove", express.json({
  limit: "256kb",
  verify: (req, _res, buf) => {
    (req as express.Request & { rawBody?: string }).rawBody = buf.toString("utf8");
  }
}));
// Um cenário de planejamento tem poucos KB (12 meses de premissas e no máximo 40 linhas de gasto): corpo pequeno
// também aqui, antes do parser geral de 25 MB, que então pula o corpo já lido.
app.use("/planning", express.json({ limit: "256kb" }));
// Ficha de cliente e reserva têm poucos KB.
app.use("/customers", express.json({ limit: "256kb" }));
app.use("/reservations", express.json({ limit: "256kb" }));
app.use("/reservation-events", express.json({ limit: "256kb" }));
app.use("/calendario", express.json({ limit: "64kb" }));
app.use("/pdv", express.json({ limit: "64kb" }));
app.use("/pdv-aparelho", express.json({ limit: "64kb" }));
// Limite generoso para acomodar o payload do agente Agile PDV
// (backfill de 6 meses pode ficar em ~10 MB de JSON com vendas + pagamentos + itens).
// verify() salva o rawBody UTF-8 apenas em rotas que precisam validar
// assinatura HMAC contra o corpo original (99 Food webhook). O rawBody
// fica em req.rawBody para os handlers consumirem sem re-serialização.
app.use(express.json({
  limit: "25mb",
  verify: (req, _res, buf) => {
    const url = req.url ?? "";
    if (url.includes("/public/delivery/noventa-nove/webhook")) {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString("utf8");
    }
  }
}));
app.use((_request, response, next) => {
  const originalJson = response.json.bind(response);
  response.json = ((body: unknown) => originalJson(jsonSafe(body))) as typeof response.json;
  next();
});

// Carimbo de identidade da instância. Permite confirmar de fora qual commit
// está no ar e desde quando, sem precisar de sessão — antes disso o /health
// devolvia um literal estático e respondia igual na versão velha e na nova,
// então não havia como verificar um deploy sem testar o comportamento na mão.
// RENDER_GIT_COMMIT é injetado pelo Render; em dev fica null.
const BUILD_COMMIT = process.env.RENDER_GIT_COMMIT ?? null;
const BOOTED_AT = new Date().toISOString();

// Fuso do processo. As datas de competencia sao montadas com
// new Date(ano, mes, dia), que resolve a meia-noite NO FUSO DE QUEM EXECUTA —
// um fuso diferente do esperado joga o lancamento para outro mes sem erro
// nenhum. Ja aconteceu: jun/2026 gravou 271 vencimentos as 03:00Z e o resto
// as 00:00Z. Exposto aqui para dar para conferir de fora, sem abrir o painel
// do Render e sem esperar o proximo fechamento denunciar.
const TIMEZONE = {
  tz: process.env.TZ ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? null,
  offsetMinutes: new Date().getTimezoneOffset(),
  isUtc: new Date().getTimezoneOffset() === 0
};

app.get("/health", (_request, response) => {
  // status continua sendo so a saude do servico: e o healthCheckPath do Render
  // e o frontend testa status === "ok" para mostrar ONLINE no login. Fuso errado
  // nao derruba o servico, entao vira campo proprio — misturar os dois faria a
  // tela dizer OFFLINE por causa de uma variavel de ambiente.
  response.json({
    status: "ok",
    commit: BUILD_COMMIT,
    bootedAt: BOOTED_AT,
    timezone: TIMEZONE,
    ...(TIMEZONE.isUtc ? {} : {
      timezoneWarning: "Processo fora de UTC: datas de competencia vao divergir de producao. Defina TZ=UTC."
    })
  });
});

app.use("/auth", authRouter);
// Rotas PÚBLICAS (chamadas por terceiros/webhooks) ficam ANTES do
// requireMenuAccess pra bypassar o middleware de sessão.
app.use("/public/delivery/noventa-nove", noventaNovePublicRouter);
// Link da ficha cadastral: quem abre é a pessoa sendo admitida, sem login. Acesso pelo
// código do link (e pela data de nascimento/CPF depois do primeiro salvamento).
app.use("/public/ficha-cadastral", fichaCadastralPublicoRouter);
// Modo Lousa na TV: sem login, só leitura, com código de exibição revogável.
app.use("/public/calendario", lousaPublicaRouter);
// Notifications público (trigger via cron): autenticado por token próprio
// (X-Daily-Summary-Token). Precisa ficar ANTES do requireMenuAccess.
app.use("/notifications", notificationsPublicRouter);
// Aparelho pareado do PDV: login próprio (token do aparelho + nome e senha do PDV da pessoa), fora do login do
// ERP. O próprio roteador confere o token e a permissão da pessoa identificada em cada rota.
app.use("/pdv-aparelho", pdvAparelhoRouter);
// PDV pelo login do ERP (fase A1, F1): a sessão do ERP, inclusive a troca obrigatória de senha, é conferida pela ponte;
// a permissão é a da pessoa do PDV ligada à conta, decidida pelo próprio roteador.
app.use("/pdv", pdvRouter);
app.use(requireMenuAccess);
// Notifications admin (CRUD destinatários, status/QR/restart): autenticado
// por sessão via menu id "notifications" — configurado abaixo.
app.use("/notifications", notificationsAdminRouter);
app.use("/suppliers", supplierRouter);
app.use("/supplier-cycles", supplierCyclesRouter);
app.use("/reimbursements", reimbursementsRouter);
app.use("/oil-collections", oilCollectionsRouter);
app.use("/planning", planningRouter);
app.use("/companies", companyRouter);
app.use("/customers", customersRouter);
app.use("/reservations", reservationsRouter);
app.use("/reservation-events", reservationEventsRouter);
// Antes de "/employees": o prefixo mais específico é resolvido primeiro.
app.use("/employees/ficha-registro", fichaImportacaoRouter);
app.use("/employees", employeeRouter);
app.use("/employee-forms", fichaCadastralRouter);
app.use("/schedule", scheduleRouter);
// Montada ANTES de "/payroll" para o prefixo mais específico ser resolvido primeiro.
app.use("/payroll/tip", tipCommissionRouter);
app.use("/payroll/vt-fares", vtFareRouter);
// Antes de /payroll (e sob ele: o controle de acesso resolve para o módulo da Folha).
app.use("/payroll/rescisoes", rescisoesRouter);
app.use("/payroll/ferias", feriasRouter);
app.use("/payroll/brindes", brindeRouter);
app.use("/payroll/ocorrencias", ocorrenciasRouter);
app.use("/payroll/ponto", pontoRouter);
app.use("/payroll", payrollRouter);
app.use("/extras/payments", extrasPagamentosRouter);
app.use("/extras", extrasPainelRouter);
app.use("/extras", extrasRouter);
app.use("/users", userRouter);
app.use("/products", productRouter);
app.use("/payment-methods", paymentMethodRouter);
app.use("/purchase-orders", purchaseOrderRouter);
app.use("/purchases", purchaseRouter);
app.use("/installment-plans", parcelamentoRouter);
app.use("/cards", cardsRouter);
app.use("/imports", importRouter);
app.use("/doc-intake", docIntakeRouter);
app.use("/import-conflicts", importConflictRouter);
// Antes de "/inventory": "requisitions/conversions" não pode ser lido como id de requisição.
app.use("/inventory/requisitions/conversions", conversoesPendentesRouter);
app.use("/inventory", inventoryRouter);
app.use("/monthly/cmv-real/metas", cmvMetasRouter);
app.use("/monthly/cmv-real", cmvRealRouter);
app.use("/monthly-closure", monthlyClosureRouter);
app.use("/monthly", monthlyRouter);
app.use("/audit", auditRouter);
app.use("/avisos", avisosRouter);
app.use("/dashboard", dashboardRouter);
app.use("/master-data", masterDataRouter);
app.use("/dishes", dishesRouter);
app.use("/buffet-plates", buffetPlatesRouter);
app.use("/waste", wasteRouter);
app.use("/events", eventsRouter);
app.use("/calendario", calendarioRouter);
app.use("/dre", dreRouter);
app.use("/tax-payments", taxPaymentRouter);
app.use("/integrations/agile", agileIntegrationRouter);
app.use("/integrations/pdv-nativo", pdvNativoIntegrationRouter);
app.use("/integrations/delivery/ifood", ifoodDeliveryRouter);
app.use("/integrations/delivery/noventa-nove", noventaNoveDeliveryRouter);
app.use("/integrations/delivery/keeta", keetaDeliveryRouter);
app.use("/integrations/keeta-agente", keetaAgenteRouter);
app.use("/receivables", receivableRouter);
app.use("/ifood-expenses", ifoodExpenseRouter);

app.use((error: unknown, request: express.Request, response: express.Response, _next: express.NextFunction) => {
  const { status, message, detail } = describeHttpError(error);
  // O código do link da ficha é um segredo (o banco guarda só o hash): não vai para o log.
  const caminho = request.path.replace(/(\/public\/ficha-cadastral\/)[^/]+/i, "$1[codigo]");
  console.error(`Unhandled API error ${request.method} ${caminho} -> ${status}`, detail ?? error);
  if (response.headersSent) return;
  response.status(status).json({ message });
});

process.on("unhandledRejection", (reason) => {
  console.error("Unhandled promise rejection", reason);
});

process.on("uncaughtException", (error) => {
  console.error("Uncaught exception", error);
});
