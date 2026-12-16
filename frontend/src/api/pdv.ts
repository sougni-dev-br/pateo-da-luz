// Chamadas do PDV nativo. Valores em dinheiro chegam como texto ("12.50"); a tela converte com lib/dinheiro.
import { abrirFluxo, API_BASE_URL, ApiError, downloadPdvRastreabilidadeCsv, downloadPdvXmlDaNota, request } from "./client";

export const FORMAS = ["DINHEIRO", "CREDITO", "DEBITO", "PIX_ESTATICO", "VALE_REFEICAO", "VALE_ALIMENTACAO", "OUTRO"] as const;
export type Forma = (typeof FORMAS)[number];
export const ROTULO_FORMA: Record<Forma, string> = {
  DINHEIRO: "Dinheiro", CREDITO: "Crédito", DEBITO: "Débito", PIX_ESTATICO: "Pix", VALE_REFEICAO: "Vale-refeição", VALE_ALIMENTACAO: "Vale-alimentação", OUTRO: "Outro",
};

export type ModoTerminal = "PESSOAL" | "COMPARTILHADO";
export type ModoCaixa = "FIXO" | "POR_PESSOA";
export type Terminal = { id: string; nome: string; tipo: "CAIXA" | "GARCOM" };
/** O que a casa usa para abrir conta (o gestor liga em Cadastros). */
/** Ficha do cliente numa mesa: não usa, só identifica quem pediu (a mesa paga) ou cada ficha paga a sua. */
export type FichaNaMesa = "NAO" | "IDENTIFICA" | "CONTA_PROPRIA";
export type ModosDeVenda = { usaMesas: boolean; usaComandas: boolean; usaBalcao: boolean; comandaDe: number; comandaAte: number; fichaNaMesa?: FichaNaMesa };
export const MODOS_PADRAO: ModosDeVenda = { usaMesas: true, usaComandas: false, usaBalcao: true, comandaDe: 1, comandaAte: 300 };
/** Quem pode abrir o turno: só o gestor (padrão), o atendente com permissão, ou o atendente e o gestor confirma depois. */
export type QuemAbreOTurno = "GESTOR" | "ATENDENTE" | "ATENDENTE_CONFIRMA";

export type ConfiguracaoDoPdv = { taxaServicoPercentual: string; descontoMaximoSemSupervisor: string; vendaPorPesoAtiva: boolean };

export type EstadoPdv = {
  hoje: string;
  turno: { id: string; numero: number; dataOperacional: string; modoCaixa: ModoCaixa; abertoEm: string; aguardaConfirmacao?: boolean } | null;
  /** Vendas encerradas, caixas por conferir. */
  turnosEmConferencia: Array<{ id: string; numero: number; dataOperacional: string }>;
  /** Os últimos fechados, para reimprimir o fechamento. */
  turnosFechados?: Array<{ id: string; numero: number; dataOperacional: string }>;
  modoCaixa: ModoCaixa;
  pontosCaixa: Array<{ id: string; nome: string }>;
  sessao: { id: string; terminalId: string; abertaEm: string; terminal: { nome: string; tipo: string } } | null;
  terminais: Terminal[];
  configuracao: ConfiguracaoDoPdv & { modos?: ModosDeVenda };
};

export type CupomDoDia = {
  id: string; chave: string; numero: number; serie: number; homologacao: boolean;
  estado: "AUTORIZADA" | "ENVIADA" | "CONTINGENCIA_PENDENTE" | "REJEITADA" | "DENEGADA" | "CANCELADA" | "SUBSTITUIDA";
  valor: string; emitidaEm: string; autorizadaEm: string | null; motivo: string | null;
  turno: number; mesa: number | null; comanda: number; cartao?: number | null; parte: number | null;
  /** Até quando o PDV cancela a nota (30 min da autorização); null: não cancela por aqui (registra a ocorrência). */
  cancelavelAte: string | null;
  /** Já há pedido de cancelamento registrado para o contador (fora do prazo ou não confirmado na SEFAZ). */
  ocorrenciaRegistrada: boolean;
  pedidoId?: string;
  /** Cupom cancelado com a conta inteira, no turno aberto: dá para abrir uma conta nova igual. */
  podeRefazer?: boolean;
  /** Onde está a conta que refez esta. */
  refeitaEm?: { mesa: number | null; comanda: number; cartao: number | null } | null;
  /** Em contingência: até quando a nota tem de chegar à SEFAZ (fim do dia útil seguinte). */
  transmitirAte: string | null;
  /** Só o tipo e os 2 últimos dígitos. */
  consumidor: { tipo: "CPF" | "CNPJ"; final: string } | null;
};
export type CuponsDoDia = {
  dia: string; cupons: CupomDoDia[]; limiteAtingido: boolean;
  totais: { autorizadas: number; valorAutorizado: string; pendentes: number; recusadas: number; canceladas: number };
};

/** Fora do dia escolhido: contas esperando nota em outros dias e lacunas na numeração. */
export type PendenciasFiscais = {
  pendentes: Array<{ dia: string; quantidade: number }>;
  /** Registradas pelo PDV (denegada, número abandonado): o contador informa à SEFAZ. */
  lacunas: Array<{ serie: number; numero: number; homologacao: boolean; motivo: "DENEGADA" | "RESERVADO_NAO_USADO" | "FALHA_ANTES_DO_ENVIO" | "ABANDONADA_COM_MOTIVO"; observacao: string | null; registradaEm: string }>;
  /** Número reservado sem nota e sem motivo: não deveria haver. */
  semExplicacao: Array<{ serie: number; numero: number; homologacao: boolean }>;
  /** Notas em contingência ainda sem autorização, de qualquer dia: prazo e, se a SEFAZ recusou, o motivo. */
  contingencias: Array<{ id: string; serie: number; numero: number; homologacao: boolean; dia: string; transmitirAte: string | null; recusa: string | null }>;
  /** Original autorizada além da contingência: cancelada por substituição (110112) pelo Caixa (ou pelo contador) até o prazo. */
  substituicoes: Array<{ notaId: string; serie: number; numero: number; homologacao: boolean; numeroDaContingencia: number | null; cancelarAte: string | null }>;
  limiteAtingido: boolean;
};

export type ComandaNoMapa = {
  id: string; numero: number; status: "ABERTA" | "CONTA_PEDIDA"; pessoas: number; abertaEm: string; pedidoId: string | null; aguardandoNota?: boolean; total: string; itens: number;
  /** Há comanda de produção que não saiu (impressora sem resposta ou sem impressora). */
  producaoParada?: boolean; cartao?: number | null;
  /** Conta dividida: quantas partes já fecharam ("Dividida · 1 de 3"). */
  divisao?: { partes: number; concluidas: number } | null;
};
export type MesaNoMapa = { id: string; numero: number; nome: string | null; capacidade: number | null; status: "LIVRE" | "OCUPADA" | "CONTA_PEDIDA"; comandas: ComandaNoMapa[] };
/** `avulsas` é o balcão; `cartoes` são as comandas numeradas abertas. */
export type Mapa = { mesas: MesaNoMapa[]; avulsas: ComandaNoMapa[]; cartoes?: ComandaNoMapa[]; modos?: ModosDeVenda };
/** Preferências de tela de quem está operando (valem no ERP e em qualquer aparelho). */
export type Preferencias = {
  mostrarMesasLivres: boolean;
  permanecerNaMesa: boolean;
  exibirPosicaoNaMesa: boolean;
};

