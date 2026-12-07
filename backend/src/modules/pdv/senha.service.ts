// Senha do PDV: uma por pessoa, 6 dígitos, bcrypt custo 12. Serve para se identificar no aparelho e, para quem tem a
// permissão de supervisão, para autorizar. 5 erros bloqueiam AQUELA pessoa, e o bloqueio cresce no mesmo dia
// (5, 15, 60 minutos): adivinhar por insistência deixa de compensar. No aparelho há ainda um teto de erros por
// aparelho, para ninguém travar a equipe inteira errando de propósito. A senha nunca vai para log, evento nem resposta.
import { randomUUID } from "node:crypto";

import bcrypt from "bcryptjs";

import { prisma } from "../../config/database.js";
import { userHasPermission, type MenuId, type PermissionAction } from "../security/menu-permissions.js";
import { auditLog, type SessionUser } from "../security/security-utils.js";
import { registrarEvento } from "./evento.service.js";
import { ErroDoPdv, invalido, naoEncontrado, type Autor } from "./pdv.erros.js";

export const CUSTO_BCRYPT = 12;
export const MAX_TENTATIVAS = 5;
/** 1º bloqueio, 2º, 3º em diante, contados nas últimas 24 h ou desde que o gestor liberou. */
export const BLOQUEIOS_MS = [5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000] as const;
const JANELA_BLOQUEIOS_MS = 24 * 60 * 60 * 1000;
export const MAX_ERROS_POR_APARELHO = 10;
export const JANELA_ERROS_APARELHO_MS = 10 * 60 * 1000;

export const SENHA_NEGADA = "Senha do PDV inválida.";
export const SENHA_BLOQUEADA = "Senha bloqueada por excesso de tentativas. Tente de novo em alguns minutos ou chame o gestor.";
export const APARELHO_COM_ERROS = "Erros de senha demais neste aparelho. Espere alguns minutos ou chame o gestor.";

// Hash de uma senha que ninguém tem, só para igualar o tempo quando a pessoa não tem senha.
const HASH_FALSO = bcrypt.hashSync("x-sem-senha-x", CUSTO_BCRYPT);

/** Repetidas, sequências e datas (DDMMAA) são fáceis de adivinhar olhando por cima do ombro. */
export function senhaFraca(senha: string) {
  if (/^(\d)\1{5}$/.test(senha)) return true;
  const passos = [...senha].slice(1).map((d, i) => Number(d) - Number(senha[i]));
  if (passos.every((p) => p === 1) || passos.every((p) => p === -1)) return true;
  if (["123123", "112233", "121212", "101010", "102030", "147258", "159753", "741852"].includes(senha)) return true;
  const dia = Number(senha.slice(0, 2));
  const mes = Number(senha.slice(2, 4));
  return dia >= 1 && dia <= 31 && mes >= 1 && mes <= 12;
}

export async function temPermissao(userId: string, menu: MenuId, acao: PermissionAction) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, isActive: true } });
  if (!user?.isActive) return false;
  return userHasPermission({ id: user.id, role: user.role as SessionUser["role"] }, menu, acao);
}

function validarFormato(senha: string) {
  if (!/^\d{6}$/.test(senha)) throw invalido("A senha do PDV tem 6 dígitos.");
  if (senhaFraca(senha)) throw invalido("Senha fácil demais. Evite números repetidos, sequências e datas.");
}

/**
 * A pessoa define a própria senha. Logada no ERP basta ter "PDV: vender"; no aparelho (troca) precisa da senha atual,
 * conferida antes por quem chama.
 */
export async function definirSenha(senha: string, autor: Autor) {
  validarFormato(senha);
  if (!(await temPermissao(autor.userId, "pdv", "create"))) throw new ErroDoPdv(403, "Só quem usa o PDV define senha do PDV.");
  const senhaHash = await bcrypt.hash(senha, CUSTO_BCRYPT);
  await prisma.$transaction(async (tx) => {
    const antes = await tx.pdvSenha.findUnique({ where: { userId: autor.userId }, select: { ativo: true } });
    if (antes && !antes.ativo) throw new ErroDoPdv(403, "Sua senha do PDV foi bloqueada pelo gestor. Peça para liberar.");
    await tx.pdvSenha.upsert({
      where: { userId: autor.userId },
      create: { userId: autor.userId, senhaHash },
      update: { senhaHash, tentativasFalhas: 0, bloqueadoAte: null },
    });
    await registrarEvento(tx, autor, { chave: `senha:${autor.userId}:${randomUUID()}`, tipo: "SENHA_DEFINIDA" });
  });
  await auditLog({ userId: autor.userId, action: "PDV_SENHA_DEFINIDA", entity: "PdvSenha", entityId: autor.userId, ipAddress: autor.ipAddress, userAgent: autor.userAgent });
  return { ok: true };
}

export async function minhaSenha(userId: string) {
  const registro = await prisma.pdvSenha.findUnique({ where: { userId }, select: { atualizadoEm: true, ativo: true } });
  return {
    cadastrada: Boolean(registro), ativa: registro?.ativo ?? false, atualizadaEm: registro?.atualizadoEm ?? null,
    podeSupervisionar: await temPermissao(userId, "pdv-supervisao", "approve"),
  };
}

