// Rotas do aparelho pareado (/pdv-aparelho): login próprio do PDV, fora do login do ERP (decisão D7).
// O token do aparelho só abre estas rotas; o ERP não o reconhece. O aparelho sozinho não faz nada: toda ação
// exige uma pessoa identificada com nome e senha do PDV, e a permissão conferida é a DESSA pessoa, a cada ação.
import { fluxoDeMudancas } from "./aovivo.js";
import { Router, type NextFunction, type Request, type Response } from "express";

import { configuracao, modosDeVenda } from "./turno.service.js";
import { abriuOTurnoEPodeFechar, eu, liberaRota, permissoesConfiguradas, SEM_PERMISSOES, CODIGO_SEM_PERMISSOES } from "./pessoas.service.js";
import { autenticarAparelho, parear, type AparelhoAutenticado } from "./aparelho.service.js";
import { prisma } from "../../config/database.js";
import { abridoresDoAparelho, autorDoAparelho, fechadoresDoAparelho, gestoresDoAparelho, identificacaoAtiva, identificar, pessoasDaGrade, sairDoAparelho, sessaoDoAparelho } from "./identificacao.service.js";
import { usarCodigoDeSenha } from "./codigo-senha.service.js";
import { gestaoDoAparelho } from "./pdv.gestao.js";
import { ErroDoPdv, type SessaoDoAutor } from "./pdv.erros.js";
import { leitura, registrarAtendimento, registrarCaixas, registrarCancelamentos, registrarCupons, responder, validarId, type RequisicaoDoAparelho } from "./pdv.routes.js";
import * as s from "./pdv.schema.js";
import { parseBody } from "../../shared/validate-body.js";
import { conferirSenha, definirSenha } from "./senha.service.js";
import { situacaoDaLoja } from "./situacao.service.js";
import { copiarTrilhaAoTerminar } from "./trilha.service.js";
import { avisarAoTerminar } from "./aovivo.js";

export const pdvAparelhoRouter = Router();
pdvAparelhoRouter.use(copiarTrilhaAoTerminar);
pdvAparelhoRouter.use(avisarAoTerminar);

export type ComAparelho = RequisicaoDoAparelho & { aparelho?: AparelhoAutenticado; sessaoDoAparelho?: SessaoDoAutor | null };

/**
 * O endereço de quem chamou. Do X-Forwarded-For vale a ÚLTIMA entrada, a que o proxy da hospedagem acrescenta: as
 * anteriores vêm do cliente e podem ser inventadas (o limite de pareamento por endereço viraria enfeite).
 */
export function ipDoAparelho(request: Pick<Request, "headers" | "socket">): string | null {
  const encaminhado = String(request.headers["x-forwarded-for"] ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  return encaminhado.at(-1) ?? request.socket?.remoteAddress ?? null;
}

export const origemDe = (request: Request) => ({ ip: ipDoAparelho(request), navegador: String(request.headers["user-agent"] ?? "") });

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
/** Só passa com o token de um aparelho pareado e não revogado; deixa o aparelho na requisição. */
export async function exigirAparelho(request: Request, response: Response, next: NextFunction) {
  const authorization = String(request.headers.authorization ?? "");
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7).trim() : "";
  const aparelho = token ? await autenticarAparelho(token, origemDe(request)) : null;
  if (!aparelho) {
    response.status(401).json(APARELHO_INVALIDO);
    return;
  }
  (request as ComAparelho).aparelho = aparelho;
  next();
}
pdvAparelhoRouter.use(exigirAparelho);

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

/** O que o menu precisa da loja: o que ela usa e quem pode abrir o turno (só lista abridores se a loja deixou). */
async function abertura() {
  const config = await configuracao();
  return {
    modos: modosDeVenda(config),
    quemAbreOTurno: config.quemAbreOTurno,
    abridores: config.quemAbreOTurno === "GESTOR" ? [] : await abridoresDoAparelho(),
  };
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
    // O menu do aparelho mostra só o que a casa usa.
    ...(await abertura()),
    // Sem turno só aparece quem tem um código de primeira senha valendo: é assim que o primeiro gestor entra.
    pessoas: sessao ? await pessoasDaGrade() : (await pessoasDaGrade()).filter((p) => p.cadastrarSenha),
    // Para a gestão no aparelho (nome e senha a cada ação), que vale também sem turno aberto.
    gestores: await gestoresDoAparelho(),
    // "Fechar caixa": vendas encerradas ainda pedem contagem e conferência.
    fechadores: await fechadoresDoAparelho(),
    turnoEmConferencia: (await prisma.turnoCaixa.count({ where: { status: "EM_CONFERENCIA" } })) > 0,
  });
});

