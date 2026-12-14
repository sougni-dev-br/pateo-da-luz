// Aparelho pareado: login próprio do PDV, separado do login do ERP (decisão D7). O gestor gera um código de uso
// único (10 min) no ERP e o digita no aparelho; o aparelho recebe um token longo que não expira, só é revogado.
// O servidor guarda só o SHA-256 do código e do token. O token não abre nenhuma rota do ERP.
import { createHash, randomBytes, randomInt, randomUUID } from "node:crypto";

import { prisma } from "../../config/database.js";
import { registrarEvento } from "./evento.service.js";
import { ErroDoPdv, naoEncontrado, type Autor } from "./pdv.erros.js";
import { devolverTentativaDePareamento, reservarTentativaDePareamento } from "./pareamento.limite.js";
import { temPermissao } from "./senha.service.js";
import { auditar } from "./trilha.service.js";

export const VALIDADE_CODIGO_MS = 10 * 60 * 1000;
/** Prefixo: o token nunca tem o formato de uma sessão do ERP (64 hex ou JWT), então o ERP o recusa de cara. */
export const PREFIXO_TOKEN = "pdvap_";
// Sem 0/O, 1/I/L: o código é lido na tela de um aparelho e digitado em outro.
const ALFABETO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
// Gravar o último uso a cada requisição seria uma escrita por clique; um minuto basta para a tela de Aparelhos.
const INTERVALO_ULTIMO_USO_MS = 60 * 1000;

export const hashDe = (valor: string) => createHash("sha256").update(valor).digest("hex");
export const normalizarCodigo = (codigo: string) => codigo.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** 8 caracteres sem os que se confundem (0/O, 1/I/L). */
export const gerarCodigo = () => Array.from({ length: 8 }, () => ALFABETO[randomInt(ALFABETO.length)]).join("");
/** "ABCD-EFGH": mais fácil de ditar e digitar. */
export const codigoParaMostrar = (codigo: string) => `${codigo.slice(0, 4)}-${codigo.slice(4)}`;

async function exigirGestor(autor: Autor) {
  if (!(await temPermissao(autor.userId, "pdv-cadastros", "admin"))) throw new ErroDoPdv(403, "Só quem administra os cadastros do PDV pareia e revoga aparelhos.");
}

/** Gerar outro código para o mesmo terminal cancela o anterior. O código só aparece nesta resposta. */
export async function gerarPareamento(terminalId: string, autor: Autor, agora = new Date()) {
  await exigirGestor(autor);
  const terminal = await prisma.pdvTerminal.findUnique({ where: { id: terminalId } });
  if (!terminal?.ativo) throw naoEncontrado("Terminal");
  const codigo = gerarCodigo();
  const expiraEm = new Date(agora.getTime() + VALIDADE_CODIGO_MS);
  await prisma.$transaction(async (tx) => {
    await tx.pdvPareamento.updateMany({ where: { terminalId, usadoEm: null, canceladoEm: null }, data: { canceladoEm: agora } });
    const pareamento = await tx.pdvPareamento.create({ data: { terminalId, codigoHash: hashDe(codigo), criadoPorId: autor.userId, expiraEm } });
    await registrarEvento(tx, autor, { chave: `pareamento:${pareamento.id}:gerado`, tipo: "PAREAMENTO_GERADO", terminalId });
  });
  return { codigo: codigoParaMostrar(codigo), expiraEm, terminal: terminal.nome };
}

type Origem = { ip: string | null; navegador: string };

/** Sem login: o código vale como credencial uma vez. Códigos errados demais bloqueiam o pareamento por 10 minutos. */
export async function parear(dados: { codigo: string; nome?: string }, origem: Origem, agora = new Date()) {
  // A tentativa conta antes da consulta: pedidos simultâneos não passam juntos do teto.
  const momento = agora.getTime();
  if (!reservarTentativaDePareamento(origem.ip, momento)) throw new ErroDoPdv(429, "Muitos códigos errados. Espere 10 minutos e peça um código novo ao gestor.");

  const codigo = normalizarCodigo(dados.codigo);
  const pareamento = await prisma.pdvPareamento.findUnique({ where: { codigoHash: hashDe(codigo) }, include: { terminal: true } }).catch((erro) => {
    devolverTentativaDePareamento(origem.ip, momento);
    throw erro;
  });
  const valido = pareamento && !pareamento.usadoEm && !pareamento.canceladoEm && pareamento.expiraEm > agora && pareamento.terminal.ativo;
  if (!pareamento || !valido) {
    const anonimo: Autor = { userId: "", ipAddress: origem.ip, userAgent: origem.navegador, forma: "SENHA_PDV" };
    await registrarEvento(prisma, anonimo, { chave: `pareamento:falha:${randomUUID()}`, tipo: "PAREAMENTO_FALHOU", depois: { ip: origem.ip } });
    throw new ErroDoPdv(403, "Código inválido, vencido ou já usado. Peça um código novo ao gestor.");
  }

  devolverTentativaDePareamento(origem.ip, momento);

  const token = `${PREFIXO_TOKEN}${randomBytes(32).toString("hex")}`;
  const nome = dados.nome?.trim() || pareamento.terminal.nome;
  const aparelho = await prisma.$transaction(async (tx) => {
    // Uso único mesmo com dois aparelhos digitando o mesmo código ao mesmo tempo: só um marca como usado.
    const marcado = await tx.pdvPareamento.updateMany({ where: { id: pareamento.id, usadoEm: null, canceladoEm: null }, data: { usadoEm: agora } });
    if (marcado.count !== 1) throw new ErroDoPdv(403, "Este código acabou de ser usado. Peça um código novo ao gestor.");
    const criado = await tx.pdvAparelho.create({
      data: { terminalId: pareamento.terminalId, nome, tokenHash: hashDe(token), pareadoPorId: pareamento.criadoPorId, ultimoUsoEm: agora, ultimoIp: origem.ip, ultimoNavegador: origem.navegador.slice(0, 300) },
    });
    await tx.pdvPareamento.update({ where: { id: pareamento.id }, data: { aparelhoId: criado.id } });
    // Quem pareou é quem gerou o código: o aparelho não tem pessoa.
    const autor: Autor = { userId: pareamento.criadoPorId, ipAddress: origem.ip, userAgent: origem.navegador, forma: "SENHA_PDV", aparelhoId: criado.id };
    await registrarEvento(tx, autor, { chave: `aparelho:${criado.id}:pareado`, tipo: "APARELHO_PAREADO", terminalId: pareamento.terminalId, depois: { nome } });
    return criado;
  });
  return { token, aparelho: { id: aparelho.id, nome: aparelho.nome }, terminal: { id: pareamento.terminal.id, nome: pareamento.terminal.nome } };
}

