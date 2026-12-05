import { Router, type Request, type Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import { ErroDeCliente, type Autor } from "../customers/customers.service.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { buscaDePratoSchema, consumoSchema } from "./reservations.consumption.schema.js";
import { buscarPratos, formasDePagamento, salvarConsumo } from "./reservations.consumption.service.js";
import { ambienteSchema, configuracaoSchema, origemSchema, tipoSchema } from "./reservations.config.schema.js";
import { listarConfiguracao, salvarCadastro, salvarConfiguracao, type Cadastro } from "./reservations.config.service.js";
import { indicadores } from "./indicators.queries.js";
import { limitarConsultaPorTelefone, limitarReservaPorTelefone } from "./lookup-limit.js";
import { ErroDeReserva, MUDOU_NO_CAMINHO, NAO_ENCONTRADA } from "./reservations.errors.js";
import { agenda, clientePeloTelefone, fichaDaReserva } from "./reservations.queries.js";
import { agendaSchema, buscaPorTelefoneSchema, checkInSchema, desfazerSchema, edicaoDeReservaSchema, mudancaDeStatusSchema, novaReservaSchema, periodoSchema } from "./reservations.schema.js";
import { criarReserva, editarReserva } from "./reservations.service.js";
import { desfazerStatus, fazerCheckIn, mudarStatus } from "./reservations.status.service.js";

// Reservas. A permissão (módulo "reservations") é conferida pelo requireMenuAccess antes de chegar aqui.
export const reservationsRouter = Router();

async function responder(response: Response, status: number, acao: () => Promise<unknown>) {
  try {
    response.status(status).json(await acao());
  } catch (erro) {
    if (!(erro instanceof ErroDeReserva) && !(erro instanceof ErroDeCliente)) throw erro;
    // "stale": a tela está atrás do banco e recarregar resolve; os demais 409 são regra de negócio.
    response.status(erro.status).json({ message: erro.message, ...(erro.message === MUDOU_NO_CAMINHO ? { stale: true } : {}) });
  }
}

type Schema<T> = Parameters<typeof parseBody<T>>[0];

/** Conferida só quando a ação na reserva também mexe no evento dela. */
const podeEditarEvento = (request: Request) => async () =>
  userHasPermission((await getSessionUser(request)) as SessionUser, "reservation-events", "edit");

const podeEditarValores = (request: Request) => async () =>
  userHasPermission((await getSessionUser(request)) as SessionUser, "reservation-events-values", "edit");

/** Escrita: identifica o autor, valida o corpo e executa. */
function escrita<T>(schema: Schema<T>, acao: (dados: T, autor: Autor, request: Request) => Promise<unknown>, status = 200) {
  return async (request: Request, response: Response) => {
    const user = await getSessionUser(request);
    if (!user) {
      response.status(401).json({ message: "Sessao obrigatoria." });
      return;
    }
    const dados = parseBody(schema, request.body, response);
    if (!dados) return;
    const autor = { userId: user.id, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") };
    await responder(response, status, () => acao(dados, autor, request));
  };
}

reservationsRouter.param("id", (_request, response, next, id: string) => {
  if (/^[A-Za-z0-9_-]{1,40}$/.test(id)) next();
  else response.status(404).json({ message: NAO_ENCONTRADA });
});

reservationsRouter.get("/options", async (_request, response) => {
  const [configuracao, paymentMethods] = await Promise.all([listarConfiguracao(true), formasDePagamento()]);
  response.json({ ...configuracao, paymentMethods });
});

reservationsRouter.get("/settings", async (_request, response) => {
  response.json(await listarConfiguracao(false));
});

reservationsRouter.put("/settings", escrita(configuracaoSchema, salvarConfiguracao));

const CADASTROS: Array<[Cadastro, typeof tipoSchema | typeof ambienteSchema | typeof origemSchema]> = [
  ["types", tipoSchema], ["areas", ambienteSchema], ["sources", origemSchema],
];
for (const [cadastro, schema] of CADASTROS) {
  reservationsRouter.post(`/${cadastro}`, escrita(schema.criar as Schema<{ name: string }>, (dados, autor) => salvarCadastro(cadastro, dados, autor), 201));
  reservationsRouter.put(`/${cadastro}/:id`, escrita(schema.editar as Schema<{ name: string }>, (dados, autor, request) => salvarCadastro(cadastro, dados, autor, request.params.id)));
}

reservationsRouter.get("/agenda", async (request, response) => {
  const filtro = parseBody(agendaSchema, request.query, response);
  if (filtro) response.json(await agenda(filtro));
});

// A parte de eventos depende de permissões próprias; a de reservas já passou pelo requireMenuAccess.
reservationsRouter.get("/indicators", async (request, response) => {
  const user = (await getSessionUser(request)) as SessionUser | null;
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }
  const periodo = parseBody(periodoSchema, request.query, response);
  if (!periodo) return;
  const eventos = await userHasPermission(user, "reservation-events", "view");
  const valores = eventos && (await userHasPermission(user, "reservation-events-values", "view"));
  response.json(await indicadores(periodo, { eventos, valores }));
});

reservationsRouter.get("/dish-search", async (request, response) => {
  const busca = parseBody(buscaDePratoSchema, request.query, response);
  if (busca) response.json({ items: await buscarPratos(busca.q) });
});

// Em POST para o telefone não ficar no log de URL.
reservationsRouter.post("/customer-lookup", limitarConsultaPorTelefone, async (request, response) => {
  const dados = parseBody(buscaPorTelefoneSchema, request.body, response);
  if (dados) response.json({ phone: dados.phone, customer: await clientePeloTelefone(dados.phone) });
});

reservationsRouter.post("/", limitarReservaPorTelefone, async (request, response) => {
  await escrita(novaReservaSchema, async (dados, autor) => {
    const { criada, ficha } = await criarReserva(dados, autor);
    // Repetição do mesmo pedido (toque duplo) devolve a reserva já criada.
    if (!criada) response.status(200);
    return ficha;
  }, 201)(request, response);
});

reservationsRouter.get("/:id", async (request, response) => {
  await responder(response, 200, () => fichaDaReserva(request.params.id));
});

reservationsRouter.put("/:id/consumption", escrita(consumoSchema, (dados, autor, request) => salvarConsumo(request.params.id, dados, autor)));
reservationsRouter.put("/:id", escrita(edicaoDeReservaSchema, (dados, autor, request) => editarReserva(request.params.id, dados, autor, podeEditarValores(request))));
reservationsRouter.post("/:id/status", escrita(mudancaDeStatusSchema, (dados, autor, request) => mudarStatus(request.params.id, dados, autor, podeEditarEvento(request))));
reservationsRouter.post("/:id/check-in", escrita(checkInSchema, (dados, autor, request) => fazerCheckIn(request.params.id, dados, autor)));
reservationsRouter.post("/:id/undo-status", escrita(desfazerSchema, (dados, autor, request) => desfazerStatus(request.params.id, dados, autor, podeEditarEvento(request))));