export type ProdutoDoCatalogo = { id: string; codigo: string; nome: string; tipo: string; atalho: string | null; categoriaId: string; categoria: string; preco: string; tabela: string | null; esgotado?: boolean };
export type TipoDeMotivo = "CANCELAMENTO" | "DESCONTO" | "CORTESIA" | "CORRECAO_PAGAMENTO";
/** Pagamento de conta já fechada, para corrigir o que foi registrado errado. `valor` é o que valeu para a conta. */
export type PagamentoDeContaFechada = {
  id: string; forma: Forma; valor: string; nsu: string | null; autorizacao: string | null; bandeiraCodigo: string | null; descricaoOutro: string | null;
  maquininhaId: string | null; maquininha: string | null; lancadoEm: string; caixaAberto: boolean; parte: number | null;
};
export type ContaFechada = { pedidoId: string; total: string; fechadaEm: string | null; mesa: number | null; comanda: number; cartao: number | null };
/** Sem forma nem valor de cada pagamento: eles vêm uma conta por vez, para a entrega do caixa continuar às cegas. */
export type ContasParaCorrigir = { contas: ContaFechada[]; maquininhas: MaquininhaDoCatalogo[]; motivos: MotivoPadrao[] };
export type MotivoPadrao = { id: string; tipo: TipoDeMotivo; nome: string };
export type ModificadorDoCatalogo = { id: string; produtoId: string | null; categoriaId: string | null; descricao: string; precoAdicional: string };
export type CredenciadoraDoCatalogo = { id: string; nome: string; padrao: boolean };
/** Grupo da venda (ativo), na ordem da árvore: cada grupo antes dos subgrupos. */
export type GrupoDoCatalogo = { id: string; codigo: number; nome: string; paiId: string | null; cor: string | null };
export type MaquininhaDoCatalogo = { id: string; nome: string };
export type Catalogo = { produtos: ProdutoDoCatalogo[]; modificadores: ModificadorDoCatalogo[]; credenciadoras: CredenciadoraDoCatalogo[]; maquininhas?: MaquininhaDoCatalogo[]; grupos?: GrupoDoCatalogo[]; motivos?: MotivoPadrao[]; podeEsgotar?: boolean };

export type ItemDoPedido = {
  id: string; produtoId: string; codigo: string; descricao: string; unidade: string; quantidade: string; precoUnitario: string; valorBruto: string;
  observacao: string | null; status: "ATIVO" | "CANCELADO" | "PERDA"; enviadoProducaoEm: string | null; lancadoEm: string; cortesia?: boolean; posicao?: number | null; ficha?: number | null;
  modificadores: Array<{ descricao: string; precoAdicional: string }>;
};
export type PagamentoDoPedido = { id: string; forma: Forma; valor: string; status: "APROVADO" | "CANCELADO"; pagadorRotulo: string | null; bandeira: string | null; lancadoEm: string; parteId?: string | null };

/** Uma parte da conta dividida: cada pessoa paga a sua e tem a sua NFC-e (com o CPF dela, se quiser). */
export type ParteDaConta = {
  id: string; ordem: number; status: "ABERTA" | "AGUARDANDO_NOTA" | "CONCLUIDA"; total: string; taxaServico: string;
  situacao: { pago: string; restante: string; troco: string }; trocoValor: string;
  consumidorFinal: string | null; consumidorTipo: "CPF" | "CNPJ" | null; concluidaEm: string | null;
  itens: Array<{ itemId: string; valorBruto: string; quantidade: string }>;
  nota: NotaDaConta | null;
};
export type DivisaoDaConta = { pessoas: number; concluidas: number; partes: ParteDaConta[] };
export type Pedido = {
  id: string; status: "ABERTO" | "AGUARDANDO_NOTA" | "DIVIDIDA" | "FECHADO" | "CANCELADO";
  comanda: { id: string; numero: number; cartao?: number | null; status: string; pessoas: number; pessoasInformadas: boolean; mesa: { id: string; numero: number; nome: string | null } | null };
  turno: { id: string; numero: number };
  /** Conta aberta pelo "Refazer": o número do cupom cancelado que ela substitui. */
  refazDe?: { cupom: number | null } | null;
  itens: ItemDoPedido[]; pagamentos: PagamentoDoPedido[];
  taxaServicoPercentual: string; taxaServicoRemovida: boolean;
  descontoTipo: "PERCENTUAL" | "VALOR" | null; descontoInformado: string | null;
  consumidorFinal: string | null; consumidorTipo: "CPF" | "CNPJ" | null;
  totais: { subtotal: string; taxaServico: string; desconto: string; cortesia?: string; acrescimo: string; total: string };
  situacao: { pago: string; restante: string; troco: string };
  trocoValor: string; fechadoEm: string | null;
  nota: NotaDaConta | null;
  divisao?: DivisaoDaConta | null;
  impressoesPendentes?: ImpressaoPendente[];
};

export type EstadoDaNota = "ENVIADA" | "AUTORIZADA" | "REJEITADA" | "DENEGADA" | "DESCARTADA" | "CONTINGENCIA_PENDENTE" | "CANCELADA" | "SUBSTITUIDA";
/** A nota mais recente da conta (a viva, ou a última recusada com o motivo da SEFAZ). */
export type NotaDaConta = {
  id: string; estado: EstadoDaNota; modelo: number; serie: number; numero: number; chave: string; ambiente: "PRODUCAO" | "HOMOLOGACAO";
  cStat: number | null; xMotivo: string | null; protocolo: string | null; autorizadaEm: string | null; tentativas: number;
};

/** Cupom NFC-e (DANFE de 80 mm), lido do XML autorizado. CPF/CNPJ do consumidor vem mascarado. */
export type DadosDoDanfe = {
  ambiente: "PRODUCAO" | "HOMOLOGACAO"; avisoHomologacao: string | null;
  emitente: { razaoSocial: string | null; nomeFantasia: string | null; cnpj: string | null; ie: string | null; endereco: string };
  itens: Array<{ codigo: string | null; descricao: string | null; quantidade: string | null; unidade: string | null; valorUnitario: string | null; valor: string | null }>;
  totais: { produtos: string; desconto: string; outros: string; total: string; tributosAproximados: string };
  pagamentos: Array<{ forma: string; valor: string }>; troco: string;
  numero: string | null; serie: string | null; emissao: string | null;
  consumidor: { tipo: string; texto: string } | null;
  qrCode: string | null; qrCodeSvg: string | null; urlConsulta: string | null; protocolo: string | null; autorizadaEm: string | null;
  chave: string; chaveEmGrupos: string;
  /** Nota em contingência ainda não transmitida: as duas linhas em destaque do MOC ("EMITIDA EM CONTINGÊNCIA", "Pendente de autorização"). */
  avisoContingencia: string[] | null;
};
export type PreConta = Pedido & { divisao: { pessoas: number; porPessoa: string[] }; emitidaEm: string };

/** Bandeira e credenciadora só no cartão; a descrição só na forma "outro" (vão para a NFC-e). */
export type NovoPagamento = {
  clientId: string; forma: Forma; valor: string; pagadorRotulo?: string;
  bandeiraCodigo?: string; credenciadoraId?: string; descricaoOutro?: string;
  /** Só no cartão e no vale. */
  maquininhaId?: string; nsu?: string; autorizacao?: string;
  /** Conta dividida: a parte que este pagamento quita. */
  parteId?: string;
};

