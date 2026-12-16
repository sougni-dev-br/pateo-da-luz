// Quem está lançando no aparelho. A sessão é do aparelho (abre sozinha no turno aberto); a pessoa se identifica com
// nome e senha do PDV. Modo PESSOAL: fica identificada até sair, o turno fechar ou a senha ser bloqueada.
// Modo COMPARTILHADO: vale por uma janela curta, renovada a cada ação. A identificação fica no servidor, então
// "trocar", bloquear a senha ou revogar o aparelho valem na hora.
import { prisma } from "../../config/database.js";
import { ativoEfetivo, pessoa, pessoas } from "./pessoas.service.js";
import type { AparelhoAutenticado } from "./aparelho.service.js";
import { avisoDeSenhaPorCodigo } from "./codigo-senha.service.js";
import { registrarEvento } from "./evento.service.js";
import { conflito, ErroDoPdv, violouUnico, type Autor, type SessaoDoAutor } from "./pdv.erros.js";
import { conferirSenha, temPermissao } from "./senha.service.js";
import { turnoAberto } from "./turno.service.js";

type Origem = { ip: string | null; navegador: string };

const autorDoAparelho = (aparelho: AparelhoAutenticado, origem: Origem, userId = "", sessao: SessaoDoAutor | null = null): Autor => ({
  userId, ipAddress: origem.ip, userAgent: origem.navegador, forma: "SENHA_PDV", contaLogadaId: null, aparelhoId: aparelho.id, sessao,
});

/**
 * A sessão do aparelho no turno aberto; abre se ainda não houver. Null sem turno aberto.
 * O terminal ocupado por uma sessão de outro aparelho ou de alguém logado no ERP devolve 409.
 */
export async function sessaoDoAparelho(aparelho: AparelhoAutenticado, origem: Origem): Promise<SessaoDoAutor | null> {
  const turno = await turnoAberto();
  if (!turno) return null;
  const buscar = () => prisma.pdvSessao.findFirst({ where: { aparelhoId: aparelho.id, turnoId: turno.id, fechadaEm: null } });
  const minha = await buscar();
  if (minha) return { id: minha.id, terminalId: minha.terminalId, turnoId: minha.turnoId };
  const ocupada = await prisma.pdvSessao.findFirst({ where: { terminalId: aparelho.terminal.id, fechadaEm: null } });
  if (ocupada && ocupada.turnoId === turno.id) {
    throw conflito(`O terminal "${aparelho.terminal.nome}" está em uso em outro aparelho ou no ERP. O gestor libera em Turno do caixa › Terminais em uso.`);
  }
  try {
    return await prisma.$transaction(async (tx) => {
      const linhas = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status" FROM "TurnoCaixa" WHERE "id" = ${turno.id} FOR SHARE`;
      if (linhas[0]?.status !== "ABERTO") throw conflito("O turno foi fechado agora há pouco.");
      // Sessão esquecida de um turno já fechado: encerra antes de abrir a nova.
      if (ocupada) await tx.pdvSessao.update({ where: { id: ocupada.id }, data: { fechadaEm: new Date() } });
      const sessao = await tx.pdvSessao.create({ data: { turnoId: turno.id, terminalId: aparelho.terminal.id, aparelhoId: aparelho.id } });
      const daSessao = { id: sessao.id, terminalId: sessao.terminalId, turnoId: sessao.turnoId };
      await registrarEvento(tx, autorDoAparelho(aparelho, origem, "", daSessao), { chave: `sessao:${sessao.id}:aberta`, tipo: "SESSAO_ABERTA" });
      return daSessao;
    });
  } catch (erro) {
    // Duas abas do mesmo aparelho ao mesmo tempo: o índice de "uma sessão aberta por terminal" recusa a segunda.
    if (!violouUnico(erro)) throw erro;
    const depois = await buscar();
    if (depois) return { id: depois.id, terminalId: depois.terminalId, turnoId: depois.turnoId };
    throw erro;
  }
}

/**
 * A grade "Quem está lançando?": quem está ativo, pode vender e tem senha do PDV ativa, e quem ainda não tem senha
 * mas tem um código de cadastro de senha valendo (`cadastrarSenha`: a entrada pede o código). Nunca devolve hash.
 */
