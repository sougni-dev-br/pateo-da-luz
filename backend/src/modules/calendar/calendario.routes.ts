import { Router, type Request, type Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import { getSessionUser, requestIp, type SessionUser } from "../security/security-utils.js";
import type { Camada, Periodo } from "./adapters/tipos.js";
import { agregar } from "./agregador.service.js";
import { concluirAnotacao, criarAnotacao, editarAnotacao, excluirAnotacao, fichaDaAnotacao, listarAnotacoes } from "./anotacoes.service.js";
import { listarAmbientes, listarCategorias, listarDatas, salvarCategoria, salvarData } from "./cadastros.service.js";
import { listarGrupos, listarPessoas, salvarGrupo } from "./grupos.service.js";
import { hojeEmSaoPaulo } from "./calendario.datas.js";
import { ErroDoCalendario, type Autor } from "./calendario.erros.js";
import {
  acessoDaLousaSchema, agregadoSchema, categoriaSchema, conclusaoSchema, dia, doDiaSchema, edicaoDeAnotacaoSchema, grupoSchema, ICONES, idValido, novaAnotacaoSchema, periodoSchema, PRIORIDADES,
  RECORRENCIAS, regraDeDataSchema, TURNOS,
} from "./calendario.schema.js";
import { criarAcesso, listarAcessos, revogarAcesso } from "./lousa-acessos.service.js";
import { responderLousa } from "./lousa.routes.js";
import { quemE, type Quem } from "./visibilidade.js";

// A permissão (módulos "calendar" e "calendar-board") é conferida pelo requireMenuAccess antes de chegar aqui.
// Nas anotações ele exige só "ver" em parte das escritas; o resto depende do registro (visibilidade.ts).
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

const autorDe = (userId: string, request: Request): Autor => ({ userId, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") });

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
    await responder(response, status, () => acao(dados, autorDe(user.id, request), request));
  };
}

calendarioRouter.param("id", (_request, response, next, id: string) => {
  if (idValido.test(id)) next();
  else response.status(404).json({ message: "Registro não encontrado." });
});

async function responderAgregado(request: Request, response: Response, periodo: Periodo, camadas: Camada[]) {
  const user = await getSessionUser(request);
  if (!user) return void response.status(401).json({ message: "Sessao obrigatoria." });
  response.json(await agregar(periodo, camadas, user as SessionUser));
}

calendarioRouter.get("/", async (request, response) => {
  const dados = parseBody(agregadoSchema, request.query, response);
  if (dados) await responderAgregado(request, response, { inicio: dados.inicio, fim: dados.fim }, dados.camadas);
});
calendarioRouter.get("/dia/:data", async (request, response) => {
  const dados = parseBody(doDiaSchema, { data: request.params.data, camadas: request.query.camadas }, response);
  if (dados) await responderAgregado(request, response, { inicio: dados.data, fim: dados.data }, dados.camadas);
});

calendarioRouter.get("/opcoes", async (_request, response) => {
  response.json({
    hoje: hojeEmSaoPaulo(), categorias: await listarCategorias(true), ambientes: await listarAmbientes(),
    turnos: TURNOS, prioridades: PRIORIDADES, recorrencias: RECORRENCIAS, icones: ICONES,
  });
});

calendarioRouter.get("/lousa", responderLousa);
calendarioRouter.get("/lousa/acessos", async (_request, response) => {
  response.json(await listarAcessos());
});
calendarioRouter.post("/lousa/acessos", (request, response, next) => {
  response.setHeader("Cache-Control", "no-store");
  next();
}, escrita(acessoDaLousaSchema, criarAcesso, 201));
calendarioRouter.post("/lousa/acessos/:id/revogar", async (request, response) => {
  const user = await getSessionUser(request);
  if (!user) return void response.status(401).json({ message: "Sessao obrigatoria." });
  await responder(response, 200, () => revogarAcesso(request.params.id, autorDe(user.id, request)));
});

/** Rotas de anotação: sempre se sabe quem pede, para filtrar e conferir o registro. */
function comQuem(acao: (quem: Quem, request: Request, response: Response) => Promise<unknown>) {
  return async (request: Request, response: Response) => {
    const user = await getSessionUser(request);
    if (!user) return void response.status(401).json({ message: "Sessao obrigatoria." });
    await acao(await quemE(user as SessionUser), request, response);
  };
}

/** Escrita numa anotação: o corpo é validado e a permissão é a do registro. */
function escritaNaAnotacao<T>(schema: Schema<T>, acao: (dados: T, autor: Autor, quem: Quem, request: Request) => Promise<unknown>, status = 200) {
  return comQuem(async (quem, request, response) => {
    const dados = parseBody(schema, request.body, response);
    if (dados) await responder(response, status, () => acao(dados, autorDe(quem.userId, request), quem, request));
  });
}

calendarioRouter.get("/anotacoes", comQuem(async (quem, request, response) => {
  const periodo = parseBody(periodoSchema, request.query, response);
  if (periodo) response.json({ itens: await listarAnotacoes(periodo.inicio, periodo.fim, quem.userId) });
}));
calendarioRouter.get("/anotacoes/:id", comQuem(async (quem, request, response) => {
  const ocorrencia = dia.safeParse(request.query.ocorrencia);
  await responder(response, 200, () => fichaDaAnotacao(request.params.id, quem, ocorrencia.success ? ocorrencia.data : undefined));
}));
calendarioRouter.post("/anotacoes", escritaNaAnotacao(novaAnotacaoSchema, criarAnotacao, 201));
calendarioRouter.put("/anotacoes/:id", escritaNaAnotacao(edicaoDeAnotacaoSchema, ({ updatedAt, ...dados }, autor, quem, request) => editarAnotacao(request.params.id, dados, autor, quem, updatedAt)));
calendarioRouter.post("/anotacoes/:id/conclusao", escritaNaAnotacao(conclusaoSchema, (dados, autor, quem, request) => concluirAnotacao(request.params.id, dados, autor, quem)));
calendarioRouter.delete("/anotacoes/:id", comQuem(async (quem, request, response) => {
  await responder(response, 200, () => excluirAnotacao(request.params.id, autorDe(quem.userId, request), quem));
}));

calendarioRouter.get("/grupos", async (_request, response) => {
  response.json({ grupos: await listarGrupos() });
});
calendarioRouter.get("/pessoas", async (_request, response) => {
  response.json({ pessoas: await listarPessoas() });
});
calendarioRouter.post("/grupos", escrita(grupoSchema, (dados, autor) => salvarGrupo(dados, autor), 201));
calendarioRouter.put("/grupos/:id", escrita(grupoSchema, (dados, autor, request) => salvarGrupo(dados, autor, request.params.id)));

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
