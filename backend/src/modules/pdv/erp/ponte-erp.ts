// A ponte dentro do ERP. Único arquivo de pdv/ que importa de security/, avisos/ ou notifications/, ou que lê
// tabelas do ERP. Só chama o que o ERP já tem: nenhuma regra do ERP muda aqui.
import { UserRole } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { notifyUsers } from "../../avisos/notifications.service.js";
import { sendWhatsAppText } from "../../notifications/whatsapp.service.js";
import {
  getEffectiveModulePermissions, getRoleModulePermissions, type MenuId, type ModulePermissionMap,
} from "../../security/menu-permissions.js";
import { getSessionUser, type SessionUser } from "../../security/security-utils.js";
import { CHAVES_PDV, type ChavePdv, type MapaDePermissoes } from "../permissoes.js";
import type { PonteErp, UsuarioErp } from "./ponte.js";

// As chaves do PDV são as do ERP: se um lado mudar sem o outro, o build quebra aqui.
const menuDoErp = (chave: ChavePdv): MenuId => chave;

/** Só as chaves do PDV do mapa de permissões do ERP. */
const doPdv = (mapa: ModulePermissionMap): MapaDePermissoes =>
  Object.fromEntries(CHAVES_PDV.map((chave) => [chave, { ...mapa[menuDoErp(chave)] }])) as MapaDePermissoes;

const comoUsuario = (u: { id: string; name: string; isActive: boolean }): UsuarioErp => ({ id: u.id, nome: u.name, ativo: u.isActive });
const CAMPOS_USUARIO = { id: true, name: true, isActive: true } as const;

async function papelDoUsuario(id: string) {
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, role: true, isActive: true } });
  return user ? { id: user.id, role: user.role as SessionUser["role"], ativo: user.isActive } : null;
}

export const ponteErp: PonteErp = {
  temErp: true,

  async contaDaSessao(request) {
    const user = await getSessionUser(request);
    return user ? { id: user.id, deveTrocarSenha: Boolean(user.mustChangePassword) } : null;
  },

  async usuarioAtivo(usuarioErpId) {
    const user = await prisma.user.findUnique({ where: { id: usuarioErpId }, select: { isActive: true } });
    return Boolean(user?.isActive);
  },

  async usuario(id) {
    const user = await prisma.user.findUnique({ where: { id }, select: CAMPOS_USUARIO });
    return user ? comoUsuario(user) : null;
  },

  async usuarios(ids, { soAtivos = false } = {}) {
    const users = await prisma.user.findMany({
      where: { id: { in: ids }, ...(soAtivos ? { isActive: true } : {}) }, select: CAMPOS_USUARIO, orderBy: { name: "asc" },
    });
    return users.map(comoUsuario);
  },

  async usuariosAtivos() {
    const users = await prisma.user.findMany({ where: { isActive: true }, select: CAMPOS_USUARIO, orderBy: { name: "asc" } });
    return users.map(comoUsuario);
  },

  async perfisDoErp() {
    return Promise.all(Object.values(UserRole).map(async (perfil) => ({
      perfil, tudo: perfil === "ADMIN", permissoes: doPdv(await getRoleModulePermissions(perfil)),
    })));
  },

  async permissoesDoErp(usuarioErpId) {
    const user = await papelDoUsuario(usuarioErpId);
    return user ? { perfil: user.role, permissoes: doPdv(await getEffectiveModulePermissions(user)) } : null;
  },

  async categoriasDoErp() {
    const categorias = await prisma.dishCategory.findMany({ select: { id: true, name: true, sortOrder: true, isActive: true, parentId: true } });
    const nomes = new Map(categorias.map((c) => [c.id, c.name]));
    // O mesmo nome do preenchimento (§6.2): subcategoria leva o nome do pai, porque o PDV não tem hierarquia.
    return categorias.map((c) => {
      const pai = c.parentId ? nomes.get(c.parentId) : undefined;
      return { id: c.id, nome: pai ? `${pai} › ${c.name}` : c.name, ordem: c.sortOrder, ativa: c.isActive };
    });
  },

  async pratoExiste(id) {
    return Boolean(await prisma.dish.findUnique({ where: { id }, select: { id: true } }));
  },

  async produtoExiste(id) {
    return Boolean(await prisma.product.findUnique({ where: { id }, select: { id: true } }));
  },

  async auditarNoErp(registro) {
    // O mesmo INSERT do auditLog do ERP, mas com o id da PdvAuditoria (D-A1-13): repetir a cópia não duplica, e o
    // preenchimento da A1, rodado de novo, reconhece a linha pelo id.
    await prisma.$executeRaw`
      INSERT INTO "AuditLog" ("id", "createdAt", "userId", "action", "entity", "entityId", "ipAddress", "userAgent", "previousValue", "newValue")
      VALUES (
        ${registro.id}, ${registro.em}, ${registro.userId ?? null}, ${registro.action}, ${registro.entity}, ${registro.entityId ?? null},
        ${registro.ipAddress ?? null}, ${registro.userAgent ?? null},
        CAST(${JSON.stringify(registro.previousValue ?? null)} AS jsonb), CAST(${JSON.stringify(registro.newValue ?? null)} AS jsonb)
      )
      ON CONFLICT ("id") DO NOTHING
    `;
  },

  async avisoJaEnviado(chave) {
    return Boolean(await prisma.notification.findUnique({ where: { dedupeKey: chave }, select: { id: true } }));
  },

  async avisar(aviso) {
    const criado = await prisma.$transaction((tx) => notifyUsers(tx, {
      userIds: [aviso.usuarioErpId], type: "ANNOUNCEMENT", priority: "NORMAL", title: aviso.titulo, body: aviso.texto,
      link: aviso.link, moduleKey: aviso.modulo, createdById: null, dedupeKey: aviso.chave,
    }));
    return Boolean(criado);
  },

  async enviarWhatsApp(destino, texto) {
    const enviado = await sendWhatsAppText(destino, texto);
    if (enviado.ok) return { ok: true };
    return { ok: false, erro: enviado.skipped ? enviado.reason : enviado.error };
  },
};
