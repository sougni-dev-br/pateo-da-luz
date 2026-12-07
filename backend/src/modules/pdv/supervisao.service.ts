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

/** Quem pode autorizar agora: tem PIN cadastrado, está ativo e tem a permissão. */
export async function listarSupervisores() {
  const comPin = await prisma.pdvSupervisorPin.findMany({ select: { userId: true } });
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

/** Confere o PIN e a permissão do supervisor. Devolve o id de quem autorizou. */
export async function validarSupervisor(autorizacao: Autorizacao | undefined | null, agora = new Date()): Promise<string> {
  if (!autorizacao) throw new ErroDoPdv(403, "Esta ação precisa da autorização de um supervisor.");
  const registro = await prisma.pdvSupervisorPin.findUnique({ where: { userId: autorizacao.supervisorId } });
  if (!registro) throw new ErroDoPdv(403, NEGADO);
  if (registro.bloqueadoAte && registro.bloqueadoAte > agora) {
    throw new ErroDoPdv(423, "PIN bloqueado por excesso de tentativas. Tente de novo em alguns minutos.");
  }
  const confere = /^\d{6}$/.test(autorizacao.pin) && (await bcrypt.compare(autorizacao.pin, registro.pinHash));
  if (!confere) {
    const tentativas = registro.tentativasFalhas + 1;
    const bloqueia = tentativas >= MAX_TENTATIVAS;
    await prisma.pdvSupervisorPin.update({
      where: { userId: registro.userId },
      data: { tentativasFalhas: bloqueia ? 0 : tentativas, bloqueadoAte: bloqueia ? new Date(agora.getTime() + BLOQUEIO_MS) : registro.bloqueadoAte },
    });
    throw new ErroDoPdv(bloqueia ? 423 : 403, bloqueia ? "PIN bloqueado por excesso de tentativas. Tente de novo em alguns minutos." : NEGADO);
  }
  if (!(await podeSupervisionar(registro.userId))) throw new ErroDoPdv(403, "Este supervisor não tem permissão para autorizar.");
  if (registro.tentativasFalhas > 0 || registro.bloqueadoAte) {
    await prisma.pdvSupervisorPin.update({ where: { userId: registro.userId }, data: { tentativasFalhas: 0, bloqueadoAte: null } });
  }
  return registro.userId;
}
