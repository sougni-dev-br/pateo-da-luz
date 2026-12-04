import { Router, type Request, type Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import { getSessionUser, requestIp } from "../security/security-utils.js";
import { concluirAnotacao, criarAnotacao, editarAnotacao, excluirAnotacao, fichaDaAnotacao, listarAnotacoes } from "./anotacoes.service.js";
import { listarCategorias, listarDatas, salvarCategoria, salvarData } from "./cadastros.service.js";
import { hojeEmSaoPaulo } from "./calendario.datas.js";
import { ErroDoCalendario, type Autor } from "./calendario.erros.js";
import {
  categoriaSchema, conclusaoSchema, edicaoDeAnotacaoSchema, ICONES, idValido, novaAnotacaoSchema, periodoSchema, PRIORIDADES,
  RECORRENCIAS, regraDeDataSchema, TURNOS,
} from "./calendario.schema.js";

// A permissão (módulos "calendar" e "calendar-board") é conferida pelo requireMenuAccess antes de chegar aqui.
export const calendarioRouter = Router();

async function responder(response: Response, status: number, acao: () => Promise<unknown>) {
  try {
    response.status(status).json(await acao());
  } catch (erro) {
    if (!(erro instanceof ErroDoCalendario)) throw erro;
    response.status(erro.status).json({ message: erro.message });
  }
}

type Schema<T> = Parameters<typeof parseBody<T>>[0];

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

calendarioRouter.param("id", (_request, response, next, id: string) => {
  if (idValido.test(id)) next();
  else response.status(404).json({ message: "Registro não encontrado." });
});

calendarioRouter.get("/opcoes", async (_request, response) => {
  response.json({
    hoje: hojeEmSaoPaulo(), categorias: await listarCategorias(true),
    turnos: TURNOS, prioridades: PRIORIDADES, recorrencias: RECORRENCIAS, icones: ICONES,
  });
});

calendarioRouter.get("/anotacoes", async (request, response) => {
  const periodo = parseBody(periodoSchema, request.query, response);
  if (periodo) response.json({ itens: await listarAnotacoes(periodo.inicio, periodo.fim) });
});
calendarioRouter.get("/anotacoes/:id", async (request, response) => {
  await responder(response, 200, () => fichaDaAnotacao(request.params.id));
});
calendarioRouter.post("/anotacoes", escrita(novaAnotacaoSchema, criarAnotacao, 201));
calendarioRouter.put("/anotacoes/:id", escrita(edicaoDeAnotacaoSchema, (dados, autor, request) => editarAnotacao(request.params.id, dados, autor)));
calendarioRouter.post("/anotacoes/:id/conclusao", escrita(conclusaoSchema, (dados, autor, request) => concluirAnotacao(request.params.id, dados, autor)));
calendarioRouter.delete("/anotacoes/:id", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return void response.status(401).json({ message: "Sessao obrigatoria." });
  const autor = { userId: user.id, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") };
  await responder(response, 200, () => excluirAnotacao(request.params.id, autor));
});

calendarioRouter.get("/categorias", async (_request, response) => {
  response.json({ categorias: await listarCategorias() });
});
calendarioRouter.post("/categorias", escrita(categoriaSchema, (dados, autor) => salvarCategoria(dados, autor), 201));
calendarioRouter.put("/categorias/:id", escrita(categoriaSchema, (dados, autor, request) => salvarCategoria(dados, autor, request.params.id)));

calendarioRouter.get("/datas", async (request, response) => {
  if (request.query.inicio === undefined && request.query.fim === undefined) return void response.json(await listarDatas());
  const periodo = parseBody(periodoSchema, request.query, response);
  if (periodo) response.json(await listarDatas(periodo));
});
calendarioRouter.post("/datas", escrita(regraDeDataSchema, (dados, autor) => salvarData(dados, autor), 201));
calendarioRouter.put("/datas/:id", escrita(regraDeDataSchema, (dados, autor, request) => salvarData(dados, autor, request.params.id)));