export type Autorizacao = { supervisorId: string; pin: string };
export type Supervisor = { id: string; nome: string };

export type StatusDoTurno = "ABERTO" | "EM_CONFERENCIA" | "FECHADO";
export type Movimento = { id: string; caixaId: string; tipo: "SANGRIA" | "SUPRIMENTO"; valor: string; motivo: string; em: string };

export type ResumoDoTurno = {
  turno: {
    id: string; numero: number; status: StatusDoTurno; modoCaixa: ModoCaixa; dataOperacional: string; abertoEm: string; fechadoEm: string | null;
    liberadoComDiaAberto: boolean; motivoLiberacao: string | null;
    /** Quem abriu, com que regra e se o gestor já confirmou (turno aberto pelo atendente fica provisório). */
    abertura?: { regra: QuemAbreOTurno; abertoPorId?: string; abertoPor: string | null; confirmadoPor: string | null; confirmadoEm: string | null; aguardaConfirmacao: boolean };
  };
  /** Com caixa aberto, quem não confere não recebe total vendido nem sangrias (dariam para estimar o esperado). */
  valoresOcultos: boolean;
  totalVendido: string | null; pedidosFechados: number; pedidosAbertos: number; caixasAbertos: number;
  /** Só para quem confere e só sem caixa aberto (senão revelaria o esperado de quem ainda vai contar). */
  porForma: { vendasPorForma: Record<string, string>; troco: string } | null;
  movimentos: Movimento[];
};

export type ContagemConferida = { forma: Forma; esperado: string; contado: string; contadoConferencia: string | null; diferenca: string };
export type CaixaDoTurno = {
  id: string; turnoId: string; modo: ModoCaixa; nome: string; pontoCaixaId: string | null; responsavelId: string; responsavel: string | null;
  fundoTroco: string; status: "ABERTO" | "ENTREGUE" | "CONFERIDO"; abertoEm: string; entregueEm: string | null; entreguePorId: string | null;
  entreguePor: string | null; conferidoEm: string | null; conferidoPorId: string | null; conferidoPor: string | null;
  justificativaDiferenca: string | null; observacao: string | null; legado: boolean; confiroOProprio?: boolean; conferenciaPropria?: boolean; meu: boolean;
  /** Só de caixa entregue ou conferido e para quem confere. */
  conferencia: { recebido?: Partial<Record<Forma, string>>; contagens: ContagemConferida[]; movimentos: Array<Movimento & { acimaDoEsperado: boolean }> } | null;
};
export type QuemFechaOCaixa = "SEPARADO" | "ABRIU_FECHA" | "ABRIU_FECHA_E_CONFERE";
export type SenhaNaSangria = "NUNCA" | "ACIMA_DO_VALOR" | "SEMPRE";
/** Regras de operação da loja; ausentes em servidor antigo, e então valem os padrões. */
export type RegrasDoCaixa = { quemFechaOCaixa?: QuemFechaOCaixa; sangriaAtiva?: boolean; senhaNaSangria?: SenhaNaSangria; sangriaSemSenhaAte?: string };
export type CaixasDoTurno = {
  turno: { id: string; modoCaixa: ModoCaixa; status: StatusDoTurno; numero?: number; dataOperacional?: string };
  podeConferir: boolean; caixas: CaixaDoTurno[];
  quemFechaOCaixa?: QuemFechaOCaixa;
  possoEncerrar?: boolean;
  sangria?: { ativa: boolean; senha: SenhaNaSangria; semSenhaAte: string };
};
export type Contagem = { forma: Forma; contado: string };
export type AbrirTurno = {
  numero: 1 | 2; fundos?: Array<{ pontoCaixaId: string; fundoTroco: string }>; observacao?: string;
  liberacao?: { supervisorId: string; pin: string; motivo: string };
};

export type AmbienteDeProducao = { id: string; nome: string; impressoraHost: string | null; impressoraPorta: number; ativo: boolean };
/** Comanda de produção que não saiu (falhou, sem impressora ou ainda na fila). */
export type ImpressaoPendente = {
  id: string; tipo: "PRODUCAO" | "CANCELAMENTO" | "TRANSFERENCIA"; status: "PENDENTE" | "IMPRIMINDO" | "FALHOU" | "SEM_IMPRESSORA";
  ultimoErro: string | null; tentativas: number; criadaEm: string; ambiente: string;
};

/** Setor para os relatórios; nulo no grupo = o mesmo do grupo de cima. */
export type SetorDoPdv = "BAR" | "COZINHA" | "OUTROS";

export type CadastrosDoPdv = {
  produtos: Array<{
    id: string; codigo: string; nome: string; categoriaId: string; categoria: string; tipo: string; precoBase: string; ativo: boolean; atalho: string | null;
    dishId: string | null; productId: string | null; producaoAtiva: boolean; ambienteProducaoId: string | null; esgotado?: boolean;
  }>;
  motivos?: Array<MotivoPadrao & { ativo: boolean }>;
  /** Ambientes de produção (Cozinha, Bar…) com a térmica de rede de cada um. */
  ambientes: AmbienteDeProducao[];
  mesas: Array<{ id: string; numero: number; nome: string | null; capacidade: number | null; ativa: boolean }>;
  modificadores: Array<{ id: string; produtoId: string | null; categoriaId: string | null; descricao: string; precoAdicional: string; ativo: boolean }>;
  tabelas: Array<{ id: string; nome: string; diasSemana: number[]; horaInicio: string; horaFim: string; ativa: boolean; itens: Array<{ produtoId: string; preco: string }> }>;
  terminais: Array<{ id: string; nome: string; tipo: "CAIXA" | "GARCOM"; ativo: boolean; modo: ModoTerminal; janelaSegundos: number; pontoCaixaId: string | null }>;
  categorias: Array<{ id: string; name: string }>;
  /** Todos os grupos do PDV, na ordem da árvore (A1 (g) + grupos em árvore): o PDV cria e altera os próprios. */
  categoriasDoPdv: Array<{
    id: string; codigo: number; nome: string; caminho: string; paiId: string | null; nivel: number; ordem: number; cor: string | null;
    setor: SetorDoPdv | null; ativa: boolean; veioDoErp: boolean; produtos: number;
  }>;
  pontosCaixa: Array<{ id: string; nome: string; ativo: boolean }>;
  configuracao: (ConfiguracaoDoPdv & { modoCaixa: ModoCaixa; quemAbreOTurno?: QuemAbreOTurno } & RegrasDoCaixa & Partial<ModosDeVenda>) | null;
};

/**
 * Identificador de idempotência. Quem chama gera um por AÇÃO (não por envio) e o reusa ao tentar de novo:
 * assim a rede que cai depois do commit não grava duas vezes.
 */
export type SessaoAberta = { id: string; abertaEm: string; terminal: string; operadorId: string; operador: string };

