// PIN de supervisor: bcrypt custo 12, 5 erros bloqueiam por 15 min. Quem pode autorizar vem da
// permissão "pdv-supervisao" (aprovar), nunca do cargo. O PIN nunca vai para log nem resposta.
import bcrypt from "bcryptjs";

import { prisma } from "../../config/database.js";
import { userHasPermission } from "../security/menu-permissions.js";
import type { SessionUser } from "../security/security-utils.js";
import { auditLog } from "../security/security-utils.js";
import { ErroDoPdv, type Autor } from "./pdv.erros.js";

export const CUSTO_BCRYPT = 12;
export const MAX_TENTATIVAS = 5;
export const BLOQUEIO_MS = 15 * 60 * 1000;

const PIN_FRACO = new Set(["000000", "111111", "222222", "333333", "444444", "555555", "666666", "777777", "888888", "999999", "123456", "654321", "012345", "543210"]);

const NEGADO = "PIN de supervisor inválido.";
// Hash de um PIN que ninguém tem, só para igualar o tempo quando o supervisor não tem PIN.
const HASH_FALSO = bcrypt.hashSync("x-sem-pin-x", CUSTO_BCRYPT);

async function podeSupervisionar(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, isActive: true } });
  if (!user?.isActive) return false;
  return userHasPermission({ id: user.id, role: user.role as SessionUser["role"] }, "pdv-supervisao", "approve");
}

export async function definirPin(pin: string, autor: Autor) {
  if (!/^\d{6}$/.test(pin)) throw new ErroDoPdv(422, "O PIN deve ter 6 dígitos.");
  if (PIN_FRACO.has(pin)) throw new ErroDoPdv(422, "PIN fácil demais. Evite sequências e números repetidos.");
  if (!(await podeSupervisionar(autor.userId))) throw new ErroDoPdv(403, "Só quem tem a permissão de supervisão do PDV cadastra PIN.");
  const pinHash = await bcrypt.hash(pin, CUSTO_BCRYPT);
  await prisma.pdvSupervisorPin.upsert({
    where: { userId: autor.userId },
    create: { userId: autor.userId, pinHash },
    update: { pinHash, tentativasFalhas: 0, bloqueadoAte: null },
  });
  await auditLog({ userId: autor.userId, action: "PDV_PIN_DEFINIDO", entity: "PdvSupervisorPin", entityId: autor.userId, ipAddress: autor.ipAddress, userAgent: autor.userAgent });
  return { ok: true };
}

/** Quem pode autorizar agora: tem PIN cadastrado, está ativo, tem a permissão e não é quem está operando. */
export async function listarSupervisores(quemOpera: string) {
  const comPin = await prisma.pdvSupervisorPin.findMany({ where: { userId: { not: quemOpera } }, select: { userId: true } });
  const usuarios = await prisma.user.findMany({
    where: { id: { in: comPin.map((p) => p.userId) }, isActive: true },
    select: { id: true, name: true, role: true },
    orderBy: { name: "asc" },
  });
  const permitidos = await Promise.all(usuarios.map(async (u) =>
    (await userHasPermission({ id: u.id, role: u.role as SessionUser["role"] }, "pdv-supervisao", "approve")) ? { id: u.id, nome: u.name } : null));
  return permitidos.filter((u): u is { id: string; nome: string } => u !== null);
}

export async function meuPin(userId: string) {
  const registro = await prisma.pdvSupervisorPin.findUnique({ where: { userId }, select: { atualizadoEm: true } });
  return { cadastrado: Boolean(registro), atualizadoEm: registro?.atualizadoEm ?? null, podeSupervisionar: await podeSupervisionar(userId) };
}

export type Autorizacao = { supervisorId: string; pin: string };

const AUTOAPROVACAO = "Quem autoriza precisa ser outra pessoa, não quem está operando. Chame um supervisor.";

const BLOQUEADO = "PIN bloqueado por excesso de tentativas. Tente de novo em alguns minutos.";

/**
 * Confere o PIN e a permissão do supervisor. Devolve o id de quem autorizou.
 * A tentativa é reservada ANTES do bcrypt, num UPDATE atômico: pedidos simultâneos não passam de
 * MAX_TENTATIVAS por janela (o contador não é lido e regravado), e quem está bloqueado nem chega ao bcrypt.
 */
export async function validarSupervisor(autorizacao: Autorizacao | undefined | null, autor: Autor, agora = new Date()): Promise<string> {
  if (!autorizacao) throw new ErroDoPdv(403, "Esta ação precisa da autorização de um supervisor.");
  // Ninguém aprova a própria ação, nem quem tem a permissão de supervisão. A recusa vem antes do PIN:
  // não gasta tentativa e não revela se o PIN digitado estava certo.
  if (autorizacao.supervisorId === autor.userId) {
    await auditLog({
      userId: autor.userId, action: "PDV_AUTOAPROVACAO_RECUSADA", entity: "PdvSupervisorPin",
      entityId: autorizacao.supervisorId, ipAddress: autor.ipAddress, userAgent: autor.userAgent,
    });
    throw new ErroDoPdv(403, AUTOAPROVACAO);
  }
  const reservada = await prisma.$queryRaw<Array<{ pinHash: string; tentativasFalhas: number }>>`
    UPDATE "PdvSupervisorPin"
       SET "tentativasFalhas" = "tentativasFalhas" + 1
     WHERE "userId" = ${autorizacao.supervisorId}
       AND ("bloqueadoAte" IS NULL OR "bloqueadoAte" <= ${agora})
       AND "tentativasFalhas" < ${MAX_TENTATIVAS}
    RETURNING "pinHash", "tentativasFalhas"`;
  const registro = reservada[0];
  if (!registro) {
    const existe = await prisma.pdvSupervisorPin.findUnique({ where: { userId: autorizacao.supervisorId }, select: { userId: true } });
    if (!existe) {
      // Mesmo custo de quem tem PIN: o tempo de resposta não revela quem tem cadastro.
      await bcrypt.compare(autorizacao.pin, HASH_FALSO);
      throw new ErroDoPdv(403, NEGADO);
    }
    throw new ErroDoPdv(423, BLOQUEADO);
  }
  const confere = /^\d{6}$/.test(autorizacao.pin) && (await bcrypt.compare(autorizacao.pin, registro.pinHash));
  if (!confere) {
    const bloqueia = registro.tentativasFalhas >= MAX_TENTATIVAS;
    if (bloqueia) {
      await prisma.pdvSupervisorPin.update({
        where: { userId: autorizacao.supervisorId },
        data: { tentativasFalhas: 0, bloqueadoAte: new Date(agora.getTime() + BLOQUEIO_MS) },
      });
    }
    await auditLog({
      userId: autor.userId, action: bloqueia ? "PDV_PIN_BLOQUEADO" : "PDV_PIN_FALHA", entity: "PdvSupervisorPin",
      entityId: autorizacao.supervisorId, newValue: { tentativa: registro.tentativasFalhas }, ipAddress: autor.ipAddress, userAgent: autor.userAgent,
    });
    throw new ErroDoPdv(bloqueia ? 423 : 403, bloqueia ? BLOQUEADO : NEGADO);
  }
  await prisma.pdvSupervisorPin.update({ where: { userId: autorizacao.supervisorId }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
  if (!(await podeSupervisionar(autorizacao.supervisorId))) throw new ErroDoPdv(403, "Este supervisor não tem permissão para autorizar.");
  return autorizacao.supervisorId;
}
