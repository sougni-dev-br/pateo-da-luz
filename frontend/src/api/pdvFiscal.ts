// Cadastros fiscais do PDV (Fase 2 a). No ERP e na gestão do aparelho (A1 (h)). Certificado, senha e CSC só entram: nunca voltam.
import { downloadPdvExportacaoFiscal } from "./client";
import { chamarPdv as request } from "./pdv";

export type Ambiente = "HOMOLOGACAO" | "PRODUCAO";
export type Crt = "SIMPLES" | "SIMPLES_EXCESSO" | "NORMAL" | "MEI";
export type TaxaNaNota = "FORA_DA_NOTA" | "OUTRAS_DESPESAS";

export type Emitente = {
  /** Empresa do cadastro do ERP. Vazia no servidor da loja, sem ERP (A1 (g)). */
  companyId: string | null; cnpj: string; inscricaoEstadual: string; razaoSocial: string; nomeFantasia: string | null;
  logradouro: string; numero: string; complemento: string | null; bairro: string; codigoMunicipio: string; municipio: string;
  uf: string; cep: string; telefone: string | null; crt: Crt; ambiente: Ambiente; serieNfce: number; taxaServicoNaNota: TaxaNaNota;
  idCscHomologacao: string | null; idCscProducao: string | null; cscHomologacaoConfigurado: boolean; cscProducaoConfigurado: boolean;
  atualizadoEm: string;
};
export type EmitenteEntrada = Omit<Emitente, "idCscHomologacao" | "idCscProducao" | "cscHomologacaoConfigurado" | "cscProducaoConfigurado" | "atualizadoEm">;

export type Certificado = {
  id: string; titular: string; cnpj: string; validoDe: string; validoAte: string; impressaoDigital: string; enviadoEm: string;
  diasParaVencer: number; vencido: boolean; venceEmBreve: boolean;
};
export type Credenciadora = { id: string; nome: string; cnpj: string; padrao: boolean; ativo: boolean };
export type Maquininha = { id: string; nome: string; credenciadoraId: string; ativo: boolean };
export type EmpresaDoErp = {
  id: string; tradeName: string; legalName: string; cnpj: string; stateRegistration: string | null; phone: string | null;
  zipCode: string | null; address: string | null; addressNumber: string | null; addressComplement: string | null;
  neighborhood: string | null; city: string | null; state: string | null;
};
export type VersaoDosTributos = { versao: string; linhas: number; fonte: string; vigenciaInicio: string; vigenciaFim: string; importadoEm: string; vigente: boolean };

export type CadastrosFiscais = {
  emitente: Emitente | null;
  certificado: Certificado | null;
  credenciadoras: Credenciadora[];
  maquininhas?: Maquininha[];
  empresas: EmpresaDoErp[];
  produtos: { ativos: number; completos: number; incompletos: number };
  tributos: VersaoDosTributos | null;
  chaveMestraConfigurada: boolean;
  producaoLiberada: boolean;
  emitirNfce: boolean;
  /** false no servidor da loja: não há empresa do ERP para escolher. */
  temErp: boolean;
};

export type CamposFiscais = {
  ncm: string | null; cest: string | null; cfop: string | null; origem: number | null;
  cstIcms: string | null; csosn: string | null; cClassTrib: string | null; cstIbsCbs: string | null;
};
export type ProdutoFiscal = CamposFiscais & {
  id: string; codigo: string; nome: string; ativo: boolean; categoria: string; conferidoEm: string | null;
  completo: boolean; pendencias: string[]; semTributoAproximado: boolean;
};
/** No envio: texto vazio apaga o campo; ausente não mexe. */
export type CamposParaEnvio = Partial<Record<keyof CamposFiscais, string | number | null>>;

export type PedacoDeTributos = {
  versao: string; fonte: string; vigenciaInicio: string; vigenciaFim: string;
  linhas: Array<{ ncm: string; ex: string; federalNacional: string; federalImportado: string; estadual: string; municipal: string }>;
};

const json = (method: string, corpo: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
const id = encodeURIComponent;

export const pdvFiscal = {
  baixarExportacao: (mes: string) => downloadPdvExportacaoFiscal(mes),
  cadastros: () => request<CadastrosFiscais>("/pdv/fiscal/cadastros"),
  salvarEmitente: (dados: EmitenteEntrada) => request<Emitente>("/pdv/fiscal/emitente", json("PUT", dados)),
  enviarCertificado: (arquivoBase64: string, senha: string) => request<Certificado>("/pdv/fiscal/certificado", json("POST", { arquivoBase64, senha })),
  salvarCsc: (ambiente: Ambiente, idCsc: string, csc: string) => request<Emitente>("/pdv/fiscal/csc", json("PUT", { ambiente, idCsc, csc })),
  produtos: (situacao: "todos" | "incompletos" | "completos") => request<ProdutoFiscal[]>(`/pdv/fiscal/produtos?situacao=${situacao}`),
  salvarProduto: (produtoId: string, campos: CamposParaEnvio) => request<ProdutoFiscal>(`/pdv/fiscal/produtos/${id(produtoId)}`, json("PUT", campos)),
  aplicarEmLote: (produtoIds: string[], campos: CamposParaEnvio) => request<{ aplicados: number }>("/pdv/fiscal/produtos/aplicar", json("POST", { produtoIds, campos })),
  importarTributos: (pedaco: PedacoDeTributos) => request<{ recebidas: number; inseridas: number }>("/pdv/fiscal/tributos", json("POST", pedaco)),
  ligarEmissao: (emitirNfce: boolean) => request<{ emitirNfce: boolean }>("/pdv/fiscal/emissao", json("PUT", { emitirNfce })),
  salvarMaquininha: (registroId: string | null, dados: Omit<Maquininha, "id">) =>
    request<Maquininha>(`/pdv/fiscal/maquininhas${registroId ? `/${id(registroId)}` : ""}`, json(registroId ? "PUT" : "POST", dados)),
  salvarCredenciadora: (registroId: string | null, dados: Omit<Credenciadora, "id">) =>
    request<Credenciadora>(`/pdv/fiscal/credenciadoras${registroId ? `/${id(registroId)}` : ""}`, json(registroId ? "PUT" : "POST", dados)),
};

/** Bandeiras de cartão (tBand da NFC-e). A mesma lista do servidor (fiscal/bandeiras.ts). */
export const BANDEIRAS: ReadonlyArray<[codigo: string, nome: string]> = [
  ["01", "Visa"], ["02", "Mastercard"], ["03", "American Express"], ["04", "Sorocred"], ["05", "Diners Club"], ["06", "Elo"],
  ["07", "Hipercard"], ["08", "Aura"], ["09", "Cabal"], ["10", "Alelo"], ["11", "Banes Card"], ["12", "CalCard"], ["13", "Credz"],
  ["14", "Discover"], ["15", "GoodCard"], ["16", "GreenCard"], ["17", "Hiper"], ["18", "JCB"], ["19", "Mais"], ["20", "MaxVan"],
  ["21", "Policard"], ["22", "RedeCompras"], ["23", "Sodexo"], ["24", "ValeCard"], ["25", "Verocheque"], ["26", "VR"], ["27", "Ticket"],
  ["99", "Outra"],
];
