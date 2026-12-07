// Chamadas do PDV nativo. Valores em dinheiro chegam como texto ("12.50"); a tela converte com lib/dinheiro.
import { request } from "./client";

export const FORMAS = ["DINHEIRO", "CREDITO", "DEBITO", "PIX_ESTATICO", "VALE_REFEICAO", "VALE_ALIMENTACAO", "OUTRO"] as const;
export type Forma = (typeof FORMAS)[number];
export const ROTULO_FORMA: Record<Forma, string> = {
  DINHEIRO: "Dinheiro", CREDITO: "Crédito", DEBITO: "Débito", PIX_ESTATICO: "Pix", VALE_REFEICAO: "Vale-refeição", VALE_ALIMENTACAO: "Vale-alimentação", OUTRO: "Outro",
};

export type Terminal = { id: string; nome: string; tipo: "CAIXA" | "GARCOM" };
export type EstadoPdv = {
  hoje: string;
  turno: { id: string; numero: number; dataOperacional: string; fundoTroco: string; abertoEm: string } | null;
  sessao: { id: string; terminalId: string; abertaEm: string; terminal: { nome: string; tipo: string } } | null;
  terminais: Terminal[];
  configuracao: { taxaServicoPercentual: string; descontoMaximoSemSupervisor: string; vendaPorPesoAtiva: boolean };
};

export type ComandaNoMapa = { id: string; numero: number; status: "ABERTA" | "CONTA_PEDIDA"; pessoas: number; abertaEm: string; pedidoId: string | null; total: string; itens: number };
export type MesaNoMapa = { id: string; numero: number; nome: string | null; capacidade: number | null; status: "LIVRE" | "OCUPADA" | "CONTA_PEDIDA"; comandas: ComandaNoMapa[] };
export type Mapa = { mesas: MesaNoMapa[]; avulsas: ComandaNoMapa[] };

export type ProdutoDoCatalogo = { id: string; codigo: string; nome: string; tipo: string; atalho: string | null; categoriaId: string; categoria: string; preco: string; tabela: string | null };
export type ModificadorDoCatalogo = { id: string; produtoId: string | null; categoriaId: string | null; descricao: string; precoAdicional: string };
export type Catalogo = { produtos: ProdutoDoCatalogo[]; modificadores: ModificadorDoCatalogo[] };

export type ItemDoPedido = {
  id: string; produtoId: string; codigo: string; descricao: string; unidade: string; quantidade: string; precoUnitario: string; valorBruto: string;
  observacao: string | null; status: "ATIVO" | "CANCELADO" | "PERDA"; enviadoProducaoEm: string | null; lancadoEm: string;
  modificadores: Array<{ descricao: string; precoAdicional: string }>;
};
export type PagamentoDoPedido = { id: string; forma: Forma; valor: string; status: "APROVADO" | "CANCELADO"; pagadorRotulo: string | null; bandeira: string | null; lancadoEm: string };
export type Pedido = {
  id: string; status: "ABERTO" | "FECHADO" | "CANCELADO";
  comanda: { id: string; numero: number; status: string; pessoas: number; mesa: { id: string; numero: number; nome: string | null } | null };
  turno: { id: string; numero: number };
  itens: ItemDoPedido[]; pagamentos: PagamentoDoPedido[];
  taxaServicoPercentual: string; taxaServicoRemovida: boolean;
  descontoTipo: "PERCENTUAL" | "VALOR" | null; descontoInformado: string | null;
  consumidorDocumento: string | null; consumidorTipo: "CPF" | "CNPJ" | null;
  totais: { subtotal: string; taxaServico: string; desconto: string; acrescimo: string; total: string };
  situacao: { pago: string; restante: string; troco: string };
  trocoValor: string; fechadoEm: string | null;
};
export type PreConta = Pedido & { divisao: { pessoas: number; porPessoa: string[] }; emitidaEm: string };

export type Autorizacao = { supervisorId: string; pin: string };
export type Supervisor = { id: string; nome: string };

export type ResumoDoTurno = {
  turno: { id: string; numero: number; status: "ABERTO" | "FECHADO"; dataOperacional: string; fundoTroco: string; abertoEm: string; fechadoEm: string | null };
  esperado: Record<string, string>; vendasPorForma: Record<string, string>;
  trocoTotal: string; suprimentos: string; sangrias: string; totalVendido: string;
  pedidosFechados: number; pedidosAbertos: number;
  movimentos: Array<{ id: string; tipo: "SANGRIA" | "SUPRIMENTO"; valor: string; motivo: string; em: string }>;
  contagens: Array<{ forma: Forma; esperado: string; contado: string; diferenca: string }>;
};

