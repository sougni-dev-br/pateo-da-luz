import {
  menuCatalog, permissionActions,
  type MenuId, type ModulePermissionMap, type PermissionAction,
} from "../security/menu-permissions.js";

/** Permissões que não têm tela própria: ganhar uma não é "módulo novo no menu". */
const SEM_TELA: ReadonlySet<MenuId> = new Set<MenuId>(["calendar-values"]);

export type AcoesDoModulo = { menuId: MenuId; acoes: PermissionAction[] };

export type DiferencaDeAcesso = {
  /** Módulos que o usuário passou a ver. */
  liberados: MenuId[];
  /** Ações novas em módulo que ele já via (ou permissão sem tela). */
  concedidos: AcoesDoModulo[];
  /** Módulos que deixou de ver. */
  ocultados: MenuId[];
  /** Ações perdidas em módulo que continua vendo (ou permissão sem tela). */
  reduzidos: AcoesDoModulo[];
};

export function temTelaPropria(menuId: MenuId) {
  return !SEM_TELA.has(menuId);
}

export function compararAcesso(antes: ModulePermissionMap, depois: ModulePermissionMap): DiferencaDeAcesso {
  const diferenca: DiferencaDeAcesso = { liberados: [], concedidos: [], ocultados: [], reduzidos: [] };
  for (const { id } of menuCatalog) {
    const ganhas = permissionActions.filter((acao) => !antes[id][acao] && depois[id][acao]);
    const perdidas = permissionActions.filter((acao) => antes[id][acao] && !depois[id][acao]);
    if (temTelaPropria(id) && ganhas.includes("view")) diferenca.liberados.push(id);
    else if (ganhas.length > 0) diferenca.concedidos.push({ menuId: id, acoes: ganhas });
    if (temTelaPropria(id) && perdidas.includes("view")) diferenca.ocultados.push(id);
    else if (perdidas.length > 0) diferenca.reduzidos.push({ menuId: id, acoes: perdidas });
  }
  return diferenca;
}
