import type { AppUser } from "../../api/client";
import { situacaoDeAcesso, type Situacao } from "./situacao";

export type Filtro = "ativos" | "conectado" | "bloqueado" | "nao-entrou" | "inativo";

export const FILTROS: Array<{ id: Filtro; rotulo: string }> = [
  { id: "ativos", rotulo: "Ativos" },
  { id: "conectado", rotulo: "Conectados" },
  { id: "bloqueado", rotulo: "Bloqueados" },
  { id: "nao-entrou", rotulo: "Com problema" },
  { id: "inativo", rotulo: "Inativos" },
];

// Quem precisa de ação aparece primeiro.
const PRIORIDADE: Record<Situacao["kind"], number> = { bloqueado: 0, "nao-entrou": 1, conectado: 2, liberado: 2, inativo: 3 };

// Sem administrar usuários o servidor não informa conexão nem tentativas: o filtro ficaria sempre zerado.
const SO_PARA_QUEM_ADMINISTRA: Filtro[] = ["conectado", "nao-entrou"];

export function filtrosVisiveis(administra: boolean) {
  return FILTROS.filter(({ id }) => administra || !SO_PARA_QUEM_ADMINISTRA.includes(id));
}

function noFiltro({ kind, alerta }: Situacao, filtro: Filtro) {
  if (filtro === "ativos") return kind !== "inativo";
  return kind === filtro || (filtro === "nao-entrou" && Boolean(alerta));
}

const semAcento = (texto: string) => texto.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

const prioridade = (s: Situacao) => (s.alerta ? PRIORIDADE["nao-entrou"] : PRIORIDADE[s.kind]);

export function contarPorFiltro(users: AppUser[]) {
  const situacoes = users.map((u) => situacaoDeAcesso(u));
  return Object.fromEntries(FILTROS.map(({ id }) => [id, situacoes.filter((s) => noFiltro(s, id)).length])) as Record<Filtro, number>;
}

export function filtrarUsuarios(users: AppUser[], filtro: Filtro, busca: string) {
  const termo = semAcento(busca.trim());
  return users
    .map((user) => ({ user, situacao: situacaoDeAcesso(user) }))
    // A busca procura em todos, inclusive nos inativos.
    .filter(({ user, situacao }) => termo
      ? semAcento(`${user.name} ${user.email}`).includes(termo)
      : noFiltro(situacao, filtro))
    // Conectado com tentativa de fora pede atenção como quem não conseguiu entrar.
    .sort((a, b) => prioridade(a.situacao) - prioridade(b.situacao) || a.user.name.localeCompare(b.user.name, "pt-BR"));
}