export type CadastrosDoPdv = {
  produtos: Array<{ id: string; codigo: string; nome: string; categoriaId: string; categoria: string; tipo: string; precoBase: string; ativo: boolean; atalho: string | null; dishId: string | null; productId: string | null }>;
  mesas: Array<{ id: string; numero: number; nome: string | null; capacidade: number | null; ativa: boolean }>;
  modificadores: Array<{ id: string; produtoId: string | null; categoriaId: string | null; descricao: string; precoAdicional: string; ativo: boolean }>;
  tabelas: Array<{ id: string; nome: string; diasSemana: number[]; horaInicio: string; horaFim: string; ativa: boolean; itens: Array<{ produtoId: string; preco: string }> }>;
  terminais: Array<{ id: string; nome: string; tipo: "CAIXA" | "GARCOM"; ativo: boolean }>;
  categorias: Array<{ id: string; name: string }>;
  configuracao: EstadoPdv["configuracao"] | null;
};

/**
 * Identificador de idempotência. Quem chama gera um por AÇÃO (não por envio) e o reusa ao tentar de novo:
 * assim a rede que cai depois do commit não grava duas vezes.
 */
export type SessaoAberta = { id: string; abertaEm: string; terminal: string; operadorId: string; operador: string };

export const novoClientId = () => crypto.randomUUID();

/**
 * Sessão de terminal desta aba. Vai no cabeçalho X-Pdv-Sessao de toda chamada: o servidor exige sessão válida
 * em toda escrita de atendimento, e a mesma pessoa pode ter sessão no celular e no PC ao mesmo tempo.
 */
const CHAVE_SESSAO = "pdv_sessao_terminal";
const sessaoDoTerminal = () => sessionStorage.getItem(CHAVE_SESSAO);
const guardarSessao = (sessaoId: string | null) => {
  if (sessaoId) sessionStorage.setItem(CHAVE_SESSAO, sessaoId);
  else sessionStorage.removeItem(CHAVE_SESSAO);
};
const comSessao = (headers: Record<string, string> = {}): Record<string, string> => {
  const sessao = sessaoDoTerminal();
  return sessao ? { ...headers, "X-Pdv-Sessao": sessao } : headers;
};

const json = (method: string, corpo?: unknown): RequestInit => ({
  method, headers: comSessao({ "Content-Type": "application/json" }), body: JSON.stringify(corpo ?? {}),
});
const post = <T>(rota: string, corpo?: unknown) => request<T>(rota, json("POST", corpo));
const id = encodeURIComponent;

