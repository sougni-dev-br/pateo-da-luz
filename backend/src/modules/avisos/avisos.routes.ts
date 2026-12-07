import { Router, type Request, type Response } from "express";

import { parseBody } from "../../shared/validate-body.js";
import { isMenuId } from "../security/menu-permissions.js";
import { getSessionUser, requestIp, requireMenuPermission, type SessionUser } from "../security/security-utils.js";
import { comunicadoSchema, paginacaoSchema, vistoSchema } from "./avisos.schema.js";
import { listarAvisos, marcarComoLido, marcarComoVisto, marcarTodosComoLidos, modulosComSelo, registrarVisita, resumoDeNaoLidos } from "./avisos.service.js";
import { destinatariosPossiveis, ErroDeComunicado, historicoDeComunicados, publicarComunicado } from "./comunicados.service.js";

// ⚠️ Fora de /avisos/comunicados, estas rotas não passam pela checagem do requireMenuAccess (não são um
// módulo): toda rota nova precisa de `doUsuario`, que exige a sessão. Há um teste que cobra isso.
export const avisosRouter = Router();

type Acao = (user: SessionUser, request: Request, response: Response) => Promise<unknown>;

/** `automatica`: chamada que a tela faz sozinha e que não conta como atividade na sessão. */
function doUsuario(acao: Acao, { automatica = false }: { automatica?: boolean | ((request: Request) => boolean) } = {}) {
  return async (request: Request, response: Response) => {
    const sozinha = typeof automatica === "function" ? automatica(request) : automatica;
    const user = await getSessionUser(request, { renovarAtividade: !sozinha });
    if (!user) {
      response.status(401).json({ message: "Sessao obrigatoria." });
      return;
    }
    if (user.mustChangePassword) {
      response.status(403).json({ code: "MUST_CHANGE_PASSWORD", message: "Voce deve alterar sua senha antes de continuar." });
      return;
    }
    await acao(user as SessionUser, request, response);
  };
}

const naoEncontrado = (response: Response) => response.status(404).json({ message: "Aviso não encontrado." });

avisosRouter.get("/", doUsuario(async (user, request, response) => {
  const pagina = parseBody(paginacaoSchema, request.query, response);
  if (pagina) response.json(await listarAvisos(user.id, { cursor: pagina.cursor, limit: pagina.limit ?? 20 }));
}, { automatica: (request) => request.query.automatica === "1" }));

avisosRouter.get("/unread-count", doUsuario(async (user, _request, response) => {
  response.json(await resumoDeNaoLidos(user.id));
}, { automatica: true }));

avisosRouter.patch("/read-all", doUsuario(async (user, _request, response) => {
  response.json({ lidos: await marcarTodosComoLidos(user.id) });
}));

avisosRouter.patch("/:id/read", doUsuario(async (user, request, response) => {
  if (!await marcarComoLido(user.id, request.params.id)) return naoEncontrado(response);
  response.json({ ok: true });
}));

avisosRouter.patch("/:id/seen", doUsuario(async (user, request, response) => {
  const dados = parseBody(vistoSchema, request.body ?? {}, response);
  if (!dados) return;
  if (!await marcarComoVisto(user.id, request.params.id, Boolean(dados.dispensado))) return naoEncontrado(response);
  response.json({ ok: true });
}, { automatica: true }));

avisosRouter.get("/modulos/new-badges", doUsuario(async (user, _request, response) => {
  response.json({ modulos: await modulosComSelo(user) });
}, { automatica: true }));

avisosRouter.post("/modulos/:key/visit", doUsuario(async (user, request, response) => {
  if (!isMenuId(request.params.key)) return response.status(404).json({ message: "Módulo não encontrado." });
  await registrarVisita(user.id, request.params.key);
  response.json({ ok: true });
}, { automatica: true }));

// ─── Comunicados (módulo "announcements") ─────────────────────────────────

avisosRouter.get("/comunicados", doUsuario(async (_user, request, response) => {
  if (!await requireMenuPermission(request, response)) return;
  const pagina = parseBody(paginacaoSchema, request.query, response);
  if (pagina) response.json(await historicoDeComunicados({ cursor: pagina.cursor, limit: pagina.limit ?? 20 }));
}));

avisosRouter.get("/comunicados/destinatarios", doUsuario(async (_user, request, response) => {
  if (!await requireMenuPermission(request, response)) return;
  response.json({ usuarios: await destinatariosPossiveis() });
}));

avisosRouter.post("/comunicados", doUsuario(async (user, request, response) => {
  if (!await requireMenuPermission(request, response)) return;
  const dados = parseBody(comunicadoSchema, request.body, response);
  if (!dados) return;
  const autor = { userId: user.id, ipAddress: requestIp(request), userAgent: String(request.headers["user-agent"] ?? "") };
  try {
    response.status(201).json(await publicarComunicado(dados, autor));
  } catch (error) {
    if (!(error instanceof ErroDeComunicado)) throw error;
    response.status(error.status).json({ message: error.message });
  }
}));
