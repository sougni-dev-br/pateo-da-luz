import { prisma } from "../../config/database.js";
import { menuCatalog } from "../security/menu-permissions.js";
import { temTelaPropria } from "./diferenca-acesso.js";
import { fotografarAcessos, OPCOES_DA_TRANSACAO } from "./gatilhos.service.js";
import { marcarModulosNovos, notifyUsers } from "./notifications.service.js";
import { avisoDeModuloNovo } from "./textos.js";

const TRAVA = 7_261_207;

/**
 * Roda no boot. Módulo que apareceu no catálogo e já nasce liberado para alguém (pelo padrão do perfil)
 * gera aviso. Na primeira execução só registra o que existe, sem avisar ninguém. Registro e aviso vão na
 * mesma transação: se falhar, o próximo boot tenta de novo.
 */
export async function registrarModulosNovos() {
  return prisma.$transaction(async (tx) => {
    // Duas instâncias subindo juntas não podem registrar o mesmo módulo.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(${TRAVA})`;
    const conhecidos = new Set((await tx.systemModule.findMany()).map((modulo) => modulo.menuId));
    const novos = menuCatalog.map((menu) => menu.id).filter((menuId) => !conhecidos.has(menuId));
    if (novos.length === 0) return [];
    await tx.systemModule.createMany({ data: novos.map((menuId) => ({ menuId })) });
    if (conhecidos.size === 0) return [];

    // ADMIN vê tudo por desenho: um módulo novo não é uma liberação para ele.
    const usuarios = await tx.user.findMany({ where: { isActive: true, role: { not: "ADMIN" } }, select: { id: true } });
    const acessos = await fotografarAcessos(tx, usuarios.map((usuario) => usuario.id));

    for (const menuId of novos.filter(temTelaPropria)) {
      const userIds = [...acessos].filter(([, acesso]) => acesso.permissoes[menuId].view).map(([userId]) => userId);
      if (userIds.length === 0) continue;
      await notifyUsers(tx, { ...avisoDeModuloNovo(menuId), userIds, createdById: null, dedupeKey: `modulo-novo:${menuId}` });
      await marcarModulosNovos(tx, userIds, [menuId]);
    }
    return novos;
  }, OPCOES_DA_TRANSACAO);
}
