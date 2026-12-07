// Rotas do aparelho pareado (/pdv-aparelho): login próprio do PDV, fora do login do ERP (decisão D7).
// O token do aparelho só abre estas rotas; o ERP não o reconhece. O aparelho sozinho não faz nada: toda ação
// exige uma pessoa identificada com nome e senha do PDV, e a permissão conferida é a DESSA pessoa, a cada ação.
import { Router, type NextFunction, type Request, type Response } from "express";

import { getEffectiveModulePermissions, permissaoQueLibera, resolvePermissionContext } from "../security/menu-permissions.js";
import { type SessionUser } from "../security/security-utils.js";
import { prisma } from "../../config/database.js";
import { autenticarAparelho, parear, type AparelhoAutenticado } from "./aparelho.service.js";
import { autorDoAparelho, identificacaoAtiva, identificar, pessoasDaGrade, sairDoAparelho, sessaoDoAparelho } from "./identificacao.service.js";
import { ErroDoPdv, type SessaoDoAutor } from "./pdv.erros.js";
import { registrarAtendimento, registrarCaixas, responder, validarId, type RequisicaoDoAparelho } from "./pdv.routes.js";
import * as s from "./pdv.schema.js";
import { parseBody } from "../../shared/validate-body.js";
import { conferirSenha, definirSenha } from "./senha.service.js";

export const pdvAparelhoRouter = Router();

type ComAparelho = RequisicaoDoAparelho & { aparelho?: AparelhoAutenticado; sessaoDoAparelho?: SessaoDoAutor | null };

/**
 * O endereço de quem chamou. Do X-Forwarded-For vale a ÚLTIMA entrada, a que o proxy da hospedagem acrescenta: as
 * anteriores vêm do cliente e podem ser inventadas (o limite de pareamento por endereço viraria enfeite).
 */