// ── Resumo e rastreabilidade (Fase 1B, PR d) ──────────────────────────────────
export type CanalResumo = "AVISO" | "WHATSAPP" | "EMAIL";
export type StatusEnvio = "ENVIADO" | "SIMULADO" | "FALHOU" | "PULADO";
export type EnvioDoResumo = {
  id: string; tipo: "TURNO" | "DIA"; canal: CanalResumo | null; destinatario: string | null; status: StatusEnvio;
  tentativas: number; erro: string | null; enviadoEm: string | null; atualizadoEm: string;
};
export type EnviosDoTurno = { turnoFechado: boolean; dia: string; diaFechado: boolean; turno: EnvioDoResumo[]; doDia: EnvioDoResumo[] };
export type DestinatarioDoResumo = { id: string; nome: string; canal: CanalResumo; destino: string; recebeTurno: boolean; recebeDia: boolean; ativo: boolean };
export type ConfiguracaoDoResumo = {
  limiteAlertaDiferenca: string; whatsappReal: boolean; pessoas: Array<{ id: string; nome: string }>; destinatarios: DestinatarioDoResumo[];
};
export type DestinatarioEntrada = Omit<DestinatarioDoResumo, "id" | "canal"> & { canal: "AVISO" | "WHATSAPP" };
export type EventoDaTrilha = {
  id: string; em: string; hora: string; tipo: string; acao: string; detalhe: string; operador: string | null; supervisor: string | null;
  terminal: string | null; forma: "LOGIN" | "SENHA_PDV"; turnoId: string | null; caixaId: string | null; pedidoId: string | null;
};
export type FiltroDaTrilha = { dia?: string; turnoId?: string; caixaId?: string; operadorId?: string; terminalId?: string; tipo?: string };
export type OpcoesDaTrilha = {
  turnos: Array<{ id: string; numero: number; status: StatusDoTurno }>;
  caixas: Array<{ id: string; turnoId: string; nome: string }>;
  pessoas: Array<{ id: string; nome: string }>;
  terminais: Array<{ id: string; nome: string }>;
  tipos: Array<{ tipo: string; acao: string }>;
};

const consulta = (filtro: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(filtro).filter((par): par is [string, string | number] => par[1] !== undefined && par[1] !== "").map(([k, v]) => [k, String(v)])).toString();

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

// ── Aparelho pareado (/pdv-terminal) ──────────────────────────────────────────
// O token do aparelho fica no localStorage: o aparelho continua logado depois de fechar o navegador (decisão D7).
// Ele só vai para as rotas /pdv-aparelho; nunca para o ERP. Ninguém lança sem se identificar com nome e senha.
const CHAVE_APARELHO = "pdv_aparelho_token";
let modoAparelho = false;
export const EVENTO_APARELHO_INVALIDO = "pdv:aparelho-invalido";
export const EVENTO_IDENTIFICACAO_NECESSARIA = "pdv:identificacao-necessaria";

export const tokenDoAparelho = () => localStorage.getItem(CHAVE_APARELHO);
export const esquecerAparelho = () => localStorage.removeItem(CHAVE_APARELHO);
/** A tela /pdv-terminal liga este modo: as mesmas chamadas do PDV passam a ir para /pdv-aparelho. */
export const usarAparelho = (ligado: boolean) => { modoAparelho = ligado; };

// Gestão no aparelho, sem o ERP (A1 §8.1): nome e senha do gestor ficam só nesta variável, em memória (nunca no
// localStorage), e vão em toda chamada; o servidor confere de novo a cada ação. Com o gestor ligado, as mesmas
// chamadas do PDV vão para /pdv-aparelho/gestao.
export type GestorDoAparelho = { id: string; senha: string };
let gestorDoAparelho: GestorDoAparelho | null = null;
export const EVENTO_GESTOR_NEGADO = "pdv:gestor-negado";
export const usarGestor = (gestor: GestorDoAparelho | null) => { gestorDoAparelho = gestor; };

async function chamarAparelho<T>(rota: string, init: RequestInit = {}, { gestao = Boolean(gestorDoAparelho) } = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.delete("X-Pdv-Sessao");
  const token = tokenDoAparelho();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (gestao && gestorDoAparelho) {
    headers.set("X-Pdv-Gestor", gestorDoAparelho.id);
    headers.set("X-Pdv-Gestor-Senha", gestorDoAparelho.senha);
  }
  const destino = gestao ? "/pdv-aparelho/gestao/" : "/pdv-aparelho/";
  const resposta = await fetch(`${API_BASE_URL}${rota.replace(/^\/pdv\//, destino)}`, { ...init, headers });
  const corpo = await resposta.json().catch(() => null) as Record<string, unknown> | null;
  if (resposta.ok) return corpo as T;
  // O aparelho foi revogado: volta à tela de pareamento. Ninguém identificado: pede nome e senha sem perder o rascunho.
  if (resposta.status === 401 && corpo?.code === "APARELHO_INVALIDO") window.dispatchEvent(new Event(EVENTO_APARELHO_INVALIDO));
  if (!gestao && resposta.status === 428) window.dispatchEvent(new Event(EVENTO_IDENTIFICACAO_NECESSARIA));
  // Senha do gestor recusada ou bloqueada no meio da gestão: a tela sai da gestão e apaga o que guardava.
  if (gestao && (corpo?.code === "GESTOR_NEGADO" || corpo?.code === "GESTOR_NECESSARIO")) window.dispatchEvent(new Event(EVENTO_GESTOR_NEGADO));
  throw new ApiError(typeof corpo?.message === "string" ? corpo.message : `Erro HTTP ${resposta.status}`, resposta.status, corpo ?? undefined);
}

/** Espera antes de reconectar o aviso ao vivo que caiu (rede, servidor reiniciando): dobra a cada falha, até 1 minuto. */
const RECONECTAR_MS = 2_000;
const RECONECTAR_MAXIMO_MS = 60_000;

/**
 * Aviso ao vivo do servidor: chama `aoMudar` a cada gravação de qualquer pessoa no PDV (o aviso não traz dado; a tela
 * relê o que mostra). Reconecta sozinho. Devolve a função que para de ouvir.
 */
export function ouvirMudancas(aoMudar: () => void): () => void {
  const parar = new AbortController();
  const abrir = () => {
    if (!modoAparelho) return abrirFluxo("/pdv/ao-vivo", parar.signal, comSessao());
    const token = tokenDoAparelho();
    return fetch(`${API_BASE_URL}/pdv-aparelho/ao-vivo`, { headers: token ? { Authorization: `Bearer ${token}` } : {}, signal: parar.signal, cache: "no-store" });
  };
  const ouvir = async () => {
    let espera = RECONECTAR_MS;
    let jaConectou = false;
    while (!parar.signal.aborted) {
      try {
        const resposta = await abrir();
        // Sessão vencida: não adianta insistir; a próxima tela que a pessoa abrir leva ao login.
        if (resposta.status === 401) return;
        if (!resposta.ok || !resposta.body) throw new Error(`HTTP ${resposta.status}`);
        espera = RECONECTAR_MS;
        // O aviso da primeira conexão repete a carga inicial da tela; o de uma reconexão relê o que mudou no intervalo.
        let ignorar = !jaConectou;
        jaConectou = true;
        const leitor = resposta.body.pipeThrough(new TextDecoderStream()).getReader();
        let resto = "";
        for (;;) {
          const { value, done } = await leitor.read();
          if (done) break;
          resto += value;
          const blocos = resto.split("\n\n");
          resto = blocos.pop() ?? "";
          for (const bloco of blocos) {
            if (!bloco.startsWith("event: mudou")) continue;
            if (ignorar) { ignorar = false; continue; }
            aoMudar();
          }
        }
      } catch {
        // Cai para a espera e tenta de novo; parar() encerra o laço.
      }
      if (parar.signal.aborted) return;
      await new Promise((r) => setTimeout(r, espera));
      espera = Math.min(espera * 2, RECONECTAR_MAXIMO_MS);
    }
  };
  void ouvir();
  return () => parar.abort();
}

