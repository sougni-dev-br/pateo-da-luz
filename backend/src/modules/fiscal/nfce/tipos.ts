// Entrada do motor da NFC-e: um "pedido fiscal" já calculado. O motor não lê banco nem PDV,
// para o mesmo pacote servir ao agente local na Fase 3 (docs/PDV_FASE2_PLANO.md §7).
import type { ValorDinheiro } from "../../../shared/dinheiro.js";

export type Ambiente = "PRODUCAO" | "HOMOLOGACAO";

/** 1 Simples, 2 Simples acima do sublimite, 3 Normal, 4 MEI. */
export type Crt = 1 | 2 | 3 | 4;

export type EmitenteFiscal = {
  cnpj: string;
  ie: string;
  razaoSocial: string;
  nomeFantasia?: string | null;
  logradouro: string;
  numero: string;
  complemento?: string | null;
  bairro: string;
  codigoMunicipio: string;
  municipio: string;
  uf: "SP";
  cep: string;
  telefone?: string | null;
  crt: Crt;
};

/**
 * ICMS do item. Só os grupos que não pedem alíquota nem base de ST: os outros (101, 201, 202, 203, 900,
 * CST 00, 10, 20…) dependem de campos que o cadastro fiscal ainda não tem e são recusados.
 */
export type IcmsDoItem =
  | { tipo: "SN"; csosn: "102" | "103" | "300" | "400" | "500" }
  | { tipo: "NORMAL"; cst: "40" | "41" | "50" | "60" };

/** PIS/COFINS sem destaque: no Simples, CST 49 com zeros; no Normal, a CST que o contador indicar. */
export type PisCofinsDoItem =
  | { tipo: "OUTR_ZERADO"; cst: "49" | "99" }
  | { tipo: "NT"; cst: "04" | "05" | "06" | "07" | "08" | "09" };

/** IBS/CBS (reforma tributária). Alíquotas em pontos percentuais (0,9 = 0,9%). */
export type IbsCbsDoItem = {
  cst: string;
  cClassTrib: string;
  aliquotas?: { ibsUf: ValorDinheiro; ibsMun: ValorDinheiro; cbs: ValorDinheiro } | null;
};

export type TributosAproximadosDoItem = { federal: ValorDinheiro; estadual: ValorDinheiro; municipal: ValorDinheiro };

export type ItemFiscal = {
  codigo: string;
  descricao: string;
  ncm: string;
  cest?: string | null;
  cfop: string;
  unidade: string;
  quantidade: ValorDinheiro;
  /** Preço + modificadores: vUnCom. O leiaute aceita até 10 casas. */
  valorUnitario: ValorDinheiro;
  /** quantidade × valorUnitario, arredondado uma vez (o valorBruto do PDV). */
  valorBruto: ValorDinheiro;
  /** Parte do desconto da conta neste item (rateio já gravado no fechamento). */
  desconto: ValorDinheiro;
  /** Parte do acréscimo (e da taxa de serviço, quando vai na nota como "outras despesas"). */
  outros: ValorDinheiro;
  origem: number;
  icms: IcmsDoItem;
  pis?: PisCofinsDoItem | null;
  cofins?: PisCofinsDoItem | null;
  ibsCbs?: IbsCbsDoItem | null;
  tributosAproximados?: TributosAproximadosDoItem | null;
  /** Modificadores e observações que não cabem na descrição. */
  informacaoAdicional?: string | null;
};

export type FormaFiscal = "DINHEIRO" | "CREDITO" | "DEBITO" | "VALE_ALIMENTACAO" | "VALE_REFEICAO" | "PIX" | "OUTRO";

export type PagamentoFiscal = {
  forma: FormaFiscal;
  /** Quanto este pagamento abateu da conta (sem o troco). */
  valor: ValorDinheiro;
  cnpjCredenciadora?: string | null;
  bandeiraCodigo?: string | null;
  autorizacao?: string | null;
  descricaoOutro?: string | null;
};

export type Consumidor = { cpf: string } | { cnpj: string };

export type ResponsavelTecnico = { cnpj: string; contato: string; email: string; telefone: string };

export type Contingencia = { inicio: Date; justificativa: string };

export type PedidoFiscal = {
  ambiente: Ambiente;
  emitente: EmitenteFiscal;
  serie: number;
  numero: number;
  /** 8 dígitos; se vier vazio o motor sorteia. */
  codigoNumerico?: string | null;
  emissao: Date;
  /** Presente = emissão em contingência offline (tpEmis 9). */
  contingencia?: Contingencia | null;
  consumidor?: Consumidor | null;
  itens: ItemFiscal[];
  pagamentos: PagamentoFiscal[];
  /** Troco entregue em dinheiro. */
  troco: ValorDinheiro;
  /**
   * Taxa de serviço cobrada FORA da nota (D-F2-5 (a)). O cliente pagou junto; o motor tira esse valor
   * dos pagamentos (primeiro do dinheiro, depois dos outros na proporção) para pagamentos − troco = vNF.
   */
  taxaServicoForaDaNota: ValorDinheiro;
  /** Versão e fonte da tabela do IBPT usada nos tributos aproximados. */
  fonteTributos?: { fonte: string; versao: string } | null;
  responsavelTecnico?: ResponsavelTecnico | null;
  versaoDoAplicativo: string;
};

export type CredencialDeAssinatura = { chavePrivadaPem: string; certificadoPem: string };

export type CscDoEmitente = { id: string; codigo: string };