export function ipDoAparelho(request: Pick<Request, "headers" | "socket">): string | null {
  const encaminhado = String(request.headers["x-forwarded-for"] ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  return encaminhado.at(-1) ?? request.socket?.remoteAddress ?? null;
}

const origemDe = (request: Request) => ({ ip: ipDoAparelho(request), navegador: String(request.headers["user-agent"] ?? "") });

/** Respostas que a tela do aparelho trata por código: volta a parear, ou pede nome e senha sem perder o rascunho. */
const APARELHO_INVALIDO = { code: "APARELHO_INVALIDO", message: "Este aparelho não está pareado ou foi revogado. Peça um código ao gestor." };
const IDENTIFICACAO_NECESSARIA = { code: "IDENTIFICACAO_NECESSARIA", message: "Toque no seu nome e digite a sua senha do PDV." };

// ── Pareamento: sem token, o código de uso único é a credencial ─────────────────
pdvAparelhoRouter.post("/parear", async (request, response) => {
  const dados = parseBody(s.parearSchema, request.body ?? {}, response);
  if (!dados) return;
  await responder(response, 201, () => parear(dados, origemDe(request)));
});

// ── Daqui em diante, só com o token do aparelho ────────────────────────────────
pdvAparelhoRouter.use(async (request: Request, response: Response, next: NextFunction) => {
  const authorization = String(request.headers.authorization ?? "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const aparelho = token ? await autenticarAparelho(token, origemDe(request)) : null;
  if (!aparelho) {
    response.status(401).json(APARELHO_INVALIDO);
    return;
  }
  (request as ComAparelho).aparelho = aparelho;
  next();
});

/** A sessão do aparelho no turno aberto (abre sozinha). 409 se o terminal estiver em uso em outro lugar. */
async function sessaoOuErro(request: ComAparelho, response: Response) {
  try {
    return await sessaoDoAparelho(request.aparelho!, origemDe(request));
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
    response.status(erro.status).json({ message: erro.message });
    return undefined;
  }
}

/** A tela do aparelho: quem é, em que terminal, se há turno, quem está identificado e a grade de nomes. */
pdvAparelhoRouter.get("/eu", async (request, response) => {
  const req = request as ComAparelho;
  const aparelho = req.aparelho!;
  let sessao: SessaoDoAutor | null = null;
  let ocupado: string | null = null;
  try {
    sessao = await sessaoDoAparelho(aparelho, origemDe(request));
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
    ocupado = erro.message;
  }
  const identificacao = sessao ? await identificacaoAtiva(aparelho, sessao.id) : null;
  response.json({
    aparelho: { id: aparelho.id, nome: aparelho.nome },
    terminal: aparelho.terminal,
    turnoAberto: Boolean(sessao) || Boolean(ocupado),
    ocupado,
    identificacao,
    pessoas: sessao ? await pessoasDaGrade() : [],
  });
});

pdvAparelhoRouter.post("/identificar", async (request, response) => {
  const req = request as ComAparelho;
  const dados = parseBody(s.identificarSchema, request.body ?? {}, response);
  if (!dados) return;
  const sessao = await sessaoOuErro(req, response);
  if (sessao === undefined) return;
  if (!sessao) {
    response.status(409).json({ message: "O caixa ainda não foi aberto. Peça ao gestor para abrir o turno." });
    return;
  }
  await responder(response, 200, () => identificar(req.aparelho!, sessao, dados, origemDe(request)));
});

pdvAparelhoRouter.post("/sair", async (request, response) => {
  const req = request as ComAparelho;
  const sessao = await sessaoOuErro(req, response);
  if (sessao === undefined) return;
  await responder(response, 200, async () => (sessao ? sairDoAparelho(req.aparelho!, sessao, origemDe(request)) : { ok: true }));
});

// ── Atendimento: pessoa identificada e com a permissão da rota equivalente do ERP ──
pdvAparelhoRouter.use(async (request: Request, response: Response, next: NextFunction) => {
  const req = request as ComAparelho;
  const aparelho = req.aparelho!;
  const sessao = await sessaoOuErro(req, response);
  if (sessao === undefined) return;
  if (!sessao) {
    response.status(409).json({ code: "SEM_TURNO", message: "O caixa ainda não foi aberto. Peça ao gestor para abrir o turno." });
    return;
  }
  const leitura = request.method === "GET" || request.method === "HEAD";
  // No compartilhado, cada ação (não as consultas automáticas da tela) empurra a janela.
  const identificacao = await identificacaoAtiva(aparelho, sessao.id, { renovar: !leitura });
  if (!identificacao) {
    response.status(428).json(IDENTIFICACAO_NECESSARIA);
    return;
  }
  // A mesma regra de módulo e ação do /pdv do ERP, aplicada à pessoa identificada.
  const contexto = await resolvePermissionContext({ path: `/pdv${request.path}`, method: request.method } as Request);
  const pessoa = await prisma.user.findUnique({ where: { id: identificacao.operadorId }, select: { id: true, role: true } });
  const permissoes = pessoa ? await getEffectiveModulePermissions({ id: pessoa.id, role: pessoa.role as SessionUser["role"] }) : null;
  if (!contexto || !permissoes || !permissaoQueLibera(permissoes, contexto)) {
    response.status(403).json({ message: `${identificacao.nome} não tem permissão para esta ação no PDV.` });
    return;
  }
  req.autorDoPdv = autorDoAparelho(aparelho, origemDe(request), identificacao.operadorId, sessao);
  next();
});

pdvAparelhoRouter.param("id", validarId);

/** Trocar a própria senha no aparelho, com a senha atual. (Definir a primeira só logado no ERP.) */
pdvAparelhoRouter.post("/senha", async (request, response) => {
  const req = request as ComAparelho;
  const dados = parseBody(s.trocarSenhaSchema, request.body ?? {}, response);
  if (!dados) return;
  const autor = req.autorDoPdv!;
  await responder(response, 200, async () => {
    await conferirSenha({ userId: autor.userId, senha: dados.atual, autor });
    return definirSenha(dados.nova, autor);
  });
});

registrarAtendimento(pdvAparelhoRouter);
registrarCaixas(pdvAparelhoRouter);
