import type { AppUser } from "../../api/client";
import { situacaoDeAcesso, type SituacaoKind } from "./situacao";

export type Filtro = "ativos" | "conectado" | "bloqueado" | "nao-entrou" | "inativo";

export const FILTROS: Array<{ id: Filtro; rotulo: string }> = [
  { id: "ativos", rotulo: "Ativos" },
  { id: "conectado", rotulo: "Conectados" },
  { id: "bloqueado", rotulo: "Bloqueados" },
  { id: "nao-entrou", rotulo: "Com problema" },
  { id: "inativo", rotulo: "Inativos" },
];

// Quem precisa de ação aparece primeiro.
const PRIORIDADE: Record<SituacaoKind, number> = { bloqueado: 0, "nao-entrou": 1, conectado: 2, liberado: 2, inativo: 3 };

function noFiltro(kind: SituacaoKind, filtro: Filtro) {
  return filtro === "ativos" ? kind !== "inativo" : kind === filtro;
}

const semAcento = (texto: string) => texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

export function contarPorFiltro(users: AppUser[]) {
  const kinds = users.map((u) => situacaoDeAcesso(u).kind);
  return Object.fromEntries(FILTROS.map(({ id }) => [id, kinds.filter((kind) => noFiltro(kind, id)).length])) as Record<Filtro, number>;
}

export function filtrarUsuarios(users: AppUser[], filtro: Filtro, busca: string) {
  const termo = semAcento(busca.trim());
  return users
    .map((user) => ({ user, situacao: situacaoDeAcesso(user) }))
    // A busca procura em todos, inclusive nos inativos.
    .filter(({ user, situacao }) => termo
      ? semAcento(`${user.name} ${user.email}`).includes(termo)
      : noFiltro(situacao.kind, filtro))
    .sort((a, b) => PRIORIDADE[a.situacao.kind] - PRIORIDADE[b.situacao.kind] || a.user.name.localeCompare(b.user.name, "pt-BR"));
}