const chamar = <T>(rota: string, init?: RequestInit) => (modoAparelho ? chamarAparelho<T>(rota, init) : request<T>(rota, init));
/** Para os outros clientes do PDV (o fiscal): no aparelho, a chamada vai para /pdv-aparelho, com o gestor se houver. */
export const chamarPdv = chamar;

const json = (method: string, corpo?: unknown): RequestInit => ({
  method, headers: comSessao({ "Content-Type": "application/json" }), body: JSON.stringify(corpo ?? {}),
});
const post = <T>(rota: string, corpo?: unknown) => chamar<T>(rota, json("POST", corpo));
const id = encodeURIComponent;

export const pdv = {
  estado: async () => {
    const estado = await chamar<EstadoPdv>("/pdv/estado", { headers: comSessao() });
    guardarSessao(estado.sessao?.id ?? null);
    return estado;
  },
  mapa: () => chamar<Mapa>("/pdv/mapa"),
  catalogo: () => chamar<Catalogo>("/pdv/catalogo"),
  supervisores: () => chamar<Supervisor[]>("/pdv/supervisores"),
  preferencias: () => chamar<Preferencias>("/pdv/preferencias"),
  /** Manda só o que mudou; devolve todas. */
  salvarPreferencias: (mudancas: Partial<Preferencias>) => post<Preferencias>("/pdv/preferencias", mudancas),

  abrirTurno: (dados: AbrirTurno) => post<{ id: string }>("/pdv/turno/abrir", dados),
  /** Sem a senha do gestor: só vale se a loja deixou o atendente abrir. */
  abrirTurnoPeloAtendente: (dados: AbrirTurno) => post<{ id: string }>("/pdv/turno/abrir-pelo-atendente", dados),
  confirmarTurno: (turnoId: string, observacao?: string) => post<ResumoDoTurno>(`/pdv/turno/${turnoId}/confirmar`, observacao ? { observacao } : {}),
  resumoDoTurno: (turnoId: string) => chamar<ResumoDoTurno>(`/pdv/turno/${id(turnoId)}/resumo`),
  /** Só na gestão do aparelho: turnos vendendo ou esperando conferência. */
  turnosAFechar: () => chamar<{ turnos: string[] }>("/pdv/fechamento"),
  encerrarVendas: (turnoId: string, observacao?: string) => post<ResumoDoTurno>(`/pdv/turno/${id(turnoId)}/encerrar`, { observacao }),
  caixas: (turnoId: string) => chamar<CaixasDoTurno>(`/pdv/turno/${id(turnoId)}/caixas`),
  abrirMeuCaixa: (turnoId: string, fundoTroco: string) => post<CaixaDoTurno>(`/pdv/turno/${id(turnoId)}/caixas`, { fundoTroco }),
  movimento: (clientId: string, turnoId: string, tipo: "SANGRIA" | "SUPRIMENTO", valor: string, motivo: string, caixaId?: string, autorizacao?: Autorizacao) =>
    post(`/pdv/turno/${id(turnoId)}/movimentos`, { clientId, tipo, valor, motivo, caixaId, autorizacao }),
  /** Às cegas: a resposta não traz o esperado. */
  entregarCaixa: (caixaId: string, contagens: Contagem[], observacao?: string) => post<CaixaDoTurno>(`/pdv/turno/caixas/${id(caixaId)}/entregar`, { contagens, observacao }),
  conferirCaixa: (caixaId: string, recontagens: Contagem[], justificativa?: string, senha?: string) => post<CaixaDoTurno>(`/pdv/turno/caixas/${id(caixaId)}/conferir`, { recontagens, justificativa, senha }),
  abrirSessao: async (terminalId: string) => {
    const sessao = await post<{ id: string }>("/pdv/sessoes", { terminalId });
    guardarSessao(sessao.id);
    return sessao;
  },
  /** Sessões abertas no turno (só para quem confere o caixa): libera terminal preso por sessão esquecida. */
  sessoesAbertas: () => chamar<SessaoAberta[]>("/pdv/sessoes", { headers: comSessao() }),
  /** Sem motivo, só a própria sessão; a de outra pessoa exige motivo e a permissão de conferir o caixa. */
  encerrarSessao: async (sessaoId: string, motivo?: string) => {
    const resultado = await post(`/pdv/sessoes/${id(sessaoId)}/encerrar`, motivo ? { motivo } : {});
    if (sessaoDoTerminal() === sessaoId) guardarSessao(null);
    return resultado;
  },

  /** Abre sem perguntar pessoas: a divisão é decidida no fechamento. */
  abrirComanda: (dados: { clientId: string; mesaId?: string; cartao?: number; pessoas?: number; sessaoId: string }) => post<Pedido>("/pdv/comandas", dados),
  // Ações que só registram ou repetem um estado: um clientId por chamada basta (repetir não muda a conta).
  pedirConta: (comandaId: string, clientId = novoClientId()) => post<Pedido>(`/pdv/comandas/${id(comandaId)}/conta`, { clientId }),
  pessoas: (comandaId: string, pessoas: number, clientId = novoClientId()) => post<Pedido>(`/pdv/comandas/${id(comandaId)}/pessoas`, { clientId, pessoas }),
  transferirMesa: (clientId: string, comandaId: string, mesaId: string, motivo: string) => post<Pedido>(`/pdv/comandas/${id(comandaId)}/transferir`, { clientId, mesaId, motivo }),
  juntar: (clientId: string, destinoId: string, origemId: string, motivo: string) => post<Pedido>(`/pdv/comandas/${id(destinoId)}/juntar`, { clientId, origemId, motivo }),

  pedido: (pedidoId: string) => chamar<Pedido>(`/pdv/pedidos/${id(pedidoId)}`),
  /** POST: cada pré-conta impressa fica na trilha da conta. */
  preConta: (pedidoId: string, pessoas?: number, clientId = novoClientId()) => post<PreConta>(`/pdv/pedidos/${id(pedidoId)}/pre-conta`, { clientId, pessoas }),
  lancar: (pedidoId: string, itens: Array<{ clientId: string; produtoId: string; quantidade: string; modificadorIds: string[]; observacao?: string; posicao?: number; ficha?: number }>) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/itens`, { itens }),
  enviar: (pedidoId: string, itemIds: string[], clientId = novoClientId()) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/enviar`, { clientId, itemIds }),
  cancelarItem: (clientId: string, itemId: string, motivo: string, autorizacao: Autorizacao, motivoId?: string) =>
    post<Pedido>(`/pdv/itens/${id(itemId)}/cancelar`, { clientId, motivo: motivo || undefined, motivoId, autorizacao }),
  cortesia: (clientId: string, itemId: string, cortesia: boolean, motivo?: { motivo?: string; motivoId?: string }, autorizacao?: Autorizacao) =>
    post<Pedido>(`/pdv/itens/${id(itemId)}/cortesia`, { clientId, cortesia, ...motivo, autorizacao }),
  esgotado: (produtoId: string, esgotado: boolean) => post<{ id: string; esgotado: boolean }>(`/pdv/produtos/${id(produtoId)}/esgotado`, { esgotado }),
  transferirItem: (clientId: string, itemId: string, comandaDestinoId: string, motivo: string) => post<Pedido>(`/pdv/itens/${id(itemId)}/transferir`, { clientId, comandaDestinoId, motivo }),
  observacao: (itemId: string, observacao: string, clientId = novoClientId()) => chamar<Pedido>(`/pdv/itens/${id(itemId)}/observacao`, json("PATCH", { clientId, observacao })),
  desconto: (clientId: string, pedidoId: string, tipo: "PERCENTUAL" | "VALOR" | null, valor: string | undefined, motivo: string, autorizacao?: Autorizacao, motivoId?: string) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/desconto`, { clientId, tipo, valor, motivo: motivo || undefined, motivoId, autorizacao }),
  taxa: (clientId: string, pedidoId: string, removida: boolean, motivo: string, autorizacao?: Autorizacao) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/taxa`, { clientId, removida, motivo, autorizacao }),
  acrescimo: (clientId: string, pedidoId: string, valor: string, motivo: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/acrescimo`, { clientId, valor, motivo }),
  consumidor: (pedidoId: string, documento: string | null, clientId = novoClientId()) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/consumidor`, { clientId, documento }),
  pagar: (pedidoId: string, dados: NovoPagamento) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/pagamentos`, dados),
  estornar: (clientId: string, pagamentoId: string, motivo: string, autorizacao: Autorizacao) => post<Pedido>(`/pdv/pagamentos/${id(pagamentoId)}/estornar`, { clientId, motivo, autorizacao }),
  fechar: (clientId: string, pedidoId: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/fechar`, { clientId }),
  reenviarNota: (pedidoId: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/nota/reenviar`, {}),
  danfe: (pedidoId: string) => chamar<DadosDoDanfe>(`/pdv/pedidos/${id(pedidoId)}/nota/danfe`),
  cancelar: (clientId: string, pedidoId: string, motivo: string, autorizacao: Autorizacao, motivoId?: string) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/cancelar`, { clientId, motivo: motivo || undefined, motivoId, autorizacao }),

  // Conta dividida: cada parte recebe, informa o CPF, fecha e tem a sua nota.
  dividir: (clientId: string, pedidoId: string, pessoas: number) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/dividir`, { clientId, pessoas }),
  desfazerDivisao: (pedidoId: string, clientId = novoClientId()) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/divisao/desfazer`, { clientId }),
  redividir: (clientId: string, pedidoId: string, pessoas: number, motivo: string, autorizacao: Autorizacao) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/divisao/redividir`, { clientId, pessoas, motivo, autorizacao }),
  consumidorDaParte: (pedidoId: string, parteId: string, documento: string | null, clientId = novoClientId()) =>
    post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/partes/${id(parteId)}/consumidor`, { clientId, documento }),
  fecharParte: (clientId: string, pedidoId: string, parteId: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/partes/${id(parteId)}/fechar`, { clientId }),
  reenviarNotaDaParte: (pedidoId: string, parteId: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/partes/${id(parteId)}/nota/reenviar`, {}),
  contasParaCorrigir: () => chamar<ContasParaCorrigir>("/pdv/turno/pagamentos"),
  pagamentosDaConta: (pedidoId: string) => chamar<{ pagamentos: PagamentoDeContaFechada[] }>(`/pdv/turno/pagamentos/${id(pedidoId)}`),
  corrigirPagamento: (pagamentoId: string, dados: {
    clientId: string; forma: Forma; bandeiraCodigo?: string; maquininhaId?: string; nsu?: string; codigoAutorizacao?: string; descricaoOutro?: string;
    motivo?: string; motivoId?: string; autorizacao: Autorizacao;
  }) => post<{ aplicada: boolean }>(`/pdv/turno/pagamentos/${id(pagamentoId)}/corrigir`, dados),
  cuponsDoDia: (dia: string) => chamar<CuponsDoDia>(`/pdv/turno/cupons?${consulta({ dia })}`),
  /** Conta nova igual à do cupom cancelado, sem os pagamentos. */
  refazerConta: (clientId: string, pedidoId: string) => post<Pedido>(`/pdv/pedidos/${id(pedidoId)}/refazer`, { clientId }),
  danfeDoCupom: (notaId: string) => chamar<DadosDoDanfe>(`/pdv/turno/cupons/${id(notaId)}/danfe`),
  pendenciasFiscais: () => chamar<PendenciasFiscais>("/pdv/turno/cupons/pendencias"),
  reenviarCupom: (notaId: string) => post<{ situacao: "AUTORIZADA" | "REJEITADA" | "DENEGADA" | "PENDENTE" | "CONTINGENCIA" }>(`/pdv/turno/cupons/${id(notaId)}/reenviar`, {}),
  /** Cancelamento em até 30 min (evento na SEFAZ; conta cancelada e pagamentos estornados, ou só a parte reaberta) e, depois, a ocorrência. Só pelo login do ERP. */
  cancelarCupom: (clientId: string, notaId: string, justificativa: string, autorizacao: Autorizacao) =>
    post<{ situacao: "CANCELADA"; estornados: number; caixaEntregue: boolean; parteReaberta?: number | null }>(`/pdv/fiscal/notas/${id(notaId)}/cancelar`, { clientId, justificativa, autorizacao }),
  /** Cancela por substituição (110112) a original que a SEFAZ autorizou além da contingência. Com supervisor; a conta não muda. */
  cancelarPorSubstituicao: (notaId: string, autorizacao: Autorizacao) =>
    post<{ situacao: "CANCELADA"; protocolo: string; numeroDaContingencia: number }>(`/pdv/fiscal/notas/${id(notaId)}/cancelar-substituicao`, { autorizacao }),
  ocorrenciaDoCupom: (clientId: string, notaId: string, motivo: string, autorizacao: Autorizacao) =>
    post<{ id: string; tipo: string }>(`/pdv/fiscal/notas/${id(notaId)}/ocorrencia`, { clientId, motivo, autorizacao }),
  /** Só pelo login do ERP: no aparelho o fiscal não existe. */
  baixarXmlDoCupom: (cupom: Pick<CupomDoDia, "id" | "chave">) => downloadPdvXmlDaNota(cupom.id, `NFCe-${cupom.chave}.xml`),
  danfeDaParte: (pedidoId: string, parteId: string) => chamar<DadosDoDanfe>(`/pdv/pedidos/${id(pedidoId)}/partes/${id(parteId)}/nota/danfe`),

  minhaSenha: () => chamar<{ cadastrada: boolean; ativa: boolean; atualizadaEm: string | null; podeSupervisionar: boolean }>("/pdv/senha"),
  definirSenha: (senha: string) => post("/pdv/senha", { senha }),

  cadastros: () => chamar<CadastrosDoPdv>("/pdv/cadastros"),
  testarAmbiente: (ambienteId: string) => post<{ ok: true } | { ok: false; erro: string }>(`/pdv/cadastros/ambientes/${id(ambienteId)}/teste`),
  reimprimirComanda: (impressaoId: string) =>
    post<{ resultado: "IMPRESSA" | "FALHOU" | "IGNORADA"; status: string; ultimoErro: string | null }>(`/pdv/impressoes/${id(impressaoId)}/reimprimir`),
  salvar: (tipo: "produtos" | "categorias" | "mesas" | "modificadores" | "tabelas" | "terminais" | "pontos-caixa" | "ambientes" | "motivos", registroId: string | null, dados: unknown) =>
    chamar(`/pdv/cadastros/${tipo}${registroId ? `/${id(registroId)}` : ""}`, json(registroId ? "PUT" : "POST", dados)),
  mesasEmLote: (dados: { de: number; ate: number; capacidade: number | null }) => post<{ criadas: number; jaExistiam: number }>("/pdv/cadastros/mesas/lote", dados),
  salvarConfiguracao: (dados: ConfiguracaoDoPdv & { modoCaixa?: ModoCaixa; quemAbreOTurno?: QuemAbreOTurno } & RegrasDoCaixa & Partial<ModosDeVenda>) => chamar("/pdv/cadastros/configuracao", json("PUT", dados)),

  /** Quem sou eu no PDV: a pessoa ligada à conta do ERP, o papel e o que ela pode fazer dentro do PDV. */
  eu: () => chamar<EuNoPdv>("/pdv/eu"),
  pessoasDoPdv: () => chamar<PessoaDoPdv[]>("/pdv/cadastros/pessoas"),
  papeisDoPdv: () => chamar<PapelDoPdv[]>("/pdv/cadastros/papeis"),
  contasParaVincular: () => chamar<ContaDoErp[]>("/pdv/cadastros/pessoas/contas-do-erp"),
  /** Com `usuarioErpId` e nome vazio, o servidor usa o nome da conta do ERP. */
  cadastrarPessoa: (clientId: string, dados: NovaPessoa) => post<{ id: string; nome: string }>("/pdv/cadastros/pessoas", { clientId, ...dados }),
  alterarPessoa: (clientId: string, pessoaId: string, dados: AlteracaoDaPessoa) =>
    chamar<{ id: string; nome: string }>(`/pdv/cadastros/pessoas/${id(pessoaId)}`, json("PUT", { clientId, ...dados })),
  desligarPessoa: (clientId: string, pessoaId: string, motivo: string) => post(`/pdv/cadastros/pessoas/${id(pessoaId)}/desligar`, { clientId, motivo }),
  religarPessoa: (clientId: string, pessoaId: string, motivo: string) => post(`/pdv/cadastros/pessoas/${id(pessoaId)}/religar`, { clientId, motivo }),
  gerirSenha: (pessoaId: string, acao: "liberar" | "bloquear" | "zerar", motivo: string) => post(`/pdv/cadastros/pessoas/${id(pessoaId)}/senha`, { acao, motivo }),
  /** O código só vem nesta resposta. A pessoa o usa na própria entrada da grade do aparelho. */
  gerarCodigoSenha: (pessoaId: string) => post<CodigoDeSenha>(`/pdv/cadastros/pessoas/${id(pessoaId)}/codigo-senha`),
  aparelhos: () => chamar<AparelhoPareado[]>("/pdv/cadastros/aparelhos"),
  gerarPareamento: (terminalId: string) => post<{ codigo: string; expiraEm: string; terminal: string }>(`/pdv/cadastros/terminais/${id(terminalId)}/pareamento`),
  revogarAparelho: (aparelhoId: string, motivo: string) => post(`/pdv/cadastros/aparelhos/${id(aparelhoId)}/revogar`, { motivo }),

  configuracaoDoResumo: () => chamar<ConfiguracaoDoResumo>("/pdv/cadastros/resumo"),
  salvarDestinatario: (registroId: string | null, dados: DestinatarioEntrada) =>
    chamar<ConfiguracaoDoResumo>(`/pdv/cadastros/resumo/destinatarios${registroId ? `/${id(registroId)}` : ""}`, json(registroId ? "PUT" : "POST", dados)),
  testarDestinatario: (registroId: string) => post<{ status: StatusEnvio; erro: string | null }>(`/pdv/cadastros/resumo/destinatarios/${id(registroId)}/teste`),
  salvarLimiteDeAlerta: (limiteAlertaDiferenca: string) => chamar<ConfiguracaoDoResumo>("/pdv/cadastros/resumo/limite", json("PUT", { limiteAlertaDiferenca })),

  enviosDoTurno: (turnoId: string) => chamar<EnviosDoTurno>(`/pdv/turno/${id(turnoId)}/resumo/envios`),
  reenviarResumo: (turnoId: string) => post<EnviosDoTurno>(`/pdv/turno/${id(turnoId)}/resumo/reenviar`),
  enviarResumoDoDia: (dia: string) => post<EnvioDoResumo[]>(`/pdv/turno/dia/${id(dia)}/resumo`),

  historicoDaConta: (pedidoId: string) => chamar<EventoDaTrilha[]>(`/pdv/pedidos/${id(pedidoId)}/historico`),
  trilha: (filtro: FiltroDaTrilha, cursor?: string) =>
    chamar<{ eventos: EventoDaTrilha[]; proximo: string | null }>(`/pdv/turno/rastreabilidade?${consulta({ ...filtro, cursor, limite: 100 })}`),
  opcoesDaTrilha: (dia: string) => chamar<OpcoesDaTrilha>(`/pdv/turno/rastreabilidade/opcoes?${consulta({ dia })}`),
  baixarTrilha: (filtro: FiltroDaTrilha) => downloadPdvRastreabilidadeCsv(consulta(filtro), `pdv-rastreabilidade-${filtro.dia ?? "turno"}.csv`),
};

