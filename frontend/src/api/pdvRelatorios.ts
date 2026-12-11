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

const comFiltro = (rota: string, filtro: object) => {
  const pares = Object.entries(filtro).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]);
  const busca = new URLSearchParams(pares).toString();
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

type Topo = Pick<VendasDoPdv, "periodo" | "hoje" | "loja" | "turnoAberto">;

export type FiltroDePagamentos = FiltroDeVendas & { forma?: Forma; busca?: string; limite?: number };
export type PagamentoDoRelatorio = {
  id: string; em: string; conta: string; forma: Forma; valor: string; recebido: string; troco: string;
  bandeira: string | null; credenciadora: string | null; maquininha: string | null; nsu: string | null; autorizacao: string | null; semNsu: boolean;
  turno: number; caixa: string; quem: string; estornado: boolean; estorno: { em: string; quem: string; motivo: string } | null; contaCancelada: boolean; emAberto: boolean;
};
export type PagamentosDoPdv = Topo & Pick<VendasDoPdv, "valoresOcultos" | "caixaAbertoDesde"> & {
  total: string | null;
  totais: Array<{ forma: Forma; valor: string; partes: Array<{ rotulo: string; valor: string }> }>;
  foraDasVendas: null | { contaCancelada: { quantos: number; valor: string }; emAberto: { quantos: number; valor: string } };
  quantos: number; estornados: number;
  pagamentos: PagamentoDoRelatorio[];
};

export function pagamentosDoPeriodo(filtro: FiltroDePagamentos) {
  return chamarPdv<PagamentosDoPdv>(comFiltro("/pdv/relatorios/pagamentos", filtro));
}

export function planilhaDePagamentos(filtro: FiltroDePagamentos) {
  return chamarPdv<{ arquivo: string; conteudo: string }>(comFiltro("/pdv/relatorios/pagamentos/csv", { ...filtro, limite: undefined }));
}

export type TipoDeAcao = "ANTES" | "PERDA" | "CONTA" | "DESCONTO" | "CORTESIA" | "TAXA" | "ESTORNO";
export type FiltroDeCancelamentos = FiltroDeVendas & { acao?: TipoDeAcao; limite?: number };
type Itens = { itens: number; valor: string };
export type CancelamentosDoPdv = Topo & {
  quadros: {
    acoes: number; antes: Itens; perda: Itens; conta: { pagas: number; semPagar: number; valor: string };
    desconto: { contas: number; valor: string }; cortesia: Itens; taxa: { contas: number; valor: string | null }; estorno: { pagamentos: number; valor: string | null };
  };
  quantas: number;
  acoes: Array<{ id: string; em: string; conta: string; titulo: string; tipos: TipoDeAcao[]; valor: string | null; verbo: string; quem: string; autorizou: string | null; motivo: string; depoisDaPreConta: boolean }>;
};

export function cancelamentosDoPeriodo(filtro: FiltroDeCancelamentos) {
  return chamarPdv<CancelamentosDoPdv>(comFiltro("/pdv/relatorios/cancelamentos", filtro));
}

/** Diz se a pessoa tem as abas que pedem "aprovar" os relatórios. */
export function acessoAosRelatorios() {
  return chamarPdv<{ detalhar: boolean }>("/pdv/relatorios/acesso");
}

type MedidaDoAtendente = { quantos: number; valor: string; percentual: number | null; fora: boolean };
export type AtendenteDoPdv = {
  id: string; nome: string; contas: number; venda: string | null; itens: string;
  mesas: { mesas: number; clientes: number; ticket: string | null; minutos: number | null };
  cancelado: MedidaDoAtendente; descontos: MedidaDoAtendente;
  cortesias: { quantos: number; valor: string }; taxaRemovida: { quantos: number; valor: string | null };
  perdas: number; depoisDaPreConta: number; estornos: number; transferidos: number; trocasDeMesa: number; juncoes: number; autorizou: number;
  quantasAcoes: number;
  acoes: Array<{ id: string; em: string; conta: string; titulo: string; verbo: string; motivo: string; depoisDaPreConta: boolean; valor: string | null; quem: string; autorizou: string | null }>;
};
export type AtendentesDoPdv = Topo & Pick<VendasDoPdv, "valoresOcultos" | "caixaAbertoDesde"> & {
  contasParaComparar: number;
  normal: { cancelado: number | null; desconto: number | null };
  pessoas: AtendenteDoPdv[];
};

export function atendentesDoPeriodo(filtro: FiltroDeVendas) {
  return chamarPdv<AtendentesDoPdv>(comFiltro("/pdv/relatorios/atendentes", filtro));
}
