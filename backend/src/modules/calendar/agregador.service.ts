// Junta as fontes do Calendário. Cada camada diz em que estado está: a tela nunca confunde
// "vazio" com "sem permissão", "indisponível" ou "erro".
import { Prisma } from "@prisma/client";

import { getEffectiveModulePermissions, hasModulePermission } from "../security/menu-permissions.js";
import type { SessionUser } from "../security/security-utils.js";
import { anotacoesAdapter } from "./adapters/anotacoes.js";
import { datasAdapter } from "./adapters/datas.js";
import { eventosAdapter } from "./adapters/eventos.js";
import { folgasAdapter } from "./adapters/folgas.js";
import { prazosAdapter } from "./adapters/prazos.js";
import { reservasAdapter } from "./adapters/reservas.js";
import type { Adaptador, Camada, Carga, Item, Periodo } from "./adapters/tipos.js";
import { listarAmbientes } from "./cadastros.service.js";
import { hojeEmSaoPaulo } from "./calendario.datas.js";
import { cruzar } from "./cruzamentos.js";

const ADAPTADORES: Adaptador[] = [anotacoesAdapter, datasAdapter, eventosAdapter, folgasAdapter, reservasAdapter, prazosAdapter];

export type Fonte = { camada: Camada; estado: "ok" | "sem_permissao" | "indisponivel" | "erro"; motivo?: string };
type Resultado = { fonte: Fonte; carga: Carga };

type Permissoes = Awaited<ReturnType<typeof getEffectiveModulePermissions>>;

async function consultar(adaptador: Adaptador, periodo: Periodo, permissoes: Permissoes, usuarioId: string): Promise<Resultado> {
  const { camada, permissao } = adaptador;
  const sem = (estado: Fonte["estado"], motivo: string): Resultado => ({ fonte: { camada, estado, motivo }, carga: { itens: [] } });
  if (adaptador.indisponivel) return sem("indisponivel", adaptador.indisponivel);
  if (permissao && !hasModulePermission(permissoes[permissao], "view")) return sem("sem_permissao", "Você não tem permissão para ver esta informação.");
  try {
    const pode = (menu: keyof Permissoes) => hasModulePermission(permissoes[menu], "view");
    const motivo = adaptador.ressalva?.(pode);
    return { fonte: { camada, estado: "ok", ...(motivo ? { motivo } : {}) }, carga: await adaptador.carregar(periodo, { usuarioId, pode }) };
  } catch (erro) {
    // O detalhe fica no log: pode trazer nomes internos do banco.
    console.error(`[calendario] falha na camada ${camada}`, erro);
    const semTabela = erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === "P2021";
    return semTabela ? sem("indisponivel", "Esta informação ainda não está disponível.") : sem("erro", "Não foi possível carregar esta informação.");
  }
}

/** Quem não trouxe o nome do ambiente (as anotações guardam só o código) ganha aqui. A Lousa não passa por isto. */
async function comNomeDoAmbiente(itens: Item[]): Promise<Item[]> {
  const semNome = (i: Item) => i.ambiente !== null && i.ambienteNome === undefined;
  if (!itens.some(semNome)) return itens;
  try {
    const nomes = new Map((await listarAmbientes()).map((a) => [a.id, a.name]));
    return itens.map((i) => (semNome(i) ? { ...i, ambienteNome: nomes.get(i.ambiente!) ?? null } : i));
  } catch (erro) {
    // Sem o nome o item continua valendo: não se perde o calendário por causa dele.
    console.error("[calendario] falha ao nomear ambientes", erro);
    return itens;
  }
}

export async function agregar(periodo: Periodo, camadas: readonly Camada[], user: Pick<SessionUser, "id" | "role">) {
  const hoje = hojeEmSaoPaulo();
  const permissoes = await getEffectiveModulePermissions(user);
  const resultados = await Promise.all(ADAPTADORES.filter((a) => camadas.includes(a.camada)).map((a) => consultar(a, periodo, permissoes, user.id)));
  const itens = await comNomeDoAmbiente(resultados.flatMap((r) => r.carga.itens).sort((a, b) => a.inicio.localeCompare(b.inicio)));
  return {
    ...periodo,
    hoje,
    fontes: resultados.map((r) => r.fonte),
    itens,
    /** Lotação por dia: ainda sem uso na tela. */
    lotacao: [] as never[],
    previsao: resultados.flatMap((r) => r.carga.previsao ?? []),
    porte: resultados.flatMap((r) => r.carga.porte ?? []),
    // Os alertas só enxergam as camadas consultadas: a tela pede todas e esconde no cliente.
    alertas: cruzar(itens, { ...periodo, hoje }),
  };
}