export async function pessoasDaGrade(agora = new Date()) {
  const [senhas, codigos, todasAsSenhas] = await Promise.all([
    prisma.pdvSenha.findMany({ where: { ativo: true }, select: { pessoaId: true, bloqueadoAte: true } }),
    prisma.pdvCodigoSenha.findMany({ where: { usadoEm: null, canceladoEm: null, expiraEm: { gt: agora } }, select: { pessoaId: true } }),
    prisma.pdvSenha.findMany({ select: { pessoaId: true } }),
  ]);
  const comSenha = new Set(todasAsSenhas.map((s) => s.pessoaId));
  const aCadastrar = new Set(codigos.map((c) => c.pessoaId).filter((id) => !comSenha.has(id)));
  const usuarios = await pessoas([...senhas.map((s) => s.pessoaId), ...aCadastrar], { soAtivas: true });
  const lista = await Promise.all(usuarios.map(async (u) => {
    if (!(await temPermissao(u.id, "pdv", "create"))) return null;
    const bloqueadoAte = senhas.find((s) => s.pessoaId === u.id)?.bloqueadoAte;
    return { id: u.id, nome: u.nome, bloqueada: Boolean(bloqueadoAte && bloqueadoAte > agora), cadastrarSenha: aCadastrar.has(u.id) };
  }));
  return lista.filter((p) => p !== null);
}

/** Quem pode entrar com a senha no aparelho: administrar os cadastros abre a gestão; ver os relatórios, só o painel. */
export async function gestoresDoAparelho() {
  const senhas = await prisma.pdvSenha.findMany({ where: { ativo: true }, select: { pessoaId: true } });
  const ativas = await pessoas(senhas.map((s) => s.pessoaId), { soAtivas: true });
  const lista = await Promise.all(ativas.map(async (u) => {
    const [cadastros, relatorios] = await Promise.all([temPermissao(u.id, "pdv-cadastros", "admin"), temPermissao(u.id, "pdv-relatorios", "view")]);
    return cadastros || relatorios ? { id: u.id, nome: u.nome, cadastros, relatorios } : null;
  }));
  return lista.filter((p) => p !== null);
}

/** Quem encerra, conta ou confere caixa pelo aparelho (abrir ou conferir o caixa, com senha do PDV ativa). */
export async function fechadoresDoAparelho() {
  const senhas = await prisma.pdvSenha.findMany({ where: { ativo: true }, select: { pessoaId: true } });
  const ativas = await pessoas(senhas.map((s) => s.pessoaId), { soAtivas: true });
  const lista = await Promise.all(ativas.map(async (u) => ((await temPermissao(u.id, "pdv-turno", "create")) || (await temPermissao(u.id, "pdv-turno", "approve")) ? { id: u.id, nome: u.nome } : null)));
  return lista.filter((p) => p !== null);
}

/**
 * Quem pode abrir o turno sem ser gestor (permissão de abrir o caixa, com senha do PDV ativa). A tela só oferece esta
 * entrada quando a loja deixou o atendente abrir; quem decide é a rota.
 */
export async function abridoresDoAparelho() {
  const senhas = await prisma.pdvSenha.findMany({ where: { ativo: true }, select: { pessoaId: true } });
  const ativas = await pessoas(senhas.map((s) => s.pessoaId), { soAtivas: true });
  const lista = await Promise.all(ativas.map(async (u) => ((await temPermissao(u.id, "pdv-turno", "create")) ? { id: u.id, nome: u.nome } : null)));
  return lista.filter((p) => p !== null);
}

export type Identificacao = { operadorId: string; nome: string; expiraEm: Date | null };

async function encerrarAtiva(sessaoId: string, motivo: string, agora: Date) {
  return prisma.pdvIdentificacao.updateMany({ where: { sessaoId, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: motivo } });
}

/**
 * Identificação ativa desta sessão, ou null (ninguém, janela vencida, pessoa desativada, senha bloqueada).
 * `renovar`: no compartilhado, cada ação empurra a janela.
 */