/** Quem tentou: no aparelho é a pessoa escolhida na grade; no ERP, quem está operando. */
type Tentativa = { userId: string; senha: string; autor: Autor; agora?: Date };

/**
 * Confere a senha de `userId`. Devolve sem erro quando confere; senão 403 (negada), 423 (bloqueada) ou, no aparelho,
 * 429 (erros demais neste aparelho, sem gastar a vez da pessoa).
 * A tentativa é reservada ANTES do bcrypt, num UPDATE atômico: pedidos simultâneos não passam de MAX_TENTATIVAS,
 * e quem está bloqueado (pelo erro ou pelo gestor) nem chega ao bcrypt.
 */
export function conferirSenha(tentativa: Tentativa) {
  const { aparelhoId } = tentativa.autor;
  if (!aparelhoId) return conferirSemFila(tentativa);
  // Uma conferência por vez em cada aparelho: pedidos simultâneos não leem a mesma contagem e passam do teto juntos.
  const anterior = filaDoAparelho.get(aparelhoId) ?? Promise.resolve();
  const esta = anterior.catch(() => undefined).then(async () => {
    await exigirAparelhoSemExcessoDeErros(aparelhoId, tentativa.agora ?? new Date());
    return conferirSemFila(tentativa);
  });
  const fim = esta.catch(() => undefined);
  filaDoAparelho.set(aparelhoId, fim);
  void fim.then(() => { if (filaDoAparelho.get(aparelhoId) === fim) filaDoAparelho.delete(aparelhoId); });
  return esta;
}

/** Com uma instância do backend (Render), a fila em memória basta; com várias, o teto pode passar por poucas unidades. */
const filaDoAparelho = new Map<string, Promise<unknown>>();

