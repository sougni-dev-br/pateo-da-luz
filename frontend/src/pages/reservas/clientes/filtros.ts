// Filtros da lista de clientes. O que pode identificar alguém (nome, telefone, tag digitada) fica no
// histórico do navegador; o endereço leva só as escolhas das listas.
import type { BuscaDeClientes, FiltroDaExportacao } from "../../../api/customers";

export const POR_PAGINA = 30;
export const DIAS_SEM_VIR = ["30", "60", "90", "180", "365"] as const;

export type SimOuNao = "" | "sim" | "nao";
export type FiltrosDeClientes = {
  q: string; tag: string; origem: string; mes: string; aceite: SimOuNao; inativo: string; faltas: SimOuNao; pagina: number;
};
export type TextoDaBusca = { q: string; tag: string };

const simOuNao = (v: string | null): SimOuNao => (v === "sim" || v === "nao" ? v : "");
const inteiroEntre = (v: string | null, minimo: number, maximo: number) => {
  const n = Number(v);
  return /^\d+$/.test(v ?? "") && n >= minimo && n <= maximo ? n : null;
};
const textoDe = (estado: unknown, chave: keyof TextoDaBusca) => {
  const valor = (estado as Record<string, unknown> | null)?.[chave];
  return typeof valor === "string" ? valor : "";
};

export function lerFiltros(params: URLSearchParams, estado: unknown): FiltrosDeClientes {
  const inativo = params.get("inativo") ?? "";
  return {
    q: textoDe(estado, "q"),
    tag: textoDe(estado, "tag"),
    origem: (params.get("origem") ?? "").slice(0, 40),
    mes: String(inteiroEntre(params.get("mes"), 1, 12) ?? ""),
    aceite: simOuNao(params.get("aceite")),
    inativo: (DIAS_SEM_VIR as readonly string[]).includes(inativo) ? inativo : "",
    faltas: simOuNao(params.get("faltas")),
    pagina: inteiroEntre(params.get("pagina"), 1, 10_000) ?? 1,
  };
}

export function enderecoDeClientes({ q, tag, pagina, ...escolhas }: FiltrosDeClientes) {
  const params = new URLSearchParams();
  for (const [chave, valor] of Object.entries(escolhas)) if (valor) params.set(chave, valor);
  if (pagina > 1) params.set("pagina", String(pagina));
  return { params, state: { q, tag } };
}

const comoBooleano = (v: SimOuNao) => (v ? v === "sim" : undefined);

export function corpoDaBusca(f: FiltrosDeClientes, podeVerReservas: boolean): BuscaDeClientes {
  const corpo: BuscaDeClientes = {
    q: f.q.trim() || undefined,
    tag: f.tag.trim() || undefined,
    sourceId: f.origem || undefined,
    birthMonth: f.mes ? Number(f.mes) : undefined,
    consent: comoBooleano(f.aceite),
    // Visitas e faltas são dados de Reservas: sem acesso, o servidor recusaria a busca inteira.
    inactiveDays: podeVerReservas && f.inativo ? Number(f.inativo) : undefined,
    withNoShow: podeVerReservas ? comoBooleano(f.faltas) : undefined,
    page: f.pagina,
    pageSize: POR_PAGINA,
  };
  return Object.fromEntries(Object.entries(corpo).filter(([, v]) => v !== undefined)) as BuscaDeClientes;
}

export function corpoDaExportacao(f: FiltrosDeClientes, podeVerReservas: boolean): FiltroDaExportacao {
  const { consent: _consent, page: _page, pageSize: _pageSize, ...filtro } = corpoDaBusca(f, podeVerReservas);
  return filtro;
}

export const temFiltro = ({ pagina: _pagina, ...f }: FiltrosDeClientes) => Object.values(f).some((v) => v.trim() !== "");

const dois = (n: number) => String(n).padStart(2, "0");
export const aniversario = (dia: number | null, mes: number | null, ano: number | null = null) =>
  dia && mes ? [dois(dia), dois(mes), ano].filter(Boolean).join("/") : "";

export const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