/** Internet, fila de notas e nome do restaurante, para a tela antes de alguém se identificar. Só leitura. */
pdvAparelhoRouter.get("/situacao", async (_request, response) => {
  await responder(response, 200, () => situacaoDaLoja());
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

/** A primeira senha sem o ERP: a pessoa, na própria entrada da grade, digita o código do gestor e escolhe a senha. */
pdvAparelhoRouter.post("/codigo-senha", async (request, response) => {
  const req = request as ComAparelho;
  const dados = parseBody(s.usarCodigoSenhaSchema, request.body ?? {}, response);
  if (!dados) return;
  // Cadastrar a senha não depende de turno: com o terminal em uso por outro aparelho segue sem sessão, como a gestão.
  // É o que permite recuperar o acesso quando o aparelho do caixa se perde com o turno aberto.
  let sessao: SessaoDoAutor | null = null;
  try {
    sessao = await sessaoDoAparelho(req.aparelho!, origemDe(request));
  } catch (erro) {
    if (!(erro instanceof ErroDoPdv)) throw erro;
  }
  await responder(response, 200, () => usarCodigoDeSenha(req.aparelho!, sessao, dados, origemDe(request)));
});

// ── Gestão no aparelho, sem o ERP: nome e senha do gestor a cada ação (pdv.gestao.ts) ──
pdvAparelhoRouter.use("/gestao", async (request: Request, response: Response, next: NextFunction) => {
  const req = request as ComAparelho;
  const autor = await gestaoDoAparelho.autenticar(request, response, (gestorId) => autorDoAparelho(req.aparelho!, origemDe(request), gestorId));
  if (!autor) return;
  // A sessão do aparelho só abre depois de o gestor ser conferido: senha errada não deixa sessão aberta no turno.
  let sessao: SessaoDoAutor | null = null;
  try {
    sessao = await sessaoDoAparelho(req.aparelho!, origemDe(request));
  } catch (erro) {
    // Terminal ocupado por outro aparelho: a gestão segue, sem sessão (o turno e os cadastros não dependem dela).
    if (!(erro instanceof ErroDoPdv)) throw erro;
  }
  req.autorDoPdv = { ...autor, sessao };
  next();
}, gestaoDoAparelho.router, (_request: Request, response: Response) => {
  // Sem isto, a rota que a gestão não tem cairia no atendimento abaixo e pediria identificação.
  response.status(404).json({ message: "Esta ação não está na gestão do aparelho." });
});

// O aviso ao vivo não traz dado: basta o aparelho pareado. O painel de quem só vê relatórios não identifica ninguém
// no atendimento e, sem isto, ficaria parado na primeira leitura.
pdvAparelhoRouter.get("/ao-vivo", (request, response) => fluxoDeMudancas(request, response));

// ── Atendimento: pessoa identificada e com a permissão do PDV que a rota pede ──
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
  if (!(await permissoesConfiguradas())) {
    response.status(503).json({ message: SEM_PERMISSOES, code: CODIGO_SEM_PERMISSOES });
    return;
  }
  // A mesma regra de rota do /pdv, aplicada à pessoa identificada.
  if (!(await liberaRota(identificacao.operadorId, `/pdv${request.path}`, request.method)) && !(await abriuOTurnoEPodeFechar(identificacao.operadorId, `/pdv${request.path}`, request.method))) {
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

/** Quem está identificado e o que pode: o Caixa do aparelho usa para mostrar os botões. */
pdvAparelhoRouter.get("/pessoa", leitura((autor) => eu(autor.userId, null)));

registrarAtendimento(pdvAparelhoRouter);
registrarCaixas(pdvAparelhoRouter);
registrarCupons(pdvAparelhoRouter);
registrarCancelamentos(pdvAparelhoRouter);
