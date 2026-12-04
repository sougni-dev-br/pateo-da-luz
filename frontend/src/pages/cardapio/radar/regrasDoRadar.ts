// Regras da tela do Radar de insumos que não dependem do React: filtro, ordem, textos e leitura do endereço.
import type { EfeitoDaTroca, LinhaDoRadar, SituacaoDoPreco } from "../../../api/client";

export type FiltroDaSituacao = SituacaoDoPreco | "TODOS";
export type OrdemDoRadar = "efeito" | "queda" | "alta" | "gasto" | "nome";
export type FiltroDoRadar = { situacao: FiltroDaSituacao; categoria: string; busca: string; ordem: OrdemDoRadar };
export const FILTRO_INICIAL: FiltroDoRadar = { situacao: "TODOS", categoria: "", busca: "", ordem: "efeito" };

export const ORDENS: Array<{ value: OrdemDoRadar; label: string }> = [
  { value: "efeito", label: "Maior efeito no mês" },
  { value: "queda", label: "Maior queda de preço" },
  { value: "alta", label: "Maior alta de preço" },
  { value: "gasto", label: "Maior gasto no mês" },
  { value: "nome", label: "Nome (A–Z)" },
];

/** Uma compra só no mês não basta para chamar de tendência: a tela marca "pouca compra". */
export const MIN_COMPRAS_CONFIAVEIS = 2;

const semAcento = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const ORDENADORES: Record<OrdemDoRadar, (a: LinhaDoRadar, b: LinhaDoRadar) => number> = {
  efeito: (a, b) => Math.abs(b.impacto) - Math.abs(a.impacto),
  queda: (a, b) => a.variacao - b.variacao,
  alta: (a, b) => b.variacao - a.variacao,
  gasto: (a, b) => b.gastoRecente - a.gastoRecente,
  nome: (a, b) => a.name.localeCompare(b.name, "pt-BR"),
};

export function filtrarRadar(linhas: LinhaDoRadar[], filtro: FiltroDoRadar): LinhaDoRadar[] {
  const busca = semAcento(filtro.busca.trim());
  return linhas
    .filter((l) =>
      (filtro.situacao === "TODOS" || l.situacao === filtro.situacao) &&
      (!filtro.categoria || l.category === filtro.categoria) &&
      (!busca || semAcento(l.name).includes(busca)))
    .sort(ORDENADORES[filtro.ordem]);
}

export function contarPorSituacao(linhas: LinhaDoRadar[]): Record<FiltroDaSituacao, number> {
  const conta = (s: SituacaoDoPreco) => linhas.filter((l) => l.situacao === s).length;
  return { TODOS: linhas.length, SUBIU: conta("SUBIU"), CAIU: conta("CAIU"), ESTAVEL: conta("ESTAVEL") };
}

export function resumirRadar(linhas: LinhaDoRadar[]) {
  const soma = (situacao: SituacaoDoPreco) => linhas.filter((l) => l.situacao === situacao).reduce((s, l) => s + l.impacto, 0);
  return {
    subiram: linhas.filter((l) => l.situacao === "SUBIU").length,
    cairam: linhas.filter((l) => l.situacao === "CAIU").length,
    estaveis: linhas.filter((l) => l.situacao === "ESTAVEL").length,
    // Só dos insumos que mudaram de faixa (8% ou mais): o estável que pesa no volume não entra.
    custoDaAlta: soma("SUBIU"),
    ganhoDaQueda: -soma("CAIU"),
  };
}

/** A frase do topo: o que está mais barato agora, que é a pergunta de quem monta o buffet. */
export function vereditoDoRadar(linhas: LinhaDoRadar[]): { tom: "success" | "warning" | "info"; texto: string } {
  const quedas = linhas.filter((l) => l.situacao === "CAIU").sort(ORDENADORES.queda).slice(0, 3);
  const altas = linhas.filter((l) => l.situacao === "SUBIU").sort(ORDENADORES.efeito).slice(0, 2);
  const nomes = (ls: LinhaDoRadar[]) => juntarNomes(ls.map((l) => nomeDoInsumo(l.name)));
  if (quedas.length > 0) {
    const cuidado = altas.length > 0 ? ` Segure ${nomes(altas)}, que subiram.` : "";
    return { tom: "success", texto: `Mais barato agora: ${nomes(quedas)}. Bom momento para puxar o cardápio para eles.${cuidado}` };
  }
  if (altas.length > 0) return { tom: "warning", texto: `Nenhum insumo caiu de preço. Atenção a ${nomes(altas)}, que subiram.` };
  return { tom: "info", texto: "Preços estáveis: nenhum insumo variou 8% ou mais contra os 90 dias anteriores." };
}

