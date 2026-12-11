// Relatórios do PDV (GET /pdv/relatorios/*). Os números chegam calculados; a tela só mostra.
import { chamarPdv, type Forma } from "./pdv";

type Soma = { linhas: number; unidades: string; valor: string };

export type PainelDoPdv = {
  periodo: { de: string; ate: string };
  hoje: string;
  loja: string | null;
  turnoAberto: { numero: number; dia: string } | null;
  /** Há caixa aberto e a pessoa não confere caixa: os valores de venda vêm nulos. */
  valoresOcultos: boolean;
  vendas: {
    bruto: string | null; liquido: string | null; taxaServico: string | null; total: string | null;
    descontos: { valor: string; contas: number }; acrescimos: { valor: string; contas: number };
    cortesias: { valor: string; itens: number }; taxaRemovida: { valor: string | null; contas: number };
  };
  contas: number;
  clientes: number;
  clientesInformados: { contas: number; pessoas: number };
  ticketConta: string | null;
  ticketCliente: string | null;
  cancelamentos: { itens: Soma; perdas: Soma; contasPagas: Soma & { contas: number }; valor: string; contas: number };
  formas: Array<{ forma: Forma; valor: string }>;
  setores: Array<{ setor: "BAR" | "COZINHA" | "OUTROS" | null; unidades: string; valor: string | null }>;
  /** Nulo quando o recorte não inclui o turno aberto. */
  emAberto: { contas: number; valor: string | null; contaPedida: number; abertaDesde: string | null } | null;
  /** Só para quem aprova os relatórios. */
  diferencaDeCaixa: null | {
    total: string; naoContados: number;
    caixas: Array<{ nome: string; turno: number; dia: string; diferenca: string | null; formas: Array<{ forma: Forma; diferenca: string }> }>;
  };
};

export type FiltroDoPainel = { de?: string; turno?: 1 | 2 };

export function painelDoDia({ de, turno }: FiltroDoPainel) {
  const busca = new URLSearchParams({ ...(de ? { de } : {}), ...(turno ? { turno: String(turno) } : {}) }).toString();
  return chamarPdv<PainelDoPdv>(`/pdv/relatorios/painel${busca ? `?${busca}` : ""}`);
}

/** Valor nulo é valor escondido; contas e clientes continuam à vista. */
export type PontoDaSerie = { liquido: string | null; contas: number; clientes: number };
export type TipoDeConta = "MESA" | "COMANDA" | "BALCAO";
export type FiltroDeVendas = { de?: string; ate?: string; turno?: 1 | 2; tipo?: TipoDeConta };
export type VendasDoPdv = Omit<PainelDoPdv, "emAberto" | "setores" | "diferencaDeCaixa"> & {
  /** O dia operacional mais antigo do período com caixa ainda aberto, quando é ele que esconde os valores. */
  caixaAbertoDesde: string | null;
  porDia: Array<PontoDaSerie & { dia: string }>;
  porDiaDaSemana: Array<PontoDaSerie & { semana: number; dias: number }>;
  porHora: Array<PontoDaSerie & { hora: number }>;
};

const comFiltro = (rota: string, { de, ate, turno, tipo }: FiltroDeVendas) => {
  const busca = new URLSearchParams({ ...(de ? { de } : {}), ...(ate ? { ate } : {}), ...(turno ? { turno: String(turno) } : {}), ...(tipo ? { tipo } : {}) }).toString();
  return `${rota}${busca ? `?${busca}` : ""}`;
};

export function vendasDoPeriodo(filtro: FiltroDeVendas) {
  return chamarPdv<VendasDoPdv>(comFiltro("/pdv/relatorios/vendas", filtro));
}

export type UnidadeVendida = "UN" | "KG" | "PESSOA";
export type ProdutoVendido = { id: string; nome: string; unidade: UnidadeVendida; quantidade: string; valor: string | null; parte: number | null };
export type ProdutosDoPdv = Pick<VendasDoPdv, "periodo" | "hoje" | "loja" | "turnoAberto" | "valoresOcultos" | "caixaAbertoDesde"> & {
  total: string | null;
  produtos: Array<ProdutoVendido & { grupo: string }>;
  grupos: Array<{ id: string; nome: string; valor: string | null; parte: number | null; produtos: ProdutoVendido[] }>;
  /** Sempre os últimos 30 dias, qualquer que seja o período escolhido. */
  quaseNaoVendem: { desde: string; produtos: Array<{ id: string; nome: string; grupo: string; unidade: UnidadeVendida; quantidade: string; novo: boolean }> };
};

export function produtosDoPeriodo(filtro: FiltroDeVendas) {
  return chamarPdv<ProdutosDoPdv>(comFiltro("/pdv/relatorios/produtos", filtro));
}