export const pdv = {
  estado: async () => {
    const estado = await request<EstadoPdv>("/pdv/estado", { headers: comSessao() });
    guardarSessao(estado.sessao?.id ?? null);
    return estado;
  },
  mapa: () => request<Mapa>("/pdv/mapa"),
  catalogo: () => request<Catalogo>("/pdv/catalogo"),
  supervisores: () => request<Supervisor[]>("/pdv/supervisores"),

  abrirTurno: (numero: 1 | 2, fundoTroco: string, observacao?: string) => post<{ id: string }>("/pdv/turno/abrir", { numero, fundoTroco, observacao }),
  resumoDoTurno: (turnoId: string) => request<ResumoDoTurno>(`/pdv/turno/${id(turnoId)}/resumo`),
  movimento: (clientId: string, turnoId: string, tipo: "SANGRIA" | "SUPRIMENTO", valor: string, motivo: string) =>
    post(`/pdv/turno/${id(turnoId)}/movimentos`, { clientId, tipo, valor, motivo }),
  fecharTurno: (turnoId: string, contagens: Array<{ forma: Forma; contado: string }>, observacao?: string) =>
    post<ResumoDoTurno>(`/pdv/turno/${id(turnoId)}/fechar`, { contagens, observacao }),
  abrirSessao: async (terminalId: string) => {
    const sessao = await post<{ id: string }>("/pdv/sessoes", { terminalId });
    guardarSessao(sessao.id);
    return sessao;
  },
  /** Sessões abertas no turno (só para quem confere o caixa): libera terminal preso por sessão esquecida. */
  sessoesAbertas: () => request<SessaoAberta[]>("/pdv/sessoes", { headers: comSessao() }),
  /** Sem motivo, só a própria sessão; a de outra pessoa exige motivo e a permissão de conferir o caixa. */
  encerrarSessao: async (sessaoId: string, motivo?: string) => {
    const resultado = await post(`/pdv/sessoes/${id(sessaoId)}/encerrar`, motivo ? { motivo } : {});
    if (sessaoDoTerminal() === sessaoId) guardarSessao(null);
    return resultado;
  },

  abrirComanda: (dados: { clientId: string; mesaId?: string; pessoas: number; sessaoId: string }) => post<Pedido>("/pdv/comandas", dados),
  // Ações que só registram ou repetem um estado: um clientId por chamada basta (repetir não muda a conta).
  pedirConta: (comandaId: string, clientId = novoClientId()) => post<Pedido>(`/pdv/comandas/${id(comandaId)}/conta`, { clientId }),
  pessoas: (comandaId: string, pessoas: number, clientId = novoClientId()) => post<Pedido>(`/pdv/comandas/${id(comandaId)}/pessoas`, { clientId, pessoas }),
  transferirMesa: (clientId: string, comandaId: string, mesaId: string, motivo: string) => post<Pedido>(`/pdv/comandas/${id(comandaId)}/transferir`, { clientId, mesaId, motivo }),
  juntar: (clientId: string, destinoId: string, origemId: string, motivo: string) => post<Pedido>(`/pdv/comandas/${id(destinoId)}/juntar`, { clientId, origemId, motivo }),

  pedido: (pedidoId: string) => request<Pedido>(`/pdv/pedidos/${id(pedidoId)}`),
  /** POST: cada pré-conta impressa fica na trilha da conta. */
  preConta: (pedidoId: string, pessoas?: number, clientId = novoClientId()) => post<PreConta>(`/pdv/pedidos/${id(pedidoId)}/pre-conta`, { clientId, pessoas }),
  lancar: (pedidoId: string, itens: Array<{ clientId: string; produtoId: string; quantidade: string; modificadorIds: string[]; observacao?: string }>) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/itens`, { itens }),
  enviar: (pedidoId: string, itemIds: string[], clientId = novoClientId()) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/enviar`, { clientId, itemIds }),
  cancelarItem: (clientId: string, itemId: string, motivo: string, autorizacao: Autorizacao) => post<Pedido>(`/pdv/itens/${id(itemId)}/cancelar`, { clientId, motivo, autorizacao }),
  transferirItem: (clientId: string, itemId: string, comandaDestinoId: string, motivo: string) => post<Pedido>(`/pdv/itens/${id(itemId)}/transferir`, { clientId, comandaDestinoId, motivo }),
  observacao: (itemId: string, observacao: string, clientId = novoClientId()) => request<Pedido>(`/pdv/itens/${id(itemId)}/observacao`, json("PATCH", { clientId, observacao })),
  desconto: (clientId: string, pedidoId: string, tipo: "PERCENTUAL" | "VALOR" | null, valor: string | undefined, motivo: string, autorizacao?: Autorizacao) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/desconto`, { clientId, tipo, valor, motivo, autorizacao }),
  taxa: (clientId: string, pedidoId: string, removida: boolean, motivo: string, autorizacao?: Autorizacao) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/taxa`, { clientId, removida, motivo, autorizacao }),
  acrescimo: (clientId: string, pedidoId: string, valor: string, motivo: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/acrescimo`, { clientId, valor, motivo }),
  consumidor: (pedidoId: string, documento: string | null, clientId = novoClientId()) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/consumidor`, { clientId, documento }),
  pagar: (pedidoId: string, dados: { clientId: string; forma: Forma; valor: string; pagadorRotulo?: string; bandeira?: string }) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/pagamentos`, dados),
  estornar: (clientId: string, pagamentoId: string, motivo: string, autorizacao: Autorizacao) => post<Pedido>(`/pdv/pagamentos/${id(pagamentoId)}/estornar`, { clientId, motivo, autorizacao }),
  fechar: (clientId: string, pedidoId: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/fechar`, { clientId }),
  cancelar: (clientId: string, pedidoId: string, motivo: string, autorizacao: Autorizacao) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/cancelar`, { clientId, motivo, autorizacao }),

  meuPin: () => request<{ cadastrado: boolean; atualizadoEm: string | null; podeSupervisionar: boolean }>("/pdv/supervisao/pin"),
  definirPin: (pin: string) => post("/pdv/supervisao/pin", { pin }),

  cadastros: () => request<CadastrosDoPdv>("/pdv/cadastros"),
  salvar: (tipo: "produtos" | "mesas" | "modificadores" | "tabelas" | "terminais", registroId: string | null, dados: unknown) =>
    request(`/pdv/cadastros/${tipo}${registroId ? `/${id(registroId)}` : ""}`, json(registroId ? "PUT" : "POST", dados)),
  salvarConfiguracao: (dados: EstadoPdv["configuracao"]) => request("/pdv/cadastros/configuracao", json("PUT", dados)),
};
