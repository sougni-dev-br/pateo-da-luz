import { Prisma, type UserRole } from "@prisma/client";

import {
  combinarPermissoes, getModuleOverridesDeUsuarios, getRoleModulePermissions, isMenuId,
  type ModulePermissionMap,
} from "../security/menu-permissions.js";
import { compararAcesso } from "./diferenca-acesso.js";
import { encerrarAvisosDeModulos, marcarModulosNovos, notifyUsers, removerSelos } from "./notifications.service.js";
import { comSalvaguarda } from "./salvaguarda.js";
import { avisoDeTrocaDePerfil, avisosDeMudancaDeAcesso, type ConteudoDoAviso } from "./textos.js";

// Trocar o padrão de um perfil regrava todos os módulos e avisa vários usuários: o limite padrão (5s) é curto.
export const OPCOES_DA_TRANSACAO = { maxWait: 5_000, timeout: 30_000 } as const;

// Uma alteração de acesso por vez: sem isso, duas simultâneas comparam contra o mesmo "antes" e o aviso
// sai repetido ou some.
const TRAVA_DE_ACESSO = 7_261_208;

type Acesso = { role: UserRole; isActive: boolean; permissoes: ModulePermissionMap };
type Retrato = Map<string, Acesso>;

export async function idsAtivosDoPerfil(tx: Prisma.TransactionClient, role: string) {
  const linhas = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "User" WHERE "role" = CAST(${role} AS "UserRole") AND "isActive" = true
  `;
  return linhas.map((linha) => linha.id);
}

export async function fotografarAcessos(tx: Prisma.TransactionClient, userIds: string[]): Promise<Retrato> {
  if (userIds.length === 0) return new Map();
  const usuarios = await tx.$queryRaw<Array<{ id: string; role: UserRole; isActive: boolean }>>`
    SELECT "id", "role"::text AS "role", "isActive" FROM "User" WHERE "id" IN (${Prisma.join(userIds)})
  `;
  const padroes = new Map<UserRole, ModulePermissionMap>();
  for (const role of new Set(usuarios.map((usuario) => usuario.role))) {
    padroes.set(role, await getRoleModulePermissions(role, tx));
  }
  const ajustes = await getModuleOverridesDeUsuarios(usuarios.map((usuario) => usuario.id), tx);
  return new Map(usuarios.map((usuario) => [usuario.id, {
    role: usuario.role,
    isActive: usuario.isActive,
    permissoes: combinarPermissoes(usuario.role, padroes.get(usuario.role) ?? {}, ajustes.get(usuario.id) ?? {}),
  }]));
}

type Mudanca = { userId: string; avisos: ConteudoDoAviso[]; liberados: string[]; ocultados: string[] };

function mudancaDoUsuario(userId: string, anterior: Acesso, atual: Acesso | undefined): Mudanca | null {
  if (!atual || !atual.isActive) return null;
  const diferenca = compararAcesso(anterior.permissoes, atual.permissoes);
  const trocouPerfil = anterior.role !== atual.role;
  const avisos = trocouPerfil ? [avisoDeTrocaDePerfil(atual.role, diferenca)] : avisosDeMudancaDeAcesso(diferenca);
  if (avisos.length === 0) return null;
  // Quem vira ADMIN ganharia selo no menu inteiro: não ajuda a achar nada.
  const liberados = atual.role === "ADMIN" ? [] : diferenca.liberados;
  return { userId, avisos, liberados, ocultados: diferenca.ocultados };
}

/** Usuários com a mesma mudança recebem o mesmo registro de aviso. */
function agruparIguais(mudancas: Mudanca[]) {
  const grupos = new Map<string, Mudanca[]>();
  for (const mudanca of mudancas) {
    const chave = JSON.stringify([mudanca.avisos, mudanca.liberados, mudanca.ocultados]);
    grupos.set(chave, [...(grupos.get(chave) ?? []), mudanca]);
  }
  return [...grupos.values()];
}

async function avisarMudancas(tx: Prisma.TransactionClient, antes: Retrato, autorId: string) {
  const depois = await fotografarAcessos(tx, [...antes.keys()]);
  const mudancas = [...antes]
    .filter(([userId]) => userId !== autorId)
    .map(([userId, anterior]) => mudancaDoUsuario(userId, anterior, depois.get(userId)))
    .filter((mudanca): mudanca is Mudanca => mudanca !== null);

  for (const grupo of agruparIguais(mudancas)) {
    const userIds = grupo.map((mudanca) => mudanca.userId);
    const [{ avisos, liberados, ocultados }] = grupo;
    // Antes de gravar os novos: só os avisos antigos são encerrados.
    await encerrarAvisosDeModulos(tx, userIds, ocultados,
      (userId, chave) => isMenuId(chave) && Boolean(depois.get(userId)?.permissoes[chave].view));
    for (const aviso of avisos) await notifyUsers(tx, { ...aviso, userIds, createdById: autorId });
    await marcarModulosNovos(tx, userIds, liberados);
    await removerSelos(tx, userIds, ocultados);
  }
}

/**
 * Envolve uma alteração de acesso: compara o acesso efetivo antes e depois e avisa quem mudou, na mesma
 * transação. O aviso é efeito colateral: se ele falhar, a alteração é gravada assim mesmo.
 */
export async function observarAcesso<T>(
  tx: Prisma.TransactionClient,
  { selecionar, autorId }: { selecionar: () => Promise<string[]>; autorId: string },
  alterar: () => Promise<T>
): Promise<T> {
  // Fora da salvaguarda: voltar ao ponto salvo soltaria a trava.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${TRAVA_DE_ACESSO}::bigint)`;
  const antes = await comSalvaguarda(tx, "leitura do acesso anterior", async () => fotografarAcessos(tx, await selecionar()));
  const resultado = await alterar();
  if (antes && antes.size > 0) {
    await comSalvaguarda(tx, "aviso de mudança de acesso", () => avisarMudancas(tx, antes, autorId));
  }
  return resultado;
}
