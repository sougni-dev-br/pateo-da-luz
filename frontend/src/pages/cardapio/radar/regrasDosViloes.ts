// Regras da aba Vilões que não dependem do React: filtro, ordem, resumo e leitura do endereço.
import type { CanalDosViloes, ClasseDoInsumo, InsumoVilao, PratoVilao } from "../../../api/client";
import { ehCanal } from "./canaisDosViloes";

export type Visao = "insumos" | "pratos";
export const ehVisao = (v: string | null): v is Visao => v === "insumos" || v === "pratos";

export type FiltroDeClasse = ClasseDoInsumo | "TODOS";
export type OrdemDosInsumos = "efeito" | "gasto" | "nome";
export type OrdemDosPratos = "acima" | "cmv" | "alta" | "margem" | "nome";

export type FiltroDosViloes = {
  canal: CanalDosViloes;
  visao: Visao;
  classe: FiltroDeClasse;
  busca: string;
  ordemInsumos: OrdemDosInsumos;
  ordemPratos: OrdemDosPratos;
};

export const FILTRO_INICIAL_DOS_VILOES: FiltroDosViloes = { canal: "salao", visao: "insumos", classe: "TODOS", busca: "", ordemInsumos: "efeito", ordemPratos: "acima" };

export const ORDENS_DOS_INSUMOS: Array<{ value: OrdemDosInsumos; label: string }> = [
  { value: "efeito", label: "Quem mais encareceu os pratos" },
  { value: "gasto", label: "Maior gasto no mês" },
  { value: "nome", label: "Nome (A–Z)" },
];

export const ORDENS_DOS_PRATOS: Array<{ value: OrdemDosPratos; label: string }> = [
  { value: "acima", label: "Mais acima do CMV médio" },
  { value: "cmv", label: "Maior CMV" },
  { value: "alta", label: "CMV que mais subiu" },
  { value: "margem", label: "Maior margem no mês" },
  { value: "nome", label: "Nome (A–Z)" },
];

export const ROTULO_DA_CLASSE: Record<ClasseDoInsumo, string> = {
  VILAO: "Vilão",
  HEROI: "Herói",
  CARO_ESTAVEL: "Caro e estável",
  NEUTRO: "Sem destaque",
};

/** Título dos cartões: o plural não sai de um "s" no fim ("Vilão" → "Vilões"). */
export const TITULO_DO_CARTAO: Record<Exclude<ClasseDoInsumo, "NEUTRO">, string> = {
  VILAO: "Vilões",
  HEROI: "Heróis",
  CARO_ESTAVEL: "Caros e estáveis",
};

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const nomeContem = (nome: string, busca: string) => !busca || semAcento(nome).includes(busca);

// Efeito null (sem histórico de preço) vai sempre ao fim, em qualquer ordem que dependa dele.
const porNumeroOpcional = (a: number | null, b: number | null, maiorPrimeiro = true) => {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return maiorPrimeiro ? b - a : a - b;
};

const ORDENADORES_DE_INSUMOS: Record<OrdemDosInsumos, (a: InsumoVilao, b: InsumoVilao) => number> = {
  efeito: (a, b) => porNumeroOpcional(a.efeitoNoMes, b.efeitoNoMes) || b.gastoNoMes - a.gastoNoMes,
  gasto: (a, b) => b.gastoNoMes - a.gastoNoMes,
  nome: (a, b) => a.name.localeCompare(b.name, "pt-BR"),
};

const ORDENADORES_DE_PRATOS: Record<OrdemDosPratos, (a: PratoVilao, b: PratoVilao) => number> = {
  acima: (a, b) => b.acimaDaMediaNoMes - a.acimaDaMediaNoMes,
  cmv: (a, b) => b.cmvPct - a.cmvPct,
  alta: (a, b) => porNumeroOpcional(a.deltaCmvPontos, b.deltaCmvPontos),
  margem: (a, b) => b.margemNoMes - a.margemNoMes,
  nome: (a, b) => a.name.localeCompare(b.name, "pt-BR"),
};

export function filtrarInsumos(insumos: InsumoVilao[], filtro: FiltroDosViloes): InsumoVilao[] {
  const busca = semAcento(filtro.busca.trim());
  return insumos
    .filter((i) => (filtro.classe === "TODOS" || i.classe === filtro.classe) && nomeContem(i.name, busca))
    .sort(ORDENADORES_DE_INSUMOS[filtro.ordemInsumos]);
}

export function filtrarPratos(pratos: PratoVilao[], filtro: FiltroDosViloes): PratoVilao[] {
  const busca = semAcento(filtro.busca.trim());
  return pratos.filter((p) => nomeContem(p.name, busca)).sort(ORDENADORES_DE_PRATOS[filtro.ordemPratos]);
}

export function contarPorClasse(insumos: InsumoVilao[]): Record<FiltroDeClasse, number> {
  const conta = (c: ClasseDoInsumo) => insumos.filter((i) => i.classe === c).length;
  return { TODOS: insumos.length, VILAO: conta("VILAO"), HEROI: conta("HEROI"), CARO_ESTAVEL: conta("CARO_ESTAVEL"), NEUTRO: conta("NEUTRO") };
}

