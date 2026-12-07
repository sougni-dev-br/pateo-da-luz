import { Router, type Request, type Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import { atividadeDoCliente } from "../reservations/customer-activity.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { anonimizarCliente } from "./customers.anonymize.js";
import { exportarClientes } from "./customers.export.js";
import { usaReservas } from "./customers.filters.js";
import { anonimizacaoSchema, buscaSchema, CANAIS_DE_CONTATO, consentimentoSchema, edicaoDeClienteSchema, exportacaoSchema, novoClienteSchema, type FiltroDeClientes } from "./customers.schema.js";
import { buscarClientes, conferirExistencia, criarCliente, editarCliente, ErroDeCliente, FICHA_MUDOU, fichaDoCliente, origensAtivas, registrarConsentimento, type Autor } from "./customers.service.js";

// Base de clientes do módulo Reservas & Eventos. Dados pessoais: a permissão (módulo "customers")
// é conferida pelo requireMenuAccess antes de chegar aqui.
export const customersRouter = Router();

async function autorDaRequisicao(request: Request, response: Response): Promise<Autor | null> {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return null;
  }
  return { userId: user.id, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") };
}

async function responder<T>(response: Response, status: number, acao: () => Promise<T>, enviar: (resultado: T) => void = (r) => void response.status(status).json(r)) {
  try {
    enviar(await acao());
  } catch (erro) {
    if (!(erro instanceof ErroDeCliente)) throw erro;
    // "stale": a tela está atrás do banco e recarregar resolve; os demais 409 são regra de negócio.
    response.status(erro.status).json({ message: erro.message, ...(erro.existing ? { existing: erro.existing } : {}), ...(erro.message === FICHA_MUDOU ? { stale: true } : {}) });
  }
}

async function podeVerReservas(request: Request, response: Response, recusa: string) {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return false;
  }
  if (await userHasPermission(user as SessionUser, "reservations", "view")) return true;
  response.status(403).json({ message: recusa });
  return false;
}

/** Filtrar por visitas ou não comparecimento revela dados de Reservas: ter a base de clientes não basta. */
const podeFiltrar = async (filtro: FiltroDeClientes, request: Request, response: Response) =>
  !usaReservas(filtro) || podeVerReservas(request, response, "Para filtrar por inatividade ou não comparecimento é preciso ter acesso a Reservas.");

customersRouter.param("id", (_request, response, next, id: string) => {
  if (/^[A-Za-z0-9_-]{1,40}$/.test(id)) next();
  else response.status(404).json({ message: "Cliente não encontrado." });
});

customersRouter.get("/options",async (_request, response) => {
  response.json({ sources: await origensAtivas(), channels: CANAIS_DE_CONTATO });
});

customersRouter.post("/search", async (request, response) => {
  const dados = parseBody(buscaSchema, request.body, response);
  if (dados && (await podeFiltrar(dados, request, response))) response.json(await buscarClientes(dados));
});

// Em POST para o texto da busca (nome ou telefone) não ficar no log de URL.
customersRouter.post("/export", async (request, response) => {
  const autor = await autorDaRequisicao(request, response);
  if (!autor) return;
  const filtro = parseBody(exportacaoSchema, request.body, response);
  if (!filtro || !(await podeFiltrar(filtro, request, response))) return;
  await responder(response, 200, () => exportarClientes(filtro, autor), ({ arquivo, conteudo }) => {
    response.setHeader("Content-Type", "text/csv; charset=utf-8");
    response.setHeader("Content-Disposition", `attachment; filename=${arquivo}`);
    response.setHeader("Cache-Control", "no-store");
    response.send(conteudo);
  });
});

customersRouter.get("/:id", async (request, response) => {
  await responder(response, 200, () => fichaDoCliente(request.params.id));
});

// Histórico e consumo são de Reservas: ter a base de clientes não basta.
customersRouter.get("/:id/activity", async (request, response) => {
  if (!(await podeVerReservas(request, response, "Para ver o histórico e o consumo do cliente é preciso ter acesso a Reservas."))) return;
  await responder(response, 200, async () => {
    await conferirExistencia(request.params.id);
    return atividadeDoCliente(request.params.id);
  });
});

customersRouter.post("/", async (request, response) => {
  const autor = await autorDaRequisicao(request, response);
  if (!autor) return;
  const dados = parseBody(novoClienteSchema, request.body, response);
  if (dados) await responder(response, 201, () => criarCliente(dados, autor));
});

customersRouter.put("/:id", async (request, response) => {
  const autor = await autorDaRequisicao(request, response);
  if (!autor) return;
  const dados = parseBody(edicaoDeClienteSchema, request.body, response);
  if (dados) await responder(response, 200, () => editarCliente(request.params.id, dados, autor));
});

customersRouter.put("/:id/consent", async (request, response) => {
  const autor = await autorDaRequisicao(request, response);
  if (!autor) return;
  const dados = parseBody(consentimentoSchema, request.body, response);
  if (dados) await responder(response, 200, () => registrarConsentimento(request.params.id, dados, autor));
});

customersRouter.post("/:id/anonymize", async (request, response) => {
  const autor = await autorDaRequisicao(request, response);
  if (!autor) return;
  if (parseBody(anonimizacaoSchema, request.body, response)) await responder(response, 200, () => anonimizarCliente(request.params.id, autor));
});