// ── Pessoas e papéis do PDV (fase A1) ─────────────────────────────────────────
export const CHAVES_PDV = ["pdv", "pdv-turno", "pdv-supervisao", "pdv-cadastros", "pdv-fiscal", "pdv-relatorios"] as const;
export type ChavePdv = (typeof CHAVES_PDV)[number];
export const ROTULO_CHAVE: Record<ChavePdv, string> = {
  pdv: "Vender", "pdv-turno": "Turno do caixa", "pdv-supervisao": "Supervisão", "pdv-cadastros": "Cadastros", "pdv-fiscal": "Fiscal", "pdv-relatorios": "Relatórios",
};
export const ACOES_PDV = ["view", "create", "edit", "delete", "approve", "admin"] as const;
export type AcaoPdv = (typeof ACOES_PDV)[number];
export const ROTULO_ACAO: Record<AcaoPdv, string> = { view: "ver", create: "criar", edit: "editar", delete: "excluir", approve: "aprovar", admin: "administrar" };
export type Acoes = Record<AcaoPdv, boolean>;
export type MapaDePermissoes = Record<ChavePdv, Acoes>;

export type EuNoPdv = { pessoa: { id: string; nome: string }; papel: { id: string; nome: string } | null; contaDoErpId: string | null; permissoes: MapaDePermissoes };
export type SituacaoDaSenha = "SEM_SENHA" | "ATIVA" | "BLOQUEADA_POR_ERROS" | "BLOQUEADA_PELO_GESTOR";
export type PessoaDoPdv = {
  id: string; nome: string;
  origem: "MIGRACAO_A1" | "PDV" | "VINCULO_ERP";
  /** Ativo no PDV; `ativoNoErp` é null quando não há conta do ERP ligada. Vale o efetivo. */
  ativo: boolean; ativoNoErp: boolean | null; ativoEfetivo: boolean;
  motivoDesativacao: string | null; desativadaEm: string | null;
  contaDoErp: { id: string; nome: string | null } | null;
  papel: { id: string; nome: string } | null;
  /** Chave ausente: sem ajuste (vale o papel). Presente com tudo falso: ajuste zerado (bloqueia). */
  ajustes: Partial<MapaDePermissoes>;
  permissoes: MapaDePermissoes;
  vende: boolean; supervisiona: boolean;
  senha: SituacaoDaSenha; senhaDefinidaEm: string | null;
  /** A senha atual veio de um código de cadastro de senha (até a própria pessoa trocar): quando e quem gerou. */
  senhaPorCodigo?: { em: string; geradoPorId: string | null } | null;
};
export type PapelDoPdv = { id: string; nome: string; descricao: string | null; tudo: boolean; permissoes: MapaDePermissoes };
export type ContaDoErp = { id: string; nome: string };
export type NovaPessoa = { nome: string; papelId?: string | null; usuarioErpId?: string | null };
/** Em `ajustes`, null tira o ajuste da chave. */
export type AlteracaoDaPessoa = { nome?: string; papelId?: string | null; ajustes?: Partial<Record<ChavePdv, Acoes | null>> };
export type AparelhoPareado = {
  id: string; nome: string; terminalId: string; terminal: string; pareadoEm: string; ultimoUsoEm: string | null;
  ultimoIp: string | null; ultimoNavegador: string | null; revogadoEm: string | null; motivoRevogacao: string | null;
};