/** Soma o que a variação de preço custou (+) e poupou (−) dos insumos de cada classe; ignora quem não tem histórico. */
export function resumirInsumos(insumos: InsumoVilao[]) {
  const efeito = (classe: ClasseDoInsumo) => insumos.filter((i) => i.classe === classe).reduce((s, i) => s + (i.efeitoNoMes ?? 0), 0);
  const contagem = contarPorClasse(insumos);
  return {
    viloes: contagem.VILAO,
    herois: contagem.HEROI,
    carosEstaveis: contagem.CARO_ESTAVEL,
    custoDosViloes: efeito("VILAO"),
    ganhoDosHerois: -efeito("HEROI"),
    gastoDosCarosEstaveis: insumos.filter((i) => i.classe === "CARO_ESTAVEL").reduce((s, i) => s + i.gastoNoMes, 0),
    /** Tudo o que a alta de preço custou nos pratos, de qualquer insumo que subiu (não só os "vilões"). */
    custoDeTodasAsAltas: insumos.filter((i) => i.situacao === "SUBIU").reduce((s, i) => s + Math.max(0, i.efeitoNoMes ?? 0), 0),
  };
}

/** Prato "com CMV em alta": a diferença que a tela mostra (inteira) é de 1 ponto ou mais. */
export const subiuCmv = (p: PratoVilao) => p.deltaCmvPontos != null && Math.round(p.deltaCmvPontos) >= 1;

export function resumirPratos(pratos: PratoVilao[]) {
  const acima = pratos.filter((p) => p.acimaDaMediaNoMes > 0.5);
  return {
    acimaDaMedia: acima.length,
    custoAcimaDaMedia: acima.reduce((s, p) => s + p.acimaDaMediaNoMes, 0),
    comCmvEmAlta: pratos.filter(subiuCmv).length,
    efeitoDasAltas: pratos.reduce((s, p) => s + Math.max(0, p.efeitoDaAltaNoMes ?? 0), 0),
  };
}

/** "+3 pts" / "−1 pt" / "estável": diferença do CMV em pontos percentuais, como a tela mostra (inteira). */
export function rotuloDosPontos(delta: number | null): string | null {
  if (delta == null) return null;
  const pontos = Math.round(delta);
  if (pontos === 0) return "estável";
  return `${pontos > 0 ? "+" : "−"}${Math.abs(pontos)} ${Math.abs(pontos) === 1 ? "pt" : "pts"}`;
}

/** "62%" — peso do insumo no custo do prato. */
export const pesoEmPct = (v: number) => `${Math.round(v * 100)}%`;

export const pctDoCmv = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 0 })}%`;

// ── Endereço: o que se está vendo fica na URL (prefixo "v" para não colidir com os filtros do Radar) ──
const CLASSES_VALIDAS: ClasseDoInsumo[] = ["VILAO", "HEROI", "CARO_ESTAVEL", "NEUTRO"];
const ORDENS_INSUMOS_VALIDAS = ORDENS_DOS_INSUMOS.map((o) => o.value);
const ORDENS_PRATOS_VALIDAS = ORDENS_DOS_PRATOS.map((o) => o.value);

export function filtroDosViloesDaUrl(params: URLSearchParams): FiltroDosViloes {
  const canal = params.get("vcanal");
  const visao = params.get("visao");
  const classe = params.get("classe")?.toUpperCase() as ClasseDoInsumo | undefined;
  const ordemInsumos = params.get("ordemInsumos") as OrdemDosInsumos | null;
  const ordemPratos = params.get("ordemPratos") as OrdemDosPratos | null;
  return {
    canal: ehCanal(canal) ? canal : "salao",
    visao: ehVisao(visao) ? visao : "insumos",
    classe: classe && CLASSES_VALIDAS.includes(classe) ? classe : "TODOS",
    busca: params.get("vbusca") ?? "",
    ordemInsumos: ordemInsumos && ORDENS_INSUMOS_VALIDAS.includes(ordemInsumos) ? ordemInsumos : "efeito",
    ordemPratos: ordemPratos && ORDENS_PRATOS_VALIDAS.includes(ordemPratos) ? ordemPratos : "acima",
  };
}

/** Só grava o que difere do padrão: o endereço fica curto. */
export function aplicarFiltroDosViloesNaUrl(params: URLSearchParams, filtro: FiltroDosViloes): URLSearchParams {
  const n = new URLSearchParams(params);
  const grava = (chave: string, valor: string, padrao: string) => (valor && valor !== padrao ? n.set(chave, valor) : n.delete(chave));
  grava("vcanal", filtro.canal, "salao");
  grava("visao", filtro.visao, "insumos");
  grava("classe", filtro.classe === "TODOS" ? "" : filtro.classe.toLowerCase(), "");
  grava("vbusca", filtro.busca, "");
  grava("ordemInsumos", filtro.ordemInsumos, "efeito");
  grava("ordemPratos", filtro.ordemPratos, "acima");
  return n;
}
