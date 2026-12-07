import type { NotificationPriority, NotificationType } from "@prisma/client";

import { menuCatalog, type MenuId, type PermissionAction } from "../security/menu-permissions.js";
import type { UserRole } from "../security/security-utils.js";
import { temTelaPropria, type AcoesDoModulo, type DiferencaDeAcesso } from "./diferenca-acesso.js";

export type ConteudoDoAviso = {
  type: NotificationType;
  priority: NotificationPriority;
  title: string;
  body: string;
  link: string | null;
  moduleKey: string | null;
  /** Todos os módulos citados, quando são mais de um; sem isto, vale o `moduleKey`. */
  moduleKeys?: string[];
};

const MAXIMO_NA_LISTA = 6;

const ACOES: Record<PermissionAction, string> = {
  view: "ver", create: "criar", edit: "editar", delete: "excluir", approve: "aprovar", admin: "administrar",
};

// Os mesmos nomes da tela de Usuários.
const PERFIS: Record<UserRole, string> = {
  ADMIN: "Administrador geral", GESTAO_COMPLETA: "Gestão completa", ESTOQUISTA: "Estoque e compras", VISUALIZACAO: "Somente consulta",
};

function nomeDoModulo(menuId: MenuId) {
  return menuCatalog.find((menu) => menu.id === menuId)?.label ?? menuId;
}

function lista(itens: string[], separador = ", ") {
  const visiveis = itens.slice(0, MAXIMO_NA_LISTA).join(separador);
  const restantes = itens.length - MAXIMO_NA_LISTA;
  return restantes > 0 ? `${visiveis} e mais ${restantes}` : visiveis;
}

const modulos = (ids: MenuId[]) => lista(ids.map(nomeDoModulo));
const acoes = (itens: AcoesDoModulo[]) =>
  lista(itens.map((item) => `${nomeDoModulo(item.menuId)} (${item.acoes.map((acao) => ACOES[acao]).join(", ")})`), "; ");

/** Rota que a tela resolve para o endereço do módulo: o mapa de telas fica só no frontend. */
export const linkDoModulo = (menuId: MenuId) => `/modulo/${menuId}`;

export function avisosDeMudancaDeAcesso({ liberados, concedidos, ocultados, reduzidos }: DiferencaDeAcesso): ConteudoDoAviso[] {
  const avisos: ConteudoDoAviso[] = [];
  if (liberados.length > 0) {
    avisos.push({
      type: "MODULE_RELEASED",
      priority: "CRITICAL",
      title: liberados.length === 1 ? "Novo módulo liberado" : `${liberados.length} novos módulos liberados`,
      body: `O administrador liberou para você: ${modulos(liberados)}.`,
      link: linkDoModulo(liberados[0]),
      moduleKey: liberados[0],
      moduleKeys: liberados,
    });
  }
  if (concedidos.length > 0) {
    // Permissão sem tela própria não tem para onde levar.
    const destino = concedidos.find((item) => temTelaPropria(item.menuId))?.menuId ?? null;
    avisos.push({
      type: "PERMISSION_GRANTED",
      priority: "HIGHLIGHT",
      title: "Nova permissão para você",
      body: `O administrador ampliou o seu acesso: ${acoes(concedidos)}.`,
      link: destino ? linkDoModulo(destino) : null,
      moduleKey: destino,
      moduleKeys: concedidos.map((item) => item.menuId),
    });
  }
  if (ocultados.length > 0 || reduzidos.length > 0) {
    const partes = [
      ocultados.length > 0 ? `Módulos que saíram do seu acesso: ${modulos(ocultados)}.` : "",
      reduzidos.length > 0 ? `Ações que saíram do seu acesso: ${acoes(reduzidos)}.` : "",
    ];
    // Sem link: levaria a uma tela que o usuário não abre mais.
    avisos.push({
      type: "PERMISSION_REVOKED",
      priority: "NORMAL",
      title: "Seu acesso foi atualizado",
      body: partes.filter(Boolean).join(" "),
      link: null,
      moduleKey: null,
    });
  }
  return avisos;
}

export function avisoDeTrocaDePerfil(perfil: UserRole, diferenca: DiferencaDeAcesso): ConteudoDoAviso {
  const viraAdmin = perfil === "ADMIN";
  const destino = viraAdmin ? null : diferenca.liberados[0] ?? null;
  const partes = [`O administrador alterou o seu perfil para ${PERFIS[perfil]}.`];
  if (viraAdmin) partes.push("Você passa a ter acesso a todos os módulos.");
  else {
    if (diferenca.liberados.length > 0) partes.push(`Módulos liberados: ${modulos(diferenca.liberados)}.`);
    if (diferenca.ocultados.length > 0) partes.push(`Módulos que saíram do seu acesso: ${modulos(diferenca.ocultados)}.`);
    if (diferenca.concedidos.length > 0) partes.push(`Ações novas: ${acoes(diferenca.concedidos)}.`);
    if (diferenca.reduzidos.length > 0) partes.push(`Ações que saíram do seu acesso: ${acoes(diferenca.reduzidos)}.`);
  }
  return {
    type: "PROFILE_CHANGED",
    priority: "HIGHLIGHT",
    title: "Seu perfil de acesso mudou",
    body: partes.join(" "),
    link: destino ? linkDoModulo(destino) : null,
    moduleKey: destino,
    moduleKeys: viraAdmin ? [] : diferenca.liberados,
  };
}

export function avisoDeModuloNovo(menuId: MenuId): ConteudoDoAviso {
  return {
    type: "MODULE_RELEASED",
    priority: "CRITICAL",
    title: "Novo módulo no sistema",
    body: `O módulo ${nomeDoModulo(menuId)} foi liberado para você.`,
    link: linkDoModulo(menuId),
    moduleKey: menuId,
  };
}