export type CodigoDeSenha = { codigo: string; expiraEm: string; pessoa: string };
/** Na primeira identificação depois de a senha ser definida por código: quando e em que aparelho. */
export type SenhaPorCodigo = { definidaEm: string; aparelho: string | null };
export type Identificado = { operadorId: string; nome: string; expiraEm: string | null; senhaPorCodigo?: SenhaPorCodigo | null };
export type EuDoAparelho = {
  aparelho: { id: string; nome: string };
  terminal: { id: string; nome: string; modo: ModoTerminal; janelaSegundos: number };
  turnoAberto: boolean;
  ocupado: string | null;
  identificacao: Identificado | null;
  modos?: ModosDeVenda;
  /** `cadastrarSenha`: ainda sem senha, com código do gestor valendo; a entrada pede o código. */
  pessoas: Array<{ id: string; nome: string; bloqueada: boolean; cadastrarSenha?: boolean }>;
  /** Quem pode entrar na gestão do aparelho (também sem turno aberto). */
  /** `cadastros`: abre a gestão; `relatorios`: abre o painel. */
  gestores: Array<{ id: string; nome: string; cadastros?: boolean; relatorios?: boolean }>;
  /** Regra da loja e quem pode abrir o turno sem ser gestor (vazio quando só o gestor abre). */
  quemAbreOTurno?: QuemAbreOTurno;
  abridores?: Array<{ id: string; nome: string }>;
  /** Quem encerra, conta ou confere caixa pelo aparelho. */
  fechadores?: Array<{ id: string; nome: string }>;
  turnoEmConferencia?: boolean;
};