export async function identificacaoAtiva(aparelho: AparelhoAutenticado, sessaoId: string, { renovar = false, agora = new Date() } = {}): Promise<Identificacao | null> {
  const ativa = await prisma.pdvIdentificacao.findFirst({ where: { sessaoId, aparelhoId: aparelho.id, revogadaEm: null } });
  if (!ativa) return null;
  if (ativa.expiraEm && ativa.expiraEm <= agora) {
    await encerrarAtiva(sessaoId, "JANELA", agora);
    return null;
  }
  const [lida, senha] = await Promise.all([
    pessoa(ativa.operadorId),
    prisma.pdvSenha.findUnique({ where: { pessoaId: ativa.operadorId }, select: { ativo: true, bloqueadoAte: true } }),
  ]);
  // Desligada no PDV ou na conta do ERP (D-A1-5): a identificação acaba na próxima ação.
  if (!lida || !(await ativoEfetivo(lida)) || !senha?.ativo || (senha.bloqueadoAte && senha.bloqueadoAte > agora)) {
    await encerrarAtiva(sessaoId, "PESSOA_OU_SENHA_INATIVA", agora);
    return null;
  }
  let expiraEm = ativa.expiraEm;
  if (renovar && aparelho.terminal.modo === "COMPARTILHADO") {
    expiraEm = new Date(agora.getTime() + aparelho.terminal.janelaSegundos * 1000);
    await prisma.pdvIdentificacao.update({ where: { id: ativa.id }, data: { expiraEm } });
  }
  return { operadorId: ativa.operadorId, nome: lida.nome, expiraEm };
}

/** Nome e senha. Troca quem estava identificado antes (o rascunho da tela não se perde: ele fica no aparelho). */
export async function identificar(aparelho: AparelhoAutenticado, sessao: SessaoDoAutor, dados: { operadorId: string; senha: string }, origem: Origem, agora = new Date()) {
  const autor = autorDoAparelho(aparelho, origem, dados.operadorId, sessao);
  const quem = await pessoa(dados.operadorId);
  // Mesma resposta para quem não existe e para quem não pode vender: a grade não vaza quem é quem.
  // `temPermissao` já recusa a pessoa desligada (no PDV ou na conta do ERP).
  if (!quem || !(await temPermissao(dados.operadorId, "pdv", "create"))) throw new ErroDoPdv(403, "Esta pessoa não pode lançar neste PDV.");
  await conferirSenha({ userId: dados.operadorId, senha: dados.senha, autor, agora });
  // Lido antes de gravar esta identificação: depois dela, já não é a primeira.
  const senhaPorCodigo = await avisoDeSenhaPorCodigo(dados.operadorId);
  const expiraEm = aparelho.terminal.modo === "COMPARTILHADO" ? new Date(agora.getTime() + aparelho.terminal.janelaSegundos * 1000) : null;
  await prisma.$transaction(async (tx) => {
    await tx.pdvIdentificacao.updateMany({ where: { sessaoId: sessao.id, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: "TROCA" } });
    const nova = await tx.pdvIdentificacao.create({ data: { sessaoId: sessao.id, aparelhoId: aparelho.id, operadorId: dados.operadorId, expiraEm } });
    await registrarEvento(tx, autor, { chave: `identificacao:${nova.id}`, tipo: "IDENTIFICACAO", depois: { modo: aparelho.terminal.modo } });
  });
  return { operadorId: dados.operadorId, nome: quem.nome, expiraEm, senhaPorCodigo };
}

/** "Sair" (pessoal) ou "trocar" (compartilhado): a identificação acaba na hora. */
export async function sairDoAparelho(aparelho: AparelhoAutenticado, sessao: SessaoDoAutor, origem: Origem, agora = new Date()) {
  const ativa = await prisma.pdvIdentificacao.findFirst({ where: { sessaoId: sessao.id, aparelhoId: aparelho.id, revogadaEm: null } });
  if (!ativa) return { ok: true };
  await prisma.$transaction(async (tx) => {
    const marcada = await tx.pdvIdentificacao.updateMany({ where: { id: ativa.id, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: "SAIR" } });
    if (marcada.count !== 1) return;
    await registrarEvento(tx, autorDoAparelho(aparelho, origem, ativa.operadorId, sessao), { chave: `identificacao:${ativa.id}:fim`, tipo: "IDENTIFICACAO_ENCERRADA" });
  });
  return { ok: true };
}

export { autorDoAparelho };
