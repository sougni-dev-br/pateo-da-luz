// A ponte dentro do ERP. Único arquivo de pdv/ que importa de security/, avisos/ ou notifications/, ou que lê
// tabelas do ERP. Só chama o que o ERP já tem: nenhuma regra do ERP muda aqui.
import { UserRole } from "@prisma/client";

import { prisma } from "../../../config/database.js";
import { notifyUsers } from "../../avisos/notifications.service.js";
import { sendWhatsAppText } from "../../notifications/whatsapp.service.js";
import {
  getEffectiveModulePermissions, getRoleModulePermissions, type MenuId, type ModulePermissionMap,
} from "../../security/menu-permissions.js";
import { auditLog, getSessionUser, type SessionUser } from "../../security/security-utils.js";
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

  async categoriasAtivas() {
    const categorias = await prisma.dishCategory.findMany({
      where: { isActive: true }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }], select: { id: true, name: true },
    });
    return categorias.map((c) => ({ id: c.id, nome: c.name }));
  },

  async categorias(ids) {
    const categorias = await prisma.dishCategory.findMany({ where: { id: { in: ids } }, orderBy: { name: "asc" }, select: { id: true, name: true } });
    return categorias.map((c) => ({ id: c.id, nome: c.name }));
  },

  async categoriaExiste(id) {
    return Boolean(await prisma.dishCategory.findUnique({ where: { id }, select: { id: true } }));
  },

  async pratoExiste(id) {
    return Boolean(await prisma.dish.findUnique({ where: { id }, select: { id: true } }));
  },

  async produtoExiste(id) {
    return Boolean(await prisma.product.findUnique({ where: { id }, select: { id: true } }));
  },

  async auditarNoErp(registro, db) {
    // O autor do PDV é uma pessoa (R-A1-4). No AuditLog do ERP, `userId` é sempre a conta do ERP ligada a ela (null
    // para pessoa só do PDV), e o id da pessoa vai em `newValue.pessoaDoPdv` quando difere. Assim a cópia do PR (e)
    // não herda id de pessoa como se fosse de usuário.
    const pessoa = registro.userId
      ? await prisma.pdvPessoa.findUnique({ where: { id: registro.userId }, select: { usuarioErpId: true } })
      : null;
    if (!pessoa || pessoa.usuarioErpId === registro.userId) {
      await auditLog(registro, db);
      return;
    }
    const valor = registro.newValue;
    const newValue = valor && typeof valor === "object" && !Array.isArray(valor)
      ? { ...(valor as Record<string, unknown>), pessoaDoPdv: registro.userId }
      : valor === undefined || valor === null ? { pessoaDoPdv: registro.userId } : { valor, pessoaDoPdv: registro.userId };
    await auditLog({ ...registro, userId: pessoa.usuarioErpId, newValue }, db);
  },

  async contarAuditoriaNoErp(acao, janela) {
    return prisma.auditLog.count({ where: { action: acao, createdAt: janela } });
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