const SEM_GESTAO = { gestao: false };

/** Internet, fila de notas em contingência e nome do restaurante, como o servidor vê. */
export type SituacaoDaLojaNoServidor = {
  restaurante: string | null;
  internet: boolean;
  emiteNota: boolean;
  notasNaFila: number;
  notasRecusadas: number;
  /** Servidor anterior à versão 0.1.0 não informa. */
  versao?: string;
};

/** Atualização do programa da loja (plano docs/pdv/PLANO_ATUALIZACAO.md, U3). Não há rota que aplique: isso é o U5. */
export type AvisoDeAtualizacao = { disponivel: boolean; versao: string | null; obrigatoriaAte: string | null };
export type CondicaoDeAtualizacao = { id: "turno" | "notas" | "impressao" | "disco"; ok: boolean; texto: string };
export type ResultadoDaAtualizacao = { versao: string; resultado: "atualizada" | "voltou" | "recusada" | "falhou"; motivo: string; em: string };
export type PainelDeAtualizacao = {
  /** O atualizador está instalado nesta loja (sem ele, o botão não existe). */
  aplicacaoLigada: boolean;
  /** Há pedido ou troca em andamento: os aparelhos podem ficar fora do ar por alguns minutos. */
  emAndamento: boolean;
  resultado: ResultadoDaAtualizacao | null;
  ativa: boolean;
  problema: string | null;
  versaoInstalada: string;
  canal: "piloto" | "estavel" | null;
  ultimaProcura: string | null;
  ultimoErro: string | null;
  disponivel: { versao: string; canal: "piloto" | "estavel"; publicadaEm: string; mudancas: string[]; obrigatoriaAte?: string; tamanho: number } | null;
  condicoes: { pode: boolean; itens: CondicaoDeAtualizacao[] } | null;
};

export const atualizacaoDoPdv = {
  /** Para qualquer aparelho pareado: só diz se há, sem o que mudou. */
  aviso: () => chamarAparelho<AvisoDeAtualizacao>("/pdv-atualizacao/aviso", {}, SEM_GESTAO),
  /** Do gestor: usa o nome e a senha da gestão. */
  painel: () => chamarAparelho<PainelDeAtualizacao>("/pdv-atualizacao", {}, { gestao: true }),
  procurar: () => chamarAparelho<PainelDeAtualizacao>("/pdv-atualizacao/procurar", json("POST"), { gestao: true }),
  /** Pede a troca da versão que o gestor viu. O servidor confere as condições de novo. */
  aplicar: (versao: string) => chamarAparelho<{ ok: true }>("/pdv-atualizacao/aplicar", json("POST", { versao }), { gestao: true }),
  dispensarResultado: () => chamarAparelho<{ ok: true }>("/pdv-atualizacao/resultado/dispensar", json("POST"), { gestao: true }),
};

/** Só o aparelho pareado chama estas. Parear é a única sem token. */
export const aparelhoPdv = {
  parear: async (codigo: string, nome?: string) => {
    const r = await chamarAparelho<{ token: string; terminal: { nome: string } }>("/pdv/parear", json("POST", { codigo, nome: nome || undefined }), SEM_GESTAO);
    localStorage.setItem(CHAVE_APARELHO, r.token);
    return r;
  },
  eu: () => chamarAparelho<EuDoAparelho>("/pdv/eu", {}, SEM_GESTAO),
  /** As permissões de quem está identificado (o /eu do aparelho é do aparelho). */
  pessoa: () => chamarAparelho<EuNoPdv>("/pdv/pessoa", {}, SEM_GESTAO),
  situacao: () => chamarAparelho<SituacaoDaLojaNoServidor>("/pdv/situacao", {}, SEM_GESTAO),
  identificar: (operadorId: string, senha: string) => chamarAparelho<Identificado>("/pdv/identificar", json("POST", { operadorId, senha }), SEM_GESTAO),
  sair: () => chamarAparelho("/pdv/sair", json("POST"), SEM_GESTAO),
  trocarSenha: (atual: string, nova: string) => chamarAparelho("/pdv/senha", json("POST", { atual, nova }), SEM_GESTAO),
  /** A primeira senha sem o ERP, com o código que o gestor gerou para esta pessoa. */
  usarCodigoSenha: (pessoaId: string, codigo: string, senha: string) =>
    chamarAparelho<{ ok: true; nome: string }>("/pdv/codigo-senha", json("POST", { pessoaId, codigo, senha }), SEM_GESTAO),
};