export type AparelhoAutenticado = {
  id: string;
  nome: string;
  terminal: { id: string; nome: string; modo: "PESSOAL" | "COMPARTILHADO"; janelaSegundos: number };
};

/** A cada requisição do aparelho. Null: token desconhecido, revogado ou terminal desativado (o aparelho volta a parear). */
export async function autenticarAparelho(token: string, origem: Origem, agora = new Date()): Promise<AparelhoAutenticado | null> {
  if (!token.startsWith(PREFIXO_TOKEN) || !/^[a-f0-9]{64}$/.test(token.slice(PREFIXO_TOKEN.length))) return null;
  const aparelho = await prisma.pdvAparelho.findUnique({ where: { tokenHash: hashDe(token) }, include: { terminal: true } });
  if (!aparelho || aparelho.revogadoEm || !aparelho.terminal.ativo) return null;
  if (!aparelho.ultimoUsoEm || agora.getTime() - aparelho.ultimoUsoEm.getTime() > INTERVALO_ULTIMO_USO_MS || aparelho.ultimoIp !== origem.ip) {
    await prisma.pdvAparelho.update({ where: { id: aparelho.id }, data: { ultimoUsoEm: agora, ultimoIp: origem.ip, ultimoNavegador: origem.navegador.slice(0, 300) } });
  }
  return {
    id: aparelho.id, nome: aparelho.nome,
    terminal: { id: aparelho.terminal.id, nome: aparelho.terminal.nome, modo: aparelho.terminal.modo, janelaSegundos: aparelho.terminal.janelaSegundos },
  };
}

/** Vale na próxima requisição: o aparelho volta para a tela de pareamento. Encerra a sessão e a identificação dele. */
export async function revogarAparelho(aparelhoId: string, motivo: string, autor: Autor, agora = new Date()) {
  await exigirGestor(autor);
  const aparelho = await prisma.pdvAparelho.findUnique({ where: { id: aparelhoId } });
  if (!aparelho) throw naoEncontrado("Aparelho");
  if (aparelho.revogadoEm) return { ok: true };
  await prisma.$transaction(async (tx) => {
    const marcado = await tx.pdvAparelho.updateMany({ where: { id: aparelhoId, revogadoEm: null }, data: { revogadoEm: agora, revogadoPorId: autor.userId, motivoRevogacao: motivo } });
    if (marcado.count !== 1) return;
    await tx.pdvIdentificacao.updateMany({ where: { aparelhoId, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: "APARELHO_REVOGADO" } });
    await tx.pdvSessao.updateMany({ where: { aparelhoId, fechadaEm: null }, data: { fechadaEm: agora } });
    await registrarEvento(tx, { ...autor, aparelhoId }, { chave: `aparelho:${aparelhoId}:revogado`, tipo: "APARELHO_REVOGADO", terminalId: aparelho.terminalId, motivo });
  });
  await auditar(autor, { acao: "PDV_APARELHO_REVOGADO", entidade: "PdvAparelho", entidadeId: aparelhoId, depois: { motivo } });
  return { ok: true };
}

/** Cadastros › Aparelhos. Nunca devolve o hash do token. */
export async function listarAparelhos(autor: Autor) {
  await exigirGestor(autor);
  const aparelhos = await prisma.pdvAparelho.findMany({
    orderBy: [{ revogadoEm: { sort: "desc", nulls: "first" } }, { pareadoEm: "desc" }],
    select: {
      id: true, nome: true, terminalId: true, pareadoEm: true, ultimoUsoEm: true, ultimoIp: true, ultimoNavegador: true,
      revogadoEm: true, motivoRevogacao: true, terminal: { select: { nome: true } },
    },
  });
  return aparelhos.map(({ terminal, ...a }) => ({ ...a, terminal: terminal.nome }));
}