function juntarNomes(nomes: string[]): string {
  if (nomes.length <= 1) return nomes[0] ?? "";
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

/** "TOMATE CARMEM (SALADA)" → "Tomate carmem (salada)": o cadastro vem em caixa alta. */
export function nomeDoInsumo(nome: string): string {
  const baixo = nome.toLocaleLowerCase("pt-BR");
  return baixo.charAt(0).toLocaleUpperCase("pt-BR") + baixo.slice(1);
}

const CATEGORIAS_LEGIVEIS: Record<string, string> = {
  "CARNES E AVES": "Carnes e aves",
  FLV: "Hortifrúti (FLV)",
  PEIXES: "Peixes",
  "LATICINIOS E FRIOS": "Laticínios e frios",
  "SECOS E GRAOS": "Secos e grãos",
  "MOLHOS, TEMPEROS E CONSERVAS": "Molhos, temperos e conservas",
  "DOCES E CONFEITARIA": "Doces e confeitaria",
  CONGELADOS: "Congelados",
  "PAES E MASSAS": "Pães e massas",
  "LIQUIDOS DE COZINHA": "Líquidos de cozinha",
};

export const nomeDaCategoria = (categoria: string | null) => (categoria ? CATEGORIAS_LEGIVEIS[categoria] ?? nomeDoInsumo(categoria) : "Sem categoria");

export function categoriasDoRadar(linhas: LinhaDoRadar[]): string[] {
  return [...new Set(linhas.map((l) => l.category).filter((c): c is string => !!c))]
    .sort((a, b) => nomeDaCategoria(a).localeCompare(nomeDaCategoria(b), "pt-BR"));
}

/** Unidade para exibir: o cadastro sem unidade não vira "un" inventado. */
export const porUnidade = (unit: string | null) => (unit ? `/${unit.toLowerCase()}` : "");

/** "+20%", "−76%", "0%". */
export function pct(v: number): string {
  const pontos = Math.round(v * 100);
  if (pontos === 0) return "0%";
  return `${pontos > 0 ? "+" : "−"}${Math.abs(pontos)}%`;
}

/** Efeito no mês em palavras: o sinal sozinho ("–R$ 120") não diz nada a quem está na cozinha. */
export function sentidoDoEfeito(valor: number, tolerancia = 0.5): "mais" | "menos" | "igual" {
  if (Math.abs(valor) < tolerancia) return "igual";
  return valor > 0 ? "mais" : "menos";
}

/** 0,46 → "46% mais barato"; −0,12 → "12% mais caro"; 0 → "mesmo preço". */
export function rotuloDaEconomia(economia: number): string {
  const pontos = Math.round(Math.abs(economia) * 100);
  if (pontos === 0) return "mesmo preço";
  return economia > 0 ? `${pontos}% mais barato` : `${pontos}% mais caro`;
}

/** "1,1" ou "1.1" → 1,1; vazio ou fora de 0,2–5 → null (a tela não pergunta ao servidor). */
export function lerFator(texto: string): number | null {
  const n = Number(texto.trim().replace(",", "."));
  return texto.trim() !== "" && Number.isFinite(n) && n >= 0.2 && n <= 5 ? n : null;
}

export const FATORES_RAPIDOS: Array<{ valor: number; rotulo: string; titulo: string }> = [
  { valor: 1, rotulo: "Mesma quantidade", titulo: "O substituto entra na mesma quantidade do original" },
  { valor: 1.1, rotulo: "+10%", titulo: "Leva 10% a mais do substituto (rende um pouco menos)" },
  { valor: 1.2, rotulo: "+20%", titulo: "Leva 20% a mais do substituto (rende bem menos)" },
];

/** Resumo do resultado da simulação: quantas fichas ficam mais baratas e quanto, em média, por porção. */
export function resumirSimulacao(fichas: EfeitoDaTroca[]) {
  const baratas = fichas.filter((f) => f.diferenca < -0.005);
  const caras = fichas.filter((f) => f.diferenca > 0.005);
  const media = fichas.length ? fichas.reduce((s, f) => s + f.diferenca, 0) / fichas.length : 0;
  const antes = fichas.reduce((s, f) => s + f.custoAntes, 0);
  const depois = fichas.reduce((s, f) => s + f.custoDepois, 0);
  return { baratas: baratas.length, caras: caras.length, media, variacao: antes > 0 ? depois / antes - 1 : 0 };
}

export const rotuloDoCardapio = (menu: string) => (menu === "DELIVERY" ? "Delivery" : "Salão");

// ── Endereço: aba e simulação ficam na URL, para o voltar do navegador e o link aberto mostrarem a mesma coisa ──
export type Aba = "radar" | "viloes" | "simulador";
export const ehAba = (v: string | null): v is Aba => v === "radar" || v === "viloes" || v === "simulador";
const SITUACOES_VALIDAS: FiltroDaSituacao[] = ["TODOS", "SUBIU", "CAIU", "ESTAVEL"];
const ORDENS_VALIDAS = ORDENS.map((o) => o.value);

export function filtroDaUrl(params: URLSearchParams): FiltroDoRadar {
  const situacao = params.get("situacao")?.toUpperCase() as FiltroDaSituacao | undefined;
  const ordem = params.get("ordem") as OrdemDoRadar | null;
  return {
    situacao: situacao && SITUACOES_VALIDAS.includes(situacao) ? situacao : "TODOS",
    categoria: params.get("categoria") ?? "",
    busca: params.get("busca") ?? "",
    ordem: ordem && ORDENS_VALIDAS.includes(ordem) ? ordem : "efeito",
  };
}

/** Só grava o que difere do padrão: o endereço fica curto. */
export function aplicarFiltroNaUrl(params: URLSearchParams, filtro: FiltroDoRadar): URLSearchParams {
  const n = new URLSearchParams(params);
  const grava = (chave: string, valor: string, padrao: string) => (valor && valor !== padrao ? n.set(chave, valor) : n.delete(chave));
  grava("situacao", filtro.situacao === "TODOS" ? "" : filtro.situacao.toLowerCase(), "");
  grava("categoria", filtro.categoria, "");
  grava("busca", filtro.busca, "");
  grava("ordem", filtro.ordem, "efeito");
  return n;
}

/** "2026-11-30" → "30/11". */
export const diaMes = (iso: string) => iso.slice(5).split("-").reverse().join("/");
