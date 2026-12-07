// Autorização de supervisor com a senha do PDV de quem autoriza. Quem pode autorizar vem da permissão
// "pdv-supervisao" (aprovar), nunca do cargo nem da senha. Quem fez a ação nunca autoriza a própria ação.
import { prisma } from "../../config/database.js";
import { auditLog } from "../security/security-utils.js";
import { ErroDoPdv, type Autor } from "./pdv.erros.js";
import { conferirSenha, temPermissao } from "./senha.service.js";

/** `pin` é a senha do PDV de quem autoriza (o nome do campo ficou da Fase 1). */
export type Autorizacao = { supervisorId: string; pin: string };

const AUTOAPROVACAO = "Quem autoriza precisa ser outra pessoa, não quem fez a ação. Chame um supervisor.";

/** Quem pode autorizar agora: tem senha ativa, está ativo, tem a permissão e não é quem está operando. */
export async function listarSupervisores(quemOpera: string) {
  const comSenha = await prisma.pdvSenha.findMany({ where: { userId: { not: quemOpera }, ativo: true }, select: { userId: true } });
  const usuarios = await prisma.user.findMany({
    where: { id: { in: comSenha.map((p) => p.userId) }, isActive: true },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const permitidos = await Promise.all(usuarios.map(async (u) => ((await temPermissao(u.id, "pdv-supervisao", "approve")) ? { id: u.id, nome: u.name } : null)));
  return permitidos.filter((u): u is { id: string; nome: string } => u !== null);
}

/** Confere a senha e a permissão do supervisor. Devolve o id de quem autorizou. */
export async function validarSupervisor(autorizacao: Autorizacao | undefined | null, autor: Autor, agora = new Date()): Promise<string> {
  if (!autorizacao) throw new ErroDoPdv(403, "Esta ação precisa da autorização de um supervisor.");
  // A recusa vem antes da senha: não gasta tentativa e não revela se a senha digitada estava certa.
  // Vale para quem fez a ação (a pessoa identificada no aparelho) e para a conta logada no ERP.
  if (autorizacao.supervisorId === autor.userId || autorizacao.supervisorId === autor.contaLogadaId) {
    await auditLog({
      userId: autor.userId, action: "PDV_AUTOAPROVACAO_RECUSADA", entity: "PdvSenha",
      entityId: autorizacao.supervisorId, ipAddress: autor.ipAddress, userAgent: autor.userAgent,
    });
    throw new ErroDoPdv(403, AUTOAPROVACAO);
  }
  await conferirSenha({ userId: autorizacao.supervisorId, senha: autorizacao.pin, autor, agora });
  if (!(await temPermissao(autorizacao.supervisorId, "pdv-supervisao", "approve"))) throw new ErroDoPdv(403, "Esta pessoa não tem permissão para autorizar.");
  return autorizacao.supervisorId;
}
