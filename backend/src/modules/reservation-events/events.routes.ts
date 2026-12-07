import { Router, type Request, type Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import type { Autor } from "../customers/customers.service.js";
import { ErroDeReserva, MUDOU_NO_CAMINHO, NAO_ENCONTRADA } from "../reservations/reservations.errors.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { EVENTO_MUDOU, PARCELA_MUDOU } from "./events.load.js";
import { alertasDeEventos, fichaDoEvento, listarEventos, responsaveisPossiveis } from "./events.queries.js";
import { registrarDevolucao } from "./events.refund.service.js";
import { devolucaoSchema, edicaoDeParcelaSchema, etapaSchema, eventoSchema, itensSchema, listaDeEventosSchema, novaParcelaSchema, pagamentoDeParcelaSchema, programacaoSchema, versaoSchema } from "./events.schema.js";
import { salvarEvento, salvarItens, salvarProgramacao, type Valores } from "./events.service.js";
import { mudarEtapa } from "./events.status.service.js";
import { alterarParcela, cancelarParcela, estornarParcela, lancarParcela, listarParcelas, pagarParcela } from "./installments.service.js";

// Eventos. O requireMenuAccess confere "reservation-events" (e "reservation-events-values" nas parcelas)
// antes de chegar aqui; o que depende do corpo ou da resposta é conferido nestas rotas.
export const reservationEventsRouter = Router();

type Contexto = { autor: Autor; user: SessionUser; params: Record<string, string> };

// "stale": a tela está atrás do banco e recarregar resolve; os demais 409 são regra de negócio.
const DESATUALIZADA = [EVENTO_MUDOU, PARCELA_MUDOU, MUDOU_NO_CAMINHO];

const pode = (user: SessionUser, menu: "reservations" | "reservation-events-values", acao: "view" | "edit") => userHasPermission(user, menu, acao);

async function valoresDe(user: SessionUser): Promise<Valores> {
  const [ver, editar] = await Promise.all([pode(user, "reservation-events-values", "view"), pode(user, "reservation-events-values", "edit")]);
  return { ver, editar: ver && editar };
}

async function responder(response: Response, status: number, acao: () => Promise<unknown>) {
  try {
    response.status(status).json(await acao());
  } catch (erro) {
    if (!(erro instanceof ErroDeReserva)) throw erro;
    response.status(erro.status).json({ message: erro.message, ...(DESATUALIZADA.includes(erro.message) ? { stale: true } : {}) });
  }
}

async function contexto(request: Request, response: Response): Promise<Contexto | null> {
  const user = (await getSessionUser(request)) as SessionUser | null;
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return null;
  }
  const autor = { userId: user.id, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") };
  return { autor, user, params: request.params as Record<string, string> };
}

const leitura = (acao: (c: Contexto, request: Request, response: Response) => Promise<unknown>) => async (request: Request, response: Response) => {
  const c = await contexto(request, response);
  if (c) await responder(response, 200, () => acao(c, request, response));
};

type Schema<T> = Parameters<typeof parseBody<T>>[0];

function escrita<T>(schema: Schema<T>, acao: (dados: T, c: Contexto) => Promise<unknown>, status = 200) {
  return async (request: Request, response: Response) => {
    const c = await contexto(request, response);
    if (!c) return;
    const dados = parseBody(schema, request.body, response);
    if (dados) await responder(response, status, () => acao(dados, c));
  };
}

for (const nome of ["reservationId", "installmentId"]) {
  reservationEventsRouter.param(nome, (_request, response, next, id: string) => {
    if (/^[A-Za-z0-9_-]{1,40}$/.test(id)) next();
    else response.status(404).json({ message: NAO_ENCONTRADA });
  });
}

reservationEventsRouter.get("/", async (request, response) => {
  const filtro = parseBody(listaDeEventosSchema, request.query, response);
  if (filtro) await leitura(async ({ user }) => listarEventos(filtro, (await valoresDe(user)).ver))(request, response);
});

reservationEventsRouter.get("/alerts", leitura(async ({ user }) => alertasDeEventos((await valoresDe(user)).ver)));
reservationEventsRouter.get("/users", leitura(async () => ({ items: await responsaveisPossiveis() })));
reservationEventsRouter.get("/:reservationId", leitura(async ({ user, params }) => fichaDoEvento(params.reservationId, (await valoresDe(user)).ver)));

reservationEventsRouter.put("/:reservationId", escrita(eventoSchema, async (dados, { autor, user, params }) =>
  salvarEvento(params.reservationId, dados, autor, await valoresDe(user))));

reservationEventsRouter.put("/:reservationId/items", escrita(itensSchema, async (dados, { autor, user, params }) =>
  salvarItens(params.reservationId, dados, autor, await valoresDe(user))));

reservationEventsRouter.put("/:reservationId/schedule", escrita(programacaoSchema, async (dados, { autor, user, params }) =>
  salvarProgramacao(params.reservationId, dados, autor, await valoresDe(user))));

reservationEventsRouter.post("/:reservationId/status", escrita(etapaSchema, async (dados, { autor, user, params }) =>
  mudarEtapa(params.reservationId, dados, autor, await valoresDe(user), () => pode(user, "reservations", "edit"))));

reservationEventsRouter.put("/:reservationId/refund", escrita(devolucaoSchema, async (dados, { autor, user, params }) => {
  if (!(await valoresDe(user)).editar) throw new ErroDeReserva(403, "Registrar devolução exige editar os valores de eventos.");
  return registrarDevolucao(params.reservationId, dados, autor);
}));

reservationEventsRouter.get("/:reservationId/installments", leitura(async ({ params }) => listarParcelas(params.reservationId)));

reservationEventsRouter.post("/:reservationId/installments", escrita(novaParcelaSchema, (dados, { autor, params }) =>
  lancarParcela(params.reservationId, dados, autor), 201));

reservationEventsRouter.put("/:reservationId/installments/:installmentId", escrita(edicaoDeParcelaSchema, (dados, { autor, params }) =>
  alterarParcela(params.reservationId, params.installmentId, dados, autor)));

reservationEventsRouter.post("/:reservationId/installments/:installmentId/payment", escrita(pagamentoDeParcelaSchema, (dados, { autor, params }) =>
  pagarParcela(params.reservationId, params.installmentId, dados, autor)));

reservationEventsRouter.post("/:reservationId/installments/:installmentId/reverse", escrita(versaoSchema, (dados, { autor, params }) =>
  estornarParcela(params.reservationId, params.installmentId, dados.updatedAt, autor)));

reservationEventsRouter.delete("/:reservationId/installments/:installmentId", escrita(versaoSchema, (dados, { autor, params }) =>
  cancelarParcela(params.reservationId, params.installmentId, dados.updatedAt, autor)));