async function conferirSemFila({ userId, senha, autor, agora = new Date() }: Tentativa) {
  const reservada = await prisma.$queryRaw<Array<{ senhaHash: string; tentativasFalhas: number }>>`
    UPDATE "PdvSenha"
       SET "tentativasFalhas" = "tentativasFalhas" + 1
     WHERE "userId" = ${userId}
       AND "ativo" = true
       AND ("bloqueadoAte" IS NULL OR "bloqueadoAte" <= ${agora})
       AND "tentativasFalhas" < ${MAX_TENTATIVAS}
    RETURNING "senhaHash", "tentativasFalhas"`;
  const registro = reservada[0];
  if (!registro) {
    const existe = await prisma.pdvSenha.findUnique({ where: { userId }, select: { ativo: true } });
    if (!existe || !existe.ativo) {
      // Mesmo custo de quem tem senha: o tempo de resposta não revela quem tem cadastro.
      await bcrypt.compare(senha, HASH_FALSO);
      throw new ErroDoPdv(403, SENHA_NEGADA);
    }
    throw new ErroDoPdv(423, SENHA_BLOQUEADA);
  }
  const confere = /^\d{6}$/.test(senha) && (await bcrypt.compare(senha, registro.senhaHash));
  if (confere) {
    await prisma.pdvSenha.update({ where: { userId }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
    return;
  }
  const bloqueia = registro.tentativasFalhas >= MAX_TENTATIVAS;
  const duracao = bloqueia ? await duracaoDoBloqueio(userId, agora) : 0;
  await prisma.$transaction(async (tx) => {
    if (bloqueia) {
      await tx.pdvSenha.update({ where: { userId }, data: { tentativasFalhas: 0, bloqueadoAte: new Date(agora.getTime() + duracao) } });
      // A senha bloqueada derruba na hora a identificação ativa da pessoa nos aparelhos.
      await tx.pdvIdentificacao.updateMany({ where: { operadorId: userId, revogadaEm: null }, data: { revogadaEm: agora, motivoFim: "SENHA_BLOQUEADA" } });
    }
    await registrarEvento(tx, autor, {
      chave: `senha:${userId}:falha:${randomUUID()}`, tipo: bloqueia ? "SENHA_BLOQUEADA" : "SENHA_FALHOU",
      depois: bloqueia
        ? { pessoa: userId, tentativa: registro.tentativasFalhas, automatico: true, minutos: duracao / 60_000 }
        : { pessoa: userId, tentativa: registro.tentativasFalhas },
    });
  });
  await auditLog({
    userId: autor.userId, action: bloqueia ? "PDV_SENHA_BLOQUEADA" : "PDV_SENHA_FALHA", entity: "PdvSenha",
    entityId: userId, newValue: { tentativa: registro.tentativasFalhas }, ipAddress: autor.ipAddress, userAgent: autor.userAgent,
  });
  throw new ErroDoPdv(bloqueia ? 423 : 403, bloqueia ? SENHA_BLOQUEADA : SENHA_NEGADA);
}

/** No aparelho: erros de senha demais (de qualquer pessoa) nos últimos 10 minutos param o aparelho, não as pessoas. */
async function exigirAparelhoSemExcessoDeErros(aparelhoId: string, agora: Date) {
  const erros = await prisma.pdvEvento.count({
    where: { aparelhoId, em: { gte: new Date(agora.getTime() - JANELA_ERROS_APARELHO_MS) }, tipo: { in: ["SENHA_FALHOU", "SENHA_BLOQUEADA"] } },
  });
  if (erros >= MAX_ERROS_POR_APARELHO) throw new ErroDoPdv(429, APARELHO_COM_ERROS);
}

/**
 * Quantos bloqueios automáticos a pessoa já teve (24 h, ou desde que o gestor liberou ou zerou) escolhe a duração
 * deste. O bloqueio manual do gestor não conta. Roda só no 5º erro, e só olha as últimas 24 h.
 */
async function duracaoDoBloqueio(userId: string, agora: Date) {
  const dia = new Date(agora.getTime() - JANELA_BLOQUEIOS_MS);
  const intervencao = await prisma.pdvEvento.findFirst({
    where: { tipo: { in: ["SENHA_LIBERADA", "SENHA_ZERADA"] }, em: { gte: dia }, depois: { path: ["pessoa"], equals: userId } },
    orderBy: { em: "desc" }, select: { em: true },
  });
  const desde = new Date(Math.max(dia.getTime(), intervencao?.em.getTime() ?? 0));
  const anteriores = await prisma.pdvEvento.count({
    where: {
      tipo: "SENHA_BLOQUEADA", em: { gte: desde },
      AND: [{ depois: { path: ["pessoa"], equals: userId } }, { depois: { path: ["automatico"], equals: true } }],
    },
  });
  return BLOQUEIOS_MS[Math.min(anteriores, BLOQUEIOS_MS.length - 1)];
}

// ── Gestão (Cadastros › Pessoas do PDV): "pdv-cadastros" administrar ──────────
async function exigirGestor(autor: Autor) {
  if (!(await temPermissao(autor.userId, "pdv-cadastros", "admin"))) throw new ErroDoPdv(403, "Só quem administra os cadastros do PDV gerencia senhas.");
}

/** Quem pode usar o PDV, se tem senha, se está bloqueado. Nunca devolve o hash. */
export async function pessoasDoPdv(autor: Autor, agora = new Date()) {
  await exigirGestor(autor);
  const usuarios = await prisma.user.findMany({ where: { isActive: true }, select: { id: true, name: true, role: true }, orderBy: { name: "asc" } });
  const senhas = await prisma.pdvSenha.findMany({ select: { userId: true, ativo: true, bloqueadoAte: true, atualizadoEm: true } });
  const lista = await Promise.all(usuarios.map(async (u) => {
    const user = { id: u.id, role: u.role as SessionUser["role"] };
    const [vende, supervisiona] = await Promise.all([userHasPermission(user, "pdv", "create"), userHasPermission(user, "pdv-supervisao", "approve")]);
    if (!vende && !supervisiona) return null;
    const senha = senhas.find((s) => s.userId === u.id);
    return {
      id: u.id, nome: u.name, vende, supervisiona,
      senha: !senha ? "SEM_SENHA" : !senha.ativo ? "BLOQUEADA_PELO_GESTOR" : senha.bloqueadoAte && senha.bloqueadoAte > agora ? "BLOQUEADA_POR_ERROS" : "ATIVA",
      senhaDefinidaEm: senha?.atualizadoEm ?? null,
    };
  }));
  return lista.filter((p) => p !== null);
}

/** Liberar: tira o bloqueio por erros e reativa a bloqueada pelo gestor. Bloquear: a senha deixa de valer. Zerar: a pessoa define outra. */
export async function gerirSenha(userId: string, acao: "liberar" | "bloquear" | "zerar", motivo: string, autor: Autor) {
  await exigirGestor(autor);
  const registro = await prisma.pdvSenha.findUnique({ where: { userId } });
  if (!registro) throw naoEncontrado("Senha do PDV");
  await prisma.$transaction(async (tx) => {
    if (acao === "zerar") {
      // A pessoa fica sem senha até definir outra, logada no ERP. O rastro fica no evento.
      await tx.pdvSenha.delete({ where: { userId } });
    } else {
      await tx.pdvSenha.update({ where: { userId }, data: acao === "liberar" ? { ativo: true, tentativasFalhas: 0, bloqueadoAte: null } : { ativo: false } });
    }
    if (acao !== "liberar") {
      await tx.pdvIdentificacao.updateMany({ where: { operadorId: userId, revogadaEm: null }, data: { revogadaEm: new Date(), motivoFim: "SENHA_BLOQUEADA" } });
    }
    await registrarEvento(tx, autor, {
      chave: `senha:${userId}:${acao}:${randomUUID()}`,
      tipo: acao === "liberar" ? "SENHA_LIBERADA" : acao === "zerar" ? "SENHA_ZERADA" : "SENHA_BLOQUEADA",
      motivo, depois: { pessoa: userId },
    });
  });
  await auditLog({ userId: autor.userId, action: `PDV_SENHA_${acao.toUpperCase()}`, entity: "PdvSenha", entityId: userId, newValue: { motivo }, ipAddress: autor.ipAddress, userAgent: autor.userAgent });
  return { ok: true };
}
