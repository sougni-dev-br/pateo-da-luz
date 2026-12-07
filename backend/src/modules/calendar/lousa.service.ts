// Modo Lousa: a resposta é montada aqui, campo a campo. Quem olha a TV não vê valor, quem está
// de folga, prazo nem anotação que não foi marcada para a lousa. Evento de grupo aparece com o
// nome cadastrado no Painel de eventos.
import { anotacoesAdapter } from "./adapters/anotacoes.js";
import { datasAdapter } from "./adapters/datas.js";
import { eventosAdapter } from "./adapters/eventos.js";
import { lerPorte } from "./adapters/folgas.js";
import type { Item, Periodo, PorteDoDia } from "./adapters/tipos.js";
import { diaDaSemana, diasEntre, hojeEmSaoPaulo, somarDias } from "./calendario.datas.js";

export const VISOES_DA_LOUSA = ["semana", "mes"] as const;
export type VisaoDaLousa = (typeof VISOES_DA_LOUSA)[number];

/** O período é escolhido aqui: o código da TV não serve para consultar datas à vontade. */
export function periodoDaLousa(visao: VisaoDaLousa, hoje: string): Periodo {
  if (visao === "semana") {
    const inicio = somarDias(hoje, -diaDaSemana(hoje));
    return { inicio, fim: somarDias(inicio, 6) };
  }
  const primeiro = `${hoje.slice(0, 7)}-01`;
  const doMesSeguinte = `${somarDias(primeiro, 31).slice(0, 7)}-01`;
  const ultimo = somarDias(doMesSeguinte, -1);
  const inicio = somarDias(primeiro, -diaDaSemana(primeiro));
  const fim = somarDias(ultimo, 6 - diaDaSemana(ultimo));
  return { inicio, fim: diasEntre(inicio, fim) < 6 ? somarDias(inicio, 6) : fim };
}

const FONTES = [
  { nome: "Anotações", adaptador: anotacoesAdapter },
  { nome: "Datas", adaptador: datasAdapter },
  { nome: "Painel de eventos", adaptador: eventosAdapter },
];

const paraLousa = ({ origem, tipo, titulo, inicio, fim, diaInteiro, turno, cor, prioridade, status }: Item) =>
  ({ origem, tipo, titulo, inicio, fim, diaInteiro, turno, cor, prioridade, status });

async function tentar<T>(nome: string, acao: () => Promise<T>, vazio: T) {
  try {
    return { valor: await acao(), falha: null };
  } catch (erro) {
    console.error(`[calendario] lousa: falha em ${nome}`, erro);
    return { valor: vazio, falha: nome };
  }
}

export async function montarLousa(visao: VisaoDaLousa, agora = new Date()) {
  const hoje = hojeEmSaoPaulo(agora);
  const periodo = periodoDaLousa(visao, hoje);
  const [fontes, porte] = await Promise.all([
    Promise.all(FONTES.map(({ nome, adaptador }) => tentar<Item[]>(nome, async () => (await adaptador.carregar(periodo, { usuarioId: null, semPrevisao: true })).itens, []))),
    tentar<PorteDoDia[]>("Porte do buffet", () => lerPorte(periodo), []),
  ]);
  const itens = fontes.flatMap((f) => f.valor).filter((i) => !i.sensivel).map(paraLousa)
    .sort((a, b) => a.inicio.localeCompare(b.inicio));
  return {
    visao, ...periodo, hoje, geradoEm: agora.toISOString(), itens, porte: porte.valor,
    falhas: [...fontes, porte].flatMap((f) => (f.falha ? [f.falha] : [])),
  };
}
