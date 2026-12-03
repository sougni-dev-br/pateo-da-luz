import { Router, type Request, type Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import { atividadeDoCliente } from "../reservations/customer-activity.js";
import { userHasPermission } from "../security/menu-permissions.js";
import { getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import { buscaSchema, CANAIS_DE_CONTATO, consentimentoSchema, edicaoDeClienteSchema, novoClienteSchema } from "./customers.schema.js";
import { buscarClientes, conferirExistencia, criarCliente, editarCliente, ErroDeCliente, fichaDoCliente, origensAtivas, registrarConsentimento, type Autor } from "./customers.service.js";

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

async function responder(response: Response, status: number, acao: () => Promise<unknown>) {
  try {
    response.status(status).json(await acao());
  } catch (erro) {
    if (!(erro instanceof ErroDeCliente)) throw erro;
    response.status(erro.status).json({ message: erro.message, ...(erro.existing ? { existing: erro.existing } : {}) });
  }
}

customersRouter.param("id", (_request, response, next, id: string) => {
  if (/^[A-Za-z0-9_-]{1,40}$/.test(id)) next();
  else response.status(404).json({ message: "Cliente não encontrado." });
});

customersRouter.get("/options",async (_request, response) => {
  response.json({ sources: await origensAtivas(), channels: CANAIS_DE_CONTATO });
});

customersRouter.post("/search", async (request, response) => {
  const dados = parseBody(buscaSchema, request.body, response);
  if (dados) response.json(await buscarClientes(dados));
});

customersRouter.get("/:id", async (request, response) => {
  await responder(response, 200, () => fichaDoCliente(request.params.id));
});

// Histórico e consumo são de Reservas: ter a base de clientes não basta.
customersRouter.get("/:id/activity", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) {
    response.status(401).json({ message: "Sessao obrigatoria." });
    return;
  }
  if (!(await userHasPermission(user as SessionUser, "reservations", "view"))) {
    response.status(403).json({ message: "Para ver o histórico e o consumo do cliente é preciso ter acesso a Reservas." });
    return;
  }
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
